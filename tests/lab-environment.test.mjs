import test from 'node:test';
import assert from 'node:assert/strict';
import { assertCnpjLookupAllowed, isRepresentaProLabEnvironment, runCnpjLookup } from '../src/labEnvironment.mjs';

test('lab marker and Vercel project name both identify the lab', () => {
  assert.equal(isRepresentaProLabEnvironment({ VITE_REPRESENTAPRO_ENVIRONMENT: 'lab' }), true);
  assert.equal(isRepresentaProLabEnvironment({ VERCEL_PROJECT_NAME: 'representapro-lab' }), true);
  assert.equal(isRepresentaProLabEnvironment({ VERCEL_GIT_COMMIT_REF: 'lab' }), false);
});

test('CNPJ lookup fails before any provider fetch in laboratory runtimes', () => {
  assert.throws(() => assertCnpjLookupAllowed({ VITE_REPRESENTAPRO_ENVIRONMENT: 'lab' }), /desativada no laboratório/);
  assert.throws(() => assertCnpjLookupAllowed({ VERCEL_PROJECT_NAME: 'representapro-lab' }), /desativada no laboratório/);
  assert.doesNotThrow(() => assertCnpjLookupAllowed({ VERCEL_PROJECT_NAME: 'representa-pro5' }));
});

test('CNPJ lookup wrapper never invokes a provider in the lab', async () => {
  let requested = false;
  await assert.rejects(runCnpjLookup({ VITE_REPRESENTAPRO_ENVIRONMENT: 'lab' }, async () => {
    requested = true;
  }), /desativada no laboratório/);
  assert.equal(requested, false);
});
