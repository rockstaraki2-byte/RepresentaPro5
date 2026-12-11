export type ModuleKey = 'cadastro' | 'pedidos' | 'financeiro' | 'relatorios' | 'faturamento' | 'crm';
export type FeatureKey = 'priceLists' | 'clientStatusReport' | 'creditHold' | 'bulkOrders' | 'subcommission' | 'customerOrderLink';
export type CapabilityKey = ModuleKey | FeatureKey;
export type ModuleFlags = Record<ModuleKey, boolean>;
export type FeatureFlags = Record<FeatureKey, boolean>;
export interface TenantModuleConfig {
  schemaVersion: 2;
  tenantId: string;
  enabledModules: ModuleFlags;
  enabledFeatures: FeatureFlags;
}
export const MODULE_REGISTRY: ReadonlyArray<{ key: ModuleKey; label: string; permission: string }>;
export const FEATURE_REGISTRY: ReadonlyArray<{ key: FeatureKey; label: string; permission: string; parentModules: readonly ModuleKey[] }>;
export const MODULE_KEYS: ReadonlyArray<ModuleKey>;
export const FEATURE_KEYS: ReadonlyArray<FeatureKey>;
export const CONFIG_KEYS: ReadonlyArray<CapabilityKey>;
export function createDefaultModuleFlags(): ModuleFlags;
export function createDefaultFeatureFlags(): FeatureFlags;
export function createDefaultTenantModuleConfig(tenantId: string): TenantModuleConfig;
export function normalizeTenantModuleConfig(config: unknown, expectedTenantId: string): TenantModuleConfig;
export function isModuleEnabled(config: unknown, tenantId: string, moduleKey: string): boolean;
export function isFeatureEnabled(config: unknown, tenantId: string, featureKey: string): boolean;
export function isCapabilityEnabled(config: unknown, tenantId: string, key: string): boolean;
export function getModuleToggleRestriction(
  moduleKey: string,
  enabledModules: Partial<ModuleFlags>,
  enabledFeatures: Partial<FeatureFlags>,
): 'unknown-module' | 'requires-cadastro' | 'has-dependents' | null;
export function canUseModule(config: unknown, tenantId: string, moduleKey: string, user?: { role?: string; permissoes?: Record<string, unknown> }): boolean;
export function canUseFeature(config: unknown, tenantId: string, featureKey: string, user?: { role?: string; permissoes?: Record<string, unknown> }): boolean;
