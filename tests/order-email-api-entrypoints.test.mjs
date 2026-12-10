import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { build } from 'esbuild';
import { test } from 'node:test';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

test('server PDF and email API entrypoints bundle and load with Node ESM imports', async () => {
  const outputDir = await mkdtemp(join(process.cwd(), '.tmp-order-email-api-'));
  try {
    await build({
      entryPoints: {
        pdf: resolve('api/email/pdf.ts'),
        send: resolve('api/email/send.ts'),
      },
      outdir: outputDir,
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
      target: 'node24',
      outExtension: { '.js': '.mjs' },
    });

    const [pdfRoute, emailRoute] = await Promise.all([
      import(pathToFileURL(join(outputDir, 'pdf.mjs')).href),
      import(pathToFileURL(join(outputDir, 'send.mjs')).href),
    ]);

    assert.equal(typeof pdfRoute.default, 'function');
    assert.equal(typeof emailRoute.default, 'function');

    const handlerCases = [
      [pdfRoute.default, { orderId: 'fixture-order' }],
      [emailRoute.default, { orderId: 'fixture-order', recipientType: 'cliente', subject: 'Teste', body: 'Pedido fictício' }],
    ];
    for (const [handler, body] of handlerCases) {
      const response = {
        statusCode: 200,
        headers: {},
        body: '',
        setHeader(name, value) { this.headers[name] = value; },
        end(body) { this.body = body; },
      };
      await handler({ method: 'POST', headers: {}, body }, response);
      assert.equal(response.statusCode, 401);
      assert.match(response.body, /Entre novamente|sessão/i);
    }
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

function encodeFirestoreValue(value) {
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') return Number.isInteger(value)
    ? { integerValue: String(value) }
    : { doubleValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encodeFirestoreValue) } };
  if (value && typeof value === 'object') {
    return { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encodeFirestoreValue(item)])) } };
  }
  if (value === null) return { nullValue: null };
  throw new TypeError('Unsupported fictional Firestore fixture value.');
}

function encodeFirestoreDocument(data) {
  return { fields: Object.fromEntries(Object.entries(data).map(([key, value]) => [key, encodeFirestoreValue(value)])) };
}

function mockResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

test('Vercel preview PDF entrypoint validates a fictional session and returns a server PDF', async () => {
  const outputDir = await mkdtemp(join(process.cwd(), '.tmp-order-email-preview-pdf-'));
  const envKeys = [
    'VERCEL', 'VERCEL_ENV', 'NODE_ENV', 'VITE_USE_FIREBASE_EMULATORS',
    'FIREBASE_AUTH_EMULATOR_HOST', 'FIRESTORE_EMULATOR_HOST',
  ];
  const savedEnvironment = new Map(envKeys.map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  const fakeToken = 'fake-preview-id-token';
  const fakeUid = 'preview-user-1';
  const fakeEmail = 'preview-user@example.test';
  const fakeTenant = 'tenant-preview';
  const documents = {
    usuarios: {
      [fakeUid]: {
        id: fakeUid, email: fakeEmail, ativo: true, role: 'Representante',
        permissoes: { verTodasVendas: false }, empresaRepresentacaoId: fakeTenant,
      },
    },
    pedidos: {
      'order-preview-001': {
        id: 'order-preview-001', numeroPedido: 'PREVIEW-001', empresaRepresentacaoId: fakeTenant,
        createdByUserId: fakeUid, clienteId: 'client-preview-1', representadaId: 'represented-preview-1',
        dataPedido: '2026-12-10', status: 'Pendente',
        itens: [{ id: 'item-preview-1', codigo: 'SKU-DEMO-001', descricao: 'Produto fictício preview', quantidade: 1, precoUnitario: 12.34, totalItem: 12.34 }],
        valorSubtotal: 12.34, valorTotal: 12.34,
      },
    },
    clientes: { 'client-preview-1': { id: 'client-preview-1', empresaRepresentacaoId: fakeTenant } },
    representadas: { 'represented-preview-1': { id: 'represented-preview-1', empresaRepresentacaoId: fakeTenant } },
    empresas: { [fakeTenant]: { id: fakeTenant, nomeFantasia: 'Empresa de demonstração' } },
  };
  const fetchCalls = [];

  try {
    process.env.VERCEL = '1';
    process.env.VERCEL_ENV = 'preview';
    process.env.NODE_ENV = 'production';
    delete process.env.VITE_USE_FIREBASE_EMULATORS;
    delete process.env.FIREBASE_AUTH_EMULATOR_HOST;
    delete process.env.FIRESTORE_EMULATOR_HOST;

    globalThis.fetch = async (input, options = {}) => {
      const url = new URL(String(input));
      fetchCalls.push({ url, options });
      if (url.hostname === 'identitytoolkit.googleapis.com' && url.pathname.endsWith('/accounts:lookup')) {
        assert.equal(JSON.parse(options.body).idToken, fakeToken);
        return mockResponse({ users: [{ localId: fakeUid, email: fakeEmail, emailVerified: true }] });
      }
      if (url.hostname === 'firestore.googleapis.com') {
        assert.equal(options.headers.Authorization, `Bearer ${fakeToken}`);
        const documentPath = decodeURIComponent(url.pathname.split('/documents/').at(-1));
        const [collectionName, documentId] = documentPath.split('/');
        const document = documents[collectionName]?.[documentId];
        return document ? mockResponse(encodeFirestoreDocument(document)) : mockResponse({}, 404);
      }
      throw new Error('Unexpected external request in preview PDF test.');
    };

    await build({
      entryPoints: { pdf: resolve('api/email/pdf.ts') },
      outdir: outputDir,
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
      target: 'node24',
      outExtension: { '.js': '.mjs' },
    });
    const pdfRoute = await import(pathToFileURL(join(outputDir, 'pdf.mjs')).href);
    const response = {
      statusCode: 200,
      headers: {},
      body: undefined,
      setHeader(name, value) { this.headers[name] = value; },
      end(body) { this.body = body; },
    };

    await pdfRoute.default({
      method: 'POST',
      headers: { authorization: `Bearer ${fakeToken}` },
      body: { orderId: 'order-preview-001' },
    }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['Content-Type'], 'application/pdf');
    assert.ok(Buffer.from(response.body).subarray(0, 5).equals(Buffer.from('%PDF-')));
    assert.ok(Buffer.from(response.body).toString('latin1').includes('PREVIEW-001'));
    assert.ok(fetchCalls.some(({ url }) => url.hostname === 'identitytoolkit.googleapis.com'));
    assert.equal(fetchCalls.filter(({ url }) => url.hostname === 'firestore.googleapis.com').length, 5);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of savedEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(outputDir, { recursive: true, force: true });
  }
});
