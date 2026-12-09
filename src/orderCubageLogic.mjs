const DIMENSION_UNIT_TO_METERS = {
  mm: 0.001,
  cm: 0.01,
  m: 1,
};
export const MANUAL_CUBAGE_VALIDATION_MESSAGE = 'Informe um volume total em m³ válido. Use vírgula ou ponto decimal.';

function normalizeVariant(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
}

export function parseBrazilianDecimal(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const normalized = String(value ?? '').trim().replace(/\s/g, '');
  if (!normalized) return null;
  if (!/^\d+(?:[.,]\d+)?$/.test(normalized)) return null;
  const parsed = Number(normalized.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

export function buildOrderCubageFields(mode, volumeInput, needsRecalculation = false) {
  if (!mode) return { fields: { cubagemModo: undefined, volumeTotalM3: undefined }, error: null };
  if (mode === 'calculado' && needsRecalculation) {
    return { fields: null, error: 'Recalcule a cubagem pelos itens atuais antes de salvar o pedido.' };
  }
  const volumeM3 = parseBrazilianDecimal(volumeInput);
  if (volumeM3 === null || volumeM3 <= 0) {
    return {
      fields: null,
      error: mode === 'manual'
        ? MANUAL_CUBAGE_VALIDATION_MESSAGE
        : 'Calcule um volume válido em m³ antes de salvar o pedido.',
    };
  }
  return { fields: { cubagemModo: mode, volumeTotalM3: volumeM3 }, error: null };
}

export function calculateOrderCubage(items, products) {
  if (!Array.isArray(items) || items.length === 0) {
    return { volumeM3: null, errors: ['Adicione pelo menos um item ao pedido antes de calcular a cubagem.'] };
  }

  const errors = [];
  let totalM3 = 0;

  for (const [index, item] of items.entries()) {
    const line = `Item ${index + 1}${item?.descricao ? ` (${item.descricao})` : ''}`;
    if (!item?.produtoId) {
      errors.push(`${line}: vincule um produto cadastrado para calcular pelas dimensões.`);
      continue;
    }

    const product = products.find((candidate) => candidate.id === item.produtoId);
    if (!product) {
      errors.push(`${line}: produto não encontrado no catálogo atual.`);
      continue;
    }

    const variantPackages = Array.isArray(product.embalagensPorVariacao) ? product.embalagensPorVariacao : [];
    let packageDimensions = product.dimensoesEmbalagem;
    if (variantPackages.length > 0) {
      const exactVariantPackages = variantPackages.filter((entry) =>
        normalizeVariant(entry.cor) === normalizeVariant(item.cor)
          && normalizeVariant(entry.variacao) === normalizeVariant(item.variacao)
      );
      if (exactVariantPackages.length > 1) {
        errors.push(`${line}: há mais de uma embalagem cadastrada para a mesma cor/variação. Ajuste o cadastro do produto.`);
        continue;
      }
      if (exactVariantPackages.length === 1) packageDimensions = exactVariantPackages[0];
    }

    const unitFactor = DIMENSION_UNIT_TO_METERS[packageDimensions?.unidade];
    const dimensions = [
      packageDimensions?.comprimento,
      packageDimensions?.largura,
      packageDimensions?.altura,
    ];
    if (!unitFactor || dimensions.some((dimension) => !Number.isFinite(dimension) || dimension <= 0)) {
      errors.push(`${line}: complete comprimento, largura e altura da embalagem com unidade explícita no cadastro do SKU/variante.`);
      continue;
    }

    const quantity = Number(item.quantidade);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      errors.push(`${line}: informe uma quantidade maior que zero.`);
      continue;
    }

    const [length, width, height] = dimensions.map((dimension) => dimension * unitFactor);
    totalM3 += length * width * height * quantity;
  }

  if (errors.length > 0) return { volumeM3: null, errors };
  if (!Number.isFinite(totalM3) || totalM3 < 0) {
    return { volumeM3: null, errors: ['Não foi possível calcular um volume válido para o pedido.'] };
  }

  return { volumeM3: Math.round((totalM3 + Number.EPSILON) * 1_000_000) / 1_000_000, errors: [] };
}

export function formatVolumeM3(value) {
  if (!Number.isFinite(value)) return '';
  return new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 6 }).format(value);
}
