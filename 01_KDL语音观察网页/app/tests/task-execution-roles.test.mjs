import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openOnlineClassroomStore } from '../backend/core/online-classroom-store.mjs';
import { openSharedMaterialStore } from '../backend/core/shared-material-store.mjs';
import { openEvidenceStore } from '../backend/core/evidence-store.mjs';
import { openInterviewStore } from '../backend/core/interview-store.mjs';
import { openClassroomGuidanceStore } from '../backend/core/guidance-store.mjs';
import { guidanceFixture, answerFor } from './m028/guidance-fixture.mjs';
import { makeSourceRef } from '../fusion/online-evidence.mjs';

// Every persisted row and provider below is fictional. These tests open real
// SQLite files and invoke the public producers/consumers, without credentials,
// network requests, ASR ticket ownership, or real budget authorizations.
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(check) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('fictional task did not reach its durable checkpoint');
}
const model = { provider: 'deepseek', actualModel: 'fictional-offline' };
const classifierResult = { units: [], model };
const followupAnswer = input => ({ question: '刚才发生了什么？', condition: '愿意交流时',
  source_refs: [makeSourceRef(input.source, 0, [...input.source.text].length)],
  subjectIds: input.context.ownedStudentIds.slice(0, 1), indicatorIds: input.context.plannedIndicatorIds.slice(0, 1), model });
