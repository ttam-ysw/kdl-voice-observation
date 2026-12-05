import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAudio, decoderEnvironment } from '../../backend/asr/audio.mjs';
import { sha256, validateMetadata } from '../../backend/asr/contract.mjs';
import { config, fixture, metadata } from './helpers.mjs';

for (const [format, mimeType] of [['webm', 'audio/webm;codecs=opus'], ['ogg', 'audio/ogg;codecs=opus'],
  ['mp4', 'audio/mp4'], ['mp4', 'audio/x-m4a']]) {
  test(`${mimeType}: verify bytes, codec, full decode, direct copy and bounded WAV derivative`, async () => {
    const bytes = fixture(format);
    const original = sha256(bytes);
    const meta = metadata('instance', bytes, { mimeType });
    const direct = await validateAudio(bytes, meta, config());
    assert.equal(direct.evidence.converted, false);
    assert.equal(sha256(direct.bytes), original);
    assert.equal(direct.evidence.codec, format === 'mp4' ? 'aac' : 'opus');
    assert.ok(direct.evidence.measuredDurationMs >= 1100 && direct.evidence.measuredDurationMs <= 1300);
    const derivative = await validateAudio(bytes, meta, config({ KDL_ASR_AUDIO_MODE: 'wav' }));
    assert.equal(derivative.evidence.sourceSha256, original);
    assert.equal(derivative.bytes.subarray(0, 4).toString(), 'RIFF');
    assert.equal(derivative.evidence.uploadSha256, sha256(derivative.bytes));
    assert.equal(sha256(bytes), original);
    direct.bytes.fill(0); derivative.bytes.fill(0);
  });
  test(`${mimeType}: wrong declaration, corrupt and truncated input rejected`, async () => {
    const bytes = fixture(format);
    await assert.rejects(validateAudio(bytes, metadata('instance', bytes,
      { mimeType: format === 'webm' ? 'audio/mp4' : 'audio/webm' }), config()), { code: 'UNSUPPORTED_MEDIA' });
    for (const broken of [bytes.subarray(0, 40), Buffer.concat([bytes.subarray(0, 16), Buffer.alloc(300)])]) {
      await assert.rejects(validateAudio(broken, metadata('instance', broken, { mimeType }), config()));
    }
  });
  test(`${mimeType}: too short, too long, and dishonest declared duration rejected`, async () => {
    for (const seconds of [0.4, 25.3]) {
      const bytes = fixture(format, seconds);
      await assert.rejects(validateAudio(bytes, metadata('instance', bytes, { mimeType }), config()),
        (error) => ['AUDIO_DURATION_INVALID', 'AUDIO_LIMIT'].includes(error.code));
    }
    const bytes = fixture(format, 2);
    await assert.rejects(validateAudio(bytes, metadata('instance', bytes, { mimeType }), config()), { code: 'DURATION_MISMATCH' });
  });
}
test('hash mismatch is rejected before decoder, and unsafe capture states are excluded', async () => {
  const bytes = fixture();
  await assert.rejects(validateAudio(bytes, metadata('instance', bytes, { sourceSha256: '0'.repeat(64) }), config()), { code: 'HASH_MISMATCH' });
  for (const patch of [{ captureState: 'interrupted' }, { stopReason: 'max-duration' }, { captureState: 'not-saved' },
    { durationMs: 799 }, { durationMs: 25001 }, { sourceUrl: 'https://example.com/' }, { model: 'arbitrary' }]) {
    assert.throws(() => validateMetadata(metadata('instance', bytes, patch), 'instance'));
  }
});
test('decoder environment excludes credentials and cancellation starts no child', async () => {
  assert.deepEqual(Object.keys(decoderEnvironment()).sort(), ['AV_LOG_FORCE_NOCOLOR', 'SystemRoot', 'WINDIR']);
  const signal = AbortSignal.abort();
  const bytes = fixture();
  await assert.rejects(validateAudio(bytes, metadata('instance', bytes), config(), signal), { code: 'CANCELLED' });
});
