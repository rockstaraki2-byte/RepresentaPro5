import test from 'node:test';
import assert from 'node:assert/strict';
import { Timestamp } from 'firebase/firestore';
import { removeUndefinedFields } from '../src/firestorePayload.mjs';

test('removes undefined fields while preserving Firestore Timestamps and Dates', () => {
  const timestamp = Timestamp.fromDate(new Date('2026-12-11T10:00:00.000Z'));
  const date = new Date('2026-12-11T11:00:00.000Z');
  const cleaned = removeUndefinedFields({
    timestamp,
    date,
    missing: undefined,
    nested: { keep: 'value', drop: undefined },
  });

  assert.equal(cleaned.timestamp, timestamp);
  assert.equal(cleaned.date, date);
  assert.equal('missing' in cleaned, false);
  assert.deepEqual(cleaned.nested, { keep: 'value' });
});
