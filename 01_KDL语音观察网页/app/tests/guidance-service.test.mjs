import test from 'node:test';
import assert from 'node:assert/strict';
import * as compatibility from '../backend/m028-guidance-api.mjs';
import * as api from '../backend/core/guidance-api.mjs';
import { executeGuidanceRequest } from '../backend/core/guidance-service.mjs';
import { onlineErrorResponse } from '../backend/m028-online-api.mjs';
import { getClassroomNitroContext, getSharedMaterialNitroContext, getInterviewNitroContext,
  getEvidenceNitroContext, getGuidanceNitroContext, invokeClassroomNitro, isGuidanceNitroRequest } from '../backend/nitro/bridge.mjs';

const root = '/api/online/guidance', readPath = root + '?classId=class-a';
function fixture() {
  const calls = [], view = { schema: 'kdl.guidance.v1', classId: 'class-a', memberId: 'alice', available: false,
    state: { current: null, status: 'unavailable', notificationKey: null, retryAllowed: false, automaticRetry: false,
      history: [], stageReminder: null, stageStatus: {} }, context: { binding: 'original-binding', phase: 'P3', scope: { subjectIds: ['student-a'], indicatorIds: ['U001'] } },
    job: null, evidenceScope: 'classroom_reminders_only', personalScoreChanged: false };
  const store = {
    get(...args) { calls.push(['get', ...args]); return view; },
    execute(...args) { calls.push(['execute', ...args]); return view; },
    schedule(...args) { calls.push(['unexpected-schedule', ...args]); },
    idle() { calls.push(['unexpected-idle']); },
  };
  return { calls, view, store, ports: { store } };
}

test('legacy guidance entry retains all five exports, schema and original exact body limit', () => {
  assert.deepEqual(Object.keys(compatibility).sort(), ['GUIDANCE_BODY_BYTES', 'GUIDANCE_SCHEMA', 'GuidanceError', 'dispatchGuidanceRequest', 'guidanceRoute']);
  for (const name of Object.keys(compatibility)) assert.equal(compatibility[name], api[name]);
  assert.equal(api.GUIDANCE_SCHEMA, 'kdl.guidance.v1'); assert.equal(api.GUIDANCE_BODY_BYTES, 16384);
});

test('guidance routes retain the single exact query field and original ID and method restrictions', () => {
  assert.deepEqual(api.guidanceRoute(root, 'POST'), { kind: 'command' });
  assert.deepEqual(api.guidanceRoute(readPath, 'GET'), { kind: 'read', classId: 'class-a' });
  assert.equal(api.guidanceRoute(root + '?classId=' + 'a'.repeat(160), 'GET').classId.length, 160);
  for (const [path, method] of [[root, 'GET'], [root, 'PUT'], [root, 'post'], [readPath, 'POST'], [readPath, 'HEAD'],
    [readPath + '&actor=admin', 'GET'], [readPath + '&classId=class-a', 'GET'], [root + '?ClassId=class-a', 'GET'],
    [root + '?classId=%63lass-a', 'GET'], [root + '?&classId=class-a', 'GET'], [readPath + '&', 'GET'],
    [root + '?classId=', 'GET'], [root + '?classId=_bad', 'GET'], [root + '?classId=' + 'a'.repeat(161), 'GET'],
    [root + '/?classId=class-a', 'GET'], [null, 'GET'], [{}, 'GET'], [readPath, null]]) assert.equal(api.guidanceRoute(path, method), null);
});

test('seven guidance errors keep original status, code, message, fallback and automaticRetry false', () => {
  for (const [code, status] of [['INVALID', 400], ['FORBIDDEN', 403], ['CONFLICT', 409], ['UNAVAILABLE', 503],
    ['OUTCOME_UNKNOWN', 409], ['RETRY_REQUIRED', 409], ['BUSY', 429]]) {
    const error = new api.GuidanceError(code), response = onlineErrorResponse(error);
    assert.equal(error.status, status); assert.equal(response.status, status);
    assert.deepEqual(response.body, { ok: false, error: { code: 'ONLINE_GUIDANCE_' + code, message: error.message, automaticRetry: false } });
  }
  const fallback = new api.GuidanceError('LEGACY_UNKNOWN');
  assert.equal(fallback.status, 400); assert.equal(fallback.code, 'ONLINE_GUIDANCE_LEGACY_UNKNOWN');
  assert.equal(fallback.message, new api.GuidanceError('INVALID').message);
});

