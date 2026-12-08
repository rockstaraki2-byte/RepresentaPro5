import assert from 'node:assert/strict';
import test from 'node:test';
import { getUserPermissions } from '../src/utils';
import type { Usuario } from '../src/types';

test('product editing is disabled when product viewing is denied', () => {
  const user = {
    role: 'Representante',
    permissoes: { verProdutos: false, editarProdutos: true },
  } as Usuario;

  const permissions = getUserPermissions(user);
  assert.equal(permissions.verProdutos, false);
  assert.equal(permissions.editarProdutos, false);
});

test('product editing remains available only when both permissions are enabled', () => {
  const user = {
    role: 'Representante',
    permissoes: { verProdutos: true, editarProdutos: true },
  } as Usuario;

  const permissions = getUserPermissions(user);
  assert.equal(permissions.verProdutos, true);
  assert.equal(permissions.editarProdutos, true);
});
