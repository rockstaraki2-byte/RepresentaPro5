import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  query,
  runTransaction,
  setDoc,
  serverTimestamp,
  updateDoc,
  writeBatch,
  where,
} from 'firebase/firestore';
import { convertLeadToCliente } from '../src/leadConversionLogic.mjs';
import { currentYearMonth, MAX_MONTHLY_GOAL_AMOUNT } from '../src/monthlyGoal.mjs';

const projectId = 'demo-representapro-modules';
let environment;

const profile = (id, email, company, role = 'Vendedor', permissions = {}) => ({
  id,
  nome: id,
  email,
  role,
  ativo: true,
  empresaRepresentacaoId: company,
  permissoes: permissions,
});

const legacyTenantModuleConfig = (tenantId, enabledModules = {}) => ({
  schemaVersion: 1,
  tenantId,
  enabledModules: {
    priceLists: false, clientStatusReport: false, creditHold: false,
    bulkOrders: false, subcommission: false, customerOrderLink: false,
    ...enabledModules,
  },
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedBy: 'legacy-fixture',
});

const currentTenantModuleConfig = (tenantId, { modules = {}, features = {}, eventId = 'event-1' } = {}) => ({
  schemaVersion: 2,
  tenantId,
  enabledModules: { cadastro: true, pedidos: false, financeiro: false, relatorios: false, faturamento: false, crm: false, ...modules },
  enabledFeatures: { priceLists: false, clientStatusReport: false, creditHold: false, bulkOrders: false, subcommission: false, customerOrderLink: false, ...features },
  updatedAt: serverTimestamp(),
  updatedBy: 'system-admin-uid',
  lastAuditEventId: eventId,
});

const client = (id, company) => ({
  id,
  nomeFantasia: `Cliente ${id}`,
  cnpj: '00000000000000',
  empresaRepresentacaoId: company,
});

const representedCompany = (id, company, patch = {}) => ({
  id,
  empresaRepresentacaoId: company,
  nomeFantasia: `Representada ${id}`,
  razaoSocial: `Razão Social ${id}`,
  cnpj: '12345678000199',
  comissaoPadrao: 5,
  telefone: '',
  email: '',
  segmento: 'Geral',
  contato: '',
  ...patch,
});

const order = (id, company, owner) => ({
  id,
  numeroPedido: id,
  clienteId: 'client-a',
  representadaId: 'rep-a',
  dataPedido: '2026-10-21',
  itens: [],
  valorTotal: 100,
  comissaoPercentual: 5,
  valorComissao: 5,
  status: 'Pendente',
  empresaRepresentacaoId: company,
  createdByUserId: owner,
});

const commissionRule = (id, company, createdBy, patch = {}) => ({
  id,
  empresaRepresentacaoId: company,
  representadaId: 'rep-a',
  percentual: 8,
  ativa: true,
  criadoPorUserId: createdBy,
  criadoEm: '2026-10-28T10:00:00.000Z',
  atualizadoEm: '2026-10-28T10:00:00.000Z',
  ...patch,
});

const monthlyGoal = (ownerUserId, company, yearMonth, amount, patch = {}) => {
  const id = `meta-${company}-${ownerUserId}-${yearMonth}`;
  return {
    id,
    ownerUserId,
    empresaRepresentacaoId: company,
    anoMes: yearMonth,
    metaMensal: amount,
    ...patch,
  };
};

const shiftYearMonth = (yearMonth, offset) => {
  const [year, month] = yearMonth.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + offset, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
};

const lead = (id, company, owner) => ({
  id,
  empresaRepresentacaoId: company,
  nomeFantasia: `Lead ${id}`,
  cnpj: '00000000000000',
  etapa: 'Novo',
  responsavelUserId: owner,
  criadoPorUserId: owner,
  criadoEm: '2026-10-26T10:00:00.000Z',
  atualizadoEm: '2026-10-26T10:00:00.000Z',
});

async function createCommercialRecord(db, collectionName, record) {
  const sequenceRef = doc(db, 'codigoComercialCounters', record.empresaRepresentacaoId, 'tipos', collectionName);
  const requestRef = doc(db, 'codigoComercialRequests', record.empresaRepresentacaoId, 'tipos', collectionName, 'requests', record.id);
  const recordRef = doc(db, collectionName, record.id);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    let attemptedSequence = 0;
    try {
      return await runTransaction(db, async (transaction) => {
        const requestSnapshot = await transaction.get(requestRef);
        if (requestSnapshot.exists()) {
          return { ...record, codigoComercial: requestSnapshot.data().codigoComercial };
        }
        const sequenceSnapshot = await transaction.get(sequenceRef);
        const nextNumber = sequenceSnapshot.exists() ? sequenceSnapshot.data().ultimoNumero + 1 : 1;
        attemptedSequence = nextNumber;
        const codigoComercial = String(nextNumber).padStart(6, '0');
        const claimRef = doc(db, 'codigoComercialClaims', record.empresaRepresentacaoId, 'tipos', collectionName, 'codigos', codigoComercial);
        const claimSnapshot = await transaction.get(claimRef);
        if (claimSnapshot.exists()) throw new Error('Commercial code was already claimed.');
        const sequence = {
          empresaRepresentacaoId: record.empresaRepresentacaoId,
          tipoCadastro: collectionName,
          ultimoNumero: nextNumber,
          codigoComercial,
          registroId: record.id,
        };
        transaction.set(requestRef, {
          empresaRepresentacaoId: record.empresaRepresentacaoId,
          tipoCadastro: collectionName,
          codigoComercial,
          registroId: record.id,
          payloadFingerprint: 'a'.repeat(64),
        });
        transaction.set(claimRef, {
          empresaRepresentacaoId: record.empresaRepresentacaoId,
          tipoCadastro: collectionName,
          codigoComercial,
          registroId: record.id,
        });
        transaction.set(sequenceRef, sequence);
        transaction.set(recordRef, { ...record, codigoComercial });
        return { ...record, codigoComercial };
      });
    } catch (error) {
      const errorCode = error instanceof Error && 'code' in error
        ? String((error).code)
        : '';
      if (errorCode !== 'permission-denied' || attemptedSequence < 1 || attempt === 4) throw error;
      const latestSequence = await getDoc(sequenceRef);
      if (!latestSequence.exists() || latestSequence.data().ultimoNumero < attemptedSequence) throw error;
    }
  }
  throw new Error('Unable to reserve test commercial code.');
}

async function attemptCommercialAllocation(db, collectionName, record, sequenceNumber, codigoComercial) {
  const tenantId = record.empresaRepresentacaoId;
  const sequenceRef = doc(db, 'codigoComercialCounters', tenantId, 'tipos', collectionName);
  const requestRef = doc(db, 'codigoComercialRequests', tenantId, 'tipos', collectionName, 'requests', record.id);
  const claimRef = doc(db, 'codigoComercialClaims', tenantId, 'tipos', collectionName, 'codigos', codigoComercial);
  const recordRef = doc(db, collectionName, record.id);
  return runTransaction(db, async (transaction) => {
    await transaction.get(requestRef);
    await transaction.get(sequenceRef);
    await transaction.get(claimRef);
    transaction.set(requestRef, {
      empresaRepresentacaoId: tenantId,
      tipoCadastro: collectionName,
      codigoComercial,
      registroId: record.id,
      payloadFingerprint: 'c'.repeat(64),
    });
    transaction.set(claimRef, {
      empresaRepresentacaoId: tenantId,
      tipoCadastro: collectionName,
      codigoComercial,
      registroId: record.id,
    });
    transaction.set(sequenceRef, {
      empresaRepresentacaoId: tenantId,
      tipoCadastro: collectionName,
      ultimoNumero: sequenceNumber,
      codigoComercial,
      registroId: record.id,
    });
    transaction.set(recordRef, { ...record, codigoComercial });
    return { ...record, codigoComercial };
  });
}

before(async () => {
  const rules = await readFile(new URL('../firestore.rules', import.meta.url), 'utf8');
  environment = await initializeTestEnvironment({
    projectId,
    firestore: { rules },
  });
});

