import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  getDocs,
  getDocsFromCache,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  query,
  runTransaction,
  setDoc,
  clearIndexedDbPersistence,
  terminate,
  updateDoc,
  where,
  addDoc,
  connectFirestoreEmulator,
  onSnapshot,
  serverTimestamp,
  waitForPendingWrites,
  type Unsubscribe,
  type Query,
} from 'firebase/firestore';
import type { User as FirebaseUser } from 'firebase/auth';
import type {
  Representada,
  Cliente,
  Lead,
  Pedido,
  Produto,
  EmpresaRepresentacao,
  Usuario,
  MetaVendas,
  CommissionRule,
} from './types';
import { prepareLeadForCreate } from './leadFirestorePayload';
import { convertLeadToCliente as runLeadConversion } from './leadConversionLogic.mjs';
export { LeadConversionError } from './leadConversionLogic.mjs';
import {
  COMMERCIAL_CREATE_OFFLINE_MESSAGE,
  COMMERCIAL_SEQUENCE_PREPARATION_MESSAGE,
  fingerprintCommercialRecord,
  formatCommercialCode,
  getNextCommercialSequence,
} from './commercialCodeLogic.mjs';
import {
  createProductWithClaims as createProductWithClaimsLogic,
  updateProductWithClaims as updateProductWithClaimsLogic,
} from './productCatalogLogic.mjs';
import type { ProductClaimStore, ProductClaimTransaction, ProductCodeClaim } from './productCatalogLogic.mjs';
import { app, auth, isSystemAdminAccount } from './firebase-app';
import { syncAuthenticatedProfileId } from './userProfileSync.mjs';
import { currentYearMonth, monthlyGoalDocumentId, selectMonthlyGoal } from './monthlyGoal.mjs';
import { createDefaultTenantModuleConfig, normalizeTenantModuleConfig, CONFIG_KEYS } from './moduleRegistry.mjs';
import type { CapabilityKey, TenantModuleConfig } from './moduleRegistry.mjs';

export { app, auth, SYSTEM_ADMIN_EMAIL, isSystemAdminAccount } from './firebase-app';

// Persistent cache supports offline visits on a representative's trusted device.
// Server requests remain protected by Firestore rules; cached data is cleared
// when the user explicitly signs out after pending writes have synchronized.
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});

export async function waitForOfflineWritesToSync(): Promise<void> {
  await waitForPendingWrites(db);
}

export async function clearOfflineFirestoreCache(): Promise<void> {
  await terminate(db);
  await clearIndexedDbPersistence(db);
}

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

async function waitForServerRead<T>(request: Promise<T>): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('Network timeout while refreshing cached data.')), 3000);
      }),
    ]);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

async function readDocument(ref: ReturnType<typeof doc>, forceServer = false) {
  if (!forceServer) {
    try {
      const cached = await getDocFromCache(ref);
      if (cached.exists() || isBrowserOffline()) return cached;
    } catch (error) {
      if (isBrowserOffline()) throw error;
    }
  }
  try {
    return forceServer ? await getDoc(ref) : await waitForServerRead(getDoc(ref));
  } catch (error) {
    if (forceServer) throw error;
    try {
      return await getDocFromCache(ref);
    } catch {
      throw error;
    }
  }
}

async function readQuery(target: Query, forceServer = false) {
  if (forceServer) return getDocs(target);
  let cachedSnapshot;
  try {
    cachedSnapshot = await getDocsFromCache(target);
    if (cachedSnapshot.size > 0 || isBrowserOffline()) return cachedSnapshot;
  } catch (error) {
    if (isBrowserOffline()) throw error;
  }

  try {
    return forceServer ? await getDocs(target) : await waitForServerRead(getDocs(target));
  } catch (error) {
    if (cachedSnapshot) return cachedSnapshot;
    try {
      return await getDocsFromCache(target);
    } catch {
      throw error;
    }
  }
}

const appCheckSiteKey = import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY;
if (typeof window !== 'undefined' && appCheckSiteKey) {
  initializeAppCheck(app, {
    provider: new ReCaptchaV3Provider(appCheckSiteKey),
    isTokenAutoRefreshEnabled: true,
  });
}

