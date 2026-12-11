import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, type User as FirebaseUser } from 'firebase/auth';
import { firebasePublicConfig } from './firebasePublicConfig.mjs';

// Firebase web configuration is public by design. Restrict this key to the
// production domains in Google Cloud; it is not an authorization mechanism.
const isLabEnvironment = import.meta.env.VITE_REPRESENTAPRO_ENVIRONMENT === 'lab';
const useEmulators = import.meta.env.DEV && import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true';
const labFirebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || (useEmulators ? 'local-emulator-key' : ''),
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || (useEmulators ? 'localhost' : ''),
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || (useEmulators ? 'demo-representapro-modules' : ''),
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || (useEmulators ? 'demo-representapro-modules.appspot.com' : ''),
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || (useEmulators ? '000000000000' : ''),
  appId: import.meta.env.VITE_FIREBASE_APP_ID || (useEmulators ? '1:000000000000:web:local-emulator' : ''),
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || undefined,
};
if ((isLabEnvironment || useEmulators)
  && Object.entries(labFirebaseConfig).some(([key, value]) => key !== 'measurementId' && !value)) {
  throw new Error('A configuração Firebase do laboratório está incompleta.');
}

const firebaseConfig = {
  ...(isLabEnvironment || useEmulators ? labFirebaseConfig : firebasePublicConfig),
};
export const SYSTEM_ADMIN_EMAIL = 'rockstaraki2@gmail.com';
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

if (import.meta.env.DEV && import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true') {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
}

export function isSystemAdminAccount(user: FirebaseUser | null | undefined): boolean {
  return Boolean(user?.emailVerified && user.email?.toLowerCase() === SYSTEM_ADMIN_EMAIL);
}
