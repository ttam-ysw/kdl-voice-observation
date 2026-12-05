import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openInterviewStore } from '../backend/m028-interview-store.mjs';
import { INTERVIEW_SCHEMA, interviewRoute, dispatchInterviewRequest } from '../backend/m028-interview-api.mjs';
import { makeSourceRef } from '../fusion/online-evidence.mjs';
const sha = value => createHash('sha256').update(value).digest('hex');
const rejects = (fn, code) => assert.throws(fn, error => error.code === code);
function fixture(t, classifier = null, advisor = null) {
  const directory = mkdtempSync(join(tmpdir(), 'kdl-interview-fictional-'));
  for (const member of ['admin', 'alice', 'bob', 'outsider']) changeMember(directory, 'create', member);
  const members = openMembers(directory), clock = { value: Date.parse('2026-10-11T01:00:00Z') };
  const online = openOnlineClassroomStore({ directory, members, now: () => clock.value }); online.initializeAdmin('admin');
  const command = (actor, command, payload) => online.execute(actor, { operationId: randomUUID(), expectedRevision: online.workspace(actor).revision, command, payload }).result;
  const roster = command('admin', 'saveRoster', { schoolName: '虚构学校', className: '虚构班', students: [{ name: '虚构甲', number: 1 }, { name: '虚构乙', number: 2 }] });
  const classroom = command('admin', 'createClass', { title: '虚构访谈课', rosterId: roster.id, studentIds: roster.students.map(item => item.id),
    plannedStartAt: '2026-10-11T02:00:00Z', plannedEndAt: '2026-10-11T03:00:00Z', indicatorIds: ['U001'], visibility: 'public' });
  for (const actor of ['alice', 'bob']) command(actor, 'joinClass', { classId: classroom.id });
  command('alice', 'claimStudents', { classId: classroom.id, studentIds: classroom.students.map(item => item.id) });
  command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'local-a' });
  const begin = (captureId = 'capture-a') => command('alice', 'beginCapture', { classId: classroom.id, deviceId: 'phone-a', captureId, studentIds: classroom.students.map(item => item.id) });
  const finish = (captureId = 'capture-a') => command('alice', 'finishCapture', { classId: classroom.id, deviceId: 'phone-a', captureId });
  begin(); const stores = [];
  const open = () => { const result = openInterviewStore({ directory, onlineClassrooms: online, classifier, advisor, now: () => clock.value }); stores.push(result); return result; };
  const store = open(); t.after(() => { stores.forEach(item => item.close()); online.close(); });
  const request = (action, payload, operationId = randomUUID()) => ({ schema: INTERVIEW_SCHEMA, operationId, action,
    payload: { classId: classroom.id, ...(['voiceprint', 'saveBaseOutline'].includes(action) ? {} : { interviewId: 'interview-a' }), ...payload } });
  const exec = (action, payload = {}, actor = 'alice') => store.execute(actor, request(action, payload));
  const createPayload = { deviceId: 'phone-a', localSessionId: 'local-a', captureId: 'capture-a', segmentId: 'segment-a', startedAt: new Date(clock.value).toISOString() };
  const create = () => exec('create', createPayload).interview;
  const audio = Buffer.from('fictional-media-a');
  const chunk = (extra = {}) => ({ id: 'chunk-a', interviewId: 'interview-a', segmentId: 'segment-a', sequence: 1, segmentSequence: 1,
    startMs: 0, endMs: 15000, capturedAt: new Date(clock.value).toISOString(), mimeType: 'audio/webm;codecs=opus',
    byteLength: audio.length, sha256: sha(audio), durationMethod: 'capture_clock', ...extra });
  const ready = () => { create(); exec('registerChunk', { chunk: chunk() }); store.putAudio('alice', classroom.id, 'interview-a', 'chunk-a', audio, chunk().mimeType); };
  const turn = (extra = {}) => ({ turnId: 'turn-a', text: '我提醒队友回去补位。', speakerLabel: 'speaker-a', chunkIds: ['chunk-a'], audio: null, ...extra });
  return { directory, clock, members, online, command, classroom, store, open, begin, finish, request, exec, create, createPayload, audio, chunk, ready, turn };
}

test('native recorder MIME parameters keep exact metadata and bytes across registration and upload', t => {
  const f = fixture(t); f.create();
  const types = ['audio/webm; codecs=opus', 'audio/mp4; codecs="mp4a.40.2"', 'audio/mp4;codecs=mp4a.40.2', 'audio/ogg; codecs=opus', 'audio/webm'];
  for (const [index, mimeType] of types.entries()) {
    const chunk = f.chunk({ id: 'mime-' + index, sequence: index + 1, segmentSequence: index + 1, startMs: index * 2000, endMs: (index + 1) * 2000, mimeType });
    f.exec('registerChunk', { chunk });
    f.store.putAudio('alice', f.classroom.id, 'interview-a', chunk.id, f.audio, mimeType);
    const saved = f.store.interview('alice', f.classroom.id, 'interview-a').chunks.find(row => row.id === chunk.id);
    assert.equal(saved.mimeType, mimeType); assert.equal(saved.sha256, chunk.sha256); assert.equal(saved.audioReady, true);
  }
  for (const mimeType of ['audio/mp4\r\nx-test: yes', 'audio/mp4;codecs="aac', 'audio/mp4;codecs=aac"', 'audio/mp4;codecs=', 'text/html', 'audio/mp4;unknown=value']) {
    rejects(() => f.exec('registerChunk', { chunk: f.chunk({ id: 'bad-mime', sequence: 6, segmentSequence: 6, startMs: 10000, endMs: 12000, mimeType }) }), 'ONLINE_INTERVIEW_INVALID');
  }
});