beforeEach(async () => {
  await environment.clearFirestore();
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'tenantModuleConfig', 'tenant-a'), legacyTenantModuleConfig('tenant-a', { priceLists: true }));
    await setDoc(doc(db, 'tenantModuleConfig', 'tenant-b'), legacyTenantModuleConfig('tenant-b'));
    await setDoc(doc(db, 'usuarios', 'admin-a'), profile('admin-a', 'admin-a@example.com', 'tenant-a', 'Administrador'));
    await setDoc(doc(db, 'usuarios', 'seller-a-uid'), profile('seller-a-uid', 'seller-a@example.com', 'tenant-a', 'Vendedor', { verTodasVendas: false }));
    await setDoc(doc(db, 'usuarios', 'seller-order-editor-uid'), profile('seller-order-editor-uid', 'seller-order-editor@example.com', 'tenant-a', 'Vendedor', { editarPedidos: true, verTodasVendas: true }));
    await setDoc(doc(db, 'usuarios', 'seller-no-order-edit-uid'), profile('seller-no-order-edit-uid', 'seller-no-order-edit@example.com', 'tenant-a', 'Vendedor', { editarPedidos: false, verTodasVendas: true }));
    await setDoc(doc(db, 'usuarios', 'product-creator-uid'), profile('product-creator-uid', 'product-creator@example.com', 'tenant-a', 'Vendedor', { verProdutos: true, editarProdutos: true }));
    await setDoc(doc(db, 'usuarios', 'no-product-view-uid'), profile('no-product-view-uid', 'no-product-view@example.com', 'tenant-a', 'Vendedor', { verProdutos: false, editarProdutos: true }));
    await setDoc(doc(db, 'usuarios', 'manager-a-uid'), profile('manager-a-uid', 'manager-a@example.com', 'tenant-a', 'Vendedor', { gerenciarUsuarios: true }));
    await setDoc(doc(db, 'usuarios', 'admin-b'), profile('admin-b', 'admin-b@example.com', 'tenant-b', 'Administrador'));
    await setDoc(doc(db, 'usuarios', 'rep-a-uid'), profile('rep-a-uid', 'rep-a@example.com', 'tenant-a', 'Representante'));
    await setDoc(doc(db, 'usuarios', 'rep-finance-uid'), profile('rep-finance-uid', 'rep-finance@example.com', 'tenant-a', 'Representante', { verComissoes: true }));
    await setDoc(doc(db, 'usuarios', 'finance-a-uid'), profile('finance-a-uid', 'finance-a@example.com', 'tenant-a', 'Vendedor', { verFinanceiro: true }));
    await setDoc(doc(db, 'usuarios', 'finance-b-uid'), profile('finance-b-uid', 'finance-b@example.com', 'tenant-a', 'Vendedor', { verFinanceiro: true }));
    await setDoc(doc(db, 'usuarios', 'finance-tenant-b-uid'), profile('finance-tenant-b-uid', 'finance-tenant-b@example.com', 'tenant-b', 'Vendedor', { verFinanceiro: true }));
    await setDoc(doc(db, 'usuarios', 'no-leads-uid'), profile('no-leads-uid', 'no-leads@example.com', 'tenant-a', 'Vendedor', { verLeads: false, editarLeads: false }));
    await setDoc(doc(db, 'usuarios', 'module-reader-uid'), profile('module-reader-uid', 'module-reader@example.com', 'tenant-a', 'Vendedor', { verTabelaPrecos: true }));
    await setDoc(doc(db, 'usuarios', 'legacy-module-reader-uid'), profile('legacy-module-reader-uid', 'legacy-module-reader@example.com', 'tenant-a', 'Vendedor', { verTabelaPrecos: true }));
    await setDoc(doc(db, 'usuarios', 'module-no-permission-uid'), profile('module-no-permission-uid', 'module-no-permission@example.com', 'tenant-a', 'Vendedor'));
    await setDoc(doc(db, 'clientes', 'client-a'), client('client-a', 'tenant-a'));
    await setDoc(doc(db, 'priceLists', 'legacy-price-list'), { id: 'legacy-price-list', empresaRepresentacaoId: 'tenant-a' });
    await setDoc(doc(db, 'clientes', 'client-b'), client('client-b', 'tenant-b'));
    await setDoc(doc(db, 'representadas', 'rep-a'), { id: 'rep-a', empresaRepresentacaoId: 'tenant-a' });
    await setDoc(doc(db, 'representadas', 'rep-a2'), { id: 'rep-a2', empresaRepresentacaoId: 'tenant-a' });
    await setDoc(doc(db, 'representadas', 'rep-b'), { id: 'rep-b', empresaRepresentacaoId: 'tenant-b' });
    await setDoc(doc(db, 'produtos', 'product-a'), { id: 'product-a', empresaRepresentacaoId: 'tenant-a', representadaId: 'rep-a' });
    await setDoc(doc(db, 'produtos', 'product-a2'), { id: 'product-a2', empresaRepresentacaoId: 'tenant-a', representadaId: 'rep-a2' });
    await setDoc(doc(db, 'produtos', 'product-b'), { id: 'product-b', empresaRepresentacaoId: 'tenant-b', representadaId: 'rep-b' });
    await setDoc(doc(db, 'pedidos', 'order-seller-a'), order('order-seller-a', 'tenant-a', 'seller-a-uid'));
    await setDoc(doc(db, 'pedidos', 'order-seller-b'), order('order-seller-b', 'tenant-a', 'someone-else'));
    await setDoc(doc(db, 'pedidos', 'order-created-by-another'), {
      ...order('order-created-by-another', 'tenant-a', 'seller-b-uid'),
      itens: [{ id: 'item-original', descricao: 'Produto existente', quantidade: 1, precoUnitario: 100, totalItem: 100 }],
      valorSubtotal: 100,
      valorTotal: 100,
      valorComissao: 5,
    });
    await setDoc(doc(db, 'pedidos', 'order-tenant-b'), order('order-tenant-b', 'tenant-b', 'other-uid'));
    await setDoc(doc(db, 'pedidos', 'order-representative-a'), {
      ...order('order-representative-a', 'tenant-a', 'rep-a-uid'),
      itens: [{ id: 'item-existing', descricao: 'Produto anterior', quantidade: 1, precoUnitario: 20, totalItem: 20 }],
      valorSubtotal: 20,
      valorTotal: 20,
      valorComissao: 1,
    });
    await setDoc(doc(db, 'pedidos', 'order-representative-fractional'), {
      ...order('order-representative-fractional', 'tenant-a', 'rep-a-uid'),
      itens: [{ id: 'item-fractional-existing', descricao: 'Produto anterior', quantidade: 1, precoUnitario: 100, totalItem: 100 }],
      valorSubtotal: 100,
      valorTotal: 100,
      comissaoPercentual: 1,
      valorComissao: 1,
    });
    await setDoc(doc(db, 'leads', 'lead-seller-a'), lead('lead-seller-a', 'tenant-a', 'seller-a-uid'));
    await setDoc(doc(db, 'leads', 'lead-seller-b'), lead('lead-seller-b', 'tenant-a', 'someone-else'));
    await setDoc(doc(db, 'leads', 'lead-tenant-b'), lead('lead-tenant-b', 'tenant-b', 'other-uid'));
  });
});

after(async () => {
  await environment.cleanup();
});

test('denies anonymous reads and writes', async () => {
  const db = environment.unauthenticatedContext().firestore();
  await assertFails(getDocs(collection(db, 'clientes')));
  await assertFails(setDoc(doc(db, 'clientes', 'anon-client'), client('anon-client', 'tenant-a')));
});

test('tenant module configuration is readable by the tenant, not listable or writable by tenant users', async () => {
  const tenantDb = environment.authenticatedContext('module-reader-uid', {
    email: 'module-reader@example.com', email_verified: true,
  }).firestore();
  const otherTenantDb = environment.authenticatedContext('admin-b', {
    email: 'admin-b@example.com', email_verified: true,
  }).firestore();

  await assertSucceeds(getDoc(doc(tenantDb, 'tenantModuleConfig', 'tenant-a')));
  await assertFails(getDoc(doc(otherTenantDb, 'tenantModuleConfig', 'tenant-a')));
  await assertFails(getDocs(collection(tenantDb, 'tenantModuleConfig')));
  await assertFails(setDoc(doc(tenantDb, 'tenantModuleConfig', 'tenant-a'), {
    ...currentTenantModuleConfig('tenant-a'), updatedBy: 'module-reader-uid',
  }));
});

test('system administrator can atomically update a strict module config and append an audit event', async () => {
  const systemDb = environment.authenticatedContext('system-admin-uid', {
    email: 'rockstaraki2@gmail.com', email_verified: true,
  }).firestore();
  const config = currentTenantModuleConfig('tenant-a', { features: { priceLists: true } });
  const audit = {
    tenantId: 'tenant-a', actorUid: 'system-admin-uid', occurredAt: serverTimestamp(),
    enabledModules: config.enabledModules, enabledFeatures: config.enabledFeatures, configEventId: 'event-1',
  };
  const batch = writeBatch(systemDb);
  batch.set(doc(systemDb, 'tenantModuleConfig', 'tenant-a'), config);
  batch.set(doc(systemDb, 'tenantModuleConfigAudit', 'tenant-a', 'events', 'event-1'), audit);
  await assertSucceeds(batch.commit());

  const readDb = environment.authenticatedContext('module-reader-uid', {
    email: 'module-reader@example.com', email_verified: true,
  }).firestore();
  assert.equal((await assertSucceeds(getDoc(doc(readDb, 'tenantModuleConfig', 'tenant-a')))).data().enabledFeatures.priceLists, true);
  await assertFails(updateDoc(doc(systemDb, 'tenantModuleConfig', 'tenant-a'), { 'enabledModules.crm': true }));
  const unauditedBatch = writeBatch(systemDb);
  unauditedBatch.set(doc(systemDb, 'tenantModuleConfig', 'tenant-a'), {
    ...config, enabledModules: { ...config.enabledModules, crm: true }, updatedAt: serverTimestamp(), lastAuditEventId: 'missing-event',
  });
  await assertFails(unauditedBatch.commit());
  const orphanAudit = writeBatch(systemDb);
  orphanAudit.set(doc(systemDb, 'tenantModuleConfigAudit', 'tenant-a', 'events', 'orphan-event'), {
    ...audit, configEventId: 'orphan-event', occurredAt: serverTimestamp(),
  });
  await assertFails(orphanAudit.commit());
  await assertFails(updateDoc(doc(systemDb, 'tenantModuleConfig', 'tenant-a'), { tenantId: 'tenant-b' }));
  await assertFails(updateDoc(doc(systemDb, 'tenantModuleConfigAudit', 'tenant-a', 'events', 'event-1'), { actorUid: 'tampered' }));
  await assertFails(deleteDoc(doc(systemDb, 'tenantModuleConfigAudit', 'tenant-a', 'events', 'event-1')));
});

test('Firestore module access requires both an enabled tenant flag and a user permission', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    const allDisabled = currentTenantModuleConfig('tenant-a', { modules: { cadastro: false } });
    await setDoc(doc(db, 'tenantModuleConfig', 'tenant-a'), allDisabled);
    await setDoc(doc(db, 'priceLists', 'price-list-a'), { id: 'price-list-a', empresaRepresentacaoId: 'tenant-a' });
    await setDoc(doc(db, 'tenantModuleConfig', 'tenant-b'), {
      ...allDisabled, tenantId: 'tenant-b', enabledModules: { ...allDisabled.enabledModules, cadastro: true },
      enabledFeatures: { ...allDisabled.enabledFeatures, priceLists: true },
    });
  });

  const readerDb = environment.authenticatedContext('module-reader-uid', {
    email: 'module-reader@example.com', email_verified: true,
  }).firestore();
  const noPermissionDb = environment.authenticatedContext('module-no-permission-uid', {
    email: 'module-no-permission@example.com', email_verified: true,
  }).firestore();
  const crossTenantDb = environment.authenticatedContext('admin-b', {
    email: 'admin-b@example.com', email_verified: true,
  }).firestore();

  await assertFails(getDoc(doc(readerDb, 'priceLists', 'price-list-a')));
  await assertFails(getDoc(doc(noPermissionDb, 'priceLists', 'price-list-a')));
  await assertFails(getDoc(doc(crossTenantDb, 'priceLists', 'price-list-a')));

  await environment.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'tenantModuleConfig', 'tenant-a'), {
      'enabledModules.cadastro': true, 'enabledFeatures.priceLists': true,
    });
  });
  await assertSucceeds(getDoc(doc(readerDb, 'priceLists', 'price-list-a')));
  await assertFails(getDoc(doc(noPermissionDb, 'priceLists', 'price-list-a')));
  const ownPriceLists = query(collection(readerDb, 'priceLists'), where('empresaRepresentacaoId', '==', 'tenant-a'));
  await assertSucceeds(getDocs(ownPriceLists));
  await assertFails(getDocs(collection(readerDb, 'priceLists')));
  await assertFails(getDocs(query(collection(readerDb, 'priceLists'), where('empresaRepresentacaoId', '==', 'tenant-b'))));
  await assertFails(setDoc(doc(readerDb, 'priceLists', 'client-write'), { id: 'client-write', empresaRepresentacaoId: 'tenant-a' }));
});