if (import.meta.env.DEV && import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true') {
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
}

export interface TenantScope {
  tenantId: string;
  systemAdmin: boolean;
}

/** Module configuration is a small, non-sensitive control-plane document. */
export function subscribeTenantModuleConfig(
  tenantId: string,
  onChange: (config: TenantModuleConfig, isServerConfirmed: boolean) => void,
  onError: (error: unknown) => void,
): Unsubscribe {
  if (!tenantId || tenantId === 'all') throw new Error('Selecione uma empresa específica para ler os módulos.');
  return onSnapshot(
    doc(db, 'tenantModuleConfig', tenantId),
    { includeMetadataChanges: true },
    (snapshot) => {
      const data = snapshot.exists() ? snapshot.data() : undefined;
      const normalized = normalizeTenantModuleConfig(data, tenantId);
      // A cached enabled flag is stale-capable. Keep modules closed until the
      // Firestore server confirms the current tenant setting.
      const confirmed = !snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites;
      onChange(confirmed ? normalized : createDefaultTenantModuleConfig(tenantId), confirmed);
    },
    onError,
  );
}

export async function setTenantModuleEnabled(tenantId: string, moduleKey: CapabilityKey, enabled: boolean): Promise<void> {
  if (!tenantId || tenantId === 'all') throw new Error('Selecione uma empresa específica antes de alterar módulos.');
  if (!CONFIG_KEYS.includes(moduleKey) || typeof enabled !== 'boolean') throw new Error('Configuração de módulo inválida.');
  const actorUid = auth.currentUser?.uid;
  if (!actorUid) throw new Error('É necessário estar conectado como administrador do sistema.');

  const configRef = doc(db, 'tenantModuleConfig', tenantId);
  const auditRef = doc(collection(db, 'tenantModuleConfigAudit', tenantId, 'events'));
  await runTransaction(db, async (transaction) => {
    const currentSnapshot = await transaction.get(configRef);
    const current = normalizeTenantModuleConfig(currentSnapshot.exists() ? currentSnapshot.data() : undefined, tenantId);
    const isCoreModule = Object.hasOwn(current.enabledModules, moduleKey);
    const currentValue = isCoreModule
      ? current.enabledModules[moduleKey as keyof typeof current.enabledModules]
      : current.enabledFeatures[moduleKey as keyof typeof current.enabledFeatures];
    if (currentValue === enabled) return;

    const enabledModules = isCoreModule
      ? { ...current.enabledModules, [moduleKey]: enabled }
      : { ...current.enabledModules };
    const enabledFeatures = isCoreModule
      ? { ...current.enabledFeatures }
      : { ...current.enabledFeatures, [moduleKey]: enabled };
    if (isCoreModule && moduleKey !== 'cadastro' && enabled && !enabledModules.cadastro) {
      throw new Error('Ative Cadastro antes dos demais módulos comerciais.');
    }
    if (moduleKey === 'cadastro' && !enabled
      && (Object.entries(enabledModules).some(([key, value]) => key !== 'cadastro' && value)
        || Object.values(enabledFeatures).some(Boolean))) {
      throw new Error('Desative os outros módulos e recursos antes de desativar Cadastro.');
    }
    const featureParents: Record<string, string[]> = {
      priceLists: ['cadastro'], clientStatusReport: ['relatorios'],
      creditHold: ['financeiro', 'pedidos'], bulkOrders: ['pedidos'],
      subcommission: ['financeiro'], customerOrderLink: ['pedidos'],
    };
    const missingParents = !isCoreModule && enabled
      ? (featureParents[moduleKey] || []).filter((key) => !enabledModules[key as keyof typeof enabledModules])
      : [];
    if (missingParents.length) throw new Error(`Ative primeiro: ${missingParents.join(', ')}.`);
    if (isCoreModule && !enabled
      && Object.entries(enabledFeatures).some(([key, value]) => value && (featureParents[key] || []).includes(moduleKey))) {
      throw new Error('Desative os recursos dependentes antes de desativar este módulo.');
    }

    const nextConfig: TenantModuleConfig = {
      schemaVersion: 2,
      tenantId,
      enabledModules,
      enabledFeatures,
    };
    const auditEventId = auditRef.id;
    transaction.set(configRef, {
      ...nextConfig,
      updatedAt: serverTimestamp(),
      updatedBy: actorUid,
      lastAuditEventId: auditEventId,
    });
    transaction.set(auditRef, {
      tenantId,
      actorUid,
      occurredAt: serverTimestamp(),
      enabledModules,
      enabledFeatures,
      configEventId: auditEventId,
    });
  });
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

function removeUndefinedFields(value: any): any {
  if (Array.isArray(value)) return value.map(removeUndefinedFields);
  if (value !== null && typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    Object.keys(value).forEach((key) => {
      if (value[key] !== undefined) clean[key] = removeUndefinedFields(value[key]);
    });
    return clean;
  }
  return value;
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const message = error instanceof Error ? error.message : String(error);
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code || '')
    : '';
  // Never include document contents, credentials, or email addresses in logs.
  console.error('Firestore operation failed', { operationType, path, code: code || undefined, message });
  if (error instanceof Error) throw error;
  const wrappedError = new Error(message) as Error & { code?: string };
  if (code) wrappedError.code = code;
  throw wrappedError;
}

