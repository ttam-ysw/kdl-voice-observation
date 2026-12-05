import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openOnlineClassroomStore } from '../backend/core/online-classroom-store.mjs';
import * as compatibility from '../backend/m028-interview-store.mjs';
import * as core from '../backend/core/interview-store.mjs';
import { makeSourceRef } from '../fusion/online-evidence.mjs';

const archiveSha256 = '2b3fd434592adcbb7ef6899487c5bc884b83ea806a0b09f1326ee533f65639f3';
const baselineSha256 = '100138fe9b7f3adabbd8fe4402bbd2b23f9869eb1475bb861fd32cb80922bb96';
const digest = value => createHash('sha256').update(value).digest('hex');
async function baselineFactory() {
  // Read the final 4B snapshot as bytes. It is an immutable oracle, not a
  // second maintained implementation or a replacement for the pre-types tests.
  const bytes = readFileSync(new URL('../evidence/nuxt-materials-4b-20261017/selected-source-final.json', import.meta.url));
  assert.equal(digest(bytes), archiveSha256);
  const archive = JSON.parse(bytes), entry = archive.files.find(item => item.path === 'backend/m028-interview-store.mjs');
  assert.equal(entry.sha256, baselineSha256);
  const original = Buffer.from(entry.base64, 'base64');
  assert.equal(digest(original), baselineSha256);
  let source = original.toString('utf8');
  for (const [relative, target] of [['./m028-interview-api.mjs', '../backend/m028-interview-api.mjs'],
    ['../fusion/guidance-catalog.mjs', '../fusion/guidance-catalog.mjs'], ['../fusion/online-evidence.mjs', '../fusion/online-evidence.mjs']]) {
    assert.equal(source.split(`'${relative}'`).length, 2);
    source = source.replace(`'${relative}'`, JSON.stringify(new URL(target, import.meta.url).href));
  }
  return (await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))).openInterviewStore;
}