test('disabled core modules block tenant reads and writes at the Firestore boundary', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'tenantModuleConfig', 'tenant-a'), currentTenantModuleConfig('tenant-a', {
      modules: { cadastro: false, pedidos: false, financeiro: false, relatorios: false, crm: false },
    }));
    await setDoc(doc(db, 'codigoComercialCounters', 'tenant-a', 'tipos', 'clientes'), {
      empresaRepresentacaoId: 'tenant-a', tipoCadastro: 'clientes', ultimoNumero: 1,
      codigoComercial: '000001', registroId: 'deleted-client',
    });
    await setDoc(doc(db, 'codigoComercialClaims', 'tenant-a', 'tipos', 'clientes', 'codigos', '000001'), {
      empresaRepresentacaoId: 'tenant-a', tipoCadastro: 'clientes', codigoComercial: '000001', registroId: 'deleted-client',
    });
    await setDoc(doc(db, 'codigoComercialRequests', 'tenant-a', 'tipos', 'clientes', 'requests', 'deleted-client'), {
      empresaRepresentacaoId: 'tenant-a', tipoCadastro: 'clientes', codigoComercial: '000001',
      registroId: 'deleted-client', payloadFingerprint: 'a'.repeat(64),
    });
  });
  const db = environment.authenticatedContext('admin-a', {
    email: 'admin-a@example.com', email_verified: true,
  }).firestore();
  await assertFails(getDoc(doc(db, 'clientes', 'client-a')));
  await assertFails(setDoc(doc(db, 'clientes', 'new-client-disabled'), client('new-client-disabled', 'tenant-a')));
  await assertFails(setDoc(doc(db, 'clientes', 'deleted-client'), {
    ...client('deleted-client', 'tenant-a'), codigoComercial: '000001',
  }));
  await assertFails(getDoc(doc(db, 'codigoComercialCounters', 'tenant-a', 'tipos', 'clientes')));
  await assertFails(getDoc(doc(db, 'codigoComercialClaims', 'tenant-a', 'tipos', 'clientes', 'codigos', '000001')));
  await assertFails(getDoc(doc(db, 'pedidos', 'order-seller-a')));
  await assertFails(updateDoc(doc(db, 'pedidos', 'order-seller-a'), { status: 'Pendente' }));
});

test('legacy schema v1 remains readable during safe migration with prior feature flags preserved', async () => {
  const db = environment.authenticatedContext('legacy-module-reader-uid', {
    email: 'legacy-module-reader@example.com', email_verified: true,
  }).firestore();
  await assertSucceeds(getDoc(doc(db, 'clientes', 'client-a')));
  await assertSucceeds(getDoc(doc(db, 'priceLists', 'legacy-price-list')));
});

test('malformed legacy module config fails closed for tenant reads', async () => {
  const db = environment.authenticatedContext('admin-a', {
    email: 'admin-a@example.com', email_verified: true,
  }).firestore();
  const validLegacy = legacyTenantModuleConfig('tenant-a');
  const malformedConfigs = [
    { ...validLegacy, tenantId: 'tenant-b' },
    { ...validLegacy, enabledModules: 'not-a-map' },
    { ...validLegacy, enabledModules: { priceLists: true } },
    { ...validLegacy, enabledModules: { ...validLegacy.enabledModules, bulkOrders: 'true' } },
    { ...validLegacy, enabledModules: { ...validLegacy.enabledModules, unknownFeature: true } },
  ];

  for (const [index, malformed] of malformedConfigs.entries()) {
    await environment.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'tenantModuleConfig', 'tenant-a'), malformed);
    });
    await assertFails(getDoc(doc(db, 'clientes', 'client-a')), `malformed legacy config ${index} must fail closed`);
  }
});

test('module configuration rejects malformed keys, types, tenant mismatch, and missing audit pair', async () => {
  const systemDb = environment.authenticatedContext('system-admin-uid', {
    email: 'rockstaraki2@gmail.com', email_verified: true,
  }).firestore();
  const base = currentTenantModuleConfig('tenant-a');
  const invalidConfigs = [
    { ...base, enabledModules: { ...base.enabledModules, surprise: true } },
    { ...base, enabledFeatures: { ...base.enabledFeatures, bulkOrders: 'true' } },
    { ...base, tenantId: 'tenant-b' },
    { ...base, enabledModules: { ...base.enabledModules, pedidos: true, cadastro: false } },
    { ...base, enabledFeatures: { ...base.enabledFeatures, bulkOrders: true } },
  ];
  for (const [index, invalid] of invalidConfigs.entries()) {
    await assertFails(setDoc(doc(systemDb, 'tenantModuleConfig', `invalid-${index}`), invalid));
  }
});

test('new module permissions accept booleans and reject unknown or malformed permission fields', async () => {
  const systemDb = environment.authenticatedContext('system-admin-uid', {
    email: 'rockstaraki2@gmail.com', email_verified: true,
  }).firestore();
  const base = {
    id: 'module-permission-user', nome: 'Pessoa de Teste', email: 'module-permission@example.test',
    role: 'Vendedor', ativo: true, empresaRepresentacaoId: 'tenant-a',
  };
  await assertSucceeds(setDoc(doc(systemDb, 'usuarios', base.id), {
    ...base, permissoes: { verTabelaPrecos: true, verBloqueioVenda: false },
  }));
  await assertFails(setDoc(doc(systemDb, 'usuarios', 'bad-module-permission'), {
    ...base, id: 'bad-module-permission', email: 'bad-module-permission@example.test',
    permissoes: { verTabelaPrecos: 'true' },
  }));
  await assertFails(setDoc(doc(systemDb, 'usuarios', 'unknown-module-permission'), {
    ...base, id: 'unknown-module-permission', email: 'unknown-module-permission@example.test',
    permissoes: { tablePrices: true },
  }));
});

test('requires a tenant filter and prevents cross-tenant reads', async () => {
  const db = environment.authenticatedContext('admin-a', {
    email: 'admin-a@example.com',
    email_verified: true,
  }).firestore();

  const ownQuery = query(collection(db, 'clientes'), where('empresaRepresentacaoId', '==', 'tenant-a'));
  const ownResults = await assertSucceeds(getDocs(ownQuery));
  assert.equal(ownResults.size, 1);
  await assertFails(getDocs(collection(db, 'clientes')));
  await assertFails(getDoc(doc(db, 'clientes', 'client-b')));
});

test('lets representatives create represented companies only in their tenant', async () => {
  const representativeDb = environment.authenticatedContext('rep-a-uid', {
    email: 'rep-a@example.com',
    email_verified: true,
  }).firestore();
  const created = representedCompany('rep-created-a', 'tenant-a');

  await assertSucceeds(createCommercialRecord(representativeDb, 'representadas', created));
  const createdSnapshot = await assertSucceeds(getDoc(doc(representativeDb, 'representadas', created.id)));
  assert.equal(createdSnapshot.data().codigoComercial, '000001');
  await assertFails(setDoc(
    doc(representativeDb, 'representadas', 'rep-created-b'),
    representedCompany('rep-created-b', 'tenant-b'),
  ));

  const existing = representedCompany('rep-existing-a', 'tenant-a');
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'representadas', existing.id), existing);
  });
  await assertFails(updateDoc(doc(representativeDb, 'representadas', existing.id), {
    nomeFantasia: 'Alteração não autorizada',
  }));
  await assertFails(deleteDoc(doc(representativeDb, 'representadas', existing.id)));

  const adminDb = environment.authenticatedContext('admin-a', {
    email: 'admin-a@example.com',
    email_verified: true,
  }).firestore();
  await assertSucceeds(updateDoc(doc(adminDb, 'representadas', existing.id), {
    nomeFantasia: 'Alteração pelo administrador',
  }));
  await assertSucceeds(deleteDoc(doc(adminDb, 'representadas', existing.id)));
});

test('enforces tenant scope and edit permissions for writes', async () => {
  const db = environment.authenticatedContext('admin-a', {
    email: 'admin-a@example.com',
    email_verified: true,
  }).firestore();

  const newClient = await assertSucceeds(createCommercialRecord(db, 'clientes', client('new-client-a', 'tenant-a')));
  assert.equal(newClient.codigoComercial, '000001');
  await assertFails(setDoc(doc(db, 'clientes', 'new-client-b'), client('new-client-b', 'tenant-b')));
  await assertFails(updateDoc(doc(db, 'clientes', 'client-a'), { empresaRepresentacaoId: 'tenant-b' }));
});

test('allocates independent sequential commercial codes and binds each allocation to one tenant record', async () => {
  const adminA = environment.authenticatedContext('admin-a', {
    email: 'admin-a@example.com', email_verified: true,
  }).firestore();
  const adminB = environment.authenticatedContext('admin-b', {
    email: 'admin-b@example.com', email_verified: true,
  }).firestore();

  const clientOne = await assertSucceeds(createCommercialRecord(adminA, 'clientes', client('sequence-client-1', 'tenant-a')));
  const clientTwo = await assertSucceeds(createCommercialRecord(adminA, 'clientes', client('sequence-client-2', 'tenant-a')));
  const representedOne = await assertSucceeds(createCommercialRecord(adminA, 'representadas', representedCompany('sequence-rep-1', 'tenant-a')));
  const otherTenantClient = await assertSucceeds(createCommercialRecord(adminB, 'clientes', client('sequence-client-b', 'tenant-b')));
  assert.equal(clientOne.codigoComercial, '000001');
  assert.equal(clientTwo.codigoComercial, '000002');
  assert.equal(representedOne.codigoComercial, '000001');
  assert.equal(otherTenantClient.codigoComercial, '000001');
  const retriedClient = await assertSucceeds(createCommercialRecord(adminA, 'clientes', client('sequence-client-1', 'tenant-a')));
  assert.equal(retriedClient.codigoComercial, clientOne.codigoComercial);
  assert.equal(retriedClient.id, clientOne.id);
  const retrySnapshot = await assertSucceeds(getDoc(doc(adminA, 'clientes', 'sequence-client-1')));
  assert.equal(retrySnapshot.data().codigoComercial, clientOne.codigoComercial);
  const concurrentClients = await Promise.all(Array.from({ length: 4 }, (_, index) =>
    assertSucceeds(createCommercialRecord(adminA, 'clientes', client(`parallel-client-${index}`, 'tenant-a')))));
  assert.equal(new Set(concurrentClients.map((record) => record.codigoComercial)).size, 4);
  assert.deepEqual(concurrentClients.map((record) => record.codigoComercial).sort(), [
    '000003', '000004', '000005', '000006',
  ]);

  await assertFails(attemptCommercialAllocation(
    adminA,
    'clientes',
    client('sequence-code-mismatch', 'tenant-a'),
    7,
    '000008',
  ));
  await assertFails(attemptCommercialAllocation(
    adminA,
    'clientes',
    client('sequence-skip', 'tenant-a'),
    8,
    '000008',
  ));

  const systemAdminDb = environment.authenticatedContext('system-admin-uid', {
    email: 'rockstaraki2@gmail.com', email_verified: true,
  }).firestore();
  await assertFails(attemptCommercialAllocation(
    systemAdminDb,
    'clientes',
    client('initial-sequence-code-mismatch', 'tenant-new'),
    1,
    '000002',
  ));
  await assertFails(attemptCommercialAllocation(
    systemAdminDb,
    'clientes',
    client('initial-sequence-arbitrary-seed', 'tenant-new'),
    7,
    '000007',
  ));

  await assertFails(setDoc(doc(adminA, 'clientes', 'duplicate-commercial-code'), {
    ...client('duplicate-commercial-code', 'tenant-a'),
    codigoComercial: '000001',
  }));
  await assertFails(setDoc(doc(adminA, 'codigoComercialClaims', 'tenant-a', 'tipos', 'clientes', 'codigos', '000001'), {
    empresaRepresentacaoId: 'tenant-a',
    tipoCadastro: 'clientes',
    codigoComercial: '000001',
    registroId: 'another-record',
  }));
  await assertFails(updateDoc(doc(adminA, 'clientes', 'sequence-client-1'), {
    codigoComercial: '000099',
  }));
  await assertFails(setDoc(doc(adminA, 'codigoComercialRequests', 'tenant-a', 'tipos', 'clientes', 'requests', 'sequence-client-1'), {
    empresaRepresentacaoId: 'tenant-a',
    tipoCadastro: 'clientes',
    codigoComercial: '000001',
    registroId: 'sequence-client-1',
    payloadFingerprint: 'b'.repeat(64),
  }));
  await assertFails(getDoc(doc(adminB, 'codigoComercialCounters', 'tenant-a', 'tipos', 'clientes')));
  await assertFails(getDoc(doc(adminB, 'codigoComercialRequests', 'tenant-a', 'tipos', 'clientes', 'requests', 'sequence-client-1')));
  await assertFails(getDoc(doc(adminB, 'clientes', 'missing-tenant-a-client')));
});

