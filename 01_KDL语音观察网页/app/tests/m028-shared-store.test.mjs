import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openSharedMaterialStore } from '../backend/m028-shared-store.mjs';
import { SHARED_LIMITS } from '../backend/m028-shared-api.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const rejects = (fn, code) => assert.throws(fn, error => error.code === code);
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'kdl-shared-fictional-'));
  for (const actor of ['admin', 'alice', 'bob', 'outsider']) changeMember(directory, 'create', actor);
  const members = openMembers(directory), clock = { value: Date.parse('2026-10-11T01:00:00Z') };
  const online = openOnlineClassroomStore({ directory, members, now: () => clock.value });
  const stores = [], open = () => { const store = openSharedMaterialStore({ directory, onlineClassrooms: online, now: () => clock.value }); stores.push(store); return store; };
  const store = open(); t.after(() => { stores.forEach(instance => { try { instance.close(); } catch {} }); online.close(); });
  const command = (actor, command, payload) => online.execute(actor, { operationId: randomUUID(), expectedRevision: online.workspace(actor).revision, command, payload }).result;
  online.initializeAdmin('admin');
  const roster = command('admin', 'saveRoster', { schoolName: '虚构学校', className: '虚构班', students: [{ name: '虚构甲', number: 1 }] });
  const classroom = command('admin', 'createClass', { title: '虚构课', rosterId: roster.id, studentIds: roster.students.map(item => item.id),
    plannedStartAt: '2026-10-11T02:00:00Z', plannedEndAt: '2026-10-11T03:00:00Z', indicatorIds: ['U001'], visibility: 'public' });
  for (const actor of ['alice', 'bob']) command(actor, 'joinClass', { classId: classroom.id });
  command('alice', 'claimStudents', { classId: classroom.id, studentIds: classroom.students.map(item => item.id) });
  command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'local-alice' });
  const begin = (captureId = 'capture-a') => command('alice', 'beginCapture', { classId: classroom.id, captureId, deviceId: 'phone-a', studentIds: classroom.students.map(item => item.id) });
  const finish = (captureId = 'capture-a') => command('alice', 'finishCapture', { classId: classroom.id, captureId, deviceId: 'phone-a' });
  begin(); finish();
  const audio = Buffer.from('fictional-original-audio-immutable');
  const input = { classId: classroom.id, deviceId: 'phone-a', source: { localSessionId: 'local-alice', draftId: 'draft-a', attemptId: 'attempt-a', finalizeId: 'finalize-a',
    sequence: 1, capturedAt: new Date(clock.value).toISOString(), durationMs: 1550, audio: { sha256: sha(audio), byteLength: audio.length, mimeType: 'audio/webm;codecs=opus' } } };
  const register = (value = input, captureId = 'capture-a') => store.registerSource('alice', captureId, value);
  return { directory, members, clock, online, store, open, command, classroom, input, audio, register, begin, finish };
}

test('sources use server lease ownership and immutable idempotency without classroom revision changes', t => {
  const f = fixture(t), revision = f.online.workspace('alice').revision;
  const first = f.register(); assert.equal(first.version, 1); assert.equal(first.authorId, 'alice');
  assert.deepEqual(first.studentIds, f.classroom.students.map(item => item.id));
  assert.equal(first.firstTranscript, null); assert.equal(first.audioReady, false);
  assert.deepEqual(f.register(), first); assert.deepEqual(f.open().registerSource('alice', 'capture-a', f.input), first);
  assert.equal(f.online.workspace('alice').revision, revision);
  rejects(() => f.register({ ...f.input, source: { ...f.input.source, durationMs: 1600 } }), 'ONLINE_MATERIAL_CONFLICT');
  rejects(() => f.register({ ...f.input, actor: 'admin' }), 'ONLINE_MATERIAL_INVALID');
  rejects(() => f.register({ ...f.input, deviceId: 'phone-b' }), 'ONLINE_MATERIAL_FORBIDDEN');
  rejects(() => f.store.registerSource('bob', 'capture-a', f.input), 'ONLINE_MATERIAL_FORBIDDEN');
  rejects(() => f.register(f.input, 'invented-capture'), 'ONLINE_MATERIAL_FORBIDDEN');
});

test('new capture phase is frozen at server reservation and cannot be replaced by upload or a later phase', t => {
  const f = fixture(t);
  f.command('alice', 'reportPresence', { classId: f.classroom.id, deviceId: 'phone-a', stage: 'P3' });
  const lease = f.begin('match-capture'); f.finish('match-capture'); assert.equal(lease.stageAtCapture, 'P3');
  f.command('alice', 'reportPresence', { classId: f.classroom.id, deviceId: 'phone-a', stage: 'P4' });
  const value = { ...f.input, source: { ...f.input.source, draftId: 'match-draft', attemptId: 'match-attempt' } };
  const material = f.register(value, 'match-capture'); assert.equal(material.stageAtCapture, 'P3');
  assert.equal(material.captureStartedAt, lease.startedAt);
  assert.equal(f.open().material('alice', 'match-capture').stageAtCapture, 'P3');
  rejects(() => f.register({ ...value, source: { ...value.source, stageAtCapture: 'P4' } }, 'match-capture'), 'ONLINE_MATERIAL_INVALID');
  assert.equal(f.register().stageAtCapture, 'P0');
});