function requireTenant(scope: TenantScope): void {
  if (!scope.systemAdmin && !scope.tenantId) {
    throw new Error('A empresa do usuário autenticado não foi encontrada.');
  }
}

function canSeeAllOrders(user?: Usuario): boolean {
  return Boolean(user && (user.role === 'Administrador' || (user.permissoes?.verTodasVendas ?? user.role === 'Representante')));
}

function canSeeAllLeads(user?: Usuario): boolean {
  return Boolean(user && (user.role === 'Administrador' || (user.permissoes?.verTodosLeads ?? user.role === 'Representante')));
}

export function scopedCollection(name: string, scope: TenantScope, owner?: Usuario): Query {
  requireTenant(scope);
  const base = collection(db, name);
  let scoped: Query;
  if (scope.systemAdmin && scope.tenantId === 'all') scoped = base;
  else if (name === 'empresas') scoped = query(base, where('id', '==', scope.tenantId));
  else scoped = query(base, where('empresaRepresentacaoId', '==', scope.tenantId));
  if (name === 'pedidos' && !scope.systemAdmin && owner?.id && !canSeeAllOrders(owner)) {
    const userIds = Array.from(new Set([owner.id, owner.legacyId].filter((id): id is string => Boolean(id))));
    return query(scoped, where('createdByUserId', 'in', userIds));
  }
  if (name === 'leads' && !scope.systemAdmin && owner?.id && !canSeeAllLeads(owner)) {
    const userIds = Array.from(new Set([owner.id, owner.legacyId].filter((id): id is string => Boolean(id))));
    return query(scoped, where('responsavelUserId', 'in', userIds));
  }
  return scoped;
}

function toUserProfile(data: Record<string, any>, id: string): Usuario {
  const { senha: _password, gmailUser: _gmailUser, gmailAppPass: _gmailPass, ...safeData } = data;
  return { ...safeData, id } as Usuario;
}

/**
 * Resolves an authenticated Firebase identity to a protected tenant profile.
 * Existing users whose old profile is keyed by a legacy ID are copied to the
 * Auth UID only after they verify ownership of that email address. The
 * Firestore rules enforce that the copied role and tenant match that source.
 */
