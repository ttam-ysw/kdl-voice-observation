import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import * as compatibility from '../backend/m028-guidance-store.mjs';
import * as core from '../backend/core/guidance-store.mjs';
import { guidanceFixture, answerFor } from './m028/guidance-fixture.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
async function oldFactory() {
  const bytes = readFileSync(new URL('../evidence/nuxt-interview-4c-20261017/selected-source-final.json', import.meta.url));
  assert.equal(digest(bytes), '42e599348315292c44b02b56ab600f8204bd141e1f73295e298e9b14f76a9710');
  const files = new Map(JSON.parse(bytes).files.map(row => [row.path, row])), urls = new Map();
  const links = {
    'backend/m028-guidance-store.mjs': [['./m028-classroom-guidance.mjs', 'backend/m028-classroom-guidance.mjs'],
      ['./m028-guidance-api.mjs', 'backend/m028-guidance-api.mjs'], ['./m028-stage-guidance.mjs', 'backend/m028-stage-guidance.mjs']],
    'backend/m028-classroom-guidance.mjs': [['../fusion/guidance-catalog.mjs', 'fusion/guidance-catalog.mjs'],
      ['../fusion/guidance-prompts.mjs', 'fusion/guidance-prompts.mjs'], ['../fusion/online-evidence.mjs', 'fusion/online-evidence.mjs']],
    'backend/m028-stage-guidance.mjs': [['../fusion/online-evidence.mjs', 'fusion/online-evidence.mjs']],
  };
  const url = path => {
    if (urls.has(path)) return urls.get(path);
    const row = files.get(path), bytes = Buffer.from(row.base64, 'base64'); assert.equal(digest(bytes), row.sha256);
    if (path === 'backend/m028-guidance-store.mjs') assert.equal(row.sha256, '2867a8ced64a9bf212529e2982ca3876eb57f342c0a51b5f2d1f8d0abfc27621');
    let source = bytes.toString('utf8');
    for (const [relative, target] of links[path] ?? []) {
      assert.equal(source.split(`'${relative}'`).length, 2); source = source.replace(`'${relative}'`, JSON.stringify(url(target)));
    }
    const result = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64'); urls.set(path, result); return result;
  };
  return (await import(url('backend/m028-guidance-store.mjs'))).openClassroomGuidanceStore;
}
function persisted(directory) {
  const db = new DatabaseSync(join(directory, 'classroom-guidance.sqlite'), { readOnly: true });
  try {
    return { schema: db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all(),
      rows: Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()
        .map(({ name }) => [name, db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all()])) };
  } finally { db.close(); }
}
const rejects = (fn, code, status) => assert.throws(fn, error => error.code === code && (status === undefined || error.status === status));
const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(check) { for (let i = 0; i < 200; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 5)); } assert.fail('fictional reminder worker did not settle'); }
function fixture(t, { factory = core.openClassroomGuidanceStore, advisor = null } = {}) {
  const f = guidanceFixture(), directory = mkdtempSync(join(tmpdir(), 'kdl-4d-guidance-fictional-')), stores = new Set();
  const authorize = actor => { if (!f.classroom.members.some(row => row.memberId === actor)) throw Object.assign(Error('not joined'), { code: 'ONLINE_NOT_FOUND', status: 404 }); };
  const ports = { now: () => f.data.now,
    onlineClassrooms: { classDetails(actor) { authorize(actor); return { classroom: structuredClone(f.classroom) }; } },
    onlineMaterials: { list(actor) { authorize(actor); return { materials: structuredClone(f.data.materials) }; } },
    onlineEvidence: { list(actor) { authorize(actor); return { bundles: structuredClone(f.data.bundles) }; } },
    onlineInterviews: { list(actor) { authorize(actor); return { interviews: structuredClone(f.data.interviews) }; } },
  };
  const open = (make = core.openClassroomGuidanceStore, target = directory, service = advisor) => {
    const store = make({ ...ports, directory: target, advisor: service }); stores.add(store); return store;
  }, close = store => { store.close(); stores.delete(store); }, store = open(factory);
  t.after(() => { for (const store of stores) store.close(); });
  const request = (action = 'refresh', operationId = randomUUID()) => ({ schema: 'kdl.guidance.v1', classId: 'class-a', action, operationId });
  const command = (action = 'refresh', operationId = randomUUID(), target = store) => target.execute('alice', request(action, operationId));
  return { ...f, directory, store, open, close, request, command };
}

