import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canUseFeature, canUseModule, createDefaultFeatureFlags, createDefaultModuleFlags,
  createDefaultTenantModuleConfig, isFeatureEnabled, isModuleEnabled, MODULE_KEYS,
  FEATURE_KEYS, getModuleToggleRestriction, normalizeTenantModuleConfig,
} from './moduleRegistry.mjs';

const v2 = (patch = {}) => ({
  ...createDefaultTenantModuleConfig('tenant-a'),
  enabledModules: { ...createDefaultModuleFlags(), cadastro: true, ...patch.enabledModules },
  enabledFeatures: { ...createDefaultFeatureFlags(), ...patch.enabledFeatures },
});

test('catalog separates six core modules and six optional features; missing state fails closed', () => {
  assert.deepEqual(MODULE_KEYS, ['cadastro', 'pedidos', 'financeiro', 'relatorios', 'faturamento', 'crm']);
  assert.deepEqual(FEATURE_KEYS, ['priceLists', 'clientStatusReport', 'creditHold', 'bulkOrders', 'subcommission', 'customerOrderLink']);
  assert.deepEqual(Object.values(createDefaultModuleFlags()), Array(6).fill(false));
  assert.deepEqual(Object.values(createDefaultFeatureFlags()), Array(6).fill(false));
  assert.equal(isModuleEnabled(undefined, 'tenant-a', 'cadastro'), false);
});

test('schema v1 migration preserves prior feature flags and enables the core baseline', () => {
  const legacyFlags = Object.fromEntries(FEATURE_KEYS.map((key) => [key, key === 'priceLists' || key === 'bulkOrders']));
  const migrated = normalizeTenantModuleConfig({ schemaVersion: 1, tenantId: 'tenant-a', enabledModules: legacyFlags }, 'tenant-a');
  assert.equal(migrated.schemaVersion, 2);
  assert.equal(Object.values(migrated.enabledModules).every(Boolean), true);
  assert.deepEqual(migrated.enabledFeatures, legacyFlags);
  assert.equal(isFeatureEnabled(migrated, 'tenant-a', 'priceLists'), true);
});

test('wrong tenant, malformed map, dependency-invalid, and future schemas fail closed', () => {
  const malformed = [
    undefined,
    { schemaVersion: 3, tenantId: 'tenant-a' },
    { schemaVersion: 2, tenantId: 'tenant-b', enabledModules: {}, enabledFeatures: {} },
    { schemaVersion: 2, tenantId: 'tenant-a', enabledModules: 'yes', enabledFeatures: {} },
    v2({ enabledModules: { cadastro: false, pedidos: true } }),
    v2({ enabledFeatures: { bulkOrders: true } }),
  ];
  for (const config of malformed) {
    assert.equal(isModuleEnabled(config, 'tenant-a', 'pedidos'), false);
    assert.equal(isFeatureEnabled(config, 'tenant-a', 'bulkOrders'), false);
  }
});

test('feature availability requires both its own flag and every parent module', () => {
  const config = v2({ enabledModules: { financeiro: true, pedidos: true }, enabledFeatures: { creditHold: true } });
  assert.equal(isFeatureEnabled(config, 'tenant-a', 'creditHold'), true);
  assert.equal(isFeatureEnabled({ ...config, enabledModules: { ...config.enabledModules, pedidos: false } }, 'tenant-a', 'creditHold'), false);
  assert.equal(isFeatureEnabled(config, 'tenant-a', 'not-a-feature'), false);
});

test('module toggles allow activation after Cadastro and block only real dependents on disable', () => {
  const modules = { ...createDefaultModuleFlags(), cadastro: true };
  const features = createDefaultFeatureFlags();

  assert.equal(getModuleToggleRestriction('pedidos', modules, features), null);
  assert.equal(getModuleToggleRestriction('financeiro', modules, features), null);
  assert.equal(getModuleToggleRestriction('cadastro', modules, features), null);
  assert.equal(getModuleToggleRestriction('pedidos', createDefaultModuleFlags(), features), 'requires-cadastro');

  const withPedidos = { ...modules, pedidos: true };
  assert.equal(getModuleToggleRestriction('cadastro', withPedidos, features), 'has-dependents');
  assert.equal(getModuleToggleRestriction('pedidos', withPedidos, { ...features, bulkOrders: true }), 'has-dependents');
  assert.equal(getModuleToggleRestriction('pedidos', withPedidos, { ...features, subcommission: true }), null);
  assert.equal(getModuleToggleRestriction('not-a-module', modules, features), 'unknown-module');
});

test('front-end guards require enabled capability and internal permission', () => {
  const config = v2({ enabledModules: { cadastro: true, pedidos: true }, enabledFeatures: { bulkOrders: true } });
  assert.equal(canUseModule(config, 'tenant-a', 'pedidos', { role: 'Vendedor', permissoes: { verTodasVendas: true } }), true);
  assert.equal(canUseModule(config, 'tenant-a', 'pedidos', { role: 'Vendedor', permissoes: {} }), false);
  assert.equal(canUseFeature(config, 'tenant-a', 'bulkOrders', { role: 'Vendedor', permissoes: { criarPedidosEmLote: true } }), true);
  assert.equal(canUseFeature(config, 'tenant-a', 'bulkOrders', { role: 'Vendedor', permissoes: {} }), false);
  assert.equal(canUseModule({ ...config, enabledModules: { ...config.enabledModules, pedidos: false } }, 'tenant-a', 'pedidos', { role: 'Administrador' }), false);
  assert.equal(canUseModule(config, 'tenant-a', 'pedidos', { role: 'Administrador' }), true);
});