export async function resolveUserProfile(user: FirebaseUser): Promise<Usuario> {
  if (!user.emailVerified || !user.email) {
    throw new Error('Confirme seu e-mail antes de acessar o sistema.');
  }

  if (isSystemAdminAccount(user)) {
    return {
      id: user.uid,
      nome: user.displayName || 'Raul Soares',
      email: user.email,
      role: 'Administrador',
      ativo: true,
    };
  }

  const uidRef = doc(db, 'usuarios', user.uid);
  try {
    const uidSnapshot = await readDocument(uidRef);
    if (uidSnapshot.exists()) {
      const storedProfile = uidSnapshot.data();
      const profile = toUserProfile(storedProfile, user.uid);
      if (!profile.ativo || profile.email.toLowerCase() !== user.email.toLowerCase()) {
        throw new Error('Este acesso está inativo ou não corresponde ao e-mail autenticado.');
      }
      const synchronizedProfile = await syncAuthenticatedProfileId(user.uid, storedProfile, async (patch) => {
        // Keep offline sessions usable; the online auth listener retries this
        // narrow repair when connectivity returns.
        if (isBrowserOffline()) return;
        await updateDoc(uidRef, patch);
      });
      return toUserProfile(synchronizedProfile, user.uid);
    }

    const matchingProfiles = await readQuery(
      query(collection(db, 'usuarios'), where('email', '==', user.email), where('ativo', '==', true)),
    );
    const sources = matchingProfiles.docs.filter((item) => item.id !== user.uid && item.data().ativo === true);
    if (sources.length > 1) {
      throw new Error('Há mais de um convite ativo para este e-mail. Peça ao administrador para revisar os cadastros duplicados.');
    }
    const source = sources[0];
    if (!source) {
      throw new Error('Não encontrei um convite ativo para este e-mail. Peça ao administrador da empresa para cadastrá-lo.');
    }

    const sourceData = source.data();
    if (!sourceData.empresaRepresentacaoId) {
      throw new Error('O cadastro ainda não está vinculado a uma empresa. Peça ao administrador para corrigir o convite.');
    }

    const profileData = removeUndefinedFields({
      ...toUserProfile(sourceData, user.uid),
      id: user.uid,
      email: user.email,
      legacyId: source.id,
    });
    await setDoc(uidRef, profileData);

    // The legacy password was plaintext. Remove it as soon as the verified
    // account has a UID-bound profile. The bulk cleanup script handles users
    // who have not signed in yet.
    const secretFields = ['senha', 'gmailUser', 'gmailAppPass'] as const;
    const cleanup = Object.fromEntries(secretFields
      .filter((field) => Object.prototype.hasOwnProperty.call(sourceData, field))
      .map((field) => [field, deleteField()]));
    if (Object.keys(cleanup).length > 0) {
      await updateDoc(source.ref, cleanup);
    }

    return profileData as Usuario;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'usuarios');
  }
}

function tenantQuery(name: string, scope: TenantScope): Query {
  return scopedCollection(name, scope);
}

async function getTenantRecords<T>(name: string, scope: TenantScope, forceServer = false): Promise<T[]> {
  requireTenant(scope);
  try {
    const snapshot = await readQuery(tenantQuery(name, scope), forceServer);
    return snapshot.docs.map((item) => item.data() as T);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, name);
  }
}

export async function getRepresentadas(scope: TenantScope, forceServer = false): Promise<Representada[]> {
  return getTenantRecords<Representada>('representadas', scope, forceServer);
}

export async function saveRepresentada(rep: Representada): Promise<void> {
  try {
    await setDoc(doc(db, 'representadas', rep.id), removeUndefinedFields(rep));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'representadas');
  }
}

type CommercialCodeCollection = 'clientes' | 'representadas';