function rows(directory, file, table) {
  const db = new DatabaseSync(join(directory, file), { readOnly: true });
  try { return db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(); } finally { db.close(); }
}
function changeJobs(directory, file, table, change) {
  const db = new DatabaseSync(join(directory, file));
  try {
    db.exec('BEGIN IMMEDIATE');
    const column = table === 'evidence_jobs' ? 'payload' : 'data';
    for (const row of db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()) {
      const job = JSON.parse(row[column]); change(job);
      db.prepare(`UPDATE ${table} SET status=?,${column}=? WHERE id=?`).run(job.status, JSON.stringify(job), job.id);
    }
    db.exec('COMMIT');
  } finally { db.close(); }
}
function jobs(f, table) {
  const file = table === 'evidence_jobs' ? 'online-evidence.sqlite' : table === 'guidance_jobs' ? 'classroom-guidance.sqlite' : 'online-interviews.sqlite';
  return rows(f.directory, file, table).map(row => JSON.parse(row.payload ?? row.data));
}
function rejectCode(action, code) { assert.throws(action, error => error.code === code); }

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'kdl-4e-roles-fictional-')), active = new Set(['admin', 'alice', 'bob']);
  const time = Date.parse('2026-10-17T01:00:00Z'), now = () => time;
  const online = openOnlineClassroomStore({ directory, now, members: {
    active(actor) { if (!active.has(actor)) throw Object.assign(Error('UNAUTHORIZED'), { code: 'UNAUTHORIZED' }); },
    list() { return [...active].map(id => ({ id })); },
  } }); online.initializeAdmin('admin');
  const command = (actor, command, payload) => online.execute(actor, { operationId: randomUUID(),
    expectedRevision: online.workspace(actor).revision, command, payload }).result;
  const roster = command('admin', 'saveRoster', { schoolName: '虚构4E校', className: '虚构4E班', students: [{ name: '虚构甲', number: 1 }] });
  const classroom = command('admin', 'createClass', { title: '虚构4E课堂', rosterId: roster.id,
    studentIds: roster.students.map(row => row.id), plannedStartAt: '2026-10-17T02:00:00Z', plannedEndAt: '2026-10-17T03:00:00Z',
    indicatorIds: ['U001'], visibility: 'public' });
  for (const actor of ['alice', 'bob']) command(actor, 'joinClass', { classId: classroom.id });
  command('alice', 'claimStudents', { classId: classroom.id, studentIds: classroom.students.map(row => row.id) });
  command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'fictional-local' });
  const begin = captureId => command('alice', 'beginCapture', { classId: classroom.id, captureId, deviceId: 'fictional-phone', studentIds: classroom.students.map(row => row.id) });
  const finish = captureId => command('alice', 'finishCapture', { classId: classroom.id, captureId, deviceId: 'fictional-phone' });
  const materials = openSharedMaterialStore({ directory, onlineClassrooms: online, now });
  const stores = new Set(), releases = new Set();
  const open = (factory, options = {}) => {
    const store = factory({ directory, onlineClassrooms: online, onlineMaterials: materials, now, ...options }); stores.add(store); return store;
  };
  const close = store => { store.close(); stores.delete(store); };
  t.after(async () => {
    for (const release of releases) release();
    for (const store of stores) store.execution?.stopClaiming();
    await Promise.allSettled([...stores].map(store => store.execution?.idle()));
    for (const store of stores) store.close(); materials.close(); online.close();
  });
  const gate = () => { let release; const wait = new Promise(resolve => { release = resolve; }); releases.add(release); return { wait, release }; };
  function material(id = 'fictional-material') {
    const bytes = Buffer.from(`fictional original audio ${id}`); begin(id); finish(id);
    materials.registerSource('alice', id, { classId: classroom.id, deviceId: 'fictional-phone', source: {
      localSessionId: 'fictional-local', draftId: `draft-${id}`, attemptId: `attempt-${id}`, finalizeId: `final-${id}`, sequence: 1,
      capturedAt: new Date(time).toISOString(), durationMs: 3000, audio: { byteLength: bytes.length, sha256: hash(bytes), mimeType: 'audio/webm' } } });
    materials.putAudio('alice', id, bytes, 'audio/webm'); materials.putTranscript('alice', id, { text: '虚构甲🏀提醒同伴回追。', textSource: 'asr' });
    return { id, bytes, version: materials.material('alice', id).version };
  }
  function interview(store) {
    const id = 'fictional-interview', captureId = 'fictional-interview-capture', bytes = Buffer.from('fictional interview original audio'); begin(captureId);
    const request = (action, payload = {}, operationId = randomUUID()) => ({ schema: 'kdl.interview.v1', action, operationId,
      payload: { classId: classroom.id, interviewId: id, ...payload } });
    store.execute('alice', request('create', { deviceId: 'fictional-phone', localSessionId: 'fictional-local', captureId,
      segmentId: 'fictional-segment', startedAt: new Date(time).toISOString() }));
    const chunk = { id: 'fictional-chunk', interviewId: id, segmentId: 'fictional-segment', sequence: 1, segmentSequence: 1,
      startMs: 0, endMs: 5000, capturedAt: new Date(time).toISOString(), mimeType: 'audio/webm', byteLength: bytes.length,
      sha256: hash(bytes), durationMethod: 'capture_clock' };
    store.execute('alice', request('registerChunk', { chunk })); store.putAudio('alice', classroom.id, id, chunk.id, bytes, chunk.mimeType);
    const manual = { turnId: 'fictional-turn', text: '虚构甲🏀说我回去补位了。', speakerLabel: 'fictional-speaker', chunkIds: [chunk.id], audio: null };
    store.execute('alice', request('addManualTurn', manual));
    return { id, bytes, chunk, manual, request };
  }
  return { directory, active, online, materials, classroom, command, open, close, gate, material, interview };
}
function reminderFixture(t) {
  const f = guidanceFixture(), directory = mkdtempSync(join(tmpdir(), 'kdl-4e-reminder-fictional-')), stores = new Set(), releases = new Set();
  const ports = { directory, now: () => f.data.now,
    onlineClassrooms: { classDetails: () => ({ classroom: structuredClone(f.classroom) }) },
    onlineMaterials: { list: () => ({ materials: structuredClone(f.data.materials) }) },
    onlineEvidence: { list: () => ({ bundles: structuredClone(f.data.bundles) }) },
    onlineInterviews: { list: () => ({ interviews: structuredClone(f.data.interviews) }) } };
  const open = options => { const store = openClassroomGuidanceStore({ ...ports, ...options }); stores.add(store); return store; };
  const close = store => { store.close(); stores.delete(store); };
  const gate = () => { let release; const wait = new Promise(resolve => { release = resolve; }); releases.add(release); return { wait, release }; };
  t.after(async () => { for (const release of releases) release(); for (const store of stores) store.execution.stopClaiming();
    await Promise.allSettled([...stores].map(store => store.execution.idle())); for (const store of stores) store.close(); });
  const request = (action = 'refresh') => ({ schema: 'kdl.guidance.v1', operationId: randomUUID(), classId: 'class-a', action });
  return { ...f, directory, open, close, gate, request };
}

test('invalid execution roles and non-function controls fail before creating paths or opening SQLite', () => {
  const parent = mkdtempSync(join(tmpdir(), 'kdl-4e-invalid-role-fictional-'));
  for (const factory of [openEvidenceStore, openInterviewStore, openClassroomGuidanceStore]) {
    for (const invalid of [{ executionRole: 'background' }, { executionRole: false }, { executionRole: null }, { admission: true }, { canClaim: true }]) {
      const directory = join(parent, randomUUID()); assert.throws(() => factory({ directory, ...invalid }), /INVALID_TASK_EXECUTION/); assert.equal(existsSync(directory), false);
    }
  }
});

