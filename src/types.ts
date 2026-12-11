export interface Representada {
  id: string;
  /** Sequential business code assigned only on new tenant-scoped records. */
  codigoComercial?: string;
  nomeFantasia: string;
  razaoSocial: string;
  cnpj: string;
  /** Dedicated postal code; legacy records remain blank until explicitly edited. */
  cep?: string;
  comissaoPadrao: number; // Porcentagem, ex: 5% -> 5
  telefone: string;
  email: string;
  segmento: string;
  contato: string;
  /** Whether this represented company's email appears in printed order copies. Missing means enabled for legacy records. */
  exibirEmailNaCopiaPedido?: boolean;
  logoUrl?: string; // Base64 data-URI or standard image URL
  catalogoUrl?: string; // Base64 PDF data-URI or PDF link
  catalogoNome?: string; // Filename of PDF catalog
  fretePadraoTipo?: 'percentual' | 'fixo' | 'manual' | 'nenhum';
  fretePadraoValor?: number;
  freteModalidadePadrao?: 'FOB' | 'CIF' | 'Sem Frete';
  empresaRepresentacaoId?: string; // Multi-tenant link
}

export interface Cliente {
  id: string;
  /** Sequential business code assigned only on new tenant-scoped records. */
  codigoComercial?: string;
  tipoPessoa?: 'PJ' | 'PF'; // Pessoa Jurídica (CNPJ) ou Pessoa Física (CPF)
  nomeFantasia: string;
  razaoSocial: string;
  cnpj: string; // CNPJ ou CPF do cliente
  /** Dedicated postal code; legacy records remain blank until explicitly edited. */
  cep?: string;
  endereco: string;
  cidade: string;
  uf: string;
  telefone: string;
  email: string;
  contato: string;
  tipoFaturamento?: 'Nf 100%' | 'Nf 50%' | 'Nf 0%' | 'Nf pauta' | 'Nota Fiscal' | 'Notinha' | string; // Opção de Faturamento
  leadOrigemId?: string; // Preserves the CRM link when a prospect becomes a customer
  empresaRepresentacaoId?: string; // Multi-tenant link
}

export type LeadEtapa = 'Novo' | 'Contatado' | 'Em negociação' | 'Perdido' | 'Convertido';

/** Prospect belonging to one RepresentaPRO tenant. Converted leads retain their history. */
export interface Lead {
  id: string;
  nomeFantasia: string;
  razaoSocial?: string;
  cnpj?: string;
  endereco?: string;
  cidade?: string;
  uf?: string;
  telefone?: string;
  email?: string;
  contato?: string;
  origem?: string;
  etapa: LeadEtapa;
  representadaId?: string;
  responsavelUserId: string;
  proximaAcao?: string;
  dataProximaAcao?: string; // YYYY-MM-DD, produced by an HTML date input
  observacoes?: string;
  motivoPerda?: string;
  clienteConvertidoId?: string;
  convertidoEm?: string;
  criadoPorUserId: string;
  criadoEm: string;
  atualizadoEm: string;
  empresaRepresentacaoId: string;
}

export interface OrderItem {
  id: string;
  produtoId?: string;
  fotoUrl?: string;
  codigo?: string;
  descricao: string;
  quantidade: number;
  precoUnitario: number;
  totalItem: number;
  cor?: string;
  variacao?: string;
}

export type PedidoStatus = 'Rascunho' | 'Pendente' | 'Faturado' | 'Pago' | 'Cancelado';

export interface Pedido {
  id: string;
  numeroPedido: string;
  /** Firestore creation timestamp; absent on legacy orders. */
  criadoEm?: string | Date | { toDate?: () => Date; toMillis?: () => number };
  clienteId: string;
  representadaId: string;
  dataPedido: string; // YYYY-MM-DD
  itens: OrderItem[];
  valorSubtotal?: number; // Soma do valor total dos produtos
  tipoFaturamento?: 'Nf 100%' | 'Nf 50%' | 'Nf 0%' | 'Nf pauta' | 'Nota Fiscal' | 'Notinha' | string; // Faturamento com ou sem Nota Fiscal
  percentualNfPauta?: number; // % Mínima de venda por nota quando faturamento é Nf pauta
  opcaoFrete?: 'percentual' | 'fixo' | 'manual' | 'por_m3' | 'nenhum'; // Método de cálculo
  tipoFrete?: 'FOB' | 'CIF' | 'Sem Frete'; // Modalidade de frete (Destinatário vs Emitente)
  valorFrete?: number; // Valor aplicado ao pedido em R$
  valorFreteManual?: number; // Valor informado manualmente para a opção por m³ nesta versão
  freteTarifaPorM3?: number; // Campo reservado para tarifa R$/m³ futura; não preenchido nesta versão
  freteVolumeM3?: number; // Campo reservado para volume futuro; não preenchido nesta versão
  cubagemModo?: 'manual' | 'calculado';
  volumeTotalM3?: number;
  percentualFrete?: number; // % caso opção seja percentual
  freteSomarNoTotal?: boolean; // Se o valor do frete é somado ao total final do pedido
  valorTotal: number;
  comissaoPercentual: number; // Porcentagem de comissão deste pedido
  valorComissao: number; // Calculado: valorTotal * (comissaoPercentual / 100)
  status: PedidoStatus;
  foiEnviado?: boolean;
  enviadoVia?: 'E-mail' | 'WhatsApp';
  dataEnvio?: string;
  statusComissao?: 'Pendente' | 'Liberada' | 'Paga' | 'Excluida';
  observacoes?: string;
  condicoesPagamento?: string;
  empresaRepresentacaoId?: string; // Multi-tenant link
  createdByUserId?: string; // User who created this order
}

