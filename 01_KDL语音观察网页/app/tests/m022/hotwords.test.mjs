import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseHotwordDictionary } from '../../config/asr-hotwords.mjs';
import { asrConfiguration, DOUBAO_MODEL, DOUBAO_RESOURCE_ID } from '../../config/asr.mjs';
import { KEY, TOKEN } from '../m013/helpers.mjs';

const executableEnv = { KDL_ASR_ENABLE: '1', KDL_ASR_API_KEY: KEY, KDL_ASR_CLIENT_TOKEN: TOKEN,
  KDL_ASR_PROVIDER: 'doubao', KDL_ASR_MODEL: DOUBAO_MODEL,
  KDL_DOUBAO_API_KEY: KEY, KDL_DOUBAO_BOOSTING_TABLE_ID: 'kdl-sports-v2',
  KDL_ASR_AUDIO_MODE: 'wav', KDL_ASR_FFMPEG: process.env.KDL_ASR_FFMPEG,
  KDL_ASR_FFPROBE: process.env.KDL_ASR_FFPROBE };

test('bundled KDL dictionary is validated for the Doubao 2.0 resource', () => {
  const configuration = asrConfiguration(executableEnv);
  assert.equal(configuration.ready, true);
  assert.equal(configuration.model, DOUBAO_MODEL);
  assert.equal(configuration.hotwords.enabled, true);
  assert.equal(configuration.hotwords.version, '2026-09-17.8');
  assert.equal(configuration.hotwords.count, 339);
  assert.equal(configuration.hotwords.vocabulary.KDL, 7);
  assert.equal(configuration.hotwords.vocabulary['掷界外球'], 6);
  assert.equal(configuration.hotwords.vocabulary['三步上篮'], 6);
  assert.equal(configuration.hotwords.vocabulary['挡拆'], 6);
  assert.equal(configuration.hotwords.vocabulary['传球'], 4);
  assert.equal(configuration.hotwords.vocabulary['红一号'], 10);
  assert.equal(configuration.hotwords.vocabulary['青十号'], 10);
  assert.equal(configuration.hotwords.vocabulary['紫二十号'], 10);
  assert.equal(configuration.hotwords.vocabulary['红一'], 10);
  assert.equal(configuration.hotwords.vocabulary['青十'], 10);
  assert.equal(configuration.hotwords.vocabulary['紫二十'], 10);
  assert.equal(configuration.hotwords.vocabulary['红1号'], undefined);
  assert.equal(configuration.hotwords.remoteId, 'kdl-sports-v2');
});

test('Doubao is the default provider and Aliyun requires an explicit fallback selection', () => {
  const { KDL_ASR_PROVIDER, ...withoutProvider } = executableEnv;
  const defaultConfiguration = asrConfiguration(withoutProvider);
  assert.equal(defaultConfiguration.ready, true);
  assert.equal(defaultConfiguration.provider, 'doubao');
  const aliyun = asrConfiguration({ ...withoutProvider, KDL_ASR_PROVIDER: 'aliyun',
    KDL_ASR_MODEL: 'qwen-audio-3.0-asr-flash', KDL_ASR_AUDIO_MODE: 'direct',
    KDL_ASR_HOTWORDS_ENABLE: '0' });
  assert.equal(aliyun.ready, true);
  assert.equal(aliyun.provider, 'aliyun');
});

test('dictionary can be explicitly disabled for a clean baseline comparison', () => {
  const configuration = asrConfiguration({ ...executableEnv, KDL_ASR_HOTWORDS_ENABLE: '0' });
  assert.equal(configuration.ready, true);
  assert.equal(configuration.hotwords.enabled, false);
  assert.equal(configuration.hotwords.count, 0);
});

test('wrong model, bad dictionary and relative override fail closed', () => {
  assert.equal(asrConfiguration({ ...executableEnv, KDL_ASR_MODEL: 'fun-asr-flash-2026-06-15' }).code,
    'CONFIGURATION_INVALID');
  assert.equal(asrConfiguration({ ...executableEnv, KDL_ASR_HOTWORDS_FILE: 'relative.json' }).code,
    'HOTWORDS_INVALID');
  const directory = mkdtempSync(join(tmpdir(), 'm022-hotwords-'));
  const path = join(directory, 'bad.json');
  try {
    writeFileSync(path, JSON.stringify({ version: '2026-09-17.1', model: DOUBAO_RESOURCE_ID,
      hotwords: { '': 4, KDL: 99 } }));
    assert.equal(asrConfiguration({ ...executableEnv, KDL_ASR_HOTWORDS_FILE: path }).code, 'HOTWORDS_INVALID');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('enabled Doubao hotwords require a platform boosting table id', () => {
  assert.equal(asrConfiguration({ ...executableEnv, KDL_DOUBAO_BOOSTING_TABLE_ID: '' }).code,
    'HOTWORDS_REMOTE_NOT_READY');
});

test('dictionary schema enforces version, model, weights and limits', () => {
  assert.throws(() => parseHotwordDictionary({ version: '1', model: DOUBAO_RESOURCE_ID, hotwords: { KDL: 4 } }, DOUBAO_RESOURCE_ID));
  assert.throws(() => parseHotwordDictionary({ version: '2026-09-17.1', model: 'other', hotwords: { KDL: 4 } }, DOUBAO_RESOURCE_ID));
  assert.throws(() => parseHotwordDictionary({ version: '2026-09-17.1', model: DOUBAO_RESOURCE_ID, hotwords: {} }, DOUBAO_RESOURCE_ID));
  assert.throws(() => parseHotwordDictionary({ version: '2026-09-17.1', model: DOUBAO_RESOURCE_ID, hotwords: { KDL: 11 } }, DOUBAO_RESOURCE_ID));
});