async function createWithCommercialCode<T extends Cliente | Representada>(
  collectionName: CommercialCodeCollection,
  record: T,
): Promise<T> {
  if (isBrowserOffline()) throw new Error(COMMERCIAL_CREATE_OFFLINE_MESSAGE);
  const tenantId = record.empresaRepresentacaoId;
  if (!tenantId || tenantId === 'all') {
    throw new Error('Selecione uma empresa válida para gerar o código comercial.');
  }

  const recordRef = doc(db, collectionName, record.id);
  const counterRef = doc(db, 'codigoComercialCounters', tenantId, 'tipos', collectionName);
  const requestRef = doc(db, 'codigoComercialRequests', tenantId, 'tipos', collectionName, 'requests', record.id);
  try {
    const initialCounter = await getDoc(counterRef);
    let legacyHighestSequence = 0;
    if (!initialCounter.exists()) {
      // New sequences may start at one only when no explicit legacy business
      // code exists. Historical numeric codes need an administrator-prepared
      // counter; client rules reject any arbitrary initial seed.
      const existingRecords = await getDocs(query(
        collection(db, collectionName),
        where('empresaRepresentacaoId', '==', tenantId),
      ));
      legacyHighestSequence = getNextCommercialSequence(
        existingRecords.docs.map((snapshot) => snapshot.data()),
        tenantId,
      ) - 1;
      if (legacyHighestSequence > 0) {
        throw new Error(COMMERCIAL_SEQUENCE_PREPARATION_MESSAGE);
      }
    }
    const normalizedRecord = removeUndefinedFields(record);
    const payloadFingerprint = await fingerprintCommercialRecord(normalizedRecord);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      let attemptedSequence = 0;
      try {
        return await runTransaction(db, async (transaction) => {
          const requestSnapshot = await transaction.get(requestRef);
          if (requestSnapshot.exists()) {
            const existingRequest = requestSnapshot.data();
            if (existingRequest.empresaRepresentacaoId === tenantId
              && existingRequest.tipoCadastro === collectionName
              && existingRequest.registroId === record.id
              && existingRequest.payloadFingerprint === payloadFingerprint
              && typeof existingRequest.codigoComercial === 'string') {
              return { ...record, codigoComercial: existingRequest.codigoComercial } as T;
            }
            throw new Error('Já existe uma solicitação diferente para este cadastro. Reabra a tela antes de tentar novamente.');
          }

          const counterSnapshot = await transaction.get(counterRef);
          let currentSequence = legacyHighestSequence;
          if (counterSnapshot.exists()) {
            const storedSequence = counterSnapshot.data().ultimoNumero;
            if (!Number.isSafeInteger(storedSequence) || storedSequence < 0) {
              throw new Error('A sequência de códigos comerciais precisa de revisão antes de novos cadastros.');
            }
            currentSequence = storedSequence;
          }

          const nextSequence = getNextCommercialSequence([], tenantId, currentSequence);
          attemptedSequence = nextSequence;
          const codigoComercial = formatCommercialCode(nextSequence);
          const createdRecord = { ...record, codigoComercial } as T;
          const claimRef = doc(db, 'codigoComercialClaims', tenantId, 'tipos', collectionName, 'codigos', codigoComercial);
          const existingClaim = await transaction.get(claimRef);
          if (existingClaim.exists()) {
            throw new Error('O código comercial já está reservado nesta empresa. Tente novamente para gerar o próximo.');
          }
          transaction.set(requestRef, {
            empresaRepresentacaoId: tenantId,
            tipoCadastro: collectionName,
            codigoComercial,
            registroId: record.id,
            payloadFingerprint,
          });
          transaction.set(counterRef, {
            empresaRepresentacaoId: tenantId,
            tipoCadastro: collectionName,
            ultimoNumero: nextSequence,
            codigoComercial,
            registroId: record.id,
          });
          transaction.set(claimRef, {
            empresaRepresentacaoId: tenantId,
            tipoCadastro: collectionName,
            codigoComercial,
            registroId: record.id,
          });
          transaction.set(recordRef, { ...normalizedRecord, codigoComercial });
          return createdRecord;
        });
      } catch (error) {
        const errorCode = error instanceof Error && 'code' in error
          ? String((error as Error & { code?: unknown }).code)
          : '';
        if (errorCode !== 'permission-denied' || attemptedSequence < 1 || attempt === 4) throw error;

        let latestCounter;
        try {
          latestCounter = await getDocFromServer(counterRef);
        } catch {
          throw error;
        }
        const confirmedSequence = latestCounter.exists() ? latestCounter.data().ultimoNumero : 0;
        if (!Number.isSafeInteger(confirmedSequence) || confirmedSequence < attemptedSequence) throw error;
        legacyHighestSequence = Math.max(legacyHighestSequence, confirmedSequence);
      }
    }
    throw new Error('Não foi possível reservar um código comercial após várias tentativas. Tente novamente.');
  } catch (error) {
    const errorCode = error instanceof Error && 'code' in error
      ? String((error as Error & { code?: unknown }).code || '')
      : '';
    const errorMessage = error instanceof Error ? error.message : String(error);
    if (isBrowserOffline()
      || ['unavailable', 'deadline-exceeded', 'network-request-failed'].includes(errorCode)
      || /client is offline|network|timed out|deadline exceeded|could not reach/i.test(errorMessage)) {
      throw new Error(COMMERCIAL_CREATE_OFFLINE_MESSAGE);
    }
    handleFirestoreError(error, OperationType.CREATE, `${collectionName}/${tenantId}`);
  }
}