test('evidence enqueue-only admits the exact original task and persists receipts without invoking even provider availability', async t => {
  const f = fixture(t), m = f.material(), admitted = []; let providerCalls = 0;
  const producer = f.open(openEvidenceStore, { executionRole: 'enqueue-only', admission(task) { admitted.push(task); return true; },
    classifier: { available() { providerCalls++; throw Error('must not consult provider'); }, async classify() { providerCalls++; return classifierResult; } } });
  const request = { operationId: 'fictional-original-evidence', expectedSourceVersion: m.version, expectedRevision: 0 };
  const accepted = producer.classify('alice', m.id, request); assert.equal(accepted.available, true); assert.equal(accepted.status, 'queued');
  assert.equal(producer.classify('alice', m.id, request).jobs[0].id, accepted.jobs[0].id);
  producer.execution.start(); await producer.execution.drainQueued(); await producer.idle(); await tick();
  assert.equal(providerCalls, 0); assert.deepEqual([...new Set(admitted)], ['shared_evidence_classification']);
  const before = jobs(f, 'evidence_jobs'); f.close(producer); assert.deepEqual(jobs(f, 'evidence_jobs'), before);
  assert.deepEqual(f.materials.audio('bob', m.id).bytes, m.bytes);
});

test('worker construction and pure idle leave queued evidence intact until start and each claim passes the external fence', async t => {
  const f = fixture(t), m = f.material(); const producer = f.open(openEvidenceStore, { executionRole: 'enqueue-only', admission: () => true });
  producer.schedule('alice', m.id); const original = jobs(f, 'evidence_jobs')[0]; let allowed = false, calls = 0;
  const worker = f.open(openEvidenceStore, { executionRole: 'worker', canClaim: () => allowed,
    classifier: { available: true, async classify(input) { calls++; assert.equal(input.jobId, original.id); return classifierResult; } } });
  await tick(); await worker.idle(); assert.equal(calls, 0); assert.equal(jobs(f, 'evidence_jobs')[0].status, 'queued');
  worker.execution.start(); await worker.execution.drainQueued(); assert.equal(calls, 0);
  allowed = true; await worker.execution.drainQueued(); assert.equal(calls, 1); assert.equal(jobs(f, 'evidence_jobs')[0].status, 'completed');
  await worker.execution.drainQueued(); assert.equal(calls, 1); assert.equal(producer.read('alice', m.id).current.origin, 'model');
});

test('missing, false, throwing or wrong-task admission cannot create derived jobs', async t => {
  const f = fixture(t), m = f.material();
  for (const admission of [undefined, () => false, () => { throw Error('fictional admission unavailable'); }, task => task === 'interview_followup']) {
    const producer = f.open(openEvidenceStore, { executionRole: 'enqueue-only', admission, classifier: { available: true, async classify() { assert.fail('producer executed'); } } });
    assert.equal(producer.schedule('alice', m.id), false);
    rejectCode(() => producer.classify('alice', m.id, { operationId: randomUUID(), expectedSourceVersion: m.version, expectedRevision: 0 }), 'ONLINE_EVIDENCE_UNAVAILABLE');
    f.close(producer);
  }
  assert.equal(jobs(f, 'evidence_jobs').length, 0);
  const interviews = f.open(openInterviewStore, { executionRole: 'enqueue-only' }); f.interview(interviews); await interviews.idle();
  assert.equal(jobs(f, 'interview_classification_jobs').length, 0); assert.equal(jobs(f, 'interview_followup_jobs').length, 0);
  const r = reminderFixture(t), reminders = r.open({ executionRole: 'enqueue-only', admission: () => false });
  assert.equal(reminders.execute('alice', r.request()).available, false); assert.equal(jobs(r, 'guidance_jobs').length, 0);
});

