import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import {
  buildClientPdfRows,
  buildProductPdfRows,
  buildRepresentadaPdfRows,
  scopeRecordsForSelectedCompany,
} from '../src/catalogExportLogic.mjs';
import { buildCatalogXlsx, CATALOG_XLSX_MIME } from '../src/lib/catalogXlsx.mjs';

function unzipWorkbook(bytes) {
  return Object.fromEntries(Object.entries(unzipSync(bytes)).map(([name, content]) => [name, strFromU8(content)]));
}

describe('catalog XLSX export', () => {
  it('creates a standard workbook with only product code, description, and size as text', () => {
    const products = [
      { id: 'product-technical-1', codigo: '00124', nome: 'Cadeira Ágata & Cia', descricao: 'Não exportar detalhe', variacao: '00 / M', precoVenda: 999 },
      { id: 'product-technical-2', codigo: '00002', descricao: 'Balcão <legado>', variacao: 'Tam. 01' },
    ];
    const workbook = unzipWorkbook(buildCatalogXlsx('Produtos', ['Código', 'Descrição', 'Tamanho'], buildProductPdfRows(products)));
    assert.deepEqual(Object.keys(workbook).sort(), [
      '[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml',
    ]);
    assert.match(workbook['xl/workbook.xml'], /name="Produtos"/);
    const sheet = workbook['xl/worksheets/sheet1.xml'];
    assert.match(sheet, /<t xml:space="preserve">Código<\/t>/);
    assert.match(sheet, /<t xml:space="preserve">00124<\/t>/);
    assert.match(sheet, /<t xml:space="preserve">00 \/ M<\/t>/);
    assert.match(sheet, /Cadeira Ágata &amp; Cia/);
    assert.match(sheet, /Balcão &lt;legado&gt;/);
    assert.doesNotMatch(sheet, /<f(?:\s|>)/i, 'every field must remain a literal text cell, never a formula');
    assert.doesNotMatch(sheet, /Não exportar detalhe|999/);
    assert.equal(CATALOG_XLSX_MIME, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  });

  it('exports only explicit client/represented codes and postal codes while preserving leading zeros', () => {
    const clients = [
      { id: 'client-tech-1', codigoComercial: '0007', codigo: '9999', tipoPessoa: 'PF', cnpj: '01234567890', nomeFantasia: 'Pessoa Demo', cep: '00123005' },
      { id: 'client-tech-2', tipoPessoa: 'PJ', cnpj: '00123456000109', razaoSocial: 'Cliente legado', endereco: 'Rua sem CEP, 12345-678' },
    ];
    const clientRows = buildClientPdfRows(scopeRecordsForSelectedCompany([
      ...clients.map((client) => ({ ...client, empresaRepresentacaoId: 'tenant-a' })),
      { id: 'client-other-tenant', codigo: '999', cnpj: '99999999000199', empresaRepresentacaoId: 'tenant-b' },
    ], 'tenant-a'));
    assert.deepEqual(clientRows, [
      ['0007', '012.345.678-90', 'Pessoa Demo', '00123-005'],
      ['', '00.123.456/0001-09', 'Cliente legado', ''],
    ]);
    const clientSheet = unzipWorkbook(buildCatalogXlsx('Clientes', ['Código', 'CNPJ / CPF', 'Descrição', 'CEP'], clientRows))['xl/worksheets/sheet1.xml'];
    assert.match(clientSheet, /<t xml:space="preserve">0007<\/t>/);
    assert.match(clientSheet, /<t xml:space="preserve">012\.345\.678-90<\/t>/);
    assert.match(clientSheet, /<t xml:space="preserve">00123-005<\/t>/);
    assert.doesNotMatch(clientSheet, /99999999000199|client-tech-2|client-other-tenant/);

    const represented = [
      { id: 'represented-tech-1', codigo: 'REP-0002', cnpj: '00123456000109', nomeFantasia: 'Fábrica Demo', endereco: 'Rodovia, CEP 01234-005', empresaRepresentacaoId: 'tenant-a' },
      { id: 'represented-tech-2', cnpj: '00123456000109', nomeFantasia: 'Fábrica antiga', empresaRepresentacaoId: 'tenant-a' },
    ];
    const representedRows = buildRepresentadaPdfRows(represented);
    assert.deepEqual(representedRows, [
      ['REP-0002', '00.123.456/0001-09', 'Fábrica Demo', '01234-005'],
      ['', '00.123.456/0001-09', 'Fábrica antiga', ''],
    ]);
    const representedSheet = unzipWorkbook(buildCatalogXlsx('Representadas', ['Código', 'CNPJ / CPF', 'Descrição', 'CEP'], representedRows))['xl/worksheets/sheet1.xml'];
    assert.match(representedSheet, /<t xml:space="preserve">REP-0002<\/t>/);
    assert.match(representedSheet, /<t xml:space="preserve">01234-005<\/t>/);
  });

  it('keeps formula-looking user content as escaped inline text and rejects an overlong cell', () => {
    const sheet = unzipWorkbook(buildCatalogXlsx('Clientes', ['Descrição'], [['=HYPERLINK("unsafe","texto") & <tag>']]))['xl/worksheets/sheet1.xml'];
    assert.match(sheet, /=HYPERLINK\("unsafe","texto"\) &amp; &lt;tag&gt;/);
    assert.doesNotMatch(sheet, /<f(?:\s|>)/i);
    assert.throws(() => buildCatalogXlsx('Produtos', ['Descrição'], [['x'.repeat(32_768)]]), /32\.767/);
  });
});
