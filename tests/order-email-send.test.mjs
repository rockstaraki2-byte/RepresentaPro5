import assert from 'node:assert/strict';
import net from 'node:net';
import { after, describe, it } from 'node:test';
import nodemailer from 'nodemailer';
import {
  canSendOrderEmail,
  claimEmailSendAttempt,
  createFirebaseRestAdapters,
  createOrderEmailPdfHandler,
  createOrderEmailSendHandler,
  deriveOrderEmailIdempotencyHash,
  resolveTenantEmailEnvironmentNames,
  resolveTenantGmailCredentials,
  validateOrderEmailPayload,
} from '../src/orderEmailSendApi.mjs';
import {
  buildOrderEmailMailtoUrl,
  createOrderEmailPdfPayload,
  createOrderEmailPayload,
  measureSerializedRequestBytes,
  MAX_ORDER_EMAIL_REQUEST_BYTES,
  safeOrderEmailPdfFilename,
} from '../src/orderEmailClientLogic.mjs';
import { createOrderEmailSendMail, resolveOrderEmailRuntimeMode, resolveOrderEmailTransport } from '../src/orderEmailRuntime.mjs';
import { generateCanonicalOrderPdf } from '../src/orderEmailPdf.ts';

const FAKE_UID = 'user-demo-42';
const FAKE_EMAIL = 'seller@example.test';
const FAKE_TENANT = 'emp-42';
const FAKE_ID_TOKEN = 'fake-id-token-only-for-tests';
const FAKE_PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');

function makeRequestBody(overrides = {}) {
  return {
    orderId: 'order-demo-1',
    recipientType: 'cliente',
    subject: 'Pedido de teste',
    body: 'Mensagem fictícia para teste local.',
    ...overrides,
  };
}

function makeDocuments(overrides = {}) {
  return {
    usuarios: {
      [FAKE_UID]: {
        id: FAKE_UID,
        email: FAKE_EMAIL,
        ativo: true,
        role: 'Representante',
        permissoes: { criarPedidos: true, editarPedidos: true, verTodasVendas: false },
        empresaRepresentacaoId: FAKE_TENANT,
      },
    },
    pedidos: {
      'order-demo-1': {
        id: 'order-demo-1',
        numeroPedido: 'DEMO-001',
        empresaRepresentacaoId: FAKE_TENANT,
        createdByUserId: FAKE_UID,
        clienteId: 'client-demo-1',
        representadaId: 'represented-demo-1',
        dataPedido: '2026-12-08',
        status: 'Pendente',
        itens: [{ id: 'item-demo-1', codigo: 'SKU-TEST', descricao: 'Produto fictício', quantidade: 1, precoUnitario: 10, totalItem: 10 }],
        valorSubtotal: 10,
        valorTotal: 10,
      },
    },
    clientes: {
      'client-demo-1': { id: 'client-demo-1', empresaRepresentacaoId: FAKE_TENANT, email: 'client@example.test' },
    },
    representadas: {
      'represented-demo-1': { id: 'represented-demo-1', empresaRepresentacaoId: FAKE_TENANT, email: 'factory@example.test' },
    },
    empresas: {
      [FAKE_TENANT]: { id: FAKE_TENANT, nomeFantasia: 'Empresa Fictícia' },
    },
    ...overrides,
  };
}

function makeMemoryControlStore({ now = () => Date.parse('2026-12-08T12:00:00.000Z') } = {}) {
  let record = null;
  let generation = 0;
  const readControl = async () => record ? structuredClone(record) : null;
  const writeControl = async ({ control, updateTime, create }) => {
    if (create ? record !== null : !record || record.updateTime !== updateTime) {
      const error = new Error('Concurrent write');
      error.code = 'precondition-conflict';
      throw error;
    }
    record = { data: structuredClone(control), updateTime: `memory-version-${++generation}` };
  };
  return {
    readControl,
    writeControl,
    claim: (input) => claimEmailSendAttempt({ ...input, now, readControl, writeControl }),
    snapshot: () => structuredClone(record),
  };
}

function makeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    status(status) { this.statusCode = status; return this; },
    json(body) { this.body = body; return this; },
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    end(bytes) { this.bytes = bytes; },
  };
}

function makeHandler({
  documents = makeDocuments(),
  account = { uid: FAKE_UID, email: FAKE_EMAIL, emailVerified: true, disabled: false },
  environment = { EMAIL_GMAIL_USER_EMP_42: 'sender@example.test', EMAIL_GMAIL_PASS_EMP_42: 'fake-app-password' },
  reserveEmailSend = async () => ({ status: 'reserved' }),
  generatePdf = async () => FAKE_PDF,
  assertSendTransportReady = async () => {},
  sendMail = async () => {},
  verifyCalls,
  documentCalls,
  logger = { warn() {} },
} = {}) {
  return createOrderEmailSendHandler({
    verifyIdToken: async (token) => {
      verifyCalls?.push(token);
      return account;
    },
    getDocument: async (collection, id) => {
      documentCalls?.push(`${collection}/${id}`);
      return documents[collection]?.[id] || null;
    },
    reserveEmailSend,
    generatePdf,
    assertSendTransportReady,
    sendMail,
    environment,
    logger,
  });
}

async function invoke(handler, body = makeRequestBody(), authorization = `Bearer ${FAKE_ID_TOKEN}`) {
  const req = { method: 'POST', headers: { authorization }, body };
  const res = makeResponse();
  await handler(req, res);
  return res;
}

async function invokePdf(handler, body = { orderId: 'order-demo-1' }, authorization = `Bearer ${FAKE_ID_TOKEN}`) {
  const req = { method: 'POST', headers: { authorization }, body };
  const res = makeResponse();
  await handler(req, res);
  return res;
}

