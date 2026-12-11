import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const projectId = 'demo-millenium-fiscal';
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
if (authHost !== '127.0.0.1:9099' || firestoreHost !== '127.0.0.1:8080' || process.env.GCLOUD_PROJECT !== projectId) {
  throw new Error('Execute somente com Auth/Firestore Emulators em loopback e projeto demo-millenium-fiscal.');
}

const key = randomUUID().replace(/-/g, '').slice(0, 10);
const password = 'demo-password-123';
const email = `operador-${key}@example.test`;
const uidApp = initializeApp({ projectId }, `fiscal-browser-${key}`);
const adminAuth = getAuth(uidApp);
const db = getFirestore(uidApp);
const chromiumPath = process.env.CHROMIUM_BIN || '/usr/bin/chromium';
const tempProfile = await mkdtemp(join(tmpdir(), 'representapro-fiscal-chrome-'));
let serverProcess;
let chromeProcess;
let socket;

async function createAccountAndOrder() {
  const signup = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  assert.equal(signup.status, 200, await signup.clone().text());
  const { localId } = await signup.json();
  await adminAuth.updateUser(localId, { emailVerified: true });
  await db.doc(`usuarios/${localId}`).set({
    id: localId, nome: 'Operador Fiscal Demo', email, role: 'Administrador', ativo: true,
    empresaRepresentacaoId: 'tenant-fiscal-demo',
    permissoes: { criarPedidos: true, editarPedidos: true, excluirPedidos: true, verTodasVendas: true },
  });
  await db.doc(`fiscal_demo_operators/${localId}`).set({ enabled: true, empresaRepresentacaoId: 'tenant-fiscal-demo' });
  await db.doc('empresas/tenant-fiscal-demo').set({
    id: 'tenant-fiscal-demo', nomeFantasia: 'Demo Fiscal', razaoSocial: 'Demo Fiscal Ltda',
    cnpj: '00000000000000', telefone: '', email, endereco: '', cidade: '', uf: 'MG', isDefault: true,
  });
  await db.doc('clientes/cliente-fiscal-demo').set({
    id: 'cliente-fiscal-demo', nomeFantasia: 'Cliente Demo', razaoSocial: 'Cliente Demo Ltda',
    cnpj: '11111111000111', endereco: '', cidade: 'Ubá', uf: 'MG', telefone: '', email: '', contato: '',
    empresaRepresentacaoId: 'tenant-fiscal-demo',
  });
  await db.doc('representadas/representada-fiscal-demo').set({
    id: 'representada-fiscal-demo', nomeFantasia: 'Fornecedor Demo', razaoSocial: 'Fornecedor Demo Ltda',
    cnpj: '22222222000122', comissaoPadrao: 0, telefone: '', email: '', segmento: 'Demo', contato: '',
    empresaRepresentacaoId: 'tenant-fiscal-demo',
  });
  const orderId = `ped-fiscal-${key}`;
  const orderNumber = `TESTE-FISCAL-${key}`;
  await db.doc(`pedidos/${orderId}`).set({
    id: orderId, operationType: 'revenda_propria', version: 1, numeroPedido: orderNumber,
    clienteId: 'cliente-fiscal-demo', representadaId: 'representada-fiscal-demo', dataPedido: '2026-12-11',
    itens: [{ id: 'item-demo', descricao: 'Produto fictício', quantidade: 1, precoUnitario: 15, totalItem: 15 }],
    valorSubtotal: 15, valorTotal: 15, comissaoPercentual: 0, valorComissao: 0,
    status: 'Aguardando aprovação', empresaRepresentacaoId: 'tenant-fiscal-demo', createdByUserId: localId,
  });
  return { uid: localId, orderId, orderNumber };
}

async function waitForUrl(url, attempts = 60) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return response;
    } catch { /* the local server is still starting */ }
    await delay(250);
  }
  throw new Error(`Servidor local não respondeu em ${url}.`);
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const pending = new Map();
    let commandId = 0;
    ws.addEventListener('open', () => resolve({
      call(method, params = {}) {
        const id = ++commandId;
        ws.send(JSON.stringify({ id, method, params }));
        return new Promise((res, rej) => {
          const timer = setTimeout(() => { pending.delete(id); rej(new Error(`Chrome CDP timeout: ${method}`)); }, 10000);
          pending.set(id, { res, rej, timer });
        });
      },
      onEvent(callback) {
        ws.addEventListener('message', (event) => {
          const message = JSON.parse(event.data);
          if (message.method) callback(message.method, message.params);
          if (message.id && pending.has(message.id)) {
            const entry = pending.get(message.id);
            clearTimeout(entry.timer);
            pending.delete(message.id);
            if (message.error) entry.rej(new Error(message.error.message));
            else entry.res(message.result);
          }
        });
      },
      close() { ws.close(); },
    }));
    ws.addEventListener('error', reject, { once: true });
  });
}