function persisted(directory) {
  const db = new DatabaseSync(join(directory, 'online-interviews.sqlite'), { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(item => item.name);
    return { schema: db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all(),
      rows: Object.fromEntries(tables.map(table => [table, db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()])) };
  } finally { db.close(); }
}
const rejects = (fn, code, status) => assert.throws(fn, error => error.code === code && (status === undefined || error.status === status));
const prompt = input => ({ question: '请说一次刚才发生的具体情况。', condition: '愿意交流时',
  source_refs: [makeSourceRef(input.source, 0, [...input.source.text].length)],
  subjectIds: input.context.ownedStudentIds.slice(0, 1), indicatorIds: input.context.plannedIndicatorIds.slice(0, 1),
  model: { provider: 'fictional', actualModel: 'offline-fixture' } });
async function until(check) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('The fictional worker did not reach the required durable state.');
}
async function fixture(t, { factory, classifier = null, advisor = null } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'kdl-4c-interview-fictional-'));
  const active = new Set(['admin', 'alice', 'bob', 'outsider']), clock = { value: Date.parse('2026-10-17T01:00:00Z') };
  const members = { active(actor) { if (!active.has(actor)) throw Object.assign(Error('UNAUTHORIZED'), { code: 'UNAUTHORIZED' }); },
    list() { return [...active].map(id => ({ id })); } };
  const online = openOnlineClassroomStore({ directory, members, now: () => clock.value }); online.initializeAdmin('admin');
  const command = (actor, command, payload) => online.execute(actor, { operationId: randomUUID(),
    expectedRevision: online.workspace(actor).revision, command, payload }).result;
  const roster = command('admin', 'saveRoster', { schoolName: '虚构4C学校', className: '虚构4C班',
    students: [{ name: '虚构学生甲', number: 1 }, { name: '虚构学生乙', number: 2 }] });
  const classroom = command('admin', 'createClass', { title: '虚构4C访谈课堂', rosterId: roster.id,
    studentIds: roster.students.map(item => item.id), plannedStartAt: '2026-10-17T02:00:00Z',
    plannedEndAt: '2026-10-17T03:00:00Z', indicatorIds: ['U001'], visibility: 'public' });
  for (const actor of ['alice', 'bob']) command(actor, 'joinClass', { classId: classroom.id });
  command('alice', 'claimStudents', { classId: classroom.id, studentIds: classroom.students.map(item => item.id) });
  command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'fictional-local-session' });
  const begin = (captureId = 'fictional-capture') => command('alice', 'beginCapture', { classId: classroom.id,
    deviceId: 'fictional-phone', captureId, studentIds: classroom.students.map(item => item.id) });
  const finish = (captureId = 'fictional-capture') => command('alice', 'finishCapture', { classId: classroom.id,
    deviceId: 'fictional-phone', captureId });
  begin();
  const stores = new Set(), open = (make = core.openInterviewStore, target = directory, services = { classifier, advisor }) => {
    const store = make({ directory: target, onlineClassrooms: online, now: () => clock.value, ...services }); stores.add(store); return store;
  };
  const close = store => { store.close(); stores.delete(store); };
  t.after(() => { for (const store of stores) store.close(); online.close(); });
  const store = open(factory), interviewId = 'fictional-interview', request = (action, payload = {}, operationId = randomUUID()) => ({
    schema: 'kdl.interview.v1', action, operationId, payload: { classId: classroom.id,
      ...(['saveBaseOutline', 'voiceprint'].includes(action) ? {} : { interviewId }), ...payload } });
  const exec = (action, payload = {}, actor = 'alice') => store.execute(actor, request(action, payload));
  const createPayload = { deviceId: 'fictional-phone', localSessionId: 'fictional-local-session', captureId: 'fictional-capture',
    segmentId: 'fictional-segment', startedAt: new Date(clock.value).toISOString() };
  const create = () => exec('create', createPayload).interview;
  const audio = Buffer.from('fictional 4C original audio bytes, never decoded or sent to a provider');
  const chunk = (extra = {}) => ({ id: 'fictional-chunk', interviewId, segmentId: 'fictional-segment', sequence: 1,
    segmentSequence: 1, startMs: 0, endMs: 15000, capturedAt: new Date(clock.value).toISOString(),
    mimeType: 'audio/webm;codecs=opus', byteLength: audio.length, sha256: digest(audio), durationMethod: 'capture_clock', ...extra });
  const ready = () => { create(); exec('registerChunk', { chunk: chunk() });
    store.putAudio('alice', classroom.id, interviewId, 'fictional-chunk', audio, chunk().mimeType); };
  const turn = (extra = {}) => ({ turnId: 'fictional-manual', text: '虚构学生甲说：我🏀提醒同伴回去补位。', speakerLabel: 'fictional-speaker',
    chunkIds: ['fictional-chunk'], audio: null, ...extra });
  const event = { id: 'fictional-asr-event', provider: 'iflytek', kind: 'final', raw: { fictional: true, original: '原始供应商消息🏀' },
    turn: { id: 'fictional-asr', text: '我后来跑回去补位。', speakerLabel: 'fictional-speaker', chunkIds: ['fictional-chunk'],
      audio: { startMs: 0, endMs: 4000, method: 'asr' }, quality: { clear: true, overlap: false, stable: true, effectiveVoiceMs: 4000 } } };
  return { directory, clock, active, online, classroom, command, begin, finish, store, open, close,
    interviewId, request, exec, createPayload, create, audio, chunk, ready, turn, event };
}

test('the compatibility entry and direct TS core share the same factory and worker module', () => {
  assert.deepEqual(Object.keys(compatibility), ['openInterviewStore']);
  assert.equal(compatibility.openInterviewStore, core.openInterviewStore);
});

