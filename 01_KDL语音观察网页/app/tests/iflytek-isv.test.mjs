import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { buildIflytekIsvUrl, createIflytekIsvAdapter, validateIflytekIsvWav, selectIflytekIdentityMatch } from '../backend/core/iflytek-isv.mjs';

const credentials = { appId: 'fictional-app', apiKey: 'fictional-key', apiSecret: 'fictional-secret' };
const now = () => Date.parse('2026-10-24T00:00:00Z');
const errorIs = (code, unknown) => error => error.code === code && (unknown === undefined || error.outcomeUnknown === unknown);
function wav(milliseconds = 4000) {
  const bytes = Buffer.alloc(44 + milliseconds * 32);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(16000, 24); bytes.writeUInt32LE(32000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(bytes.length - 44, 40);
  for (let i = 44; i < bytes.length; i += 2) bytes.writeInt16LE(Math.round(Math.sin(i / 16) * 4000), i);
  return bytes;
}
function response(action, data, header = {}) {
  return new Response(JSON.stringify({ header: { code: 0, sid: 'fictional-isv@request', ...header },
    payload: { [action + 'Res']: { text: Buffer.from(JSON.stringify(data)).toString('base64') } } }));
}
function fixture(handler) {
  const calls = [];
  const adapter = createIflytekIsvAdapter({ ...credentials, enabled: true, now, fetcher: async (url, options) => {
    const body = JSON.parse(options.body), parameters = body.parameter.s1aa729d0;
    calls.push({ url: new URL(url), options, body, parameters }); return handler(parameters, body, options);
  } });
  return { adapter, calls };
}

test('new ISV signature binds fixed HTTPS endpoint, UTC date and POST request line', () => {
  const url = new URL(buildIflytekIsvUrl({ ...credentials, now: now() }));
  assert.equal(url.origin, 'https://api.xf-yun.com'); assert.equal(url.pathname, '/v1/private/s1aa729d0');
  assert.equal(url.searchParams.get('date'), 'Sat, 24 Oct 2026 00:00:00 GMT');
  const signature = createHmac('sha256', credentials.apiSecret)
    .update('host: api.xf-yun.com\ndate: Sat, 24 Oct 2026 00:00:00 GMT\nPOST /v1/private/s1aa729d0 HTTP/1.1').digest('base64');
  assert.equal(Buffer.from(url.searchParams.get('authorization'), 'base64').toString(),
    `api_key="fictional-key", algorithm="hmac-sha256", headers="host date request-line", signature="${signature}"`);
  assert.ok(!url.href.includes(credentials.apiSecret));
  assert.throws(() => buildIflytekIsvUrl({ ...credentials, apiKey: 'bad"key' }), errorIs('IFLYTEK_ISV_NOT_CONFIGURED'));
});

test('credentials alone never activate voiceprint requests', async () => {
  let calls = 0; const adapter = createIflytekIsvAdapter({ ...credentials, fetcher: async () => { calls++; } });
  assert.equal(adapter.available, false); assert.equal(adapter.metadata.asrFeatureIdsCompatible, false);
  await assert.rejects(adapter.createGroup({ groupId: 'fictional_team' }), errorIs('IFLYTEK_ISV_UNAVAILABLE', false));
  await assert.rejects(adapter.register({ groupId: 'fictional_team', featureId: 'a', wav: wav() }), errorIs('IFLYTEK_ISV_UNAVAILABLE', false));
  await assert.rejects(adapter.search({ groupId: 'fictional_team', wav: wav() }), errorIs('IFLYTEK_ISV_UNAVAILABLE', false));
  await assert.rejects(adapter.remove({ groupId: 'fictional_team', featureId: 'a' }), errorIs('IFLYTEK_ISV_UNAVAILABLE', false));
  assert.equal(calls, 0);
});

test('WAV parser uses sample frames, accepts valid optional chunks and preserves source', () => {
  const original = wav(), copy = Buffer.from(original), valid = validateIflytekIsvWav(original);
  assert.equal(valid.durationMs, 4000); assert.equal(valid.frameCount, 64000); valid.bytes.fill(0); assert.deepEqual(original, copy);
  const withJunk = Buffer.concat([original.subarray(0, 36), Buffer.from('JUNK\x02\x00\x00\x00ab', 'binary'), original.subarray(36)]);
  withJunk.writeUInt32LE(withJunk.length - 8, 4); assert.equal(validateIflytekIsvWav(withJunk).durationMs, 4000);
});

test('malformed, wrong rate, stereo, compressed, truncated, short and oversized audio never dispatch', async () => {
  const f = fixture(() => { throw Error('should not run'); });
  const badRate = wav(); badRate.writeUInt32LE(48000, 24);
  const stereo = wav(); stereo.writeUInt16LE(2, 22);
  const compressed = wav(); compressed.writeUInt16LE(3, 20);
  const wrongSize = wav(); wrongSize.writeUInt32LE(2, 40);
  for (const input of [Buffer.alloc(32000), badRate, stereo, compressed, wrongSize, wav().subarray(0, 500), wav(500), wav(99000)]) {
    await assert.rejects(f.adapter.register({ groupId: 'fictional_team', featureId: 'a', wav: input }), errorIs('IFLYTEK_ISV_INVALID_AUDIO', false));
  }
  assert.equal(f.calls.length, 0);
});

test('new group and stable feature registration use explicit new service and raw WAV envelope', async () => {
  const audio = wav(), original = Buffer.from(audio);
  const f = fixture(p => p.func === 'createGroup' ? response(p.func, { groupId: p.groupId }) : response(p.func, { featureId: p.featureId }));
  assert.equal((await f.adapter.createGroup({ groupId: 'fictional_team' })).groupId, 'fictional_team');
  assert.equal((await f.adapter.register({ groupId: 'fictional_team', featureId: 'fictional_student', wav: audio })).featureId, 'fictional_student');
  const request = f.calls[1]; assert.equal(request.body.header.app_id, credentials.appId);
  assert.equal(request.body.payload.resource.encoding, 'raw'); assert.equal(request.options.redirect, 'error');
  assert.deepEqual(Buffer.from(request.body.payload.resource.audio, 'base64'), original); assert.deepEqual(audio, original);
  assert.ok(!('s782b4996' in request.body.parameter)); assert.equal(f.calls.length, 2);
});

test('feature update and deletion require decoded operation success, not just header code zero', async () => {
  const f = fixture(p => response(p.func, { msg: 'success' }));
  await f.adapter.update({ groupId: 'fictional_team', featureId: 'a', wav: wav(), cover: false });
  await f.adapter.remove({ groupId: 'fictional_team', featureId: 'a' });
  assert.equal(f.calls[0].parameters.cover, false); assert.equal(f.calls[1].parameters.func, 'deleteFeature');
  assert.equal(f.calls[1].body.payload, undefined);
  const unknown = fixture(p => response(p.func, {}));
  await assert.rejects(unknown.adapter.remove({ groupId: 'fictional_team', featureId: 'a' }), errorIs('IFLYTEK_ISV_RESPONSE_UNKNOWN', true));
  assert.equal(unknown.calls.length, 1);
});

test('search decodes identifiable scored candidates while query never claims completeness', async () => {
  const f = fixture(p => response(p.func, p.func === 'searchFea' ? { scoreList: [{ featureId: 'b', score: 0.3 }, { featureId: 'a', score: 0.91 }] }
    : [{ featureId: 'a', featureInfo: 'fictional_revision_1' }]));
  const found = await f.adapter.search({ groupId: 'fictional_team', wav: wav(), topK: 2 });
  assert.deepEqual(found.scores, [{ featureId: 'a', score: 0.91 }, { featureId: 'b', score: 0.3 }]);
  const query = await f.adapter.query({ groupId: 'fictional_team' }); assert.equal(query.complete, false); assert.equal(query.features[0].featureId, 'a');
});

test('deletion accepts the live exact-target acknowledgement and legacy success receipts once', async () => {
  for (const value of [{ featureId: 'a' }, { msg: 'success' }, { featureId: 'a', msg: 'success' }]) {
    const f = fixture(p => new Response(JSON.stringify({ header: { code: 0, message: 'success', sid: 'fictional-delete' },
      payload: { [p.func + 'Res']: { status: '3', text: Buffer.from(JSON.stringify(value)).toString('base64') } } })));
    assert.deepEqual(await f.adapter.remove({ groupId: 'fictional_team', featureId: 'a' }), { featureId: 'a', sid: 'fictional-delete' });
    assert.equal(f.calls.length, 1); assert.equal(f.calls[0].parameters.func, 'deleteFeature');
    assert.equal(f.calls[0].parameters.groupId, 'fictional_team'); assert.equal(f.calls[0].parameters.featureId, 'a');
  }
});

test('deletion rejects a wrong target, empty reply, explicit failure or unsupported result fields without retry', async () => {
  for (const value of [{}, null, [], { featureId: 'other' }, { featureId: 'other', msg: 'success' },
    { featureId: null, msg: 'success' }, { featureId: 'a', msg: 'failed' }, { featureId: 'a', msg: null },
    { featureId: 'a', error: 'not deleted' }, { featureId: 'a', code: 23006 }, { msg: 'success', error: 'not deleted' }]) {
    const f = fixture(p => response(p.func, value));
    await assert.rejects(f.adapter.remove({ groupId: 'fictional_team', featureId: 'a' }), errorIs('IFLYTEK_ISV_RESPONSE_UNKNOWN', true));
    assert.equal(f.calls.length, 1);
  }
});

test('an echoed deletion target never bypasses operation, SID, completion or transport checks', async () => {
  for (const [action, sid, status, http, code] of [
    ['createFeature', 'fictional', '3', 200, 0], ['deleteFeature', '', '3', 200, 0],
    ['deleteFeature', 'fictional', '1', 200, 0], ['deleteFeature', 'fictional', '3', 500, 0],
    ['deleteFeature', 'fictional', '3', 200, 23006],
  ]) {
    const f = fixture(() => new Response(JSON.stringify({ header: { code, sid }, payload: {
      [action + 'Res']: { status, text: Buffer.from(JSON.stringify({ featureId: 'a' })).toString('base64') },
    } }), { status: http }));
    await assert.rejects(f.adapter.remove({ groupId: 'fictional_team', featureId: 'a' }),
      errorIs(http !== 200 ? 'IFLYTEK_ISV_HTTP_UNKNOWN' : code !== 0 ? 'IFLYTEK_ISV_REJECTED' : 'IFLYTEK_ISV_RESPONSE_UNKNOWN', code === 0));
    assert.equal(f.calls.length, 1);
  }
});

test('feature update still requires its own documented success receipt', async () => {
  const f = fixture(p => response(p.func, { featureId: p.featureId }));
  await assert.rejects(f.adapter.update({ groupId: 'fictional_team', featureId: 'a', wav: wav() }), errorIs('IFLYTEK_ISV_RESPONSE_UNKNOWN', true));
  assert.equal(f.calls.length, 1);
});

test('explicit rejected request and uncertain transport/HTTP failures are sanitized and never retried', async () => {
  for (const [handler, expected, unknown] of [
    [() => { throw Error('signed URL and secret'); }, 'IFLYTEK_ISV_NETWORK_UNKNOWN', true],
    [() => new Response('secret upstream payload', { status: 500 }), 'IFLYTEK_ISV_HTTP_UNKNOWN', true],
    [p => response(p.func, {}, { code: 10313, message: 'secret credentials' }), 'IFLYTEK_ISV_REJECTED', false],
    [() => new Response('{secret'), 'IFLYTEK_ISV_RESPONSE_UNKNOWN', true],
  ]) {
    const f = fixture(handler);
    await assert.rejects(f.adapter.createGroup({ groupId: 'fictional_team' }), error => {
      assert.equal(error.message, expected); assert.equal(error.outcomeUnknown, unknown);
      assert.ok(!JSON.stringify(error).includes('secret')); return true;
    }); assert.equal(f.calls.length, 1);
  }
});

test('malformed decoded bodies, duplicate/out-of-range matches and wrong echoed IDs stay uncertain', async () => {
  const values = [{ scoreList: [{ featureId: 'a', score: 4 }] }, { scoreList: [{ featureId: 'a', score: 0.9 }, { featureId: 'a', score: 0.7 }] },
    { scoreList: 'not-a-list' }, { scoreList: [{ featureId: 'a', score: '0.9' }] }];
  for (const value of values) {
    const f = fixture(p => response(p.func, value));
    await assert.rejects(f.adapter.search({ groupId: 'fictional_team', wav: wav() }), errorIs('IFLYTEK_ISV_RESPONSE_UNKNOWN', true));
    assert.equal(f.calls.length, 1);
  }
  const wrong = fixture(p => response(p.func, { featureId: 'someone_else' }));
  await assert.rejects(wrong.adapter.register({ groupId: 'fictional_team', featureId: 'a', wav: wav() }), errorIs('IFLYTEK_ISV_RESPONSE_UNKNOWN', true));
  const malformed = fixture(p => new Response(JSON.stringify({ header: { code: 0, sid: 'fictional' }, payload: { [p.func + 'Res']: { text: '??==' } } })));
  await assert.rejects(malformed.adapter.createGroup({ groupId: 'fictional_team' }), errorIs('IFLYTEK_ISV_RESPONSE_UNKNOWN', true));
});

test('non-2xx diagnostics retain only HTTP status and numeric provider code without retry or secrets', async () => {
  for (const [reply, status, providerCode] of [
    [() => new Response(JSON.stringify({ header: { code: 10313, message: 'secret-message', sid: 'secret-sid' },
      url: 'https://secret-url/?authorization=secret-signature' }), { status: 429, headers: { 'x-secret': 'secret-header' } }), 429, 10313],
    [() => new Response('<html>secret-body</html>', { status: 503 }), 503, undefined],
    [() => new Response(JSON.stringify({ header: { code: 'secret-code' } }), { status: 403 }), 403, undefined],
    [() => new Response(JSON.stringify({ header: { code: Number.MAX_SAFE_INTEGER + 1 } }), { status: 400 }), 400, undefined],
  ]) {
    const f = fixture(reply);
    await assert.rejects(f.adapter.remove({ groupId: 'fictional_team', featureId: 'a' }), error => {
      assert.equal(error.code, 'IFLYTEK_ISV_HTTP_UNKNOWN'); assert.equal(error.message, error.code); assert.equal(error.outcomeUnknown, true);
      assert.equal(error.httpStatus, status); assert.equal(error.providerCode, providerCode);
      assert.ok(!JSON.stringify(Object.getOwnPropertyDescriptors(error)).includes('secret-'));
      assert.equal(error.cause, undefined); return true;
    });
    assert.equal(f.calls.length, 1);
  }
});

test('oversized or failed HTTP error bodies preserve status without exposing body errors', async () => {
  for (const reply of [
    () => new Response('secret-body'.repeat(110000), { status: 502 }),
    () => new Response(new ReadableStream({ start(controller) { controller.error(Error('secret-read-failure')); } }), { status: 502 }),
  ]) {
    const f = fixture(reply);
    await assert.rejects(f.adapter.search({ groupId: 'fictional_team', wav: wav(), topK: 1 }), error => {
      assert.equal(error.code, 'IFLYTEK_ISV_HTTP_UNKNOWN'); assert.equal(error.httpStatus, 502); assert.equal(error.outcomeUnknown, true);
      assert.equal(error.providerCode, undefined); assert.ok(!JSON.stringify(error).includes('secret')); return true;
    });
    assert.equal(f.calls.length, 1);
  }
});

test('oversized/unfinished results never count as successful provider operations', async () => {
  for (const f of [fixture(() => new Response('x'.repeat(1024 * 1024 + 1))),
    fixture(p => new Response(JSON.stringify({ header: { code: 0, sid: 'fictional' }, payload: { [p.func + 'Res']: { status: 1, text: 'e30=' } } })))]) {
    await assert.rejects(f.adapter.createGroup({ groupId: 'fictional_team' }), errorIs('IFLYTEK_ISV_RESPONSE_UNKNOWN', true)); assert.equal(f.calls.length, 1);
  }
});

test('feature IDs, group IDs and topK are checked before network dispatch', async () => {
  const f = fixture(() => { throw Error('should not run'); });
  await assert.rejects(f.adapter.createGroup({ groupId: 'bad-group' }), errorIs('IFLYTEK_ISV_INVALID_GROUP'));
  await assert.rejects(f.adapter.register({ groupId: 'fictional_team', featureId: 'a'.repeat(33), wav: wav() }), errorIs('IFLYTEK_ISV_INVALID_ID'));
  await assert.rejects(f.adapter.search({ groupId: 'fictional_team', wav: wav(), topK: 11 }), errorIs('IFLYTEK_ISV_INVALID_TOP_K'));
  assert.equal(f.calls.length, 0);
});

test('identity selection uses an explicit threshold and runner-up margin without dropping foreign winners', () => {
  const choose = scores => selectIflytekIdentityMatch({ scores, allowedFeatureIds: ['a', 'b'], threshold: 0.8, minMargin: 0.15 });
  assert.deepEqual(choose([{ featureId: 'a', score: 0.92 }, { featureId: 'b', score: 0.6 }]), { matched: true, featureId: 'a', score: 0.92, reason: 'matched' });
  assert.equal(choose([{ featureId: 'b', score: 0.85 }, { featureId: 'a', score: 0.92 }]).reason, 'ambiguous');
  assert.equal(choose([{ featureId: 'a', score: 0.79 }, { featureId: 'b', score: 0.1 }]).reason, 'low_score');
  assert.equal(choose([{ featureId: 'not_approved', score: 0.99 }, { featureId: 'a', score: 0.9 }]).reason, 'foreign');
  assert.equal(choose([{ featureId: 'a', score: 0.99 }]).reason, 'ambiguous');
  assert.equal(choose([]).reason, 'empty');
  assert.equal(selectIflytekIdentityMatch({ scores: [{ featureId: 'a', score: 0.9 }], allowedFeatureIds: ['a'], threshold: 0.8, minMargin: 0.15 }).matched, true);
  assert.equal(selectIflytekIdentityMatch({ scores: [{ featureId: 'a', score: 0.9 }, { featureId: 'b', score: 0.9 }], allowedFeatureIds: ['a','b'], threshold: 0.8, minMargin: 0 }).matched, false);
  assert.throws(() => selectIflytekIdentityMatch({ scores: [], allowedFeatureIds: [], threshold: NaN, minMargin: 0.1 }), errorIs('IFLYTEK_ISV_INVALID_THRESHOLD'));
});
