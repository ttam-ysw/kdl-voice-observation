import test from 'node:test';
import assert from 'node:assert/strict';
import * as compatibility from '../backend/m028-interview-api.mjs';
import * as api from '../backend/core/interview-api.mjs';
import { executeInterviewRequest } from '../backend/core/interview-service.mjs';
import { onlineErrorResponse } from '../backend/m028-online-api.mjs';
import { getClassroomNitroContext, getSharedMaterialNitroContext, getInterviewNitroContext,
  invokeClassroomNitro, isInterviewNitroRequest } from '../backend/nitro/bridge.mjs';

const root = '/api/online/interviews';
const detail = root + '?classId=class-a&interviewId=interview-a';
const audioTarget = root + '/audio?classId=class-a&interviewId=interview-a&chunkId=chunk-a';
function fixture() {
  const calls = [], interview = { id: 'interview-a', classId: 'class-a', version: 3, state: 'paused' };
  const audio = { bytes: Buffer.from('0123456789'), mimeType: 'audio/mp4;codecs=mp4a.40.2', sha256: 'a'.repeat(64) };
  const result = { schema: 'kdl.interview.v1', interview };
  const list = { schema: 'kdl.interview.v1', classId: 'class-a', interviews: [interview], profiles: [], outline: null,
    capabilities: { cloudTranscription: false, cloudClassification: false, interviewFollowup: false, voiceprintRegistration: false } };
  const store = {
    execute(actor, input) { calls.push(['execute', actor, input]); return result; },
    list(actor, id) { calls.push(['list', actor, id]); return list; },
    interview(actor, classId, id) { calls.push(['interview', actor, classId, id]); return interview; },
    putAudio(actor, classId, id, chunkId, bytes, contentType) {
      calls.push(['putAudio', actor, classId, id, chunkId, bytes, contentType]); return interview;
    },
    audio(actor, classId, id, chunkId) { calls.push(['audio', actor, classId, id, chunkId]); return audio; },
    schedule(...args) { calls.push(['unexpected-schedule', ...args]); },
    scheduleFollowup(...args) { calls.push(['unexpected-followup', ...args]); },
  };
  const ports = { store, evidence: { schedule(...args) { calls.push(['unexpected-evidence', ...args]); } } };
  return { calls, interview, audio, result, list, store, ports };
}

test('legacy interview entry keeps the five original exports and original frozen limits', () => {
  assert.deepEqual(Object.keys(compatibility).sort(), ['INTERVIEW_LIMITS', 'INTERVIEW_SCHEMA', 'InterviewError',
    'dispatchInterviewRequest', 'interviewRoute']);
  for (const name of Object.keys(compatibility)) assert.equal(compatibility[name], api[name]);
  assert.equal(api.INTERVIEW_SCHEMA, 'kdl.interview.v1');
  assert.deepEqual(api.INTERVIEW_LIMITS, { jsonBytes: 1600000, audioBytes: 16 * 1024 * 1024 });
  assert.ok(Object.isFrozen(api.INTERVIEW_LIMITS));
});

test('all five interview routes preserve query order, separators and original maximum IDs', () => {
  assert.deepEqual(api.interviewRoute(root, 'POST'), { kind: 'command' });
  assert.deepEqual(api.interviewRoute(root + '?classId=class-a', 'GET'), { kind: 'list', classId: 'class-a' });
  assert.deepEqual(api.interviewRoute(detail, 'GET'), { kind: 'detail', classId: 'class-a', interviewId: 'interview-a' });
  for (const [method, kind] of [['GET', 'audioRead'], ['PUT', 'audioWrite']]) {
    assert.deepEqual(api.interviewRoute(audioTarget, method), { kind, classId: 'class-a', interviewId: 'interview-a', chunkId: 'chunk-a' });
    assert.deepEqual(api.interviewRoute(root + '/audio?chunkId=chunk-a&interviewId=interview-a&classId=class-a', method),
      { kind, classId: 'class-a', interviewId: 'interview-a', chunkId: 'chunk-a' });
  }
  assert.deepEqual(api.interviewRoute(root + '?&classId=class-a&&', 'GET'), { kind: 'list', classId: 'class-a' });
  const id = 'a'.repeat(160);
  assert.deepEqual(api.interviewRoute(root + '?classId=' + id, 'GET'), { kind: 'list', classId: id });
});

