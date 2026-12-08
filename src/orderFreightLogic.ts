import type { Pedido } from './types';

export type OrderFreightOption = 'percentual' | 'fixo' | 'manual' | 'por_m3' | 'nenhum';
type NumericInput = number | string | undefined;

function toFiniteNumber(value: NumericInput): number {
  const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function calculateOrderFreightValue(
  option: OrderFreightOption,
  productSubtotal: number,
  percentage: NumericInput,
  manualValue: NumericInput,
): number {
  if (option === 'percentual') return (productSubtotal * toFiniteNumber(percentage)) / 100;
  if (option === 'fixo' || option === 'manual' || option === 'por_m3') return toFiniteNumber(manualValue);
  return 0;
}

export function calculateOrderTotal(
  productSubtotal: number,
  freightValue: number,
  addFreightToTotal: boolean,
  option: OrderFreightOption,
): number {
  return addFreightToTotal && option !== 'nenhum' ? productSubtotal + freightValue : productSubtotal;
}

export function buildOrderFreightFields(option: OrderFreightOption, appliedFreightValue: number): Pick<Pedido, 'opcaoFrete' | 'valorFrete' | 'valorFreteManual'> {
  return {
    opcaoFrete: option,
    valorFrete: appliedFreightValue,
    // Keep the user-entered amount separate so a future tariff × volume total can be introduced without rewriting this input.
    valorFreteManual: option === 'por_m3' ? appliedFreightValue : undefined,
  };
}

export function getOrderFreightInputValue(pedido: Pick<Pedido, 'opcaoFrete' | 'valorFrete' | 'valorFreteManual'>): number | '' {
  if (pedido.opcaoFrete === 'por_m3' && pedido.valorFreteManual !== undefined) return pedido.valorFreteManual;
  return pedido.valorFrete !== undefined ? pedido.valorFrete : '';
}

export function getOrderFreightModeLabel(pedido: Pick<Pedido, 'opcaoFrete' | 'tipoFrete'>): string {
  const modality = pedido.tipoFrete || 'FOB';
  return pedido.opcaoFrete === 'por_m3' ? `${modality} · Por m³` : modality;
}

export function formatOrderFreightCopyText(
  pedido: Pick<Pedido, 'opcaoFrete' | 'tipoFrete' | 'valorFrete'>,
  formatCurrency: (amount: number) => string,
  noFreightText = 'Sem Frete / Retirada',
): string {
  if (!pedido.opcaoFrete || pedido.opcaoFrete === 'nenhum') return noFreightText;
  return `${getOrderFreightModeLabel(pedido)} (${formatCurrency(pedido.valorFrete || 0)})`;
}
