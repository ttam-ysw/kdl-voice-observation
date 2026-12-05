import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openClassroomGuidanceStore } from '../backend/m028-guidance-store.mjs';
import * as modernProjection from '../backend/m028-classroom-guidance.mjs';
import * as modernStage from '../backend/m028-stage-guidance.mjs';
import * as modernApi from '../backend/m028-guidance-api.mjs';
import { guidanceFixture, answerFor } from './m028/guidance-fixture.mjs';

// Resolve the complete reminder source closure from immutable pre-type blobs.
// No old source is substituted with a current dependency during comparison.
const baselineSource = process.env.KDL_GUIDANCE_PRE_TYPES_SOURCE;
const baselineRequired = { skip: !baselineSource && 'Set KDL_GUIDANCE_PRE_TYPES_SOURCE to the immutable pre-type guidance store source.' };
const sources = {
  store: ['4e999284fec03c194c87146f8560175fa2b72245c57401544fdda56f46902952', { './m028-classroom-guidance.mjs': 'projection', './m028-guidance-api.mjs': 'api', './m028-stage-guidance.mjs': 'stage' }],
  projection: ['f70db2a0ecdf638cef0d09750c8f6b4e852ed424eef72d8416fda3eb596c983d', { '../fusion/guidance-catalog.mjs': 'catalog', '../fusion/guidance-prompts.mjs': 'prompts', '../fusion/online-evidence.mjs': 'evidence' }],
  api: ['59af35ac545bf078d74b118bebd29153a1e673a313ff707cd599c67314d16de6', {}],
  stage: ['439101d49a994df69619fbcc85e45ebad14fe917e50e974eccd31d2a1558cba9', { '../fusion/online-evidence.mjs': 'evidence' }],
  prompts: ['8ee6324a82ee9acf9097d26c418353cc9cfdd371afe0b71955039c8b84df0614', {}],
  catalog: ['1240b9065194a90b5db568e4854fd4b08e3403b071528f7a53d37c01572d9fae', {}],
  evidence: ['0fde9888053b10695424589d84467b3d39d73c26908db4ddf772ffa9bed78070', {}],
};
const digest = value => createHash('sha256').update(value).digest('hex');
async function originalModules() {
  const urls = new Map();
  const url = name => {
    if (urls.has(name)) return urls.get(name);
    const [hash, imports] = sources[name], bytes = readFileSync(name === 'store' ? baselineSource : join(dirname(baselineSource), hash + '.bin'));
    assert.equal(digest(bytes), hash, `Frozen ${name} source must match the pre-type snapshot.`);
    let source = bytes.toString('utf8');
    for (const [relative, target] of Object.entries(imports)) {
      assert.equal(source.split(`'${relative}'`).length, 2, 'Only an existing import specifier is rewritten.');
      source = source.replace(`'${relative}'`, JSON.stringify(url(target)));
    }
    const result = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64'); urls.set(name, result); return result;
  };
  return { store: await import(url('store')), projection: await import(url('projection')), stage: await import(url('stage')), api: await import(url('api')) };
}
function persisted(directory) {
  const db = new DatabaseSync(join(directory, 'classroom-guidance.sqlite'), { readOnly: true });
  try { return { schema: db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all(),
    states: db.prepare('SELECT * FROM guidance_states ORDER BY class_id,actor_id').all(),
    jobs: db.prepare('SELECT * FROM guidance_jobs ORDER BY rowid').all(),
    receipts: db.prepare('SELECT * FROM guidance_receipts ORDER BY class_id,actor_id,operation_id').all() }; }
  finally { db.close(); }
}
const normalize = value => JSON.parse(JSON.stringify(value, (_key, item) => typeof item === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(item) ? '<generated-uuid>' : item));
const normalizeRows = stored => ({ ...stored, states: stored.states.map(row => ({ ...row, data: normalize(JSON.parse(row.data)) })),
  jobs: stored.jobs.map(row => ({ ...row, id: normalize(row.id), data: normalize(JSON.parse(row.data)) })) });
