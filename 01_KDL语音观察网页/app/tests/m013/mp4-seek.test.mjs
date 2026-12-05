import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAudio } from '../../backend/asr/audio.mjs';
import { ASR_LIMITS } from '../../config/asr.mjs';
import { sha256 } from '../../backend/asr/contract.mjs';
import { config, metadata, trailingMp4Fixture } from './helpers.mjs';

test('trailing M4A index decodes at 4 MiB limit, preserving every input byte and PCM sample', async () => {
  const original = trailingMp4Fixture();
  const padded = trailingMp4Fixture(1.2, ASR_LIMITS.audioBytes);
  const before = sha256(padded);
  const direct = await validateAudio(padded, metadata('test', padded, { mimeType: 'audio/mp4' }), config());
  const reference = await validateAudio(original, metadata('test', original, { mimeType: 'audio/mp4' }), config({ KDL_ASR_AUDIO_MODE: 'wav' }));
  const wav = await validateAudio(padded, metadata('test', padded, { mimeType: 'audio/x-m4a' }), config({ KDL_ASR_AUDIO_MODE: 'wav' }));
  assert.equal(direct.evidence.measuredDurationMs, reference.evidence.measuredDurationMs);
  assert.deepEqual(direct.bytes, padded);
  assert.deepEqual(wav.bytes, reference.bytes);
  assert.equal(sha256(padded), before);
  for (const audio of [direct, reference, wav]) audio.bytes.fill(0);
});
test('oversize trailing-index M4A is rejected before invoking a decoder', async () => {
  const bytes = trailingMp4Fixture(1.2, ASR_LIMITS.audioBytes + 1);
  await assert.rejects(validateAudio(bytes, metadata('test', bytes, { mimeType: 'audio/mp4' }),
    { ffmpeg: 'not-an-executable', ffprobe: 'not-an-executable' }), { code: 'TOO_LARGE' });
});
test('truncated trailing index and inconsistent duration do not become successful partial audio', async () => {
  const bytes = trailingMp4Fixture();
  const corrupt = bytes.subarray(0, bytes.length - 80);
  await assert.rejects(validateAudio(corrupt, metadata('test', corrupt, { mimeType: 'audio/mp4' }), config()));
  await assert.rejects(validateAudio(bytes, metadata('test', bytes, { mimeType: 'audio/mp4', durationMs: 2000 }), config()),
    { code: 'DURATION_MISMATCH' });
});
test('cancellation of buffered M4A leaves original data intact', async () => {
  const bytes = trailingMp4Fixture(1.2, ASR_LIMITS.audioBytes);
  const before = sha256(bytes);
  const controller = new AbortController();
  const pending = validateAudio(bytes, metadata('test', bytes, { mimeType: 'audio/mp4' }), config(), controller.signal);
  controller.abort();
  await assert.rejects(pending, { code: 'CANCELLED' });
  assert.equal(sha256(bytes), before);
});