test('online interview creation binds a live capture lease and remains idempotent', t => {
  const f = fixture(t), request = f.request('create', f.createPayload, 'create-once');
  const first = f.store.execute('alice', request); assert.equal(first.interview.state, 'recording'); assert.equal(first.interview.transcriptionStatus, 'not_connected');
  assert.deepEqual(f.store.execute('alice', request), first);
  rejects(() => f.store.execute('bob', request), 'ONLINE_INTERVIEW_FORBIDDEN');
  rejects(() => f.exec('create', { ...f.createPayload, interviewId: 'second', deviceId: 'other' }), 'ONLINE_INTERVIEW_FORBIDDEN');
  f.finish();
  rejects(() => f.exec('create', { ...f.createPayload, interviewId: 'second' }), 'ONLINE_INTERVIEW_FORBIDDEN');
});

const finalEvent = (turnId = 'asr-turn') => ({ id: 'event-' + turnId, provider: 'iflytek', kind: 'final', raw: { fixture: true },
  turn: { id: turnId, text: '我提醒队友回去补位。', speakerLabel: 'speaker-a', chunkIds: ['chunk-a'],
    audio: { startMs: 0, endMs: 4000, method: 'asr' }, quality: { clear: false, overlap: false, stable: false, effectiveVoiceMs: 0 } } });
const followupResult = input => ({ question: '刚才那一次，你具体是怎么做的？', condition: '愿意继续交流时',
  source_refs: [makeSourceRef(input.source, 0, [...input.source.text].length)], subjectIds: input.context.ownedStudentIds.slice(0, 1),
  indicatorIds: input.context.plannedIndicatorIds.slice(0, 1), model: { provider: 'deepseek', actualModel: 'fixture-only' } });

test('saved manual originals classify without invented ASR and later context retains old source versions', async t => {
  const calls = [], f = fixture(t, { available: true, async classify(input) { calls.push(input); return { units: [] }; } });
  f.ready(); f.exec('addManualTurn', f.turn()); await f.store.idle();
  let session = f.store.interview('alice', f.classroom.id, 'interview-a');
  assert.equal(calls.length, 1); assert.equal(calls[0].material.firstTranscript, null); assert.equal(calls[0].material.origin, 'manual');
  assert.equal(session.turns[0].firstFinal, null); assert.equal(session.turns[0].manualOriginal.text, f.turn().text);
  assert.equal(session.turns[0].classificationStatus, 'completed');
  f.exec('addManualTurn', f.turn({ turnId: 'turn-b', text: '刚才说的队友是虚构乙。' })); await f.store.idle();
  session = f.store.interview('alice', f.classroom.id, 'interview-a');
  assert.equal(session.turns[0].evidence.history.length, 1); assert.equal(session.turns[0].evidence.current.source.text, f.turn().text);
  assert.ok(session.turns.every(turn => turn.classificationStatus === 'completed'));
  f.exec('saveEvidence', { turnId: 'turn-a', expectedVersion: 2, expectedIdentityVersion: 0, expectedEvidenceRevision: 2, units: [] });
  f.exec('addManualTurn', f.turn({ turnId: 'turn-c', text: '后来我们一起回去了。' })); await f.store.idle();
  assert.equal(f.store.interview('alice', f.classroom.id, 'interview-a').turns[0].evidence.current.origin, 'human');
});

test('one followup uses saved sources, keeps a valid prior question on failure and requires explicit retry', async t => {
  const calls = []; let failing = false;
  const f = fixture(t, null, { available: true, async generateInterviewFollowup(input) { calls.push(input); if (failing) throw Error('fixture failure'); return followupResult(input); } });
  f.ready(); f.exec('addManualTurn', f.turn()); await f.store.idle();
  let session = f.store.interview('alice', f.classroom.id, 'interview-a');
  assert.equal(session.followup.status, 'completed'); assert.equal(session.followup.current.source_refs[0].record_id, 'turn-a');
  for (let i = 0; i < 3; i++) { f.store.list('bob', f.classroom.id); f.store.refreshContext(f.classroom.id); }
  await f.store.idle(); assert.equal(calls.length, 1);
  failing = true; f.exec('addManualTurn', f.turn({ turnId: 'turn-b', text: '我又提醒了同伴。' })); await f.store.idle();
  session = f.store.interview('alice', f.classroom.id, 'interview-a');
  assert.equal(session.followup.status, 'failed'); assert.equal(session.followup.current.source_refs[0].record_id, 'turn-a');
  f.store.schedule('alice', f.classroom.id, 'interview-a'); f.store.refreshContext(f.classroom.id); await f.store.idle(); assert.equal(calls.length, 2);
  failing = false; f.exec('followup', { retry: true }); await f.store.idle();
  session = f.store.interview('alice', f.classroom.id, 'interview-a');
  assert.equal(calls.length, 3); assert.equal(session.followup.history.length, 1); assert.equal(session.followup.current.source_refs[0].record_id, 'turn-b');
  f.exec('bindSpeaker', { turnIds: ['turn-b'], identity: { kind: 'student', id: f.classroom.students[0].id }, expectedIdentityVersions: { 'turn-b': 0 } });
  assert.equal(f.store.interview('alice', f.classroom.id, 'interview-a').followup.current, null); await f.store.idle();
  assert.equal(calls.length, 4);
});

