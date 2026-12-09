import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  COMMERCIAL_CREATE_OFFLINE_MESSAGE,
  COMMERCIAL_SEQUENCE_PREPARATION_MESSAGE,
  createCommercialRecordId,
  formatCepInput,
  formatCommercialCode,
  fingerprintCommercialRecord,
  getNextCommercialSequence,
  hasValidCep,
  nextCommercialCode,
  resolveCommercialCodeTenant,
} from '../src/commercialCodeLogic.mjs';

describe('tenant-scoped commercial codes and CEP input', () => {
  it('formats sequential codes as text and preserves existing numeric code zeros', () => {
    assert.equal(formatCommercialCode(1), '000001');
    assert.equal(formatCommercialCode(1_000_000), '1000000');
    assert.equal(nextCommercialCode([
      { empresaRepresentacaoId: 'tenant-a', codigoComercial: '000008' },
      { empresaRepresentacaoId: 'tenant-a', codigo: '000010' },
      { empresaRepresentacaoId: 'tenant-b', codigoComercial: '000099' },
      { id: 'technical-500', empresaRepresentacaoId: 'tenant-a' },
    ], 'tenant-a'), '000011');
  });

  it('keeps separate sequences per company and record type list', () => {
    const tenantAClients = [{ empresaRepresentacaoId: 'tenant-a', codigoComercial: '000004' }];
    const tenantARepresentadas = [{ empresaRepresentacaoId: 'tenant-a', codigoComercial: '000002' }];
    const tenantBClients = [{ empresaRepresentacaoId: 'tenant-b', codigoComercial: '000019' }];
    assert.equal(nextCommercialCode(tenantAClients, 'tenant-a'), '000005');
    assert.equal(nextCommercialCode(tenantARepresentadas, 'tenant-a'), '000003');
    assert.equal(nextCommercialCode(tenantBClients, 'tenant-b'), '000020');
    assert.equal(getNextCommercialSequence(tenantAClients, 'tenant-a', 10), 11);
  });

  it('formats CEP as text without dropping leading zeros and validates only eight digits', () => {
    assert.equal(formatCepInput('00123005'), '00123-005');
    assert.equal(formatCepInput('00123-00599'), '00123-005');
    assert.equal(formatCepInput('12a345'), '12345');
    assert.equal(hasValidCep('00123-005'), true);
    assert.equal(hasValidCep('00123005'), true);
    assert.equal(hasValidCep('12345'), false);
  });

  it('rejects an unscoped sequence and invalid codes', () => {
    assert.throws(() => getNextCommercialSequence([], 'all'), /Selecione uma empresa/);
    assert.throws(() => formatCommercialCode(0), /inteiro positivo/);
  });

  it('requires a specific company for system-admin creates in the all-companies view', () => {
    assert.throws(() => resolveCommercialCodeTenant({
      systemAdmin: true,
      activeEmpresaId: 'all',
      userEmpresaId: 'tenant-a',
    }), /Selecione uma empresa específica/);
    assert.equal(resolveCommercialCodeTenant({
      systemAdmin: true,
      activeEmpresaId: 'tenant-b',
      userEmpresaId: 'tenant-a',
    }), 'tenant-b');
    assert.equal(resolveCommercialCodeTenant({
      systemAdmin: false,
      activeEmpresaId: 'all',
      userEmpresaId: 'tenant-a',
    }), 'tenant-a');
  });

  it('uses valid stable record IDs and exposes the offline-create message', () => {
    const clientId = createCommercialRecordId('clientes');
    const representedId = createCommercialRecordId('representadas');
    assert.match(clientId, /^cli-[A-Za-z0-9_-]+$/);
    assert.match(representedId, /^rep-[A-Za-z0-9_-]+$/);
    assert.notEqual(clientId, representedId);
    assert.equal(COMMERCIAL_CREATE_OFFLINE_MESSAGE, 'É necessário estar conectado para cadastrar.');
    assert.match(COMMERCIAL_SEQUENCE_PREPARATION_MESSAGE, /preparada pela administração/);
  });

  it('creates a stable SHA-256 fingerprint without storing the customer payload', async () => {
    const first = await fingerprintCommercialRecord({ nomeFantasia: 'Fictícia', codigo: '000001' });
    const reordered = await fingerprintCommercialRecord({ codigo: '000001', nomeFantasia: 'Fictícia' });
    const changed = await fingerprintCommercialRecord({ codigo: '000001', nomeFantasia: 'Outra' });
    assert.match(first, /^[a-f0-9]{64}$/);
    assert.equal(first, reordered);
    assert.notEqual(first, changed);
  });
});
