import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { requireFormatAuthorization, formatPilot, FORMAT_BATCH_HASH } from '../../scripts/run-m013-format-pilot.mjs';

const available = existsSync(new URL('../../.m013-private/format-pilot-20260909/manifest.json', import.meta.url));
const scratch = async () => pathToFileURL((await mkdtemp(join(tmpdir(), 'm013-format-mock-'))) + '/');

test('additional batch authorization is required and bound to exact samples and limits', async () => {
  const folder = await scratch();
  await assert.rejects(requireFormatAuthorization(folder), /FORMAT_AUTHORIZATION_REQUIRED/);
  const valid = { approved: true, batchHash: FORMAT_BATCH_HASH, maximumRequests: 3, maximumSeconds: 20,
    maximumCny: 0.01, region: 'cn-beijing', automaticRetry: false };
  for (const patch of [{ approved: false }, { batchHash: 'old-pilot' }, { maximumRequests: 4 },
    { maximumSeconds: 30 }, { maximumCny: 20 }, { region: 'us-east-1' }, { automaticRetry: true }]) {
    await writeFile(new URL('authorization.json', folder), JSON.stringify({ ...valid, ...patch }));
    await assert.rejects(requireFormatAuthorization(folder), /FORMAT_AUTHORIZATION_REQUIRED/);
  }
  await writeFile(new URL('authorization.json', folder), JSON.stringify(valid));
  await requireFormatAuthorization(folder);
});
test('format batch sends three different containers through loopback once; rerun blocked', { skip: !available }, async () => {
  const runFolder = await scratch();
  const formats = [];
  const dependencies = { transcribe: async audio => {
    formats.push(audio.format); return { text: '虚构格式测试', providerRequestId: `mock-${formats.length}` };
  } };
  const result = await formatPilot({ dependencies, runFolder });
  assert.equal(result.status, 'FORMAT_PILOT_COMPLETED');
  assert.deepEqual(formats, ['mp4', 'webm', 'ogg']);
  await assert.rejects(formatPilot({ dependencies, runFolder }), { code: 'EEXIST' });
  assert.equal(formats.length, 3);
});
test('format batch stops on first failure without format fallback or retry', { skip: !available }, async () => {
  const runFolder = await scratch(); let calls = 0;
  const result = await formatPilot({ runFolder, dependencies: { transcribe: async () => {
    calls++; throw Error('untrusted-upstream-error');
  } } });
  assert.equal(result.status, 'FORMAT_PILOT_STOPPED'); assert.equal(calls, 1);
});
