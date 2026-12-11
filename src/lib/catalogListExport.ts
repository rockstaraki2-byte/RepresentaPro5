import type { Cliente, Produto, Representada } from '../types';
import type { ListExportColumn, ListExportRow } from './listExport';

export const clientListExportColumns: ListExportColumn[] = [
  { key: 'tipo', header: 'Tipo' },
  { key: 'codigoComercial', header: 'Código comercial' },
  { key: 'nomeFantasia', header: 'Nome fantasia' },
  { key: 'razaoSocial', header: 'Razão social' },
  { key: 'documento', header: 'CPF/CNPJ' },
  { key: 'endereco', header: 'Endereço' },
  { key: 'cep', header: 'CEP' },
  { key: 'cidade', header: 'Cidade' },
  { key: 'uf', header: 'UF' },
  { key: 'faturamento', header: 'Tipo de faturamento' },
  { key: 'contato', header: 'Contato' },
  { key: 'telefone', header: 'Telefone' },
  { key: 'email', header: 'E-mail' },
];

export const representedListExportColumns: ListExportColumn[] = [
  { key: 'segmento', header: 'Segmento' },
  { key: 'codigoComercial', header: 'Código comercial' },
  { key: 'nomeFantasia', header: 'Nome fantasia' },
  { key: 'razaoSocial', header: 'Razão social' },
  { key: 'cnpj', header: 'CNPJ' },
  { key: 'cep', header: 'CEP' },
  { key: 'comissao', header: 'Comissão padrão (%)' },
  { key: 'contato', header: 'Contato' },
  { key: 'telefone', header: 'Telefone' },
  { key: 'email', header: 'E-mail' },
  { key: 'catalogo', header: 'Catálogo PDF' },
];

export const productListExportColumns: ListExportColumn[] = [
  { key: 'codigo', header: 'Código' },
  { key: 'nome', header: 'Produto' },
  { key: 'representada', header: 'Representada' },
  { key: 'cor', header: 'Cores' },
  { key: 'variacao', header: 'Tamanho / variação' },
  { key: 'descricao', header: 'Descrição' },
  { key: 'precoVenda', header: 'Preço de venda' },
  { key: 'unidade', header: 'Unidade' },
  { key: 'status', header: 'Status' },
];

const clean = (value: string | undefined) => value ?? '';

export function mapClientListExportRows(clients: Cliente[]): ListExportRow[] {
  return clients.map((client) => ({
    tipo: client.tipoPessoa === 'PF' ? 'Pessoa Física' : 'Pessoa Jurídica',
    codigoComercial: clean(client.codigoComercial),
    nomeFantasia: clean(client.nomeFantasia),
    razaoSocial: clean(client.razaoSocial),
    documento: clean(client.cnpj),
    endereco: clean(client.endereco),
    cep: clean(client.cep),
    cidade: clean(client.cidade),
    uf: clean(client.uf),
    faturamento: clean(client.tipoFaturamento || 'NF 100%'),
    contato: clean(client.contato),
    telefone: clean(client.telefone),
    email: clean(client.email),
  }));
}

export function mapRepresentedListExportRows(represented: Representada[]): ListExportRow[] {
  return represented.map((company) => ({
    segmento: clean(company.segmento),
    codigoComercial: clean(company.codigoComercial),
    nomeFantasia: clean(company.nomeFantasia),
    razaoSocial: clean(company.razaoSocial),
    cnpj: clean(company.cnpj),
    cep: clean(company.cep),
    comissao: Number.isFinite(company.comissaoPadrao) ? company.comissaoPadrao : '',
    contato: clean(company.contato),
    telefone: clean(company.telefone),
    email: clean(company.email),
    catalogo: company.catalogoUrl || company.catalogoNome ? 'Anexado' : 'Não anexado',
  }));
}

export function mapProductListExportRows(products: Produto[], represented: Representada[]): ListExportRow[] {
  const names = new Map(represented.map((company) => [company.id, company.nomeFantasia]));
  return products.map((product) => ({
    codigo: clean(product.codigo),
    nome: clean(product.nome),
    representada: product.representadaId ? names.get(product.representadaId) || 'N/A' : 'N/A',
    cor: clean(product.cor),
    variacao: clean(product.variacao),
    descricao: clean(product.descricao),
    precoVenda: Number.isFinite(product.precoVenda) ? product.precoVenda : '',
    unidade: clean(product.unidade),
    status: product.ativo ? 'Ativo' : 'Inativo',
  }));
}
