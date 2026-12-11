import test from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import { buildListXlsxBytes, createListExportFilename } from '../src/lib/listExport';
import { buildListPdfBytes } from '../src/lib/listExportPdf';
import {
  clientListExportColumns,
  mapClientListExportRows,
  mapProductListExportRows,
  productListExportColumns,
  representedListExportColumns,
  mapRepresentedListExportRows,
} from '../src/lib/catalogListExport';
import type { Cliente, Produto, Representada } from '../src/types';

test('XLSX contains only the supplied filtered rows and keeps documents as safe text', () => {
  const visibleClients = [
    { id: 'visible', codigoComercial: '000073', nomeFantasia: 'Cliente visível', razaoSocial: '=HYPERLINK("unsafe","texto")', cnpj: '00123456789', endereco: '', cep: '00123005', cidade: 'Ubá', uf: 'MG', telefone: '', email: '', contato: '' },
  ] as Cliente[];
  const rows = mapClientListExportRows(visibleClients);
  const workbook = unzipSync(buildListXlsxBytes('Clientes', clientListExportColumns, rows));
  const xml = strFromU8(workbook['xl/worksheets/sheet1.xml']);

  assert.match(strFromU8(workbook['xl/workbook.xml']), /name="Clientes"/);
  assert.match(xml, /00123456789/);
  assert.match(xml, /000073/);
  assert.match(xml, /00123005/);
  assert.match(xml, /=HYPERLINK\(&quot;unsafe&quot;,&quot;texto&quot;\)/);
  assert.match(xml, /Cliente visível/);
  assert.doesNotMatch(xml, /Cliente oculto/);
  assert.match(xml, /t="inlineStr"/);
  assert.doesNotMatch(xml, /<f[ >]/);
  assert.match(xml, /autoFilter/);
  assert.match(xml, /state="frozen"/);
});

test('catalog export mappings include the fields displayed in each list and preserve text codes', () => {
  const represented = [{ id: 'rep-1', codigoComercial: '000012', nomeFantasia: 'Fábrica A', razaoSocial: 'Fábrica A Ltda', cnpj: '00123456000199', cep: '00123005', segmento: 'Móveis', comissaoPadrao: 4.5, telefone: '', email: '', contato: '', catalogoNome: 'catalogo.pdf' }] as Representada[];
  const products = [{ id: 'prod-1', codigo: '0007', nome: 'Cadeira', representadaId: 'rep-1', precoVenda: 12.5, unidade: 'Un', descricao: 'Madeira', ativo: true, variacao: '42' }] as Produto[];
  const repRows = mapRepresentedListExportRows(represented);
  const productRows = mapProductListExportRows(products, represented);

  assert.deepEqual(repRows[0], {
    segmento: 'Móveis', codigoComercial: '000012', nomeFantasia: 'Fábrica A', razaoSocial: 'Fábrica A Ltda', cnpj: '00123456000199', cep: '00123005',
    comissao: 4.5, contato: '', telefone: '', email: '', catalogo: 'Anexado',
  });
  assert.equal(productRows[0].codigo, '0007');
  assert.equal(productRows[0].representada, 'Fábrica A');
  assert.deepEqual(representedListExportColumns.map((column) => column.header).slice(0, 6), [
    'Segmento', 'Código comercial', 'Nome fantasia', 'Razão social', 'CNPJ', 'CEP',
  ]);
  assert.deepEqual(
    clientListExportColumns.filter((column) => ['codigoComercial', 'cep'].includes(column.key)).map((column) => column.header),
    ['Código comercial', 'CEP'],
  );
  assert.deepEqual(
    representedListExportColumns.filter((column) => ['codigoComercial', 'cep'].includes(column.key)).map((column) => column.header),
    ['Código comercial', 'CEP'],
  );
  assert.deepEqual(productListExportColumns.map((column) => column.header).slice(0, 5), ['Código', 'Produto', 'Representada', 'Cores', 'Tamanho / variação']);
});

test('export filenames use the tab slug and local calendar date', () => {
  assert.equal(createListExportFilename('clientes', 'xlsx', new Date(2026, 11, 11)), 'clientes-2026-12-11.xlsx');
  assert.equal(createListExportFilename('produtos', 'pdf', new Date(2026, 0, 4)), 'produtos-2026-01-04.pdf');
});

test('PDF includes the supplied filtered content and paginates long lists', () => {
  const columns = [{ key: 'nome', header: 'Nome' }, { key: 'documento', header: 'Documento' }];
  const rows = Array.from({ length: 48 }, (_, index) => ({ nome: `Registro ${index + 1}`, documento: `000000000${index + 1}` }));
  const pdf = new TextDecoder().decode(buildListPdfBytes('Lista filtrada', columns, rows));
  const pages = [...pdf.matchAll(/\/Type \/Page\b/g)].length;

  assert.ok(pdf.startsWith('%PDF-'));
  assert.match(pdf, /Lista filtrada/);
  assert.match(pdf, /Registro 48/);
  assert.ok(pages > 1, `esperava mais de uma página; encontrado ${pages}`);
});
