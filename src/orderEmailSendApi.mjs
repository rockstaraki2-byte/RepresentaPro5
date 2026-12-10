import { createHash } from 'node:crypto';

export const ORDER_EMAIL_LIMITS = Object.freeze({
  maxRequestBytes: 32_000,
  maxPdfBytes: 3_000_000,
  maxSubjectChars: 200,
  maxBodyChars: 12_000,
  maxRecipients: 2,
  maxSendsPerWindow: 5,
  rateWindowMs: 10 * 60 * 1000,
  idempotencyRetentionMs: 24 * 60 * 60 * 1000,
  maxIdempotencyKeys: 8_000,
});

const PAYLOAD_FIELDS = new Set([
  'orderId',
  'recipientType',
  'subject',
  'body',
]);

const DOCUMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const EMAIL_PATTERN = /^[^\s@<>(),;:\\]+@[^\s@<>(),;:\\]+\.[^\s@<>(),;:\\]+$/;

export class EmailSendDependencyError extends Error {
  constructor(message, code = 'dependency-unavailable') {
    super(message);
    this.name = 'EmailSendDependencyError';
    this.code = code;
  }
}

export function resolveTenantEmailEnvironmentNames(tenantId) {
  const match = /^emp-([0-9]+)$/.exec(typeof tenantId === 'string' ? tenantId : '');
  if (!match) return null;
  return {
    user: `EMAIL_GMAIL_USER_EMP_${match[1]}`,
    password: `EMAIL_GMAIL_PASS_EMP_${match[1]}`,
  };
}

export function resolveEmailSendControlDocumentId(uid, tenantId) {
  if (typeof uid !== 'string' || !DOCUMENT_ID_PATTERN.test(uid)
    || typeof tenantId !== 'string' || !DOCUMENT_ID_PATTERN.test(tenantId)) {
    throw new EmailSendDependencyError('The send-limit identity is invalid.');
  }
  return `user-${uid}__tenant-${tenantId}`;
}

export function resolveTenantGmailCredentials(tenantId, environment = {}) {
  const names = resolveTenantEmailEnvironmentNames(tenantId);
  if (!names) return { configured: false, reason: 'invalid-tenant' };
  const username = typeof environment[names.user] === 'string' ? environment[names.user].trim() : '';
  const password = typeof environment[names.password] === 'string' ? environment[names.password].trim() : '';
  if (!username || !password) return { configured: false, reason: 'missing' };
  if (!EMAIL_PATTERN.test(username) || password.length > 256) {
    return { configured: false, reason: 'invalid' };
  }
  return { configured: true, username, password, names };
}

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype);
}

function safeText(value) {
  return typeof value === 'string' ? value : '';
}

export function validateOrderEmailPayload(body) {
  if (!isPlainObject(body)) return { error: 'Dados do envio inválidos.', status: 400 };

  let serialized;
  try {
    serialized = JSON.stringify(body);
  } catch {
    return { error: 'Dados do envio inválidos.', status: 400 };
  }
  if (Buffer.byteLength(serialized, 'utf8') > ORDER_EMAIL_LIMITS.maxRequestBytes) {
    return { error: 'O pedido excede o limite seguro de envio. Baixe o PDF e anexe-o no e-mail manual.', status: 413 };
  }

  const fields = Object.keys(body);
  if (fields.some((field) => !PAYLOAD_FIELDS.has(field))) {
    return { error: 'O envio contém campos não permitidos.', status: 400 };
  }

  const { orderId, recipientType, subject, body: messageBody } = body;
  if (typeof orderId !== 'string' || !DOCUMENT_ID_PATTERN.test(orderId)) {
    return { error: 'Pedido inválido.', status: 400 };
  }
  if (!['cliente', 'fornecedor', 'ambos'].includes(recipientType)) {
    return { error: 'Selecione um destinatário disponível no pedido.', status: 400 };
  }
  if (typeof subject !== 'string' || subject.trim().length < 1 || subject.length > ORDER_EMAIL_LIMITS.maxSubjectChars || /[\r\n\0]/.test(subject)) {
    return { error: 'O assunto do e-mail é inválido ou excede o limite permitido.', status: 400 };
  }
  if (typeof messageBody !== 'string' || messageBody.trim().length < 1 || messageBody.length > ORDER_EMAIL_LIMITS.maxBodyChars || messageBody.includes('\0')) {
    return { error: 'A mensagem do e-mail é inválida ou excede o limite permitido.', status: 400 };
  }
  return {
    value: {
      orderId,
      recipientType,
      subject: subject.trim(),
      body: messageBody,
    },
  };
}