test('invalid followup references and out of scope students never replace a safe prompt', async t => {
  const f = fixture(t, null, { available: true, async generateInterviewFollowup(input) { return { ...followupResult(input), subjectIds: ['nonexistent-student'] }; } });
  f.ready(); f.exec('addManualTurn', f.turn()); await f.store.idle();
  const result = f.store.interview('alice', f.classroom.id, 'interview-a').followup;
  assert.equal(result.status, 'failed'); assert.equal(result.current, null);
});

test('unknown followup outcome survives reopening and cannot be silently retried', async t => {
  let calls = 0, release;
  const f = fixture(t, null, { available: true, async generateInterviewFollowup(input) { calls++; await new Promise(done => { release = done; }); return followupResult(input); } });
  f.ready(); f.exec('addManualTurn', f.turn()); await until(() => calls === 1);
  f.store.close(); const restored = f.open(); release();
  assert.equal(restored.interview('alice', f.classroom.id, 'interview-a').followup.status, 'unknown');
  rejects(() => restored.execute('alice', f.request('followup', { retry: true })), 'ONLINE_INTERVIEW_CONFLICT');
  restored.refreshContext(f.classroom.id); await restored.idle(); assert.equal(calls, 1);
});
async function until(check) {
  for (let i = 0; i < 100; i++) { if (check()) return; await new Promise(done => setTimeout(done, 5)); }
  assert.fail('classification fixture did not settle');
}
test('a new identity version invalidates an in-flight saved ASR classification', async t => {
  const calls = []; let release;
  const classifier = { available: true, async classify(input) { calls.push(input); if (calls.length === 1) await new Promise(done => { release = done; });
    return { units: [], model: { provider: 'deepseek', actualModel: 'fixture-not-network' } }; } };
  const f = fixture(t, classifier); f.ready();
  f.store.appendProviderEvent('alice', f.classroom.id, 'interview-a', finalEvent()); await until(() => calls.length === 1);
  f.exec('bindSpeaker', { turnIds: ['asr-turn'], identity: { kind: 'student', id: f.classroom.students[0].id }, expectedIdentityVersions: { 'asr-turn': 0 } });
  release(); await until(() => f.store.interview('alice', f.classroom.id, 'interview-a').classificationJobs.some(job => job.status === 'completed'));
  const session = f.store.interview('alice', f.classroom.id, 'interview-a');
  assert.deepEqual(session.classificationJobs.map(job => job.status), ['stale', 'completed']);
  assert.equal(calls.length, 2); assert.equal(calls[1].material.interviewContext.identity.id, f.classroom.students[0].id);
  assert.equal(session.turns[0].evidence.current.identityVersion, 1); assert.equal(session.turns[0].evidence.current.origin, 'model');
  assert.equal(session.pendingSpeakers.some(item => item.promptReady), false);
});

test('late model result never replaces manually revised evidence', async t => {
  let release, started = false;
  const f = fixture(t, { available: true, async classify() { started = true; await new Promise(done => { release = done; }); return { units: [] }; } });
  f.ready(); f.store.appendProviderEvent('alice', f.classroom.id, 'interview-a', finalEvent()); await until(() => started);
  f.exec('saveEvidence', { turnId: 'asr-turn', expectedVersion: 2, expectedIdentityVersion: 0, expectedEvidenceRevision: 0, units: [] });
  release(); await until(() => f.store.interview('alice', f.classroom.id, 'interview-a').classificationJobs[0].status === 'stale');
  assert.equal(f.store.interview('alice', f.classroom.id, 'interview-a').turns[0].evidence.current.origin, 'human');
});

test('failed classification waits for an explicit retry and reads never resubmit it', async t => {
  let calls = 0;
  const f = fixture(t, { available: true, async classify() { calls++; if (calls === 1) throw Object.assign(Error('fixture'), { code: 'CLASSIFICATION_INVALID_RESPONSE' }); return { units: [] }; } });
  f.ready(); f.store.appendProviderEvent('alice', f.classroom.id, 'interview-a', finalEvent());
  await until(() => f.store.interview('alice', f.classroom.id, 'interview-a').classificationJobs[0]?.status === 'failed');
  f.store.schedule('alice', f.classroom.id, 'interview-a'); f.store.list('bob', f.classroom.id);
  await new Promise(done => setTimeout(done, 10)); assert.equal(calls, 1);
  f.exec('classify', { turnId: 'asr-turn', retry: true });
  await until(() => f.store.interview('alice', f.classroom.id, 'interview-a').classificationJobs.at(-1).status === 'completed');
  assert.equal(calls, 2);
});

