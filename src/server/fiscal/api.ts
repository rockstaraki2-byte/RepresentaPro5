import { randomUUID } from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, type DocumentData } from 'firebase-admin/firestore';
import {
  AUTH_EMULATOR_HOST,
  FIRESTORE_EMULATOR_HOST,
  FISCAL_DEMO_PROJECT,
  RESALE,
  type FiscalSimulation,
} from '../../fiscalSimulation.js';

const router = Router();
export default router;

const demoEnabled = () => process.env.NODE_ENV === 'development'
  && !process.env.VERCEL
  && process.env.VITE_FISCAL_SIMULATION === 'true'
  && process.env.GCLOUD_PROJECT === FISCAL_DEMO_PROJECT
  && process.env.FIREBASE_AUTH_EMULATOR_HOST === AUTH_EMULATOR_HOST
  && process.env.FIRESTORE_EMULATOR_HOST === FIRESTORE_EMULATOR_HOST;

function getDemoApp() {
  const name = 'representapro-fiscal-demo';
  return getApps().find((app) => app.name === name)
    || initializeApp({ projectId: FISCAL_DEMO_PROJECT }, name);
}

const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);

class FiscalError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

type FiscalLocals = { fiscalUid: string; fiscalTenantId: string; fiscalEmail: string };
type FiscalRequest = Request & { body?: unknown };

async function readFiscalAccess(uid: string, email: string | undefined) {
  const db = getFirestore(getDemoApp());
  const [profile, grant] = await Promise.all([
    db.collection('usuarios').doc(uid).get(),
    db.collection('fiscal_demo_operators').doc(uid).get(),
  ]);
  const user = profile.data();
  const operator = grant.data();
  const tenantId = user?.empresaRepresentacaoId;
  const permissions = user?.permissoes || {};
  const hasOrderPermissions = user?.role === 'Administrador'
    || (permissions.criarPedidos !== false && permissions.editarPedidos !== false);
  const allowed = user?.id === uid
    && user?.ativo === true
    && typeof email === 'string'
    && user?.email === email
    && typeof tenantId === 'string'
    && tenantId.length > 0
    && hasOrderPermissions
    && operator?.enabled === true
    && operator?.empresaRepresentacaoId === tenantId;
  return { allowed, tenantId: allowed ? tenantId as string : '' };
}

router.use(async (req: FiscalRequest, res: Response<unknown, FiscalLocals>, next: NextFunction) => {
  res.set('Cache-Control', 'no-store');
  if (!demoEnabled()) return res.sendStatus(404);

  const token = req.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return res.sendStatus(401);
  try {
    const decoded = await getAuth(getDemoApp()).verifyIdToken(token, true);
    if (decoded.email_verified !== true) return res.sendStatus(401);
    const access = await readFiscalAccess(decoded.uid, decoded.email);
    if (!access.allowed) {
      res.locals.fiscalUid = decoded.uid;
      res.locals.fiscalTenantId = '';
      res.locals.fiscalEmail = decoded.email || '';
      return next();
    }
    res.locals.fiscalUid = decoded.uid;
    res.locals.fiscalTenantId = access.tenantId;
    res.locals.fiscalEmail = decoded.email || '';
    return next();
  } catch {
    return res.sendStatus(401);
  }
});

router.get('/access', (req: Request, res: Response<unknown, FiscalLocals>) => {
  res.json({ allowed: Boolean(res.locals.fiscalTenantId) });
});

router.get('/pedidos/:orderId', (req, res, next) => handleOrder(req, res as Response<unknown, FiscalLocals>, next, 'read'));
router.post('/pedidos/:orderId/simulate', (req, res, next) => handleOrder(req, res as Response<unknown, FiscalLocals>, next, 'simulate'));
router.post('/pedidos/:orderId/simulate-unknown', (req, res, next) => handleOrder(req, res as Response<unknown, FiscalLocals>, next, 'simulate-unknown'));
router.post('/pedidos/:orderId/reconcile', (req, res, next) => handleOrder(req, res as Response<unknown, FiscalLocals>, next, 'reconcile'));

function validateApprovedResale(order: DocumentData | undefined, id: string, tenantId: string) {
  if (order?.id !== id || order.operationType !== RESALE || order.status !== 'Aprovado'
      || order.empresaRepresentacaoId !== tenantId) {
    throw new FiscalError(409, 'Somente pedidos de revenda própria aprovados no tenant autorizado podem iniciar a simulação.');
  }
  const positive = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0;
  const validItem = (item: unknown) => {
    if (!item || typeof item !== 'object') return false;
    const data = item as Record<string, unknown>;
    return typeof data.descricao === 'string' && data.descricao.trim().length > 0
      && positive(data.quantidade) && positive(data.precoUnitario) && positive(data.totalItem);
  };
  if (typeof order.numeroPedido !== 'string' || !order.numeroPedido.trim()
      || !validId(order.clienteId) || !validId(order.representadaId)
      || !Number.isSafeInteger(order.version) || order.version < 1
      || !positive(order.valorTotal) || !Array.isArray(order.itens)
      || order.itens.length === 0 || order.itens.length > 150 || !order.itens.every(validItem)) {
    throw new FiscalError(422, 'Confira cliente, representada, número, versão, itens e valores comerciais do pedido.');
  }
}

