import test from 'node:test';
import assert from 'node:assert/strict';
import { sortOrdersNewestFirst } from '../src/orderListLogic.mjs';

test('orders by creation time descending regardless of emission date', () => {
  const orders = [
    { id: 'older-created', criadoEm: '2026-12-09T10:00:00.000Z', dataPedido: '2026-12-11' },
    { id: 'newer-created', criadoEm: '2026-12-10T10:00:00.000Z', dataPedido: '2026-12-01' },
  ];
  assert.deepEqual(sortOrdersNewestFirst(orders).map((order) => order.id), ['newer-created', 'older-created']);
});

test('legacy orders use dataPedido as fallback and keep a deterministic tie order', () => {
  const orders = [
    { id: 'legacy-a', dataPedido: '2026-12-10' },
    { id: 'legacy-c', dataPedido: '2026-12-11' },
    { id: 'legacy-b', dataPedido: '2026-12-10' },
    { id: 'dated-newer', criadoEm: '2026-12-12T01:00:00.000Z', dataPedido: '2020-01-01' },
  ];
  assert.deepEqual(sortOrdersNewestFirst(orders).map((order) => order.id), [
    'dated-newer', 'legacy-c', 'legacy-b', 'legacy-a',
  ]);
});

test('supports Firestore Timestamp-like values', () => {
  const orders = [
    { id: 'older', criadoEm: { toMillis: () => 1000 }, dataPedido: '2026-12-11' },
    { id: 'newer', criadoEm: { toDate: () => new Date(2000) }, dataPedido: '2026-12-01' },
  ];
  assert.deepEqual(sortOrdersNewestFirst(orders).map((order) => order.id), ['newer', 'older']);
});