test('stopClaiming preserves an in-flight evidence settlement while a second queued source waits for a later worker', async t => {
  const f = fixture(t), a = f.material('fictional-a'), b = f.material('fictional-b'), gate = f.gate(); let calls = 0;
  const producer = f.open(openEvidenceStore, { executionRole: 'enqueue-only', admission: () => true });
  producer.schedule('alice', a.id); producer.schedule('alice', b.id);
  const worker = f.open(openEvidenceStore, { executionRole: 'worker', classifier: { available: true,
    async classify() { calls++; await gate.wait; return classifierResult; } } });
  worker.execution.start(); await until(() => calls === 1); worker.execution.stopClaiming();
  let idle = false; const wait = worker.execution.idle().then(() => { idle = true; }); await tick(); assert.equal(idle, false);
  gate.release(); await wait; assert.deepEqual(jobs(f, 'evidence_jobs').map(row => row.status), ['completed', 'queued']);
  worker.execution.start(); await worker.execution.drainQueued(); assert.equal(calls, 1); f.close(worker);
  const next = f.open(openEvidenceStore, { executionRole: 'worker', classifier: { available: true, async classify() { calls++; return classifierResult; } } });
  next.execution.start(); await next.execution.drainQueued(); assert.equal(calls, 2); assert.deepEqual(jobs(f, 'evidence_jobs').map(row => row.status), ['completed', 'completed']);
});

test('enqueue-only never recovers running evidence, while an explicit worker recovers an absent owner as unknown without sending', async t => {
  const f = fixture(t), m = f.material(), producer = f.open(openEvidenceStore, { executionRole: 'enqueue-only', admission: () => true }); producer.schedule('alice', m.id);
  changeJobs(f.directory, 'online-evidence.sqlite', 'evidence_jobs', job => { job.status = 'running'; job.owner = { id: 'fictional-absent-owner', pid: process.pid }; });
  const before = jobs(f, 'evidence_jobs'); const second = f.open(openEvidenceStore, { executionRole: 'enqueue-only', admission: () => true });
  await second.execution.drainQueued(); f.close(second); assert.deepEqual(jobs(f, 'evidence_jobs'), before);
  let calls = 0; const worker = f.open(openEvidenceStore, { executionRole: 'worker', classifier: { available: true, async classify() { calls++; return classifierResult; } } });
  assert.equal(jobs(f, 'evidence_jobs')[0].status, 'outcome_unknown'); assert.equal(jobs(f, 'evidence_jobs')[0].id, before[0].id);
  worker.execution.start(); await worker.execution.drainQueued(); assert.equal(calls, 0);
  rejectCode(() => producer.classify('alice', m.id, { operationId: randomUUID(), expectedSourceVersion: m.version, expectedRevision: 0, retry: true }), 'ONLINE_EVIDENCE_OUTCOME_UNKNOWN');
});

test('late evidence callbacks cannot overwrite an unknown outcome or another persisted owner', async t => {
  for (const outcome of ['outcome_unknown', 'running']) {
    const f = fixture(t), m = f.material(), gate = f.gate(); let calls = 0;
    const producer = f.open(openEvidenceStore, { executionRole: 'enqueue-only', admission: () => true }); producer.schedule('alice', m.id);
    const worker = f.open(openEvidenceStore, { executionRole: 'worker', classifier: { available: true, async classify() { calls++; await gate.wait; return classifierResult; } } });
    worker.execution.start(); await until(() => calls === 1);
    changeJobs(f.directory, 'online-evidence.sqlite', 'evidence_jobs', job => { job.status = outcome; job.owner = { id: 'fictional-replacement', pid: process.pid }; });
    const before = jobs(f, 'evidence_jobs'); gate.release(); await worker.execution.idle(); assert.deepEqual(jobs(f, 'evidence_jobs'), before);
    assert.equal(producer.read('alice', m.id).history.length, 0);
  }
});

