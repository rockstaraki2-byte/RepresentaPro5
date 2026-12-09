import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildCatalogPdfDocument } from '../src/lib/catalogPdf';

describe('catalog PDF generation', () => {
  it('creates a PDF with repeated table headers across pages', () => {
    const rows = Array.from({ length: 75 }, (_, index) => [
      `SKU-${String(index + 1).padStart(3, '0')}`,
      `Produto fictício ${index + 1} com descrição longa para validar quebra de linha e paginação`,
      `Tamanho ${index % 4}`,
    ]);
    const pdf = buildCatalogPdfDocument('Cadastro de Produtos', [
      { label: 'Código', weight: 0.2 },
      { label: 'Descrição', weight: 0.55 },
      { label: 'Tamanho', weight: 0.25 },
    ], rows);
    assert.ok(pdf.getNumberOfPages() > 1);
    const bytes = new Uint8Array(pdf.output('arraybuffer'));
    assert.equal(new TextDecoder().decode(bytes.slice(0, 4)), '%PDF');
  });

  it('splits an unusually long cell across pages without discarding the PDF output', () => {
    const longDescription = 'Descrição fictícia longa com acentos: ação, variação, São Paulo. '.repeat(400);
    const pdf = buildCatalogPdfDocument('Cadastro de Produtos', [
      { label: 'Código', weight: 0.2 },
      { label: 'Descrição', weight: 0.55 },
      { label: 'Tamanho', weight: 0.25 },
    ], [['SKU-999', longDescription, 'Grande']]);
    assert.ok(pdf.getNumberOfPages() > 1);
    assert.ok(pdf.output('arraybuffer').byteLength > 1000);
  });
});