export async function createRepresentadaWithCommercialCode(rep: Representada): Promise<Representada> {
  return createWithCommercialCode('representadas', rep);
}

export async function deleteRepresentada(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'representadas', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'representadas');
  }
}

export async function getClientes(scope: TenantScope, forceServer = false): Promise<Cliente[]> {
  return getTenantRecords<Cliente>('clientes', scope, forceServer);
}

export async function saveCliente(cli: Cliente): Promise<void> {
  try {
    await setDoc(doc(db, 'clientes', cli.id), removeUndefinedFields(cli));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'clientes');
  }
}

export async function createClienteWithCommercialCode(cli: Cliente): Promise<Cliente> {
  return createWithCommercialCode('clientes', cli);
}

export async function deleteCliente(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'clientes', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'clientes');
  }
}

export async function getLeads(scope: TenantScope, user?: Usuario, forceServer = false): Promise<Lead[]> {
  const scoped = scopedCollection('leads', scope, user);
  try {
    const snapshot = await readQuery(scoped, forceServer);
    return snapshot.docs.map((item) => item.data() as Lead);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'leads');
  }
}

export async function saveLead(lead: Lead): Promise<void> {
  try {
    await setDoc(doc(db, 'leads', lead.id), removeUndefinedFields(lead));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'leads');
  }
}

/** Create ownership fields from the verified Firebase identity, never from UI-supplied IDs. */
export async function createLead(lead: Lead): Promise<void> {
  const user = auth.currentUser;
  if (!user?.emailVerified) {
    const error = new Error('É necessário autenticar novamente para cadastrar um lead.') as Error & { code: string };
    error.code = 'unauthenticated';
    throw error;
  }

  const authenticatedLead = prepareLeadForCreate({
    ...lead,
    responsavelUserId: user.uid,
    criadoPorUserId: user.uid,
  });
  try {
    await setDoc(doc(db, 'leads', authenticatedLead.id), removeUndefinedFields(authenticatedLead));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'leads');
  }
}

/** Creates a linked customer first, then finalizes the lead conversion. */
export async function convertLeadToCliente(lead: Lead, cliente: Cliente): Promise<Cliente> {
  return runLeadConversion(lead, cliente, {
    readLinkedClient: async (id) => {
      const snapshot = await getDocFromServer(doc(db, 'clientes', id));
      return snapshot.exists()
        ? { ...snapshot.data(), id: snapshot.id } as Cliente
        : null;
    },
    createClient: createClienteWithCommercialCode,
    finalizeLead: async (leadToFinalize) => {
      await updateDoc(doc(db, 'leads', leadToFinalize.id), removeUndefinedFields(leadToFinalize));
    },
    onFinalizeError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      console.warn('Lead conversion finalization failed', { operationType: OperationType.UPDATE, path: 'leads', message });
    },
  });
}

export async function getPedidos(scope: TenantScope, user?: Usuario, forceServer = false): Promise<Pedido[]> {
  const scoped = scopedCollection('pedidos', scope, user);
  try {
    const snapshot = await readQuery(scoped, forceServer);
    return snapshot.docs.map((item) => item.data() as Pedido);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'pedidos');
  }
}