test('scopes commission rules to finance users and restricts rule writes to tenant administrators', async () => {
  const managerDb = environment.authenticatedContext('admin-a', {
    email: 'admin-a@example.com', email_verified: true,
  }).firestore();
  const financeDb = environment.authenticatedContext('finance-a-uid', {
    email: 'finance-a@example.com', email_verified: true,
  }).firestore();
  const rule = commissionRule('commission-a', 'tenant-a', 'admin-a', { clienteId: 'client-a', produtoId: 'product-a', condicaoPagamento: '30/60' });

  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'regras_comissao', 'commission-b'), commissionRule('commission-b', 'tenant-b', 'admin-b', { representadaId: 'rep-b' }));
  });

  await assertSucceeds(setDoc(doc(managerDb, 'regras_comissao', rule.id), rule));
  const tenantRules = await assertSucceeds(getDocs(query(
    collection(financeDb, 'regras_comissao'), where('empresaRepresentacaoId', '==', 'tenant-a'),
  )));
  assert.equal(tenantRules.size, 1);
  await assertFails(getDocs(collection(financeDb, 'regras_comissao')));
  await assertSucceeds(getDoc(doc(financeDb, 'regras_comissao', rule.id)));
  await assertFails(getDoc(doc(financeDb, 'regras_comissao', 'commission-b')));
  await assertFails(setDoc(doc(financeDb, 'regras_comissao', 'seller-rule'), commissionRule('seller-rule', 'tenant-a', 'finance-a-uid')));

  await assertFails(setDoc(doc(managerDb, 'regras_comissao', 'cross-tenant'), commissionRule('cross-tenant', 'tenant-b', 'admin-a', { representadaId: 'rep-b' })));
  await assertFails(setDoc(doc(managerDb, 'regras_comissao', 'foreign-client'), commissionRule('foreign-client', 'tenant-a', 'admin-a', { clienteId: 'client-b' })));
  await assertFails(setDoc(doc(managerDb, 'regras_comissao', 'foreign-product'), commissionRule('foreign-product', 'tenant-a', 'admin-a', { produtoId: 'product-b' })));
  await assertFails(setDoc(doc(managerDb, 'regras_comissao', 'wrong-representada-product'), commissionRule('wrong-representada-product', 'tenant-a', 'admin-a', { produtoId: 'product-a2' })));
  await assertFails(setDoc(doc(managerDb, 'regras_comissao', 'extra-field'), { ...rule, secret: 'unexpected' }));
  await assertFails(updateDoc(doc(managerDb, 'regras_comissao', rule.id), { criadoEm: '2099-01-01T00:00:00.000Z' }));
  await assertSucceeds(updateDoc(doc(managerDb, 'regras_comissao', rule.id), { percentual: 9, atualizadoEm: '2026-10-28T11:00:00.000Z' }));
  await assertFails(deleteDoc(doc(financeDb, 'regras_comissao', rule.id)));
  await assertSucceeds(deleteDoc(doc(managerDb, 'regras_comissao', rule.id)));
});

test('lets a finance-enabled user create and edit only their own monthly goal in their tenant', async () => {
  const ownerDb = environment.authenticatedContext('finance-a-uid', {
    email: 'finance-a@example.com', email_verified: true,
  }).firestore();
  const otherUserDb = environment.authenticatedContext('finance-b-uid', {
    email: 'finance-b@example.com', email_verified: true,
  }).firestore();
  const otherTenantDb = environment.authenticatedContext('finance-tenant-b-uid', {
    email: 'finance-tenant-b@example.com', email_verified: true,
  }).firestore();
  const representativeDb = environment.authenticatedContext('rep-finance-uid', {
    email: 'rep-finance@example.com', email_verified: true,
  }).firestore();
  const unprivilegedDb = environment.authenticatedContext('seller-a-uid', {
    email: 'seller-a@example.com', email_verified: true,
  }).firestore();
  const activeMonth = currentYearMonth();
  const goal = monthlyGoal('finance-a-uid', 'tenant-a', activeMonth, 25000);

  await assertSucceeds(setDoc(doc(ownerDb, 'meta', goal.id), goal));
  await assertSucceeds(updateDoc(doc(ownerDb, 'meta', goal.id), { metaMensal: 32000 }));
  const afterReload = await assertSucceeds(getDoc(doc(ownerDb, 'meta', goal.id)));
  assert.equal(afterReload.data().metaMensal, 32000);

  await assertFails(updateDoc(doc(otherUserDb, 'meta', goal.id), { metaMensal: 99000 }));
  await assertFails(setDoc(doc(otherUserDb, 'meta', 'meta-tenant-a-finance-a-uid-2026-12'), goal));

  const crossTenantGoal = monthlyGoal('finance-a-uid', 'tenant-b', activeMonth, 40000);
  await assertFails(setDoc(doc(ownerDb, 'meta', crossTenantGoal.id), crossTenantGoal));
  await assertFails(setDoc(doc(otherTenantDb, 'meta', goal.id), goal));
  const representativeGoal = monthlyGoal('rep-finance-uid', 'tenant-a', activeMonth, 18000);
  await assertSucceeds(setDoc(doc(representativeDb, 'meta', representativeGoal.id), representativeGoal));
  const unprivilegedGoal = monthlyGoal('seller-a-uid', 'tenant-a', activeMonth, 18000);
  await assertFails(setDoc(doc(unprivilegedDb, 'meta', unprivilegedGoal.id), unprivilegedGoal));

  await assertFails(setDoc(doc(ownerDb, 'meta', `meta-tenant-a-finance-a-uid-${activeMonth}`), monthlyGoal('finance-a-uid', 'tenant-a', activeMonth, 0)));
  await assertFails(updateDoc(doc(ownerDb, 'meta', goal.id), { metaMensal: -1 }));
  await assertFails(updateDoc(doc(ownerDb, 'meta', goal.id), { metaMensal: '32000' }));
  await assertFails(updateDoc(doc(ownerDb, 'meta', goal.id), { metaMensal: Infinity }));
  await assertFails(updateDoc(doc(ownerDb, 'meta', goal.id), { anoMes: '2026-13' }));
  await assertFails(updateDoc(doc(ownerDb, 'meta', goal.id), { empresaRepresentacaoId: 'tenant-b' }));
  await assertFails(updateDoc(doc(ownerDb, 'meta', goal.id), { ownerUserId: 'finance-b-uid' }));

  const infiniteGoal = monthlyGoal('finance-a-uid', 'tenant-a', activeMonth, Infinity);
  await assertFails(setDoc(doc(ownerDb, 'meta', infiniteGoal.id), infiniteGoal));
  const maximumGoal = monthlyGoal('finance-a-uid', 'tenant-a', activeMonth, MAX_MONTHLY_GOAL_AMOUNT);
  await assertSucceeds(setDoc(doc(ownerDb, 'meta', maximumGoal.id), maximumGoal));

  for (const outsideMonth of [shiftYearMonth(activeMonth, -1), shiftYearMonth(activeMonth, 1)]) {
    const outsideGoal = monthlyGoal('finance-a-uid', 'tenant-a', outsideMonth, 25000);
    await assertFails(setDoc(doc(ownerDb, 'meta', outsideGoal.id), outsideGoal));
  }
});

test('keeps legacy company goals readable but read-only', async () => {
  const financeDb = environment.authenticatedContext('finance-a-uid', {
    email: 'finance-a@example.com', email_verified: true,
  }).firestore();
  const legacy = { id: 'meta-tenant-a', empresaRepresentacaoId: 'tenant-a', anoMes: '2026-09', metaMensal: 180000 };

  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'meta', legacy.id), legacy);
  });

  const existing = await assertSucceeds(getDoc(doc(financeDb, 'meta', legacy.id)));
  assert.equal(existing.data().metaMensal, 180000);
  await assertFails(updateDoc(doc(financeDb, 'meta', legacy.id), { metaMensal: 200000 }));
});

test('lets a tenant administrator manage only profiles in the same tenant', async () => {
  const db = environment.authenticatedContext('admin-a', {
    email: 'admin-a@example.com',
    email_verified: true,
  }).firestore();

  await assertSucceeds(updateDoc(doc(db, 'usuarios', 'seller-a-uid'), { nome: 'Vendedor Atualizado' }));
  await assertFails(updateDoc(doc(db, 'usuarios', 'admin-b'), { nome: 'Alteração cruzada' }));
});

