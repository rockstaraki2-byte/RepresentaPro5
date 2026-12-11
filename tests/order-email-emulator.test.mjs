import assert from 'node:assert/strict';
import net from 'node:net';
import { after, it } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import nodemailer from 'nodemailer';
import { generateCanonicalOrderPdf } from '../src/orderEmailPdf.ts';
import { createOrderEmailSendMail } from '../src/orderEmailRuntime.mjs';

const projectId = 'demo-representapro-modules';
const tenantId = 'emp-42';
const uid = 'seller-demo-42';
const email = 'seller@example.test';
const password = 'TestOnly!2026';
assert.match(projectId, /^demo-[a-z0-9-]+$/);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9099', 'Auth emulator must be explicitly local');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8080', 'Firestore emulator must be explicitly local');
assert.notEqual(process.env.VERCEL, '1', 'emulator tests must not run in a Vercel deployment');
assert.notEqual(process.env.VERCEL_ENV, 'production', 'emulator tests must not target production');
assert.equal(process.env.GOOGLE_APPLICATION_CREDENTIALS, undefined, 'no external service account is allowed in this test');
process.env.NODE_ENV = 'test';
process.env.VITE_USE_FIREBASE_EMULATORS = 'true';
process.env.VITE_FIREBASE_PROJECT_ID = projectId;
process.env.VITE_FIREBASE_API_KEY = 'local-emulator-key';
process.env.VERCEL = '';
const app = initializeApp({ projectId }, 'order-email-emulator-test');
const auth = getAuth(app);
const db = getFirestore(app);
let smtp;

