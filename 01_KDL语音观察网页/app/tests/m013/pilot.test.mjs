import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { pilot, claimRun, checkBudget } from '../../scripts/run-m013-pilot.mjs';
const hasPrivateSamples = existsSync(new URL('../../.m013-private/pilot-20260909/manifest.json', import.meta.url));

test('exclusive durable marker prevents concurrent and later reruns', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'm013-marker-'));
  const marker = pathToFileURL(join(dir, 'started.json'));
  const outcomes = await Promise.allSettled([claimRun(marker), claimRun(marker)]);
  assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1);
  await assert.rejects(claimRun(marker), { code: 'EEXIST' });
});
test('real loopback pilot submits only three prepared samples, and cannot rerun', { skip: !hasPrivateSamples }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'm013-pilot-mock-'));
  const runFolder = pathToFileURL(dir + '/');
  let calls = 0;
  const dependencies = { transcribe: async () => { calls++; return { text: '虚构离线测试', providerRequestId: 'mock' }; } };
  const result = await pilot({ dependencies, runFolder });
  assert.equal(result.status, 'PILOT_COMPLETED'); assert.equal(calls, 3);
  await assert.rejects(pilot({ dependencies, runFolder }), { code: 'EEXIST' });
  assert.equal(calls, 3);
  const saved = JSON.parse(await readFile(new URL('results.json', runFolder)));
  assert.equal(saved.live, false);
  assert.equal(saved.results.length, 3);
});
test('first provider failure stops the batch without retries', { skip: !hasPrivateSamples }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'm013-pilot-failure-'));
  let calls = 0;
  const result = await pilot({ runFolder: pathToFileURL(dir + '/'), dependencies: {
    transcribe: async () => { calls++; throw Error('secret-must-not-be-logged'); },
  } });
  assert.equal(result.status, 'PILOT_STOPPED'); assert.equal(calls, 1);
});
test('request count and duration budget fail closed', () => {
  assert.throws(() => checkBudget([]), /PILOT_LIMIT/);
  assert.throws(() => checkBudget(Array.from({ length: 4 }, () => ({ audioEvidence: { measuredDurationMs: 1000 } }))), /PILOT_LIMIT/);
  assert.throws(() => checkBudget(Array.from({ length: 3 }, () => ({ audioEvidence: { measuredDurationMs: 25000 } }))), /PILOT_LIMIT/);
});
