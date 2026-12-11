import test from 'node:test';
import assert from 'node:assert/strict';
import { validateDeploymentEnvironment } from '../scripts/deploymentEnvironment.mjs';

const firebaseLab = {
  VITE_FIREBASE_API_KEY: 'fake-lab-key',
  VITE_FIREBASE_AUTH_DOMAIN: 'representapro-lab.firebaseapp.com',
  VITE_FIREBASE_PROJECT_ID: 'representapro-lab',
  VITE_FIREBASE_STORAGE_BUCKET: 'representapro-lab.appspot.com',
  VITE_FIREBASE_MESSAGING_SENDER_ID: '000000000000',
  VITE_FIREBASE_APP_ID: '1:000000000000:web:lab',
};

test('ordinary production deployment keeps its existing Firebase configuration path', () => {
  assert.equal(validateDeploymentEnvironment({ VERCEL_ENV: 'production', VERCEL_PROJECT_NAME: 'representa-pro5' }).ok, true);
});

test('lab branch is blocked when Vercel points at another project or lacks lab configuration', () => {
  assert.equal(validateDeploymentEnvironment({ VERCEL_GIT_COMMIT_REF: 'lab', VERCEL_PROJECT_NAME: 'representa-pro5' }).ok, false);
  assert.equal(validateDeploymentEnvironment({ VERCEL_GIT_COMMIT_REF: 'lab', VERCEL_PROJECT_NAME: 'representapro-lab', VITE_REPRESENTAPRO_ENVIRONMENT: 'lab' }).ok, false);
});

test('lab deployment requires the exact project, explicit marker and complete public Firebase config', () => {
  assert.deepEqual(validateDeploymentEnvironment({
    VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'lab', VERCEL_PROJECT_NAME: 'representapro-lab',
    VITE_REPRESENTAPRO_ENVIRONMENT: 'lab', ...firebaseLab,
  }), { ok: true, mode: 'lab' });
  assert.equal(validateDeploymentEnvironment({
    VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'lab', VERCEL_PROJECT_NAME: 'representapro-lab',
    VITE_REPRESENTAPRO_ENVIRONMENT: 'lab', ...firebaseLab, VITE_FIREBASE_PROJECT_ID: 'representapro-b84c3',
  }).ok, false);
  assert.equal(validateDeploymentEnvironment({
    VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'lab', VERCEL_PROJECT_NAME: 'representapro-lab',
    VITE_REPRESENTAPRO_ENVIRONMENT: 'lab', ...firebaseLab, FIREBASE_PROJECT_ID: 'representapro-b84c3',
  }).ok, false);
});