test('interview producer queues original extraction, and stopping during it persists the followup dependency for the next worker', async t => {
  const f = fixture(t), admitted = [], producer = f.open(openInterviewStore, { executionRole: 'enqueue-only', admission(task) { admitted.push(task); return true; } });
  const i = f.interview(producer), gate = f.gate(); let classification = 0, followup = 0;
  await producer.idle(); assert.equal(jobs(f, 'interview_classification_jobs').length, 1); assert.equal(jobs(f, 'interview_followup_jobs').length, 0);
  const services = { classifier: { available: true, async classify() { classification++; await gate.wait; return classifierResult; } },
    advisor: { available: true, async generateInterviewFollowup(input) { followup++; return followupAnswer(input); } } };
  const worker = f.open(openInterviewStore, { executionRole: 'worker', ...services }); await worker.idle(); assert.equal(classification, 0);
  worker.execution.start(); await until(() => classification === 1); worker.execution.stopClaiming(); gate.release(); await worker.execution.idle();
  assert.equal(followup, 0); assert.equal(jobs(f, 'interview_classification_jobs')[0].status, 'completed'); assert.equal(jobs(f, 'interview_followup_jobs')[0].status, 'queued');
  await new Promise(resolve => setTimeout(resolve, 180)); assert.equal(followup, 0); f.close(worker);
  const restored = f.open(openInterviewStore, { executionRole: 'worker', ...services }); restored.execution.start(); await restored.execution.drainQueued();
  assert.equal(classification, 1); assert.equal(followup, 1); assert.equal(jobs(f, 'interview_followup_jobs')[0].status, 'completed');
  const view = producer.interview('alice', f.classroom.id, i.id); assert.equal(view.turns[0].manualOriginal.text, i.manual.text); assert.equal(view.turns[0].firstFinal, null);
  assert.deepEqual(producer.audio('alice', f.classroom.id, i.id, i.chunk.id).bytes, i.bytes);
  assert.deepEqual([...new Set(admitted)].sort(), ['interview_followup', 'shared_evidence_classification']);
});

test('interview checks the external claim fence inside the transaction for both independent queues', async t => {
  for (const task of ['shared_evidence_classification', 'interview_followup']) {
    const f = fixture(t), producer = f.open(openInterviewStore, { executionRole: 'enqueue-only', admission: purpose => purpose === task }); f.interview(producer);
    const table = task === 'interview_followup' ? 'interview_followup_jobs' : 'interview_classification_jobs'; let checks = 0, calls = 0;
    const worker = f.open(openInterviewStore, { executionRole: 'worker', canClaim: () => ++checks < 3,
      ...(task === 'interview_followup' ? { advisor: { available: true, async generateInterviewFollowup(input) { calls++; return followupAnswer(input); } } }
        : { classifier: { available: true, async classify() { calls++; return classifierResult; } } }) });
    worker.execution.start(); await worker.execution.idle(); assert.ok(checks >= 3); assert.equal(calls, 0); assert.equal(jobs(f, table)[0].status, 'queued');
  }
});

test('Web connections leave both abandoned interview queues untouched; worker recovery preserves unknown and never retries them', async t => {
  const f = fixture(t); let allowClassify = false;
  const producer = f.open(openInterviewStore, { executionRole: 'enqueue-only', admission: task => task === 'interview_followup' || allowClassify });
  const i = f.interview(producer); allowClassify = true; producer.schedule('alice', f.classroom.id, i.id);
  const tables = ['interview_classification_jobs', 'interview_followup_jobs'];
  for (const table of tables) changeJobs(f.directory, 'online-interviews.sqlite', table, job => { job.status = 'running'; job.owner = { id: 'fictional-absent-owner', pid: process.pid }; });
  const before = tables.map(table => jobs(f, table)); assert.deepEqual(before.map(row => row.length), [1, 1]);
  const second = f.open(openInterviewStore, { executionRole: 'enqueue-only', admission: () => true }); await second.execution.drainQueued(); f.close(second);
  assert.deepEqual(tables.map(table => jobs(f, table)), before);
  let calls = 0; const worker = f.open(openInterviewStore, { executionRole: 'worker', classifier: { available: true, async classify() { calls++; return classifierResult; } },
    advisor: { available: true, async generateInterviewFollowup(input) { calls++; return followupAnswer(input); } } });
  for (const table of tables) assert.equal(jobs(f, table)[0].status, 'unknown');
  worker.execution.start(); await worker.execution.drainQueued(); assert.equal(calls, 0); assert.deepEqual(tables.map(table => jobs(f, table).map(row => row.id)), before.map(group => group.map(row => row.id)));
});