test('public discovery and administrator role do not grant material or audio access without joining', t => {
  const f = fixture(t); f.register(); f.store.putAudio('alice', 'capture-a', f.audio, f.input.source.audio.mimeType);
  for (const actor of ['admin', 'outsider']) {
    rejects(() => f.store.list(actor, f.classroom.id), 'ONLINE_NOT_FOUND');
    rejects(() => f.store.material(actor, 'capture-a'), 'ONLINE_NOT_FOUND');
    rejects(() => f.store.audio(actor, 'capture-a'), 'ONLINE_NOT_FOUND');
  }
  f.command('admin', 'joinClass', { classId: f.classroom.id });
  assert.equal(f.store.list('admin', f.classroom.id).materials.length, 1);
  assert.deepEqual(f.store.audio('bob', 'capture-a').bytes, f.audio);
  rejects(() => f.store.putAudio('bob', 'capture-a', f.audio, f.input.source.audio.mimeType), 'ONLINE_MATERIAL_FORBIDDEN');
  rejects(() => f.store.putTranscript('admin', 'capture-a', { text: '伪造原文', textSource: 'manual' }), 'ONLINE_MATERIAL_FORBIDDEN');
});

test('late source/audio/transcript upload survives handoff and fully closed classroom', t => {
  const f = fixture(t);
  const h = f.command('alice', 'sendHandoff', { classId: f.classroom.id, studentIds: f.classroom.students.map(item => item.id), toMemberId: 'bob' });
  f.command('bob', 'respondHandoff', { classId: f.classroom.id, handoffId: h.id, action: 'accept' });
  f.command('admin', 'closeClass', { classId: f.classroom.id, confirmation: 'END_CLASS' });
  f.command('alice', 'observationAction', { classId: f.classroom.id, action: 'complete' });
  assert.equal(f.online.classDetails('alice', f.classroom.id).classroom.status, 'closed');
  f.register(); f.store.putAudio('alice', 'capture-a', f.audio, f.input.source.audio.mimeType);
  const sourceText = { text: '3号跑到队友身边。', textSource: 'asr' };
  f.store.putTranscript('alice', 'capture-a', sourceText);
  const persisted = f.open().material('bob', 'capture-a');
  assert.equal(persisted.authorId, 'alice'); assert.deepEqual(persisted.firstTranscript, sourceText); assert.equal(persisted.audioReady, true);
});

test('audio writes verify length, type, hash and readback; retry never replaces original', t => {
  const f = fixture(t); f.register();
  rejects(() => f.store.audio('alice', 'capture-a'), 'ONLINE_MATERIAL_NOT_READY');
  rejects(() => f.store.putAudio('alice', 'capture-a', Buffer.from('different'), f.input.source.audio.mimeType), 'ONLINE_MATERIAL_CONFLICT');
  rejects(() => f.store.putAudio('alice', 'capture-a', f.audio, 'audio/mp4'), 'ONLINE_MATERIAL_CONFLICT');
  assert.equal(f.store.material('alice', 'capture-a').audioReady, false);
  const saved = f.store.putAudio('alice', 'capture-a', f.audio, f.input.source.audio.mimeType);
  assert.equal(saved.audioReady, true); assert.deepEqual(f.store.putAudio('alice', 'capture-a', f.audio, f.input.source.audio.mimeType), saved);
  assert.equal(sha(f.open().audio('alice', 'capture-a').bytes), f.input.source.audio.sha256);
  const db = new DatabaseSync(join(f.directory, 'shared-materials.sqlite'));
  db.prepare('UPDATE shared_materials SET audio=? WHERE capture_id=?').run(Buffer.from('damaged'), 'capture-a'); db.close();
  rejects(() => f.store.audio('alice', 'capture-a'), 'ONLINE_MATERIAL_CORRUPT');
  rejects(() => f.store.putAudio('alice', 'capture-a', f.audio, f.input.source.audio.mimeType), 'ONLINE_MATERIAL_CORRUPT');
});

