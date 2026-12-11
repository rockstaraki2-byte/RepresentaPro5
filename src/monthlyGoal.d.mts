export interface MonthlyGoalRecord {
  id?: string;
  metaMensal: number;
  anoMes: string;
  empresaRepresentacaoId?: string;
  ownerUserId?: string;
}

export const MAX_MONTHLY_GOAL_AMOUNT: number;
export function currentYearMonth(date?: Date): string;
export function isValidYearMonth(value: unknown): value is string;
export function monthlyGoalDocumentId(tenantId: string, ownerUserId: string, yearMonth: string): string;
export function parseMonthlyGoalAmount(input: unknown): number | null;
export function formatMonthlyGoalDraft(value: number): string;
export function calculateMonthlyGoalProgress(revenue: number, goal: number): { percentage: number; cappedPercentage: number; remaining: number; reached: boolean };
export function createMonthlyGoal(input: { amount: unknown; yearMonth: string; tenantId: string; ownerUserId: string }): MonthlyGoalRecord;
export function saveMonthlyGoalDraft(
  input: { draftValue: string; yearMonth: string; tenantId: string; ownerUserId: string },
  save: (goal: MonthlyGoalRecord) => Promise<void> | void,
): Promise<MonthlyGoalRecord>;
export function selectMonthlyGoal(
  records: MonthlyGoalRecord[],
  context: { tenantId?: string; ownerUserId?: string; defaultYearMonth: string },
): MonthlyGoalRecord;
export function readDemoMonthlyGoal(storage: Storage, tenantId: string, ownerUserId: string, yearMonth: string): MonthlyGoalRecord | null;
export function writeDemoMonthlyGoal(storage: Storage, goal: MonthlyGoalRecord): void;
export interface MonthlyGoalEditorState { editing: boolean; draftValue: string; saving: boolean; error: string; }
export function createMonthlyGoalEditorState(meta: MonthlyGoalRecord): MonthlyGoalEditorState;
export function monthlyGoalEditorReducer(state: MonthlyGoalEditorState, action: any): MonthlyGoalEditorState;
