import test from 'node:test';
import assert from 'node:assert/strict';
import { canUseModule, createDefaultModuleFlags, isModuleEnabled, MODULE_KEYS, normalizeTenantModuleConfig } from './moduleRegistry.mjs';

test('catalog contains the six approved modules and defaults every tenant to disabled', () => {
  assert.equal(MODULE_KEYS.length, 6);
  assert.deepEqual(Object.values(createDefaultModuleFlags()), Array(6).fill(false));
});

test('missing, wrong-tenant, malformed and future-version configurations fail closed', () => {
  for (const config of [undefined, null, { schemaVersion: 2, tenantId: 'tenant-a', enabledModules: { priceLists: true } },
    { schemaVersion: 1, tenantId: 'tenant-b', enabledModules: { priceLists: true } },
    { schemaVersion: 1, tenantId: 'tenant-a', enabledModules: 'yes' }]) {
    assert.equal(isModuleEnabled(config, 'tenant-a', 'priceLists'), false);
  }
});

test('only an explicit true flag enables a known module', () => {
  const config = { schemaVersion: 1, tenantId: 'tenant-a', enabledModules: { priceLists: true, bulkOrders: 1 } };
  assert.equal(isModuleEnabled(config, 'tenant-a', 'priceLists'), true);
  assert.equal(isModuleEnabled(config, 'tenant-a', 'bulkOrders'), false);
  assert.equal(isModuleEnabled(config, 'tenant-a', 'unknown'), false);
  assert.deepEqual(normalizeTenantModuleConfig(config, 'tenant-a').enabledModules.bulkOrders, false);
});

test('front-end guard requires both the tenant flag and the user permission', () => {
  const enabled = { schemaVersion: 1, tenantId: 'tenant-a', enabledModules: { priceLists: true } };
  const disabled = { schemaVersion: 1, tenantId: 'tenant-a', enabledModules: { priceLists: false } };
  assert.equal(canUseModule(enabled, 'tenant-a', 'priceLists', { role: 'Vendedor', permissoes: { verTabelaPrecos: true } }), true);
  assert.equal(canUseModule(enabled, 'tenant-a', 'priceLists', { role: 'Vendedor', permissoes: {} }), false);
  assert.equal(canUseModule(disabled, 'tenant-a', 'priceLists', { role: 'Administrador' }), false);
  assert.equal(canUseModule(enabled, 'tenant-a', 'priceLists', { role: 'Administrador' }), true);
});
