import { FEATURE_REGISTRY, MODULE_REGISTRY, isCapabilityEnabled } from '../../src/moduleRegistry.mjs';

const MODULE_BY_KEY = new Map([...MODULE_REGISTRY, ...FEATURE_REGISTRY].map((module) => [module.key, module]));

function bearerToken(header = '') {
  const match = /^Bearer\s+([^\s]+)$/i.exec(String(header));
  return match?.[1] || '';
}

/**
 * Shared authorization boundary for future module API routes. Admin SDK calls
 * bypass Firestore Rules, so each route must call this before reading/writing.
 */
export function createModuleAccessResolver({ verifyIdToken, getUserProfile, getTenantConfig }) {
  if (![verifyIdToken, getUserProfile, getTenantConfig].every((item) => typeof item === 'function')) {
    throw new TypeError('Module authorization requires token, profile, and tenant-config readers.');
  }

  return async function authorizeModuleRequest({ authorization, tenantId, moduleKey }) {
    const module = MODULE_BY_KEY.get(moduleKey);
    if (!module || typeof tenantId !== 'string' || !tenantId.trim()) {
      return { allowed: false, status: 400, code: 'invalid_module_scope' };
    }

    const token = bearerToken(authorization);
    if (!token) return { allowed: false, status: 401, code: 'authentication_required' };

    let identity;
    try {
      identity = await verifyIdToken(token);
    } catch {
      return { allowed: false, status: 401, code: 'invalid_session' };
    }
    if (!identity?.uid || identity.email_verified !== true) {
      return { allowed: false, status: 401, code: 'verified_session_required' };
    }

    let profile;
    try {
      profile = await getUserProfile(identity.uid);
    } catch {
      return { allowed: false, status: 503, code: 'authorization_unavailable' };
    }
    if (!profile || profile.id !== identity.uid || profile.ativo !== true
      || typeof profile.empresaRepresentacaoId !== 'string'
      || !['Administrador', 'Representante', 'Vendedor'].includes(profile.role)
      || String(profile.email || '').toLowerCase() !== String(identity.email || '').toLowerCase()) {
      return { allowed: false, status: 403, code: 'active_profile_required' };
    }

    const isSystemAdmin = identity.email_verified === true
      && String(identity.email || '').toLowerCase() === 'rockstaraki2@gmail.com';
    if (!isSystemAdmin && profile.empresaRepresentacaoId !== tenantId) {
      return { allowed: false, status: 403, code: 'tenant_access_denied' };
    }

    let config;
    try {
      config = await getTenantConfig(tenantId);
    } catch {
      return { allowed: false, status: 503, code: 'authorization_unavailable' };
    }
    if (!isCapabilityEnabled(config, tenantId, moduleKey)) {
      return { allowed: false, status: 403, code: 'module_disabled' };
    }

    const hasPermission = isSystemAdmin || profile.role === 'Administrador'
      || profile.permissoes?.[module.permission] === true;
    if (!hasPermission) return { allowed: false, status: 403, code: 'module_permission_denied' };

    return { allowed: true, uid: identity.uid, tenantId, moduleKey };
  };
}
