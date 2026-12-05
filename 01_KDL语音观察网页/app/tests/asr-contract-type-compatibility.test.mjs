import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import * as current from '../backend/asr/contract.mjs';
import { ASR_LIMITS } from '../config/asr.mjs';

const baselineSha256 = '34f64a4c73fcdbf37ffdf98594b950dd0373248f126611f56778ab55e3acfb5a';
const baselineSource = process.env.KDL_ASR_PRE_TYPES_SOURCE;
const baselineRequired = { skip: !baselineSource && 'Set KDL_ASR_PRE_TYPES_SOURCE to the verified pre-types ASR contract source.' };

async function baseline() {
  const bytes = readFileSync(baselineSource);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), baselineSha256);
  const source = bytes.toString('utf8'), relativeImport = "'../../config/asr.mjs'";
  assert.equal(source.split(relativeImport).length, 2);
  const resolved = source.replace(relativeImport, JSON.stringify(new URL('../config/asr.mjs', import.meta.url).href));
  return import('data:text/javascript;base64,' + Buffer.from(resolved).toString('base64'));
}

function errorShape(error) {
  return { name: error.name, message: error.message, code: error.code, status: error.status, outcome: error.outcome };
}
function outcome(operation) {
  try { return { ok: true, value: operation() }; }
  catch (error) { return { ok: false, error: errorShape(error) }; }
}
function metadata() {
  return {
    version: 'kdl.asr.v1', instanceId: 'fictional-instance', sessionId: 'fictional-session', draftId: 'fictional-draft',
    sourceAttemptId: 'fictional-attempt', asrJobId: 'fictional-job', retryNumber: 0, expectedAsrGeneration: 1,
    sourceSha256: current.sha256(Buffer.alloc(128)), mimeType: 'audio/webm;codecs=opus', durationMs: 1550, byteLength: 128,
    captureState: 'saved-valid', stopReason: 'user-release',
  };
}

test('typed ASR audio descriptors preserve the complete original whitelist and add only exact PCM WAV', baselineRequired, async () => {
  const old = await baseline();
  assert.equal(current.CONTRACT_VERSION, old.CONTRACT_VERSION);
  const wav = { format: 'wav', demuxer: 'wav', codec: 'pcm_s16le' };
  assert.equal(Object.hasOwn(old.MIME_TYPES, 'audio/wav'), false);
  assert.deepEqual(current.MIME_TYPES, { ...old.MIME_TYPES, 'audio/wav': wav });
  assert.equal(Object.isFrozen(current.MIME_TYPES), Object.isFrozen(old.MIME_TYPES));
  const values = [...Object.keys(old.MIME_TYPES), 'AUDIO/WEBM; codecs="opus"', 'audio/ogg\t; codecs = "opus"',
    'audio/mp4 ; codecs="mp4a.40.2"', 'audio/m4a;codecs=mp4a.40.2', 'audio/x-m4a;codecs="mp4a.40.2"',
    'audio/webm;codecs=Opus', 'audio/webm;codecs=vorbis', 'audio/wav', 'text/html', ' audio/webm',
    'audio/webm ', 'audio/webm\n', 'audio/webm\r\n', 'audio/webm\0', 'audio/webm;codecs="opus";extra=yes',
    'audio/webm;codecs=', 'audio/webm;codecs="opus', 'a'.repeat(129), '', null, undefined, 0, {}, []];
  for (const value of values) {
    if (value === 'audio/wav') {
      // Keep the original rejected input as an oracle; only this declared
      // protocol addition has a different, fully specified current outcome.
      assert.deepEqual(outcome(() => old.audioType(value)), { ok: true, value: null });
      assert.deepEqual(outcome(() => current.audioType(value)), { ok: true, value: { ...wav, mimeType: 'audio/wav' } });
    } else assert.deepEqual(outcome(() => current.audioType(value)), outcome(() => old.audioType(value)));
  }
  assert.deepEqual(current.audioType('AUDIO/WEBM; codecs="opus"'), { format: 'webm', demuxer: 'matroska', codec: 'opus', mimeType: 'audio/webm' });
  assert.equal(current.audioType('audio/webm\n'), null);
});