async function createFakeSmtpServer({ rejectAuth = false } = {}) {
  const receivedMessages = [];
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
          const terminator = buffer.indexOf('\r\n.\r\n');
          if (terminator < 0) return;
          receivedMessages.push(buffer.slice(0, terminator));
          buffer = buffer.slice(terminator + 5);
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
          socket.write(rejectAuth ? '535 5.7.8 Authentication failed\r\n' : '235 2.7.0 Authentication accepted by local simulator\r\n');
        } else if (authLoginStep === 1) {
          authLoginStep = 2;
          socket.write('334 UGFzc3dvcmQ6\r\n');
        } else if (authLoginStep === 2) {
          authLoginStep = 0;
          socket.write(rejectAuth ? '535 5.7.8 Authentication failed\r\n' : '235 2.7.0 Authentication accepted by local simulator\r\n');
        } else if (/^EHLO\b/i.test(line) || /^HELO\b/i.test(line)) {
          socket.write('250-local-smtp-simulator\r\n250-AUTH PLAIN LOGIN\r\n250 SIZE 10000000\r\n');
        } else if (/^AUTH PLAIN(?:\s+.*)?$/i.test(line)) {
          if (/^AUTH PLAIN\s+\S+/i.test(line)) {
            socket.write(rejectAuth ? '535 5.7.8 Authentication failed\r\n' : '235 2.7.0 Authentication accepted by local simulator\r\n');
          } else {
            authPlainPending = true;
            socket.write('334 \r\n');
          }
        } else if (/^AUTH LOGIN$/i.test(line)) {
          authLoginStep = 1;
          socket.write('334 VXNlcm5hbWU6\r\n');
        } else if (/^(MAIL FROM|RCPT TO):?/i.test(line)) {
          socket.write('250 2.1.0 Accepted by local simulator\r\n');
        } else if (/^DATA$/i.test(line)) {
          dataMode = true;
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
        } else if (/^RSET$/i.test(line)) {
          socket.write('250 2.0.0 Reset\r\n');
        } else if (/^NOOP$/i.test(line)) {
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
    port: server.address().port,
    receivedMessages,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

describe('tenant Gmail resolver and client fallback', () => {
  it('maps only canonical emp-<digits> IDs and preserves each digit string', () => {
    assert.deepEqual(resolveTenantEmailEnvironmentNames('emp-42'), {
      user: 'EMAIL_GMAIL_USER_EMP_42',
      password: 'EMAIL_GMAIL_PASS_EMP_42',
    });
    assert.deepEqual(resolveTenantEmailEnvironmentNames('emp-0042'), {
      user: 'EMAIL_GMAIL_USER_EMP_0042',
      password: 'EMAIL_GMAIL_PASS_EMP_0042',
    });
    for (const invalid of ['EMP-42', 'emp-', 'emp-42x', 'company-42', 42, null]) {
      assert.equal(resolveTenantEmailEnvironmentNames(invalid), null);
    }
  });

  it('reads only the matching tenant variables and has no global fallback', () => {
    const environment = {
      EMAIL_GMAIL_USER_EMP_42: 'sender-42@example.test',
      EMAIL_GMAIL_PASS_EMP_42: 'fake-pass-42',
      EMAIL_GMAIL_USER_EMP_43: 'sender-43@example.test',
      EMAIL_GMAIL_PASS_EMP_43: 'fake-pass-43',
      GMAIL_USER: 'global@example.test',
      GMAIL_APP_PASS: 'fake-global-pass',
    };
    assert.equal(resolveTenantGmailCredentials('emp-42', environment).username, 'sender-42@example.test');
    assert.equal(resolveTenantGmailCredentials('emp-43', environment).username, 'sender-43@example.test');
    assert.equal(resolveTenantGmailCredentials('emp-44', environment).configured, false);
    assert.equal(resolveTenantGmailCredentials('emp-x', environment).configured, false);
  });

  it('builds a minimal server request without PDF bytes and an explicit mailto draft without send semantics', () => {
    const payload = createOrderEmailPayload({
      orderId: 'order-demo-1',
      recipientType: 'cliente',
      subject: 'Pedido de teste',
      body: 'Mensagem fictícia',
    });
    assert.deepEqual(Object.keys(payload).sort(), ['body', 'orderId', 'recipientType', 'subject']);
    assert.deepEqual(createOrderEmailPdfPayload({ orderId: 'order-demo-1' }), { orderId: 'order-demo-1' });
    assert.ok(measureSerializedRequestBytes(payload) < MAX_ORDER_EMAIL_REQUEST_BYTES);
    const mailto = buildOrderEmailMailtoUrl({ recipient: 'client@example.test', subject: 'Pedido #1', body: 'Anexarei o PDF' });
    assert.match(mailto, /^mailto:client%40example\.test\?/);
    assert.doesNotMatch(mailto, /pdfBase64|fake-app-password|GMAIL_USER/);
    assert.equal(safeOrderEmailPdfFilename('../demo/1'), 'Pedido____demo_1.pdf');
  });
});

describe('runtime isolation and fail-closed SMTP policy', () => {
  it('does not enable Gmail in test mode when the simulator flag is absent', async () => {
    const testEnvironment = { NODE_ENV: 'test', EMAIL_GMAIL_USER_EMP_42: 'fake@example.test', EMAIL_GMAIL_PASS_EMP_42: 'fake-only' };
    let transportCreations = 0;
    assert.equal(resolveOrderEmailRuntimeMode(testEnvironment), 'disabled');
    assert.throws(() => resolveOrderEmailTransport(testEnvironment), /disabled outside/);
    const sendMail = createOrderEmailSendMail({
      environment: testEnvironment,
      createTransport: () => { transportCreations += 1; throw new Error('must not create any transport'); },
    });
    await assert.rejects(() => sendMail({}, { username: 'fake@example.test', password: 'fake-only' }));
    assert.equal(transportCreations, 0);
  });

  it('fails closed in the emulator without the local simulator flag, even with tenant variables present', async () => {
    const testEnvironment = {
      NODE_ENV: 'test', VITE_USE_FIREBASE_EMULATORS: 'true', VERCEL: '',
      EMAIL_GMAIL_USER_EMP_42: 'fake@example.test', EMAIL_GMAIL_PASS_EMP_42: 'fake-only',
    };
    let transportCreations = 0;
    assert.equal(resolveOrderEmailRuntimeMode(testEnvironment), 'emulator');
    assert.throws(() => resolveOrderEmailTransport(testEnvironment), /local SMTP simulator is not enabled/);
    const sendMail = createOrderEmailSendMail({
      environment: testEnvironment,
      createTransport: () => { transportCreations += 1; throw new Error('must not create any transport'); },
    });
    await assert.rejects(() => sendMail({}, { username: 'fake@example.test', password: 'fake-only' }));
    assert.equal(transportCreations, 0);
  });

  it('pins the simulated transport to loopback and disables Vercel previews', async () => {
    const preview = {
      NODE_ENV: 'production', VERCEL: '1', VERCEL_ENV: 'preview',
      REPRESENTAPRO_SMTP_SIMULATOR: 'true', REPRESENTAPRO_SMTP_SIMULATOR_PORT: '2525',
    };
    assert.equal(resolveOrderEmailRuntimeMode(preview), 'disabled');
    assert.throws(() => resolveOrderEmailTransport(preview), /disabled outside/);

    const emulator = {
      NODE_ENV: 'test', VITE_USE_FIREBASE_EMULATORS: 'true', VERCEL: '',
      REPRESENTAPRO_SMTP_SIMULATOR: 'true', REPRESENTAPRO_SMTP_SIMULATOR_PORT: '2525',
    };
    let actualOptions;
    const sendMail = createOrderEmailSendMail({
      environment: emulator,
      createTransport: (options) => {
        actualOptions = options;
        return { sendMail: async () => ({ accepted: ['test@example.test'] }) };
      },
    });
    await sendMail({}, { username: 'fake@example.test', password: 'fake-only' });
    assert.equal(actualOptions.host, '127.0.0.1');
    assert.equal(actualOptions.port, 2525);
    assert.equal(actualOptions.service, undefined);
  });
});

describe('server-side request validation and authorization', () => {
  it('renders a real server-side PDF from the fictional canonical order fixture', () => {
    const docs = makeDocuments();
    const pdf = generateCanonicalOrderPdf({
      order: docs.pedidos['order-demo-1'],
      client: docs.clientes['client-demo-1'],
      represented: docs.representadas['represented-demo-1'],
      company: docs.empresas[FAKE_TENANT],
    });
    assert.ok(pdf.subarray(0, 5).equals(Buffer.from('%PDF-')));
    assert.ok(pdf.subarray(Math.max(0, pdf.length - 1024)).includes(Buffer.from('%%EOF')));
    assert.ok(pdf.toString('latin1').includes('DEMO-001'));
    assert.ok(pdf.toString('latin1').includes('Produto fictício'));
  });

  it('rejects arbitrary recipient, sender, tenant, and credential fields', async () => {
    const handler = makeHandler();
    for (const extra of [
      { to: 'attacker@example.test' },
      { gmailUser: 'sender@example.test' },
      { gmailAppPass: 'fake-app-password' },
      { tenantId: 'emp-42' },
      { idempotencyKey: 'caller-controlled-key' },
      { fromName: 'Injected sender' },
      { pdfBase64: Buffer.from('external-pdf-bytes').toString('base64') },
    ]) {
      const response = await invoke(handler, { ...makeRequestBody(), ...extra });
      assert.equal(response.statusCode, 400);
      assert.equal(response.body.success, undefined);
    }
  });

  it('requires a bearer token and rejects an invalid token before reading Firestore', async () => {
    const documentCalls = [];
    const verifyCalls = [];
    const handler = makeHandler({ documentCalls, verifyCalls, account: null });
    assert.equal((await invoke(handler, makeRequestBody(), '')).statusCode, 401);
    const invalid = await invoke(handler);
    assert.equal(invalid.statusCode, 401);
    assert.deepEqual(documentCalls, []);
    assert.deepEqual(verifyCalls, [FAKE_ID_TOKEN]);
  });

  it('rejects invalid identities and oversized raw request lengths before reading Firestore', async () => {
    const documentCalls = [];
    const invalidUidHandler = makeHandler({
      account: { uid: '../unsafe', email: FAKE_EMAIL, emailVerified: true },
      documentCalls,
    });
    assert.equal((await invoke(invalidUidHandler)).statusCode, 401);
    assert.deepEqual(documentCalls, []);

    const oversizedHandler = makeHandler({ documentCalls });
    const request = { method: 'POST', headers: { authorization: `Bearer ${FAKE_ID_TOKEN}`, 'content-length': String(MAX_ORDER_EMAIL_REQUEST_BYTES + 1) }, body: makeRequestBody() };
    const response = makeResponse();
    await oversizedHandler(request, response);
    assert.equal(response.statusCode, 413);
    assert.match(response.body.error, /limite seguro/);
    assert.deepEqual(documentCalls, []);
  });

  it('rejects unverified, disabled, inactive, and email-mismatched accounts', async () => {
    const variants = [
      { account: { uid: FAKE_UID, email: FAKE_EMAIL, emailVerified: false }, profilePatch: {} },
      { account: { uid: FAKE_UID, email: FAKE_EMAIL, emailVerified: true, disabled: true }, profilePatch: {} },
      { account: { uid: FAKE_UID, email: FAKE_EMAIL, emailVerified: true }, profilePatch: { ativo: false } },
      { account: { uid: FAKE_UID, email: 'other@example.test', emailVerified: true }, profilePatch: {} },
    ];
    for (const { account, profilePatch } of variants) {
      const documents = makeDocuments();
      documents.usuarios[FAKE_UID] = { ...documents.usuarios[FAKE_UID], ...profilePatch };
      const response = await invoke(makeHandler({ documents, account }));
      assert.ok([401, 403].includes(response.statusCode));
    }
  });

  it('requires edit permission and ownership or authorized all-order access', () => {
    const ownOrder = { createdByUserId: FAKE_UID };
    assert.equal(canSendOrderEmail({ role: 'Vendedor', permissoes: { criarPedidos: false, editarPedidos: false, verTodasVendas: false } }, ownOrder, FAKE_UID), false);
    assert.equal(canSendOrderEmail({ role: 'Vendedor', permissoes: { criarPedidos: true, editarPedidos: false, verTodasVendas: false } }, ownOrder, FAKE_UID), false);
    assert.equal(canSendOrderEmail({ role: 'Vendedor', permissoes: { criarPedidos: false, editarPedidos: true, verTodasVendas: false } }, ownOrder, FAKE_UID), true);
    assert.equal(canSendOrderEmail({ role: 'Vendedor', permissoes: { criarPedidos: true, verTodasVendas: false } }, { createdByUserId: 'someone-else' }, FAKE_UID), false);
    assert.equal(canSendOrderEmail({ role: 'Representante', permissoes: { criarPedidos: true } }, { createdByUserId: 'someone-else' }, FAKE_UID), true);
    assert.equal(canSendOrderEmail({ role: 'Unknown', permissoes: { criarPedidos: true } }, ownOrder, FAKE_UID), false);
  });

  it('rejects a cross-tenant order or linked client before sending', async () => {
    const sendMailCalls = [];
    const otherTenantDocs = makeDocuments();
    otherTenantDocs.pedidos['order-demo-1'].empresaRepresentacaoId = 'emp-43';
    let response = await invoke(makeHandler({ documents: otherTenantDocs, sendMail: async (message) => sendMailCalls.push(message) }));
    assert.equal(response.statusCode, 404);

    const crossClientDocs = makeDocuments();
    crossClientDocs.clientes['client-demo-1'].empresaRepresentacaoId = 'emp-43';
    response = await invoke(makeHandler({ documents: crossClientDocs, sendMail: async (message) => sendMailCalls.push(message) }));
    assert.equal(response.statusCode, 404);
    assert.equal(sendMailCalls.length, 0);
  });

  it('generates the manual-download PDF from authorized canonical records only', async () => {
    let generatedContext;
    const handler = createOrderEmailPdfHandler({
      verifyIdToken: async () => ({ uid: FAKE_UID, email: FAKE_EMAIL, emailVerified: true }),
      getDocument: async (collection, id) => makeDocuments()[collection]?.[id] || null,
      generatePdf: async (context) => { generatedContext = context; return FAKE_PDF; },
    });
    const response = await invokePdf(handler);
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['content-type'], 'application/pdf');
    assert.equal(response.headers['cache-control'], 'private, no-store, max-age=0');
    assert.match(response.headers['content-disposition'], /Pedido_DEMO-001\.pdf/);
    assert.deepEqual(response.bytes, FAKE_PDF);
    assert.equal(generatedContext.order.id, 'order-demo-1');
    assert.equal(generatedContext.client.email, 'client@example.test');
    assert.equal(generatedContext.represented.email, 'factory@example.test');
    assert.equal(generatedContext.company.id, FAKE_TENANT);

    const rejectedExternalBytes = await invokePdf(handler, { orderId: 'order-demo-1', pdfBase64: FAKE_PDF.toString('base64') });
    assert.equal(rejectedExternalBytes.statusCode, 400);
    const unauthorized = await invokePdf(handler, { orderId: 'order-demo-1' }, '');
    assert.equal(unauthorized.statusCode, 401);
  });

  it('derives recipients from linked records for each existing recipient option', async () => {
    const sent = [];
    const handler = makeHandler({ sendMail: async (message) => sent.push(message) });
    for (const [recipientType, expected] of [
      ['cliente', ['client@example.test']],
      ['fornecedor', ['factory@example.test']],
      ['ambos', ['client@example.test', 'factory@example.test']],
    ]) {
      const response = await invoke(handler, makeRequestBody({ recipientType }));
      assert.equal(response.statusCode, 200);
      assert.deepEqual(sent.at(-1).to, expected);
      assert.deepEqual(sent.at(-1).from, { name: 'Empresa Fictícia', address: 'sender@example.test' });
      assert.equal(sent.at(-1).attachments[0].content.toString(), FAKE_PDF.toString());
    }
  });

  it('does not fall back to global Gmail variables when tenant variables are absent', async () => {
    let sendCount = 0;
    const response = await invoke(makeHandler({
      environment: { GMAIL_USER: 'global@example.test', GMAIL_APP_PASS: 'fake-global-pass' },
      sendMail: async () => { sendCount += 1; },
    }));
    assert.equal(response.statusCode, 503);
    assert.equal(response.body.needsFallback, true);
    assert.equal(sendCount, 0);
  });

  it('does not reserve or send when the handler is in test mode without the simulator flag', async () => {
    let reserveCount = 0;
    let sendCount = 0;
    const environment = {
      NODE_ENV: 'test', VITE_USE_FIREBASE_EMULATORS: 'true', VERCEL: '',
      EMAIL_GMAIL_USER_EMP_42: 'sender@example.test', EMAIL_GMAIL_PASS_EMP_42: 'fake-only',
    };
    const response = await invoke(makeHandler({
      environment,
      assertSendTransportReady: () => resolveOrderEmailTransport(environment),
      reserveEmailSend: async () => { reserveCount += 1; return { status: 'reserved' }; },
      sendMail: async () => { sendCount += 1; },
    }));
    assert.equal(response.statusCode, 503);
    assert.equal(reserveCount, 0);
    assert.equal(sendCount, 0);
  });

  it('rejects oversized server-generated PDFs, long body, and header injection', async () => {
    const oversizedPdf = Buffer.alloc(3_000_001, 0x20);
    oversizedPdf.write('%PDF-1.4', 0);
    oversizedPdf.write('%%EOF', oversizedPdf.length - 5);
    let reservations = 0;
    let sends = 0;
    const oversized = await invoke(makeHandler({
      generatePdf: async () => oversizedPdf,
      reserveEmailSend: async () => { reservations += 1; return { status: 'reserved' }; },
      sendMail: async () => { sends += 1; },
    }));
    assert.equal(oversized.statusCode, 413);
    assert.equal(reservations, 0);
    assert.equal(sends, 0);
    assert.equal(validateOrderEmailPayload(makeRequestBody({ pdfBase64: Buffer.from('external bytes').toString('base64') })).status, 400);
    assert.equal(validateOrderEmailPayload(makeRequestBody({ body: 'x'.repeat(12_001) })).status, 400);
    assert.equal(validateOrderEmailPayload(makeRequestBody({ subject: 'Pedido\r\nBcc: attacker@example.test' })).status, 400);
  });

  it('reports Gmail authentication failures without returning raw provider errors', async () => {
    const handler = makeHandler({
      sendMail: async () => {
        const error = new Error('SMTP AUTH rejected secret-value');
        error.code = 'EAUTH';
        throw error;
      },
    });
    const response = await invoke(handler);
    assert.equal(response.statusCode, 502);
    assert.match(response.body.error, /Gmail recusou a autenticação/);
    assert.doesNotMatch(JSON.stringify(response.body), /secret-value|fake-app-password|sender@example\.test/);
  });
});