export async function savePedido(ped: Pedido): Promise<void> {
  try {
    await setDoc(doc(db, 'pedidos', ped.id), removeUndefinedFields(ped));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'pedidos');
  }
}

export async function deletePedido(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'pedidos', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'pedidos');
  }
}

export async function getProdutos(scope: TenantScope, forceServer = false): Promise<Produto[]> {
  return getTenantRecords<Produto>('produtos', scope, forceServer);
}

export async function saveProduto(prod: Produto): Promise<void> {
  await updateProdutoWithClaims(prod);
}

async function createProductClaimStore(): Promise<ProductClaimStore> {
  const hashIdentity = async (kind: string, tenantId: string, representadaId: string, value: string) => {
    const bytes = new TextEncoder().encode(JSON.stringify([kind, tenantId, representadaId, value]));
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  };

  return {
    makeProductId: async (tenantId, representadaId, normalizedName) =>
      `prod-${await hashIdentity('product', tenantId, representadaId, normalizedName)}`,
    makeCodeClaimId: async (tenantId, representadaId, normalizedCode) =>
      `code-${await hashIdentity('code', tenantId, representadaId, normalizedCode)}`,
    runTransaction: <T>(work: (transaction: ProductClaimTransaction) => Promise<T>) =>
      runTransaction(db, (transaction) => work({
        getProduct: async (id) => {
          const snapshot = await transaction.get(doc(db, 'produtos', id));
          return snapshot.exists() ? snapshot.data() as Produto : null;
        },
        getCodeClaim: async (id) => {
          const snapshot = await transaction.get(doc(db, 'productCodeClaims', id));
          return snapshot.exists() ? snapshot.data() as ProductCodeClaim : null;
        },
        createProduct: (product) => {
          transaction.set(doc(db, 'produtos', product.id), removeUndefinedFields(product));
        },
        updateProduct: (product) => {
          transaction.set(doc(db, 'produtos', product.id), removeUndefinedFields(product));
        },
        setCodeClaim: (id, claim) => {
          transaction.set(doc(db, 'productCodeClaims', id), claim);
        },
      })),
  };
}

export async function createProdutoWithClaims(prod: Omit<Produto, 'id'>): Promise<{ product: Produto; created: boolean }> {
  try {
    return await createProductWithClaimsLogic(prod, await createProductClaimStore());
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'produtos');
  }
}

export async function updateProdutoWithClaims(prod: Produto): Promise<{ product: Produto; updated: boolean }> {
  try {
    return await updateProductWithClaimsLogic(prod, await createProductClaimStore());
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'produtos');
  }
}

export async function deleteProduto(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'produtos', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'produtos');
  }
}

export async function getEmpresas(scope: TenantScope, forceServer = false): Promise<EmpresaRepresentacao[]> {
  try {
    if (scope.systemAdmin && scope.tenantId === 'all') {
      const snapshot = await readQuery(collection(db, 'empresas'), forceServer);
      return snapshot.docs.map((item) => item.data() as EmpresaRepresentacao);
    }
    requireTenant(scope);
    const snapshot = await readDocument(doc(db, 'empresas', scope.tenantId), forceServer);
    return snapshot.exists() ? [snapshot.data() as EmpresaRepresentacao] : [];
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'empresas');
  }
}

function safeEmpresa(emp: EmpresaRepresentacao): Record<string, unknown> {
  const clean = { ...emp } as Record<string, unknown>;
  delete clean.gmailUser;
  delete clean.gmailAppPass;
  return removeUndefinedFields(clean);
}

export async function saveEmpresa(emp: EmpresaRepresentacao): Promise<void> {
  try {
    await setDoc(doc(db, 'empresas', emp.id), safeEmpresa(emp));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'empresas');
  }
}

export async function deleteEmpresa(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'empresas', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'empresas');
  }
}

