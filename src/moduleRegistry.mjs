export const MODULE_REGISTRY = Object.freeze([
  Object.freeze({ key: 'priceLists', label: 'Tabela de preços e condições', permission: 'verTabelaPrecos' }),
  Object.freeze({ key: 'clientStatusReport', label: 'Relatório de clientes por status', permission: 'verRelatorioStatusClientes' }),
  Object.freeze({ key: 'creditHold', label: 'Bloqueio de venda', permission: 'verBloqueioVenda' }),
  Object.freeze({ key: 'bulkOrders', label: 'Pedidos em lote', permission: 'criarPedidosEmLote' }),
  Object.freeze({ key: 'subcommission', label: 'Comissão da comissão', permission: 'verSubcomissoes' }),
  Object.freeze({ key: 'customerOrderLink', label: 'Portal do cliente', permission: 'gerenciarPortalCliente' }),
]);

export const MODULE_KEYS = Object.freeze(MODULE_REGISTRY.map(({ key }) => key));

export function createDefaultModuleFlags() {
  return Object.fromEntries(MODULE_KEYS.map((key) => [key, false]));
}

/** Missing, malformed, or future-version documents fail closed. */
export function normalizeTenantModuleConfig(config, expectedTenantId) {
  const flags = createDefaultModuleFlags();
  if (!config || config.schemaVersion !== 1 || config.tenantId !== expectedTenantId
    || !config.enabledModules || typeof config.enabledModules !== 'object'
    || Array.isArray(config.enabledModules)) {
    return { schemaVersion: 1, tenantId: expectedTenantId, enabledModules: flags };
  }

  for (const key of MODULE_KEYS) {
    flags[key] = config.enabledModules[key] === true;
  }
  return { schemaVersion: 1, tenantId: expectedTenantId, enabledModules: flags };
}

export function isModuleEnabled(config, tenantId, moduleKey) {
  if (!MODULE_KEYS.includes(moduleKey)) return false;
  return normalizeTenantModuleConfig(config, tenantId).enabledModules[moduleKey] === true;
}

/** UI navigation guard; Firestore Rules and API checks remain authoritative. */
export function canUseModule(config, tenantId, moduleKey, user) {
  const module = MODULE_REGISTRY.find((item) => item.key === moduleKey);
  if (!module || !isModuleEnabled(config, tenantId, moduleKey)) return false;
  return user?.role === 'Administrador' || user?.permissoes?.[module.permission] === true;
}
