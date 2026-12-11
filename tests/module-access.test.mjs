import test from 'node:test';
import assert from 'node:assert/strict';
import { createModuleAccessResolver } from '../api/_lib/moduleAccess.mjs';

const identity = { uid: 'user-a', email: 'user-a@example.test', email_verified: true };
const profile = { id: 'user-a', email: identity.email, ativo: true, role: 'Vendedor', empresaRepresentacaoId: 'tenant-a', permissoes: { verTabelaPrecos: true } };
const enabledConfig = { schemaVersion: 1, tenantId: 'tenant-a', enabledModules: { priceLists: true } };
const deps = {
  verifyIdToken: async (token) => token === 'valid' ? identity : Promise.reject(new Error('invalid')),
  getUserProfile: async () => profile,
  getTenantConfig: async () => enabledConfig,
};
const resolve = (overrides = {}) => createModuleAccessResolver({ ...deps, ...overrides });
const request = { authorization: 'Bearer valid', tenantId: 'tenant-a', moduleKey: 'priceLists' };

test('API module guard allows a verified active tenant member with enabled module and permission', async () => {
  assert.equal((await resolve()(request)).allowed, true);
});

test('API module guard fails closed for missing auth, disabled config, permission, and tenant mismatch', async () => {
  assert.equal((await resolve()({ ...request, authorization: '' })).code, 'authentication_required');
  assert.equal((await resolve({ getTenantConfig: async () => undefined })(request)).code, 'module_disabled');
  assert.equal((await resolve({ getUserProfile: async () => ({ ...profile, permissoes: {} }) })(request)).code, 'module_permission_denied');
  assert.equal((await resolve()({ ...request, tenantId: 'tenant-b' })).code, 'tenant_access_denied');
  assert.equal((await resolve({ getUserProfile: async () => ({ ...profile, id: 'wrong-id' }) })(request)).code, 'active_profile_required');
  assert.equal((await resolve({ getUserProfile: async () => ({ ...profile, role: 'Unknown' }) })(request)).code, 'active_profile_required');
});

test('API module guard denies when authorization data is unavailable and permits tenant admin only when enabled', async () => {
  assert.equal((await resolve({ getTenantConfig: async () => { throw new Error('unavailable'); } })(request)).code, 'authorization_unavailable');
  const tenantAdmin = resolve({ getUserProfile: async () => ({ ...profile, role: 'Administrador', permissoes: {} }) });
  assert.equal((await tenantAdmin(request)).allowed, true);
  const disabledAdmin = resolve({ getUserProfile: async () => ({ ...profile, role: 'Administrador' }), getTenantConfig: async () => undefined });
  assert.equal((await disabledAdmin(request)).code, 'module_disabled');
});
