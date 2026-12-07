import {
  InMemoryRaiAuditLog,
  InMemoryRaiBindingRegistry,
  RaiEngine,
  type RaiExecutionResult,
  type RaiPrincipal,
} from './core';
import { SimulatedWhatsAppAdapter } from './whatsappSimulator';

export const RAI_DEMO_ACCOUNT_ID = 'demo-sales-account-01';
export const RAI_DEMO_TENANT_ID = 'demo-company-alpha';
export const RAI_DEMO_INTERNAL_CHANNEL_ID = 'demo-internal-console';
export const RAI_DEMO_WHATSAPP_CHANNEL_ID = 'demo-whatsapp-channel';

interface FakeOrder {
  readonly tenantId: string;
  readonly status: 'pending' | 'approved' | 'cancelled';
}

const FAKE_ORDERS: readonly FakeOrder[] = Object.freeze([
  { tenantId: RAI_DEMO_TENANT_ID, status: 'pending' },
  { tenantId: RAI_DEMO_TENANT_ID, status: 'approved' },
  { tenantId: RAI_DEMO_TENANT_ID, status: 'pending' },
  { tenantId: 'demo-company-beta', status: 'pending' },
]);

class FakeSalesDataSource {
  async countPendingOrders(tenantId: string): Promise<number> {
    return FAKE_ORDERS.filter((order) => order.tenantId === tenantId && order.status === 'pending').length;
  }
}

export interface RaiDemoEnvironment {
  readonly principal: RaiPrincipal;
  readonly bindings: InMemoryRaiBindingRegistry;
  readonly audit: InMemoryRaiAuditLog;
  readonly engine: RaiEngine;
  readonly whatsapp: SimulatedWhatsAppAdapter;
  runInternalQuery(text: string): Promise<RaiExecutionResult>;
}

export function createRaiDemoEnvironment(): RaiDemoEnvironment {
  const principal: RaiPrincipal = Object.freeze({
    accountId: RAI_DEMO_ACCOUNT_ID,
    tenantId: RAI_DEMO_TENANT_ID,
    authenticated: true,
    permissions: Object.freeze({ readPendingOrderCount: true }),
  });
  const bindings = new InMemoryRaiBindingRegistry();
  bindings.bind({
    accountId: principal.accountId,
    tenantId: principal.tenantId,
    channel: 'internal',
    channelId: RAI_DEMO_INTERNAL_CHANNEL_ID,
  });
  bindings.bind({
    accountId: principal.accountId,
    tenantId: principal.tenantId,
    channel: 'whatsapp-simulated',
    channelId: RAI_DEMO_WHATSAPP_CHANNEL_ID,
  });

  const audit = new InMemoryRaiAuditLog();
  const engine = new RaiEngine(bindings, new FakeSalesDataSource(), audit);
  const whatsapp = new SimulatedWhatsAppAdapter(
    engine,
    RAI_DEMO_WHATSAPP_CHANNEL_ID,
    (accountId) => accountId === principal.accountId ? principal : null,
  );

  return {
    principal,
    bindings,
    audit,
    engine,
    whatsapp,
    runInternalQuery: (text) => engine.execute({
      principal,
      channel: 'internal',
      channelId: RAI_DEMO_INTERNAL_CHANNEL_ID,
      text,
    }),
  };
}
