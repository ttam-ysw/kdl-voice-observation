import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openInterviewStore } from '../backend/m028-interview-store.mjs';
import { makeSourceRef } from '../fusion/online-evidence.mjs';
import * as modernEvidence from '../fusion/online-evidence.mjs';

// A fixed store source comparison, not a claim to recreate an entire old server.
const baselineSha256 = 'bf14f0945310042c9ca56030667180008b852d4b52cbe95b9529aa4871295409';
const baselineSource = process.env.KDL_INTERVIEW_PRE_TYPES_SOURCE;
const evidenceSha256 = 'c804f542e0c69e21cda82d6ad52a1c4c45748705fb301c1b31902da9848fbcb1';
const baselineRequired = { skip: !baselineSource && 'Set KDL_INTERVIEW_PRE_TYPES_SOURCE to the immutable source snapshot.' };
const digest = value => createHash('sha256').update(value).digest('hex');
async function baselineEvidence() {
  const bytes = readFileSync(join(dirname(baselineSource), evidenceSha256 + '.bin'));
  assert.equal(digest(bytes), evidenceSha256, 'The dependency is also the immutable pre-type source.');
  return import('data:text/javascript;base64,' + bytes.toString('base64'));
}
async function baselineFactory() {
  const bytes = readFileSync(baselineSource); assert.equal(digest(bytes), baselineSha256);
  let source = bytes.toString('utf8');
  for (const [relative, target] of [['./m028-interview-api.mjs', '../backend/m028-interview-api.mjs'],
    ['../fusion/guidance-catalog.mjs', '../fusion/guidance-catalog.mjs']]) {
    assert.equal(source.split(`'${relative}'`).length, 2);
    source = source.replace(`'${relative}'`, JSON.stringify(new URL(target, import.meta.url).href));
  }
  const evidenceBytes = readFileSync(join(dirname(baselineSource), evidenceSha256 + '.bin'));
  assert.equal(digest(evidenceBytes), evidenceSha256);
  assert.equal(source.split("'../fusion/online-evidence.mjs'").length, 2);
  source = source.replace("'../fusion/online-evidence.mjs'", JSON.stringify('data:text/javascript;base64,' + evidenceBytes.toString('base64')));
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
async function fixture(t) {
  const oldFactory = await baselineFactory(), originalDirectory = mkdtempSync(join(tmpdir(), 'kdl-interview-types-before-'));
  const classId = 'fictional-class', interviewId = 'fictional-interview', startedAt = '2026-10-15T01:00:00.000Z';
  const classroom = { id: classId, assignments: [{ memberId: 'alice', studentId: 'fictional-student' }],
    students: [{ id: 'fictional-student', name: '虚构学生甲', number: 1 }], indicatorIds: ['U001'],
    members: ['alice', 'bob', 'admin'].map(memberId => ({ memberId, stage: 'P0' })) };
  const access = { status: 'active', members: ['alice', 'bob', 'admin'].map(memberId => ({ memberId, stage: 'P0',
    observation: { state: 'observing', localSessionId: memberId === 'alice' ? 'fictional-local' : null } })),
    captureLeases: [{ captureId: 'fictional-capture', memberId: 'alice', deviceId: 'fictional-phone', active: true, studentIds: ['fictional-student'] }] };
  const classrooms = { materialContext(actor, id) { assert.equal(id, classId); assert.ok(['alice', 'bob', 'admin'].includes(actor));
    return structuredClone({ ...access, actor: { id: actor, role: actor === 'admin' ? 'admin' : 'observer' } }); },
    classDetails(actor, id) { this.materialContext(actor, id); return { classroom: structuredClone(classroom) }; } };
  const classifier = { available: true, async classify() { return { units: [], model: { provider: 'fictional', actualModel: 'no-network' } }; } };
  const advisor = { available: true, async generateInterviewFollowup(input) { return { question: '请说一次刚才发生的具体情况。',
    condition: '愿意交流时', subjectIds: ['fictional-student'], indicatorIds: ['U001'],
    source_refs: [makeSourceRef(input.source, 0, [...input.source.text].length)], model: { provider: 'fictional', actualModel: 'no-network' } }; } };
  const stores = new Set(), clock = { value: Date.parse(startedAt) };
  const open = (factory, directory, enabled = false) => {
    const store = factory({ directory, onlineClassrooms: classrooms, classifier: enabled ? classifier : null,
      advisor: enabled ? advisor : null, now: () => clock.value }); stores.add(store); return store;
  };
  const close = store => { store.close(); stores.delete(store); };
  t.after(() => { for (const store of stores) store.close(); });
  let sequence = 0;
  const request = (action, payload = {}, operationId = 'fictional-operation-' + (++sequence)) => ({ schema: 'kdl.interview.v1', action, operationId,
    payload: { classId, ...(['saveBaseOutline', 'voiceprint'].includes(action) ? {} : { interviewId }), ...payload } });
  const original = open(oldFactory, originalDirectory, true);
  original.execute('admin', request('saveBaseOutline', { expectedVersion: 0, questions: [{ id: 'fictional-outline', question: '刚才发生了什么？', indicatorIds: ['U001'] }] }));
  const createRequest = request('create', { deviceId: 'fictional-phone', localSessionId: 'fictional-local', captureId: 'fictional-capture',
    segmentId: 'fictional-segment', startedAt });
  const createResponse = original.execute('alice', createRequest);
  const audio = Buffer.from('fictional original interview bytes; never decode or upload');
  const chunk = (id, sequence) => ({ id, interviewId, segmentId: 'fictional-segment', sequence, segmentSequence: sequence,
    startMs: (sequence - 1) * 10000, endMs: sequence * 10000, capturedAt: startedAt, mimeType: 'audio/webm;codecs=opus',
    byteLength: audio.length, sha256: digest(audio), durationMethod: 'capture_clock' });
  original.execute('alice', request('registerChunk', { chunk: chunk('fictional-chunk-one', 1) }));
  original.execute('alice', request('registerChunk', { chunk: chunk('fictional-chunk-two', 2) }));
  original.putAudio('alice', classId, interviewId, 'fictional-chunk-one', audio, 'audio/webm;codecs=opus');
  original.execute('alice', request('addManualTurn', { turnId: 'fictional-manual-turn', text: '虚构学生甲说自己提醒了同伴。', speakerLabel: 'fictional-speaker',
    chunkIds: ['fictional-chunk-one'], audio: { startMs: 0, endMs: 3000, method: 'manual' } }));
  await original.idle();
  original.appendProviderEvent('alice', classId, interviewId, { id: 'fictional-asr-event', provider: 'iflytek', kind: 'final', raw: { fictional: true },
    turn: { id: 'fictional-asr-turn', text: '我后来跑回去补位。', speakerLabel: 'fictional-speaker', chunkIds: ['fictional-chunk-one'],
      audio: { startMs: 3000, endMs: 7000, method: 'asr' }, quality: { clear: true, overlap: false, stable: true, effectiveVoiceMs: 4000 } } });
  await original.idle();
  original.execute('alice', request('reviseTurn', { turnId: 'fictional-manual-turn', expectedVersion: 2, text: '虚构学生甲说自己提醒同伴回去补位。' }));
  await original.idle();
  original.execute('alice', request('bindSpeaker', { turnIds: ['fictional-manual-turn', 'fictional-asr-turn'], identity: { kind: 'student', id: 'fictional-student' },
    expectedIdentityVersions: { 'fictional-manual-turn': 0, 'fictional-asr-turn': 0 } }));
  await original.idle();
  original.execute('alice', request('voiceprint', { profileId: 'fictional-profile', expectedVersion: 0, operation: 'prepare', identity: { kind: 'student', id: 'fictional-student' },
    references: [{ interviewId, turnId: 'fictional-asr-turn' }] }));
  original.execute('alice', request('setState', { state: 'paused', at: startedAt, lastSequence: 2 }));
  await original.idle(); close(original);
  const beforePersisted = persisted(originalDirectory), originalDigest = digest(readFileSync(join(originalDirectory, 'online-interviews.sqlite')));
  const newDirectory = mkdtempSync(join(tmpdir(), 'kdl-interview-types-after-'));
  copyFileSync(join(originalDirectory, 'online-interviews.sqlite'), join(newDirectory, 'online-interviews.sqlite'));
  return { classId, interviewId, oldFactory, originalDirectory, newDirectory, originalDigest, beforePersisted,
    audio, chunk, createRequest, createResponse, clock, request, open, close };
}
function project(store, f) { return { list: store.list('bob', f.classId), detail: store.interview('bob', f.classId, f.interviewId),
  audio: store.audio('bob', f.classId, f.interviewId, 'fictional-chunk-one') }; }

test('pre-type interview SQLite retains raw chunks, first manual/ASR text, revisions, jobs, receipts and voiceprint drafts', baselineRequired, async t => {
  const f = await fixture(t), old = f.open(f.oldFactory, f.originalDirectory), modern = f.open(openInterviewStore, f.newDirectory);
  assert.deepEqual(project(modern, f), project(old, f));
  assert.deepEqual(persisted(f.newDirectory), f.beforePersisted);
  const session = modern.interview('bob', f.classId, f.interviewId);
  assert.equal(session.turns[0].firstFinal, null); assert.equal(session.turns[0].manualOriginal.text, '虚构学生甲说自己提醒了同伴。');
  assert.equal(session.turns[1].firstFinal.text, '我后来跑回去补位。');
  assert.ok(session.classificationJobs.some(job => job.status === 'completed'));
  assert.ok(session.followup.jobs.some(job => job.status === 'completed'));
  assert.equal(session.completeAudio, false); assert.deepEqual(session.pendingAudioChunkIds, ['fictional-chunk-two']);
  assert.equal(session.providerEvents.length, 1); assert.equal(digest(project(modern, f).audio.bytes), digest(f.audio));
  const list = modern.list('bob', f.classId); assert.equal(list.profiles[0].providerRegistered, false);
  assert.deepEqual(modern.execute('alice', f.createRequest), f.createResponse, 'Interview receipts retain their saved response, rather than projecting current state.');
  assert.deepEqual(persisted(f.newDirectory), f.beforePersisted);
  f.close(old); f.close(modern);
  assert.equal(digest(readFileSync(join(f.originalDirectory, 'online-interviews.sqlite'))), f.originalDigest);
});

test('copied pre-type interview continues pending audio, manual revision, evidence and outline with identical rows and replay rules', baselineRequired, async t => {
  const f = await fixture(t), old = f.open(f.oldFactory, f.originalDirectory), modern = f.open(openInterviewStore, f.newDirectory);
  const compare = action => assert.deepEqual(action(modern), action(old));
  compare(store => store.putAudio('alice', f.classId, f.interviewId, 'fictional-chunk-two', f.audio, 'audio/webm;codecs=opus'));
  const revision = f.request('reviseTurn', { turnId: 'fictional-manual-turn', expectedVersion: 3, text: '虚构学生甲说自己提醒同伴并回去补位。' });
  compare(store => store.execute('alice', revision));
  const beforeReplay = persisted(f.newDirectory); compare(store => store.execute('alice', revision));
  assert.deepEqual(persisted(f.newDirectory), beforeReplay);
  const turn = modern.interview('alice', f.classId, f.interviewId).turns[0];
  const evidence = f.request('saveEvidence', { turnId: turn.id, expectedVersion: turn.version, expectedIdentityVersion: turn.identityVersion,
    expectedEvidenceRevision: turn.evidence.revision, units: [{ id: 'fictional-evidence', subjectIds: ['fictional-student'], indicatorIds: ['U001'],
      sourceType: 'student_self_report', source_refs: [makeSourceRef(turn.source, 0, [...turn.source.text].length)], audio: null, status: 'human_modified' }] });
  compare(store => store.execute('alice', evidence));
  compare(store => store.execute('alice', f.request('saveOutline', { expectedRevision: 0, questions: ['还有一次具体情况吗？'] }, 'fictional-save-outline')));
  compare(store => store.execute('alice', f.request('setState', { state: 'completed', at: '2026-10-15T01:01:00Z', lastSequence: 2 }, 'fictional-complete')));
  assert.equal(modern.interview('bob', f.classId, f.interviewId).completeAudio, true);
  assert.deepEqual(project(modern, f), project(old, f)); assert.deepEqual(persisted(f.newDirectory), persisted(f.originalDirectory));
  for (const store of [old, modern]) {
    assert.throws(() => store.execute('alice', { ...revision, payload: { ...revision.payload, text: '同一操作号不同内容' } }), error => error.code === 'ONLINE_INTERVIEW_CONFLICT');
    assert.throws(() => store.putAudio('bob', f.classId, f.interviewId, 'fictional-chunk-one', f.audio, 'audio/webm;codecs=opus'), error => error.code === 'ONLINE_INTERVIEW_FORBIDDEN');
    assert.throws(() => store.putAudio('alice', f.classId, f.interviewId, 'fictional-chunk-one', Buffer.from('corrupt bytes'), 'audio/webm;codecs=opus'), error => error.code === 'ONLINE_INTERVIEW_CONFLICT');
    assert.equal(store.interview('bob', f.classId, f.interviewId).turns[0].manualOriginal.text, '虚构学生甲说自己提醒了同伴。');
    assert.equal(store.interview('bob', f.classId, f.interviewId).turns[1].firstFinal.text, '我后来跑回去补位。');
  }
});

test('pre-type evidence helper preserves Unicode source references, unknown source validation and rejected model/manual ranges', baselineRequired, async () => {
  const old = await baselineEvidence();
  const source = { materialId: 'fictional-turn', version: 2, text: '甲😀传球给乙。', sha256: digest('甲😀传球给乙。') };
  const observe = call => { try { return { value: call() }; } catch (error) { return { error: error.name, message: error.message, code: error.code }; } };
  for (let index = 0; index <= source.text.length; index++) {
    assert.deepEqual(observe(() => modernEvidence.utf16ToCodePoint(source.text, index)), observe(() => old.utf16ToCodePoint(source.text, index)));
  }
  for (let index = 0; index <= [...source.text].length; index++) {
    assert.equal(modernEvidence.codePointToUtf16(source.text, index), old.codePointToUtf16(source.text, index));
  }
  const ref = old.makeSourceRef(source, 1, 4);
  for (const input of [null, 1, 'unknown', {}, ref, { ...ref, raw_revision: 3 }, { ...ref, start: -1 }, { ...ref, end: 1 }, { ...ref, quote: 'wrong' }]) {
    assert.deepEqual(observe(() => modernEvidence.validateSourceRef(source, input)), observe(() => old.validateSourceRef(source, input)));
  }
  const options = { source, students: [{ id: 'fictional-student' }], indicatorIds: ['U001'], origin: 'human', durationMs: 5000 };
  const unit = { id: 'fictional-unit', subjectIds: ['fictional-student'], indicatorIds: ['U001'], sourceType: 'observer_description',
    source_refs: [ref], audio: { startMs: 0, endMs: 5000, method: 'manual' }, status: 'human_modified' };
  const cases = [null, {}, [], [unit], [{ ...unit, id: 1 }], [{ ...unit, subjectIds: ['unknown'] }],
    [{ ...unit, source_refs: [{ ...ref, quote: 'wrong' }] }], [{ ...unit, audio: { ...unit.audio, endMs: 5001 } }],
    [{ ...unit, extra: 'unknown' }], [{ ...unit, status: 'accepted' }]];
  for (const input of cases) for (const origin of ['human', 'model']) {
    assert.deepEqual(observe(() => modernEvidence.validateUnits(input, { ...options, origin })), observe(() => old.validateUnits(input, { ...options, origin })));
  }
  for (const range of [null, unit, { ...unit, audio: { startMs: 4000, endMs: 6000, method: 'manual' } }]) {
    assert.deepEqual(modernEvidence.playbackRange(range, 5000), old.playbackRange(range, 5000));
  }
});