test('all eight 4B SQLite tables, audio BLOBs, first texts, histories and completed tasks open without rewriting', async t => {
  const oldFactory = await baselineFactory(), calls = { classification: 0, followup: 0 };
  const f = await fixture(t, { factory: oldFactory,
    classifier: { available: true, async classify() { calls.classification++; return { units: [] }; } },
    advisor: { available: true, async generateInterviewFollowup(input) { calls.followup++; return prompt(input); } } });
  f.command('admin', 'joinClass', { classId: f.classroom.id });
  f.exec('saveBaseOutline', { expectedVersion: 0, questions: [{ id: 'fictional-question', question: '刚才发生了什么？', indicatorIds: ['U001'] }] }, 'admin');
  f.ready(); f.exec('addManualTurn', f.turn()); await f.store.idle();
  f.store.appendProviderEvent('alice', f.classroom.id, f.interviewId, f.event); await f.store.idle();
  f.exec('reviseTurn', { turnId: 'fictional-manual', expectedVersion: 2, text: '虚构学生甲说：我🏀提醒同伴向后补位。' }); await f.store.idle();
  f.exec('bindSpeaker', { turnIds: ['fictional-manual', 'fictional-asr'], identity: { kind: 'student', id: f.classroom.students[0].id },
    expectedIdentityVersions: { 'fictional-manual': 0, 'fictional-asr': 0 } }); await f.store.idle();
  f.exec('voiceprint', { profileId: 'fictional-profile', expectedVersion: 0, operation: 'prepare',
    identity: { kind: 'student', id: f.classroom.students[0].id }, references: [{ interviewId: f.interviewId, turnId: 'fictional-asr' }] });
  f.exec('saveOutline', { expectedRevision: 0, questions: ['人工调整的虚构问题'] }); await f.store.idle();
  f.exec('setState', { state: 'paused', at: new Date(f.clock.value).toISOString(), lastSequence: 1 }); await f.store.idle();
  f.close(f.store);
  // No baseline and current worker execute together. Both readers below disable
  // providers; completed job owner identities and receipt snapshots stay intact.
  const original = f.open(oldFactory, f.directory, { classifier: null, advisor: null });
  const beforeProjection = { list: original.list('bob', f.classroom.id), audio: original.audio('bob', f.classroom.id, f.interviewId, 'fictional-chunk') };
  f.close(original);
  const before = persisted(f.directory), originalBytes = readFileSync(join(f.directory, 'online-interviews.sqlite'));
  assert.equal(Object.keys(before.rows).length, 8);
  for (const [table, rows] of Object.entries(before.rows)) assert.ok(rows.length, table + ' must be exercised');
  const target = mkdtempSync(join(tmpdir(), 'kdl-4c-interview-copy-fictional-'));
  copyFileSync(join(f.directory, 'online-interviews.sqlite'), join(target, 'online-interviews.sqlite'));
  const modern = f.open(core.openInterviewStore, target, { classifier: null, advisor: null });
  // Batch1 adds derived count/capability fields to the HTTP projection. Keep
  // the immutable 4B oracle and every persisted-byte assertion below intact.
  const projected=structuredClone(beforeProjection.list);
  projected.capabilities={...projected.capabilities,stitchedRegistration:false};
  projected.interviews=projected.interviews.map(interview=>({...interview,countStatus:'counted'}));
  assert.deepEqual({ list: modern.list('bob', f.classroom.id), audio: modern.audio('bob', f.classroom.id, f.interviewId, 'fictional-chunk') }, {...beforeProjection,list:projected});
  // The stream recorder introduced twelve additive tables and SQLite's sequence table.
  // Preserve every 4B schema entry and row, and require an empty extension on first open.
  const opened = persisted(target), legacyTables = Object.keys(before.rows);
  const streamTables = ['attempts','blocks','epochs','events','provider_events','receipts','retries','seals','sources','speakers','submissions','targets']
    .map(name => 'interview_stream_' + name);
  const additions = [...streamTables, 'sqlite_sequence'].sort();
  assert.deepEqual(Object.keys(opened.rows).filter(name => !legacyTables.includes(name)).sort(), additions);
  assert.deepEqual(opened.schema.filter(item => legacyTables.includes(item.tbl_name)), before.schema);
  for (const table of legacyTables) assert.deepEqual(opened.rows[table], before.rows[table], table);
  for (const table of additions) assert.deepEqual(opened.rows[table], [], table);
  await modern.idle(); f.close(modern); assert.deepEqual(persisted(target), opened);
  assert.deepEqual(readFileSync(join(f.directory, 'online-interviews.sqlite')), originalBytes);
  assert.ok(calls.classification > 0); assert.ok(calls.followup > 0);
  const turns = beforeProjection.list.interviews[0].turns;
  assert.equal(turns[0].manualOriginal.text, f.turn().text); assert.equal(turns[0].firstFinal, null);
  assert.equal(turns[1].firstFinal.text, f.event.turn.text); assert.equal(turns[1].manualOriginal, null);
  assert.equal(beforeProjection.list.profiles[0].providerRegistered, false);
});