async function createSmtpSimulator() {
  const messages = [];
  const server = net.createServer((socket) => {
    socket.setEncoding('utf8');
    socket.write('220 local-smtp-simulator ESMTP\r\n');
    let buffer = '';
    let dataMode = false;
    let authLoginStep = 0;
    let authPlainPending = false;
    socket.on('data', (chunk) => {
      buffer += chunk;
      while (true) {
        if (dataMode) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end < 0) return;
          messages.push(buffer.slice(0, end));
          buffer = buffer.slice(end + 5);
          dataMode = false;
          socket.write('250 2.0.0 Accepted by local simulator\r\n');
          continue;
        }
        const lineEnd = buffer.indexOf('\r\n');
        if (lineEnd < 0) return;
        const line = buffer.slice(0, lineEnd);
        buffer = buffer.slice(lineEnd + 2);
        if (authPlainPending) {
          authPlainPending = false;
          socket.write('235 2.7.0 Authentication accepted by local simulator\r\n');
        } else if (authLoginStep === 1) {
          authLoginStep = 2;
          socket.write('334 UGFzc3dvcmQ6\r\n');
        } else if (authLoginStep === 2) {
          authLoginStep = 0;
          socket.write('235 2.7.0 Authentication accepted by local simulator\r\n');
        } else if (/^EHLO\b/i.test(line) || /^HELO\b/i.test(line)) {
          socket.write('250-local-smtp-simulator\r\n250-AUTH PLAIN LOGIN\r\n250 SIZE 10000000\r\n');
        } else if (/^AUTH PLAIN(?:\s+.*)?$/i.test(line)) {
          if (/^AUTH PLAIN\s+\S+/i.test(line)) socket.write('235 2.7.0 Authentication accepted by local simulator\r\n');
          else { authPlainPending = true; socket.write('334 \r\n'); }
        } else if (/^AUTH LOGIN$/i.test(line)) {
          authLoginStep = 1;
          socket.write('334 VXNlcm5hbWU6\r\n');
        } else if (/^(MAIL FROM|RCPT TO):?/i.test(line)) {
          socket.write('250 2.1.0 Accepted by local simulator\r\n');
        } else if (/^DATA$/i.test(line)) {
          dataMode = true;
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
        } else if (/^(RSET|NOOP)$/i.test(line)) {
          socket.write('250 2.0.0 OK\r\n');
        } else if (/^QUIT$/i.test(line)) {
          socket.write('221 2.0.0 Bye\r\n');
          socket.end();
        } else {
          socket.write('250 2.0.0 OK\r\n');
        }
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    server,
    messages,
    port: server.address().port,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

function responseRecorder() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    end(value) { this.bytes = value; },
  };
}

function makeBody(overrides = {}) {
  return {
    orderId: 'order-demo-1',
    recipientType: 'cliente',
    subject: 'Pedido de teste da interface',
    body: 'Mensagem fictícia para validação do envio local.',
    ...overrides,
  };
}

async function call(handler, idToken, body) {
  const req = { method: 'POST', headers: { authorization: `Bearer ${idToken}` }, body };
  const res = responseRecorder();
  await handler(req, res);
  return res;
}

async function callPdf(handler, idToken, body) {
  const req = { method: 'POST', headers: { authorization: `Bearer ${idToken}` }, body };
  const res = responseRecorder();
  await handler(req, res);
  return res;
}

after(async () => {
  if (smtp) await smtp.close();
  try { await auth.deleteUser(uid); } catch {}
  await deleteApp(app);
});

it('authenticates against emulators, reads same-tenant order data, limits recipients, persists idempotency, and sends only to local SMTP', async () => {
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  try { await auth.deleteUser(uid); } catch {}
  await auth.createUser({ uid, email, password, emailVerified: true, displayName: 'Vendedor Demo' });

  await Promise.all([
    db.doc(`tenantModuleConfig/${tenantId}`).set({
      schemaVersion: 2,
      tenantId,
      enabledModules: { cadastro: true, pedidos: true, financeiro: true, relatorios: true, faturamento: true, crm: true },
      enabledFeatures: { priceLists: false, clientStatusReport: false, creditHold: false, bulkOrders: false, subcommission: false, customerOrderLink: false },
      updatedAt: new Date(),
      updatedBy: 'emulator-fixture',
      lastAuditEventId: 'fixture-event',
    }),
    db.doc(`usuarios/${uid}`).set({
      id: uid, nome: 'Vendedor Demo', email, role: 'Representante', ativo: true,
      empresaRepresentacaoId: tenantId,
      permissoes: { verTodasVendas: true, criarPedidos: true, editarPedidos: true, verClientes: true, verRepresentadas: true },
    }),
    db.doc(`empresas/${tenantId}`).set({ id: tenantId, nomeFantasia: 'Empresa Demo' }),
    db.doc('clientes/client-demo-1').set({ id: 'client-demo-1', empresaRepresentacaoId: tenantId, nomeFantasia: 'Cliente Exemplo', email: 'client@example.test' }),
    db.doc('representadas/represented-demo-1').set({ id: 'represented-demo-1', empresaRepresentacaoId: tenantId, nomeFantasia: 'Fábrica Exemplo', email: 'factory@example.test' }),
    db.doc('pedidos/order-demo-1').set({
      id: 'order-demo-1', numeroPedido: 'DEMO-001', clienteId: 'client-demo-1', representadaId: 'represented-demo-1',
      dataPedido: '2026-12-08', itens: [{ id: 'item-demo-1', codigo: 'SKU-DEMO-001', descricao: 'Produto de demonstração', quantidade: 1, precoUnitario: 10, totalItem: 10 }],
      valorSubtotal: 10, valorTotal: 10, comissaoPercentual: 5, valorComissao: 0.5, status: 'Pendente',
      empresaRepresentacaoId: tenantId, createdByUserId: uid,
    }),
  ]);

  const signIn = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=local-emulator-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  assert.equal(signIn.ok, true, 'the fictitious account must authenticate in the Auth emulator');
  const { idToken } = await signIn.json();

  smtp = await createSmtpSimulator();
  process.env.EMAIL_GMAIL_USER_EMP_42 = 'sender@example.test';
  process.env.EMAIL_GMAIL_PASS_EMP_42 = 'fake-only-simulator-password';
  delete process.env.REPRESENTAPRO_SMTP_SIMULATOR;
  delete process.env.REPRESENTAPRO_SMTP_SIMULATOR_PORT;

  const { handleOrderEmailSendRequest } = await import('../api/email/send.ts');
  const externalPdf = await call(handleOrderEmailSendRequest, idToken, makeBody({ pdfBase64: 'ZmFrZSBwZGY=' }));
  assert.equal(externalPdf.statusCode, 400, 'the API must reject client-supplied PDF bytes');
  assert.equal(smtp.messages.length, 0);

  const blocked = await call(handleOrderEmailSendRequest, idToken, makeBody());
  assert.equal(blocked.statusCode, 503, 'missing simulator flag must fail closed before reserving or connecting');
  assert.equal(smtp.messages.length, 0, 'no message may leave before simulator authorization');
  assert.equal((await db.doc(`emailSendLimits/${uid}`).get()).exists, false, 'blocked test mode must not reserve a send attempt');

  process.env.REPRESENTAPRO_SMTP_SIMULATOR = 'true';
  process.env.REPRESENTAPRO_SMTP_SIMULATOR_PORT = String(smtp.port);
  const sent = await call(handleOrderEmailSendRequest, idToken, makeBody());
  assert.equal(sent.statusCode, 200, sent.body?.error || 'safe server response did not confirm send');
  assert.deepEqual(smtp.messages.length, 1);
  assert.match(smtp.messages[0], /To: client@example\.test/i);
  assert.match(smtp.messages[0], /application\/pdf/i);
  assert.match(smtp.messages[0], /Pedido_DEMO-001\.pdf/i);
  const attachmentStart = smtp.messages[0].toLowerCase().indexOf('content-type: application/pdf');
  const attachmentHeadersEnd = smtp.messages[0].indexOf('\r\n\r\n', attachmentStart);
  const attachmentEnd = smtp.messages[0].indexOf('\r\n--', attachmentHeadersEnd + 4);
  const encodedAttachment = attachmentHeadersEnd >= 0 && attachmentEnd > attachmentHeadersEnd
    ? smtp.messages[0].slice(attachmentHeadersEnd + 4, attachmentEnd)
    : '';
  assert.ok(encodedAttachment, 'the attachment must be a generated PDF MIME part');
  const decodedAttachment = Buffer.from(encodedAttachment.replace(/\s/g, ''), 'base64');
  assert.ok(decodedAttachment.subarray(0, 5).equals(Buffer.from('%PDF-')));
  assert.ok(decodedAttachment.toString('latin1').includes('DEMO-001'));
  assert.ok(decodedAttachment.toString('latin1').includes('SKU-DEMO-001'));

  const duplicate = await call(handleOrderEmailSendRequest, idToken, makeBody());
  assert.equal(duplicate.statusCode, 409);
  assert.equal(smtp.messages.length, 1, 'an unchanged operation must not be sent twice');

  const supplier = await call(handleOrderEmailSendRequest, idToken, makeBody({ recipientType: 'fornecedor', subject: 'Cópia para fábrica' }));
  assert.equal(supplier.statusCode, 200);
  assert.match(smtp.messages[1], /To: factory@example\.test/i);

  const { handleOrderEmailPdfRequest } = await import('../api/email/pdf.ts');
  const downloaded = await callPdf(handleOrderEmailPdfRequest, idToken, { orderId: 'order-demo-1' });
  assert.equal(downloaded.statusCode, 200);
  assert.equal(downloaded.headers['content-type'], 'application/pdf');
  assert.ok(Buffer.from(downloaded.bytes).subarray(0, 5).equals(Buffer.from('%PDF-')));
  assert.ok(Buffer.from(downloaded.bytes).toString('latin1').includes('DEMO-001'));
});
