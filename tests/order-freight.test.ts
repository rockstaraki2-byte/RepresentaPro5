import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatarMoeda } from '../src/utils';
import { buildOrderFreightFields, calculateOrderFreightValue, calculateOrderTotal, formatOrderFreightCopyText, getOrderFreightInputValue, getOrderFreightModeLabel } from '../src/orderFreightLogic';

describe('order freight por m³', () => {
  it('uses the manually entered decimal as the applied freight without multiplying by a tariff or volume', () => {
    const freight = calculateOrderFreightValue('por_m3', 1000, 8, '87.65');
    assert.equal(freight, 87.65);
    assert.equal(calculateOrderTotal(1000, freight, true, 'por_m3'), 1087.65);
    assert.equal(calculateOrderTotal(1000, freight, false, 'por_m3'), 1000);
  });

  it('persists the manual value separately and restores that same value when editing', () => {
    const freightFields = buildOrderFreightFields('por_m3', 64.25);
    assert.deepEqual(freightFields, { opcaoFrete: 'por_m3', valorFrete: 64.25, valorFreteManual: 64.25 });
    assert.equal(getOrderFreightInputValue(freightFields), 64.25);
  });

  it('shows the selected mode and the same decimal in the order copy using Brazilian currency formatting', () => {
    const pedido = { opcaoFrete: 'por_m3' as const, tipoFrete: 'CIF' as const, valorFrete: 64.25 };
    assert.equal(getOrderFreightModeLabel(pedido), 'CIF · Por m³');
    assert.equal(formatOrderFreightCopyText(pedido, formatarMoeda), 'CIF · Por m³ (R$ 64,25)');
  });

  it('keeps previous freight calculation options and legacy copy wording', () => {
    assert.equal(calculateOrderFreightValue('percentual', 1000, '3.5', ''), 35);
    assert.equal(calculateOrderFreightValue('fixo', 1000, '', '120.50'), 120.5);
    assert.equal(calculateOrderFreightValue('nenhum', 1000, '', ''), 0);
    assert.equal(formatOrderFreightCopyText({ opcaoFrete: 'manual', tipoFrete: 'FOB', valorFrete: 25 }, formatarMoeda), 'FOB (R$ 25,00)');
    assert.equal(formatOrderFreightCopyText({ opcaoFrete: 'nenhum', tipoFrete: 'FOB', valorFrete: 0 }, formatarMoeda), 'Sem Frete / Retirada');
  });
});