test('raw route rejects encoded, duplicate, unsupported and ambiguous queries without normalization', () => {
  for (const [target, method] of [
    [root, 'GET'], [root, 'PUT'], [root, 'HEAD'], [root, 'post'], [detail, 'POST'], [detail, 'PUT'],
    [audioTarget, 'POST'], [audioTarget, 'HEAD'], [root + '?', 'GET'],
    [root + '?classId=class-a?interviewId=interview-a', 'GET'], [root + '?classId=class-a&classId=class-a', 'GET'],
    [root + '?classId=%63lass-a', 'GET'], [root + '?classId=class+a', 'GET'], [root + '?classId=class-a&actor=admin', 'GET'],
    [root + '?classId=', 'GET'], [root + '?classId=_invalid', 'GET'], [root + '?classId=' + 'a'.repeat(161), 'GET'],
    [root + '?classId=class-a&chunkId=chunk-a', 'GET'], [root + '/audio?classId=class-a&interviewId=interview-a', 'GET'],
    ['/app' + detail, 'GET'], [root + '/?classId=class-a', 'GET'], [root + '?ClassId=class-a', 'GET'],
    [null, 'GET'], [undefined, 'PUT'],
  ]) assert.equal(api.interviewRoute(target, method), null, String(target) + ' ' + method);
});

test('eight interview errors keep their original public envelope and fallback', () => {
  for (const [code, status] of [['INVALID', 400], ['FORBIDDEN', 403], ['NOT_FOUND', 404], ['CONFLICT', 409],
    ['NOT_READY', 409], ['CORRUPT', 503], ['UNAVAILABLE', 503], ['BUSY', 429]]) {
    const error = new api.InterviewError(code), response = onlineErrorResponse(error);
    assert.equal(error.status, status); assert.equal(response.status, status);
    assert.deepEqual(response.body, { ok: false, error: { code: 'ONLINE_INTERVIEW_' + code,
      message: error.message, automaticRetry: false } });
  }
  const unknown = new api.InterviewError('LEGACY_UNKNOWN_CODE');
  assert.equal(unknown.status, 400); assert.equal(unknown.code, 'ONLINE_INTERVIEW_LEGACY_UNKNOWN_CODE');
  assert.equal(unknown.message, new api.InterviewError('INVALID').message);
});

test('list and detail reads retain trusted actor, response shape and absence of scheduling', () => {
  const { ports, calls, list, interview } = fixture();
  assert.equal(executeInterviewRequest(ports, { target: root + '?classId=class-a', method: 'GET', actor: 'alice', input: { actor: 'admin' } }), list);
  assert.deepEqual(executeInterviewRequest(ports, { target: detail, method: 'GET', actor: 'bob' }), { schema: api.INTERVIEW_SCHEMA, interview });
  assert.deepEqual(calls, [['list', 'alice', 'class-a'], ['interview', 'bob', 'class-a', 'interview-a']]);
});

test('all thirteen command actions forward one unknown original request to the sole store owner', () => {
  const { ports, calls, result } = fixture();
  for (const action of ['saveBaseOutline', 'voiceprint', 'create', 'classify', 'followup', 'setState', 'registerChunk',
    'addManualTurn', 'reviseTurn', 'bindSpeaker', 'deferSpeaker', 'saveEvidence', 'saveOutline']) {
    const input = { schema: api.INTERVIEW_SCHEMA, action, operationId: 'original-' + action, actor: 'admin',
      payload: { classId: 'class-a', interviewId: 'interview-a', retry: false, extraUnknown: 'store validation owns this' } };
    assert.equal(executeInterviewRequest(ports, { target: root, method: 'POST', actor: 'alice', input }), result);
    assert.deepEqual(calls.splice(0), [['execute', 'alice', input]]);
  }
  assert.equal(executeInterviewRequest(ports, { target: root, method: 'POST', actor: 'alice', input: null }), result);
  assert.deepEqual(calls, [['execute', 'alice', null]]);
});

test('receipt replay preserves original operation and saved response without adding hooks or retries', () => {
  const { ports, calls, result } = fixture(), input = { schema: api.INTERVIEW_SCHEMA, action: 'classify',
    operationId: 'original-operation', payload: { classId: 'class-a', interviewId: 'interview-a', retry: true, previousJobId: 'failed-original-job' } };
  const request = { target: root, method: 'POST', actor: 'alice', input };
  assert.equal(executeInterviewRequest(ports, request), result); assert.equal(executeInterviewRequest(ports, request), result);
  assert.deepEqual(calls, [['execute', 'alice', input], ['execute', 'alice', input]]);
  assert.equal(calls[0][2], input); assert.equal(calls[1][2], input);
});

test('unknown paid result is returned unchanged with exactly one store call', () => {
  const { ports, calls, result } = fixture();
  result.interview = { ...result.interview, processing: { status: 'unknown', jobId: 'original-job', automaticRetry: false } };
  assert.equal(executeInterviewRequest(ports, { target: root, method: 'POST', actor: 'alice',
    input: { action: 'followup', operationId: 'original-operation', payload: { retry: false } } }), result);
  assert.equal(calls.length, 1); assert.equal(result.interview.processing.status, 'unknown');
});