function sortForIdempotency(value, isOrderRoot = false) {
  if (Array.isArray(value)) return value.map((item) => sortForIdempotency(item));
  if (!isPlainObject(value)) return value;
  const sendMetadata = new Set(['foiEnviado', 'enviadoVia', 'dataEnvio']);
  return Object.fromEntries(Object.keys(value)
    .filter((key) => !isOrderRoot || !sendMetadata.has(key))
    .sort()
    .map((key) => [key, sortForIdempotency(value[key])]));
}

/**
 * Stable server-side idempotency key for an unchanged order and recipient set.
 * It remains the same when a retry opens a fresh modal with a new UI state.
 */
export function deriveOrderEmailIdempotencyHash({ tenantId, order, recipients, subject, body }) {
  const fingerprint = {
    tenantId,
    order: sortForIdempotency(order, true),
    recipients: recipients.map((email) => email.trim().toLowerCase()).sort(),
    subject,
    body,
  };
  return createHash('sha256').update(JSON.stringify(fingerprint)).digest('hex');
}

function effectivePermission(profile, name, defaultValue) {
  if (profile.role === 'Administrador') return true;
  const permissions = isPlainObject(profile.permissoes) ? profile.permissoes : {};
  return typeof permissions[name] === 'boolean' ? permissions[name] : defaultValue;
}

export function canSendOrderEmail(profile, order, uid) {
  if (!['Administrador', 'Representante', 'Vendedor'].includes(profile?.role)) return false;
  const isAdmin = profile.role === 'Administrador';
  // Sending changes the status of an existing order. Match the Firestore edit
  // permission used when the UI records that the order was sent.
  const canEditOrder = isAdmin || effectivePermission(profile, 'editarPedidos', true);
  if (!canEditOrder) return false;
  const ownsOrder = order?.createdByUserId === uid
    || (typeof profile.legacyId === 'string' && profile.legacyId.length > 0 && order?.createdByUserId === profile.legacyId);
  return isAdmin || ownsOrder;
}

export function canReadOrderPdf(profile, order, uid) {
  if (!profile || !order || typeof uid !== 'string') return false;
  const isAdmin = profile.role === 'Administrador';
  const canSeeAll = isAdmin || effectivePermission(profile, 'verTodasVendas', profile.role === 'Representante');
  const ownsOrder = order?.createdByUserId === uid
    || (typeof profile.legacyId === 'string' && profile.legacyId.length > 0 && order?.createdByUserId === profile.legacyId);
  return canSeeAll || ownsOrder;
}

function normalizeRecipients(recipientType, client, represented) {
  const candidates = recipientType === 'cliente'
    ? [client.email]
    : recipientType === 'fornecedor'
      ? [represented.email]
      : [client.email, represented.email];
  const recipients = [];
  const seen = new Set();
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const address = candidate.trim();
    const normalized = address.toLocaleLowerCase('en-US');
    if (EMAIL_PATTERN.test(address) && !seen.has(normalized)) {
      seen.add(normalized);
      recipients.push(address);
    }
  }
  if (recipients.length === 0 || recipients.length > ORDER_EMAIL_LIMITS.maxRecipients) return null;
  return recipients;
}