test('typed ASR metadata preserves all 14 fields, frozen key order, boundary values and original error outcomes', baselineRequired, async () => {
  const old = await baseline(), valid = metadata();
  const changed = (key, value) => ({ ...valid, [key]: value });
  const missing = { ...valid }; delete missing.asrJobId;
  const inherited = Object.assign(Object.create({ asrJobId: valid.asrJobId }), missing);
  const cases = [valid, Object.fromEntries(Object.entries(valid).reverse()),
    changed('mimeType', 'AUDIO/WEBM; codecs="opus"'), changed('mimeType', 'audio/mp4'),
    changed('durationMs', ASR_LIMITS.minDurationMs), changed('durationMs', ASR_LIMITS.maxDurationMs),
    changed('byteLength', 16), changed('byteLength', ASR_LIMITS.audioBytes),
    changed('retryNumber', 1_000_000), changed('expectedAsrGeneration', 0),
    null, undefined, [], 'fictional', missing, inherited, { ...valid, extra: true },
    changed('version', 'kdl.asr.v2'), changed('instanceId', 'fictional-other-instance'),
    ...['sessionId', 'draftId', 'sourceAttemptId', 'asrJobId'].flatMap(key => [changed(key, ''), changed(key, 'bad/id'), changed(key, 1), changed(key, 'a'.repeat(97))]),
    ...['retryNumber', 'expectedAsrGeneration'].flatMap(key => [changed(key, -1), changed(key, 0.5), changed(key, 1_000_001), changed(key, '1'), changed(key, NaN)]),
    changed('sourceSha256', 'a'.repeat(63)), changed('sourceSha256', 'A'.repeat(64)), changed('sourceSha256', 0), changed('sourceSha256', Symbol('fictional-hash')),
    changed('mimeType', 'audio/wav'), changed('mimeType', null), changed('mimeType', 'audio/webm\n'),
    ...[0, 15, ASR_LIMITS.audioBytes + 1, 1.5, NaN, '128'].map(value => changed('byteLength', value)),
    ...[0, ASR_LIMITS.minDurationMs - 1, ASR_LIMITS.maxDurationMs + 1, Infinity, NaN, '1550'].map(value => changed('durationMs', value)),
    changed('captureState', 'recording'), changed('stopReason', 'timeout'),
  ];
  const inspect = (module, value) => {
    const result = module.validateMetadata(value, 'fictional-instance');
    return { value: result, keys: Object.keys(result), frozen: Object.isFrozen(result) };
  };
  for (const value of cases) {
    if (value?.mimeType === 'audio/wav') {
      assert.deepEqual(outcome(() => inspect(old, value)), { ok: false, error:
        { name: 'Error', message: 'UNSUPPORTED_MEDIA', code: 'UNSUPPORTED_MEDIA', status: 415, outcome: 'not_sent' } });
      assert.deepEqual(outcome(() => inspect(current, value)), { ok: true, value: { value, keys: Object.keys(valid), frozen: true } });
    } else assert.deepEqual(outcome(() => inspect(current, value)), outcome(() => inspect(old, value)));
  }
  assert.deepEqual(Object.keys(current.validateMetadata(Object.fromEntries(Object.entries(valid).reverse()), 'fictional-instance')), Object.keys(valid));
  assert.equal(current.validateMetadata(changed('mimeType', 'AUDIO/WEBM; codecs="opus"'), 'fictional-instance').mimeType, 'AUDIO/WEBM; codecs="opus"');
  assert.deepEqual(outcome(() => current.validateMetadata(changed('instanceId', 'fictional-other-instance'), 'fictional-instance')).error,
    { name: 'Error', message: 'INSTANCE_CHANGED', code: 'INSTANCE_CHANGED', status: 409, outcome: 'not_sent' });
});