test('service interruption retains an unknown paid job and restart does not resend it', async t => {
  let calls = 0, release;
  const f = fixture(t, { available: true, async classify() { calls++; await new Promise(done => { release = done; }); return { units: [] }; } });
  f.ready(); f.store.appendProviderEvent('alice', f.classroom.id, 'interview-a', finalEvent()); await until(() => calls === 1);
  f.store.close(); const restored = f.open(); release();
  assert.equal(restored.interview('alice', f.classroom.id, 'interview-a').classificationJobs[0].status, 'unknown');
  rejects(() => restored.execute('alice', f.request('classify', { turnId: 'asr-turn', retry: true })), 'ONLINE_INTERVIEW_CONFLICT');
  restored.schedule('alice', f.classroom.id, 'interview-a'); await new Promise(done => setTimeout(done, 10)); assert.equal(calls, 1);
});

test('a second connection neither recovers nor closes a live worker owned by the first connection', async t => {
  let calls = 0, release;
  const f = fixture(t, { available: true, async classify() { calls++; await new Promise(done => { release = done; }); return { units: [] }; } });
  f.ready(); f.store.appendProviderEvent('alice', f.classroom.id, 'interview-a', finalEvent()); await until(() => calls === 1);
  const second = f.open();
  assert.equal(second.interview('alice', f.classroom.id, 'interview-a').classificationJobs[0].status, 'running');
  second.schedule('alice', f.classroom.id, 'interview-a'); await second.idle(); second.close();
  assert.equal(f.store.interview('alice', f.classroom.id, 'interview-a').classificationJobs[0].status, 'running');
  assert.equal(calls, 1);
  let drained = false; const idle = f.store.idle().then(() => { drained = true; });
  await new Promise(done => setTimeout(done, 10)); assert.equal(drained, false);
  release(); await idle;
  assert.equal(f.store.interview('alice', f.classroom.id, 'interview-a').classificationJobs[0].status, 'completed');
});

test('concurrent connections claim queued jobs once and preserve dead-owner outcomes as unknown', async t => {
  let enabled = false; const calls = [];
  const f = fixture(t, { available: () => enabled, async classify(input) { calls.push(input.jobId); return { units: [] }; } });
  f.ready(); f.store.appendProviderEvent('alice', f.classroom.id, 'interview-a', finalEvent());
  enabled = true;
  f.store.schedule('alice', f.classroom.id, 'interview-a');
  const second = f.open(); second.schedule('alice', f.classroom.id, 'interview-a');
  await Promise.all([f.store.idle(), second.idle()]);
  assert.equal(calls.length, 1);
  const database = new DatabaseSync(f.store.path);
  const job = JSON.parse(database.prepare('SELECT data FROM interview_classification_jobs').get().data);
  job.status = 'running'; job.owner = { id: 'gone-runtime', pid: process.pid };
  database.prepare('UPDATE interview_classification_jobs SET status=?,data=? WHERE id=?').run(job.status, JSON.stringify(job), job.id); database.close();
  const recovered = f.open(); await recovered.idle();
  assert.equal(recovered.interview('alice', f.classroom.id, 'interview-a').classificationJobs[0].status, 'unknown');
  assert.equal(calls.length, 1);
});

test('joined members can read, administrator must join, and only the author writes original audio', t => {
  const f = fixture(t); f.ready();
  for (const actor of ['admin', 'outsider']) rejects(() => f.store.list(actor, f.classroom.id), 'ONLINE_NOT_FOUND');
  assert.deepEqual(f.store.audio('bob', f.classroom.id, 'interview-a', 'chunk-a').bytes, f.audio);
  rejects(() => f.exec('addManualTurn', f.turn(), 'bob'), 'ONLINE_INTERVIEW_FORBIDDEN');
  f.command('admin', 'joinClass', { classId: f.classroom.id });
  assert.equal(f.exec('addManualTurn', f.turn(), 'admin').interview.turns.length, 1);
  rejects(() => f.store.putAudio('admin', f.classroom.id, 'interview-a', 'chunk-a', f.audio, f.chunk().mimeType), 'ONLINE_INTERVIEW_FORBIDDEN');
});

test('chunks are immutable and verify original bytes before any transcript; missing chunks stay explicit', t => {
  const f = fixture(t); f.create();
  f.exec('registerChunk', { chunk: f.chunk({ id: 'chunk-b', sequence: 2, segmentSequence: 2, startMs: 15000, endMs: 30000 }) });
  assert.deepEqual(f.store.interview('alice', f.classroom.id, 'interview-a').missingSequences, [1]);
  rejects(() => f.exec('addManualTurn', f.turn({ chunkIds: ['chunk-b'] })), 'ONLINE_INTERVIEW_NOT_READY');
  rejects(() => f.store.putAudio('alice', f.classroom.id, 'interview-a', 'chunk-b', Buffer.from('wrong'), f.chunk().mimeType), 'ONLINE_INTERVIEW_CONFLICT');
  f.store.putAudio('alice', f.classroom.id, 'interview-a', 'chunk-b', f.audio, f.chunk().mimeType);
  f.exec('registerChunk', { chunk: f.chunk() }); f.store.putAudio('alice', f.classroom.id, 'interview-a', 'chunk-a', f.audio, f.chunk().mimeType);
  f.exec('setState', { state: 'completed', at: new Date(f.clock.value).toISOString(), lastSequence: 2 });
  assert.equal(f.open().interview('bob', f.classroom.id, 'interview-a').completeAudio, true);
  rejects(() => f.exec('registerChunk', { chunk: f.chunk({ endMs: 10000 }) }), 'ONLINE_INTERVIEW_CONFLICT');
  const db = new DatabaseSync(f.store.path); db.prepare('UPDATE interview_chunks SET audio=? WHERE id=?').run(Buffer.from('bad'), 'chunk-a'); db.close();
  rejects(() => f.store.audio('alice', f.classroom.id, 'interview-a', 'chunk-a'), 'ONLINE_INTERVIEW_CORRUPT');
});

