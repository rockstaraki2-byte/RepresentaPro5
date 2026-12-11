import { after, test } from 'node:test';
import assert from 'node:assert/strict';

const savedEnvironment = {
  VITE_REPRESENTAPRO_ENVIRONMENT: process.env.VITE_REPRESENTAPRO_ENVIRONMENT,
  VERCEL_PROJECT_NAME: process.env.VERCEL_PROJECT_NAME,
  VITE_FIREBASE_PROJECT_ID: process.env.VITE_FIREBASE_PROJECT_ID,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
};
delete process.env.VITE_REPRESENTAPRO_ENVIRONMENT;
delete process.env.VERCEL_PROJECT_NAME;
process.env.VITE_FIREBASE_PROJECT_ID = 'demo-module-api-test';
delete process.env.GEMINI_API_KEY;

const { handleOrderTextDraftRequest } = await import('../src/orderTextDraftApi.ts');

after(() => {
  for (const [key, value] of Object.entries(savedEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const uid = 'seller-module-api';
const email = 'seller@example.test';
const tenantId = 'tenant-module-api';
const token = `header.${Buffer.from(JSON.stringify({ sub: uid, email, email_verified: true })).toString('base64url')}.signature`;

function stringValue(value: string) { return { stringValue: value }; }
function boolValue(value: boolean) { return { booleanValue: value }; }
function integerValue(value: number) { return { integerValue: String(value) }; }
function mapValue(fields: Record<string, unknown>) { return { mapValue: { fields } }; }

function apiDocuments(pedidosEnabled: boolean) {
  const enabledModules = Object.fromEntries(
    ['cadastro', 'pedidos', 'financeiro', 'relatorios', 'faturamento', 'crm']
      .map((key) => [key, boolValue(key === 'cadastro' || (key === 'pedidos' && pedidosEnabled))]),
  );
  const enabledFeatures = Object.fromEntries(
    ['priceLists', 'clientStatusReport', 'creditHold', 'bulkOrders', 'subcommission', 'customerOrderLink']
      .map((key) => [key, boolValue(false)]),
  );
  return [
    { fields: {
      id: stringValue(uid), nome: stringValue('Vendedor Demo'), email: stringValue(email),
      role: stringValue('Vendedor'), ativo: boolValue(true),
      empresaRepresentacaoId: stringValue(tenantId),
      permissoes: mapValue({ criarPedidos: boolValue(true) }),
    } },
    { fields: {
      schemaVersion: integerValue(2), tenantId: stringValue(tenantId),
      enabledModules: mapValue(enabledModules), enabledFeatures: mapValue(enabledFeatures),
    } },
  ];
}

test('order draft API rejects a disabled tenant module before invoking the model', async () => {
  const documents = apiDocuments(false);
  const requests: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    requests.push(String(input));
    return { ok: true, json: async () => documents.shift() } as Response;
  };
  try {
    const result = await handleOrderTextDraftRequest(`Bearer ${token}`, 'Pedido fictício');
    assert.equal(result.status, 403);
    assert.equal(requests.length, 2, 'only profile and tenant configuration should be read');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('order draft API permits only the enabled tenant module before external configuration is checked', async () => {
  const documents = apiDocuments(true);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => documents.shift() } as Response);
  try {
    const result = await handleOrderTextDraftRequest(`Bearer ${token}`, 'Pedido fictício');
    assert.equal(result.status, 503, 'enabled module reaches the missing fake AI configuration check');
    assert.match(String(result.body.error), /não está configurado/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
