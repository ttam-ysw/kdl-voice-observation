import test from 'node:test';
import assert from 'node:assert/strict';
import * as compatibility from '../backend/m028-evidence-api.mjs';
import * as api from '../backend/core/evidence-api.mjs';
import { executeEvidenceRequest } from '../backend/core/evidence-service.mjs';
import { onlineErrorResponse } from '../backend/m028-online-api.mjs';
import { getClassroomNitroContext, getSharedMaterialNitroContext, getInterviewNitroContext,
  getEvidenceNitroContext, getGuidanceNitroContext, invokeClassroomNitro, isEvidenceNitroRequest } from '../backend/nitro/bridge.mjs';

const root = '/api/online/materials/capture-a';
function fixture() {
  const calls = [], bundle = { protocol: 'kdl.evidence.v1', materialId: 'capture-a', revision: 3,
    status: 'complete', available: true, current: null, history: [], jobs: [] };
  const list = { protocol: 'kdl.evidence.v1', classId: 'class-a', bundles: [bundle] };
  const store = {
    list(...args) { calls.push(['list', ...args]); return list; },
    read(...args) { calls.push(['read', ...args]); return bundle; },
    revise(...args) { calls.push(['revise', ...args]); return bundle; },
    classify(...args) { calls.push(['classify', ...args]); return bundle; },
    schedule(...args) { calls.push(['unexpected-schedule', ...args]); },
  };
  return { calls, bundle, list, store, ports: { store,
    guidance: { schedule(...args) { calls.push(['unexpected-guidance', ...args]); } } } };
}

test('legacy evidence entry keeps all five exports and the exact original protocol and limit', () => {
  assert.deepEqual(Object.keys(compatibility).sort(), ['EVIDENCE_BODY_BYTES', 'EVIDENCE_PROTOCOL', 'EvidenceError', 'dispatchEvidenceRequest', 'evidenceRoute']);
  for (const name of Object.keys(compatibility)) assert.equal(compatibility[name], api[name]);
  assert.equal(api.EVIDENCE_PROTOCOL, 'kdl.evidence.v1'); assert.equal(api.EVIDENCE_BODY_BYTES, 1024 * 1024);
});

test('all four evidence routes keep raw paths, methods, ID limits and query rejection', () => {
  assert.deepEqual(api.evidenceRoute('/api/online/classes/class-a/evidence', 'GET'), { kind: 'list', classId: 'class-a' });
  for (const [suffix, method, kind] of [['evidence', 'GET', 'read'], ['evidence-revisions', 'POST', 'revise'], ['classification', 'POST', 'classify']]) {
    assert.deepEqual(api.evidenceRoute(root + '/' + suffix, method), { kind, materialId: 'capture-a' });
  }
  assert.equal(api.evidenceRoute('/api/online/materials/' + 'a'.repeat(160) + '/evidence', 'GET').materialId.length, 160);
  for (const [target, method] of [[root + '/evidence?actor=admin', 'GET'], [root + '/classification', 'GET'],
    [root + '/evidence', 'HEAD'], [root + '/evidence', 'PUT'], [root + '/evidence-revisions', 'post'],
    ['/api/online/classes/class-a/evidence', 'POST'], ['/api/online/materials/_bad/evidence', 'GET'],
    ['/api/online/materials/' + 'a'.repeat(161) + '/evidence', 'GET'], [root + '/%65vidence', 'GET'],
    [root + '/evidence/', 'GET'], [null, 'GET'], [undefined, undefined]]) assert.equal(api.evidenceRoute(target, method), null);
});

test('all eight evidence errors retain original status, code, message and nonretry envelope', () => {
  for (const [code, status] of [['INVALID', 400], ['FORBIDDEN', 403], ['CONFLICT', 409], ['NOT_READY', 409],
    ['UNAVAILABLE', 503], ['BUSY', 429], ['RETRY_REQUIRED', 409], ['OUTCOME_UNKNOWN', 409]]) {
    const error = new api.EvidenceError(code), response = onlineErrorResponse(error);
    assert.equal(error.status, status); assert.equal(response.status, status);
    assert.deepEqual(response.body, { ok: false, error: { code: 'ONLINE_EVIDENCE_' + code, message: error.message, automaticRetry: false } });
  }
  const fallback = new api.EvidenceError('LEGACY_UNKNOWN');
  assert.equal(fallback.status, 400); assert.equal(fallback.code, 'ONLINE_EVIDENCE_LEGACY_UNKNOWN');
  assert.equal(fallback.message, new api.EvidenceError('INVALID').message);
});

test('list and read forward only the trusted actor and return the store response without projection', () => {
  const f = fixture();
  assert.equal(executeEvidenceRequest(f.ports, { target: '/api/online/classes/class-a/evidence', method: 'GET', actor: 'alice', input: { actor: 'admin' } }), f.list);
  assert.equal(executeEvidenceRequest(f.ports, { target: root + '/evidence', method: 'GET', actor: 'bob' }), f.bundle);
  assert.deepEqual(f.calls, [['list', 'alice', 'class-a'], ['read', 'bob', 'capture-a']]);
});

for (const [suffix, kind] of [['evidence-revisions', 'revise'], ['classification', 'classify']]) {
  test(kind + ' keeps original unknown input, operation ID and one store execution without new scheduling', () => {
    const f = fixture(), input = Object.freeze({ operationId: 'original-operation', expectedSourceVersion: 2,
      expectedRevision: 1, actor: 'admin', ...(kind === 'revise' ? { units: [], reason: 'fictional' } : { retry: true }) });
    const request = { target: root + '/' + suffix, method: 'POST', actor: 'alice', input };
    assert.equal(executeEvidenceRequest(f.ports, request), f.bundle);
    assert.deepEqual(f.calls, [[kind, 'alice', 'capture-a', input]]); assert.equal(f.calls[0][3], input);
  });
}

