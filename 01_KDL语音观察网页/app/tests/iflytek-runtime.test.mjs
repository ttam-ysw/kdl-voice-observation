import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openIflytekRuntime } from '../backend/core/iflytek-runtime.mjs';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'kdl-iflytek-config-')), publicDirectory = join(directory, 'public');
  await mkdir(publicDirectory);
  const keyFiles = Object.fromEntries(['appId', 'apiKey', 'apiSecret'].map(name => [name, join(directory, name + '.txt')]));
  for (const [name, path] of Object.entries(keyFiles)) await writeFile(path, 'fictional_' + name + '_123456789');
  const value = { schema: 'kdl.iflytek.configuration.v1', keyFiles,
    authorization: { id: 'fictional-config', approvalRef: 'fixture-no-cloud', expiresAt: '2030-01-01T00:00:00Z', maxAudioMs: 60000, maxVoiceprintRequests: 8 },
    voiceprints: { enabled: true, matchThreshold: 0.85, matchMargin: 0.1, allowStitchedSamples: false } };
  const path = join(directory, 'runtime.json'), env = { KDL_IFLYTEK: '1', KDL_IFLYTEK_CONFIG: path };
  const options = { directory, publicDirectory, check: true, now: () => Date.parse('2026-10-24T00:00:00Z') };
  const save = () => writeFile(path, JSON.stringify(value)); await save();
  return { directory, publicDirectory, value, path, env, options, save };
}
test('disabled Iflytek runtime never reads a credential/configuration file', async () => {
  const result = await openIflytekRuntime({ KDL_IFLYTEK: '0', KDL_IFLYTEK_CONFIG: 'missing-secret-file' }, { directory: 'missing', publicDirectory: 'missing' });
  assert.equal(result.provider, undefined); assert.equal(result.status.enabled, false);
});
test('read-only check accepts separate private files and returns no key/feature data or live provider', async () => {
  const f = await fixture(), result = await openIflytekRuntime(f.env, f.options);
  assert.equal(result.provider, undefined); assert.equal(result.status.available, true); assert.equal(result.status.voiceprintAvailable, true);
  assert.equal(JSON.stringify(result).includes('fictional_api'), false);
});
test('runtime rejects expired grants, missing limits and unknown options before activation', async () => {
  const f = await fixture(); f.value.authorization.expiresAt = '2020-01-01T00:00:00Z'; await f.save();
  await assert.rejects(openIflytekRuntime(f.env, f.options), { code: 'IFLYTEK_CONFIGURATION_INVALID' });
  f.value.authorization.expiresAt = '2030-01-01T00:00:00Z'; f.value.authorization.maxAudioMs = 0; await f.save();
  await assert.rejects(openIflytekRuntime(f.env, f.options), { code: 'IFLYTEK_CONFIGURATION_INVALID' });
  f.value.authorization.maxAudioMs = 60000; f.value.voiceprints.automaticRetry = true; await f.save();
  await assert.rejects(openIflytekRuntime(f.env, f.options), { code: 'IFLYTEK_CONFIGURATION_INVALID' });
});
test('runtime rejects publicly served credential files without returning their content', async () => {
  const f = await fixture(); f.value.keyFiles.apiSecret = join(f.publicDirectory, 'secret.txt');
  await writeFile(f.value.keyFiles.apiSecret, 'fictional_private_secret'); await f.save();
  await assert.rejects(openIflytekRuntime(f.env, f.options), error => error.code === 'IFLYTEK_CREDENTIALS_INVALID' && !JSON.stringify(error).includes('fictional_private_secret'));
});