async function handleOrder(
  req: Request,
  res: Response<unknown, FiscalLocals>,
  next: NextFunction,
  action: 'read' | 'simulate' | 'simulate-unknown' | 'reconcile',
) {
  const { orderId } = req.params;
  if (!validId(orderId)) return res.status(400).json({ error: 'Identificador do pedido inválido.' });
  const uid = res.locals.fiscalUid;
  const tenantId = res.locals.fiscalTenantId;
  if (!tenantId) return res.status(403).json({ error: 'Acesso restrito a operadores fiscais autorizados no tenant ativo.' });

  const db = getFirestore(getDemoApp());
  const profileRef = db.collection('usuarios').doc(uid);
  const grantRef = db.collection('fiscal_demo_operators').doc(uid);
  const orderRef = db.collection('pedidos').doc(orderId);
  const operationRef = db.collection('fiscal_demo_operations').doc(orderId);
  const effectRef = db.collection('fiscal_demo_bling_orders').doc(orderId);

  try {
    const record = await db.runTransaction(async (tx): Promise<FiscalSimulation | null> => {
      const [profile, grant, order, operation] = await tx.getAll(profileRef, grantRef, orderRef, operationRef);
      const profileData = profile.data();
      const grantData = grant.data();
      const orderData = order.data();
      if (profileData?.ativo !== true || profileData.id !== uid
          || profileData.empresaRepresentacaoId !== tenantId
          || profileData.email !== res.locals.fiscalEmail
          || grantData?.enabled !== true || grantData.empresaRepresentacaoId !== tenantId) {
        throw new FiscalError(403, 'Acesso restrito a operadores fiscais da empresa ativa.');
      }
      if (!order.exists || orderData?.operationType !== RESALE
          || orderData.empresaRepresentacaoId !== tenantId
          || (profileData.role !== 'Administrador'
            && profileData.role !== 'Representante'
            && profileData.permissoes?.verTodasVendas !== true
            && orderData.createdByUserId !== uid
            && orderData.createdByUserId !== profileData.legacyId)) {
        throw new FiscalError(404, 'Pedido de revenda própria não encontrado neste tenant.');
      }

      const current = operation.data() as FiscalSimulation | undefined;
      if (current && (current as FiscalSimulation & { empresaRepresentacaoId?: string }).empresaRepresentacaoId !== tenantId) {
        throw new FiscalError(404, 'Simulação fiscal não encontrada neste tenant.');
      }
      if (action === 'read') return current ?? null;

      if (action === 'reconcile') {
        if (!current) throw new FiscalError(409, 'Nenhuma operação para conciliar.');
        if (current.state === 'simulado') return current;
        const effect = (await tx.get(effectRef)).data();
        if (effect?.empresaRepresentacaoId !== tenantId
            || effect?.orderVersion !== current.orderVersion
            || typeof effect?.reference !== 'string') {
          throw new FiscalError(409, 'Resultado ainda desconhecido. A repetição continua bloqueada.');
        }
        const reconciled = { ...current, state: 'simulado', reference: effect.reference } as const;
        tx.update(operationRef, { ...reconciled, reconciledBy: uid, reconciledAt: new Date().toISOString() });
        return reconciled;
      }

      validateApprovedResale(orderData, orderId, tenantId);
      if (current?.state === 'resultado_desconhecido') {
        throw new FiscalError(409, 'Concilie o resultado desconhecido antes de repetir.');
      }
      if (current) return current;

      // This demo adapter has no external side effect, so Firestore may safely retry the transaction.
      const reference = `SIM-${randomUUID()}`;
      const orderVersion: number = orderData.version;
      const unknown = action === 'simulate-unknown';
      const created: FiscalSimulation = {
        state: unknown ? 'resultado_desconhecido' : 'simulado',
        reference: unknown ? null : reference,
        orderVersion,
      };
      tx.create(effectRef, { reference, orderVersion, empresaRepresentacaoId: tenantId });
      tx.create(operationRef, {
        ...created,
        empresaRepresentacaoId: tenantId,
        operatorUid: uid,
        createdAt: new Date().toISOString(),
      });
      return created;
    });
    return res.json(record && {
      state: record.state,
      reference: record.reference,
      orderVersion: record.orderVersion,
    });
  } catch (error) {
    if (error instanceof FiscalError) return res.status(error.status).json({ error: error.message });
    return next(error);
  }
}