test('does not let a delegated user manager grant themselves more access', async () => {
  const db = environment.authenticatedContext('manager-a-uid', {
    email: 'manager-a@example.com',
    email_verified: true,
  }).firestore();

  await assertSucceeds(updateDoc(doc(db, 'usuarios', 'seller-a-uid'), { nome: 'Outro Vendedor' }));
  await assertFails(updateDoc(doc(db, 'usuarios', 'manager-a-uid'), {
    permissoes: { gerenciarUsuarios: true, verTodasVendas: true },
  }));
});

test('scopes email send limits by user and tenant after a user transfer', async () => {
  const uid = 'seller-a-uid';
  const db = environment.authenticatedContext(uid, {
    email: 'seller-a@example.com', email_verified: true,
  }).firestore();
  const tenantAId = `user-${uid}__tenant-tenant-a`;
  const tenantBId = `user-${uid}__tenant-tenant-b`;
  const control = (tenantId, hash) => ({
    userId: uid,
    empresaRepresentacaoId: tenantId,
    rateWindowStartedAt: serverTimestamp(),
    rateCount: 1,
    idempotencyWindowStartedAt: serverTimestamp(),
    requestKeys: { [hash]: true },
  });

  await assertSucceeds(setDoc(doc(db, 'emailSendLimits', tenantAId), control('tenant-a', 'a'.repeat(64))));
  await assertSucceeds(getDoc(doc(db, 'emailSendLimits', tenantAId)));
  await assertFails(setDoc(doc(db, 'emailSendLimits', tenantBId), control('tenant-a', 'b'.repeat(64))));

  await environment.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'usuarios', uid), { empresaRepresentacaoId: 'tenant-b' });
  });
  const transferredDb = environment.authenticatedContext(uid, {
    email: 'seller-a@example.com', email_verified: true,
  }).firestore();
  await assertFails(getDoc(doc(transferredDb, 'emailSendLimits', tenantAId)));
  await assertSucceeds(setDoc(doc(transferredDb, 'emailSendLimits', tenantBId), control('tenant-b', 'c'.repeat(64))));
});

test('limits a seller to orders they created', async () => {
  const db = environment.authenticatedContext('seller-a-uid', {
    email: 'seller-a@example.com',
    email_verified: true,
  }).firestore();

  const ownOrders = query(
    collection(db, 'pedidos'),
    where('empresaRepresentacaoId', '==', 'tenant-a'),
    where('createdByUserId', 'in', ['seller-a-uid']),
  );
  const results = await assertSucceeds(getDocs(ownOrders));
  assert.deepEqual(results.docs.map((item) => item.id), ['order-seller-a']);
  await assertFails(getDocs(query(collection(db, 'pedidos'), where('empresaRepresentacaoId', '==', 'tenant-a'))));
  await assertFails(getDoc(doc(db, 'pedidos', 'order-seller-b')));
});

test('validates cubage mode and volume consistently at the Firestore boundary', async () => {
  const db = environment.authenticatedContext('admin-a', {
    email: 'admin-a@example.com', email_verified: true,
  }).firestore();
  const createOrder = (id, cubage = {}) => setDoc(
    doc(db, 'pedidos', id),
    { ...order(id, 'tenant-a', 'admin-a'), ...cubage },
  );

  await assertSucceeds(createOrder('order-no-cubage'));
  await assertSucceeds(createOrder('order-manual-cubage', { cubagemModo: 'manual', volumeTotalM3: 2.5 }));
  await assertSucceeds(createOrder('order-calculated-cubage', { cubagemModo: 'calculado', volumeTotalM3: 3.6 }));

  await assertFails(createOrder('order-negative-cubage', { cubagemModo: 'manual', volumeTotalM3: -0.1 }));
  await assertFails(createOrder('order-zero-cubage', { cubagemModo: 'manual', volumeTotalM3: 0 }));
  await assertFails(createOrder('order-text-cubage', { cubagemModo: 'manual', volumeTotalM3: '2.5' }));
  await assertFails(createOrder('order-invalid-cubage-mode', { cubagemModo: 'automatico', volumeTotalM3: 2.5 }));
  await assertFails(createOrder('order-empty-cubage-mode', { cubagemModo: '', volumeTotalM3: 2.5 }));
  await assertFails(createOrder('order-mode-without-volume', { cubagemModo: 'manual' }));
  await assertFails(createOrder('order-volume-without-mode', { volumeTotalM3: 2.5 }));

  const updateRef = doc(db, 'pedidos', 'order-cubage-update');
  await assertSucceeds(createOrder('order-cubage-update', { cubagemModo: 'manual', volumeTotalM3: 1.25 }));
  await assertFails(updateDoc(updateRef, { volumeTotalM3: -1 }));
  await assertFails(updateDoc(updateRef, { cubagemModo: 'invalido' }));
  await assertSucceeds(updateDoc(updateRef, { cubagemModo: 'calculado', volumeTotalM3: 4.2 }));
  const saved = await assertSucceeds(getDoc(updateRef));
  assert.equal(saved.data().cubagemModo, 'calculado');
  assert.equal(saved.data().volumeTotalM3, 4.2);
});

test('lets a representative save an item edit to their own order without changing commission controls', async () => {
  const db = environment.authenticatedContext('rep-a-uid', {
    email: 'rep-a@example.com',
    email_verified: true,
  }).firestore();
  const orderRef = doc(db, 'pedidos', 'order-representative-a');
  const existing = (await getDoc(orderRef)).data();
  const updatedItem = { ...existing.itens[0], quantidade: 2, totalItem: 40 };
  const item = {
    id: 'item-new',
    descricao: 'Produto fictício',
    quantidade: 10,
    precoUnitario: 14,
    totalItem: 140,
  };

  // The app saves the complete edited order through setDoc, so this mirrors that write path.
  await assertSucceeds(setDoc(orderRef, {
    ...existing,
    itens: [updatedItem, item],
    valorSubtotal: 180,
    valorTotal: 180,
    valorComissao: 9,
  }));
  const saved = (await getDoc(orderRef)).data();
  assert.equal(saved.itens.length, 2);
  assert.equal(saved.itens[0].quantidade, 2);
  assert.equal(saved.itens[1].quantidade, 10);
  assert.equal(saved.valorTotal, 180);
  assert.equal(saved.valorComissao, 9);

  await assertFails(setDoc(orderRef, { ...saved, valorComissao: 80 }));
  await assertFails(setDoc(orderRef, { ...saved, valorSubtotal: 80 }));
  await assertFails(setDoc(orderRef, { ...saved, comissaoPercentual: 10 }));
  await assertFails(setDoc(orderRef, { ...saved, statusComissao: 'Liberada' }));
});

test('lets a same-tenant seller with editarPedidos update another creator order and protects commission controls', async () => {
  const db = environment.authenticatedContext('seller-order-editor-uid', {
    email: 'seller-order-editor@example.com',
    email_verified: true,
  }).firestore();
  const orderRef = doc(db, 'pedidos', 'order-created-by-another');
  const existing = (await getDoc(orderRef)).data();
  const subtotal = 150;
  const savedOrder = {
    ...existing,
    itens: [
      ...existing.itens,
      { id: 'item-added-by-editor', descricao: 'Produto fictício novo', quantidade: 1, precoUnitario: 50, totalItem: 50 },
    ],
    valorSubtotal: subtotal,
    valorTotal: subtotal,
    valorComissao: subtotal * (existing.comissaoPercentual / 100),
  };

  assert.equal(existing.createdByUserId, 'seller-b-uid');
  await assertSucceeds(setDoc(orderRef, savedOrder));
  const saved = (await getDoc(orderRef)).data();
  assert.equal(saved.itens.length, 2);
  assert.equal(saved.createdByUserId, 'seller-b-uid');
  assert.equal(saved.valorComissao, 7.5);

  await assertFails(setDoc(orderRef, { ...saved, valorComissao: 7.6 }));
  await assertFails(setDoc(orderRef, { ...saved, comissaoPercentual: 10 }));
  await assertFails(setDoc(orderRef, { ...saved, statusComissao: 'Liberada' }));
  await assertFails(setDoc(orderRef, { ...saved, empresaRepresentacaoId: 'tenant-b' }));
  await assertFails(setDoc(orderRef, { ...saved, createdByUserId: 'seller-order-editor-uid' }));
  await assertFails(setDoc(doc(db, 'pedidos', 'order-tenant-b'), {
    ...order('order-tenant-b', 'tenant-b', 'other-uid'),
    itens: [{ id: 'cross-tenant-item', descricao: 'Produto fictício', quantidade: 1, precoUnitario: 50, totalItem: 50 }],
    valorSubtotal: 50,
    valorTotal: 50,
    valorComissao: 2.5,
  }));
});

test('denies a same-tenant seller without editarPedidos from updating another creator order', async () => {
  const db = environment.authenticatedContext('seller-no-order-edit-uid', {
    email: 'seller-no-order-edit@example.com',
    email_verified: true,
  }).firestore();
  const orderRef = doc(db, 'pedidos', 'order-created-by-another');
  const existing = (await getDoc(orderRef)).data();

  await assertFails(setDoc(orderRef, {
    ...existing,
    itens: [...existing.itens, { id: 'unauthorized-item', descricao: 'Produto fictício', quantidade: 1, precoUnitario: 50, totalItem: 50 }],
    valorSubtotal: 150,
    valorTotal: 150,
    valorComissao: 7.5,
  }));
});

test('lets an authenticated user repair only their UID profile id', async () => {
  const uid = 'profile-repair-uid';
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'usuarios', uid), {
      ...profile(uid, 'profile-repair@example.com', 'tenant-a', 'Vendedor', { editarPedidos: true }),
      id: 'profile-repair@example.com',
    });
  });

  const db = environment.authenticatedContext(uid, {
    email: 'profile-repair@example.com',
    email_verified: true,
  }).firestore();
  const profileRef = doc(db, 'usuarios', uid);

  await assertFails(updateDoc(profileRef, { id: uid, role: 'Administrador' }));
  await assertFails(updateDoc(profileRef, { id: uid, empresaRepresentacaoId: 'tenant-b' }));
  await assertSucceeds(updateDoc(profileRef, { id: uid }));
  const repaired = await assertSucceeds(getDoc(profileRef));
  assert.equal(repaired.data().id, uid);
  assert.equal(repaired.data().empresaRepresentacaoId, 'tenant-a');
  assert.equal(repaired.data().role, 'Vendedor');
});