test('reminder GET only calls get with trusted actor and preserves the complete view and provenance', () => {
  const f = fixture();
  assert.equal(executeGuidanceRequest(f.ports, { target: readPath, method: 'GET', actor: 'alice', input: { actor: 'admin' } }), f.view);
  assert.deepEqual(f.calls, [['get', 'alice', 'class-a']]);
  assert.equal(f.view.evidenceScope, 'classroom_reminders_only'); assert.equal(f.view.personalScoreChanged, false);
  assert.equal(f.view.state.automaticRetry, false);
});

for (const action of ['refresh', 'next', 'retry', 'keep-stage']) {
  test(action + ' forwards one original top-level command with no additional scheduling or pump', () => {
    const f = fixture(), input = Object.freeze({ schema: api.GUIDANCE_SCHEMA, classId: 'class-a', operationId: 'original-' + action, action });
    assert.equal(executeGuidanceRequest(f.ports, { target: root, method: 'POST', actor: 'alice', input }), f.view);
    assert.deepEqual(f.calls, [['execute', 'alice', input]]); assert.equal(f.calls[0][2], input);
  });
}

test('guidance service delegates all unknown JSON validation to the original store without a replacement request', () => {
  const f = fixture(), failure = new api.GuidanceError('INVALID');
  f.store.execute = (...args) => { f.calls.push(['execute', ...args]); throw failure; };
  assert.throws(() => executeGuidanceRequest(f.ports, { target: root, method: 'POST', actor: 'alice', input: null }), error => error === failure);
  assert.deepEqual(f.calls, [['execute', 'alice', null]]);
});

test('receipt replay returns the current projected view while keeping the original operation ID', () => {
  const f = fixture(), input = { schema: api.GUIDANCE_SCHEMA, classId: 'class-a', operationId: 'original-operation', action: 'next' };
  const request = { target: root, method: 'POST', actor: 'alice', input };
  assert.equal(executeGuidanceRequest(f.ports, request), f.view);
  const latest = { ...f.view, context: { ...f.view.context, phase: 'P5', binding: 'new-binding' } };
  f.store.execute = (...args) => { f.calls.push(['execute', ...args]); return latest; };
  assert.equal(executeGuidanceRequest(f.ports, request), latest);
  assert.deepEqual(f.calls, [['execute', 'alice', input], ['execute', 'alice', input]]);
});

test('unknown reminder and stage information remain intact without a new paid action', () => {
  const f = fixture(); f.view.state.status = 'outcome_unknown';
  f.view.state.stageReminder = { id: 'original-reminder', stage: 'P5', reason: 'ending_frequency', notificationKey: 'original-reminder', question: '虚构阶段提醒' };
  f.view.job = { id: 'original-paid-job', status: 'outcome_unknown', binding: 'original-binding', retryAllowed: false, automaticRetry: false };
  assert.equal(executeGuidanceRequest(f.ports, { target: readPath, method: 'GET', actor: 'alice' }), f.view);
  assert.equal(f.view.job.id, 'original-paid-job'); assert.equal(f.view.state.stageReminder.notificationKey, 'original-reminder');
  assert.deepEqual(f.calls, [['get', 'alice', 'class-a']]);
});

