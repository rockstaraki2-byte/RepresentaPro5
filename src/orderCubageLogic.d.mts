export type PackageDimensionUnit = 'mm' | 'cm' | 'm';

export interface CubageCalculationResult {
  volumeM3: number | null;
  errors: string[];
}

export declare const MANUAL_CUBAGE_VALIDATION_MESSAGE: string;
export declare function parseBrazilianDecimal(value: string | number | null | undefined): number | null;
export declare function buildOrderCubageFields(
  mode: '' | 'manual' | 'calculado',
  volumeInput: string | number | null | undefined,
  needsRecalculation?: boolean,
): {
  fields: { cubagemModo: 'manual' | 'calculado' | undefined; volumeTotalM3: number | undefined } | null;
  error: string | null;
};
export declare function calculateOrderCubage(
  items: Array<{ produtoId?: string; descricao?: string; quantidade: number; cor?: string; variacao?: string }>,
  products: Array<{
    id: string;
    cor?: string;
    variacao?: string;
    dimensoesEmbalagem?: { comprimento: number; largura: number; altura: number; unidade: PackageDimensionUnit };
    embalagensPorVariacao?: Array<{
      cor?: string;
      variacao?: string;
      comprimento: number;
      largura: number;
      altura: number;
      unidade: PackageDimensionUnit;
    }>;
  }>,
): CubageCalculationResult;
export declare function formatVolumeM3(value: number): string;