export async function getUsuarios(scope: TenantScope, currentUser: Usuario, canManageUsers: boolean, forceServer = false): Promise<Usuario[]> {
  const result = new Map<string, Usuario>([[currentUser.id, currentUser]]);
  if (!canManageUsers) return Array.from(result.values());
  try {
    const snapshot = await readQuery(tenantQuery('usuarios', scope), forceServer);
    const documents = snapshot.docs.map((item) => ({ id: item.id, data: item.data() }));
    const linkedLegacyIds = new Set<string>(documents.map(({ data }) => data.legacyId).filter((id): id is string => typeof id === 'string'));
    documents.forEach(({ id, data }) => {
      const user = toUserProfile(data, id);
      // Hide only an invitation that has already been linked to its Auth UID.
      if (id !== currentUser.id && !linkedLegacyIds.has(id)) result.set(user.id, user);
    });
    return Array.from(result.values());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'usuarios');
  }
}

export async function saveUsuario(user: Usuario): Promise<void> {
  try {
    const documentId = user.id;
    const clean = { ...user, id: documentId } as Record<string, unknown>;
    delete clean.senha;
    delete clean.gmailUser;
    delete clean.gmailAppPass;
    await setDoc(doc(db, 'usuarios', documentId), removeUndefinedFields(clean));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'usuarios');
  }
}

export async function deleteUsuario(id: string): Promise<void> {
  try {
    const target = await readDocument(doc(db, 'usuarios', id));
    const legacyId = target.exists() ? target.data().legacyId : undefined;
    if (typeof legacyId === 'string' && legacyId !== id) {
      await deleteDoc(doc(db, 'usuarios', legacyId));
    }
    await deleteDoc(doc(db, 'usuarios', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'usuarios');
  }
}

export async function getMeta(scope: TenantScope, forceServer = false, ownerUserId?: string): Promise<MetaVendas> {
  if (!scope.systemAdmin) requireTenant(scope);
  try {
    const snapshot = await readQuery(scope.systemAdmin && scope.tenantId === 'all'
      ? collection(db, 'meta')
      : tenantQuery('meta', scope), forceServer);
    const records = snapshot.docs.map((item) => ({ ...item.data(), id: item.id } as MetaVendas));
    if (ownerUserId && !(scope.systemAdmin && scope.tenantId === 'all')) {
      return selectMonthlyGoal(records, {
        tenantId: scope.tenantId,
        ownerUserId,
        defaultYearMonth: currentYearMonth(),
      }) as MetaVendas;
    }
    if (records.length) return records[0];
    return { metaMensal: 0, anoMes: currentYearMonth(), empresaRepresentacaoId: scope.tenantId };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'meta');
  }
}

export async function saveMeta(meta: MetaVendas): Promise<void> {
  if (!meta.empresaRepresentacaoId || !meta.ownerUserId) {
    throw new Error('A meta precisa estar vinculada ao usuário e à empresa autorizados.');
  }
  try {
    const id = monthlyGoalDocumentId(meta.empresaRepresentacaoId, meta.ownerUserId, meta.anoMes);
    await setDoc(doc(db, 'meta', id), removeUndefinedFields({ ...meta, id }));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'meta');
  }
}

export async function getCommissionRules(scope: TenantScope, forceServer = false): Promise<CommissionRule[]> {
  return getTenantRecords<CommissionRule>('regras_comissao', scope, forceServer);
}

export async function saveCommissionRule(rule: CommissionRule): Promise<void> {
  if (!rule.id || !rule.empresaRepresentacaoId) throw new Error('A regra de comissão precisa estar vinculada à empresa.');
  try {
    await setDoc(doc(db, 'regras_comissao', rule.id), removeUndefinedFields(rule));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'regras_comissao');
  }
}

export async function deleteCommissionRule(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'regras_comissao', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'regras_comissao');
  }
}

export async function testarConexaoFirebase(usuarioEmail?: string): Promise<string> {
  try {
    const result = await addDoc(collection(db, 'teste_conexao'), {
      data: new Date().toISOString(),
      mensagem: 'Conexão efetuada com sucesso a partir do RepresentaPRO',
      usuario: usuarioEmail || auth.currentUser?.email || 'Autenticado',
      uid: auth.currentUser?.uid || '',
    });
    return result.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'teste_conexao');
  }
}