describe('persistent rate limit and idempotency contract', () => {
  it('deduplicates an unchanged order send across handler instances, even after sent metadata changes', async () => {
    const store = makeMemoryControlStore();
    const sent = [];
    const documents = makeDocuments();
    const makeInstance = () => makeHandler({ documents, reserveEmailSend: store.claim, sendMail: async (message) => sent.push(message) });
    const instanceA = makeInstance();
    const instanceB = makeInstance();
    const first = await invoke(instanceA, makeRequestBody());
    assert.equal(first.statusCode, 200);
    documents.pedidos['order-demo-1'].foiEnviado = true;
    documents.pedidos['order-demo-1'].enviadoVia = 'E-mail';
    documents.pedidos['order-demo-1'].dataEnvio = '2026-12-08T12:01:00.000Z';
    const duplicate = await invoke(instanceB, makeRequestBody());
    assert.equal(duplicate.statusCode, 409);
    assert.equal(sent.length, 1);
  });

  it('allows at most five distinct send attempts across independent instances per 10-minute window', async () => {
    const store = makeMemoryControlStore();
    for (let index = 1; index <= 5; index += 1) {
      const result = await store.claim({ uid: FAKE_UID, tenantId: FAKE_TENANT, token: FAKE_ID_TOKEN, idempotencyHash: index.toString(16).padStart(64, '0') });
      assert.equal(result.status, 'reserved');
    }
    const rateLimited = await store.claim({ uid: FAKE_UID, tenantId: FAKE_TENANT, token: FAKE_ID_TOKEN, idempotencyHash: '6'.padStart(64, '0') });
    assert.equal(rateLimited.status, 'rate-limited');
    assert.equal(store.snapshot().data.rateCount, 5);
  });

  it('derives a stable fingerprint from the current order, tenant, recipients, and message', () => {
    const documents = makeDocuments();
    const order = documents.pedidos['order-demo-1'];
    const recipients = ['client@example.test'];
    const base = deriveOrderEmailIdempotencyHash({ tenantId: FAKE_TENANT, order, recipients, subject: 'Assunto', body: 'Corpo' });
    assert.equal(deriveOrderEmailIdempotencyHash({ tenantId: FAKE_TENANT, order: { ...order, foiEnviado: true, enviadoVia: 'E-mail' }, recipients, subject: 'Assunto', body: 'Corpo' }), base);
    assert.notEqual(deriveOrderEmailIdempotencyHash({ tenantId: 'emp-43', order, recipients, subject: 'Assunto', body: 'Corpo' }), base);
    assert.notEqual(deriveOrderEmailIdempotencyHash({ tenantId: FAKE_TENANT, order, recipients: ['factory@example.test'], subject: 'Assunto', body: 'Corpo' }), base);
    assert.notEqual(deriveOrderEmailIdempotencyHash({ tenantId: FAKE_TENANT, order, recipients, subject: 'Outro', body: 'Corpo' }), base);
  });

  it('retains every key for 24 hours after the last attempt, then resets after inactivity', async () => {
    let now = Date.parse('2026-12-08T12:00:00.000Z');
    const store = makeMemoryControlStore({ now: () => now });
    const first = { uid: FAKE_UID, tenantId: FAKE_TENANT, token: FAKE_ID_TOKEN, idempotencyHash: 'a'.repeat(64) };
    const second = { ...first, idempotencyHash: 'b'.repeat(64) };
    assert.equal((await store.claim(first)).status, 'reserved');
    now += 23 * 60 * 60 * 1000;
    assert.equal((await store.claim(second)).status, 'reserved');
    now += 60 * 60 * 1000;
    assert.equal((await store.claim(first)).status, 'duplicate');
    now += 23 * 60 * 60 * 1000;
    assert.equal((await store.claim(first)).status, 'reserved');
    assert.deepEqual(Object.keys(store.snapshot().data.requestKeys), ['a'.repeat(64)]);
    assert.equal(store.snapshot().data.rateCount, 1);
  });
});