test('pause/resume uses distinct media segments and ongoing observation continues after class close reminder', t => {
  const f = fixture(t); f.ready();
  f.exec('setState', { state: 'paused', at: new Date(f.clock.value).toISOString(), lastSequence: 1 }); f.finish();
  f.command('admin', 'closeClass', { classId: f.classroom.id, confirmation: 'END_CLASS' });
  assert.equal(f.online.classDetails('alice', f.classroom.id).classroom.status, 'closing');
  f.begin('capture-b');
  const result = f.exec('setState', { state: 'recording', captureId: 'capture-b', segmentId: 'segment-b', at: new Date(f.clock.value + 10000).toISOString() }).interview;
  assert.equal(result.segments.length, 2); assert.equal(result.durationMs, 15000);
  f.exec('registerChunk', { chunk: f.chunk({ id: 'chunk-b', segmentId: 'segment-b', sequence: 2, segmentSequence: 1, startMs: 15000, endMs: 30000 }) });
  f.exec('setState', { state: 'completed', at: new Date(f.clock.value + 20000).toISOString(), lastSequence: 2 }); f.finish('capture-b');
  f.command('alice', 'observationAction', { classId: f.classroom.id, action: 'complete' });
  assert.equal(f.online.classDetails('alice', f.classroom.id).classroom.status, 'closed');
  f.store.putAudio('alice', f.classroom.id, 'interview-a', 'chunk-b', f.audio, f.chunk().mimeType);
  assert.equal(f.store.interview('alice', f.classroom.id, 'interview-a').completeAudio, true);
});

test('manual text is labeled manual and revision preserves first text and invalidates evidence', t => {
  const f = fixture(t); f.ready(); let s = f.exec('addManualTurn', f.turn()).interview, turn = s.turns[0];
  assert.equal(turn.firstFinal, null); assert.equal(turn.origin, 'manual');
  const unit = { id: 'unit-a', subjectIds: [f.classroom.students[1].id], indicatorIds: ['U021'], sourceType: 'peer_report',
    source_refs: [makeSourceRef(turn.source, 0, [...turn.effectiveText].length)], status: 'human_modified', audio: null };
  s = f.exec('saveEvidence', { turnId: turn.id, expectedVersion: 2, expectedIdentityVersion: 0, expectedEvidenceRevision: 0, units: [unit] }).interview;
  assert.equal(s.turns[0].evidence.current.units[0].subjectIds[0], f.classroom.students[1].id);
  s = f.exec('reviseTurn', { turnId: turn.id, expectedVersion: 2, text: '我提醒队友向后补位。' }).interview;
  assert.equal(s.turns[0].version, 3); assert.equal(s.turns[0].manualOriginal.text, turn.effectiveText);
  assert.equal(s.turns[0].evidence.current.stale, true); assert.equal(s.turns[0].evidence.current.source.version, 2);
  rejects(() => f.exec('reviseTurn', { turnId: turn.id, expectedVersion: 2, text: '晚到的修改' }), 'ONLINE_INTERVIEW_CONFLICT');
});

test('single-turn speaker correction does not rename the same label or change subject and voiceprint', t => {
  const f = fixture(t); f.ready(); f.exec('addManualTurn', f.turn()); f.exec('addManualTurn', f.turn({ turnId: 'turn-b' }));
  const student = { kind: 'student', id: f.classroom.students[0].id };
  f.exec('bindSpeaker', { turnIds: ['turn-a', 'turn-b'], identity: student, expectedIdentityVersions: { 'turn-a': 0, 'turn-b': 0 }, speakerLabel: 'speaker-a' });
  f.exec('saveEvidence', { turnId: 'turn-a', expectedVersion: 2, expectedIdentityVersion: 1, expectedEvidenceRevision: 0, units: [] });
  const s = f.exec('bindSpeaker', { turnIds: ['turn-a'], identity: { kind: 'unrelated' }, expectedIdentityVersions: { 'turn-a': 1 } }).interview;
  assert.deepEqual(s.turns[0].identity, { kind: 'unrelated' }); assert.deepEqual(s.turns[1].identity, student);
  assert.deepEqual(s.turns[0].evidence.current.identity, student); assert.equal(s.turns[0].evidence.current.stale, true);
  assert.deepEqual(s.speakerBindings['speaker-a'], student); assert.equal(f.store.list('alice', f.classroom.id).profiles.length, 0);
  assert.equal(f.online.classDetails('alice', f.classroom.id).classroom.assignments[0].memberId, 'alice');
});