test('accepts fractional commission using the same calculation order as the order form', async () => {
  const db = environment.authenticatedContext('rep-a-uid', {
    email: 'rep-a@example.com',
    email_verified: true,
  }).firestore();
  const orderRef = doc(db, 'pedidos', 'order-representative-fractional');
  const existing = (await getDoc(orderRef)).data();
  const subtotal = 123.45;
  const percentage = 1;
  const commissionUsedByForm = subtotal * (percentage / 100);
  const commissionFromOldRuleGrouping = subtotal * percentage / 100;

  assert.equal(commissionUsedByForm, 1.2345000000000002);
  assert.equal(commissionFromOldRuleGrouping, 1.2345);
  assert.notEqual(commissionUsedByForm, commissionFromOldRuleGrouping);

  await assertSucceeds(setDoc(orderRef, {
    ...existing,
    itens: [{
      id: 'item-fractional-new',
      descricao: 'Produto fictício fracionário',
      quantidade: 1,
      precoUnitario: subtotal,
      totalItem: subtotal,
    }],
    valorSubtotal: subtotal,
    valorTotal: subtotal,
    valorComissao: commissionUsedByForm,
  }));

  const saved = (await getDoc(orderRef)).data();
  assert.equal(saved.valorComissao, commissionUsedByForm);
  assert.equal(saved.itens[0].totalItem, subtotal);

  // Keep exact validation: the result from the old grouping remains invalid.
  await assertFails(setDoc(orderRef, {
    ...saved,
    valorComissao: commissionFromOldRuleGrouping,
  }));
});

test('denies a representative from another tenant editing an order', async () => {
  const db = environment.authenticatedContext('rep-a-uid', {
    email: 'rep-a@example.com',
    email_verified: true,
  }).firestore();
  const orderRef = doc(db, 'pedidos', 'order-tenant-b');

  await assertFails(setDoc(orderRef, {
    ...order('order-tenant-b', 'tenant-b', 'other-uid'),
    itens: [{ id: 'cross-tenant-item', descricao: 'Produto fictício', quantidade: 1, precoUnitario: 50, totalItem: 50 }],
    valorSubtotal: 50,
    valorTotal: 50,
    valorComissao: 2.5,
  }));
});

test('keeps tenant administrator updates allowed for another user order', async () => {
  const db = environment.authenticatedContext('admin-a', {
    email: 'admin-a@example.com',
    email_verified: true,
  }).firestore();
  const orderRef = doc(db, 'pedidos', 'order-representative-a');
  const existing = (await getDoc(orderRef)).data();

  await assertSucceeds(setDoc(orderRef, {
    ...existing,
    itens: [{ id: 'admin-item', descricao: 'Produto fictício', quantidade: 2, precoUnitario: 30, totalItem: 60 }],
    valorSubtotal: 60,
    valorTotal: 60,
    comissaoPercentual: 8,
    valorComissao: 4.8,
    statusComissao: 'Liberada',
  }));
});

test('persists the manually entered por m³ freight fields on an order', async () => {
  const db = environment.authenticatedContext('admin-a', {
    email: 'admin-a@example.com',
    email_verified: true,
  }).firestore();
  const m3Order = {
    ...order('order-freight-m3', 'tenant-a', 'admin-a'),
    opcaoFrete: 'por_m3',
    tipoFrete: 'CIF',
    valorFrete: 64.25,
    valorFreteManual: 64.25,
    freteSomarNoTotal: true,
  };

  await assertSucceeds(setDoc(doc(db, 'pedidos', m3Order.id), m3Order));
  const reopened = await assertSucceeds(getDoc(doc(db, 'pedidos', m3Order.id)));
  assert.equal(reopened.data().opcaoFrete, 'por_m3');
  assert.equal(reopened.data().valorFrete, 64.25);
  assert.equal(reopened.data().valorFreteManual, 64.25);
  assert.equal(reopened.data().freteTarifaPorM3, undefined);
  assert.equal(reopened.data().freteVolumeM3, undefined);
});

test('permits the verified system administrator to inspect all tenants', async () => {
  const db = environment.authenticatedContext('system-admin-uid', {
    email: 'rockstaraki2@gmail.com',
    email_verified: true,
  }).firestore();

  const results = await assertSucceeds(getDocs(collection(db, 'clientes')));
  assert.equal(results.size, 2);
  await assertSucceeds(getDoc(doc(db, 'clientes', 'client-b')));
});

test('scopes leads by tenant and responsible seller', async () => {
  const sellerDb = environment.authenticatedContext('seller-a-uid', {
    email: 'seller-a@example.com',
    email_verified: true,
  }).firestore();

  const ownLeads = query(
    collection(sellerDb, 'leads'),
    where('empresaRepresentacaoId', '==', 'tenant-a'),
    where('responsavelUserId', 'in', ['seller-a-uid']),
  );
  const ownResults = await assertSucceeds(getDocs(ownLeads));
  assert.deepEqual(ownResults.docs.map((item) => item.id), ['lead-seller-a']);
  await assertFails(getDocsFromServer(query(collection(sellerDb, 'leads'), where('empresaRepresentacaoId', '==', 'tenant-a'))));
  await assertFails(getDoc(doc(sellerDb, 'leads', 'lead-seller-b')));
  await assertFails(getDoc(doc(sellerDb, 'leads', 'lead-tenant-b')));
  await assertFails(updateDoc(doc(sellerDb, 'leads', 'lead-tenant-b'), { observacoes: 'tentativa de alteração entre empresas' }));

  const representativeDb = environment.authenticatedContext('rep-a-uid', {
    email: 'rep-a@example.com',
    email_verified: true,
  }).firestore();
  const tenantLeads = await assertSucceeds(getDocs(query(
    collection(representativeDb, 'leads'),
    where('empresaRepresentacaoId', '==', 'tenant-a'),
  )));
  assert.equal(tenantLeads.size, 2);
});

test('validates lead permissions, fields, tenant, owner, and immutable identity', async () => {
  const sellerDb = environment.authenticatedContext('seller-a-uid', {
    email: 'seller-a@example.com',
    email_verified: true,
  }).firestore();

  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'representadas', 'rep-a'), { id: 'rep-a', empresaRepresentacaoId: 'tenant-a' });
    await setDoc(doc(db, 'representadas', 'rep-b'), { id: 'rep-b', empresaRepresentacaoId: 'tenant-b' });
  });

  const newLead = lead('new-lead-a', 'tenant-a', 'seller-a-uid');
  await assertSucceeds(setDoc(doc(sellerDb, 'leads', newLead.id), newLead));
  const formLead = {
    ...lead('form-lead-a', 'tenant-a', 'seller-a-uid'),
    razaoSocial: '',
    cnpj: '',
    endereco: '',
    cidade: '',
    uf: '',
    telefone: '',
    email: '',
    contato: '',
    origem: '',
    representadaId: 'rep-a',
    proximaAcao: '',
    observacoes: '',
    motivoPerda: '',
  };
  const optionalTextFields = [
    'razaoSocial', 'cnpj', 'endereco', 'cidade', 'uf', 'telefone', 'email',
    'contato', 'origem', 'representadaId', 'proximaAcao', 'dataProximaAcao', 'observacoes', 'motivoPerda',
  ];
  const firestoreFormLead = { ...formLead };
  for (const field of optionalTextFields) {
    if (firestoreFormLead[field] === '') delete firestoreFormLead[field];
  }
  await assertSucceeds(setDoc(doc(sellerDb, 'leads', formLead.id), firestoreFormLead));
  const completeFormLead = {
    ...formLead,
    id: 'complete-form-lead-a',
    razaoSocial: 'Empresa Prospecto',
    cnpj: '12345678000199',
    endereco: 'Rua Exemplo, 123',
    cidade: 'São Paulo',
    uf: 'SP',
    telefone: '+55 11 99999-0000',
    email: 'contato@example.com',
    contato: 'Pessoa de contato',
    origem: 'Indicação',
    representadaId: 'rep-a',
    proximaAcao: 'Ligar na próxima semana',
    dataProximaAcao: '2026-11-03',
    observacoes: 'x'.repeat(1500),
  };
  await assertSucceeds(setDoc(doc(sellerDb, 'leads', completeFormLead.id), completeFormLead));
  await assertFails(setDoc(doc(sellerDb, 'leads', 'cross-tenant-representada'), {
    ...firestoreFormLead,
    id: 'cross-tenant-representada',
    representadaId: 'rep-b',
  }));
  await assertFails(setDoc(doc(sellerDb, 'leads', 'new-lead-b'), lead('new-lead-b', 'tenant-b', 'seller-a-uid')));
  await assertFails(setDoc(doc(sellerDb, 'leads', 'wrong-owner'), lead('wrong-owner', 'tenant-a', 'someone-else')));
  await assertFails(setDoc(doc(sellerDb, 'leads', 'missing-name'), { ...lead('missing-name', 'tenant-a', 'seller-a-uid'), nomeFantasia: '' }));
  await assertFails(setDoc(doc(sellerDb, 'leads', 'invalid-stage'), { ...lead('invalid-stage', 'tenant-a', 'seller-a-uid'), etapa: 'Concluído' }));
  await assertFails(setDoc(doc(sellerDb, 'leads', 'extra-field'), { ...lead('extra-field', 'tenant-a', 'seller-a-uid'), extraData: 'unexpected' }));
  await assertFails(setDoc(doc(sellerDb, 'leads', 'wrong-type'), { ...lead('wrong-type', 'tenant-a', 'seller-a-uid'), origem: 42 }));
  await assertFails(setDoc(doc(sellerDb, 'leads', 'bad-date'), { ...lead('bad-date', 'tenant-a', 'seller-a-uid'), dataProximaAcao: '26/10/2026' }));
  await assertFails(setDoc(doc(sellerDb, 'leads', 'missing-representada'), {
    ...lead('missing-representada', 'tenant-a', 'seller-a-uid'),
    representadaId: 'not-found',
  }));

  await assertFails(updateDoc(doc(sellerDb, 'leads', 'lead-seller-a'), { empresaRepresentacaoId: 'tenant-b' }));
  await assertFails(updateDoc(doc(sellerDb, 'leads', 'lead-seller-a'), { responsavelUserId: 'someone-else' }));
  await assertFails(updateDoc(doc(sellerDb, 'leads', 'lead-seller-a'), { criadoEm: '2099-01-01T00:00:00.000Z' }));
  await assertSucceeds(updateDoc(doc(sellerDb, 'leads', 'lead-seller-a'), { observacoes: 'x'.repeat(1500) }));
  await assertFails(updateDoc(doc(sellerDb, 'leads', 'lead-seller-a'), { observacoes: 'x'.repeat(1501) }));
  await assertFails(updateDoc(doc(sellerDb, 'leads', 'lead-seller-a'), { dataProximaAcao: '26/10/2026' }));
  await assertFails(updateDoc(doc(sellerDb, 'leads', 'lead-seller-a'), { extraData: 'unexpected' }));
  await assertFails(updateDoc(doc(sellerDb, 'leads', 'lead-seller-a'), { origem: 42 }));
  await assertFails(deleteDoc(doc(sellerDb, 'leads', 'lead-seller-a')));

  const noLeadsDb = environment.authenticatedContext('no-leads-uid', {
    email: 'no-leads@example.com',
    email_verified: true,
  }).firestore();
  await assertFails(getDoc(doc(noLeadsDb, 'leads', 'lead-seller-a')));
  await assertFails(setDoc(doc(noLeadsDb, 'leads', 'blocked-lead'), lead('blocked-lead', 'tenant-a', 'no-leads-uid')));
});

