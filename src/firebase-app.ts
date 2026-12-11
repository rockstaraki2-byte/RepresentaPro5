import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, type User as FirebaseUser } from 'firebase/auth';
import { firebasePublicConfig } from './firebasePublicConfig.mjs';
import { FISCAL_DEMO_PROJECT } from './fiscalSimulation';

export const fiscalDemoEnabled = import.meta.env.DEV
  && import.meta.env.VITE_FISCAL_SIMULATION === 'true';
const emulatorsEnabled = import.meta.env.DEV
  && (import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true' || fiscalDemoEnabled);

// Firebase web configuration is public by design. Restrict this key to the
// production domains in Google Cloud; it is not an authorization mechanism.
const firebaseConfig = {
  ...firebasePublicConfig,
  ...(emulatorsEnabled ? {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'local-emulator-key',
    projectId: fiscalDemoEnabled
      ? FISCAL_DEMO_PROJECT
      : import.meta.env.VITE_FIREBASE_PROJECT_ID || 'demo-representapro-email',
  } : {}),
};
export const SYSTEM_ADMIN_EMAIL = 'rockstaraki2@gmail.com';
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

if (emulatorsEnabled) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
}

export function isSystemAdminAccount(user: FirebaseUser | null | undefined): boolean {
  return Boolean(user?.emailVerified && user.email?.toLowerCase() === SYSTEM_ADMIN_EMAIL);
}
