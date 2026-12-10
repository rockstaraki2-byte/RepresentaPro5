import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildOrderItemFromProduct,
  createProductWithClaims,
  resolveProductTenantId,
  findEquivalentCatalogProduct,
  getCatalogSearchMatches,
  matchesSearch,
  suggestCatalogProductCode,
  updateProductWithClaims,
} from '../src/productCatalogLogic.mjs';

const products = [
  { id: 'p-1', codigo: 'NOVO-001', nome: 'Ação Térmica', representadaId: 'rep-a', empresaRepresentacaoId: 'tenant-a', ativo: true, precoVenda: 20, unidade: 'Un', apelidos: ['camisa calor'] },
  { id: 'p-2', codigo: 'ABC-123', nome: 'Camiseta Azul', representadaId: 'rep-b', empresaRepresentacaoId: 'tenant-b', ativo: true, precoVenda: 25, unidade: 'Un' },
];

test('product creation in the all-company view follows the selected represented company', () => {
  assert.equal(resolveProductTenantId({
    activeTenantId: 'all',
    isSystemAdmin: true,
    representedTenantId: 'tenant-b',
    representadaId: 'rep-b',
  }), 'tenant-b');
  assert.throws(() => resolveProductTenantId({ activeTenantId: 'all', isSystemAdmin: true }), /Selecione uma empresa específica/);
  assert.throws(() => resolveProductTenantId({
    activeTenantId: 'tenant-a',
    userTenantId: 'tenant-a',
    representedTenantId: 'tenant-b',
    representadaId: 'rep-b',
  }), /não pertence à empresa ativa/);
});

test('search normalizes accents, document punctuation, and city or state text', () => {
  assert.equal(matchesSearch('acao termica', ['Ação Térmica']), true);
  assert.equal(matchesSearch('13050001', [], ['13.050-001']), true);
  assert.equal(matchesSearch('CNPJ: 13.050-001', [], ['13.050-001']), true);
  assert.equal(matchesSearch('Ação 123', [], ['13.050-001']), false);
  assert.equal(matchesSearch('campinas', ['Campinas', 'SP']), true);
  assert.equal(matchesSearch('campinas sp', ['Campinas', 'SP']), true);
  assert.equal(matchesSearch('João CNPJ: 13.050-001', ['João Silva', 'Ubá', 'MG'], ['13.050-001']), true);
  assert.equal(matchesSearch('João RJ', ['João Silva', 'Ubá', 'MG'], ['13.050-001']), false);
  assert.equal(matchesSearch('curitiba', ['Campinas', 'SP']), false);
});

test('catalog search and equivalent-item reuse stay within tenant and represented company', () => {
  assert.equal(getCatalogSearchMatches(products, 'camisa calor', 'tenant-a', 'rep-a')[0].id, 'p-1');
  assert.equal(getCatalogSearchMatches(products, 'acao NOVO-001', 'tenant-a', 'rep-a')[0].id, 'p-1');
  assert.deepEqual(getCatalogSearchMatches(products, 'camiseta', 'tenant-a', 'rep-a'), []);
  assert.equal(findEquivalentCatalogProduct(products, 'ACAO TERMICA', 'tenant-a', 'rep-a').id, 'p-1');
  assert.equal(findEquivalentCatalogProduct(products, 'Camiseta Azul', 'tenant-a', 'rep-a'), undefined);
});

test('suggested codes skip codes only inside the selected tenant and representada', () => {
  assert.equal(suggestCatalogProductCode(products, 'tenant-a', 'rep-a'), 'NOVO-002');
  assert.equal(suggestCatalogProductCode(products, 'tenant-b', 'rep-b'), 'NOVO-001');
});

test('new catalog product adds the selected variant and price to the order line', () => {
  const item = buildOrderItemFromProduct(
    { id: 'p-new', codigo: 'NOVO-009', nome: 'Cadeira', representadaId: 'rep-a', empresaRepresentacaoId: 'tenant-a', precoVenda: 0, unidade: 'Un', ativo: true },
    { descricao: 'Cadeira', cor: 'Preta', variacao: 'Alta', quantidade: '3', preco: '149.90' },
    'item-1',
  );
  assert.deepEqual(item, {
    id: 'item-1',
    produtoId: 'p-new',
    codigo: 'NOVO-009',
    descricao: 'Cadeira',
    cor: 'Preta',
    variacao: 'Alta',
    quantidade: 3,
    precoUnitario: 149.9,
    totalItem: 449.70000000000005,
  });
  assert.throws(() => buildOrderItemFromProduct({ id: 'p', codigo: '1', nome: 'x' }, { descricao: 'x', quantidade: '0', preco: '1' }, 'item-2'), /quantidade/i);
});

