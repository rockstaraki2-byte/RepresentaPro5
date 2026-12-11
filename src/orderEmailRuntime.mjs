const LOOPBACK_HOST = '127.0.0.1';

function isLabContext(environment) {
  return environment.VITE_REPRESENTAPRO_ENVIRONMENT === 'lab'
    || environment.VERCEL_PROJECT_NAME === 'representapro-lab';
}

function isConfiguredLabDeployment(environment) {
  return environment.VERCEL === '1'
    && environment.VERCEL_PROJECT_NAME === 'representapro-lab'
    && environment.VITE_REPRESENTAPRO_ENVIRONMENT === 'lab'
    && environment.VITE_FIREBASE_PROJECT_ID === 'representapro-lab'
    && (!environment.FIREBASE_PROJECT_ID || environment.FIREBASE_PROJECT_ID === 'representapro-lab')
    && Boolean(environment.VITE_FIREBASE_API_KEY)
    && Boolean(environment.VITE_FIREBASE_AUTH_DOMAIN)
    && Boolean(environment.VITE_FIREBASE_APP_ID);
}

export function resolveOrderEmailRuntimeMode(environment = process.env) {
  // Even if Gmail credentials were accidentally added to the lab project, the
  // lab is never an authorized external mail-sending environment.
  if (isLabContext(environment)) return 'disabled';
  const isExplicitEmulator = environment.VITE_USE_FIREBASE_EMULATORS === 'true'
    && environment.VERCEL !== '1'
    && environment.VERCEL_ENV !== 'production'
    && environment.NODE_ENV !== 'production';
  if (isExplicitEmulator) return 'emulator';

  const isVercelProduction = environment.VERCEL === '1'
    && environment.VERCEL_ENV === 'production'
    && environment.NODE_ENV === 'production'
    && environment.VITE_USE_FIREBASE_EMULATORS !== 'true'
    && !environment.FIREBASE_AUTH_EMULATOR_HOST
    && !environment.FIRESTORE_EMULATOR_HOST;
  if (isVercelProduction) return 'production';

  return 'disabled';
}

// The PDF endpoint may validate a signed-in user and read canonical records in
// a Vercel preview. This mode is intentionally separate from the mail runtime:
// preview deployments must never enable Gmail or the SMTP simulator.
export function resolveOrderEmailPdfRuntimeMode(environment = process.env) {
  if (isLabContext(environment)) return isConfiguredLabDeployment(environment) ? 'lab' : 'disabled';
  const runtimeMode = resolveOrderEmailRuntimeMode(environment);
  if (runtimeMode !== 'disabled') return runtimeMode;

  const isVercelPreview = environment.VERCEL === '1'
    && environment.VERCEL_ENV === 'preview'
    && environment.VITE_USE_FIREBASE_EMULATORS !== 'true'
    && !environment.FIREBASE_AUTH_EMULATOR_HOST
    && !environment.FIRESTORE_EMULATOR_HOST;
  return isVercelPreview ? 'preview-read-only' : 'disabled';
}

export function resolveOrderEmailTransport(environment = process.env) {
  const runtimeMode = resolveOrderEmailRuntimeMode(environment);
  if (runtimeMode === 'production') return { mode: 'gmail' };
  if (runtimeMode !== 'emulator') {
    throw new Error('Order email sending is disabled outside the isolated emulator or Vercel production runtime.');
  }
  if (environment.REPRESENTAPRO_SMTP_SIMULATOR !== 'true') {
    throw new Error('Order email sending is disabled because the local SMTP simulator is not enabled.');
  }

  const port = Number(environment.REPRESENTAPRO_SMTP_SIMULATOR_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('The local SMTP simulator port is invalid.');
  }
  return { mode: 'simulator', host: LOOPBACK_HOST, port };
}

export function createOrderEmailSendMail({ environment = process.env, createTransport }) {
  if (typeof createTransport !== 'function') throw new TypeError('A mail transport factory is required.');
  return async (message, credentials) => {
    const destination = resolveOrderEmailTransport(environment);
    const transportOptions = destination.mode === 'simulator'
      ? {
          host: destination.host,
          port: destination.port,
          secure: false,
          auth: { user: credentials.username, pass: credentials.password },
          tls: { rejectUnauthorized: false },
        }
      : {
          service: 'gmail',
          auth: { user: credentials.username, pass: credentials.password },
        };
    const transporter = createTransport(transportOptions);
    return transporter.sendMail(message);
  };
}