test('original unknown, rejected and busy command errors are never translated into retry or success', () => {
  for (const code of ['OUTCOME_UNKNOWN', 'RETRY_REQUIRED', 'BUSY', 'FORBIDDEN']) {
    const f = fixture(), failure = new api.GuidanceError(code);
    f.store.execute = (...args) => { f.calls.push(['execute', ...args]); throw failure; };
    assert.throws(() => executeGuidanceRequest(f.ports, { target: root, method: 'POST', actor: 'alice', input: { action: 'retry' } }), error => error === failure);
    assert.equal(f.calls.length, 1);
  }
});

test('unsupported reminder target retains INVALID semantics and touches no ports', () => {
  const f = fixture();
  assert.throws(() => executeGuidanceRequest(f.ports, { target: readPath + '&extra=1', method: 'GET', actor: 'alice' }), { code: 'ONLINE_GUIDANCE_INVALID' });
  assert.deepEqual(f.calls, []);
});

function response() {
  return { headersSent: false, writableEnded: false, destroyed: false, status: null, bytes: null,
    writeHead(status) { this.headersSent = true; this.status = status; }, end(bytes) { this.writableEnded = true; this.bytes = bytes; } };
}
function context(f, req, res) {
  return { kind: 'guidance', ports: f.ports, request: { target: req.url, method: req.method, actor: 'alice' },
    send(status, value) { res.writeHead(status); res.end(value); }, onError(error) { throw error; } };
}

test('guidance JSON context shares the private bridge, excludes four other getters and requires no binary sender', async () => {
  const f = fixture(), req = { url: readPath, method: 'GET' }, res = response(), ctx = context(f, req, res);
  await invokeClassroomNitro((request, actualResponse) => {
    assert.equal(getGuidanceNitroContext(request, response()), null); assert.equal(getGuidanceNitroContext(request, actualResponse), ctx);
    for (const getter of [getClassroomNitroContext, getSharedMaterialNitroContext, getInterviewNitroContext, getEvidenceNitroContext]) assert.equal(getter(request, actualResponse), null);
    ctx.send(200, executeGuidanceRequest(ctx.ports, ctx.request));
  }, req, res, ctx);
  assert.equal(res.status, 200); assert.equal(res.bytes, f.view); assert.equal(f.calls.length, 1);
  assert.equal(getGuidanceNitroContext(req, res), null);
});

test('guidance bridge rejects cross-family kind, untrusted raw query, method and actor before listener execution', async () => {
  for (const mutate of [c => { c.kind = 'evidence'; }, c => { c.kind = 'classroom'; }, c => { c.kind = 'materials'; },
    c => { c.kind = 'interviews'; }, c => { c.kind = 'unknown'; }, c => { c.request.target += '&actor=admin'; },
    c => { c.request.method = 'POST'; }, c => { c.request.actor = ''; }]) {
    const f = fixture(), req = { url: readPath, method: 'GET' }, res = response(), ctx = context(f, req, res); mutate(ctx);
    let invoked = false; await invokeClassroomNitro(() => { invoked = true; }, req, res, ctx);
    assert.equal(invoked, false); assert.equal(res.status, 500); assert.deepEqual(f.calls, []);
  }
  for (const [url, method] of [[readPath + '&actor=admin', 'GET'], [root + '?classId=%63lass-a', 'GET'], [readPath, 'HEAD']]) assert.equal(isGuidanceNitroRequest({ url, method }), false);
});

test('guidance context is unavailable after raw-query mutation and is cleaned on handled original failure', async () => {
  const f = fixture(), req = { url: readPath, method: 'GET' }, res = response(), ctx = context(f, req, res), failure = new api.GuidanceError('OUTCOME_UNKNOWN'), errors = [];
  ctx.onError = error => { errors.push(error); res.writeHead(error.status); res.end(error.code); };
  await invokeClassroomNitro((request, actualResponse) => {
    request.url += '&actor=admin'; assert.equal(getGuidanceNitroContext(request, actualResponse), null); throw failure;
  }, req, res, ctx);
  assert.deepEqual(errors, [failure]); assert.equal(res.status, 409); assert.deepEqual(f.calls, []);
  assert.equal(getGuidanceNitroContext(req, res), null);
});
