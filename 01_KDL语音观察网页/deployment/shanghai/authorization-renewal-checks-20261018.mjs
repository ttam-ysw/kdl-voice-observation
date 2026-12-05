import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';

const { validateM024Authorization: validate, openM024Authorization: open } = await import(
  pathToFileURL(join(process.argv[2], 'backend/m024-authorization.mjs')));
const issued = Date.parse('2026-10-18T12:00:00.000Z');
const expiry = Date.parse('2026-10-29T15:59:59.000Z');
const policy = { version: 'kdl.m024.authorization.v1', authorized: true, batchId: randomUUID(),
  scope: 'kdl-team-classroom-trial', unlimited: true, maxCalls: null, maxDurationMs: 25000,
  issuedAt: new Date(issued).toISOString(), expiresAt: new Date(expiry).toISOString() };
const options = { allowTeam: true };
let checks = 0;
validate(policy, issued, options); checks++;
assert.throws(() => validate(policy, issued)); checks++;
assert.throws(() => validate({ ...policy, scope: 'fictional-deployment-validation' }, issued, options)); checks++;
assert.throws(() => validate({ ...policy, expiresAt: new Date(issued + 32 * 86400000).toISOString() }, issued, options)); checks++;
assert.throws(() => validate({ ...policy, maxCalls: 200 }, issued, options)); checks++;
assert.throws(() => validate({ ...policy, issuedAt: new Date(issued + 1).toISOString() }, issued, options)); checks++;
const dir = await mkdtemp(join(tmpdir(), 'kdl-renewal-test-'));
let now = issued;
const runtimeOptions = { allowTeam: true, now: () => now };
const old = { ...policy, batchId: randomUUID(), issuedAt: '2026-09-28T13:18:41.264Z', expiresAt: '2026-10-05T13:18:41.264Z' };
now = Date.parse(old.issuedAt) + 1000;
await writeFile(join(dir, 'authorization.json'), JSON.stringify(old));
const meta = { sourceSha256: 'a'.repeat(64), durationMs: 1000 };
const oldTicket = randomUUID();
open(dir, runtimeOptions).allow(oldTicket, meta);
const bytes = await readFile(join(dir, 'dispatch/1.json'));
const renewed = { ...policy, previousBatches: [{ batchId: old.batchId, issuedAt: old.issuedAt, expiresAt: old.expiresAt }] };
await writeFile(join(dir, 'authorization.json'), JSON.stringify(renewed));
now = issued;
const grant = open(dir, runtimeOptions);
assert.equal(grant.remaining(), Infinity); assert.deepEqual(await readFile(join(dir, 'dispatch/1.json')), bytes); checks++;
grant.allow(randomUUID(), meta); assert.equal(JSON.parse(await readFile(join(dir, 'dispatch/2.json'))).batchId, policy.batchId); checks++;
assert.equal(open(dir, runtimeOptions).remaining(), Infinity); assert.throws(() => open(dir, runtimeOptions).allow(oldTicket, meta)); checks++;
now = expiry - 1; assert.equal(grant.remaining(), Infinity); checks++;
now = expiry; assert.equal(grant.remaining(), 0); assert.throws(() => grant.allow(randomUUID(), meta)); assert.equal(open(dir, runtimeOptions).remaining(), 0); checks++;
const nextIssued = expiry + 1000;
const later = { ...policy, batchId: randomUUID(), issuedAt: new Date(nextIssued).toISOString(), expiresAt: new Date(nextIssued + 86400000).toISOString(),
  previousBatches: [...renewed.previousBatches, { batchId: policy.batchId, issuedAt: policy.issuedAt, expiresAt: policy.expiresAt }] };
validate(later, nextIssued, options);
assert.throws(() => validate({ ...later, previousBatches: [{ ...later.previousBatches[1], expiresAt: later.expiresAt }] }, nextIssued, options)); checks++;
console.log(`AUTHORIZATION_CHECKS_PASSED=${checks}`);
