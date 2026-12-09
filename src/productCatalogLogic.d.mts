import type { Produto } from './types';

export interface ProductCodeClaim {
  id: string;
  empresaRepresentacaoId: string;
  representadaId: string;
  productId: string;
  codigo: string;
}

export interface ProductClaimTransaction {
  getProduct(id: string): Promise<Produto | null>;
  getCodeClaim(id: string): Promise<ProductCodeClaim | null>;
  createProduct(product: Produto): Promise<void> | void;
  updateProduct(product: Produto): Promise<void> | void;
  setCodeClaim(id: string, claim: ProductCodeClaim): Promise<void> | void;
}

export interface ProductClaimStore {
  makeProductId(tenantId: string, representadaId: string, normalizedName: string): Promise<string>;
  makeCodeClaimId(tenantId: string, representadaId: string, normalizedCode: string): Promise<string>;
  runTransaction<T>(work: (transaction: ProductClaimTransaction) => Promise<T>): Promise<T>;
}

export declare function normalizeCatalogValue(value: unknown): string;
export declare function normalizeDocumentValue(value: unknown): string;
export declare function matchesSearch(query: string, textValues?: unknown[], documentValues?: unknown[]): boolean;
export declare function getCatalogSearchMatches(products: Produto[], query: string, tenantId: string, representadaId: string): Produto[];
export declare function findEquivalentCatalogProduct(products: Produto[], term: string, tenantId: string, representadaId: string): Produto | undefined;
export declare function findCatalogCodeConflict(products: Produto[], code: string, tenantId: string, representadaId: string): Produto | undefined;
export declare function suggestCatalogProductCode(products: Produto[], tenantId: string, representadaId: string): string;
export declare function resolveProductTenantId(input: {
  activeTenantId?: string;
  userTenantId?: string;
  isSystemAdmin?: boolean;
  representedTenantId?: string;
  representadaId?: string;
}): string;
export interface OrderProductDraft {
  descricao: string;
  cor?: string;
  variacao?: string;
  quantidade: number | string;
  preco: number | string;
}
export declare function buildOrderItemFromProduct(product: Produto, draft: OrderProductDraft, id: string): import('./types').OrderItem;
export declare function createProductWithClaims(product: Omit<Produto, 'id'>, store: ProductClaimStore): Promise<{ product: Produto; created: boolean }>;
export declare function updateProductWithClaims(product: Produto, store: ProductClaimStore): Promise<{ product: Produto; updated: boolean }>;
