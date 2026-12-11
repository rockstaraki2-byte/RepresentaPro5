import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';
import express from 'express';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import fiscalRouter from '../src/server/fiscal/api';
import { AUTH_EMULATOR_HOST, FIRESTORE_EMULATOR_HOST, FISCAL_DEMO_PROJECT, RESALE } from '../src/fiscalSimulation';

test('simulador fiscal isolado cobre autorização, tenant, idempotência e conciliação (14 cenários)', async (t) => {
  if (process.env.FIRESTORE_EMULATOR_HOST !== FIRESTORE_EMULATOR_HOST
      || process.env.FIREBASE_AUTH_EMULATOR_HOST !== AUTH_EMULATOR_HOST
      || process.env.GCLOUD_PROJECT !== FISCAL_DEMO_PROJECT) {
    throw new Error('Execute somente com Auth/Firestore Emulators em 127.0.0.1 e projeto demo-millenium-fiscal.');
  }
  const appName = `fiscal-integration-${randomUUID()}`;
  const adminApp = initializeApp({ projectId: FISCAL_DEMO_PROJECT }, appName);
  const db = getFirestore(adminApp);
  const auth = getAuth(adminApp);
  const key = randomUUID().replace(/-/g, '').slice(0, 10);
  const password = 'demo-password-123';
  const httpApp = express();
  httpApp.use('/api/fiscal-demo', fiscalRouter);
  const server = createServer(httpApp);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Não foi possível abrir o servidor de teste local.');
  const baseUrl = `http://127.0.0.1:${address.port}/api/fiscal-demo`;

  const createAccount = async (name: string, tenantId = 'tenant-a', grantTenantId?: string) => {
    const email = `${name}-${key}@example.test`;
    const signup = await fetch(`http://${AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    });
    assert.equal(signup.status, 200, await signup.clone().text());
    const created = await signup.json() as { localId: string };
    await auth.updateUser(created.localId, { emailVerified: true });
    await db.doc(`usuarios/${created.localId}`).set({
      id: created.localId,
      nome: name,
      email,
      role: 'Administrador',
      ativo: true,
      empresaRepresentacaoId: tenantId,
      permissoes: { criarPedidos: true, editarPedidos: true },
    });
    if (grantTenantId !== undefined) {
      await db.doc(`fiscal_demo_operators/${created.localId}`).set({ enabled: true, empresaRepresentacaoId: grantTenantId });
    }
    const login = await fetch(`http://${AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    });
    assert.equal(login.status, 200, await login.clone().text());
    return { uid: created.localId, email, token: (await login.json() as { idToken: string }).idToken };
  };

  const operator = await createAccount('operador', 'tenant-a', 'tenant-a');
  const unauthorized = await createAccount('sem-acesso');
  const wrongTenantGrant = await createAccount('tenant-divergente', 'tenant-a', 'tenant-b');

  const request = (path: string, token?: string, method = 'GET') => fetch(`${baseUrl}${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const createOrder = async (name: string, patch: Record<string, unknown> = {}) => {
    const id = `${name}-${key}`;
    await db.doc(`pedidos/${id}`).set({
      id,
      operationType: RESALE,
      version: 1,
      numeroPedido: `TESTE-${name}-${key}`,
      clienteId: `cliente-${key}`,
      representadaId: `representada-${key}`,
      dataPedido: '2026-12-11',
      itens: [{ id: 'item-a', descricao: 'Item fictício', quantidade: 1, precoUnitario: 10, totalItem: 10 }],
      valorSubtotal: 10,
      valorTotal: 10,
      comissaoPercentual: 0,
      valorComissao: 0,
      status: 'Aprovado',
      empresaRepresentacaoId: 'tenant-a',
      createdByUserId: operator.uid,
      ...patch,
    });
    return id;
  };
  const approved = await createOrder('aprovado');
  const send = (id: string, action = 'simulate', token = operator.token) => request(`/pedidos/${id}/${action}`, token, 'POST');

  try {
    await t.test('1. exige token', async () => {
      assert.equal((await request('/access')).status, 401);
    });
    await t.test('2. rejeita token inválido', async () => {
      assert.equal((await request('/access', 'token-invalido')).status, 401);
    });
    await t.test('3. conta sem concessão não recebe acesso fiscal', async () => {
      assert.deepEqual(await (await request('/access', unauthorized.token)).json(), { allowed: false });
    });
    await t.test('4. concessão de outro tenant não autoriza o perfil atual', async () => {
      assert.deepEqual(await (await request('/access', wrongTenantGrant.token)).json(), { allowed: false });
    });
    await t.test('5. usuário sem concessão não inicia simulação', async () => {
      assert.equal((await send(approved, 'simulate', unauthorized.token)).status, 403);
    });
    await t.test('6. pedido ausente ou de representação não é aceito', async () => {
      assert.equal((await send(`nao-existe-${key}`)).status, 404);
      const representation = await createOrder('representacao', { operationType: 'representacao' });
      assert.equal((await send(representation)).status, 404);
    });
    await t.test('7. revenda ainda não aprovada não inicia simulação', async () => {
      const pending = await createOrder('pendente', { status: 'Aguardando aprovação' });
      assert.equal((await send(pending)).status, 409);
    });
    await t.test('8. dados comerciais inválidos são rejeitados', async () => {
      const invalid = await createOrder('invalido', { itens: [null] });
      assert.equal((await send(invalid)).status, 422);
    });
    await t.test('9. simulação inédita gera referência fictícia persistida', async () => {
      const response = await send(approved);
      assert.equal(response.status, 200, await response.clone().text());
      const result = await response.json() as { state: string; reference: string; orderVersion: number };
      assert.equal(result.state, 'simulado');
      assert.match(result.reference, /^SIM-/);
      assert.equal(result.orderVersion, 1);
    });
    await t.test('10. chamadas concorrentes repetidas permanecem idempotentes', async () => {
      const responses = await Promise.all(Array.from({ length: 4 }, () => send(approved)));
      assert.ok(responses.every((response) => response.status === 200));
      const results = await Promise.all(responses.map((response) => response.json()));
      assert.ok(results.every((result) => result.reference === results[0].reference));
    });
    await t.test('11. consulta devolve o resultado salvo', async () => {
      const response = await request(`/pedidos/${approved}`, operator.token);
      assert.equal(response.status, 200);
      assert.equal((await response.json() as { state: string }).state, 'simulado');
    });

    const unknown = await createOrder('resultado-incerto');
    await t.test('12. resultado incerto fica registrado sem liberar repetição', async () => {
      const response = await send(unknown, 'simulate-unknown');
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { state: 'resultado_desconhecido', reference: null, orderVersion: 1 });
      assert.equal((await send(unknown)).status, 409);
    });
    await t.test('13. conciliação sem registro do adaptador continua bloqueada', async () => {
      await db.doc(`fiscal_demo_bling_orders/${unknown}`).delete();
      assert.equal((await send(unknown, 'reconcile')).status, 409);
      assert.equal((await send(unknown)).status, 409);
    });
    await t.test('14. conciliação com referência fictícia restaura estado simulado', async () => {
      await db.doc(`fiscal_demo_bling_orders/${unknown}`).set({
        reference: `SIM-RECONCILIADO-${key}`,
        orderVersion: 1,
        empresaRepresentacaoId: 'tenant-a',
      });
      const response = await send(unknown, 'reconcile');
      assert.equal(response.status, 200);
      assert.equal((await response.json() as { state: string }).state, 'simulado');
    });
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await deleteApp(adminApp);
  }
});