test('first transcript stays immutable and revisions append current text with optimistic concurrency', t => {
  const f = fixture(t); f.register(); const transcript = { text: '三号传球给同伴。', textSource: 'asr' };
  const first = f.store.putTranscript('alice', 'capture-a', transcript); assert.equal(first.version, 2);
  assert.deepEqual(f.store.putTranscript('alice', 'capture-a', transcript), first);
  rejects(() => f.store.putTranscript('alice', 'capture-a', { ...transcript, text: '原音被改写' }), 'ONLINE_MATERIAL_CONFLICT');
  const request = { operationId: 'edit-a', expectedVersion: first.version, text: '3号传球给同伴。', reason: '号码格式' };
  rejects(() => f.store.revise('bob', 'capture-a', request), 'ONLINE_MATERIAL_FORBIDDEN');
  rejects(() => f.store.revise('admin', 'capture-a', request), 'ONLINE_NOT_FOUND');
  const edited = f.store.revise('alice', 'capture-a', request); assert.equal(edited.version, 3);
  assert.equal(edited.revisions[0].beforeText, transcript.text); assert.equal(edited.revisions[0].actor, 'alice');
  assert.deepEqual(f.open().revise('alice', 'capture-a', request), edited);
  rejects(() => f.store.revise('alice', 'capture-a', { ...request, text: '改了幂等内容' }), 'ONLINE_MATERIAL_CONFLICT');
  rejects(() => f.store.revise('alice', 'capture-a', { ...request, operationId: 'stale-edit' }), 'ONLINE_MATERIAL_CONFLICT');
  f.command('admin', 'joinClass', { classId: f.classroom.id });
  const latest = f.store.revise('admin', 'capture-a', { ...request, operationId: 'admin-edit', expectedVersion: 3, text: '3号把球传给同伴。' });
  assert.deepEqual(latest.firstTranscript, transcript); assert.equal(latest.revisions.length, 2); assert.equal(latest.version, 4);
  assert.equal(latest.revisions[1].beforeText, edited.effectiveText);
});

test('revoked accounts and demoted administrators cannot replay successful material operations', t => {
  const f = fixture(t); f.register(); f.store.putTranscript('alice', 'capture-a', { text: '原文', textSource: 'manual' });
  f.command('admin', 'joinClass', { classId: f.classroom.id });
  const request = { operationId: 'privileged-edit', expectedVersion: 2, text: '管理员修订' };
  f.store.revise('admin', 'capture-a', request);
  f.command('admin', 'setRole', { memberId: 'bob', role: 'admin' });
  f.command('bob', 'setRole', { memberId: 'admin', role: 'observer' });
  rejects(() => f.store.revise('admin', 'capture-a', request), 'ONLINE_MATERIAL_FORBIDDEN');
  changeMember(f.directory, 'revoke', 'alice');
  rejects(() => f.register(), 'UNAUTHORIZED'); rejects(() => f.store.material('alice', 'capture-a'), 'UNAUTHORIZED');
});

test('unknown presence, unfinished observation and missing parts remain explicitly incomplete', t => {
  const f = fixture(t); f.register();
  let state = f.store.list('bob', f.classroom.id).state;
  assert.equal(state.incomplete, true); assert.equal(state.missingAudio, 1); assert.equal(state.missingTranscript, 1);
  assert.deepEqual(state.unknownMemberIds, ['alice', 'bob']); assert.deepEqual(state.unfinishedMemberIds, ['alice']);
  f.store.putAudio('alice', 'capture-a', f.audio, f.input.source.audio.mimeType);
  f.store.putTranscript('alice', 'capture-a', { text: '原文', textSource: 'asr' });
  for (const actor of ['alice', 'bob']) f.command(actor, 'reportPresence', { classId: f.classroom.id, deviceId: 'phone', recording: false, pendingUploads: 0, pendingProcessing: 0 });
  assert.equal(f.store.list('alice', f.classroom.id).state.incomplete, true);
  f.command('alice', 'observationAction', { classId: f.classroom.id, action: 'complete' });
  state = f.store.list('alice', f.classroom.id).state; assert.equal(state.incomplete, false);
  f.clock.value += 60001; assert.equal(f.store.list('alice', f.classroom.id).state.incomplete, true);
});

test('original source rejects oversized/malformed manifests and duplicate local attempts', t => {
  const f = fixture(t), invalid = value => rejects(() => f.register(value), 'ONLINE_MATERIAL_INVALID');
  invalid({ ...f.input, source: { ...f.input.source, audio: { ...f.input.source.audio, byteLength: SHARED_LIMITS.audioBytes + 1 } } });
  invalid({ ...f.input, source: { ...f.input.source, durationMs: NaN } });
  invalid({ ...f.input, source: { ...f.input.source, studentIds: ['invented'] } });
  invalid({ ...f.input, source: { ...f.input.source, audio: { ...f.input.source.audio, mimeType: 'text/html' } } });
  f.register(); f.begin('capture-b'); f.finish('capture-b');
  rejects(() => f.register(f.input, 'capture-b'), 'ONLINE_MATERIAL_CONFLICT');
  rejects(() => f.store.putTranscript('alice', 'capture-a', { text: '原文', textSource: 'asr', actor: 'admin' }), 'ONLINE_MATERIAL_INVALID');
  rejects(() => f.store.revise('alice', 'capture-a', { operationId: 'edit', expectedVersion: 1, text: '无首次原文' }), 'ONLINE_MATERIAL_CONFLICT');
});

test('private shared database rejects linked directories before opening', t => {
  const f = fixture(t), target = join(f.directory, 'real'), link = join(f.directory, 'link'); mkdirSync(target);
  symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
  rejects(() => openSharedMaterialStore({ directory: join(link, 'nested'), onlineClassrooms: f.online }), 'ONLINE_MATERIAL_INVALID');
});