test('accepted operation replay reads the current bundle rather than caching the first response', () => {
  const f = fixture(), input = { operationId: 'original-operation', expectedSourceVersion: 2, expectedRevision: 1, units: [] };
  const request = { target: root + '/evidence-revisions', method: 'POST', actor: 'alice', input };
  assert.equal(executeEvidenceRequest(f.ports, request).revision, 3);
  const latest = { ...f.bundle, revision: 7, status: 'stale' };
  f.store.revise = (...args) => { f.calls.push(['revise', ...args]); return latest; };
  assert.equal(executeEvidenceRequest(f.ports, request), latest);
  assert.deepEqual(f.calls, [['revise', 'alice', 'capture-a', input], ['revise', 'alice', 'capture-a', input]]);
});

test('unknown classification status and original binding remain unchanged and do not submit again', () => {
  const f = fixture(); f.bundle.status = 'unknown';
  f.bundle.jobs = [{ id: 'original-paid-job', materialId: 'capture-a', sourceVersion: 2, sourceHash: 'a'.repeat(64), status: 'outcome_unknown' }];
  assert.equal(executeEvidenceRequest(f.ports, { target: root + '/evidence', method: 'GET', actor: 'alice' }), f.bundle);
  assert.equal(f.bundle.jobs[0].id, 'original-paid-job'); assert.equal(f.bundle.jobs[0].status, 'outcome_unknown');
  assert.deepEqual(f.calls, [['read', 'alice', 'capture-a']]);
});

test('storage validation and uncertain errors propagate unchanged without a second call', () => {
  for (const code of ['INVALID', 'FORBIDDEN', 'CONFLICT', 'OUTCOME_UNKNOWN']) {
    const f = fixture(), failure = new api.EvidenceError(code);
    f.store.classify = (...args) => { f.calls.push(['classify', ...args]); throw failure; };
    assert.throws(() => executeEvidenceRequest(f.ports, { target: root + '/classification', method: 'POST', actor: 'alice', input: null }), error => error === failure);
    assert.equal(f.calls.length, 1);
  }
});

test('unknown evidence route touches no store or scheduler and retains INVALID semantics', () => {
  const f = fixture();
  assert.throws(() => executeEvidenceRequest(f.ports, { target: root + '/classification', method: 'PUT', actor: 'alice' }), { code: 'ONLINE_EVIDENCE_INVALID' });
  assert.deepEqual(f.calls, []);
});

function response() {
  return { headersSent: false, writableEnded: false, destroyed: false, status: null, bytes: null,
    writeHead(status) { this.headersSent = true; this.status = status; }, end(bytes) { this.writableEnded = true; this.bytes = bytes; } };
}
function context(f, req, res) {
  return { kind: 'evidence', ports: f.ports, request: { target: req.url, method: req.method, actor: 'alice' },
    send(status, value) { res.writeHead(status); res.end(value); }, onError(error) { throw error; } };
}

test('private bridge binds evidence JSON without binary authority and clears it after completion', async () => {
  const f = fixture(), req = { url: root + '/evidence', method: 'GET' }, res = response(), ctx = context(f, req, res);
  await invokeClassroomNitro((request, actualResponse) => {
    assert.equal(getEvidenceNitroContext(request, response()), null);
    assert.equal(getEvidenceNitroContext(request, actualResponse), ctx);
    for (const getter of [getClassroomNitroContext, getSharedMaterialNitroContext, getInterviewNitroContext, getGuidanceNitroContext]) assert.equal(getter(request, actualResponse), null);
    ctx.send(200, executeEvidenceRequest(ctx.ports, ctx.request));
  }, req, res, ctx);
  assert.equal(res.status, 200); assert.equal(res.bytes, f.bundle); assert.equal(f.calls.length, 1);
  assert.equal(getEvidenceNitroContext(req, res), null);
});

test('evidence bridge rejects cross-family contexts, altered raw request, empty actor and unsupported method before dispatch', async () => {
  for (const mutate of [c => { c.kind = 'guidance'; }, c => { c.kind = 'materials'; }, c => { c.kind = 'interviews'; },
    c => { c.kind = 'classroom'; }, c => { c.kind = 'unrecognized'; }, c => { c.request.target += '?actor=admin'; },
    c => { c.request.method = 'POST'; }, c => { c.request.actor = ''; }]) {
    const f = fixture(), req = { url: root + '/evidence', method: 'GET' }, res = response(), ctx = context(f, req, res); mutate(ctx);
    let invoked = false; await invokeClassroomNitro(() => { invoked = true; }, req, res, ctx);
    assert.equal(invoked, false); assert.equal(res.status, 500); assert.deepEqual(f.calls, []);
  }
  assert.equal(isEvidenceNitroRequest({ url: root + '/evidence?classId=class-a', method: 'GET' }), false);
  assert.equal(isEvidenceNitroRequest({ url: root + '/evidence', method: 'HEAD' }), false);
});

test('evidence binding rejects post-bind URL mutation and cleans up after original error handling', async () => {
  const f = fixture(), req = { url: root + '/evidence', method: 'GET' }, res = response(), ctx = context(f, req, res), failure = new api.EvidenceError('FORBIDDEN'), errors = [];
  ctx.onError = error => { errors.push(error); res.writeHead(error.status); res.end(error.code); };
  await invokeClassroomNitro((request, actualResponse) => {
    request.url += '?actor=admin'; assert.equal(getEvidenceNitroContext(request, actualResponse), null); throw failure;
  }, req, res, ctx);
  assert.deepEqual(errors, [failure]); assert.equal(res.status, 403); assert.deepEqual(f.calls, []);
  assert.equal(getEvidenceNitroContext(req, res), null);
});