test('guidance compatibility and actual TS core share one factory and live worker registry', () => {
  assert.deepEqual(Object.keys(compatibility), ['openClassroomGuidanceStore']);
  assert.equal(compatibility.openClassroomGuidanceStore, core.openClassroomGuidanceStore);
});

test('the complete frozen guidance closure preserves all three SQLite tables, history, cooldowns and stage acknowledgments', async t => {
  const factory = await oldFactory(), f = fixture(t, { factory, advisor: { available: true, async generateClassroomGuidance(input) { return answerFor(input); } } });
  f.classroom.members[0].stage = 'P3'; f.command(); await f.store.idle(); f.command('next'); await f.store.idle();
  f.tick(12 * 60000); f.command('keep-stage'); f.close(f.store);
  const old = f.open(factory, f.directory, null), projection = old.get('alice', 'class-a'); f.close(old);
  const before = persisted(f.directory), originalBytes = readFileSync(join(f.directory, 'classroom-guidance.sqlite'));
  assert.equal(Object.keys(before.rows).length, 3); for (const [table, rows] of Object.entries(before.rows)) assert.ok(rows.length, table);
  const target = mkdtempSync(join(tmpdir(), 'kdl-4d-guidance-copy-fictional-')); copyFileSync(join(f.directory, 'classroom-guidance.sqlite'), join(target, 'classroom-guidance.sqlite'));
  const current = f.open(core.openClassroomGuidanceStore, target, null); assert.deepEqual(current.get('alice', 'class-a'), projection);
  assert.deepEqual(persisted(target), before); await current.idle(); f.close(current); assert.deepEqual(persisted(target), before);
  assert.deepEqual(readFileSync(join(f.directory, 'classroom-guidance.sqlite')), originalBytes);
  const state = JSON.parse(before.rows.guidance_states[0].data); assert.ok(state.history.length); assert.ok(Object.keys(state.cooldowns).length);
  assert.equal(state.stage.handledCompetitionRound, 1); assert.equal(projection.personalScoreChanged, false);
});

test('old and TS reminder receipts return current views, reject changed operations and recheck current membership', async t => {
  const f = fixture(t, { factory: await oldFactory() }), first = f.request('refresh', 'fictional-lost-reminder');
  f.store.execute('alice', first); const current = f.open(); f.command('next', 'fictional-new-choice', current);
  const latest = current.get('alice', 'class-a'), before = persisted(f.directory);
  assert.deepEqual(current.execute('alice', first), latest); assert.deepEqual(f.store.execute('alice', first), latest);
  rejects(() => current.execute('alice', { ...first, action: 'next' }), 'ONLINE_GUIDANCE_CONFLICT', 409);
  f.classroom.members = f.classroom.members.filter(row => row.memberId !== 'alice');
  for (const store of [current, f.store]) rejects(() => store.execute('alice', first), 'ONLINE_NOT_FOUND', 404);
  assert.deepEqual(persisted(f.directory), before);
});

test('guidance write contention and receipt failure roll back state and queued work before one original-ID recovery', async t => {
  let calls = 0; const f = fixture(t, { factory: await oldFactory() }), current = f.open(core.openClassroomGuidanceStore, f.directory,
    { available: true, async generateClassroomGuidance(input) { calls++; return answerFor(input); } });
  const db = new DatabaseSync(join(f.directory, 'classroom-guidance.sqlite')), request = f.request('refresh', 'fictional-transaction-tail');
  try {
    const before = persisted(f.directory); db.exec('BEGIN IMMEDIATE');
    try { rejects(() => current.execute('alice', request), 'ONLINE_GUIDANCE_BUSY', 429); } finally { db.exec('ROLLBACK'); }
    assert.deepEqual(persisted(f.directory), before);
    db.exec("CREATE TRIGGER fictional_reject_guidance_receipt BEFORE INSERT ON guidance_receipts BEGIN SELECT RAISE(ABORT,'fictional_receipt_failure'); END;");
    const withTrigger = persisted(f.directory); assert.throws(() => current.execute('alice', request), /fictional_receipt_failure/);
    assert.deepEqual(persisted(f.directory), withTrigger); assert.equal(calls, 0); db.exec('DROP TRIGGER fictional_reject_guidance_receipt');
  } finally { db.close(); }
  current.execute('alice', request); await current.idle(); assert.equal(calls, 1);
  const accepted = current.get('alice', 'class-a'); assert.equal(accepted.job.status, 'completed'); assert.equal(persisted(f.directory).rows.guidance_jobs.length, 1);
  // The legacy reader has no advisor; compare durable semantic state, not its
  // deliberately different availability flag.
  assert.deepEqual(f.store.execute('alice', request).state.current, accepted.state.current); assert.equal(calls, 1);
});

