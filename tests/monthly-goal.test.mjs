import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  calculateMonthlyGoalProgress,
  createMonthlyGoalEditorState,
  currentYearMonth,
  demoMonthlyGoalStorageKey,
  MAX_MONTHLY_GOAL_AMOUNT,
  monthlyGoalEditorReducer,
  parseMonthlyGoalAmount,
  readDemoMonthlyGoal,
  saveMonthlyGoalDraft,
  selectMonthlyGoal,
  writeDemoMonthlyGoal,
} from '../src/monthlyGoal.mjs';

const shiftMonth = (yearMonth, offset) => {
  const [year, month] = yearMonth.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + offset, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
};

test('parses Brazilian monetary values and rejects invalid or non-positive amounts', () => {
  assert.equal(parseMonthlyGoalAmount('R$ 1.234,56'), 1234.56);
  assert.equal(parseMonthlyGoalAmount('1234.56'), 1234.56);
  assert.equal(parseMonthlyGoalAmount('1.234'), 1234);
  assert.equal(parseMonthlyGoalAmount('0'), null);
  assert.equal(parseMonthlyGoalAmount('-10,00'), null);
  assert.equal(parseMonthlyGoalAmount('12,3,4'), null);
  assert.equal(parseMonthlyGoalAmount(''), null);
  assert.equal(parseMonthlyGoalAmount(Infinity), null);
  assert.equal(parseMonthlyGoalAmount(-Infinity), null);
  assert.equal(parseMonthlyGoalAmount(NaN), null);
  assert.equal(parseMonthlyGoalAmount(MAX_MONTHLY_GOAL_AMOUNT), MAX_MONTHLY_GOAL_AMOUNT);
  assert.equal(parseMonthlyGoalAmount(MAX_MONTHLY_GOAL_AMOUNT + 0.01), null);
});

test('uses the São Paulo calendar month for the active period', () => {
  assert.equal(currentYearMonth(new Date('2026-12-01T02:59:59.999Z')), '2026-11');
  assert.equal(currentYearMonth(new Date('2026-12-01T03:00:00.000Z')), '2026-12');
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
  const context = { tenantId: 'tenant-a', ownerUserId: 'user-a', yearMonth: currentYearMonth() };

  const created = await saveMonthlyGoalDraft({ ...context, draftValue: '25.000,00' }, save);
  assert.equal(created.metaMensal, 25000);
  assert.equal(repository.size, 1);

  const edited = await saveMonthlyGoalDraft({ ...context, draftValue: '32.500,50' }, save);
  assert.equal(edited.id, created.id);
  assert.equal(repository.size, 1);

  const reloaded = selectMonthlyGoal([...repository.values()], {
    tenantId: 'tenant-a', ownerUserId: 'user-a', defaultYearMonth: currentYearMonth(),
  });
  assert.equal(reloaded.metaMensal, 32500.5);
});

test('legacy goal remains a fallback read, while editing creates a user goal for the active month', async () => {
  const activeMonth = currentYearMonth();
  const legacyMonth = shiftMonth(activeMonth, -3);
  const legacy = {
    id: 'meta-tenant-a',
    metaMensal: 180000,
    anoMes: legacyMonth,
    empresaRepresentacaoId: 'tenant-a',
  };
  const context = { tenantId: 'tenant-a', ownerUserId: 'user-a', defaultYearMonth: activeMonth };
  const fallback = selectMonthlyGoal([legacy], context);

  assert.equal(fallback.metaMensal, legacy.metaMensal);
  assert.equal(fallback.anoMes, activeMonth);
  assert.equal(fallback.id, undefined);
  assert.equal(legacy.anoMes, legacyMonth);

  const repository = new Map([[legacy.id, structuredClone(legacy)]]);
  const edited = await saveMonthlyGoalDraft({
    draftValue: '200.000,00',
    yearMonth: fallback.anoMes,
    tenantId: context.tenantId,
    ownerUserId: context.ownerUserId,
  }, async (goal) => repository.set(goal.id, structuredClone(goal)));

  assert.equal(edited.anoMes, activeMonth);
  assert.equal(edited.id, `meta-tenant-a-user-a-${activeMonth}`);
  assert.equal(repository.get(legacy.id).anoMes, legacyMonth);
  assert.equal(repository.get(legacy.id).metaMensal, 180000);
  assert.equal(repository.size, 2);
  assert.equal(selectMonthlyGoal([...repository.values()], context).id, edited.id);
});

test('rejects saves outside the active month before persistence', async () => {
  const activeMonth = currentYearMonth();
  const outsideMonth = shiftMonth(activeMonth, 1);
  let writes = 0;
  await assert.rejects(saveMonthlyGoalDraft({
    draftValue: '100,00',
    yearMonth: outsideMonth,
    tenantId: 'tenant-a',
    ownerUserId: 'user-a',
  }, async () => { writes += 1; }), /mês ativo/);
  assert.equal(writes, 0);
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
    draftValue: '0,00', yearMonth: currentYearMonth(), tenantId: 'tenant-a', ownerUserId: 'user-a',
  }, async () => { writes += 1; }), /positiva/);
  assert.equal(writes, 0);

  let state = createMonthlyGoalEditorState({ metaMensal: 100, anoMes: currentYearMonth() });
  state = monthlyGoalEditorReducer(state, { type: 'open', meta: { metaMensal: 100, anoMes: currentYearMonth() } });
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
    id: `meta-tenant-a-user-a-${currentYearMonth()}`,
    metaMensal: 15000,
    anoMes: currentYearMonth(),
    empresaRepresentacaoId: 'tenant-a',
    ownerUserId: 'user-a',
  };

  writeDemoMonthlyGoal(storage, goal);
  assert.deepEqual(readDemoMonthlyGoal(storage, 'tenant-a', 'user-a', currentYearMonth()), goal);
  assert.equal(readDemoMonthlyGoal(storage, 'tenant-b', 'user-a', currentYearMonth()), null);
  assert.equal(readDemoMonthlyGoal(storage, 'tenant-a', 'user-a', shiftMonth(currentYearMonth(), 1)), null);
  assert.equal(values.has(demoMonthlyGoalStorageKey('tenant-a', 'user-a', currentYearMonth())), true);
});