function safeDisplayName(value) {
  return safeText(value).replace(/[\r\n\0<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'RepresentaPRO';
}

function safeOrderFileName(orderNumber) {
  const safeNumber = safeText(orderNumber).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || 'Pedido';
  return `Pedido_${safeNumber}.pdf`;
}

function getAuthorizationHeader(req) {
  if (typeof req?.header === 'function') return req.header('authorization') || '';
  const headers = req?.headers || {};
  return safeText(headers.authorization || headers.Authorization);
}

function readBody(req) {
  if (isPlainObject(req?.body)) return req.body;
  if (typeof req?.body === 'string') {
    try {
      const parsed = JSON.parse(req.body);
      return isPlainObject(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

function respond(res, status, body, headers = {}) {
  for (const [name, value] of Object.entries(headers)) {
    if (typeof res.setHeader === 'function') res.setHeader(name, value);
  }
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(status).json(body);
    return;
  }
  res.statusCode = status;
  if (typeof res.setHeader === 'function') res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (typeof res.end === 'function') res.end(JSON.stringify(body));
}

function parseFirestoreValue(value) {
  if (!value || typeof value !== 'object') return undefined;
  if (Object.hasOwn(value, 'stringValue')) return value.stringValue;
  if (Object.hasOwn(value, 'booleanValue')) return value.booleanValue;
  if (Object.hasOwn(value, 'integerValue')) return Number(value.integerValue);
  if (Object.hasOwn(value, 'doubleValue')) return Number(value.doubleValue);
  if (Object.hasOwn(value, 'timestampValue')) return value.timestampValue;
  if (Object.hasOwn(value, 'nullValue')) return null;
  if (value.arrayValue) return (value.arrayValue.values || []).map(parseFirestoreValue);
  if (value.mapValue) return parseFirestoreFields(value.mapValue.fields || {});
  return undefined;
}

function parseFirestoreFields(fields) {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, parseFirestoreValue(value)]));
}

function toFirestoreValue(value) {
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (Number.isInteger(value)) return { integerValue: String(value) };
  if (typeof value === 'number') return { doubleValue: value };
  if (value === null) return { nullValue: null };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(toFirestoreValue) } };
  if (isPlainObject(value)) return { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toFirestoreValue(item)])) } };
  throw new TypeError('Unsupported Firestore field type.');
}

function firestoreDocumentUrl(firestoreBaseUrl, projectId, collectionName, documentId) {
  const collectionPath = encodeURIComponent(collectionName);
  const documentPath = encodeURIComponent(documentId);
  return `${firestoreBaseUrl}/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${collectionPath}/${documentPath}`;
}

