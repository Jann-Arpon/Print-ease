import test from 'node:test';
import assert from 'node:assert/strict';
import { hashAdminPassword, verifyAdminPassword } from '../src/admin-auth.js';

test('admin passwords are salted and verify without storing plaintext', async () => {
  const password = 'correct horse battery staple';
  const firstHash = await hashAdminPassword(password);
  const secondHash = await hashAdminPassword(password);

  assert.notEqual(firstHash, password);
  assert.notEqual(firstHash, secondHash);
  assert.equal(await verifyAdminPassword(password, firstHash), true);
  assert.equal(await verifyAdminPassword('incorrect password', firstHash), false);
});

test('malformed admin password hashes are rejected', async () => {
  assert.equal(await verifyAdminPassword('password', 'not-a-valid-hash'), false);
});
