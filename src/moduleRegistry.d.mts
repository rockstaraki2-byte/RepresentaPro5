export type ModuleKey = 'priceLists' | 'clientStatusReport' | 'creditHold' | 'bulkOrders' | 'subcommission' | 'customerOrderLink';
export type ModuleFlags = Record<ModuleKey, boolean>;
export interface TenantModuleConfig {
  schemaVersion: 1;
  tenantId: string;
  enabledModules: ModuleFlags;
}
export const MODULE_REGISTRY: ReadonlyArray<{ key: ModuleKey; label: string; permission: string }>;
export const MODULE_KEYS: ReadonlyArray<ModuleKey>;
export function createDefaultModuleFlags(): ModuleFlags;
export function normalizeTenantModuleConfig(config: unknown, expectedTenantId: string): TenantModuleConfig;
export function isModuleEnabled(config: unknown, tenantId: string, moduleKey: string): boolean;
export function canUseModule(config: unknown, tenantId: string, moduleKey: string, user?: { role?: string; permissoes?: Record<string, unknown> }): boolean;