async function fixture(t, response = async input => answerFor(input)) {
  const old = await originalModules(), f = guidanceFixture(), stores = new Set(), calls = [];
  f.add();
  const authorize = actor => { assert.ok(f.classroom.members.some(member => member.memberId === actor), 'fictional member only'); };
  const deps = { now: () => f.data.now,
    onlineClassrooms: { classDetails(actor) { authorize(actor); return { classroom: structuredClone(f.classroom) }; } },
    onlineMaterials: { list(actor) { authorize(actor); return { materials: structuredClone(f.data.materials) }; } },
    onlineEvidence: { list(actor) { authorize(actor); return { bundles: structuredClone(f.data.bundles) }; } },
    onlineInterviews: { list(actor) { authorize(actor); return { interviews: structuredClone(f.data.interviews) }; } },
    advisor: { available: true, async generateClassroomGuidance(input) { calls.push(input); return response(input); } } };
  const open = (factory, directory) => { const store = factory({ directory, ...deps }); stores.add(store); return store; };
  const close = store => { store.close(); stores.delete(store); };
  t.after(() => { for (const store of stores) store.close(); });
  const originalDirectory = mkdtempSync(join(tmpdir(), 'kdl-guidance-types-before-'));
  const modernDirectory = mkdtempSync(join(tmpdir(), 'kdl-guidance-types-after-'));
  const command = (store, action = 'refresh', operationId = 'fictional-' + action) => store.execute('alice', { schema: 'kdl.guidance.v1', classId: 'class-a', action, operationId });
  const clone = () => copyFileSync(join(originalDirectory, 'classroom-guidance.sqlite'), join(modernDirectory, 'classroom-guidance.sqlite'));
  return { ...f, old, deps, calls, open, close, originalDirectory, modernDirectory, command, clone };
}
test('frozen reminder SQLite retains current/history, coverage/binding, stage and receipts without read-triggered requests', baselineRequired, async t => {
  const f = await fixture(t), original = f.open(f.old.store.openClassroomGuidanceStore, f.originalDirectory);
  f.command(original); await original.idle(); const first = original.get('alice', 'class-a');
  f.command(original, 'next'); await original.idle(); const before = original.get('alice', 'class-a');
  assert.equal(before.state.status, 'completed'); assert.ok(before.state.history.length > 0); assert.notEqual(before.state.current.id, first.state.current.id);
  f.close(original); const rows = persisted(f.originalDirectory), originalHash = digest(readFileSync(join(f.originalDirectory, 'classroom-guidance.sqlite'))); f.clone();
  const modern = f.open(openClassroomGuidanceStore, f.modernDirectory), calls = f.calls.length;
  assert.deepEqual(modern.get('alice', 'class-a'), before); await modern.idle(); assert.equal(f.calls.length, calls);
  assert.deepEqual(persisted(f.modernDirectory), rows);
  assert.deepEqual(f.command(modern), before, 'Receipt replay returns the current reminder view.');
  assert.deepEqual(persisted(f.modernDirectory), rows);
  assert.throws(() => f.command(modern, 'retry', 'fictional-refresh'), error => error.code === 'ONLINE_GUIDANCE_CONFLICT');
  f.close(modern); assert.equal(digest(readFileSync(join(f.originalDirectory, 'classroom-guidance.sqlite'))), originalHash);
});
test('frozen failed requests keep basic card and continue only through explicit retry with identical projected state and SQL rows', baselineRequired, async t => {
  let failing = true; const f = await fixture(t, async input => { if (failing) throw Object.assign(Error('private detail'), { code: 'FICTIONAL_FAILED' }); return answerFor(input); });
  const original = f.open(f.old.store.openClassroomGuidanceStore, f.originalDirectory); f.command(original); await original.idle();
  assert.equal(original.get('alice', 'class-a').state.status, 'failed'); f.close(original); f.clone();
  const old = f.open(f.old.store.openClassroomGuidanceStore, f.originalDirectory), modern = f.open(openClassroomGuidanceStore, f.modernDirectory), calls = f.calls.length;
  for (const store of [old, modern]) { store.schedule('alice', 'class-a'); f.command(store); await store.idle(); assert.throws(() => f.command(store, 'next'), error => error.code === 'ONLINE_GUIDANCE_RETRY_REQUIRED'); }
  assert.equal(f.calls.length, calls); assert.deepEqual(modern.get('alice', 'class-a'), old.get('alice', 'class-a'));
  failing = false;
  for (const store of [old, modern]) { f.command(store, 'retry'); await store.idle(); }
  assert.equal(f.calls.length, calls + 2); assert.deepEqual(normalize(modern.get('alice', 'class-a')), normalize(old.get('alice', 'class-a')));
  assert.deepEqual(normalizeRows(persisted(f.modernDirectory)), normalizeRows(persisted(f.originalDirectory)));
});
test('frozen queued and interrupted worker records recover identically without automatic or ambiguous paid retries', baselineRequired, async t => {
  const f = await fixture(t), original = f.open(f.old.store.openClassroomGuidanceStore, f.originalDirectory);
  f.command(original); f.close(original); f.clone(); assert.equal(f.calls.length, 0);
  const old = f.open(f.old.store.openClassroomGuidanceStore, f.originalDirectory), modern = f.open(openClassroomGuidanceStore, f.modernDirectory);
  for (const store of [old, modern]) { assert.equal(store.get('alice', 'class-a').job.status, 'queued'); await store.idle(); }
  assert.equal(f.calls.length, 0);
  for (const store of [old, modern]) { store.schedule('alice', 'class-a'); await store.idle(); }
  assert.equal(f.calls.length, 2); assert.deepEqual(normalize(modern.get('alice', 'class-a')), normalize(old.get('alice', 'class-a')));
  f.close(old); f.close(modern);
  // Simulate an abandoned persisted running owner, using an impossible test PID.
  const db = new DatabaseSync(join(f.originalDirectory, 'classroom-guidance.sqlite'));
  const row = db.prepare('SELECT id,data FROM guidance_jobs ORDER BY rowid LIMIT 1').get(), job = JSON.parse(row.data);
  job.status = 'running'; job.owner = { id: 'fictional-dead-worker', pid: 2147483647 }; job.finishedAt = null;
  db.prepare('UPDATE guidance_jobs SET status=?,data=? WHERE id=?').run(job.status, JSON.stringify(job), job.id); db.close(); f.clone();
  const recoveredOld = f.open(f.old.store.openClassroomGuidanceStore, f.originalDirectory), recovered = f.open(openClassroomGuidanceStore, f.modernDirectory), calls = f.calls.length;
  assert.deepEqual(recovered.get('alice', 'class-a'), recoveredOld.get('alice', 'class-a'));
  for (const store of [recoveredOld, recovered]) {
    assert.equal(store.get('alice', 'class-a').job.status, 'outcome_unknown'); assert.equal(store.get('alice', 'class-a').job.errorCode, 'WORKER_INTERRUPTED');
    store.schedule('alice', 'class-a'); await store.idle();
    for (const action of ['retry', 'next']) assert.throws(() => f.command(store, action, 'fictional-after-restart-' + action), error => error.code === 'ONLINE_GUIDANCE_OUTCOME_UNKNOWN');
  }
  assert.equal(f.calls.length, calls); assert.deepEqual(persisted(f.modernDirectory), persisted(f.originalDirectory));
});
test('frozen projection/API preserve unknown transport, absent history, invalid model fields and literal primitive errors', baselineRequired, async () => {
  const old = await originalModules(), f = guidanceFixture(); f.add();
  const observe = call => { try { return { value: call() }; } catch (error) { return { error: error.name, message: error.message, code: error.code, status: error.status }; } };
  for (const delta of [0, 61000]) {
    f.data.now += delta;
    for (const extra of [{}, { syncKnown: false }, { opportunities: { '["student-a","U003"]': { status: 'NO_OPPORTUNITY_YET' } } }]) {
      const input = { ...f.data, ...extra }, context = modernProjection.buildClassroomGuidanceContext(input);
      assert.deepEqual(context, old.projection.buildClassroomGuidanceContext(input));
      assert.deepEqual(modernStage.calculateClassroomFrequency(input), old.stage.calculateClassroomFrequency(input));
      assert.deepEqual(modernStage.reduceClassroomStage(null, input), old.stage.reduceClassroomStage(null, input));
      if (!context.candidates.length) continue;
      const good = answerFor(context.requestInput);
      for (const result of [null, false, 1, 'unknown', [], {}, good, { ...good, subjectIds: [null] }, { ...good, subjectIds: ['outsider'] }, { ...good, condition: 'invented' }, { ...good, model: { provider: 'other' } }, { ...good, source_refs: [null] }]) {
        assert.deepEqual(observe(() => modernProjection.validateClassroomGuidance(result, context)), observe(() => old.projection.validateClassroomGuidance(result, context)));
      }
      const state = modernProjection.initialClassroomGuidanceState();
      assert.deepEqual(modernProjection.reduceClassroomGuidance(state, { type: 'refresh' }, context, { now: f.data.now }), old.projection.reduceClassroomGuidance(state, { type: 'refresh' }, context, { now: f.data.now }));
    }
  }
  for (const target of [null, 1, '/api/online/guidance', '/api/online/guidance?classId=class-a', '/api/online/guidance?classId=class-a&x=1']) for (const method of ['GET', 'POST', null]) assert.deepEqual(modernApi.guidanceRoute(target, method), old.api.guidanceRoute(target, method));
});
