import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveLeadConversionClient } from '../src/leadConversionLogic.mjs';

const lead = { id: 'lead-1', empresaRepresentacaoId: 'tenant-a' };
const candidate = {
  id: 'draft-client',
  nomeFantasia: 'Cliente do lead',
  empresaRepresentacaoId: 'tenant-a',
};

describe('idempotent lead conversion', () => {
  it('prepares a new customer linked to the lead and its tenant', () => {
    assert.deepEqual(resolveLeadConversionClient(null, lead, candidate), {
      ...candidate,
      id: lead.id,
      empresaRepresentacaoId: lead.empresaRepresentacaoId,
      leadOrigemId: lead.id,
    });
  });

  it('reuses a legacy linked customer without filling a commercial code', () => {
    const legacyClient = {
      id: lead.id,
      nomeFantasia: 'Cliente do lead',
      cnpj: '00000000000000',
      empresaRepresentacaoId: lead.empresaRepresentacaoId,
      leadOrigemId: lead.id,
    };

    const result = resolveLeadConversionClient(legacyClient, lead, candidate);

    assert.strictEqual(result, legacyClient);
    assert.equal('codigoComercial' in result, false);
  });

  it('rejects an existing customer linked to another lead or tenant', () => {
    assert.throws(() => resolveLeadConversionClient({
      id: lead.id,
      leadOrigemId: 'other-lead',
      empresaRepresentacaoId: lead.empresaRepresentacaoId,
    }, lead, candidate), /cliente diferente vinculado/);

    assert.throws(() => resolveLeadConversionClient({
      id: lead.id,
      leadOrigemId: lead.id,
      empresaRepresentacaoId: 'tenant-b',
    }, lead, candidate), /cliente diferente vinculado/);
  });
});
