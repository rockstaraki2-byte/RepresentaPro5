import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  calculateMonthlyGoalProgress,
  createMonthlyGoalEditorState,
  demoMonthlyGoalStorageKey,
  monthlyGoalEditorReducer,
  parseMonthlyGoalAmount,
  readDemoMonthlyGoal,
  saveMonthlyGoalDraft,
  selectMonthlyGoal,
  writeDemoMonthlyGoal,
} from '../src/monthlyGoal.mjs';

test('parses Brazilian monetary values and rejects invalid or non-positive amounts', () => {
  assert.equal(parseMonthlyGoalAmount('R$ 1.234,56'), 1234.56);
  assert.equal(parseMonthlyGoalAmount('1234.56'), 1234.56);
  assert.equal(parseMonthlyGoalAmount('1.234'), 1234);
  assert.equal(parseMonthlyGoalAmount('0'), null);
  assert.equal(parseMonthlyGoalAmount('-10,00'), null);
  assert.equal(parseMonthlyGoalAmount('12,3,4'), null);
  assert.equal(parseMonthlyGoalAmount(''), null);
});

test('tracks goal progress against revenue for the active month', () => {
  assert.deepEqual(calculateMonthlyGoalProgress(7500, 10000), {
    percentage: 75, cappedPercentage: 75, remaining: 2500, reached: false,
  });
  assert.deepEqual(calculateMonthlyGoalProgress(12000, 10000), {
    percentage: 120, cappedPercentage: 100, remaining: 0, reached: true,
  });
  assert.deepEqual(calculateMonthlyGoalProgress(12000, 0), {
    percentage: 0, cappedPercentage: 0, remaining: 0, reached: false,
  });
});

test('defines and edits a user, tenant and month goal, then reads the persisted value again', async () => {
  const repository = new Map();
  const save = async (goal) => repository.set(goal.id, structuredClone(goal));
  const context = { tenantId: 'tenant-a', ownerUserId: 'user-a', yearMonth: '2026-12' };

  const created = await saveMonthlyGoalDraft({ ...context, draftValue: '25.000,00' }, save);
  assert.equal(created.metaMensal, 25000);
  assert.equal(repository.size, 1);

  const edited = await saveMonthlyGoalDraft({ ...context, draftValue: '32.500,50' }, save);
  assert.equal(edited.id, created.id);
  assert.equal(repository.size, 1);

  const reloaded = selectMonthlyGoal([...repository.values()], {
    tenantId: 'tenant-a', ownerUserId: 'user-a', defaultYearMonth: '2026-12',
  });
  assert.equal(reloaded.metaMensal, 32500.5);
});

test('cancel closes the editor without changing the saved goal or calling persistence', () => {
  const saved = { id: 'meta-tenant-a-user-a-2026-12', metaMensal: 20000, anoMes: '2026-12', empresaRepresentacaoId: 'tenant-a', ownerUserId: 'user-a' };
  let writes = 0;
  let state = createMonthlyGoalEditorState(saved);
  state = monthlyGoalEditorReducer(state, { type: 'open', meta: saved });
  state = monthlyGoalEditorReducer(state, { type: 'change', value: '99999,00' });
  state = monthlyGoalEditorReducer(state, { type: 'cancel', meta: saved });

  assert.equal(state.editing, false);
  assert.equal(state.draftValue, '20.000');
  assert.equal(state.saving, false);
  assert.equal(writes, 0);
  assert.equal(saved.metaMensal, 20000);
});

test('invalid values fail before persistence and the editor can show a clear error', async () => {
  let writes = 0;
  await assert.rejects(saveMonthlyGoalDraft({
    draftValue: '0,00', yearMonth: '2026-12', tenantId: 'tenant-a', ownerUserId: 'user-a',
  }, async () => { writes += 1; }), /positiva/);
  assert.equal(writes, 0);

  let state = createMonthlyGoalEditorState({ metaMensal: 100, anoMes: '2026-12' });
  state = monthlyGoalEditorReducer(state, { type: 'open', meta: { metaMensal: 100 } });
  state = monthlyGoalEditorReducer(state, { type: 'failed', message: 'Não foi possível salvar a meta.' });
  assert.equal(state.editing, true);
  assert.equal(state.saving, false);
  assert.equal(state.error, 'Não foi possível salvar a meta.');
});

test('demo goals persist locally and remain isolated by tenant, user and month', () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const goal = {
    id: 'meta-tenant-a-user-a-2026-12',
    metaMensal: 15000,
    anoMes: '2026-12',
    empresaRepresentacaoId: 'tenant-a',
    ownerUserId: 'user-a',
  };

  writeDemoMonthlyGoal(storage, goal);
  assert.deepEqual(readDemoMonthlyGoal(storage, 'tenant-a', 'user-a', '2026-12'), goal);
  assert.equal(readDemoMonthlyGoal(storage, 'tenant-b', 'user-a', '2026-12'), null);
  assert.equal(readDemoMonthlyGoal(storage, 'tenant-a', 'user-a', '2027-01'), null);
  assert.equal(values.has(demoMonthlyGoalStorageKey('tenant-a', 'user-a', '2026-12')), true);
});
