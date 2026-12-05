import test from 'node:test';
import assert from 'node:assert/strict';
import { ASR_LIMITS } from '../config/asr.mjs';
import * as compatibility from '../backend/m028-shared-api.mjs';
import * as api from '../backend/core/shared-material-api.mjs';
import { executeSharedMaterialRequest } from '../backend/core/shared-material-service.mjs';
import { onlineErrorResponse } from '../backend/m028-online-api.mjs';
import { getClassroomNitroContext, getSharedMaterialNitroContext,
  invokeClassroomNitro, isClassroomNitroRequest, isSharedMaterialNitroRequest } from '../backend/nitro/bridge.mjs';

const root = '/api/online/materials/capture-a';
function fixture() {
  const calls = [], material = { id: 'capture-a', version: 3, firstTranscript: { text: '虚构首次文字', textSource: 'manual' } };
  const audio = { bytes: Buffer.from('0123456789'), mimeType: 'audio/mp4;codecs=mp4a.40.2', sha256: 'a'.repeat(64) };
  const list = { protocol: 'kdl.shared.v1', classId: 'class-a', materials: [material] };
  const store = {
    list(actor, id) { calls.push(['list', actor, id]); return list; },
    material(actor, id) { calls.push(['material', actor, id]); return material; },
    audio(actor, id) { calls.push(['audio', actor, id]); return audio; },
    registerSource(actor, id, input) { calls.push(['source', actor, id, input]); return material; },
    putAudio(actor, id, bytes, contentType) { calls.push(['putAudio', actor, id, bytes, contentType]); return material; },
    putTranscript(actor, id, input) { calls.push(['transcript', actor, id, input]); return material; },
    revise(actor, id, input) { calls.push(['revision', actor, id, input]); return material; },
  };
  const ports = { store, evidence: { schedule(actor, id) { calls.push(['schedule', actor, id]); } } };
  return { calls, material, audio, list, store, ports };
}

test('legacy shared API entry preserves the six original exports and authoritative limits', () => {
  assert.deepEqual(Object.keys(compatibility).sort(), ['SHARED_LIMITS', 'SHARED_PROTOCOL', 'SharedMaterialError',
    'dispatchSharedRequest', 'sharedByteRange', 'sharedRoute']);
  for (const name of Object.keys(compatibility)) assert.equal(compatibility[name], api[name]);
  assert.equal(api.SHARED_PROTOCOL, 'kdl.shared.v1');
  assert.equal(api.SHARED_LIMITS.audioBytes, ASR_LIMITS.audioBytes);
  assert.equal(api.SHARED_LIMITS.jsonBytes, 512 * 1024);
  assert.equal(api.SHARED_LIMITS.textCharacters, 65536);
  assert.ok(Object.isFrozen(api.SHARED_LIMITS));
});

test('all seven shared route kinds retain exact methods, ID rules and root paths', () => {
  assert.deepEqual(api.sharedRoute('/api/online/classes/class-a/materials', 'GET'), { kind: 'list', classId: 'class-a' });
  for (const [suffix, method, kind] of [['', 'GET', 'material'], ['/audio', 'GET', 'audioRead'],
    ['/source', 'PUT', 'source'], ['/audio', 'PUT', 'audio'], ['/transcript', 'PUT', 'transcript'], ['/revisions', 'POST', 'revision']]) {
    assert.deepEqual(api.sharedRoute(root + suffix, method), { kind, captureId: 'capture-a' });
  }
  assert.equal(api.sharedRoute('/api/online/materials/' + 'a'.repeat(160), 'GET').kind, 'material');
  for (const target of ['/app' + root, root + '?actor=admin', root + '/audio/', root + '/%61udio',
    '/api/online/materials/_capture', '/api/online/materials/' + 'a'.repeat(161), '/api/online/materials/../audio']) {
    assert.equal(api.sharedRoute(target, 'GET'), null);
  }
  for (const method of ['HEAD', 'get', 'DELETE', 'OPTIONS', 'POST']) assert.equal(api.sharedRoute(root + '/audio', method), null);
});

test('original byte-range normalization and malformed-range rejection remain unchanged', () => {
  for (const [value, selected] of [
    [undefined, { status: 200, start: 0, end: 9 }],
    ['bytes=01-02', { status: 206, start: 1, end: 2 }],
    ['bytes=2-', { status: 206, start: 2, end: 9 }],
    ['bytes=-3', { status: 206, start: 7, end: 9 }],
    ['bytes=3-99', { status: 206, start: 3, end: 9 }],
    ['bytes=-99', { status: 206, start: 0, end: 9 }],
  ]) assert.deepEqual(api.sharedByteRange(value, 10), selected);
  for (const value of [null, ['bytes=0-1'], 3, '', 'Bytes=0-1', 'bytes=0-1,3-4', 'bytes=-0',
    'bytes=-', 'bytes=9-2', 'bytes=10-', 'bytes=9007199254740992-', 'bytes=0-9007199254740992']) {
    assert.deepEqual(api.sharedByteRange(value, 10), { status: 416 });
  }
});

