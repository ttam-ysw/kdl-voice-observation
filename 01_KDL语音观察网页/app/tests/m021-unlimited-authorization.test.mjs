import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openM021UnlimitedAuthorization } from '../backend/m021-unlimited-authorization.mjs';
const metadata = { sourceSha256: 'a'.repeat(64), durationMs: 1000 };
const grant = { version: 'm021-unlimited-v1', authorized: true, maxCalls: null, maxCostCny: null,
  maxDurationMs: 25000, scope: 'new-fictional-session-only', userAuthorization: '两百条用完了，我直接开启不限量测试。允许授权' };
function fixture(t) {
  const directory = mkdtempSync(resolve(tmpdir(), 'kdl-unlimited-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(resolve(directory, 'authorization.json'), JSON.stringify(grant)); return directory;
}
test('unlimited batch exceeds 200 calls, audits each and survives restart', t => {
  const directory = fixture(t), auth = openM021UnlimitedAuthorization(directory);
  for (let i = 0; i < 205; i++) auth.allow(randomUUID(), metadata);
  const restarted = openM021UnlimitedAuthorization(directory);
  restarted.allow(randomUUID(), metadata);
  assert.equal(readdirSync(resolve(directory, 'dispatch')).length, 206);
  assert.equal(restarted.remaining(), Infinity);
});
test('same request is idempotent only within owning process; conflict and replay rejected', t => {
  const directory = fixture(t), auth = openM021UnlimitedAuthorization(directory), ticket = randomUUID();
  auth.allow(ticket, metadata); auth.allow(ticket, metadata);
  assert.equal(readdirSync(resolve(directory, 'dispatch')).length, 1);
  assert.throws(() => auth.allow(ticket, { ...metadata, durationMs: 2000 }));
  assert.throws(() => openM021UnlimitedAuthorization(directory).allow(ticket, metadata));
});
test('invalid metadata and missing explicit authorization are rejected', t => {
  const directory = fixture(t), auth = openM021UnlimitedAuthorization(directory);
  for (const value of [799, 25001, NaN]) assert.throws(() => auth.allow(randomUUID(), { ...metadata, durationMs: value }));
  assert.throws(() => auth.allow('../escape', metadata));
  assert.equal(readdirSync(resolve(directory, 'dispatch')).length, 0);
  writeFileSync(resolve(directory, 'authorization.json'), JSON.stringify({ ...grant, authorized: false }));
  assert.throws(() => openM021UnlimitedAuthorization(directory));
});
