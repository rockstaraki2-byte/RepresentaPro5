const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
export const MAX_MONTHLY_GOAL_AMOUNT = 1_000_000_000;

export function currentYearMonth(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  return `${year}-${month}`;
}

export function isValidYearMonth(value) {
  return typeof value === 'string' && MONTH_PATTERN.test(value);
}

export function monthlyGoalDocumentId(tenantId, ownerUserId, yearMonth) {
  if (!tenantId || !ownerUserId || !isValidYearMonth(yearMonth)) {
    throw new Error('A meta precisa estar vinculada ao usuário, à empresa e a um mês válido.');
  }
  return `meta-${tenantId}-${ownerUserId}-${yearMonth}`;
}

export function parseMonthlyGoalAmount(input) {
  if (typeof input === 'number') {
    return Number.isFinite(input) && input > 0 && input <= MAX_MONTHLY_GOAL_AMOUNT ? input : null;
  }
  if (typeof input !== 'string') return null;

  const value = input.trim().replace(/^R\$\s*/i, '').replace(/\s/g, '');
  if (!value) return null;

  let normalized;
  if (value.includes(',')) {
    if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(value)) return null;
    normalized = value.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(?:\.\d{3})+$/.test(value)) {
    normalized = value.replace(/\./g, '');
  } else if (/^\d+(?:\.\d{1,2})?$/.test(value)) {
    normalized = value;
  } else {
    return null;
  }

  const amount = Number(normalized);
  return Number.isFinite(amount) && amount > 0 && amount <= MAX_MONTHLY_GOAL_AMOUNT ? amount : null;
}

export function formatMonthlyGoalDraft(value) {
  return Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
}

export function calculateMonthlyGoalProgress(revenue, goal) {
  const monthlyRevenue = Number.isFinite(Number(revenue)) ? Math.max(Number(revenue), 0) : 0;
  const target = Number.isFinite(Number(goal)) ? Math.max(Number(goal), 0) : 0;
  const percentage = target > 0 ? Math.round((monthlyRevenue / target) * 100) : 0;
  return {
    percentage,
    cappedPercentage: Math.min(percentage, 100),
    remaining: Math.max(target - monthlyRevenue, 0),
    reached: target > 0 && monthlyRevenue >= target,
  };
}

export function createMonthlyGoal({ amount, yearMonth, tenantId, ownerUserId }) {
  const parsedAmount = parseMonthlyGoalAmount(amount);
  if (parsedAmount === null) throw new Error('Informe uma meta mensal positiva de até R$ 1.000.000.000,00.');
  if (!isValidYearMonth(yearMonth)) throw new Error('O mês da meta é inválido.');
  if (yearMonth !== currentYearMonth()) throw new Error('A meta deve ser salva no mês ativo.');
  const id = monthlyGoalDocumentId(tenantId, ownerUserId, yearMonth);
  return {
    id,
    metaMensal: parsedAmount,
    anoMes: yearMonth,
    empresaRepresentacaoId: tenantId,
    ownerUserId,
  };
}

export async function saveMonthlyGoalDraft({ draftValue, yearMonth, tenantId, ownerUserId }, save) {
  const goal = createMonthlyGoal({ amount: draftValue, yearMonth, tenantId, ownerUserId });
  await save(goal);
  return goal;
}

export function selectMonthlyGoal(records, { tenantId, ownerUserId, defaultYearMonth }) {
  const scoped = tenantId && tenantId !== 'all'
    ? records.filter((record) => record.empresaRepresentacaoId === tenantId)
    : records;
  const ownCurrent = scoped.find((record) => record.ownerUserId === ownerUserId
    && record.anoMes === defaultYearMonth);
  if (ownCurrent) return ownCurrent;

  const legacy = scoped.find((record) => !record.ownerUserId);
  if (legacy) {
    return {
      metaMensal: legacy.metaMensal,
      anoMes: defaultYearMonth,
      empresaRepresentacaoId: tenantId || legacy.empresaRepresentacaoId,
      ownerUserId,
    };
  }

  return {
    metaMensal: 0,
    anoMes: defaultYearMonth,
    ...(tenantId && tenantId !== 'all' ? { empresaRepresentacaoId: tenantId } : {}),
  };
}

export function demoMonthlyGoalStorageKey(tenantId, ownerUserId, yearMonth) {
  return `representapro:demo-meta:${encodeURIComponent(tenantId)}:${encodeURIComponent(ownerUserId)}:${yearMonth}`;
}

export function readDemoMonthlyGoal(storage, tenantId, ownerUserId, yearMonth) {
  try {
    const raw = storage?.getItem(demoMonthlyGoalStorageKey(tenantId, ownerUserId, yearMonth));
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (value?.empresaRepresentacaoId !== tenantId || value?.ownerUserId !== ownerUserId
      || value?.anoMes !== yearMonth || parseMonthlyGoalAmount(value?.metaMensal) === null) return null;
    return value;
  } catch {
    return null;
  }
}

export function writeDemoMonthlyGoal(storage, goal) {
  storage.setItem(demoMonthlyGoalStorageKey(goal.empresaRepresentacaoId, goal.ownerUserId, goal.anoMes), JSON.stringify(goal));
}

export function createMonthlyGoalEditorState(meta) {
  return { editing: false, draftValue: formatMonthlyGoalDraft(meta?.metaMensal), saving: false, error: '' };
}

export function monthlyGoalEditorReducer(state, action) {
  switch (action.type) {
    case 'sync':
      return state.editing ? state : { ...state, draftValue: formatMonthlyGoalDraft(action.meta?.metaMensal) };
    case 'open':
      return { editing: true, draftValue: formatMonthlyGoalDraft(action.meta?.metaMensal), saving: false, error: '' };
    case 'change':
      return { ...state, draftValue: action.value, error: '' };
    case 'saving':
      return { ...state, saving: true, error: '' };
    case 'saved':
      return { editing: false, draftValue: formatMonthlyGoalDraft(action.meta?.metaMensal), saving: false, error: '' };
    case 'failed':
      return { ...state, saving: false, error: action.message };
    case 'cancel':
      return state.saving ? state : createMonthlyGoalEditorState(action.meta);
    default:
      return state;
  }
}