test('shared errors retain status, message and existing online error envelope without retry', () => {
  for (const [code, status] of [['INVALID', 400], ['FORBIDDEN', 403], ['NOT_FOUND', 404], ['CONFLICT', 409],
    ['NOT_READY', 409], ['CORRUPT', 503], ['BUSY', 429], ['UNAVAILABLE', 503]]) {
    const error = new api.SharedMaterialError(code), response = onlineErrorResponse(error);
    assert.equal(error.status, status);
    assert.equal(response.status, status);
    assert.deepEqual(response.body, { ok: false, error: { code: 'ONLINE_MATERIAL_' + code, message: error.message, automaticRetry: false } });
  }
  const unknown = new api.SharedMaterialError('LEGACY_UNKNOWN_CODE');
  assert.equal(unknown.code, 'ONLINE_MATERIAL_LEGACY_UNKNOWN_CODE');
  assert.equal(unknown.status, 400);
  assert.equal(unknown.message, new api.SharedMaterialError('INVALID').message);
});

test('list and material reads use the trusted actor and never schedule derived work', () => {
  const { ports, calls, list, material } = fixture();
  assert.equal(executeSharedMaterialRequest(ports, {
    target: '/api/online/classes/class-a/materials', method: 'GET', actor: 'alice', input: { actor: 'admin' },
  }), list);
  assert.deepEqual(executeSharedMaterialRequest(ports, { target: root, method: 'GET', actor: 'bob' }), {
    protocol: 'kdl.shared.v1', material,
  });
  assert.deepEqual(calls, [['list', 'alice', 'class-a'], ['material', 'bob', 'capture-a']]);
});

for (const [range, status, text, contentRange] of [[undefined, 200, '0123456789', undefined],
  ['bytes=2-5', 206, '2345', 'bytes 2-5/10'], ['bytes=99-', 416, '', 'bytes */10']]) {
  test('audio read keeps exact binary bytes and headers for status ' + status, () => {
    const { ports, calls, audio } = fixture();
    const value = executeSharedMaterialRequest(ports, { target: root + '/audio', method: 'GET', actor: 'alice', range });
    assert.equal(value.binary, true); assert.equal(value.status, status);
    assert.equal(value.type, audio.mimeType); assert.ok(Buffer.isBuffer(value.bytes));
    assert.equal(value.bytes.toString(), text);
    assert.deepEqual(value.headers, { 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', ETag: '"' + audio.sha256 + '"',
      ...(contentRange ? { 'Content-Range': contentRange } : {}) });
    if (status !== 416) assert.equal(value.bytes.buffer, audio.bytes.buffer);
    assert.deepEqual(calls, [['audio', 'alice', 'capture-a']]);
  });
}

for (const [suffix, method, operation] of [['source', 'PUT', 'source'], ['audio', 'PUT', 'putAudio'],
  ['transcript', 'PUT', 'transcript'], ['revisions', 'POST', 'revision']]) {
  test(suffix + ' write forwards original payload and schedules once only after accepted storage', () => {
    const { ports, calls, material } = fixture(), input = { actor: 'admin', unknown: 'validated by original store' };
    const bytes = Buffer.from('fictional original audio'), contentType = 'audio/webm;codecs=opus';
    const value = executeSharedMaterialRequest(ports, { target: root + '/' + suffix, method, actor: 'alice', input, bytes, contentType });
    assert.deepEqual(value, { protocol: 'kdl.shared.v1', material });
    assert.deepEqual(calls, [[operation, 'alice', 'capture-a', ...(suffix === 'audio' ? [bytes, contentType] : [input])],
      ['schedule', 'alice', 'capture-a']]);
    assert.equal(calls[0][3], suffix === 'audio' ? bytes : input);
  });
}

test('accepted write replay keeps the existing hook on each request without inventing a new operation', () => {
  const { ports, calls, material } = fixture();
  const input = { operationId: 'original-operation-id', expectedVersion: 2, text: '虚构修订' };
  const request = { target: root + '/revisions', method: 'POST', actor: 'alice', input };
  for (let index = 0; index < 2; index++) assert.deepEqual(executeSharedMaterialRequest(ports, request), { protocol: 'kdl.shared.v1', material });
  assert.deepEqual(calls, [['revision', 'alice', 'capture-a', input], ['schedule', 'alice', 'capture-a'],
    ['revision', 'alice', 'capture-a', input], ['schedule', 'alice', 'capture-a']]);
  assert.equal(request.input, input);
});