test('additive WAV segment metadata retains fourteen fields and rejects undeclared MIME and segment combinations', () => {
  const valid = metadata(), wav = { ...valid, mimeType: 'audio/wav' };
  const rejected = (value, code) => assert.deepEqual(outcome(() => current.validateMetadata(value, valid.instanceId)), {
    ok: false, error: { name: 'Error', message: code, code, status: code === 'UNSUPPORTED_MEDIA' ? 415 : 400, outcome: 'not_sent' },
  });
  for (const stopReason of ['user-release', 'segment-boundary']) {
    const input = { ...wav, stopReason };
    const result = current.validateMetadata(Object.fromEntries(Object.entries(input).reverse()), valid.instanceId);
    assert.deepEqual(result, input);
    assert.deepEqual(Object.keys(result), Object.keys(valid));
    assert.equal(Object.keys(result).length, 14);
    assert.equal(Object.isFrozen(result), true);
  }
  for (const mimeType of Object.keys(current.MIME_TYPES).filter(value => value !== 'audio/wav'))
    rejected({ ...valid, mimeType, stopReason: 'segment-boundary' }, 'UNSUPPORTED_MEDIA');
  for (const mimeType of ['AUDIO/WAV', 'audio/wave', 'audio/x-wav', 'audio/wav;codecs=pcm_s16le',
    'audio/wav;codecs="pcm_s16le"', ' audio/wav', 'audio/wav ', 'audio/wav\n', 'audio/wav\r\n', 'audio/wav\0']) {
    assert.equal(current.audioType(mimeType), null);
    rejected({ ...wav, mimeType, stopReason: 'segment-boundary' }, 'UNSUPPORTED_MEDIA');
  }
  for (const stopReason of ['timeout', 'segment', 'SEGMENT-BOUNDARY', 'segment-boundary\n', '', null, undefined, 1, {}])
    rejected({ ...wav, stopReason }, 'INVALID_REQUEST');
  for (const key of Object.keys(valid)) {
    const missing = { ...wav, stopReason: 'segment-boundary' }; delete missing[key];
    rejected(missing, 'INVALID_REQUEST');
  }
  rejected({ ...wav, stopReason: 'segment-boundary', extra: true }, 'INVALID_REQUEST');
  rejected({ ...wav, stopReason: 'segment-boundary', captureState: 'recording' }, 'INVALID_REQUEST');
  // This pure contract recognizes the format only. asr-service.test.mjs checks
  // reserve AND upload require durable=true before allowance/provider dispatch.
});

test('typed ASR helpers preserve identity, hashes, error normalization and secret-rejection edge cases', baselineRequired, async () => {
  const old = await baseline();
  for (const value of [metadata(), {}, { sessionId: 'fictional-session', expectedAsrGeneration: 2 }]) {
    assert.deepEqual(current.identity(value), old.identity(value));
    assert.deepEqual(Object.keys(current.identity(value)), Object.keys(old.identity(value)));
    assert.equal(current.generationKey(value), old.generationKey(value));
  }
  for (const bytes of [Buffer.alloc(128), Buffer.from('fictional-audio'), new Uint8Array([0, 1, 255]), 'fictional-text']) {
    assert.equal(current.sha256(bytes), old.sha256(bytes));
  }
  for (const code of ['INVALID_REQUEST', 'UNSUPPORTED_MEDIA', 'UPSTREAM_TIMEOUT', 'CAPACITY_REACHED', 'not-an-error', '__proto__']) {
    for (const state of [undefined, 'not_sent', 'unknown', 'responded', 'invalid-outcome']) {
      const make = module => state === undefined ? new module.AsrError(code) : new module.AsrError(code, state);
      assert.deepEqual(errorShape(make(current)), errorShape(make(old)));
      assert.deepEqual(outcome(() => current.fail(code, state)), outcome(() => old.fail(code, state)));
    }
  }
  for (const module of [old, current]) {
    const error = new module.AsrError('UPSTREAM_AUTH', 'responded');
    assert.equal(module.safeError(error, 'not_sent'), error);
  }
  for (const value of [new Error('fictional-private-message'), null, 'fictional-error', {}]) {
    assert.deepEqual(errorShape(current.safeError(value, 'unknown')), errorShape(old.safeError(value, 'unknown')));
  }
  const values = ['fictional-secret', { text: 'prefix-fictional-secret-suffix' }, { text: 'ordinary fictional text' }, null, 1,
    undefined, function fictionalFunction() {}, Symbol('fictional-value')];
  for (const value of values) {
    for (const secrets of [[], ['', null, undefined], ['fictional-secret'], ['missing-secret', 'fictional-secret']]) {
      assert.deepEqual(outcome(() => current.containsSecret(value, secrets)), outcome(() => old.containsSecret(value, secrets)));
    }
  }
  for (const value of [undefined, function fictionalFunction() {}, Symbol('fictional-value')]) {
    assert.throws(() => current.containsSecret(value, ['fictional-secret']), TypeError);
  }
  for (const ticket of ['11111111-1111-4111-8111-111111111111', '11111111-1111-3111-8111-111111111111', '', 'fictional-ticket']) {
    assert.equal(current.ticketPattern.test(ticket), old.ticketPattern.test(ticket));
  }
});