test('ASR finals are server-only immutable events; unknown prompt needs three clear turns and ten seconds', t => {
  const f = fixture(t); f.ready();
  rejects(() => f.exec('appendProviderEvent', { event: {} }), 'ONLINE_INTERVIEW_INVALID');
  const event = index => ({ id: 'event-' + index, provider: 'iflytek', kind: 'final', raw: { sequence: index, synthetic: true },
    turn: { id: 'asr-' + index, text: '虚构发言' + index, speakerLabel: 'speaker-a', chunkIds: ['chunk-a'],
      audio: { startMs: (index - 1) * 4000, endMs: index * 4000, method: 'asr' },
      quality: { clear: true, overlap: false, stable: true, effectiveVoiceMs: 4000 } } });
  for (let i = 1; i <= 2; i++) f.store.appendProviderEvent('alice', f.classroom.id, 'interview-a', event(i));
  assert.equal(f.store.interview('alice', f.classroom.id, 'interview-a').pendingSpeakers[0].promptReady, false);
  let s = f.store.appendProviderEvent('alice', f.classroom.id, 'interview-a', event(3));
  assert.equal(s.pendingSpeakers[0].promptReady, true);
  assert.equal(f.store.appendProviderEvent('alice', f.classroom.id, 'interview-a', event(3)).turns.length, 3);
  s = f.exec('deferSpeaker', { speakerLabel: 'speaker-a' }).interview; assert.equal(s.pendingSpeakers[0].promptReady, false);
  s = f.exec('reviseTurn', { turnId: 'asr-1', expectedVersion: 2, text: '人工修订' }).interview;
  assert.equal(s.turns[0].firstFinal.text, '虚构发言1'); assert.equal(s.turns[0].effectiveText, '人工修订');
});

test('team voiceprint drafts are distinct from registration and support audited maintenance without automatic restore', t => {
  const f = fixture(t); f.ready();
  const p = { profileId: 'voice-a', expectedVersion: 0, operation: 'prepare', identity: { kind: 'student', id: f.classroom.students[0].id } };
  let profile = f.exec('voiceprint', p, 'bob').profile; assert.equal(profile.providerRegistered, false); assert.equal(profile.state, 'awaiting_provider');
  rejects(() => f.exec('voiceprint', { ...p, profileId: 'unrelated', identity: { kind: 'unrelated' } }), 'ONLINE_INTERVIEW_INVALID');
  profile = f.exec('voiceprint', { profileId: 'voice-a', expectedVersion: 1, operation: 'disable' }, 'alice').profile;
  assert.equal(profile.state, 'disabled'); assert.equal(profile.history.length, 2);
  profile = f.exec('voiceprint', { profileId: 'voice-a', expectedVersion: 2, operation: 'delete' }, 'bob').profile;
  assert.equal(profile.state, 'deleted');
  rejects(() => f.exec('voiceprint', { profileId: 'voice-a', expectedVersion: 3, operation: 'enable' }), 'ONLINE_INTERVIEW_NOT_FOUND');
  assert.equal(f.store.interview('alice', f.classroom.id, 'interview-a').chunks.length, 1);
});

test('interrupted capture exposes truncated status without claiming complete audio', t => {
  const f = fixture(t); f.ready();
  const s = f.exec('setState', { state: 'interrupted', at: new Date(f.clock.value).toISOString(), lastSequence: 1 }).interview;
  assert.equal(s.truncated, true); assert.equal(s.completeAudio, false); assert.equal(s.chunkCount, 1);
});

test('strict interview routes reject arbitrary queries and reuse protected byte-range reads', t => {
  const f = fixture(t); f.ready();
  assert.equal(interviewRoute('/api/online/interviews?classId=x&classId=y', 'GET'), null);
  assert.equal(interviewRoute('/api/online/interviews?classId=x&provider=iflytek', 'GET'), null);
  const target = `/api/online/interviews/audio?classId=${f.classroom.id}&interviewId=interview-a&chunkId=chunk-a`;
  const result = dispatchInterviewRequest(f.store, { target, method: 'GET', actor: 'bob', range: 'bytes=2-5' });
  assert.equal(result.status, 206); assert.deepEqual(result.bytes, f.audio.subarray(2, 6));
  assert.match(result.headers['Cache-Control'], /no-store/);
});

test('new distant turns do not reclassify stable earlier evidence or consume unrelated requests', async t => {
  const calls = [];
  const f = fixture(t, { available: true, async classify(input) { calls.push(input); return { units: [] }; } });
  f.ready();
  for (let i = 0; i < 6; i++) {
    f.store.appendProviderEvent('alice', f.classroom.id, 'interview-a', finalEvent('turn-' + i));
    await f.store.idle();
  }
  assert.equal(calls.length, 15);
  assert.equal(calls.filter(input => input.source.materialId === 'turn-0').length, 3);
  const before = f.store.interview('alice', f.classroom.id, 'interview-a');
  assert.ok(before.turns.every(turn => turn.evidence.current.stale === false));
  f.exec('bindSpeaker', { turnIds: ['turn-5'], identity: { kind: 'student', id: f.classroom.students[0].id }, expectedIdentityVersions: { 'turn-5': 0 } });
  const pending = f.store.interview('alice', f.classroom.id, 'interview-a');
  assert.equal(pending.turns[0].evidence.current.stale, false);
  assert.equal(pending.turns[3].evidence.current.stale, true);
  await f.store.idle();
  assert.equal(calls.length, 18);
  assert.equal(calls.filter(input => input.source.materialId === 'turn-0').length, 3);
});

