import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openClassroomGuidanceStore } from '../backend/m028-guidance-store.mjs';
import { dispatchGuidanceRequest, guidanceRoute } from '../backend/m028-guidance-api.mjs';
import { guidanceFixture, answerFor } from './m028/guidance-fixture.mjs';

function fixture(t, respond = async input => answerFor(input)) {
  const f = guidanceFixture(), directory = mkdtempSync(join(tmpdir(), 'kdl-guidance-fictional-')), calls = [], scopes = [], stores = [];
  const authorize = actor => { if (!f.classroom.members.some(member => member.memberId === actor)) throw Object.assign(Error('not joined'), { code: 'ONLINE_NOT_FOUND', status: 404 }); };
  const deps = { directory, now: () => f.data.now,
    onlineClassrooms: { classDetails(actor) { authorize(actor); return { classroom: structuredClone(f.classroom) }; } },
    onlineMaterials: { list(actor) { authorize(actor); return { materials: structuredClone(f.data.materials) }; } },
    onlineEvidence: { list(actor) { authorize(actor); return { bundles: structuredClone(f.data.bundles) }; } },
    onlineInterviews: { list(actor) { authorize(actor); return { interviews: structuredClone(f.data.interviews) }; } },
    advisor: { available(task) { scopes.push(task); return true; }, async generateClassroomGuidance(input) { calls.push(input); return respond(input); } } };
  const open = () => { const store = openClassroomGuidanceStore(deps); stores.push(store); return store; };
  const store = open(); t.after(() => stores.forEach(store => store.close()));
  const command = (action = 'refresh', operationId = randomUUID(), target = store) => target.execute('alice', { schema: 'kdl.guidance.v1', classId: 'class-a', action, operationId });
  return { ...f, directory, calls, scopes, deps, store, open, command };
}
test('GET only reads; explicit scheduling is task scoped, persistent and semantic-idempotent', async t => {
  const f = fixture(t);
  for (let i = 0; i < 3; i++) assert.equal(f.store.get('alice', 'class-a').state.current.origin, 'system');
  assert.equal(f.calls.length, 0); f.store.schedule('alice', 'class-a'); await f.store.idle();
  const first = f.store.get('alice', 'class-a'); assert.equal(first.state.current.origin, 'model'); assert.equal(first.state.status, 'completed');
  assert.ok(first.context.binding); assert.equal(first.personalScoreChanged, false); assert.equal(f.calls.length, 1);
  f.tick(1000); f.store.schedule('alice', 'class-a'); f.command(); await f.store.idle(); assert.equal(f.calls.length, 1);
  assert.ok(f.scopes.every(scope => scope === 'classroom_guidance'));
  f.store.close(); const reopened = f.open(); assert.equal(reopened.get('alice', 'class-a').state.current.id, first.state.current.id);
  await reopened.idle(); assert.equal(f.calls.length, 1);
});
test('operation receipt is idempotent and next creates only a new candidate task', async t => {
  const f = fixture(t); const operationId = randomUUID(); f.command('refresh', operationId); f.command('refresh', operationId); await f.store.idle();
  assert.equal(f.calls.length, 1); assert.throws(() => f.command('next', operationId), error => error.code === 'ONLINE_GUIDANCE_CONFLICT');
  const first = f.store.get('alice', 'class-a').state.current;
  f.command('next'); await f.store.idle(); assert.equal(f.calls.length, 2);
  assert.ok(f.calls[1].candidates.every(candidate => candidate.id !== first.candidateId));
  assert.ok(f.store.get('alice', 'class-a').state.history.some(item => item.reason === 'deferred'));
});
test('failed request preserves basic card and only explicit retry can call provider again', async t => {
  let failing = true;
  const f = fixture(t, async input => { if (failing) throw Object.assign(Error('private detail'), { code: 'TEST_FAILURE' }); return answerFor(input); });
  f.command(); await f.store.idle(); let result = f.store.get('alice', 'class-a');
  assert.equal(result.state.current.origin, 'system'); assert.equal(result.state.status, 'failed'); assert.equal(result.state.retryAllowed, true);
  assert.equal(result.job.errorCode, 'TEST_FAILURE'); assert.ok(!JSON.stringify(result).includes('private detail'));
  f.store.schedule('alice', 'class-a'); f.command(); await f.store.idle(); assert.equal(f.calls.length, 1);
  failing = false; f.command('retry'); await f.store.idle(); assert.equal(f.calls.length, 2); assert.equal(f.store.get('alice', 'class-a').state.current.origin, 'model');
});
test('uncertain outcome is never repeated by refresh or retry after restart', async t => {
  const f = fixture(t, async () => { throw Object.assign(Error('unknown'), { uncertain: true }); });
  f.command(); await f.store.idle(); f.store.close(); const reopened = f.open();
  assert.equal(reopened.get('alice', 'class-a').state.status, 'outcome_unknown');
  reopened.schedule('alice', 'class-a'); await reopened.idle(); assert.equal(f.calls.length, 1);
  assert.throws(() => f.command('retry', randomUUID(), reopened), error => error.code === 'ONLINE_GUIDANCE_OUTCOME_UNKNOWN');
});
test('interrupted running job persists unknown; late result cannot publish or resend', async t => {
  let release; const f = fixture(t, input => new Promise(resolve => { release = () => resolve(answerFor(input)); }));
  f.command(); await new Promise(resolve => setImmediate(resolve)); assert.equal(f.calls.length, 1);
  f.store.close(); const reopened = f.open(); assert.equal(reopened.get('alice', 'class-a').state.status, 'outcome_unknown');
  release(); await f.store.idle(); reopened.schedule('alice', 'class-a'); await reopened.idle(); assert.equal(f.calls.length, 1);
});
test('late source/assignment change cannot publish stale advice and access always rechecks membership', async t => {
  let release; const f = fixture(t, input => new Promise(resolve => { release = () => resolve(answerFor(input)); }));
  f.command(); await new Promise(resolve => setImmediate(resolve));
  f.classroom.assignments[0].memberId = 'bob'; release(); await f.store.idle();
  const result = f.store.get('alice', 'class-a'); assert.equal(result.state.current, null); assert.equal(result.context.status, 'not_applicable');
  assert.throws(() => f.store.get('outsider', 'class-a'), error => error.code === 'ONLINE_NOT_FOUND');
  f.classroom.members = f.classroom.members.filter(member => member.memberId !== 'alice');
  assert.throws(() => f.command(), error => error.code === 'ONLINE_NOT_FOUND');
});
test('recording and interview suppress notification and postpone model card update', async t => {
  let release; const f = fixture(t, input => new Promise(resolve => { release = () => resolve(answerFor(input)); }));
  f.command(); await new Promise(resolve => setImmediate(resolve));
  f.data.interviews.push({ id: 'interview-a', classId: 'class-a', authorId: 'alice', state: 'recording', turns: [] });
  release(); await f.store.idle(); let result = f.store.get('alice', 'class-a');
  assert.equal(result.state.current.origin, 'system'); assert.equal(result.state.notificationKey, null); assert.equal(result.context.recording, true);
  f.data.interviews[0].state = 'paused'; result = f.store.get('alice', 'class-a'); assert.equal(result.state.current.origin, 'model');
});
test('strict API recognizes one route, reads without scheduling and rejects unknown command fields', t => {
  const f = fixture(t);
  assert.deepEqual(guidanceRoute('/api/online/guidance?classId=class-a', 'GET'), { kind: 'read', classId: 'class-a' });
  assert.equal(guidanceRoute('/api/online/guidance?classId=class-a&refresh=1', 'GET'), null);
  const result = dispatchGuidanceRequest(f.store, { target: '/api/online/guidance?classId=class-a', method: 'GET', actor: 'alice' });
  assert.equal(result.schema, 'kdl.guidance.v1'); assert.equal(f.calls.length, 0);
  assert.throws(() => f.store.execute('alice', { schema: 'kdl.guidance.v1', classId: 'class-a', operationId: randomUUID(), action: 'refresh', forced: true }), error => error.code === 'ONLINE_GUIDANCE_INVALID');
});
test('provider outcomeUnknown contract and direct next cannot bypass unknown/failed/running charge latch', async t => {
  const unknown = fixture(t, async () => { throw Object.assign(Error('interrupted'), { outcomeUnknown: true }); });
  unknown.command(); await unknown.store.idle();
  assert.equal(unknown.store.get('alice', 'class-a').state.status, 'outcome_unknown');
  assert.throws(() => unknown.command('next'), error => error.code === 'ONLINE_GUIDANCE_OUTCOME_UNKNOWN');
  assert.throws(() => unknown.command('retry'), error => error.code === 'ONLINE_GUIDANCE_OUTCOME_UNKNOWN');
  unknown.tick(11 * 60000); unknown.store.schedule('alice', 'class-a'); await unknown.store.idle(); assert.equal(unknown.calls.length, 1);
  const failed = fixture(t, async () => { throw Error('failed'); }); failed.command(); await failed.store.idle();
  const original = failed.store.get('alice', 'class-a').state.current.id;
  assert.throws(() => failed.command('next'), error => error.code === 'ONLINE_GUIDANCE_RETRY_REQUIRED');
  assert.equal(failed.store.get('alice', 'class-a').state.current.id, original);
  let release; const running = fixture(t, input => new Promise(resolve => { release = () => resolve(answerFor(input)); }));
  running.command(); await new Promise(resolve => setImmediate(resolve));
  assert.throws(() => running.command('next'), error => error.code === 'ONLINE_GUIDANCE_BUSY'); release(); await running.store.idle();
  assert.equal(running.calls.length, 1);
});
test('stage timer persists across reopen, keep-stage acknowledges without model dispatch or phase mutation', async t => {
  const f = fixture(t); f.classroom.members[0].stage = 'P3';
  f.store.schedule('alice', 'class-a'); await f.store.idle(); const calls = f.calls.length;
  f.tick(12 * 60000); f.store.close(); const reopened = f.open();
  let result = reopened.get('alice', 'class-a'); assert.equal(result.state.stageReminder.reason, 'competition_12min');
  f.command('keep-stage', randomUUID(), reopened); result = reopened.get('alice', 'class-a');
  assert.equal(result.state.stageReminder, null); assert.equal(f.calls.length, calls); assert.equal(f.classroom.members[0].stage, 'P3');
});
test('cooldown expiry changes basic eligibility but cannot dispatch a tick-only request', async t => {
  const f = fixture(t); f.command(); await f.store.idle(); f.command('next'); await f.store.idle();
  const calls = f.calls.length; f.tick(11 * 60000); f.store.schedule('alice', 'class-a'); await f.store.idle();
  assert.equal(f.calls.length, calls);
});
test('a slow valid response outlives heartbeat freshness without dispatching another paid attempt', async t => {
  let release; const f = fixture(t, input => new Promise(resolve => { release = () => resolve(answerFor(input)); }));
  f.command(); await new Promise(resolve => setImmediate(resolve));
  f.data.now += 61000; release(); await f.store.idle(); assert.equal(f.store.get('alice', 'class-a').state.status, 'completed');
  f.tick(1); f.store.schedule('alice', 'class-a'); await f.store.idle(); assert.equal(f.calls.length, 1);
});