export interface MetaVendas {
  id?: string;
  metaMensal: number;
  anoMes: string; // Formato YYYY-MM
  empresaRepresentacaoId?: string; // Multi-tenant link
  ownerUserId?: string; // Owner of a user-specific monthly goal; absent on legacy company goals.
}

export interface PackageDimensions {
  comprimento: number;
  largura: number;
  altura: number;
  unidade: 'mm' | 'cm' | 'm';
}

export interface VariantPackageDimensions extends PackageDimensions {
  cor?: string;
  variacao?: string;
}

/** A tenant-scoped rule used to estimate and reconcile commissions. */
export interface CommissionRule {
  id: string;
  empresaRepresentacaoId: string;
  representadaId: string;
  clienteId?: string;
  produtoId?: string;
  condicaoPagamento?: string;
  percentual: number;
  ativa: boolean;
  criadoPorUserId: string;
  criadoEm: string;
  atualizadoEm: string;
}

export interface Produto {
  id: string;
  codigo: string;         // SKU ou Código interno
  nome: string;           // Nome do produto
  representadaId?: string; // ID da representada fabricante (opcional)
  precoVenda: number;     // Preço sugerido de venda
  unidade: string;        // Unidade (Un, Cx, Kg, FD, etc.)
  descricao?: string;     // Detalhes ou especificações
  ativo: boolean;         // Se o produto está disponível para venda
  empresaRepresentacaoId?: string; // Multi-tenant link
  cor?: string;           // Opções de cor
  variacao?: string;      // Variações/Tamanho
  dimensoesEmbalagem?: PackageDimensions;
  embalagensPorVariacao?: VariantPackageDimensions[];
  apelidos?: string[];    // Denominações alternativas usadas para localizar o produto
  fotoUrl?: string;       // Foto compactada em data URI para uso no pedido e no PDF
}

export interface UserPermissions {
  verDashboard?: boolean;
  verTodasVendas?: boolean;
  verComissoes?: boolean;
  verClientes?: boolean;
  editarClientes?: boolean;
  verLeads?: boolean;
  editarLeads?: boolean;
  verTodosLeads?: boolean;
  verProdutos?: boolean;
  editarProdutos?: boolean;
  verRepresentadas?: boolean;
  verFinanceiro?: boolean;
  criarPedidos?: boolean;
  editarPedidos?: boolean;
  excluirPedidos?: boolean;
  gerenciarUsuarios?: boolean;
  verTabelaPrecos?: boolean;
  verRelatorioStatusClientes?: boolean;
  verBloqueioVenda?: boolean;
  criarPedidosEmLote?: boolean;
  verSubcomissoes?: boolean;
  gerenciarPortalCliente?: boolean;
}

// User role access levels
export type UserRole = 'Administrador' | 'Representante' | 'Vendedor';

export interface Usuario {
  id: string;
  /** ID used by the previous local login, retained only to preserve order ownership during migration. */
  legacyId?: string;
  nome: string;
  email: string;
  role: UserRole;
  ativo: boolean;
  empresaRepresentacaoId?: string; // Associated company
  permissoes?: UserPermissions;
}

// Representation Company / Entity (Razões Sociais da Representação)
export interface EmpresaRepresentacao {
  id: string;
  nomeFantasia: string;
  razaoSocial: string;
  cnpj: string;
  telefone: string;
  email: string;
  endereco: string;
  cidade: string;
  uf: string;
  isDefault: boolean;
  logoUrl?: string; // base64 data-URI or standard image URL
  corPrimaria?: string; // Hex color code for the primary palette
}