test('a derivation hook failure never rejects or retries a successfully stored original', () => {
  const { ports, calls, material } = fixture();
  ports.evidence.schedule = (actor, id) => { calls.push(['schedule-failed', actor, id]); throw Error('FICTIONAL_DERIVATION_UNAVAILABLE'); };
  const value = executeSharedMaterialRequest(ports, { target: root + '/transcript', method: 'PUT', actor: 'alice', input: { text: '虚构首文' } });
  assert.deepEqual(value, { protocol: 'kdl.shared.v1', material });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], ['schedule-failed', 'alice', 'capture-a']);
});

test('storage rejection passes through the original error and never schedules derived work', () => {
  const { ports, calls } = fixture(), failure = new api.SharedMaterialError('CONFLICT');
  ports.store.putAudio = () => { calls.push(['rejected']); throw failure; };
  assert.throws(() => executeSharedMaterialRequest(ports, { target: root + '/audio', method: 'PUT', actor: 'alice',
    bytes: Buffer.from('fictional') }), error => error === failure);
  assert.deepEqual(calls, [['rejected']]);
});

test('absent evidence leaves a successful source save intact and unknown routes touch no ports', () => {
  const { store, calls } = fixture();
  executeSharedMaterialRequest({ store }, { target: root + '/source', method: 'PUT', actor: 'alice', input: {} });
  assert.equal(calls.length, 1);
  calls.length = 0;
  assert.throws(() => executeSharedMaterialRequest({ store }, { target: root, method: 'DELETE', actor: 'alice' }), { code: 'ONLINE_MATERIAL_NOT_FOUND' });
  assert.deepEqual(calls, []);
});

function response() {
  return { headersSent: false, writableEnded: false, destroyed: false, status: null, headers: null, bytes: null,
    writeHead(status, headers) { this.headersSent = true; this.status = status; this.headers = headers; },
    end(bytes) { this.writableEnded = true; this.bytes = bytes; },
  };
}

test('same bridge map binds material context with binary sender and clears it after completion', async () => {
  const f = fixture(), request = { url: root + '/audio', method: 'GET' }, res = response(), sent = [];
  const context = { kind: 'materials', ports: f.ports, request: { target: request.url, method: request.method, actor: 'alice', range: 'bytes=2-5' },
    send() { throw Error('BINARY_MUST_NOT_USE_JSON_SENDER'); },
    sendBinary(value) { sent.push(value); res.writeHead(value.status, value.headers); res.end(value.bytes); },
    onError(error) { throw error; },
  };
  await invokeClassroomNitro(async (req, actualResponse) => {
    assert.equal(getClassroomNitroContext(req, actualResponse), null);
    assert.equal(getSharedMaterialNitroContext(req, response()), null);
    const bound = getSharedMaterialNitroContext(req, actualResponse);
    assert.equal(bound, context);
    bound.sendBinary(executeSharedMaterialRequest(bound.ports, bound.request));
  }, request, res, context);
  assert.equal(sent.length, 1); assert.equal(res.status, 206); assert.equal(res.bytes.toString(), '2345');
  assert.equal(getSharedMaterialNitroContext(request, res), null);
  assert.equal(getClassroomNitroContext(request, res), null);
});

test('old classroom context without a discriminator remains compatible and never binds as materials', async () => {
  const request = { url: '/api/online/session', method: 'GET' }, res = response();
  const context = { ports: {}, request: { target: request.url, method: request.method, actor: 'alice' },
    send(status, value) { res.writeHead(status, {}); res.end(value); }, onError(error) { throw error; },
  };
  await invokeClassroomNitro((req, actualResponse) => {
    assert.equal(getSharedMaterialNitroContext(req, actualResponse), null);
    assert.equal(getClassroomNitroContext(req, actualResponse), context);
    context.send(200, { protocol: 'kdl.online.v1' });
  }, request, res, context);
  assert.equal(res.status, 200); assert.equal(getClassroomNitroContext(request, res), null);
});

test('bridge rejects mismatched route families, missing binary sender and undeclared context kinds', async () => {
  for (const [kind, target, binary] of [['materials', '/api/online/session', true], [undefined, root, true],
    ['materials', root, false], ['unrecognized', '/api/online/session', true]]) {
    const request = { url: target, method: 'GET' }, res = response(); let invoked = false;
    const context = { kind, ports: {}, request: { target, method: 'GET', actor: 'alice' }, send() {},
      ...(binary ? { sendBinary() {} } : {}), onError(error) { throw error; } };
    await invokeClassroomNitro(() => { invoked = true; }, request, res, context);
    assert.equal(invoked, false); assert.equal(res.status, 500);
    assert.equal(getClassroomNitroContext(request, res), null); assert.equal(getSharedMaterialNitroContext(request, res), null);
  }
  assert.equal(isClassroomNitroRequest({ url: root, method: 'GET' }), false);
  assert.equal(isSharedMaterialNitroRequest({ url: '/api/online/session', method: 'GET' }), false);
});