async function evaluate(cdp, expression) {
  const result = await cdp.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'Falha na avaliação do navegador.');
  return result.result?.value;
}

async function waitForText(cdp, text, attempts = 60) {
  for (let i = 0; i < attempts; i += 1) {
    if (await evaluate(cdp, `document.body?.innerText.includes(${JSON.stringify(text)})`)) return;
    await delay(250);
  }
  const body = await evaluate(cdp, 'document.body?.innerText.slice(-2000)');
  throw new Error(`Texto não apareceu no navegador: ${text}. Tela: ${body}`);
}

try {
  const { uid, orderId, orderNumber } = await createAccountAndOrder();
  const env = {
    ...process.env,
    NODE_ENV: 'development',
    VITE_FISCAL_SIMULATION: 'true',
    FIREBASE_AUTH_EMULATOR_HOST: authHost,
    FIRESTORE_EMULATOR_HOST: firestoreHost,
    GCLOUD_PROJECT: projectId,
  };
  serverProcess = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], { env, stdio: 'ignore' });
  await waitForUrl('http://127.0.0.1:3000/');

  chromeProcess = spawn(chromiumPath, [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=0',
    `--user-data-dir=${tempProfile}`, 'about:blank',
  ], { stdio: 'ignore' });
  let port;
  for (let i = 0; i < 60; i += 1) {
    try {
      const activePort = await readFile(join(tempProfile, 'DevToolsActivePort'), 'utf8');
      port = Number(activePort.split('\n')[0]);
      break;
    } catch { await delay(250); }
  }
  if (!port) throw new Error(`Chromium não iniciou o endpoint DevTools (${chromiumPath}).`);
  const targetsResponse = await fetch(`http://127.0.0.1:${port}/json/list`);
  const targets = await targetsResponse.json();
  const target = targets.find((item) => item.type === 'page');
  assert.ok(target?.webSocketDebuggerUrl, 'Chromium não abriu uma página controlável.');
  const cdp = await connectCdp(target.webSocketDebuggerUrl);
  socket = cdp;
  cdp.onEvent((method, params) => {
    if (method !== 'Fetch.requestPaused') return;
    const origin = new URL(params.request.url).origin;
    const allowed = new Set(['http://127.0.0.1:3000', 'http://127.0.0.1:9099', 'http://127.0.0.1:8080']);
    const command = allowed.has(origin) || origin === 'null'
      ? cdp.call('Fetch.continueRequest', { requestId: params.requestId })
      : cdp.call('Fetch.failRequest', { requestId: params.requestId, errorReason: 'Aborted' });
    void command.catch(() => {});
  });
  await cdp.call('Page.enable');
  await cdp.call('Runtime.enable');
  await cdp.call('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  await cdp.call('Page.navigate', { url: 'http://127.0.0.1:3000/' });
  await waitForText(cdp, 'Acessar o Sistema');
  const result = await evaluate(cdp, `(() => {
    const set = (selector, value) => {
      const el = document.querySelector(selector);
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    set('#login-email', ${JSON.stringify(email)});
    set('#password', ${JSON.stringify(password)});
    document.querySelector('button[type="submit"]').click();
    return true;
  })()`);
  assert.equal(result, true);
  await waitForText(cdp, 'Painel Geral');
  await evaluate(cdp, `document.querySelector('#tab-pedidos')?.click()`);
  await waitForText(cdp, orderNumber);
  await waitForText(cdp, 'Aprovar revenda');
  await evaluate(cdp, `([...document.querySelectorAll('button')].find((button) => button.innerText.trim() === 'Aprovar revenda'))?.click()`);
  await waitForText(cdp, 'Revenda própria · Aprovado');
  await evaluate(cdp, `([...document.querySelectorAll('button')].find((button) => button.innerText.trim() === 'Abrir simulação fiscal'))?.click()`);
  await waitForText(cdp, 'Simular pedido');
  await evaluate(cdp, `([...document.querySelectorAll('button')].find((button) => button.innerText.trim() === 'Simular pedido'))?.click()`);
  await waitForText(cdp, 'Simulado · SIM-');
  assert.equal(await evaluate(cdp, `document.body.innerText.includes('Enviar por E-mail') || document.body.innerText.includes('Enviar via WhatsApp')`), false);
  const saved = (await db.doc(`fiscal_demo_operations/${orderId}`).get()).data();
  assert.equal(saved?.operatorUid, uid);
  assert.equal(saved?.state, 'simulado');
  console.log('Chromium: login fictício, autorização fiscal, aprovação, simulação idempotente e bloqueio de envios passaram.');
} finally {
  socket?.close();
  if (chromeProcess && !chromeProcess.killed) chromeProcess.kill('SIGTERM');
  if (serverProcess && !serverProcess.killed) serverProcess.kill('SIGTERM');
  await deleteApp(uidApp);
  await rm(tempProfile, { recursive: true, force: true });
}