test('followup waits for extraction context and does not pay once per processing tick', async t => {
  let finish; const calls = [];
  const f = fixture(t, { available: true, async classify() { await new Promise(resolve => { finish = resolve; }); return { units: [] }; } },
    { available(task) { assert.equal(task, 'interview_followup'); return true; }, async generateInterviewFollowup(input) { calls.push(input); return followupResult(input); } });
  f.ready(); f.exec('addManualTurn', f.turn()); await until(() => finish);
  await new Promise(resolve => setTimeout(resolve, 180)); assert.equal(calls.length, 0);
  finish(); await f.store.idle(); assert.equal(calls.length, 1); assert.equal(calls[0].context.turns[0].evidenceRevision, 1);
  f.exec('registerChunk', { chunk: f.chunk({ id: 'chunk-b', sequence: 2, segmentSequence: 2, startMs: 15000, endMs: 30000 }) });
  f.store.putAudio('alice', f.classroom.id, 'interview-a', 'chunk-b', f.audio, f.chunk().mimeType);
  f.store.refreshContext(f.classroom.id); await f.store.idle(); assert.equal(calls.length, 1);
});

test('stage plan and owned students invalidate a followup while presence-only changes make no request', async t => {
  const calls = [], f = fixture(t, null, { available: true, async generateInterviewFollowup(input) { calls.push(input); return followupResult(input); } });
  f.ready(); f.exec('addManualTurn', f.turn()); await f.store.idle(); assert.equal(calls.length, 1);
  f.command('alice', 'reportPresence', { classId: f.classroom.id, deviceId: 'phone-a', stage: 'P4' });
  assert.equal(f.store.interview('alice', f.classroom.id, 'interview-a').followup.current, null);
  f.store.refreshContext(f.classroom.id); await f.store.idle(); assert.equal(calls.length, 2); assert.equal(calls.at(-1).context.stage, 'P4');
  f.command('alice', 'reportPresence', { classId: f.classroom.id, deviceId: 'phone-a', pendingUploads: 3, recording: true });
  f.store.refreshContext(f.classroom.id); await f.store.idle(); assert.equal(calls.length, 2);
  f.command('admin', 'updateClass', { classId: f.classroom.id, indicatorIds: ['U002'] });
  assert.equal(f.store.interview('alice', f.classroom.id, 'interview-a').followup.current, null);
  f.store.refreshContext(f.classroom.id); await f.store.idle(); assert.equal(calls.length, 3); assert.deepEqual(calls.at(-1).context.plannedIndicatorIds, ['U002']);
  f.finish(); f.command('alice', 'reportPresence', { classId: f.classroom.id, deviceId: 'phone-a', recording: false });
  const handoff = f.command('alice', 'sendHandoff', { classId: f.classroom.id, studentIds: f.classroom.students.map(student => student.id), toMemberId: 'bob' });
  f.command('bob', 'respondHandoff', { classId: f.classroom.id, handoffId: handoff.id, action: 'accept' });
  const changed = f.store.interview('alice', f.classroom.id, 'interview-a').followup;
  assert.equal(changed.current, null); assert.equal(changed.status, 'waiting_source');
  f.store.refreshContext(f.classroom.id); await f.store.idle(); assert.equal(calls.length, 3);
});

test('manual evidence or source corrections invalidate a question derived from earlier context snapshots', async t => {
  const f = fixture(t, null, { available: true, async generateInterviewFollowup(input) { return followupResult(input); } });
  f.ready(); f.exec('addManualTurn', f.turn()); await f.store.idle();
  f.exec('saveEvidence', { turnId: 'turn-a', expectedVersion: 2, expectedIdentityVersion: 0, expectedEvidenceRevision: 0, units: [] });
  assert.equal(f.store.interview('alice', f.classroom.id, 'interview-a').followup.current, null); await f.store.idle();
  f.exec('addManualTurn', f.turn({ turnId: 'turn-b', text: '后来我们都回去了。' })); await f.store.idle();
  assert.equal(f.store.interview('alice', f.classroom.id, 'interview-a').followup.current.source_refs[0].record_id, 'turn-b');
  f.exec('reviseTurn', { turnId: 'turn-a', expectedVersion: 2, text: '经核对，我并没有提醒队友。' });
  assert.equal(f.store.interview('alice', f.classroom.id, 'interview-a').followup.current, null); await f.store.idle();
  const current = f.store.interview('alice', f.classroom.id, 'interview-a').followup.current;
  assert.equal(current.contextTurns[0].source.version, 3); assert.equal(current.contextTurns[0].evidenceRevision, 1);
});

test('a prior valid question survives a longer new context window and preserves a safe budget rejection code', async t => {
  let failing = false;
  const f = fixture(t, null, { available: true, async generateInterviewFollowup(input) {
    if (failing) throw Object.assign(Error('fixture budget'), { code: 'ADVICE_BUDGET_EXCEEDED' }); return followupResult(input);
  } });
  f.ready(); f.exec('addManualTurn', f.turn()); await f.store.idle(); failing = true;
  for (let i = 0; i < 6; i++) f.exec('addManualTurn', f.turn({ turnId: 'more-' + i, text: '新的完整发言' + i }));
  await f.store.idle(); const result = f.store.interview('alice', f.classroom.id, 'interview-a').followup;
  assert.equal(result.current.source_refs[0].record_id, 'turn-a'); assert.equal(result.status, 'failed');
  assert.equal(result.jobs.at(-1).errorCode, 'ADVICE_BUDGET_EXCEEDED');
});

