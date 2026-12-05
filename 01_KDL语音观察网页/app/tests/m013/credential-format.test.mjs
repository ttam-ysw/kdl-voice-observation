import test from 'node:test';
import assert from 'node:assert/strict';
import { asrConfiguration } from '../../config/asr.mjs';

const base = { KDL_ASR_ENABLE: '1', KDL_ASR_PROVIDER: 'aliyun',
  KDL_ASR_API_KEY: 'synthetic-key-0123456789',
  KDL_ASR_CLIENT_TOKEN: 'synthetic-local-token-01234567890123456789',
  KDL_ASR_FFMPEG: process.execPath, KDL_ASR_FFPROBE: process.execPath };

test('extended Bearer characters and terminal padding pass without changing the synthetic key', () => {
  for (const key of ['synthetic.AZaz09-_~+/==', 'synthetic-key-0123456789', 'a'.repeat(256)]) {
    const config = asrConfiguration({ ...base, KDL_ASR_API_KEY: key });
    assert.equal(config.ready, true);
    assert.equal(config.apiKey, key);
  }
});
test('header injection, whitespace, quotes, masking, non-ASCII, misplaced padding and size limits fail', () => {
  for (const key of ['', 'a'.repeat(19), 'a'.repeat(257), base.KDL_ASR_API_KEY + '\n',
    base.KDL_ASR_API_KEY + '\r', base.KDL_ASR_API_KEY + '\r\nX-Test: injected',
    'synthetic key 0123456789', 'synthetic\tkey0123456789', 'synthetic"key0123456789',
    'synthetic*key0123456789', 'synthetic…key0123456789', 'synthetic=key0123456789',
    'synthetic:key0123456789', 'synthetic-key0123456789\0']) {
    assert.equal(asrConfiguration({ ...base, KDL_ASR_API_KEY: key }).code, 'CREDENTIALS_NOT_READY');
  }
});
test('local token remains strict and CR/LF-safe; equal credentials and disabled calls stay blocked', () => {
  for (const token of [base.KDL_ASR_CLIENT_TOKEN + '\n', base.KDL_ASR_CLIENT_TOKEN + '.', 'a'.repeat(31)]) {
    assert.equal(asrConfiguration({ ...base, KDL_ASR_CLIENT_TOKEN: token }).code, 'CREDENTIALS_NOT_READY');
  }
  assert.equal(asrConfiguration({ ...base, KDL_ASR_API_KEY: base.KDL_ASR_CLIENT_TOKEN }).code, 'CREDENTIALS_NOT_READY');
  assert.equal(asrConfiguration({ ...base, KDL_ASR_ENABLE: '0' }).code, 'ASR_DISABLED');
});
