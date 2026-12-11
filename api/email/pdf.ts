import { firebasePublicConfig } from '../../src/firebasePublicConfig.mjs';
import { generateCanonicalOrderPdf } from '../../src/orderEmailPdf.js';
import {
  createFirebaseRestAdapters,
  createOrderEmailPdfHandler,
  EmailSendDependencyError,
} from '../../src/orderEmailSendApi.mjs';
import { resolveOrderEmailPdfRuntimeMode } from '../../src/orderEmailRuntime.mjs';

export const config = {
  api: { bodyParser: { sizeLimit: '32kb' } },
};

const runtimeMode = resolveOrderEmailPdfRuntimeMode(process.env);
const emulatorProjectId = process.env.VITE_FIREBASE_PROJECT_ID || 'demo-representapro-modules';
const emulatorReady = runtimeMode === 'emulator' && /^demo-[a-z0-9-]+$/i.test(emulatorProjectId);
const firebaseRuntimeMode = runtimeMode === 'production' || runtimeMode === 'preview-read-only' || runtimeMode === 'lab' || emulatorReady ? runtimeMode : 'disabled';

const firebaseAdapters = firebaseRuntimeMode === 'disabled'
  ? {
      verifyIdToken: async () => { throw new EmailSendDependencyError('Firebase access is disabled outside an authorized runtime.'); },
      getDocument: async () => { throw new EmailSendDependencyError('Firebase access is disabled outside an authorized runtime.'); },
    }
  : createFirebaseRestAdapters(firebaseRuntimeMode === 'emulator'
      ? {
          apiKey: process.env.VITE_FIREBASE_API_KEY || 'local-emulator-key',
          projectId: emulatorProjectId,
          authEmulatorHost: '127.0.0.1:9099',
          firestoreEmulatorHost: '127.0.0.1:8080',
        }
      : {
          apiKey: runtimeMode === 'lab' ? process.env.VITE_FIREBASE_API_KEY || '' : firebasePublicConfig.apiKey,
          projectId: runtimeMode === 'lab'
            ? process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || ''
            : firebasePublicConfig.projectId,
          authEmulatorHost: undefined,
          firestoreEmulatorHost: undefined,
        });

export const handleOrderEmailPdfRequest = createOrderEmailPdfHandler({
  ...firebaseAdapters,
  generatePdf: generateCanonicalOrderPdf,
});

export default handleOrderEmailPdfRequest;