test('old and TS connections replay original receipt snapshots and reject changed payloads without new history', async t => {
  const f = await fixture(t, { factory: await baselineFactory() }); f.ready(); f.exec('addManualTurn', f.turn());
  const modern = f.open(), firstRequest = f.request('reviseTurn', { turnId: 'fictional-manual', expectedVersion: 2, text: '虚构第一次修订。' }, 'fictional-response-lost');
  const accepted = modern.execute('alice', firstRequest);
  modern.execute('alice', f.request('reviseTurn', { turnId: 'fictional-manual', expectedVersion: 3, text: '虚构第二次修订。' }));
  const before = persisted(f.directory);
  assert.deepEqual(f.store.execute('alice', firstRequest), accepted);
  assert.deepEqual(modern.execute('alice', firstRequest), accepted);
  assert.equal(accepted.interview.turns[0].version, 3);
  assert.equal(modern.interview('alice', f.classroom.id, f.interviewId).turns[0].version, 4);
  rejects(() => modern.execute('alice', { ...firstRequest, payload: { ...firstRequest.payload, expectedVersion: 4 } }), 'ONLINE_INTERVIEW_CONFLICT', 409);
  assert.deepEqual(persisted(f.directory), before);
});

test('late fractional tail chunks and original audio remain recoverable after handoff and classroom closure', async t => {
  const f = await fixture(t, { factory: await baselineFactory() }); f.create();
  f.exec('setState', { state: 'completed', at: new Date(f.clock.value).toISOString(), lastSequence: 2 }); f.finish();
  const handoff = f.command('alice', 'sendHandoff', { classId: f.classroom.id, studentIds: f.classroom.students.map(item => item.id), toMemberId: 'bob' });
  f.command('bob', 'respondHandoff', { classId: f.classroom.id, handoffId: handoff.id, action: 'accept' });
  f.command('admin', 'closeClass', { classId: f.classroom.id, confirmation: 'END_CLASS' });
  f.command('alice', 'observationAction', { classId: f.classroom.id, action: 'complete' });
  assert.equal(f.online.classDetails('alice', f.classroom.id).classroom.status, 'closed');
  const modern = f.open();
  const first = f.request('registerChunk', { chunk: f.chunk({ endMs: 15000.25 }) }, 'fictional-tail-one');
  f.store.execute('alice', first); modern.putAudio('alice', f.classroom.id, f.interviewId, 'fictional-chunk', f.audio, f.chunk().mimeType);
  const tail = f.request('registerChunk', { chunk: f.chunk({ id: 'fictional-tail', sequence: 2, segmentSequence: 2, startMs: 15000.25, endMs: 15002.75 }) }, 'fictional-tail-two');
  modern.execute('alice', tail); f.store.putAudio('alice', f.classroom.id, f.interviewId, 'fictional-tail', f.audio, f.chunk().mimeType);
  assert.deepEqual(modern.audio('bob', f.classroom.id, f.interviewId, 'fictional-tail').bytes, f.audio);
  assert.equal(modern.interview('alice', f.classroom.id, f.interviewId).completeAudio, true);
  const before = persisted(f.directory); assert.deepEqual(modern.execute('alice', first), f.store.execute('alice', first));
  assert.deepEqual(persisted(f.directory), before);
  rejects(() => modern.execute('alice', f.request('create', { ...f.createPayload, interviewId: 'fictional-after-close' })), 'ONLINE_INTERVIEW_FORBIDDEN', 403);
});

test('corrupt audio readback rolls back both bytes and session revision, and stored corruption remains a 503', async t => {
  const f = await fixture(t, { factory: await baselineFactory() }); f.create(); f.exec('registerChunk', { chunk: f.chunk() });
  const modern = f.open(), db = new DatabaseSync(f.store.path);
  try {
    db.exec("CREATE TRIGGER fictional_damage_interview_audio AFTER UPDATE OF audio ON interview_chunks BEGIN UPDATE interview_chunks SET audio=X'00' WHERE interview_id=NEW.interview_id AND id=NEW.id; END;");
    const before = persisted(f.directory);
    for (const store of [modern, f.store]) {
      rejects(() => store.putAudio('alice', f.classroom.id, f.interviewId, 'fictional-chunk', f.audio, f.chunk().mimeType), 'ONLINE_INTERVIEW_CORRUPT', 503);
      assert.deepEqual(persisted(f.directory), before);
    }
    db.exec('DROP TRIGGER fictional_damage_interview_audio');
    modern.putAudio('alice', f.classroom.id, f.interviewId, 'fictional-chunk', f.audio, f.chunk().mimeType);
    assert.deepEqual(f.store.audio('bob', f.classroom.id, f.interviewId, 'fictional-chunk').bytes, f.audio);
    db.prepare('UPDATE interview_chunks SET audio=? WHERE id=?').run(Buffer.from('fictional corrupt bytes'), 'fictional-chunk');
    const corrupted = persisted(f.directory);
    for (const store of [modern, f.store]) rejects(() => store.audio('bob', f.classroom.id, f.interviewId, 'fictional-chunk'), 'ONLINE_INTERVIEW_CORRUPT', 503);
    assert.deepEqual(persisted(f.directory), corrupted);
  } finally { db.close(); }
});

