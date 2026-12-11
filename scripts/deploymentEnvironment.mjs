const requiredFirebaseKeys = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
];

export function validateDeploymentEnvironment(env) {
  const branch = env.VERCEL_GIT_COMMIT_REF || '';
  const project = env.VERCEL_PROJECT_NAME || '';
  const marker = env.VITE_REPRESENTAPRO_ENVIRONMENT || '';
  const isLabContext = branch === 'lab' || project === 'representapro-lab' || marker === 'lab';

  if (!isLabContext) return { ok: true, mode: 'legacy-production-config' };

  const missing = requiredFirebaseKeys.filter((key) => !env[key]);
  const isLab = project === 'representapro-lab'
    && marker === 'lab'
    && env.VITE_FIREBASE_PROJECT_ID === 'representapro-lab'
    && (!env.FIREBASE_PROJECT_ID || env.FIREBASE_PROJECT_ID === 'representapro-lab')
    && missing.length === 0;

  if (!isLab) {
    return {
      ok: false,
      message: `Laboratory deployment blocked: project, environment marker and Firebase configuration must target representapro-lab${missing.length ? `; missing ${missing.join(', ')}` : ''}.`,
    };
  }
  return { ok: true, mode: 'lab' };
}