test('damaged guidance state JSON preserves the original parse failure without rewriting stored state', async t => {
  const f = fixture(t, { factory: await oldFactory() }); f.command(); const current = f.open(), db = new DatabaseSync(join(f.directory, 'classroom-guidance.sqlite'));
  try { db.prepare('UPDATE guidance_states SET data=?').run('{fictional-invalid-json'); } finally { db.close(); }
  const before = persisted(f.directory); for (const store of [current, f.store]) assert.throws(() => store.get('alice', 'class-a'), SyntaxError);
  assert.deepEqual(persisted(f.directory), before);
});

test('facade and core reminder connections keep the original live owner and claim its job once', async t => {
  let calls = 0, release; const f = fixture(t, { factory: compatibility.openClassroomGuidanceStore,
    advisor: { available: true, async generateClassroomGuidance(input) { calls++; await new Promise(resolve => { release = resolve; }); return answerFor(input); } } });
  f.command(); await until(() => calls === 1); const second = f.open(); assert.equal(second.get('alice', 'class-a').job.status, 'running');
  second.schedule('alice', 'class-a'); await second.idle(); f.close(second); assert.equal(f.store.get('alice', 'class-a').job.status, 'running');
  release(); await f.store.idle(); assert.equal(calls, 1); assert.equal(f.store.get('alice', 'class-a').job.status, 'completed');
});

test('unknown reminder outcomes survive closing and cannot be bypassed by refresh, next or retry', async t => {
  let calls = 0, release; const f = fixture(t, { advisor: { available: true,
    async generateClassroomGuidance(input) { calls++; await new Promise(resolve => { release = resolve; }); return answerFor(input); } } });
  f.command(); await until(() => calls === 1); f.close(f.store); const restored = f.open(); release(); await tick();
  assert.equal(restored.get('alice', 'class-a').job.status, 'outcome_unknown');
  for (const action of ['next', 'retry']) rejects(() => restored.execute('alice', f.request(action)), 'ONLINE_GUIDANCE_OUTCOME_UNKNOWN', 409);
  restored.schedule('alice', 'class-a'); await restored.idle(); assert.equal(calls, 1); assert.equal(restored.get('alice', 'class-a').state.current.origin, 'system');
});

test('reminder return binding rejects changed assignments but heartbeat expiry alone preserves the paid result', async t => {
  for (const semanticChange of [true, false]) {
    let calls = 0, release; const f = fixture(t, { advisor: { available: true,
      async generateClassroomGuidance(input) { calls++; await new Promise(resolve => { release = resolve; }); return answerFor(input); } } });
    f.command(); await until(() => calls === 1);
    if (semanticChange) f.classroom.assignments[0].memberId = 'bob'; else f.data.now += 61000;
    release(); await f.store.idle(); const rows = persisted(f.directory).rows.guidance_jobs;
    assert.equal(rows[0].status, semanticChange ? 'stale' : 'completed');
    if (semanticChange) assert.equal(f.store.get('alice', 'class-a').state.current, null);
    f.store.schedule('alice', 'class-a'); await f.store.idle(); assert.equal(calls, 1);
  }
});

test('guidance opening and idle do not start restored queued work until the existing explicit scheduling path runs', async t => {
  let enabled = true, calls = 0; const factory = await oldFactory(), advisor = { available: () => enabled,
    async generateClassroomGuidance(input) { calls++; return answerFor(input); } };
  const f = fixture(t, { factory, advisor }); f.command(); enabled = false; await f.store.idle();
  assert.equal(calls, 0); assert.equal(persisted(f.directory).rows.guidance_jobs[0].status, 'queued'); f.close(f.store);
  enabled = true; const restored = f.open(); restored.get('alice', 'class-a'); await restored.idle(); await tick();
  assert.equal(calls, 0); assert.equal(restored.get('alice', 'class-a').job.status, 'queued');
  restored.schedule('alice', 'class-a'); await restored.idle(); assert.equal(calls, 1); assert.equal(restored.get('alice', 'class-a').job.status, 'completed');
});