for (const [range, status, text, contentRange] of [[undefined, 200, '0123456789', undefined],
  ['bytes=2-5', 206, '2345', 'bytes 2-5/10'], ['bytes=-3', 206, '789', 'bytes 7-9/10'],
  ['bytes=7-99', 206, '789', 'bytes 7-9/10'], ['bytes=99-', 416, '', 'bytes */10']]) {
  test('audio read retains exact original bytes and headers for ' + String(range), () => {
    const { ports, calls, audio } = fixture();
    const value = executeInterviewRequest(ports, { target: audioTarget, method: 'GET', actor: 'alice', range });
    assert.equal(value.binary, true); assert.equal(value.status, status); assert.equal(value.type, audio.mimeType);
    assert.ok(Buffer.isBuffer(value.bytes)); assert.equal(value.bytes.toString(), text);
    assert.deepEqual(value.headers, { 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', ETag: '"' + audio.sha256 + '"',
      ...(contentRange ? { 'Content-Range': contentRange } : {}) });
    if (status !== 416) assert.equal(value.bytes.buffer, audio.bytes.buffer);
    assert.deepEqual(calls, [['audio', 'alice', 'class-a', 'interview-a', 'chunk-a']]);
  });
}

test('malformed ranges produce original empty 416 without new scheduling', () => {
  for (const range of [null, ['bytes=0-1'], 'Bytes=0-1', 'bytes=0-1,3-4', 'bytes=-0', 'bytes=-', 'bytes=9-2', 'bytes=9007199254740992-']) {
    const { ports, calls } = fixture();
    const value = executeInterviewRequest(ports, { target: audioTarget, method: 'GET', actor: 'alice', range });
    assert.equal(value.status, 416); assert.equal(value.bytes.length, 0); assert.equal(value.headers['Content-Range'], 'bytes */10');
    assert.equal(calls.length, 1);
  }
});

test('audio writes preserve chunk key, original bytes and MIME without adding a post-save scheduler', () => {
  const { ports, calls, interview } = fixture(), bytes = Buffer.from('fictional original interview chunk');
  const contentType = 'video/webm;codecs=opus';
  for (let replay = 0; replay < 2; replay++) {
    assert.deepEqual(executeInterviewRequest(ports, { target: audioTarget, method: 'PUT', actor: 'alice', bytes, contentType }),
      { schema: api.INTERVIEW_SCHEMA, interview });
  }
  assert.deepEqual(calls, Array.from({ length: 2 }, () => ['putAudio', 'alice', 'class-a', 'interview-a', 'chunk-a', bytes, contentType]));
  assert.equal(calls[0][5], bytes);
});

test('store rejection and ambiguous failure propagate the exact instance without retries', () => {
  for (const name of ['execute', 'putAudio', 'audio']) {
    const { ports, calls } = fixture(), failure = Object.assign(new api.InterviewError('BUSY'), { outcomeUnknown: true });
    ports.store[name] = (...args) => { calls.push([name, ...args]); throw failure; };
    const request = name === 'execute' ? { target: root, method: 'POST', input: {} }
      : { target: audioTarget, method: name === 'audio' ? 'GET' : 'PUT', bytes: Buffer.from('fictional') };
    assert.throws(() => executeInterviewRequest(ports, { ...request, actor: 'alice' }), error => error === failure);
    assert.equal(calls.length, 1);
  }
});

test('unsupported route touches no injected store, scheduler or capture owner', () => {
  const { ports, calls } = fixture();
  assert.throws(() => executeInterviewRequest(ports, { target: audioTarget, method: 'POST', actor: 'alice' }), { code: 'ONLINE_INTERVIEW_NOT_FOUND' });
  assert.deepEqual(calls, []);
});

function response() {
  return { headersSent: false, writableEnded: false, destroyed: false, status: null, headers: null, bytes: null,
    writeHead(status, headers) { this.headersSent = true; this.status = status; this.headers = headers; },
    end(bytes) { this.writableEnded = true; this.bytes = bytes; },
  };
}
function interviewContext(f, request, res) {
  return { kind: 'interviews', ports: f.ports, request: { target: request.url, method: request.method, actor: 'alice' },
    send(status, value) { res.writeHead(status, {}); res.end(value); },
    sendBinary(value) { res.writeHead(value.status, value.headers); res.end(value.bytes); },
    onError(error) { throw error; } };
}

