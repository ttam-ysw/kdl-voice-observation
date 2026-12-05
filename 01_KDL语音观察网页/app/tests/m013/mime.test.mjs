import test from 'node:test';
import assert from 'node:assert/strict';
import { audioType, validateMetadata, MIME_TYPES, sha256 } from '../../backend/asr/contract.mjs';
import { validateAudio } from '../../backend/asr/audio.mjs';
import { createAsrServer } from '../../backend/asr-server.mjs';
import { config, fixture, metadata, request, listen, close, until } from './helpers.mjs';

test('WebKit spaced codec declarations and RFC quoted forms retain original metadata', () => {
  for (const mimeType of [...Object.keys(MIME_TYPES), 'audio/webm; codecs=opus', 'audio/mp4; codecs=mp4a.40.2',
    'audio/webm; codecs="opus"', 'audio/ogg; codecs="opus"', 'audio/mp4; codecs="mp4a.40.2"', 'Audio/MP4; CODECS = "mp4a.40.2"']) {
    const input = metadata('fixture', Buffer.alloc(128), { mimeType });
    assert.equal(validateMetadata(input, 'fixture').mimeType, mimeType);
    assert.ok(audioType(mimeType));
  }
});
test('MIME parsing does not add codecs, video, extra parameters, duplicate codecs or control characters', () => {
  for (const mimeType of ['audio/mp4; codecs=opus', 'audio/webm; codecs=vp8', 'video/webm; codecs=opus',
    'audio/mp4; codecs=alac', 'audio/mp4; codecs=mp4a.40.5', 'audio/webm; codecs="opus,vp8"',
    'audio/webm; codecs=opus; codecs=opus', 'audio/webm; rate=48000', 'audio/webm; codecs="op\\us"',
    'audio/webm;codecs=opus\n', 'audio/webm\r\nX-Secret: no', 'audio/mp4; codecs=mp4a.40.2\0',
    'audio/mp4; codecs="mp4a.40.2', 'audio/webm; codecs=Opus', 'audio/webm; codecs=opus;', null, {}, 'a'.repeat(129)]) {
    assert.equal(audioType(mimeType), null);
    assert.throws(() => validateMetadata(metadata('fixture', Buffer.alloc(128), { mimeType }), 'fixture'), { code: 'UNSUPPORTED_MEDIA' });
  }
});
test('spaced/quoted WebM and MP4 still pass real decoding without rewriting source bytes or format evidence', async () => {
  for (const [format, mimeType] of [['webm', 'audio/webm; codecs=opus'], ['webm', 'audio/webm; codecs="opus"'], ['mp4', 'audio/mp4; codecs=mp4a.40.2'], ['mp4', 'audio/mp4; codecs="mp4a.40.2"']]) {
    const bytes = fixture(format), input = metadata('fixture', bytes, { mimeType }), before = sha256(bytes);
    const audio = await validateAudio(bytes, input, config());
    assert.equal(audio.evidence.sourceMimeType, mimeType); assert.equal(audio.evidence.sourceSha256, before);
    assert.equal(sha256(audio.bytes), before); assert.equal(sha256(bytes), before); assert.equal(audio.evidence.converted, false);
    assert.equal(audio.mimeType, `audio/${format}`); audio.bytes.fill(0);
  }
});
test('allowed MIME syntax cannot bypass magic, codec or source hash validation', async () => {
  const bytes = fixture('webm');
  await assert.rejects(validateAudio(bytes, metadata('fixture', bytes, { mimeType: 'audio/mp4; codecs="mp4a.40.2"' }), config()), { code: 'UNSUPPORTED_MEDIA' });
  await assert.rejects(validateAudio(bytes, metadata('fixture', bytes, { mimeType: 'audio/webm; codecs=opus', sourceSha256: '0'.repeat(64) }), config()), { code: 'HASH_MISMATCH' });
});
test('HTTP reservation, upload and result preserve spaced format; duplicate upload never calls upstream twice', async () => {
  let calls = 0;
  const runtime = createAsrServer({ configuration: config(), dependencies: { transcribe: async () => { calls++; return { text: '虚构格式检查' }; } } });
  const port = await listen(runtime.server), bytes = fixture('webm'), mimeType = 'audio/webm; codecs=opus';
  try {
    const input = metadata(runtime.manager.instanceId, bytes, { mimeType });
    const reserved = await request(port, '/api/v1/asr/jobs', { method: 'POST', body: input }); assert.equal(reserved.status, 201);
    const path = `/api/v1/asr/jobs/${reserved.data.job.ticket}`;
    for (let n = 0; n < 2; n++) assert.equal((await request(port, path + '/audio', { method: 'PUT', body: bytes, headers: { 'content-type': mimeType } })).status, 202);
    const job = await until(async () => { const r = await request(port, path); return r.data.job.state === 'succeeded' ? r.data.job : false; });
    assert.equal(job.audio.sourceMimeType, mimeType); assert.equal(job.result.text, '虚构格式检查'); assert.equal(calls, 1);
  } finally { await close(runtime.server); }
});
