import nodemailer from 'nodemailer';
import { firebasePublicConfig } from '../../src/firebasePublicConfig.mjs';
import { generateCanonicalOrderPdf } from '../../src/orderEmailPdf.js';
import {
  createFirebaseRestAdapters,
  createOrderEmailSendHandler,
  EmailSendDependencyError,
} from '../../src/orderEmailSendApi.mjs';
import {
  createOrderEmailSendMail,
  resolveOrderEmailRuntimeMode,
  resolveOrderEmailTransport,
} from '../../src/orderEmailRuntime.mjs';

export const config = {
  api: { bodyParser: { sizeLimit: '32kb' } },
};

const runtimeMode = resolveOrderEmailRuntimeMode(process.env);
const emulatorProjectId = process.env.VITE_FIREBASE_PROJECT_ID || 'demo-representapro-modules';
const emulatorReady = runtimeMode === 'emulator' && /^demo-[a-z0-9-]+$/i.test(emulatorProjectId);
const firebaseRuntimeMode = runtimeMode === 'production' || emulatorReady ? runtimeMode : 'disabled';

const firebaseAdapters = firebaseRuntimeMode === 'disabled'
  ? {
      verifyIdToken: async () => { throw new EmailSendDependencyError('Firebase access is disabled outside an authorized runtime.'); },
      getDocument: async () => { throw new EmailSendDependencyError('Firebase access is disabled outside an authorized runtime.'); },
      reserveEmailSend: async () => { throw new EmailSendDependencyError('Firebase access is disabled outside an authorized runtime.'); },
    }
  : createFirebaseRestAdapters(firebaseRuntimeMode === 'emulator'
      ? {
          apiKey: process.env.VITE_FIREBASE_API_KEY || 'local-emulator-key',
          projectId: emulatorProjectId,
          authEmulatorHost: '127.0.0.1:9099',
          firestoreEmulatorHost: '127.0.0.1:8080',
        }
      : {
          apiKey: firebasePublicConfig.apiKey,
          projectId: firebasePublicConfig.projectId,
          authEmulatorHost: undefined,
          firestoreEmulatorHost: undefined,
        });

const sendMail = createOrderEmailSendMail({
  environment: process.env,
  createTransport: (options) => nodemailer.createTransport(options),
});

export const handleOrderEmailSendRequest = createOrderEmailSendHandler({
  ...firebaseAdapters,
  generatePdf: generateCanonicalOrderPdf,
  assertSendTransportReady: () => resolveOrderEmailTransport(process.env),
  sendMail,
  environment: process.env,
  logger: {
    warn(event, details) {
      // Log only a fixed event and category; never addresses, bodies, orders,
      // PDF data, provider responses, or credential values.
      console.warn(event, details?.category === 'gmail-auth' ? 'gmail-auth' : 'uncertain');
    },
  },
});

export default handleOrderEmailSendRequest;