describe('Firebase REST adapters', () => {
  it('checks a Firebase token through accounts:lookup before exposing verified identity', async () => {
    const calls = [];
    const adapters = createFirebaseRestAdapters({
      apiKey: 'local-test-key',
      projectId: 'demo-representapro-email',
      fetchImpl: async (url, options) => {
        calls.push({ url, options });
        return { ok: true, status: 200, json: async () => ({ users: [{ localId: FAKE_UID, email: FAKE_EMAIL, emailVerified: true }] }) };
      },
    });
    assert.deepEqual(await adapters.verifyIdToken(FAKE_ID_TOKEN), {
      uid: FAKE_UID,
      email: FAKE_EMAIL,
      emailVerified: true,
      disabled: false,
    });
    assert.match(calls[0].url, /accounts:lookup/);
    assert.equal(JSON.parse(calls[0].options.body).idToken, FAKE_ID_TOKEN);
  });

  it('returns no account for an invalid Firebase token', async () => {
    const adapters = createFirebaseRestAdapters({
      apiKey: 'local-test-key',
      projectId: 'demo-representapro-email',
      fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({}) }),
    });
    assert.equal(await adapters.verifyIdToken('invalid-fake-token'), null);
  });
});

describe('SMTP simulation with Nodemailer', () => {
  let simulator;
  after(async () => { if (simulator) await simulator.close(); });

  it('sends a tenant-derived message and PDF only to the local SMTP simulator', async () => {
    simulator = await createFakeSmtpServer();
    const environment = {
      NODE_ENV: 'test',
      VITE_USE_FIREBASE_EMULATORS: 'true',
      VERCEL: '',
      REPRESENTAPRO_SMTP_SIMULATOR: 'true',
      REPRESENTAPRO_SMTP_SIMULATOR_PORT: String(simulator.port),
      EMAIL_GMAIL_USER_EMP_42: 'sender@example.test',
      EMAIL_GMAIL_PASS_EMP_42: 'fake-only',
    };
    const sent = [];
    const sendMail = createOrderEmailSendMail({
      environment,
      createTransport: (options) => nodemailer.createTransport(options),
    });
    const handler = makeHandler({
      environment,
      assertSendTransportReady: () => resolveOrderEmailTransport(environment),
      sendMail: async (...args) => { sent.push(await sendMail(...args)); },
    });
    const response = await invoke(handler, makeRequestBody({ recipientType: 'ambos' }));
    assert.equal(response.statusCode, 200);
    assert.equal(sent.length, 1);
    assert.equal(simulator.receivedMessages.length, 1);
    assert.match(simulator.receivedMessages[0], /client@example\.test/);
    assert.match(simulator.receivedMessages[0], /factory@example\.test/);
    assert.match(simulator.receivedMessages[0], /application\/pdf/);
    assert.match(simulator.receivedMessages[0], /Pedido_DEMO-001\.pdf/);
  });
});