test('SQLite busy and receipt failures roll back the full command and retain its original operation ID', async t => {
  const f = await fixture(t, { factory: await baselineFactory() }); f.ready(); f.exec('addManualTurn', f.turn());
  const modern = f.open(), db = new DatabaseSync(f.store.path), request = f.request('reviseTurn', {
    turnId: 'fictional-manual', expectedVersion: 2, text: '虚构事务恢复后的文字。' }, 'fictional-transaction-tail');
  try {
    const before = persisted(f.directory); db.exec('BEGIN IMMEDIATE');
    try { rejects(() => modern.execute('alice', request), 'ONLINE_INTERVIEW_BUSY', 429); }
    finally { db.exec('ROLLBACK'); }
    assert.deepEqual(persisted(f.directory), before);
    db.exec("CREATE TRIGGER fictional_reject_interview_receipt BEFORE INSERT ON interview_receipts BEGIN SELECT RAISE(ABORT,'fictional_receipt_failure'); END;");
    const withTrigger = persisted(f.directory);
    assert.throws(() => modern.execute('alice', request), /fictional_receipt_failure/);
    assert.deepEqual(persisted(f.directory), withTrigger);
    db.exec('DROP TRIGGER fictional_reject_interview_receipt');
  } finally { db.close(); }
  const accepted = modern.execute('alice', request);
  assert.equal(accepted.interview.turns[0].version, 3); assert.equal(accepted.interview.turns[0].history.length, 1);
  assert.deepEqual(f.store.execute('alice', request), accepted);
});

test('demotion and revocation are rechecked before replay, while original audio stays author-only', async t => {
  const f = await fixture(t, { factory: await baselineFactory() }); f.ready(); f.exec('addManualTurn', f.turn());
  const modern = f.open();
  rejects(() => modern.list('admin', f.classroom.id), 'ONLINE_NOT_FOUND', 404);
  f.command('admin', 'joinClass', { classId: f.classroom.id });
  const revision = f.request('reviseTurn', { turnId: 'fictional-manual', expectedVersion: 2, text: '虚构管理员核对。' }, 'fictional-admin-receipt');
  modern.execute('admin', revision);
  rejects(() => modern.putAudio('admin', f.classroom.id, f.interviewId, 'fictional-chunk', f.audio, f.chunk().mimeType), 'ONLINE_INTERVIEW_FORBIDDEN', 403);
  f.command('admin', 'setRole', { memberId: 'bob', role: 'admin' }); f.command('bob', 'setRole', { memberId: 'admin', role: 'observer' });
  const before = persisted(f.directory);
  for (const store of [modern, f.store]) rejects(() => store.execute('admin', revision), 'ONLINE_INTERVIEW_FORBIDDEN', 403);
  f.active.delete('alice');
  for (const store of [modern, f.store]) {
    rejects(() => store.audio('alice', f.classroom.id, f.interviewId, 'fictional-chunk'), 'UNAUTHORIZED');
    rejects(() => store.execute('alice', f.request('addManualTurn', f.turn({ turnId: 'fictional-revoked-turn' }))), 'UNAUTHORIZED');
  }
  assert.deepEqual(persisted(f.directory), before);
});