test('converts a lead through one linked client and rejects cross-tenant links', async () => {
  const sellerDb = environment.authenticatedContext('seller-a-uid', {
    email: 'seller-a@example.com',
    email_verified: true,
  }).firestore();
  const leadRef = doc(sellerDb, 'leads', 'lead-seller-a');
  const conversion = {
    etapa: 'Convertido',
    clienteConvertidoId: 'lead-seller-a',
    convertidoEm: '2026-10-26T11:00:00.000Z',
    atualizadoEm: '2026-10-26T11:00:00.000Z',
  };

  await assertFails(updateDoc(leadRef, conversion));

  const crossTenantLeadId = 'cross-tenant-conversion';
  await environment.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await setDoc(doc(adminDb, 'leads', crossTenantLeadId), lead(crossTenantLeadId, 'tenant-a', 'seller-a-uid'));
    await setDoc(doc(adminDb, 'clientes', crossTenantLeadId), {
      ...client(crossTenantLeadId, 'tenant-b'),
      nomeFantasia: `Lead ${crossTenantLeadId}`,
      leadOrigemId: crossTenantLeadId,
    });
  });
  await assertFails(updateDoc(doc(sellerDb, 'leads', crossTenantLeadId), {
    etapa: 'Convertido',
    clienteConvertidoId: crossTenantLeadId,
    convertidoEm: '2026-10-26T11:00:00.000Z',
    atualizadoEm: '2026-10-26T11:00:00.000Z',
  }));

  await assertFails(setDoc(doc(sellerDb, 'clientes', 'not-the-lead-id'), {
    ...client('not-the-lead-id', 'tenant-a'),
    nomeFantasia: 'Lead lead-seller-a',
    leadOrigemId: 'lead-seller-a',
  }));
  await assertFails(setDoc(doc(sellerDb, 'clientes', 'lead-seller-a'), {
    ...client('lead-seller-a', 'tenant-a'),
    nomeFantasia: 'Nome diferente',
    leadOrigemId: 'lead-seller-a',
  }));
  await assertFails(setDoc(doc(sellerDb, 'clientes', 'lead-seller-b'), {
    ...client('lead-seller-b', 'tenant-a'),
    nomeFantasia: 'Lead lead-seller-b',
    leadOrigemId: 'lead-seller-b',
  }));

  const linkedClientRef = doc(sellerDb, 'clientes', 'lead-seller-a');
  await assertSucceeds(createCommercialRecord(sellerDb, 'clientes', {
    ...client('lead-seller-a', 'tenant-a'),
    nomeFantasia: 'Lead lead-seller-a',
    leadOrigemId: 'lead-seller-a',
  }));
  await assertFails(deleteDoc(linkedClientRef));
  await assertFails(updateDoc(linkedClientRef, { cnpj: '11111111111111' }));
  await assertFails(updateDoc(leadRef, { nomeFantasia: 'Nome incompatível' }));
  await assertSucceeds(updateDoc(leadRef, conversion));
  await assertFails(updateDoc(linkedClientRef, { leadOrigemId: 'lead-seller-b' }));
  await assertFails(updateDoc(linkedClientRef, { nomeFantasia: 'Nome incompatível' }));
  await assertFails(updateDoc(leadRef, { nomeFantasia: 'Alteração após converter' }));

  const legacyLeadId = 'lead-legacy-retry';
  const legacyClient = {
    ...client(legacyLeadId, 'tenant-a'),
    nomeFantasia: `Lead ${legacyLeadId}`,
    leadOrigemId: legacyLeadId,
  };
  await environment.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await setDoc(doc(adminDb, 'leads', legacyLeadId), lead(legacyLeadId, 'tenant-a', 'seller-a-uid'));
    await setDoc(doc(adminDb, 'clientes', legacyLeadId), legacyClient);
  });
  await assertSucceeds(updateDoc(doc(sellerDb, 'leads', legacyLeadId), {
    etapa: 'Convertido',
    clienteConvertidoId: legacyLeadId,
    convertidoEm: '2026-10-26T11:05:00.000Z',
    atualizadoEm: '2026-10-26T11:05:00.000Z',
  }));
  const unchangedLegacyClient = await assertSucceeds(getDoc(doc(sellerDb, 'clientes', legacyLeadId)));
  assert.deepEqual(unchangedLegacyClient.data(), legacyClient);
  assert.equal('codigoComercial' in unchangedLegacyClient.data(), false);

  const adminDb = environment.authenticatedContext('system-admin-uid', {
    email: 'rockstaraki2@gmail.com',
    email_verified: true,
  }).firestore();
  await assertFails(setDoc(doc(adminDb, 'clientes', 'lead-seller-b'), {
    ...client('lead-seller-b', 'tenant-b'),
    nomeFantasia: 'Lead lead-seller-b',
    leadOrigemId: 'lead-seller-b',
  }));
  await assertFails(updateDoc(doc(adminDb, 'leads', 'lead-seller-b'), {
    etapa: 'Convertido',
    clienteConvertidoId: 'lead-seller-b',
    convertidoEm: '2026-10-26T11:10:00.000Z',
    atualizadoEm: '2026-10-26T11:10:00.000Z',
  }));
});

test('integrates convertLeadToCliente with Firestore for new and legacy linked clients', async () => {
  const sellerDb = environment.authenticatedContext('seller-a-uid', {
    email: 'seller-a@example.com',
    email_verified: true,
  }).firestore();
  const newLead = lead('lead-integrated-new', 'tenant-a', 'seller-a-uid');
  const retryLead = lead('lead-integrated-legacy', 'tenant-a', 'seller-a-uid');
  const legacyClient = {
    ...client(retryLead.id, retryLead.empresaRepresentacaoId),
    nomeFantasia: retryLead.nomeFantasia,
    cnpj: retryLead.cnpj,
    leadOrigemId: retryLead.id,
  };

  await environment.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await setDoc(doc(adminDb, 'leads', newLead.id), newLead);
    await setDoc(doc(adminDb, 'leads', retryLead.id), retryLead);
    await setDoc(doc(adminDb, 'clientes', retryLead.id), legacyClient);
  });

  let createCount = 0;
  const persistence = {
    readLinkedClient: async (id) => {
      const snapshot = await getDocFromServer(doc(sellerDb, 'clientes', id));
      return snapshot.exists() ? { ...snapshot.data(), id: snapshot.id } : null;
    },
    createClient: async (record) => {
      createCount += 1;
      return createCommercialRecord(sellerDb, 'clientes', record);
    },
    finalizeLead: async (record) => {
      await updateDoc(doc(sellerDb, 'leads', record.id), record);
    },
  };
  const conversionPayload = (record, timestamp) => ({
    ...record,
    etapa: 'Convertido',
    clienteConvertidoId: record.id,
    convertidoEm: timestamp,
    atualizadoEm: timestamp,
  });
  const candidateFor = (record) => ({
    id: `draft-${record.id}`,
    nomeFantasia: record.nomeFantasia,
    cnpj: record.cnpj,
    empresaRepresentacaoId: record.empresaRepresentacaoId,
    leadOrigemId: record.id,
  });

  const created = await convertLeadToCliente(
    conversionPayload(newLead, '2026-12-11T12:00:00.000Z'),
    candidateFor(newLead),
    persistence,
  );
  assert.equal(created.id, newLead.id);
  assert.equal(created.codigoComercial, '000001');
  assert.equal(createCount, 1);
  const createdAfterReload = await assertSucceeds(getDoc(doc(sellerDb, 'clientes', newLead.id)));
  assert.equal(createdAfterReload.data().leadOrigemId, newLead.id);
  const convertedAfterReload = await assertSucceeds(getDoc(doc(sellerDb, 'leads', newLead.id)));
  assert.equal(convertedAfterReload.data().etapa, 'Convertido');

  const reused = await convertLeadToCliente(
    conversionPayload(retryLead, '2026-12-11T12:05:00.000Z'),
    candidateFor(retryLead),
    persistence,
  );
  assert.deepEqual(reused, legacyClient);
  assert.equal(createCount, 1, 'a retry must not call the client creation flow');
  const legacyAfterRetry = await assertSucceeds(getDoc(doc(sellerDb, 'clientes', retryLead.id)));
  assert.deepEqual(legacyAfterRetry.data(), legacyClient);
  assert.equal('codigoComercial' in legacyAfterRetry.data(), false);
  const retryLeadAfterReload = await assertSucceeds(getDoc(doc(sellerDb, 'leads', retryLead.id)));
  assert.equal(retryLeadAfterReload.data().etapa, 'Convertido');

  await assertFails(getDocFromServer(doc(sellerDb, 'clientes', 'lead-tenant-b')));
});

test('allows a verified invitee to create only the profile copied from their invitation', async () => {
  const invite = {
    id: 'invite-123',
    nome: 'Nova Pessoa',
    email: 'new-user@example.com',
    role: 'Vendedor',
    ativo: true,
    empresaRepresentacaoId: 'tenant-a',
    permissoes: { verTodasVendas: false },
  };
  const legacyInvite = { ...invite, senha: 'legacy-secret', gmailUser: 'legacy-mail', gmailAppPass: 'legacy-app-password' };
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'usuarios', invite.id), legacyInvite);
  });

  const db = environment.authenticatedContext('new-user-uid', {
    email: invite.email,
    email_verified: true,
  }).firestore();
  const inviteQuery = query(
    collection(db, 'usuarios'),
    where('email', '==', invite.email),
    where('ativo', '==', true),
  );
  await assertSucceeds(getDocs(inviteQuery));

  const copiedProfile = { ...invite, id: 'new-user-uid', legacyId: invite.id };
  await assertFails(setDoc(doc(db, 'usuarios', 'another-uid'), copiedProfile));
  const elevatedProfile = { ...copiedProfile, role: 'Administrador' };
  await assertFails(setDoc(doc(db, 'usuarios', 'new-user-uid'), elevatedProfile));
  await assertSucceeds(setDoc(doc(db, 'usuarios', 'new-user-uid'), copiedProfile));
  await assertSucceeds(updateDoc(doc(db, 'usuarios', invite.id), {
    senha: deleteField(),
    gmailUser: deleteField(),
    gmailAppPass: deleteField(),
  }));
  await assertFails(deleteDoc(doc(db, 'usuarios', invite.id)));
});

