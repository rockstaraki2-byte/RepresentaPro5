export const MODULE_REGISTRY = Object.freeze([
  Object.freeze({ key: 'cadastro', label: 'Cadastro', permission: 'verClientes' }),
  Object.freeze({ key: 'pedidos', label: 'Pedidos', permission: 'verTodasVendas' }),
  Object.freeze({ key: 'financeiro', label: 'Financeiro', permission: 'verFinanceiro' }),
  Object.freeze({ key: 'relatorios', label: 'Relatórios', permission: 'verDashboard' }),
  Object.freeze({ key: 'faturamento', label: 'Faturamento', permission: 'verFinanceiro' }),
  Object.freeze({ key: 'crm', label: 'CRM', permission: 'verLeads' }),
]);

export const FEATURE_REGISTRY = Object.freeze([
  Object.freeze({ key: 'priceLists', label: 'Tabela de preços e condições', permission: 'verTabelaPrecos', parentModules: ['cadastro'] }),
  Object.freeze({ key: 'clientStatusReport', label: 'Relatório de clientes por status', permission: 'verRelatorioStatusClientes', parentModules: ['relatorios'] }),
  Object.freeze({ key: 'creditHold', label: 'Bloqueio de venda', permission: 'verBloqueioVenda', parentModules: ['financeiro', 'pedidos'] }),
  Object.freeze({ key: 'bulkOrders', label: 'Pedidos em lote', permission: 'criarPedidosEmLote', parentModules: ['pedidos'] }),
  Object.freeze({ key: 'subcommission', label: 'Comissão da comissão', permission: 'verSubcomissoes', parentModules: ['financeiro'] }),
  Object.freeze({ key: 'customerOrderLink', label: 'Portal do cliente', permission: 'gerenciarPortalCliente', parentModules: ['pedidos'] }),
]);

export const MODULE_KEYS = Object.freeze(MODULE_REGISTRY.map(({ key }) => key));
export const FEATURE_KEYS = Object.freeze(FEATURE_REGISTRY.map(({ key }) => key));
export const CONFIG_KEYS = Object.freeze([...MODULE_KEYS, ...FEATURE_KEYS]);

export function createDefaultModuleFlags() {
  return Object.fromEntries(MODULE_KEYS.map((key) => [key, false]));
}

export function createDefaultFeatureFlags() {
  return Object.fromEntries(FEATURE_KEYS.map((key) => [key, false]));
}

export function createDefaultTenantModuleConfig(tenantId) {
  return {
    schemaVersion: 2,
    tenantId,
    enabledModules: createDefaultModuleFlags(),
    enabledFeatures: createDefaultFeatureFlags(),
  };
}

function isBooleanMap(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && keys.every((key) => typeof value[key] === 'boolean')
    && Object.keys(value).every((key) => keys.includes(key));
}

function validDependencies(enabledModules, enabledFeatures) {
  const anyCommercialCapability = MODULE_KEYS.some((key) => key !== 'cadastro' && enabledModules[key])
    || FEATURE_KEYS.some((key) => enabledFeatures[key]);
  if (anyCommercialCapability && !enabledModules.cadastro) return false;
  return FEATURE_REGISTRY.every((feature) => !enabledFeatures[feature.key]
    || feature.parentModules.every((parent) => enabledModules[parent]));
}

/**
 * Migrate the former schema (six feature flags under enabledModules) in memory.
 * Existing v1 tenants keep their previous optional features and receive the
 * core modules enabled so the new hierarchy does not lock out existing work.
 * Missing, malformed, foreign-tenant, and future documents fail closed.
 */
export function normalizeTenantModuleConfig(config, expectedTenantId) {
  const fallback = createDefaultTenantModuleConfig(expectedTenantId);
  if (!config || config.tenantId !== expectedTenantId) return fallback;

  if (config.schemaVersion === 1 && isBooleanMap(config.enabledModules, FEATURE_KEYS)) {
    return {
      ...fallback,
      enabledModules: Object.fromEntries(MODULE_KEYS.map((key) => [key, true])),
      enabledFeatures: Object.fromEntries(FEATURE_KEYS.map((key) => [key, config.enabledModules[key]])),
    };
  }

  if (config.schemaVersion !== 2
    || !isBooleanMap(config.enabledModules, MODULE_KEYS)
    || !isBooleanMap(config.enabledFeatures, FEATURE_KEYS)
    || !validDependencies(config.enabledModules, config.enabledFeatures)) return fallback;

  return {
    schemaVersion: 2,
    tenantId: expectedTenantId,
    enabledModules: { ...config.enabledModules },
    enabledFeatures: { ...config.enabledFeatures },
  };
}

export function isModuleEnabled(config, tenantId, moduleKey) {
  if (!MODULE_KEYS.includes(moduleKey)) return false;
  return normalizeTenantModuleConfig(config, tenantId).enabledModules[moduleKey] === true;
}

export function isFeatureEnabled(config, tenantId, featureKey) {
  const feature = FEATURE_REGISTRY.find((item) => item.key === featureKey);
  if (!feature) return false;
  const normalized = normalizeTenantModuleConfig(config, tenantId);
  return normalized.enabledFeatures[featureKey] === true
    && feature.parentModules.every((parent) => normalized.enabledModules[parent] === true);
}

export function isCapabilityEnabled(config, tenantId, key) {
  return MODULE_KEYS.includes(key)
    ? isModuleEnabled(config, tenantId, key)
    : isFeatureEnabled(config, tenantId, key);
}

/**
 * Explain when a module switch must be blocked. Modules can only be enabled
 * after the foundational Cadastro module. A module can be disabled only
 * after its actual dependents are disabled.
 */
export function getModuleToggleRestriction(moduleKey, enabledModules, enabledFeatures) {
  if (!MODULE_KEYS.includes(moduleKey)) return 'unknown-module';

  const enabled = enabledModules?.[moduleKey] === true;
  if (!enabled) {
    return moduleKey !== 'cadastro' && enabledModules?.cadastro !== true
      ? 'requires-cadastro'
      : null;
  }

  const hasDependentModule = moduleKey === 'cadastro'
    && MODULE_KEYS.some((key) => key !== 'cadastro' && enabledModules?.[key] === true);
  const hasDependentFeature = FEATURE_REGISTRY.some((feature) =>
    enabledFeatures?.[feature.key] === true && feature.parentModules.includes(moduleKey));

  return hasDependentModule || hasDependentFeature ? 'has-dependents' : null;
}

/** UI navigation guard; Firestore Rules and API checks remain authoritative. */
export function canUseModule(config, tenantId, moduleKey, user) {
  const module = MODULE_REGISTRY.find((item) => item.key === moduleKey);
  if (!module || !isModuleEnabled(config, tenantId, moduleKey)) return false;
  return user?.role === 'Administrador' || user?.permissoes?.[module.permission] === true;
}

export function canUseFeature(config, tenantId, featureKey, user) {
  const feature = FEATURE_REGISTRY.find((item) => item.key === featureKey);
  if (!feature || !isFeatureEnabled(config, tenantId, featureKey)) return false;
  return user?.role === 'Administrador' || user?.permissoes?.[feature.permission] === true;
}