export function createFirebaseRestAdapters({ apiKey, projectId, authEmulatorHost, firestoreEmulatorHost, fetchImpl = fetch }) {
  const authBaseUrl = authEmulatorHost
    ? `http://${authEmulatorHost}/identitytoolkit.googleapis.com/v1`
    : 'https://identitytoolkit.googleapis.com/v1';
  const firestoreBaseUrl = firestoreEmulatorHost
    ? `http://${firestoreEmulatorHost}/v1`
    : 'https://firestore.googleapis.com/v1';

  async function verifyIdToken(idToken) {
    if (!apiKey || !projectId) throw new EmailSendDependencyError('Firebase authentication is not configured.');
    let response;
    try {
      response = await fetchImpl(`${authBaseUrl}/accounts:lookup?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      });
    } catch {
      throw new EmailSendDependencyError('Firebase authentication could not be reached.');
    }
    if (response.status === 400 || response.status === 401 || response.status === 403) return null;
    if (!response.ok) throw new EmailSendDependencyError('Firebase authentication could not be verified.');
    let payload;
    try { payload = await response.json(); } catch { return null; }
    const account = Array.isArray(payload?.users) && payload.users.length === 1 ? payload.users[0] : null;
    if (!account || typeof account.localId !== 'string' || !account.localId) return null;
    return {
      uid: account.localId,
      email: safeText(account.email),
      emailVerified: account.emailVerified === true,
      disabled: account.disabled === true,
    };
  }

  async function getDocument(collectionName, documentId, idToken) {
    const response = await fetchImpl(firestoreDocumentUrl(firestoreBaseUrl, projectId, collectionName, documentId), {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (response.status === 404) return null;
    if (response.status === 401 || response.status === 403) {
      throw new EmailSendDependencyError('Firestore denied the authenticated document read.', 'permission-denied');
    }
    if (!response.ok) throw new EmailSendDependencyError('Firestore document could not be read.');
    const document = await response.json();
    if (!document || typeof document !== 'object' || !document.fields) return null;
    return parseFirestoreFields(document.fields);
  }

  async function readEmailSendControl(uid, tenantId, idToken) {
    const controlId = resolveEmailSendControlDocumentId(uid, tenantId);
    const response = await fetchImpl(firestoreDocumentUrl(firestoreBaseUrl, projectId, 'emailSendLimits', controlId), {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (response.status === 404) return null;
    if (response.status === 401 || response.status === 403) {
      throw new EmailSendDependencyError('Firestore denied the send-limit read.', 'permission-denied');
    }
    if (!response.ok) throw new EmailSendDependencyError('The send limit could not be checked.');
    const document = await response.json();
    if (!document || !document.fields || typeof document.updateTime !== 'string') {
      throw new EmailSendDependencyError('The send-limit record is invalid.');
    }
    return { data: parseFirestoreFields(document.fields), updateTime: document.updateTime };
  }

  async function writeEmailSendControl({ uid, token, control, updateTime, create, resetRateWindow, resetIdempotencyWindow }) {
    const controlId = resolveEmailSendControlDocumentId(uid, control.empresaRepresentacaoId);
    const documentName = `projects/${projectId}/databases/(default)/documents/emailSendLimits/${controlId}`;
    const fields = {
      userId: toFirestoreValue(control.userId),
      empresaRepresentacaoId: toFirestoreValue(control.empresaRepresentacaoId),
      rateCount: toFirestoreValue(control.rateCount),
      requestKeys: toFirestoreValue(control.requestKeys),
    };
    const updateMask = { fieldPaths: ['userId', 'empresaRepresentacaoId', 'rateCount', 'requestKeys'] };
    const updateTransforms = [{ fieldPath: 'idempotencyWindowStartedAt', setToServerValue: 'REQUEST_TIME' }];
    if (create || resetRateWindow) updateTransforms.push({ fieldPath: 'rateWindowStartedAt', setToServerValue: 'REQUEST_TIME' });
    else {
      fields.rateWindowStartedAt = { timestampValue: control.rateWindowStartedAt };
      updateMask.fieldPaths.push('rateWindowStartedAt');
    }
    const write = {
      update: { name: documentName, fields },
      updateMask,
      currentDocument: create ? { exists: false } : { updateTime },
    };
    if (updateTransforms.length) write.updateTransforms = updateTransforms;
    const endpoint = `${firestoreBaseUrl}/projects/${encodeURIComponent(projectId)}/databases/(default)/documents:commit`;
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes: [write] }),
    });
    if (response.status === 409 || response.status === 412) {
      const error = new EmailSendDependencyError('The send-limit record changed concurrently.', 'precondition-conflict');
      error.status = response.status;
      throw error;
    }
    if (response.status === 401 || response.status === 403) {
      throw new EmailSendDependencyError('Firestore denied the send-limit update.', 'permission-denied');
    }
    if (!response.ok) {
      let failureCode = '';
      try { failureCode = safeText((await response.json())?.error?.status).toUpperCase(); } catch { /* Do not expose provider detail. */ }
      if (failureCode === 'ABORTED' || failureCode === 'FAILED_PRECONDITION') {
        throw new EmailSendDependencyError('The send-limit record changed concurrently.', 'precondition-conflict');
      }
      throw new EmailSendDependencyError('The send limit could not be reserved.');
    }
  }

  async function reserveEmailSend(input) {
    return claimEmailSendAttempt({
      ...input,
      readControl: (uid, tenantId, token) => readEmailSendControl(uid, tenantId, token),
      writeControl: (options) => writeEmailSendControl(options),
    });
  }

  return { verifyIdToken, getDocument, reserveEmailSend };
}

export async function claimEmailSendAttempt({ uid, tenantId, token, idempotencyHash, now = Date.now(), readControl, writeControl }) {
  if (!/^[a-f0-9]{64}$/.test(idempotencyHash)) throw new EmailSendDependencyError('The request key is invalid.');
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const stored = await readControl(uid, tenantId, token);
    const previous = stored?.data || null;
    if (previous && (
      previous.userId !== uid
      || previous.empresaRepresentacaoId !== tenantId
      || !Number.isFinite(Date.parse(previous.rateWindowStartedAt))
      || !Number.isFinite(Date.parse(previous.idempotencyWindowStartedAt))
      || !Number.isInteger(previous.rateCount)
      || previous.rateCount < 1
      || previous.rateCount > ORDER_EMAIL_LIMITS.maxSendsPerWindow
      || !isPlainObject(previous.requestKeys)
    )) {
      throw new EmailSendDependencyError('The send-limit record is invalid.');
    }

    const nowMs = typeof now === 'function' ? now() : now;
    const rateElapsed = !previous || nowMs - Date.parse(previous.rateWindowStartedAt) >= ORDER_EMAIL_LIMITS.rateWindowMs;
    const idempotencyElapsed = !previous || nowMs - Date.parse(previous.idempotencyWindowStartedAt) >= ORDER_EMAIL_LIMITS.idempotencyRetentionMs;
    const requestKeys = idempotencyElapsed ? {} : { ...previous.requestKeys };
    if (Object.hasOwn(requestKeys, idempotencyHash)) return { status: 'duplicate' };
    if (!rateElapsed && previous.rateCount >= ORDER_EMAIL_LIMITS.maxSendsPerWindow) return { status: 'rate-limited' };

    requestKeys[idempotencyHash] = true;
    if (Object.keys(requestKeys).length > ORDER_EMAIL_LIMITS.maxIdempotencyKeys) {
      throw new EmailSendDependencyError('The send-limit record exceeded its safe retention window.');
    }
    const control = {
      userId: uid,
      empresaRepresentacaoId: tenantId,
      rateWindowStartedAt: rateElapsed ? new Date(nowMs).toISOString() : previous.rateWindowStartedAt,
      rateCount: rateElapsed ? 1 : previous.rateCount + 1,
      // Slide the inactivity window on every reservation. All keys stay active
      // for at least 24 hours after the last send attempt.
      idempotencyWindowStartedAt: new Date(nowMs).toISOString(),
      requestKeys,
    };
    try {
      await writeControl({
        uid,
        token,
        control,
        updateTime: stored?.updateTime,
        create: !previous,
        resetRateWindow: rateElapsed,
        resetIdempotencyWindow: idempotencyElapsed,
      });
      return { status: 'reserved' };
    } catch (error) {
      if (error?.code === 'precondition-conflict' || error?.status === 409 || error?.status === 412) continue;
      throw error;
    }
  }
  throw new EmailSendDependencyError('Could not reserve the send attempt after concurrent updates.');
}

function bearerTokenFromRequest(req) {
  const bearer = /^Bearer\s+(.+)$/i.exec(getAuthorizationHeader(req).trim());
  return bearer?.[1]?.trim() || '';
}

async function resolveAuthorizedOrderContext({ token, orderId, verifyIdToken, getDocument, canAccessOrder = canReadOrderPdf, accessDeniedMessage = 'Seu perfil não pode acessar este pedido.' }) {
  let account;
  try {
    account = await verifyIdToken(token);
  } catch {
      return { error: { status: 503, body: { error: 'Não foi possível validar a sessão agora. Tente novamente ou use o e-mail manual.', needsFallback: true, failureReason: 'transient' } } };
  }
  if (!account || typeof account.uid !== 'string' || !DOCUMENT_ID_PATTERN.test(account.uid)
    || account.disabled || account.emailVerified !== true || !account.email) {
    return { error: { status: 401, body: { error: 'A sessão não é válida ou o e-mail da conta não foi confirmado.', failureReason: 'session' } } };
  }

  const uid = account.uid;
  let profile;
  try {
    profile = await getDocument('usuarios', uid, token);
  } catch {
    return { error: { status: 503, body: { error: 'Não foi possível conferir o perfil agora. O pedido não foi enviado.', needsFallback: true, failureReason: 'transient' } } };
  }
  const normalizedEmail = safeText(account.email).trim().toLowerCase();
  if (!profile || profile.id !== uid || profile.ativo !== true || !safeText(profile.email).trim()
    || safeText(profile.email).trim().toLowerCase() !== normalizedEmail) {
    return { error: { status: 403, body: { error: 'O perfil não está ativo ou não corresponde à conta autenticada.', failureReason: 'authorization' } } };
  }

  const tenantId = profile.empresaRepresentacaoId;
  if (typeof tenantId !== 'string' || !DOCUMENT_ID_PATTERN.test(tenantId)) {
    return { error: { status: 403, body: { error: 'A empresa vinculada não está habilitada para esta operação.', failureReason: 'authorization' } } };
  }

  let order;
  let client;
  let represented;
  let company;
  try {
    order = await getDocument('pedidos', orderId, token);
    if (!order || order.id !== orderId || order.empresaRepresentacaoId !== tenantId) {
      return { error: { status: 404, body: { error: 'Pedido não encontrado para esta empresa.', failureReason: 'order-data' } } };
    }
    if (!canAccessOrder(profile, order, uid)) {
      return { error: { status: 403, body: { error: accessDeniedMessage, failureReason: 'authorization' } } };
    }
    if (typeof order.clienteId !== 'string' || !DOCUMENT_ID_PATTERN.test(order.clienteId)
      || typeof order.representadaId !== 'string' || !DOCUMENT_ID_PATTERN.test(order.representadaId)) {
      return { error: { status: 400, body: { error: 'O pedido não tem destinatários válidos vinculados.', failureReason: 'order-data' } } };
    }
    [client, represented, company] = await Promise.all([
      getDocument('clientes', order.clienteId, token),
      getDocument('representadas', order.representadaId, token),
      getDocument('empresas', tenantId, token),
    ]);
  } catch (error) {
    const status = error?.code === 'permission-denied' ? 403 : 503;
    return { error: { status, body: { error: status === 403 ? 'Seu perfil não pode acessar os dados deste pedido.' : 'Não foi possível validar os dados do pedido agora. O envio foi interrompido.', needsFallback: status === 503, failureReason: status === 403 ? 'authorization' : 'transient' } } };
  }

  if (!client || client.id !== order.clienteId || client.empresaRepresentacaoId !== tenantId
    || !represented || represented.id !== order.representadaId || represented.empresaRepresentacaoId !== tenantId
    || !company || company.id !== tenantId) {
    return { error: { status: 404, body: { error: 'Pedido, cliente, representada ou empresa não pertence ao mesmo acesso.', failureReason: 'order-data' } } };
  }

  return { context: { uid, tenantId, profile, order, client, represented, company } };
}

function generatedPdfBytes(value) {
  let pdfBuffer;
  try { pdfBuffer = Buffer.isBuffer(value) ? value : Buffer.from(value); } catch { return { error: 'Não foi possível gerar o PDF canônico do pedido.', status: 500 }; }
  if (pdfBuffer.length > ORDER_EMAIL_LIMITS.maxPdfBytes) {
    return { error: 'O PDF gerado excede o limite seguro de 3 MB. Use o fluxo manual disponível no pedido.', status: 413 };
  }
  if (pdfBuffer.length < 10 || !pdfBuffer.subarray(0, 5).equals(Buffer.from('%PDF-'))
    || !pdfBuffer.subarray(Math.max(0, pdfBuffer.length - 1024)).includes(Buffer.from('%%EOF'))) {
    return { error: 'Não foi possível validar o PDF gerado para o pedido.', status: 500 };
  }
  return { value: pdfBuffer };
}

async function buildAuthorizedOrderPdf(context, generatePdf) {
  try {
    const result = generatedPdfBytes(await generatePdf(context));
    return result.error ? { error: result } : { pdfBuffer: result.value };
  } catch {
    return { error: { status: 500, error: 'Não foi possível gerar o PDF canônico do pedido.' } };
  }
}

function respondPdf(res, pdfBuffer, orderNumber) {
  const headers = {
    'Content-Type': 'application/pdf',
    'Content-Length': String(pdfBuffer.length),
    'Content-Disposition': `attachment; filename="${safeOrderFileName(orderNumber)}"`,
    'Cache-Control': 'private, no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
  };
  if (typeof res.status === 'function' && typeof res.send === 'function') {
    const target = res.status(200);
    if (typeof target.set === 'function') target.set(headers);
    else for (const [name, value] of Object.entries(headers)) target.setHeader(name, value);
    target.send(pdfBuffer);
    return;
  }
  res.statusCode = 200;
  for (const [name, value] of Object.entries(headers)) {
    if (typeof res.setHeader === 'function') res.setHeader(name, value);
  }
  if (typeof res.end === 'function') res.end(pdfBuffer);
}

function validateOrderEmailPdfPayload(body) {
  if (!isPlainObject(body) || Object.keys(body).some((field) => field !== 'orderId')) {
    return { error: 'Dados para gerar o PDF inválidos.', status: 400 };
  }
  if (Buffer.byteLength(JSON.stringify(body), 'utf8') > ORDER_EMAIL_LIMITS.maxRequestBytes) {
    return { error: 'A solicitação excede o limite permitido.', status: 413 };
  }
  if (typeof body.orderId !== 'string' || !DOCUMENT_ID_PATTERN.test(body.orderId)) {
    return { error: 'Pedido inválido.', status: 400 };
  }
  return { orderId: body.orderId };
}

export function createOrderEmailPdfHandler({ verifyIdToken, getDocument, generatePdf }) {
  return async function handleOrderEmailPdf(req, res) {
    if (req?.method && req.method !== 'POST') {
      respond(res, 405, { error: 'Método não permitido.' }, { Allow: 'POST' });
      return;
    }
    const parsed = validateOrderEmailPdfPayload(readBody(req));
    if (parsed.error) {
      respond(res, parsed.status, { error: parsed.error });
      return;
    }
    const token = bearerTokenFromRequest(req);
    if (!token) {
      respond(res, 401, { error: 'Entre novamente para baixar o PDF do pedido.' });
      return;
    }
    const result = await resolveAuthorizedOrderContext({ token, orderId: parsed.orderId, verifyIdToken, getDocument });
    if (result.error) {
      respond(res, result.error.status, result.error.body);
      return;
    }
    const generated = await buildAuthorizedOrderPdf(result.context, generatePdf);
    if (generated.error) {
      respond(res, generated.error.status, { error: generated.error.error || generated.error.body?.error || 'Não foi possível gerar o PDF do pedido.' });
      return;
    }
    respondPdf(res, generated.pdfBuffer, result.context.order.numeroPedido);
  };
}

function safeErrorResponse(error) {
  const code = safeText(error?.code).toUpperCase();
  const responseCode = Number(error?.responseCode);
  if (code === 'EAUTH' || responseCode === 534) {
    return {
      status: 502,
      body: {
        error: 'O Gmail recusou a autenticação. Confirme com o administrador se a senha de app de 16 caracteres foi configurada; nenhum segredo foi exposto.',
        needsFallback: true,
        uncertain: false,
        failureReason: 'gmail-auth',
      },
    };
  }
  return {
    status: 502,
    body: {
      error: 'Não foi possível confirmar o envio pelo Gmail. Confira a pasta Enviados antes de tentar novamente.',
      needsFallback: true,
      uncertain: true,
      failureReason: 'transient',
    },
  };
}

function smtpRecipientAddress(value) {
  return (typeof value === 'string' ? value : safeText(value?.address)).trim().toLowerCase();
}

function classifySmtpDelivery(info, expectedRecipients) {
  if (!info || !Array.isArray(info.accepted) || !Array.isArray(info.rejected)) {
    return { complete: false, known: false, acceptedCount: 0, rejectedCount: expectedRecipients.length };
  }
  const accepted = new Set(info.accepted.map(smtpRecipientAddress).filter(Boolean));
  const rejected = new Set(info.rejected.map(smtpRecipientAddress).filter(Boolean));
  const acceptedCount = expectedRecipients.filter((recipient) => {
    const address = recipient.trim().toLowerCase();
    return accepted.has(address) && !rejected.has(address);
  }).length;
  const rejectedCount = expectedRecipients.length - acceptedCount;
  return {
    complete: acceptedCount === expectedRecipients.length && rejectedCount === 0,
    known: true,
    acceptedCount,
    rejectedCount,
  };
}

export function createOrderEmailSendHandler({ verifyIdToken, getDocument, reserveEmailSend, generatePdf, assertSendTransportReady = () => {}, sendMail, environment = process.env, logger = { warn(_event, _details) {} } }) {
  return async function handleOrderEmailSend(req, res) {
    if (req?.method && req.method !== 'POST') {
      respond(res, 405, { error: 'Método não permitido.' }, { Allow: 'POST' });
      return;
    }
    const rawContentLength = typeof req?.get === 'function'
      ? req.get('content-length')
      : req?.headers?.['content-length'] ?? req?.headers?.['Content-Length'];
    if (rawContentLength !== undefined && rawContentLength !== null && rawContentLength !== '') {
      const contentLength = Number(rawContentLength);
      if (!Number.isSafeInteger(contentLength) || contentLength < 0) {
        respond(res, 400, { error: 'Tamanho da requisição inválido.' });
        return;
      }
      if (contentLength > ORDER_EMAIL_LIMITS.maxRequestBytes) {
        respond(res, 413, { error: 'A solicitação excede o limite seguro. Baixe o PDF e anexe-o no e-mail manual.', needsFallback: true });
        return;
      }
    }

    const parsed = validateOrderEmailPayload(readBody(req));
    if (parsed.error) {
      respond(res, parsed.status, { error: parsed.error, needsFallback: parsed.status === 413 });
      return;
    }
    const token = bearerTokenFromRequest(req);
    if (!token) {
      respond(res, 401, { error: 'Entre novamente para enviar o pedido.' });
      return;
    }
    const authorized = await resolveAuthorizedOrderContext({
      token,
      orderId: parsed.value.orderId,
      verifyIdToken,
      getDocument,
      canAccessOrder: canSendOrderEmail,
      accessDeniedMessage: 'Seu perfil não tem acesso de envio a este pedido.',
    });
    if (authorized.error) {
      respond(res, authorized.error.status, authorized.error.body);
      return;
    }
    const { uid, tenantId, order, client, represented, company } = authorized.context;
    const recipients = normalizeRecipients(parsed.value.recipientType, client, represented);
    if (!recipients) {
      respond(res, 400, { error: 'O destinatário escolhido não tem um e-mail válido cadastrado.', failureReason: 'recipient' });
      return;
    }

    const credentials = resolveTenantGmailCredentials(tenantId, environment);
    if (!credentials.configured) {
      respond(res, 503, { error: 'O envio automático ainda não está configurado para esta empresa. Baixe o PDF e anexe-o no rascunho manual.', needsFallback: true, uncertain: false, failureReason: 'transport-not-configured' });
      return;
    }
    try {
      await assertSendTransportReady();
    } catch {
      respond(res, 503, { error: 'O envio está bloqueado fora de um ambiente autorizado. Nenhuma mensagem foi enviada; use o PDF manual do pedido.', needsFallback: true, uncertain: false, failureReason: 'environment-blocked' });
      return;
    }

    const generated = await buildAuthorizedOrderPdf(authorized.context, generatePdf);
    if (generated.error) {
      respond(res, generated.error.status, { error: generated.error.error || generated.error.body?.error || 'Não foi possível gerar o PDF canônico do pedido.', needsFallback: true, uncertain: false });
      return;
    }

    let reservation;
    try {
      reservation = await reserveEmailSend({
        uid,
        tenantId,
        token,
        idempotencyHash: deriveOrderEmailIdempotencyHash({
          tenantId,
          order,
          recipients,
          subject: parsed.value.subject,
          body: parsed.value.body,
        }),
      });
    } catch {
      respond(res, 503, { error: 'Não foi possível reservar esta tentativa com segurança. O e-mail não foi enviado.', needsFallback: true, uncertain: false, failureReason: 'transient' });
      return;
    }
    if (reservation?.status === 'duplicate') {
      respond(res, 409, { error: 'Esta tentativa já foi processada ou está sem confirmação. Não faremos novo envio automático; confira a pasta Enviados antes de abrir o rascunho manual.', needsFallback: true, uncertain: true, failureReason: 'duplicate' });
      return;
    }
    if (reservation?.status === 'rate-limited') {
      respond(res, 429, { error: 'Limite atingido: são permitidos até 5 envios por usuário a cada 10 minutos. Tente novamente mais tarde.', needsFallback: true, uncertain: false, failureReason: 'rate-limit' }, { 'Retry-After': '600' });
      return;
    }
    if (reservation?.status !== 'reserved') {
      respond(res, 503, { error: 'Não foi possível reservar esta tentativa com segurança. O e-mail não foi enviado.', needsFallback: true, uncertain: false, failureReason: 'transient' });
      return;
    }

    try {
      const smtpResult = await sendMail({
        from: { name: safeDisplayName(company.nomeFantasia || company.razaoSocial), address: credentials.username },
        to: recipients,
        subject: parsed.value.subject,
        text: parsed.value.body,
        attachments: [{
          filename: safeOrderFileName(order.numeroPedido),
          content: generated.pdfBuffer,
          contentType: 'application/pdf',
        }],
      }, credentials);
      const delivery = classifySmtpDelivery(smtpResult, recipients);
      if (!delivery.complete) {
        const partial = delivery.known && delivery.acceptedCount > 0 && delivery.rejectedCount > 0;
        try { logger.warn('order_email_send_incomplete', { category: partial ? 'partial-recipient' : 'uncertain' }); } catch { /* Keep provider details and recipient addresses out of logs. */ }
        respond(res, 502, {
          error: partial
            ? 'O transporte confirmou apenas parte dos destinatários. O sistema não repetirá o envio para evitar duplicidade; confira os e-mails enviados e contate somente quem não recebeu.'
            : 'O transporte não confirmou todos os destinatários. O sistema não repetirá o envio automaticamente; confira a pasta Enviados antes de agir.',
          needsFallback: true,
          uncertain: true,
          failureReason: partial ? 'partial-recipient' : 'transient',
          acceptedCount: delivery.acceptedCount,
          rejectedCount: delivery.rejectedCount,
        });
        return;
      }
      respond(res, 200, { success: true, message: 'Cópia do pedido enviada com o PDF.' });
    } catch (error) {
      const safe = safeErrorResponse(error);
      try { logger.warn('order_email_send_failed', { category: safe.body.uncertain ? 'uncertain' : 'gmail-auth' }); } catch { /* Never let logging change the send result. */ }
      respond(res, safe.status, safe.body);
    }
  };
}
