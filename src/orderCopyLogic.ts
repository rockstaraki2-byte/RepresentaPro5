import type { Representada } from './types';

/** Missing preference remains enabled so existing records keep their current order-copy output. */
export function shouldShowRepresentadaEmailInOrderCopy(
  representada: Pick<Representada, 'email' | 'exibirEmailNaCopiaPedido'> | null | undefined,
): boolean {
  return Boolean(representada?.email) && representada?.exibirEmailNaCopiaPedido !== false;
}
