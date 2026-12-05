import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openM024Authorization, validateM024Authorization } from '../../backend/m024-authorization.mjs';

const metadata = { sourceSha256: 'a'.repeat(64), durationMs: 1000 };
async function fixture(maxCalls = 3) {
  const directory = await mkdtemp(join(tmpdir(), 'm024-quota-')), start = Date.now();
  let current = start;
  const policy = { version: 'kdl.m024.authorization.v1', authorized: true, batchId: randomUUID(),
    scope: 'fictional-deployment-validation', maxCalls, maxDurationMs: 25000,
    issuedAt: new Date(start).toISOString(), expiresAt: new Date(start + 3600000).toISOString() };
  await writeFile(join(directory, 'authorization.json'), JSON.stringify(policy));
  return { directory, policy, now: () => current, expire: () => { current += 3600001; } };
}
test('restarts retain consumed slots, old tickets cannot be replayed, failures have no refund', async () => {
  const f = await fixture(2), first = openM024Authorization(f.directory, f), ticket = randomUUID();
  first.allow(ticket, metadata); assert.equal(first.remaining(), 1);
  const before = await readFile(join(f.directory, 'dispatch/1.json'));
  const second = openM024Authorization(f.directory, f);
  assert.equal(second.remaining(), 1); assert.throws(() => second.allow(ticket, metadata));
  second.allow(randomUUID(), metadata); assert.equal(first.remaining(), 0);
  assert.throws(() => first.allow(randomUUID(), metadata));
  assert.deepEqual(await readFile(join(f.directory, 'dispatch/1.json')), before);
});
test('same live request is idempotent, conflicting identity is rejected', async () => {
  const f = await fixture(), runtime = openM024Authorization(f.directory, f), ticket = randomUUID();
  runtime.allow(ticket, metadata); runtime.allow(ticket, metadata); assert.equal(runtime.remaining(), 2);
  assert.throws(() => runtime.allow(ticket, { ...metadata, durationMs: 2000 }));
});
test('expiry stops submission and restart without renewing original grant', async () => {
  const f = await fixture(), runtime = openM024Authorization(f.directory, f); f.expire();
  assert.equal(runtime.remaining(), 0); assert.throws(() => runtime.allow(randomUUID(), metadata));
  assert.throws(() => openM024Authorization(f.directory, f));
});
test('corrupt or missing reservations fail closed', async () => {
  const f = await fixture(), runtime = openM024Authorization(f.directory, f);
  runtime.allow(randomUUID(), metadata);
  await writeFile(join(f.directory, 'dispatch/3.json'), '{}');
  assert.throws(() => runtime.remaining()); assert.throws(() => openM024Authorization(f.directory, f));
});
test('manifest rejects expanded scope, ambiguous unlimited quota and overlong lifetime', async () => {
  const f = await fixture();
  for (const patch of [{ scope: 'real-classrooms' }, { maxCalls: 0 }, { maxCalls: 201 }, { authorized: false },
    { maxCalls: null }, { unlimited: true }, { maxCalls: null, unlimited: 'true' },
    { expiresAt: new Date(Date.now() + 8 * 86400000).toISOString() }, { issuedAt: 'bad' }])
    assert.throws(() => validateM024Authorization({ ...f.policy, ...patch }));
});

test('explicit unlimited upgrade keeps existing dispatches, exceeds 200, survives restart and still expires', async () => {
  const f = await fixture(2), first = openM024Authorization(f.directory, f), ticket = randomUUID();
  first.allow(ticket, metadata);
  const before = await readFile(join(f.directory, 'dispatch/1.json'));
  await writeFile(join(f.directory, 'authorization.json'), JSON.stringify({ ...f.policy, maxCalls: null, unlimited: true }));
  const unlimited = openM024Authorization(f.directory, f);
  assert.equal(unlimited.unlimited, true); assert.equal(unlimited.remaining(), Infinity);
  assert.throws(() => unlimited.allow(ticket, metadata));
  for (let index = 1; index < 205; index++) unlimited.allow(randomUUID(), metadata);
  const restarted = openM024Authorization(f.directory, f);
  assert.equal(restarted.remaining(), Infinity);
  assert.deepEqual(await readFile(join(f.directory, 'dispatch/1.json')), before);
  assert.ok(await readFile(join(f.directory, 'dispatch/205.json')));
  f.expire(); assert.equal(restarted.remaining(), 0);
  assert.throws(() => restarted.allow(randomUUID(), metadata));
  assert.throws(() => openM024Authorization(f.directory, f));
});
test('invalid audio metadata cannot consume quota', async () => {
  const f = await fixture(), runtime = openM024Authorization(f.directory, f);
  for (const patch of [{ durationMs: 799 }, { durationMs: 25001 }, { sourceSha256: 'wrong' }])
    assert.throws(() => runtime.allow(randomUUID(), { ...metadata, ...patch }));
  assert.equal(runtime.remaining(), 3);
});

test('team renewal preserves numbered old dispatches and only admits calls in the new seven-day batch', async () => {
  const f = await fixture(2), old = { ...f.policy, scope: 'kdl-team-classroom-trial', unlimited: true, maxCalls: null };
  await writeFile(join(f.directory, 'authorization.json'), JSON.stringify(old));
  const first = openM024Authorization(f.directory, { ...f, allowTeam: true });
  first.allow(randomUUID(), metadata);
  const before = await readFile(join(f.directory, 'dispatch/1.json'));
  const issuedAt = new Date(Date.parse(old.expiresAt) + 1000).toISOString();
  const renewed = { ...old, batchId: randomUUID(), issuedAt,
    expiresAt: new Date(Date.parse(issuedAt) + 7 * 86400000).toISOString(),
    previousBatches: [{ batchId: old.batchId, issuedAt: old.issuedAt, expiresAt: old.expiresAt }] };
  await writeFile(join(f.directory, 'authorization.json'), JSON.stringify(renewed));
  let current = Date.parse(issuedAt) + 1000;
  const options = { now: () => current, allowTeam: true };
  const second = openM024Authorization(f.directory, options);
  assert.equal(second.remaining(), Infinity);
  second.allow(randomUUID(), metadata);
  assert.equal(JSON.parse(await readFile(join(f.directory, 'dispatch/2.json'))).batchId, renewed.batchId);
  assert.deepEqual(await readFile(join(f.directory, 'dispatch/1.json')), before);
  assert.equal(openM024Authorization(f.directory, options).remaining(), Infinity);
  current = Date.parse(renewed.expiresAt);
  assert.equal(second.remaining(), 0);
  assert.throws(() => second.allow(randomUUID(), metadata));
  for (const previousBatches of [
    [{ ...renewed.previousBatches[0], expiresAt: renewed.expiresAt }],
    [{ ...renewed.previousBatches[0], batchId: renewed.batchId }],
    [{ ...renewed.previousBatches[0], extra: true }],
  ]) assert.throws(() => validateM024Authorization({ ...renewed, previousBatches }, Date.parse(issuedAt) + 1000, { allowTeam: true }));
});
