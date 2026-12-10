import test from 'node:test';
import assert from 'node:assert/strict';
import { syncAuthenticatedProfileId } from '../src/userProfileSync.mjs';

test('persists the authenticated UID when a UID-keyed profile has a stale id', async () => {
  const uid = 'authenticated-user-uid';
  const storedProfile = { id: 'user@example.test', email: 'user@example.test', role: 'Vendedor' };
  const writes = [];

  const result = await syncAuthenticatedProfileId(uid, storedProfile, async (patch) => {
    writes.push(patch);
  });

  assert.deepEqual(writes, [{ id: uid }]);
  assert.deepEqual(result, { ...storedProfile, id: uid });
  assert.equal(storedProfile.id, 'user@example.test');
});

test('does not write when the profile id already matches the authenticated UID', async () => {
  const profile = { id: 'authenticated-user-uid', email: 'user@example.test' };
  let writeCount = 0;

  const result = await syncAuthenticatedProfileId(profile.id, profile, async () => {
    writeCount += 1;
  });

  assert.equal(result, profile);
  assert.equal(writeCount, 0);
});

test('does not report a successful repair when the Firestore write fails', async () => {
  const expectedError = new Error('simulated write failure');

  await assert.rejects(
    syncAuthenticatedProfileId('authenticated-user-uid', { id: 'stale-id' }, async () => {
      throw expectedError;
    }),
    expectedError,
  );
});
