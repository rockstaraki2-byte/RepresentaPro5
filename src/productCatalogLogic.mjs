export function normalizeCatalogValue(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

export function normalizeDocumentValue(value) {
  return String(value ?? '').replace(/\D/g, '');
}

export function matchesSearch(query, textValues = [], documentValues = []) {
  const queryTokens = normalizeCatalogValue(query)
    .replace(/\b(cnpj|cpf)\b\s*:?\s*/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (!queryTokens.length) return true;

  const normalizedTextValues = textValues.map(normalizeCatalogValue);
  const normalizedDocuments = documentValues.map(normalizeDocumentValue);

  // Every search term may match a different field, so users can combine a name,
  // location, state, or part of a document in one query.
  return queryTokens.every((token) => {
    if (normalizedTextValues.some((value) => value.includes(token))) return true;

    const tokenDigits = normalizeDocumentValue(token);
    const isDocumentToken = /^[\d.\/-]+$/.test(token);
    return isDocumentToken && tokenDigits.length > 0
      && normalizedDocuments.some((value) => value.includes(tokenDigits));
  });
}

function inCatalogScope(product, tenantId, representadaId) {
  return (product.representadaId || '') === representadaId
    && (!tenantId || product.empresaRepresentacaoId === tenantId);
}

function productSearchValues(product) {
  return [
    product.nome,
    product.codigo,
    product.descricao || '',
    ...(Array.isArray(product.apelidos) ? product.apelidos : []),
  ];
}

export function getCatalogSearchMatches(products, query, tenantId, representadaId) {
  return products.filter((product) =>
    inCatalogScope(product, tenantId, representadaId)
      && product.ativo !== false
      && matchesSearch(query, productSearchValues(product))
  );
}

export function findEquivalentCatalogProduct(products, term, tenantId, representadaId) {
  const normalizedTerm = normalizeCatalogValue(term);
  if (!normalizedTerm) return undefined;

  const matches = products.filter((product) =>
    inCatalogScope(product, tenantId, representadaId)
      && productSearchValues(product).some((value) => normalizeCatalogValue(value) === normalizedTerm)
  );
  return matches.find((product) => product.ativo !== false) || matches[0];
}

export function findCatalogCodeConflict(products, code, tenantId, representadaId) {
  const normalizedCode = normalizeCatalogValue(code);
  if (!normalizedCode) return undefined;

  return products.find((product) =>
    inCatalogScope(product, tenantId, representadaId)
      && normalizeCatalogValue(product.codigo) === normalizedCode
  );
}

export function suggestCatalogProductCode(products, tenantId, representadaId) {
  const usedCodes = new Set(
    products
      .filter((product) => inCatalogScope(product, tenantId, representadaId))
      .map((product) => normalizeCatalogValue(product.codigo)),
  );

  for (let number = 1; number <= 999999; number += 1) {
    const candidate = `NOVO-${String(number).padStart(3, '0')}`;
    if (!usedCodes.has(normalizeCatalogValue(candidate))) return candidate;
  }

  throw new Error('Não foi possível sugerir um código livre para esta representada.');
}

export function resolveProductTenantId({
  activeTenantId,
  userTenantId,
  isSystemAdmin = false,
  representedTenantId = '',
  representadaId = '',
}) {
  if (isSystemAdmin && activeTenantId === 'all') {
    if (representadaId && representedTenantId) return representedTenantId;
    throw new Error('Selecione uma empresa específica ou uma representada antes de cadastrar o produto.');
  }

  const tenantId = String(userTenantId || activeTenantId || representedTenantId || '').trim();
  if (!tenantId) throw new Error('Não foi possível identificar a empresa do produto.');
  if (representedTenantId && representedTenantId !== tenantId) {
    throw new Error('A representada selecionada não pertence à empresa ativa.');
  }
  return tenantId;
}

export function buildOrderItemFromProduct(product, draft, id) {
  const quantity = Number(draft.quantidade);
  const price = Number(draft.preco);
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new Error('Informe uma quantidade inteira maior que zero.');
  }
  if (!Number.isFinite(price) || price < 0) {
    throw new Error('Informe um preço unitário válido.');
  }

  const description = String(draft.descricao ?? product.nome).trim();
  if (!description) throw new Error('A descrição do produto não pode ficar vazia.');

  return {
    id,
    produtoId: product.id,
    codigo: product.codigo,
    descricao: description,
    cor: String(draft.cor ?? '').trim() || undefined,
    variacao: String(draft.variacao ?? '').trim() || undefined,
    quantidade: quantity,
    precoUnitario: price,
    totalItem: quantity * price,
  };
}

function sameCatalogIdentity(product, tenantId, representadaId, normalizedName) {
  return Boolean(product)
    && product.empresaRepresentacaoId === tenantId
    && (product.representadaId || '') === representadaId
    && normalizeCatalogValue(product.nome) === normalizedName;
}

/**
 * Creates a product and its code reservation in one transaction. The store adapter
 * keeps this module independent of Firebase so retries and concurrent requests
 * can be tested with deterministic in-memory data.
 */
export async function createProductWithClaims(product, store) {
  const tenantId = String(product.empresaRepresentacaoId ?? '').trim();
  const representadaId = String(product.representadaId ?? '').trim();
  const name = String(product.nome ?? '').trim();
  const code = String(product.codigo ?? '').trim().toUpperCase();
  const normalizedName = normalizeCatalogValue(name);
  const normalizedCode = normalizeCatalogValue(code);

  if (!tenantId) throw new Error('A empresa do produto não foi identificada.');
  if (!name || !code) throw new Error('Informe o nome e o código do produto.');

  const productId = await store.makeProductId(tenantId, representadaId, normalizedName);
  const claimId = await store.makeCodeClaimId(tenantId, representadaId, normalizedCode);
  const productToSave = { ...product, id: productId, codigo: code, nome: name };

  return store.runTransaction(async (transaction) => {
    const existingProduct = await transaction.getProduct(productId);
    if (existingProduct) {
      if (!sameCatalogIdentity(existingProduct, tenantId, representadaId, normalizedName)) {
        throw new Error('Não foi possível confirmar a identidade do produto. Atualize o catálogo e tente novamente.');
      }
      if (normalizeCatalogValue(existingProduct.codigo) !== normalizedCode) {
        throw new Error(`O produto “${existingProduct.nome}” já existe neste catálogo com outro código.`);
      }
      return { product: existingProduct, created: false };
    }

    const existingClaim = await transaction.getCodeClaim(claimId);
    if (existingClaim) {
      const claimedProduct = await transaction.getProduct(existingClaim.productId);
      if (sameCatalogIdentity(claimedProduct, tenantId, representadaId, normalizedName)
        && normalizeCatalogValue(claimedProduct.codigo) === normalizedCode) {
        return { product: claimedProduct, created: false };
      }
      if (claimedProduct && normalizeCatalogValue(claimedProduct.codigo) === normalizedCode) {
        throw new Error(`O código ${code} já está cadastrado para outro produto desta representada.`);
      }
      if (sameCatalogIdentity(claimedProduct, tenantId, representadaId, normalizedName)) {
        throw new Error(`O produto “${claimedProduct.nome}” já existe neste catálogo com outro código.`);
      }
      // The previous product was renamed or removed. Reassigning its stale code
      // reservation is safe because the transaction reads both documents.
    }

    await transaction.createProduct(productToSave);
    await transaction.setCodeClaim(claimId, {
      id: claimId,
      empresaRepresentacaoId: tenantId,
      representadaId,
      productId,
      codigo: code,
    });
    return { product: productToSave, created: true };
  });
}

/** Updates a product and reserves its current code in the same transaction. */
export async function updateProductWithClaims(product, store) {
  const tenantId = String(product.empresaRepresentacaoId ?? '').trim();
  const representadaId = String(product.representadaId ?? '').trim();
  const productId = String(product.id ?? '').trim();
  const name = String(product.nome ?? '').trim();
  const code = String(product.codigo ?? '').trim().toUpperCase();
  const normalizedCode = normalizeCatalogValue(code);

  if (!tenantId || !productId) throw new Error('A empresa e o produto precisam estar identificados.');
  if (!name || !code) throw new Error('Informe o nome e o código do produto.');

  const claimId = await store.makeCodeClaimId(tenantId, representadaId, normalizedCode);
  const productToSave = { ...product, codigo: code, nome: name, representadaId: representadaId || undefined };

  return store.runTransaction(async (transaction) => {
    const existingProduct = await transaction.getProduct(productId);
    if (!existingProduct) throw new Error('O produto não foi encontrado. Atualize o catálogo e tente novamente.');
    if (existingProduct.empresaRepresentacaoId !== tenantId) {
      throw new Error('Não é permitido mover o produto para outra empresa.');
    }

    const existingClaim = await transaction.getCodeClaim(claimId);
    if (existingClaim) {
      const claimedProduct = await transaction.getProduct(existingClaim.productId);
      const sameProduct = claimedProduct?.id === productId;
      if (claimedProduct
        && normalizeCatalogValue(claimedProduct.codigo) === normalizedCode
        && !sameProduct) {
        throw new Error(`O código ${code} já está cadastrado para outro produto desta representada.`);
      }
      if (sameProduct && normalizeCatalogValue(existingClaim.codigo) === normalizedCode) {
        await transaction.updateProduct(productToSave);
        return { product: productToSave, updated: true };
      }
    }

    await transaction.updateProduct(productToSave);
    await transaction.setCodeClaim(claimId, {
      id: claimId,
      empresaRepresentacaoId: tenantId,
      representadaId,
      productId,
      codigo: code,
    });
    return { product: productToSave, updated: true };
  });
}
