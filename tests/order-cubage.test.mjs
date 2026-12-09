import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildOrderCubageFields, calculateOrderCubage, formatVolumeM3, MANUAL_CUBAGE_VALIDATION_MESSAGE, parseBrazilianDecimal } from '../src/orderCubageLogic.mjs';

const orderItem = (overrides = {}) => ({ id: 'item-1', produtoId: 'sku-1', descricao: 'Caixa demo', quantidade: 2, ...overrides });
const product = (dimensions, overrides = {}) => ({ id: 'sku-1', ...overrides, dimensoesEmbalagem: dimensions });

describe('order cubage', () => {
  it('converts explicit centimeters and multiplies by item quantity', () => {
    const result = calculateOrderCubage(
      [orderItem()],
      [product({ comprimento: 100, largura: 50, altura: 30, unidade: 'cm' })],
    );
    assert.deepEqual(result, { volumeM3: 0.3, errors: [] });
  });

  it('converts millimeters and meters without deriving a unit from product text', () => {
    assert.equal(calculateOrderCubage([orderItem({ quantidade: 1 })], [product({ comprimento: 1000, largura: 1000, altura: 1000, unidade: 'mm' })]).volumeM3, 1);
    assert.equal(calculateOrderCubage([orderItem({ quantidade: 1 })], [product({ comprimento: 0.5, largura: 0.4, altura: 0.25, unidade: 'm' })]).volumeM3, 0.05);
  });

  it('accepts Brazilian decimal comma and rejects malformed or blank values', () => {
    assert.equal(parseBrazilianDecimal('0,125'), 0.125);
    assert.equal(parseBrazilianDecimal('0.125'), 0.125);
    assert.equal(parseBrazilianDecimal(''), null);
    assert.equal(parseBrazilianDecimal('1,2,3'), null);
    assert.equal(formatVolumeM3(0.3), '0,300');
  });

  it('rejects incomplete dimensions instead of returning a zero or partial total', () => {
    const result = calculateOrderCubage(
      [orderItem({ id: 'a', produtoId: 'a' }), orderItem({ id: 'b', produtoId: 'b' })],
      [product({ comprimento: 100, largura: 50, altura: 30, unidade: 'cm' }, { id: 'a' }), product(undefined, { id: 'b' })],
    );
    assert.equal(result.volumeM3, null);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0], /comprimento, largura e altura/);
  });

  it('uses an explicitly shared package for an order variant and rejects invalid quantities', () => {
    const catalog = [product({ comprimento: 100, largura: 50, altura: 30, unidade: 'cm' }, { variacao: 'Azul / G' })];
    assert.equal(calculateOrderCubage([orderItem({ variacao: 'Azul / M' })], catalog).volumeM3, 0.3);
    assert.equal(calculateOrderCubage([orderItem({ quantidade: 0 })], catalog).volumeM3, null);
  });

  it('calculates variant-specific package dimensions only for the exact order color and variation', () => {
    const catalog = [{
      id: 'sku-1',
      cor: 'Azul, Preto',
      variacao: 'P, M, G',
      embalagensPorVariacao: [
        { cor: 'Azul', variacao: 'G', comprimento: 100, largura: 50, altura: 30, unidade: 'cm' },
      ],
    }];
    assert.equal(calculateOrderCubage([orderItem({ cor: 'Azul', variacao: 'G' })], catalog).volumeM3, 0.3);
    assert.equal(calculateOrderCubage([orderItem({ cor: 'Preto', variacao: 'G' })], catalog).volumeM3, null);
    assert.equal(calculateOrderCubage([orderItem({ cor: 'Azul', variacao: 'M' })], catalog).volumeM3, null);
  });

  it('rounds only the final total to six decimal places and calculates every line', () => {
    const result = calculateOrderCubage(
      [orderItem({ id: 'one', produtoId: 'one', quantidade: 1 }), orderItem({ id: 'two', produtoId: 'two', quantidade: 1 })],
      [product({ comprimento: 33, largura: 33, altura: 33, unidade: 'cm' }, { id: 'one' }), product({ comprimento: 33, largura: 33, altura: 33, unidade: 'cm' }, { id: 'two' })],
    );
    assert.equal(result.volumeM3, 0.071874);
  });

  it('persists manual/computed modes and the entered total, and blocks a stale computed total', () => {
    assert.deepEqual(buildOrderCubageFields('manual', '1,25'), {
      fields: { cubagemModo: 'manual', volumeTotalM3: 1.25 },
      error: null,
    });
    assert.deepEqual(buildOrderCubageFields('calculado', '0,3'), {
      fields: { cubagemModo: 'calculado', volumeTotalM3: 0.3 },
      error: null,
    });
    assert.match(buildOrderCubageFields('calculado', '0,3', true).error, /Recalcule/);
  });

  it('rejects zero manual volume with the UI validation message', () => {
    for (const value of ['0', '0,0', '0.000']) {
      assert.deepEqual(buildOrderCubageFields('manual', value), {
        fields: null,
        error: MANUAL_CUBAGE_VALIDATION_MESSAGE,
      });
    }
    assert.equal(buildOrderCubageFields('manual', '1,25').error, null);
  });
});