test('creates product and code reservation atomically within tenant permissions', async () => {
  const editorDb = environment.authenticatedContext('product-creator-uid', {
    email: 'product-creator@example.com', email_verified: true,
  }).firestore();
  const productId = `prod-${'a'.repeat(64)}`;
  const claimId = `code-${'b'.repeat(64)}`;
  const product = {
    id: productId,
    codigo: 'NOVO-001',
    nome: 'Mesa Aurora',
    precoVenda: 149.9,
    unidade: 'Un',
    ativo: true,
    representadaId: 'rep-a',
    empresaRepresentacaoId: 'tenant-a',
  };
  const claim = {
    id: claimId,
    empresaRepresentacaoId: 'tenant-a',
    representadaId: 'rep-a',
    productId,
    codigo: 'NOVO-001',
  };

  await assertSucceeds(runTransaction(editorDb, async (transaction) => {
    await transaction.get(doc(editorDb, 'produtos', productId));
    await transaction.get(doc(editorDb, 'productCodeClaims', claimId));
    transaction.set(doc(editorDb, 'produtos', productId), product);
    transaction.set(doc(editorDb, 'productCodeClaims', claimId), claim);
  }));
  await assertSucceeds(getDoc(doc(editorDb, 'productCodeClaims', claimId)));

  const otherTenantDb = environment.authenticatedContext('admin-b', {
    email: 'admin-b@example.com', email_verified: true,
  }).firestore();
  await assertFails(getDoc(doc(otherTenantDb, 'productCodeClaims', claimId)));

  const noEditDb = environment.authenticatedContext('seller-a-uid', {
    email: 'seller-a@example.com', email_verified: true,
  }).firestore();
  const deniedId = `prod-${'c'.repeat(64)}`;
  const deniedClaimId = `code-${'d'.repeat(64)}`;
  await assertFails(runTransaction(noEditDb, async (transaction) => {
    transaction.set(doc(noEditDb, 'produtos', deniedId), { ...product, id: deniedId, codigo: 'NOVO-002' });
    transaction.set(doc(noEditDb, 'productCodeClaims', deniedClaimId), {
      ...claim, id: deniedClaimId, productId: deniedId, codigo: 'NOVO-002',
    });
  }));

  const wrongRepresentationId = `prod-${'e'.repeat(64)}`;
  const wrongClaimId = `code-${'f'.repeat(64)}`;
  await assertFails(runTransaction(editorDb, async (transaction) => {
    transaction.set(doc(editorDb, 'produtos', wrongRepresentationId), {
      ...product, id: wrongRepresentationId, codigo: 'NOVO-003', representadaId: 'rep-b',
    });
    transaction.set(doc(editorDb, 'productCodeClaims', wrongClaimId), {
      ...claim, id: wrongClaimId, productId: wrongRepresentationId, codigo: 'NOVO-003', representadaId: 'rep-b',
    });
  }));
});

test('supports an unassigned catalog product with an atomic code reservation', async () => {
  const editorDb = environment.authenticatedContext('product-creator-uid', {
    email: 'product-creator@example.com', email_verified: true,
  }).firestore();
  const productId = `prod-${'f'.repeat(64)}`;
  const claimId = `code-${'a'.repeat(64)}`;
  const product = {
    id: productId,
    codigo: 'GEN-001',
    nome: 'Produto genérico de teste',
    precoVenda: 10,
    unidade: 'Un',
    ativo: true,
    empresaRepresentacaoId: 'tenant-a',
  };

  await assertSucceeds(runTransaction(editorDb, async (transaction) => {
    await transaction.get(doc(editorDb, 'produtos', productId));
    await transaction.get(doc(editorDb, 'productCodeClaims', claimId));
    transaction.set(doc(editorDb, 'produtos', productId), product);
    transaction.set(doc(editorDb, 'productCodeClaims', claimId), {
      id: claimId,
      empresaRepresentacaoId: 'tenant-a',
      representadaId: '',
      productId,
      codigo: product.codigo,
    });
  }));
});

test('reserves edited product identifiers and rejects identifiers already owned in the catalog', async () => {
  const editorDb = environment.authenticatedContext('product-creator-uid', {
    email: 'product-creator@example.com', email_verified: true,
  }).firestore();
  const existing = {
    id: 'legacy-product-a',
    codigo: 'OLD-001',
    nome: 'Mesa Aurora',
    precoVenda: 100,
    unidade: 'Un',
    ativo: true,
    representadaId: 'rep-a',
    empresaRepresentacaoId: 'tenant-a',
  };
  const other = { ...existing, id: 'legacy-product-b', codigo: 'TAKEN-001', nome: 'Cadeira' };
  const conflictClaimId = `code-${'d'.repeat(64)}`;
  const claim = {
    id: conflictClaimId,
    empresaRepresentacaoId: 'tenant-a',
    representadaId: 'rep-a',
    productId: other.id,
    codigo: other.codigo,
  };
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'produtos', existing.id), existing);
    await setDoc(doc(db, 'produtos', other.id), other);
    await setDoc(doc(db, 'productCodeClaims', conflictClaimId), claim);
  });

  const newClaimId = `code-${'e'.repeat(64)}`;
  await assertSucceeds(runTransaction(editorDb, async (transaction) => {
    await transaction.get(doc(editorDb, 'produtos', existing.id));
    await transaction.get(doc(editorDb, 'productCodeClaims', newClaimId));
    transaction.set(doc(editorDb, 'produtos', existing.id), { ...existing, codigo: 'NEW-001' });
    transaction.set(doc(editorDb, 'productCodeClaims', newClaimId), {
      ...claim,
      id: newClaimId,
      productId: existing.id,
      codigo: 'NEW-001',
    });
  }));

  await assertFails(runTransaction(editorDb, async (transaction) => {
    await transaction.get(doc(editorDb, 'produtos', existing.id));
    await transaction.get(doc(editorDb, 'productCodeClaims', conflictClaimId));
    transaction.set(doc(editorDb, 'produtos', existing.id), { ...existing, codigo: other.codigo });
    transaction.set(doc(editorDb, 'productCodeClaims', conflictClaimId), {
      ...claim,
      productId: existing.id,
    });
  }));
});

test('product editing and creation require both view and edit permissions', async () => {
  const db = environment.authenticatedContext('no-product-view-uid', {
    email: 'no-product-view@example.com', email_verified: true,
  }).firestore();

  await assertFails(getDoc(doc(db, 'produtos', 'product-a')));
  await assertFails(getDoc(doc(db, 'produtos', 'missing-product')));
  await assertFails(getDoc(doc(db, 'productCodeClaims', `code-${'a'.repeat(64)}`)));

  const product = {
    id: 'product-no-view',
    codigo: 'NO-VIEW-001',
    nome: 'Produto sem visualização',
    precoVenda: 10,
    unidade: 'Un',
    ativo: true,
    empresaRepresentacaoId: 'tenant-a',
  };
  await assertFails(setDoc(doc(db, 'produtos', product.id), product));
  await assertFails(setDoc(doc(db, 'produtos', 'product-a'), {
    ...product,
    id: 'product-a',
  }));
  await assertFails(deleteDoc(doc(db, 'produtos', 'product-a')));

  const productId = `prod-${'b'.repeat(64)}`;
  const claimId = `code-${'c'.repeat(64)}`;
  await assertFails(runTransaction(db, async (transaction) => {
    await transaction.get(doc(db, 'produtos', productId));
    await transaction.get(doc(db, 'productCodeClaims', claimId));
    transaction.set(doc(db, 'produtos', productId), {
      ...product,
      id: productId,
      codigo: 'NO-VIEW-002',
      nome: 'Outro produto',
    });
    transaction.set(doc(db, 'productCodeClaims', claimId), {
      id: claimId,
      empresaRepresentacaoId: 'tenant-a',
      representadaId: '',
      productId,
      codigo: 'NO-VIEW-002',
    });
  }));
});

test('email send quota is owner-only and cannot be reset or exceeded inside its fixed window', async () => {
  const controlId = 'user-seller-a-uid__tenant-tenant-a';
  const db = environment.authenticatedContext('seller-a-uid', {
    email: 'seller-a@example.com', email_verified: true,
  }).firestore();
  const controlRef = doc(db, 'emailSendLimits', controlId);
  const keys = {};
  for (let index = 0; index < 5; index += 1) keys[String(index).padStart(64, 'a')] = true;

  await assertSucceeds(setDoc(controlRef, {
    userId: 'seller-a-uid',
    empresaRepresentacaoId: 'tenant-a',
    rateWindowStartedAt: serverTimestamp(),
    rateCount: 1,
    idempotencyWindowStartedAt: serverTimestamp(),
    requestKeys: { [Object.keys(keys)[0]]: true },
  }));

  for (let count = 2; count <= 5; count += 1) {
    const snapshot = await getDoc(controlRef);
    const currentKeys = snapshot.data().requestKeys;
    currentKeys[Object.keys(keys)[count - 1]] = true;
    await assertSucceeds(updateDoc(controlRef, {
      rateCount: count,
      requestKeys: currentKeys,
      rateWindowStartedAt: snapshot.data().rateWindowStartedAt,
      idempotencyWindowStartedAt: serverTimestamp(),
    }));
  }

  const capped = await getDoc(controlRef);
  const sixthKeySet = { ...capped.data().requestKeys, ['f'.repeat(64)]: true };
  await assertFails(updateDoc(controlRef, {
    rateCount: 6,
    requestKeys: sixthKeySet,
    rateWindowStartedAt: capped.data().rateWindowStartedAt,
    idempotencyWindowStartedAt: capped.data().idempotencyWindowStartedAt,
  }));

  await assertFails(updateDoc(controlRef, {
    rateCount: 1,
    requestKeys: { ['f'.repeat(64)]: true },
    rateWindowStartedAt: serverTimestamp(),
    idempotencyWindowStartedAt: capped.data().idempotencyWindowStartedAt,
  }));

  const otherUserDb = environment.authenticatedContext('admin-a', {
    email: 'admin-a@example.com', email_verified: true,
  }).firestore();
  await assertFails(getDoc(doc(otherUserDb, 'emailSendLimits', controlId)));
  await assertFails(deleteDoc(controlRef));
});

test('email send quota cannot be created for another tenant', async () => {
  const controlId = 'user-seller-a-uid__tenant-tenant-a';
  const db = environment.authenticatedContext('seller-a-uid', {
    email: 'seller-a@example.com', email_verified: true,
  }).firestore();
  await assertFails(setDoc(doc(db, 'emailSendLimits', controlId), {
    userId: 'seller-a-uid',
    empresaRepresentacaoId: 'tenant-b',
    rateWindowStartedAt: serverTimestamp(),
    rateCount: 1,
    idempotencyWindowStartedAt: serverTimestamp(),
    requestKeys: { ['a'.repeat(64)]: true },
  }));
});