test('one private bridge map binds interview JSON context and clears all getters afterward', async () => {
  const f = fixture(), request = { url: root + '?classId=class-a', method: 'GET' }, res = response();
  const context = interviewContext(f, request, res);
  await invokeClassroomNitro((req, actualResponse) => {
    assert.equal(getClassroomNitroContext(req, actualResponse), null); assert.equal(getSharedMaterialNitroContext(req, actualResponse), null);
    assert.equal(getInterviewNitroContext(req, response()), null);
    const bound = getInterviewNitroContext(req, actualResponse); assert.equal(bound, context);
    bound.send(200, executeInterviewRequest(bound.ports, bound.request));
  }, request, res, context);
  assert.equal(res.status, 200); assert.equal(res.bytes, f.list); assert.equal(f.calls.length, 1);
  assert.equal(getInterviewNitroContext(request, res), null); assert.equal(getClassroomNitroContext(request, res), null);
  assert.equal(getSharedMaterialNitroContext(request, res), null);
});

test('interview binary bridge retains Range and uses only the binary sender', async () => {
  const f = fixture(), request = { url: audioTarget, method: 'GET' }, res = response(), context = interviewContext(f, request, res);
  context.request.range = 'bytes=2-5'; context.send = () => { throw Error('BINARY_MUST_NOT_USE_JSON_SENDER'); };
  await invokeClassroomNitro((req, actualResponse) => {
    const bound = getInterviewNitroContext(req, actualResponse);
    bound.sendBinary(executeInterviewRequest(bound.ports, bound.request));
  }, request, res, context);
  assert.equal(res.status, 206); assert.equal(res.bytes.toString(), '2345'); assert.equal(f.calls.length, 1);
  assert.equal(getInterviewNitroContext(request, res), null);
});

test('bridge keeps prior classroom and material context shapes and excludes interview getters', async () => {
  for (const kind of [undefined, 'classroom', 'materials']) {
    const target = kind === 'materials' ? '/api/online/classes/class-a/materials' : '/api/online/session';
    const request = { url: target, method: 'GET' }, res = response(), context = { kind, ports: {},
      request: { target, method: 'GET', actor: 'alice' }, send() { res.writeHead(200, {}); res.end('ok'); },
      sendBinary() {}, onError(error) { throw error; } };
    await invokeClassroomNitro((req, actualResponse) => {
      assert.equal(getInterviewNitroContext(req, actualResponse), null);
      assert.equal(kind === 'materials' ? getSharedMaterialNitroContext(req, actualResponse) : getClassroomNitroContext(req, actualResponse), context);
      context.send();
    }, request, res, context);
    assert.equal(res.status, 200);
  }
});

test('bridge rejects wrong kind, query, method, actor and absent binary sender before listener execution', async () => {
  for (const mutate of [
    context => { context.kind = 'classroom'; }, context => { context.kind = 'materials'; },
    context => { context.kind = 'other'; }, context => { delete context.sendBinary; },
    context => { context.request.target += '&extra=bad'; }, context => { context.request.method = 'PUT'; },
    context => { context.request.actor = ''; },
  ]) {
    const f = fixture(), request = { url: audioTarget, method: 'GET' }, res = response(), context = interviewContext(f, request, res);
    mutate(context); let invoked = false;
    await invokeClassroomNitro(() => { invoked = true; }, request, res, context);
    assert.equal(invoked, false); assert.equal(res.status, 500); assert.deepEqual(f.calls, []);
    assert.equal(getInterviewNitroContext(request, res), null);
  }
  for (const [url, method] of [[audioTarget + '&extra=bad', 'GET'], [audioTarget.replace('class-a', '%63lass-a'), 'GET'],
    [audioTarget, 'HEAD'], ['/api/online/session', 'GET']]) assert.equal(isInterviewNitroRequest({ url, method }), false);
});

test('bound interview context cannot survive raw-query mutation or listener failure', async () => {
  const f = fixture(), request = { url: audioTarget, method: 'GET' }, res = response(), context = interviewContext(f, request, res);
  const failure = new api.InterviewError('FORBIDDEN'), errors = [];
  context.onError = error => { errors.push(error); res.writeHead(error.status, {}); res.end(error.code); };
  await invokeClassroomNitro((req, actualResponse) => {
    const original = req.url; req.url += '&extra=bad';
    assert.equal(getInterviewNitroContext(req, actualResponse), null); req.url = original;
    assert.equal(getInterviewNitroContext(req, actualResponse), context); throw failure;
  }, request, res, context);
  assert.deepEqual(errors, [failure]); assert.equal(res.status, 403); assert.deepEqual(f.calls, []);
  assert.equal(getInterviewNitroContext(request, res), null);
});