test('legacy server-only ASR events, Unicode source refs and manual evidence retain their exact original identities', async t => {
  const f = await fixture(t, { factory: await baselineFactory() }); f.ready(); f.exec('addManualTurn', f.turn());
  f.store.appendProviderEvent('alice', f.classroom.id, f.interviewId, f.event);
  const modern = f.open(), before = persisted(f.directory);
  assert.deepEqual(modern.appendProviderEvent('alice', f.classroom.id, f.interviewId, f.event), {...f.store.interview('alice', f.classroom.id, f.interviewId),countStatus:'counted'});
  assert.deepEqual(persisted(f.directory), before);
  rejects(() => modern.appendProviderEvent('alice', f.classroom.id, f.interviewId, { ...f.event, raw: { fictional: 'changed' } }), 'ONLINE_INTERVIEW_CONFLICT', 409);
  rejects(() => modern.execute('alice', f.request('appendProviderEvent', { event: f.event })), 'ONLINE_INTERVIEW_INVALID', 400);
  const turn = modern.interview('alice', f.classroom.id, f.interviewId).turns[0];
  const unit = { id: 'fictional-unit', subjectIds: [f.classroom.students[0].id], indicatorIds: ['U001'], sourceType: 'student_self_report',
    source_refs: [makeSourceRef(turn.source, 0, [...turn.effectiveText].length)], status: 'human_modified', audio: null };
  const evidence = f.request('saveEvidence', { turnId: turn.id, expectedVersion: 2, expectedIdentityVersion: 0, expectedEvidenceRevision: 0, units: [unit] }, 'fictional-evidence');
  const accepted = modern.execute('alice', evidence); assert.deepEqual(f.store.execute('alice', evidence), accepted);
  modern.execute('alice', f.request('reviseTurn', { turnId: turn.id, expectedVersion: 2, text: '人工核对🏀后修订。' }));
  const current = f.store.interview('alice', f.classroom.id, f.interviewId);
  assert.equal(current.turns[0].manualOriginal.text, f.turn().text); assert.equal(current.turns[0].firstFinal, null);
  assert.equal(current.turns[0].evidence.current.source.text, f.turn().text); assert.equal(current.turns[0].evidence.current.stale, true);
  assert.equal(current.turns[1].firstFinal.text, f.event.turn.text); assert.deepEqual(current.providerEvents[0], f.event);
});

test('facade and core connections preserve the first live worker and claim its job exactly once', async t => {
  let calls = 0, release;
  const f = await fixture(t, { factory: compatibility.openInterviewStore, classifier: { available: true,
    async classify() { calls++; await new Promise(resolve => { release = resolve; }); return { units: [] }; } } });
  f.ready(); f.exec('addManualTurn', f.turn()); await until(() => calls === 1);
  const second = f.open(core.openInterviewStore);
  assert.equal(second.interview('alice', f.classroom.id, f.interviewId).classificationJobs[0].status, 'running');
  second.schedule('alice', f.classroom.id, f.interviewId); await second.idle(); f.close(second);
  assert.equal(f.store.interview('alice', f.classroom.id, f.interviewId).classificationJobs[0].status, 'running');
  let drained = false; const idle = f.store.idle().then(() => { drained = true; });
  await new Promise(resolve => setTimeout(resolve, 10)); assert.equal(drained, false);
  release(); await idle;
  assert.equal(f.store.interview('alice', f.classroom.id, f.interviewId).classificationJobs[0].status, 'completed'); assert.equal(calls, 1);
});

test('unknown classification and followup outcomes survive closing and cannot create another paid attempt', async t => {
  for (const kind of ['classification', 'followup']) {
    let calls = 0, release;
    const gate = async input => { calls++; await new Promise(resolve => { release = resolve; }); return kind === 'classification' ? { units: [] } : prompt(input); };
    const f = await fixture(t, { factory: compatibility.openInterviewStore,
      classifier: kind === 'classification' ? { available: true, classify: gate } : null,
      advisor: kind === 'followup' ? { available: true, generateInterviewFollowup: gate } : null });
    f.ready(); f.exec('addManualTurn', f.turn()); await until(() => calls === 1);
    f.close(f.store); const restored = f.open(core.openInterviewStore); release();
    const view = restored.interview('alice', f.classroom.id, f.interviewId);
    assert.equal(kind === 'classification' ? view.classificationJobs[0].status : view.followup.status, 'unknown');
    rejects(() => restored.execute('alice', f.request(kind === 'classification' ? 'classify' : 'followup', {
      ...(kind === 'classification' ? { turnId: 'fictional-manual' } : {}), retry: true })), 'ONLINE_INTERVIEW_CONFLICT', 409);
    restored.schedule('alice', f.classroom.id, f.interviewId); restored.refreshContext(f.classroom.id); await restored.idle();
    assert.equal(calls, 1); f.close(restored);
  }
});