test('late interview extraction and followup results respect durable owner/status and leave original text and history untouched', async t => {
  for (const task of ['shared_evidence_classification', 'interview_followup']) {
    const f = fixture(t), producer = f.open(openInterviewStore, { executionRole: 'enqueue-only', admission: purpose => purpose === task }); const i = f.interview(producer), gate = f.gate(); let calls = 0;
    const table = task === 'interview_followup' ? 'interview_followup_jobs' : 'interview_classification_jobs';
    const worker = f.open(openInterviewStore, { executionRole: 'worker', ...(task === 'interview_followup'
      ? { advisor: { available: true, async generateInterviewFollowup(input) { calls++; await gate.wait; return followupAnswer(input); } } }
      : { classifier: { available: true, async classify() { calls++; await gate.wait; return classifierResult; } } }) });
    worker.execution.start(); await until(() => calls === 1); worker.execution.stopClaiming();
    changeJobs(f.directory, 'online-interviews.sqlite', table, job => { job.status = 'unknown'; job.owner = { id: 'fictional-other-owner', pid: process.pid }; });
    const before = jobs(f, table), session = producer.interview('alice', f.classroom.id, i.id); gate.release(); await worker.execution.idle();
    assert.deepEqual(jobs(f, table), before); const after = producer.interview('alice', f.classroom.id, i.id);
    assert.equal(after.revision, session.revision); assert.equal(after.turns[0].evidence.current, null); assert.equal(after.followup.current, null);
    assert.equal(after.turns[0].manualOriginal.text, i.manual.text);
  }
});

test('reminder enqueue-only persists admission and original receipts; only explicitly started fenced worker executes', async t => {
  const f = reminderFixture(t), tasks = [], producer = f.open({ executionRole: 'enqueue-only', admission(task) { tasks.push(task); return true; } });
  const request = f.request(), accepted = producer.execute('alice', request); assert.equal(accepted.job.status, 'queued'); assert.equal(accepted.available, true);
  assert.equal(producer.execute('alice', request).job.id, accepted.job.id); producer.execution.start(); await producer.execution.drainQueued();
  let allowed = false, calls = 0; const worker = f.open({ executionRole: 'worker', canClaim: () => allowed,
    advisor: { available: true, async generateClassroomGuidance(input) { calls++; return answerFor(input); } } });
  await worker.idle(); worker.execution.start(); await worker.execution.drainQueued(); assert.equal(calls, 0);
  allowed = true; await worker.execution.drainQueued(); assert.equal(calls, 1); assert.equal(producer.get('alice', 'class-a').job.status, 'completed');
  assert.deepEqual([...new Set(tasks)], ['classroom_guidance']); assert.equal(jobs(f, 'guidance_jobs').length, 1);
});

test('reminder Web open does not recover abandoned running jobs and worker recovery never silently resends', async t => {
  const f = reminderFixture(t), producer = f.open({ executionRole: 'enqueue-only', admission: () => true }); producer.execute('alice', f.request());
  changeJobs(f.directory, 'classroom-guidance.sqlite', 'guidance_jobs', job => { job.status = 'running'; job.owner = { id: 'fictional-absent-owner', pid: process.pid }; });
  const before = jobs(f, 'guidance_jobs'), second = f.open({ executionRole: 'enqueue-only', admission: () => true }); await second.idle(); f.close(second);
  assert.deepEqual(jobs(f, 'guidance_jobs'), before); let calls = 0;
  const worker = f.open({ executionRole: 'worker', advisor: { available: true, async generateClassroomGuidance(input) { calls++; return answerFor(input); } } });
  assert.equal(jobs(f, 'guidance_jobs')[0].status, 'outcome_unknown'); worker.execution.start(); await worker.execution.drainQueued(); assert.equal(calls, 0);
  rejectCode(() => producer.execute('alice', f.request('retry')), 'ONLINE_GUIDANCE_OUTCOME_UNKNOWN');
});

test('stopClaiming allows the current reminder result to settle, and late results cannot replace another owner or unknown status', async t => {
  for (const replaceOwner of [false, true]) {
    const f = reminderFixture(t), producer = f.open({ executionRole: 'enqueue-only', admission: () => true }); producer.execute('alice', f.request());
    const gate = f.gate(); let calls = 0; const worker = f.open({ executionRole: 'worker', advisor: { available: true,
      async generateClassroomGuidance(input) { calls++; await gate.wait; return answerFor(input); } } });
    worker.execution.start(); await until(() => calls === 1); worker.execution.stopClaiming();
    if (replaceOwner) changeJobs(f.directory, 'classroom-guidance.sqlite', 'guidance_jobs', job => { job.status = 'outcome_unknown'; job.owner = { id: 'fictional-other-owner', pid: process.pid }; });
    const before = jobs(f, 'guidance_jobs'); gate.release(); await worker.execution.idle(); worker.execution.start(); await worker.execution.drainQueued();
    assert.equal(calls, 1);
    if (replaceOwner) { assert.deepEqual(jobs(f, 'guidance_jobs'), before); assert.equal(producer.get('alice', 'class-a').state.current.origin, 'system'); }
    else assert.equal(producer.get('alice', 'class-a').job.status, 'completed');
  }
});
