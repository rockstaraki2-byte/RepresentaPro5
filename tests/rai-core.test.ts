import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_RAI_POLICY,
  InMemoryRaiAuditLog,
  InMemoryRaiBindingRegistry,
  RaiEngine,
  type RaiPrincipal,
  type RaiReadOnlyDataSource,
} from '../src/rai/core';
import {
  RAI_DEMO_ACCOUNT_ID,
  RAI_DEMO_INTERNAL_CHANNEL_ID,
  RAI_DEMO_TENANT_ID,
  RAI_DEMO_WHATSAPP_CHANNEL_ID,
  createRaiDemoEnvironment,
} from '../src/rai/demo';

function createEngineFixture(options: { maxRequestsPerWindow?: number; count?: number } = {}) {
  const bindings = new InMemoryRaiBindingRegistry();
  const audit = new InMemoryRaiAuditLog();
  const principal: RaiPrincipal = {
    accountId: 'fake-account-a',
    tenantId: 'fake-tenant-a',
    authenticated: true,
    permissions: { readPendingOrderCount: true },
  };
  bindings.bind({ accountId: principal.accountId, tenantId: principal.tenantId, channel: 'internal', channelId: 'fake-console-a' });
  let reads = 0;
  const source: RaiReadOnlyDataSource = {
    countPendingOrders(tenantId) {
      reads += 1;
      assert.equal(tenantId, 'fake-tenant-a');
      return options.count ?? 2;
    },
  };
  let currentTime = 1_000;
  const engine = new RaiEngine(
    bindings,
    source,
    audit,
    { ...DEFAULT_RAI_POLICY, maxRequestsPerWindow: options.maxRequestsPerWindow ?? 8 },
    () => currentTime,
  );
  return {
    engine,
    bindings,
    audit,
    principal,
    reads: () => reads,
    advanceTime: (milliseconds: number) => { currentTime += milliseconds; },
  };
}

test('internal console and simulated WhatsApp share one read-only engine and fixture', async () => {
  const environment = createRaiDemoEnvironment();
  const query = 'Quantos pedidos pendentes?';
  const internal = await environment.runInternalQuery(query);
  const whatsapp = await environment.whatsapp.receive({ fromAccountId: RAI_DEMO_ACCOUNT_ID, text: query });

  assert.equal(internal.status, 'answered');
  assert.equal(internal.intent, 'pending_order_count');
  assert.equal(internal.message, 'Há 2 pedidos pendentes no conjunto autorizado.');
  assert.equal(internal.message, whatsapp.response.message);
  assert.equal(whatsapp.delivery, 'not-sent');
  assert.equal(whatsapp.mode, 'simulated');
});

test('reads only after authenticated permission and same-tenant active binding checks', async () => {
  const fixture = createEngineFixture();
  const crossTenantPrincipal = { ...fixture.principal, tenantId: 'fake-tenant-b' };
  const result = await fixture.engine.execute({
    principal: crossTenantPrincipal,
    channel: 'internal',
    channelId: 'fake-console-a',
    text: 'Quantos pedidos pendentes?',
  });

  assert.equal(result.status, 'denied');
  assert.equal(fixture.reads(), 0);

  const noPermission = await fixture.engine.execute({
    principal: { ...fixture.principal, permissions: { readPendingOrderCount: false } },
    channel: 'internal',
    channelId: 'fake-console-a',
    text: 'Quantos pedidos pendentes?',
  });
  assert.equal(noPermission.status, 'denied');
  assert.equal(fixture.reads(), 0);
});

test('revoked bindings stop subsequent reads and cannot be revoked by another account', async () => {
  const fixture = createEngineFixture();
  assert.equal(fixture.bindings.revoke('someone-else', 'internal', 'fake-console-a'), false);
  assert.equal(fixture.bindings.revoke(fixture.principal.accountId, 'internal', 'fake-console-a'), true);

  const result = await fixture.engine.execute({
    principal: fixture.principal,
    channel: 'internal',
    channelId: 'fake-console-a',
    text: 'Quantos pedidos pendentes?',
  });
  assert.equal(result.status, 'denied');
  assert.equal(fixture.reads(), 0);
});

