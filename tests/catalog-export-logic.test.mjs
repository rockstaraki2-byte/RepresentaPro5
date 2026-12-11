import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildClientPdfRows, buildProductPdfRows, buildRepresentadaPdfRows, extractExplicitCep, scopeRecordsForSelectedCompany } from '../src/catalogExportLogic.mjs';

describe('catalog PDF export mapping', () => {
  it('maps only product code, display description, and legacy variation text', () => {
    assert.deepEqual(buildProductPdfRows([
      { codigo: '001', nome: 'Cadeira Ágata', descricao: 'Detalhe técnico não exportado', variacao: 'P, M, G' },
      { codigo: '002', nome: 'Balcão', variacao: 'Tam. 120 / cor: cinza' },
    ]), [
      ['001', 'Cadeira Ágata', 'P, M, G'],
      ['002', 'Balcão', 'Tam. 120 / cor: cinza'],
    ]);
  });

  it('keeps document zeros and leaves absent commercial code and CEP blank', () => {
    assert.deepEqual(buildClientPdfRows([
      { tipoPessoa: 'PF', cnpj: '01234567890', nomeFantasia: 'Ágata', endereco: 'Rua Demo, CEP: 01234-005' },
      { tipoPessoa: 'PJ', cnpj: '00123456000109', razaoSocial: 'Empresa Demo', endereco: 'Rua sem CEP explícito, 123' },
    ]), [
      ['', '012.345.678-90', 'Ágata', '01234-005'],
      ['', '00.123.456/0001-09', 'Empresa Demo', ''],
    ]);
  });

  it('does not infer a CEP from unlabelled digits and maps Representadas without inventing fields', () => {
    assert.equal(extractExplicitCep('Rua Central, 12345-678'), '');
    assert.deepEqual(buildRepresentadaPdfRows([{ cnpj: '00123456000109', nomeFantasia: 'Fábrica Demo' }]), [
      ['', '00.123.456/0001-09', 'Fábrica Demo', ''],
    ]);
  });

  it('uses only explicit business code and CEP fields when present, never technical IDs', () => {
    assert.deepEqual(buildClientPdfRows([
      { id: 'client-technical-001', codigoComercial: '0007', codigo: '9999', tipoPessoa: 'PF', cnpj: '01234567890', nomeFantasia: 'Cliente Demo', cep: '00123005' },
      { id: 'client-technical-002', tipoPessoa: 'PJ', cnpj: '00123456000109', razaoSocial: 'Legado Demo', endereco: 'Rua Exemplo, 12345-678' },
    ]), [
      ['0007', '012.345.678-90', 'Cliente Demo', '00123-005'],
      ['', '00.123.456/0001-09', 'Legado Demo', ''],
    ]);
    assert.deepEqual(buildRepresentadaPdfRows([
      { id: 'represented-technical-001', codigoComercial: '0002', codigo: 'REP-0002', cnpj: '00123456000109', nomeFantasia: 'Fábrica Demo', endereco: 'Rodovia Demo, CEP: 01234-005' },
      { id: 'represented-technical-002', cnpj: '00123456000109', nomeFantasia: 'Legado Demo' },
    ]), [
      ['0002', '00.123.456/0001-09', 'Fábrica Demo', '01234-005'],
      ['', '00.123.456/0001-09', 'Legado Demo', ''],
    ]);
  });

  it('exports only records for one selected company and blocks all-company exports', () => {
    const records = [
      { id: 'a', empresaRepresentacaoId: 'empresa-a' },
      { id: 'b', empresaRepresentacaoId: 'empresa-b' },
    ];
    assert.deepEqual(scopeRecordsForSelectedCompany(records, 'empresa-a'), [records[0]]);
    assert.deepEqual(scopeRecordsForSelectedCompany(records, 'all'), []);
    assert.deepEqual(scopeRecordsForSelectedCompany(records), []);
  });
});
