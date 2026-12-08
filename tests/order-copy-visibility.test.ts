import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { shouldShowRepresentadaEmailInOrderCopy } from '../src/orderCopyLogic.ts';

describe('represented company email in order copies', () => {
  it('keeps email visible for legacy records without a preference', () => {
    assert.equal(shouldShowRepresentadaEmailInOrderCopy({ email: 'pedidos@example.test' }), true);
  });

  it('shows email when the preference is enabled and hides it when disabled', () => {
    assert.equal(shouldShowRepresentadaEmailInOrderCopy({ email: 'pedidos@example.test', exibirEmailNaCopiaPedido: true }), true);
    assert.equal(shouldShowRepresentadaEmailInOrderCopy({ email: 'pedidos@example.test', exibirEmailNaCopiaPedido: false }), false);
  });

  it('does not render an empty email line when no email is registered', () => {
    assert.equal(shouldShowRepresentadaEmailInOrderCopy({ email: '', exibirEmailNaCopiaPedido: true }), false);
    assert.equal(shouldShowRepresentadaEmailInOrderCopy(undefined), false);
  });
});
