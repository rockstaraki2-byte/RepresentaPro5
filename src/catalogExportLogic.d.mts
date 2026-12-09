export declare function extractExplicitCep(address?: string | null): string;
export declare function scopeRecordsForSelectedCompany<T extends { empresaRepresentacaoId?: string }>(records: T[], activeEmpresaId?: string): T[];
export declare function buildProductPdfRows(products: Array<{
  codigo?: string | number;
  nome?: string | null;
  descricao?: string | null;
  variacao?: string | null;
}>): string[][];
export declare function buildClientPdfRows(clients: Array<{
  codigoComercial?: string | number | null;
  codigo?: string | number | null;
  cep?: string | number | null;
  cnpj?: string | null;
  tipoPessoa?: 'PJ' | 'PF';
  nomeFantasia?: string | null;
  razaoSocial?: string | null;
  endereco?: string | null;
}>): string[][];
export declare function buildRepresentadaPdfRows(representadas: Array<{
  codigoComercial?: string | number | null;
  codigo?: string | number | null;
  cep?: string | number | null;
  cnpj?: string | null;
  nomeFantasia?: string | null;
  razaoSocial?: string | null;
  endereco?: string | null;
}>): string[][];