test('an unavailable classification service cannot block independently enabled interview followup', async t => {
  let enabled = true, classifications = 0, followups = 0;
  const f = fixture(t, { available: () => enabled, async classify() { classifications++; return { units: [] }; } },
    { available: true, async generateInterviewFollowup(input) { followups++; return followupResult(input); } });
  f.ready(); f.exec('addManualTurn', f.turn()); enabled = false;
  f.store.refreshContext(f.classroom.id); await f.store.idle();
  assert.equal(classifications, 0); assert.equal(followups, 1); assert.equal(f.store.interview('alice', f.classroom.id, 'interview-a').followup.status, 'completed');
});

test('review of audible speech is per interview, source-bound, versioned and idempotent',t=>{
  const f=fixture(t);f.command('admin','joinClass',{classId:f.classroom.id});f.ready();
  const payload={expectedRevision:0,heard:true,chunkId:'chunk-a',sha256:sha(f.audio)};
  rejects(()=>f.exec('reviewSpeech',payload),'ONLINE_INTERVIEW_CONFLICT');
  f.exec('setState',{state:'completed',at:new Date(f.clock.value).toISOString(),lastSequence:1});
  rejects(()=>f.exec('reviewSpeech',payload,'bob'),'ONLINE_INTERVIEW_FORBIDDEN');
  rejects(()=>f.exec('reviewSpeech',{...payload,sha256:'bad'}),'ONLINE_INTERVIEW_CONFLICT');
  const request=f.request('reviewSpeech',payload,'original-review');
  const confirmed=f.store.execute('alice',request).interview;
  assert.equal(confirmed.countStatus,'counted');assert.equal(confirmed.speechReview.revision,1);
  assert.deepEqual(f.store.execute('alice',request).interview,confirmed);
  rejects(()=>f.exec('reviewSpeech',{...payload,heard:false}),'ONLINE_INTERVIEW_CONFLICT');
  const excluded=f.exec('reviewSpeech',{...payload,heard:false,expectedRevision:1},'admin').interview;
  assert.equal(excluded.countStatus,'excluded');assert.equal(excluded.history.at(-1).before.actor,'alice');
  assert.equal(f.open().interview('alice',f.classroom.id,confirmed.id).countStatus,'excluded');
});

test('stable indicator questions follow classroom choices, disabled rows and frozen versions',t=>{
  const f=fixture(t);f.command('admin','joinClass',{classId:f.classroom.id});
  const initial=f.store.list('admin',f.classroom.id).outline;
  const seeds=initial.questions.filter(q=>q.id.startsWith('Q-'));
  assert.equal(seeds.length,35);assert.equal(new Set(seeds.map(q=>q.id)).size,35);
  const chosen=seeds.find(q=>q.indicatorIds.includes('U001')), other=seeds.find(q=>q.indicatorIds.includes('U038'));
  const updated=[other,{...chosen,enabled:false},{id:'custom',question:'后来发生了什么？',indicatorIds:[]}];
  rejects(()=>f.exec('saveBaseOutline',{expectedVersion:0,questions:updated}),'ONLINE_INTERVIEW_FORBIDDEN');
  f.exec('saveBaseOutline',{expectedVersion:0,questions:updated},'admin');
  const session=f.create();assert.deepEqual(session.outline,[updated[2].question]);assert.equal(session.baseOutlineVersion,1);assert.deepEqual(session.baseOutlineSnapshot.questions,[updated[2]]);
  f.exec('saveBaseOutline',{expectedVersion:1,questions:[chosen,other]},'admin');
  rejects(()=>f.exec('saveBaseOutline',{expectedVersion:1,questions:[]},'admin'),'ONLINE_INTERVIEW_CONFLICT');
  assert.deepEqual(f.store.interview('alice',f.classroom.id,session.id).outline,session.outline);
});

test('digital silence needs complete, verified PCM; missing original remains unknown until late upload',async t=>{
  const {interviewPcmWav}=await import('../backend/core/interview-speech.mjs');
  const f=fixture(t);f.create();
  const bytes=Buffer.from(interviewPcmWav(new Uint8Array(32000)));
  const meta=f.chunk({endMs:1000,mimeType:'audio/wav',byteLength:bytes.length,sha256:sha(bytes)});
  f.exec('registerChunk',{chunk:meta});
  f.exec('setState',{state:'completed',lastSequence:1,at:new Date(f.clock.value).toISOString()});
  await f.store.idle();assert.equal(f.store.interview('alice',f.classroom.id,'interview-a').countStatus,'no_audio');
  f.store.putAudio('alice',f.classroom.id,'interview-a','chunk-a',bytes,'audio/wav');await f.store.idle();
  const saved=f.open().interview('alice',f.classroom.id,'interview-a');
  assert.equal(saved.audioSurvey.sampleCount,16000);assert.equal(saved.audioSurvey.peak,0);
  assert.equal(saved.countStatus,'excluded');assert.equal(saved.audioSurvey.sourceDigest.length,64);
});