test('an active channel cannot be rebound to a different account or tenant', () => {
  const fixture = createEngineFixture();
  assert.throws(() => fixture.bindings.bind({
    accountId: 'fake-account-b',
    tenantId: 'fake-tenant-b',
    channel: 'internal',
    channelId: 'fake-console-a',
  }), /vínculo ativo/i);
});

test('a revoked channel cannot be claimed by another account or tenant', () => {
  const fixture = createEngineFixture();
  assert.equal(fixture.bindings.revoke(fixture.principal.accountId, 'internal', 'fake-console-a'), true);
  assert.throws(() => fixture.bindings.bind({
    accountId: 'fake-account-b',
    tenantId: 'fake-tenant-b',
    channel: 'internal',
    channelId: 'fake-console-a',
  }), /associado a outra conta ou empresa/i);

  const restored = fixture.bindings.bind({
    accountId: fixture.principal.accountId,
    tenantId: fixture.principal.tenantId,
    channel: 'internal',
    channelId: 'fake-console-a',
  });
  assert.equal(restored.status, 'active');
});

test('unsupported questions do not query business data', async () => {
  const fixture = createEngineFixture();
  const result = await fixture.engine.execute({
    principal: fixture.principal,
    channel: 'internal',
    channelId: 'fake-console-a',
    text: 'Crie um pedido para amanhã.',
  });
  assert.equal(result.status, 'unsupported');
  assert.equal(fixture.reads(), 0);
});

test('input length and request budget bound local consumption', async () => {
  const fixture = createEngineFixture({ maxRequestsPerWindow: 1 });
  const request = {
    principal: fixture.principal,
    channel: 'internal' as const,
    channelId: 'fake-console-a',
    text: 'Quantos pedidos pendentes?',
  };
  assert.equal((await fixture.engine.execute({ ...request, text: 'x'.repeat(241) })).status, 'rejected');
  assert.equal((await fixture.engine.execute(request)).status, 'answered');
  assert.equal((await fixture.engine.execute(request)).status, 'limited');
  assert.equal(fixture.reads(), 1);
  fixture.advanceTime(DEFAULT_RAI_POLICY.rateLimitWindowMs + 1);
  assert.equal((await fixture.engine.execute(request)).status, 'answered');
});

test('audit stores outcome metadata without query, account, channel id, or response content', async () => {
  const fixture = createEngineFixture();
  const rawText = 'Quantos pedidos pendentes? CLIENTE-FICTICIO-998';
  await fixture.engine.execute({
    principal: fixture.principal,
    channel: 'internal',
    channelId: 'fake-console-a',
    text: rawText,
  });

  const serialized = JSON.stringify(fixture.audit.events);
  assert.equal(serialized.includes(rawText), false);
  assert.equal(serialized.includes(fixture.principal.accountId), false);
  assert.equal(serialized.includes(fixture.principal.tenantId), false);
  assert.equal(serialized.includes('fake-console-a'), false);
  assert.equal(fixture.audit.events[0].intent, 'pending_order_count');
  assert.equal(DEFAULT_RAI_POLICY.paidIntegrationsEnabled, false);
});

test('demo channel can be revoked and restored without connecting to an external service', async () => {
  const environment = createRaiDemoEnvironment();
  assert.equal(environment.bindings.revoke(
    RAI_DEMO_ACCOUNT_ID,
    'whatsapp-simulated',
    RAI_DEMO_WHATSAPP_CHANNEL_ID,
  ), true);

  const denied = await environment.whatsapp.receive({ fromAccountId: RAI_DEMO_ACCOUNT_ID, text: 'Quantos pedidos pendentes?' });
  assert.equal(denied.response.status, 'denied');

  environment.bindings.bind({
    accountId: RAI_DEMO_ACCOUNT_ID,
    tenantId: RAI_DEMO_TENANT_ID,
    channel: 'whatsapp-simulated',
    channelId: RAI_DEMO_WHATSAPP_CHANNEL_ID,
  });
  const restored = await environment.whatsapp.receive({ fromAccountId: RAI_DEMO_ACCOUNT_ID, text: 'Quantos pedidos pendentes?' });
  assert.equal(restored.response.status, 'answered');
  assert.equal(restored.delivery, 'not-sent');
  assert.ok(RAI_DEMO_INTERNAL_CHANNEL_ID.startsWith('demo-'));
});