function createFakeStore() {
  const storedProducts = new Map();
  const storedClaims = new Map();
  let queue = Promise.resolve();

  return {
    storedProducts,
    storedClaims,
    makeProductId: async (tenantId, representadaId, normalizedName) => `prod-${tenantId}-${representadaId}-${normalizedName}`,
    makeCodeClaimId: async (tenantId, representadaId, normalizedCode) => `code-${tenantId}-${representadaId}-${normalizedCode}`,
    async runTransaction(work) {
      const prior = queue;
      let release;
      queue = new Promise((resolve) => { release = resolve; });
      await prior;

      const pendingProducts = new Map();
      const pendingClaims = new Map();
      const transaction = {
        getProduct: async (id) => pendingProducts.get(id) ?? storedProducts.get(id) ?? null,
        getCodeClaim: async (id) => pendingClaims.get(id) ?? storedClaims.get(id) ?? null,
        createProduct: (product) => { pendingProducts.set(product.id, product); },
        updateProduct: (product) => { pendingProducts.set(product.id, product); },
        setCodeClaim: (id, claim) => { pendingClaims.set(id, claim); },
      };

      try {
        const result = await work(transaction);
        for (const [id, product] of pendingProducts) storedProducts.set(id, product);
        for (const [id, claim] of pendingClaims) storedClaims.set(id, claim);
        return result;
      } finally {
        release();
      }
    },
  };
}

test('retries and simultaneous clicks converge on one product and one code claim', async () => {
  const store = createFakeStore();
  const product = { codigo: 'NOVO-001', nome: 'Mesa Nova', representadaId: 'rep-a', empresaRepresentacaoId: 'tenant-a', precoVenda: 99, unidade: 'Un', ativo: true };
  const results = await Promise.all([
    createProductWithClaims(product, store),
    createProductWithClaims(product, store),
  ]);

  assert.equal(store.storedProducts.size, 1);
  assert.equal(store.storedClaims.size, 1);
  assert.deepEqual(results.map((result) => result.created).sort(), [false, true]);
  assert.equal(results[0].product.id, results[1].product.id);
});

test('concurrent quick and conventional registrations cannot claim the same code', async () => {
  const store = createFakeStore();
  const results = await Promise.allSettled([
    createProductWithClaims({ codigo: 'NOVO-001', nome: 'Mesa', representadaId: 'rep-a', empresaRepresentacaoId: 'tenant-a', precoVenda: 20, unidade: 'Un', ativo: true }, store),
    createProductWithClaims({ codigo: 'NOVO-001', nome: 'Cadeira', representadaId: 'rep-a', empresaRepresentacaoId: 'tenant-a', precoVenda: 30, unidade: 'Un', ativo: true }, store),
  ]);

  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.match(results.find((result) => result.status === 'rejected').reason.message, /código .* cadastrado/i);
  assert.equal(store.storedProducts.size, 1);
});

test('editing a product code reserves it and rejects a code owned by another product', async () => {
  const store = createFakeStore();
  const existingProduct = {
    id: 'legacy-product-a',
    codigo: 'LEGACY-001',
    nome: 'Mesa Aurora',
    representadaId: 'rep-a',
    empresaRepresentacaoId: 'tenant-a',
    precoVenda: 99,
    unidade: 'Un',
    ativo: true,
  };
  store.storedProducts.set(existingProduct.id, existingProduct);

  const updated = await updateProductWithClaims({ ...existingProduct, codigo: 'NOVO-001' }, store);
  assert.equal(updated.product.codigo, 'NOVO-001');
  assert.equal(store.storedClaims.get('code-tenant-a-rep-a-novo-001').productId, existingProduct.id);

  const otherProduct = { ...existingProduct, id: 'legacy-product-b', nome: 'Cadeira', codigo: 'CONFLICT-001' };
  store.storedProducts.set(otherProduct.id, otherProduct);
  store.storedClaims.set('code-tenant-a-rep-a-conflict-001', {
    id: 'code-tenant-a-rep-a-conflict-001',
    empresaRepresentacaoId: 'tenant-a',
    representadaId: 'rep-a',
    productId: otherProduct.id,
    codigo: otherProduct.codigo,
  });

  await assert.rejects(
    updateProductWithClaims({ ...existingProduct, codigo: 'CONFLICT-001' }, store),
    /código CONFLICT-001 já está cadastrado/i,
  );
});

test('catalog name collisions created through separate flows converge or reject', async () => {
  const store = createFakeStore();
  const first = { codigo: 'MESA-001', nome: 'Mesa Única', representadaId: 'rep-a', empresaRepresentacaoId: 'tenant-a', precoVenda: 99, unidade: 'Un', ativo: true };
  const conflicting = { ...first, codigo: 'MESA-002' };
  const results = await Promise.allSettled([
    createProductWithClaims(first, store),
    createProductWithClaims(conflicting, store),
  ]);

  assert.equal(store.storedProducts.size, 1);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.match(results.find((result) => result.status === 'rejected').reason.message, /já existe neste catálogo com outro código/i);
});

test('conventional catalog creation supports products without a represented company', async () => {
  const store = createFakeStore();
  const result = await createProductWithClaims({
    codigo: 'GENERICO-001',
    nome: 'Produto genérico',
    empresaRepresentacaoId: 'tenant-a',
    precoVenda: 10,
    unidade: 'Un',
    ativo: true,
  }, store);

  assert.equal(result.created, true);
  assert.equal(result.product.representadaId, undefined);
  assert.equal(store.storedProducts.size, 1);
  assert.equal(store.storedClaims.size, 1);
});
