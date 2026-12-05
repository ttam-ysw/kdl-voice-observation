import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openSharedMaterialStore } from '../backend/m028-shared-store.mjs';
import { openEvidenceStore } from '../backend/m028-evidence-store.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const rejects = (fn, code) => assert.throws(fn, error => error.code === code);
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function fixture(t, classifier) {
  const directory = mkdtempSync(join(tmpdir(), 'kdl-evidence-fictional-'));
  for (const actor of ['admin', 'alice', 'bob', 'outsider']) changeMember(directory, 'create', actor);
  const members = openMembers(directory), online = openOnlineClassroomStore({ directory, members });
  const materials = openSharedMaterialStore({ directory, onlineClassrooms: online });
  const stores = [], open = () => { const store = openEvidenceStore({ directory, onlineClassrooms: online, onlineMaterials: materials, classifier }); stores.push(store); return store; };
  t.after(() => { stores.forEach(instance => instance.close()); materials.close(); online.close(); });
  const command = (actor, command, payload) => online.execute(actor, { operationId: randomUUID(), expectedRevision: online.workspace(actor).revision, command, payload }).result;
  online.initializeAdmin('admin');
  const roster = command('admin', 'saveRoster', { schoolName: '虚构校', className: '虚构班', students: [{ name: '虚构甲', number: 1 }, { name: '虚构乙', number: 2 }] });
  const classroom = command('admin', 'createClass', { title: '虚构课', rosterId: roster.id, studentIds: roster.students.map(item => item.id),
    plannedStartAt: '2030-10-11T02:00:00Z', plannedEndAt: '2030-10-11T03:00:00Z', indicatorIds: ['U001'], visibility: 'public' });
  for (const actor of ['alice', 'bob']) command(actor, 'joinClass', { classId: classroom.id });
  command('alice', 'claimStudents', { classId: classroom.id, studentIds: [classroom.students[0].id] });
  command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'session-a' });
  command('alice', 'beginCapture', { classId: classroom.id, captureId: 'capture-a', deviceId: 'phone-a', studentIds: [classroom.students[0].id] });
  command('alice', 'finishCapture', { classId: classroom.id, captureId: 'capture-a', deviceId: 'phone-a' });
  const audio = Buffer.from('fictional-audio-bytes');
  materials.registerSource('alice', 'capture-a', { classId: classroom.id, deviceId: 'phone-a', source: { localSessionId: 'session-a', draftId: 'draft-a', attemptId: 'attempt-a', finalizeId: 'finalize-a',
    sequence: 1, capturedAt: new Date().toISOString(), durationMs: 2000, audio: { sha256: sha(audio), byteLength: audio.length, mimeType: 'audio/webm' } } });
  materials.putAudio('alice', 'capture-a', audio, 'audio/webm'); materials.putTranscript('alice', 'capture-a', { text: '😀1号向2号传球。', textSource: 'asr' });
  const source = () => { const m = materials.material('alice', 'capture-a'); return { materialId: m.id, version: m.version, text: m.effectiveText, sha256: sha(m.effectiveText) }; };
  const unit = (origin = 'human', textSource = source()) => ({ id: 'unit-one', subjectIds: [classroom.students[0].id], indicatorIds: ['U007'],
    sourceType: 'observer_description', source_refs: [{ record_id: 'capture-a', raw_revision: textSource.version, start: 1, end: [...textSource.text].length,
      quote: [...textSource.text].slice(1).join(''), text_sha256: textSource.sha256, offset_unit: 'unicode_code_points' }],
    audio: null, status: origin === 'human' ? 'human_modified' : 'candidate' });
  const store = open();
  const request = (extra = {}) => ({ operationId: randomUUID(), expectedSourceVersion: source().version, expectedRevision: store.read('alice', 'capture-a').revision, ...extra });
  return { directory, online, materials, store, open, command, classroom, source, unit, request, audio };
}
const model = { provider: 'deepseek', requestedModel: 'fixture', actualModel: 'fixture-no-network', promptVersion: 'fixture-v1', usage: { prompt_tokens: 10, completion_tokens: 10 } };

test('default classification is unavailable with zero jobs; saved source still permits manual evidence', t => {
  const f = fixture(t); assert.equal(f.store.read('alice', 'capture-a').status, 'unavailable');
  rejects(() => f.store.classify('alice', 'capture-a', f.request()), 'ONLINE_EVIDENCE_UNAVAILABLE');
  assert.equal(f.store.schedule('alice', 'capture-a'), false); assert.equal(f.store.read('alice', 'capture-a').jobs.length, 0);
  const result = f.store.revise('alice', 'capture-a', f.request({ units: [f.unit()] }));
  assert.equal(result.status, 'complete'); assert.equal(result.available, false); assert.equal(result.current.origin, 'human');
  assert.equal(result.revision, 1); assert.equal(result.current.units[0].indicatorIds[0], 'U007');
});

test('read and write permissions require membership; only author or joined administrator may revise', t => {
  const f = fixture(t), input = f.request({ units: [f.unit()] });
  assert.equal(f.store.read('bob', 'capture-a').materialId, 'capture-a');
  for (const actor of ['admin', 'outsider']) {
    rejects(() => f.store.read(actor, 'capture-a'), 'ONLINE_NOT_FOUND');
    rejects(() => f.store.list(actor, f.classroom.id), 'ONLINE_NOT_FOUND');
  }
  rejects(() => f.store.revise('bob', 'capture-a', input), 'ONLINE_EVIDENCE_FORBIDDEN');
  f.command('admin', 'joinClass', { classId: f.classroom.id });
  const saved = f.store.revise('admin', 'capture-a', input); assert.equal(saved.current.actorId, 'admin');
  f.command('admin', 'setRole', { memberId: 'bob', role: 'admin' });
  f.command('bob', 'setRole', { memberId: 'admin', role: 'observer' });
  rejects(() => f.store.revise('admin', 'capture-a', input), 'ONLINE_EVIDENCE_FORBIDDEN');
  changeMember(f.directory, 'revoke', 'alice'); rejects(() => f.store.read('alice', 'capture-a'), 'UNAUTHORIZED');
});

test('manual revisions validate exact Unicode source, roster, indicator and audio bounds without changing originals', t => {
  const f = fixture(t), before = f.materials.material('alice', 'capture-a');
  const invalid = unit => rejects(() => f.store.revise('alice', 'capture-a', f.request({ units: [unit] })), 'ONLINE_EVIDENCE_INVALID');
  invalid({ ...f.unit(), subjectIds: ['invented-student'] });
  invalid({ ...f.unit(), indicatorIds: ['U012'] });
  invalid({ ...f.unit(), audio: { startMs: 0, endMs: 3000, method: 'manual' } });
  invalid({ ...f.unit(), source_refs: [{ ...f.unit().source_refs[0], start: 2 }] });
  invalid({ ...f.unit(), source_refs: [{ ...f.unit().source_refs[0], text_sha256: 'a'.repeat(64) }] });
  const input = f.request({ units: [{ ...f.unit(), subjectIds: [], indicatorIds: [], audio: { startMs: 10, endMs: 800, method: 'manual' } }], reason: '对象尚待明确' });
  const result = f.store.revise('alice', 'capture-a', input); assert.equal(result.current.units[0].source_refs[0].quote, '1号向2号传球。');
  assert.deepEqual(f.store.revise('alice', 'capture-a', input), result);
  assert.deepEqual(f.open().revise('alice', 'capture-a', input), result);
  rejects(() => f.store.revise('alice', 'capture-a', { ...input, reason: '修改同一幂等操作' }), 'ONLINE_EVIDENCE_CONFLICT');
  rejects(() => f.store.revise('alice', 'capture-a', { ...input, operationId: randomUUID() }), 'ONLINE_EVIDENCE_CONFLICT');
  assert.deepEqual(f.materials.material('alice', 'capture-a'), before); assert.deepEqual(f.materials.audio('alice', 'capture-a').bytes, f.audio);
});

test('automatic scheduling and repeated requests produce one model job and one immutable batch', async t => {
  let calls = 0, f; const classifier = { available: true, async classify({ source }) { calls++; return { units: [f.unit('model', source)], model }; } };
  f = fixture(t, classifier); assert.equal(f.store.schedule('alice', 'capture-a'), true); assert.equal(f.store.schedule('alice', 'capture-a'), false);
  const input = f.request(); f.store.classify('alice', 'capture-a', input); f.store.classify('alice', 'capture-a', input);
  await f.store.idle(); const result = f.store.read('bob', 'capture-a');
  assert.equal(calls, 1); assert.equal(result.status, 'complete'); assert.equal(result.history.length, 1); assert.equal(result.current.units[0].status, 'candidate');
  assert.equal(result.current.model.actualModel, 'fixture-no-network'); assert.equal(f.store.schedule('alice', 'capture-a'), false);
  f.store.classify('alice', 'capture-a', f.request()); await f.store.idle(); assert.equal(calls, 1);
});

test('failed calls require explicit retry; unknown results block further sending until budget reconciliation', async t => {
  let calls = 0, f; const classifier = { available: true, async classify({ source }) {
    calls++; if (calls === 1) throw Object.assign(Error('do not expose secret transport details'), { code: 'MODEL_INVALID_RESPONSE' });
    if (calls === 2) throw Object.assign(Error('unknown'), { code: 'MODEL_NETWORK_FAILED', outcomeUnknown: true });
    return { units: [f.unit('model', source)], model };
  } };
  f = fixture(t, classifier); f.store.schedule('alice', 'capture-a'); await f.store.idle();
  assert.equal(f.store.read('alice', 'capture-a').status, 'failed'); assert.equal(f.store.schedule('alice', 'capture-a'), false);
  rejects(() => f.store.classify('alice', 'capture-a', f.request()), 'ONLINE_EVIDENCE_RETRY_REQUIRED');
  f.store.classify('alice', 'capture-a', f.request({ retry: true })); await f.store.idle();
  assert.equal(f.store.read('alice', 'capture-a').status, 'unknown'); assert.equal(f.store.schedule('alice', 'capture-a'), false);
  rejects(() => f.store.classify('alice', 'capture-a', f.request({ retry: true })), 'ONLINE_EVIDENCE_OUTCOME_UNKNOWN');
  rejects(() => f.store.classify('alice', 'capture-a', f.request()), 'ONLINE_EVIDENCE_OUTCOME_UNKNOWN');
  const result = f.store.read('alice', 'capture-a'); assert.equal(calls, 2); assert.equal(result.status, 'unknown');
  assert.deepEqual(result.jobs.map(job => job.status), ['failed', 'outcome_unknown']);
  assert.equal(result.jobs[1].retryOf, result.jobs[0].id);
  assert.ok(!JSON.stringify(result).includes('secret transport details'));
});

test('source text revision invalidates current evidence without deleting history and rejects old expected source', t => {
  const f = fixture(t), input = f.request({ units: [f.unit()] }); f.store.revise('alice', 'capture-a', input);
  f.materials.revise('alice', 'capture-a', { operationId: 'source-edit', expectedVersion: 2, text: '😀1号提醒2号接球。' });
  const current = f.store.read('bob', 'capture-a'); assert.equal(current.status, 'stale'); assert.equal(current.current, null);
  assert.equal(current.history[0].source.text, '😀1号向2号传球。'); assert.equal(current.history[0].stale, true);
  rejects(() => f.store.revise('alice', 'capture-a', { ...input, operationId: randomUUID(), expectedRevision: 1 }), 'ONLINE_EVIDENCE_CONFLICT');
});

test('an explicit retry after a known failure may complete once without changing the failed attempt', async t => {
  let calls = 0, f;
  f = fixture(t, { available: true, async classify({ source }) {
    if (++calls === 1) throw Object.assign(Error('invalid provider response'), { code: 'CLASSIFICATION_INVALID_RESPONSE' });
    return { units: [f.unit('model', source)], model };
  } });
  f.store.schedule('alice', 'capture-a'); await f.store.idle();
  const input = f.request({ retry: true }); f.store.classify('alice', 'capture-a', input); await f.store.idle();
  f.store.classify('alice', 'capture-a', input); await f.store.idle();
  const result = f.store.read('alice', 'capture-a');
  assert.equal(calls, 2); assert.equal(result.status, 'complete');
  assert.deepEqual(result.jobs.map(job => job.status), ['failed', 'completed']);
  assert.equal(result.jobs[1].retryOf, result.jobs[0].id);
});

test('revocation before dispatch prevents a provider call and queued work cannot use an old permission snapshot', async t => {
  let calls = 0;
  const f = fixture(t, { available: true, async classify() { calls++; throw Error('must not dispatch'); } });
  f.store.schedule('alice', 'capture-a'); changeMember(f.directory, 'revoke', 'alice'); await f.store.idle();
  const result = f.store.read('bob', 'capture-a');
  assert.equal(calls, 0); assert.equal(result.jobs[0].status, 'failed');
  assert.equal(result.jobs[0].lastError, 'ACCESS_OR_SOURCE_UNAVAILABLE');
});

test('late model result never replaces manual evidence even for the same source version', async t => {
  const gate = deferred(); let f;
  f = fixture(t, { available: true, async classify({ source }) { await gate.promise; return { units: [f.unit('model', source)], model }; } });
  f.store.schedule('alice', 'capture-a'); await tick(); assert.equal(f.store.read('alice', 'capture-a').status, 'running');
  const manual = f.store.revise('alice', 'capture-a', f.request({ units: [{ ...f.unit(), indicatorIds: ['U028'] }] }));
  gate.resolve(); await f.store.idle();
  const result = f.store.read('alice', 'capture-a'); assert.equal(result.current.id, manual.current.id); assert.equal(result.current.units[0].indicatorIds[0], 'U028');
  assert.equal(result.history.length, 2); assert.equal(result.history[1].origin, 'model'); assert.equal(result.history[1].stale, true);
  assert.equal(result.jobs[0].status, 'superseded');
});

test('late result for edited text stays historical; fresh source is independently classified', async t => {
  const gate = deferred(); let f, calls = 0;
  f = fixture(t, { available: true, async classify({ source }) { if (++calls === 1) await gate.promise; return { units: [f.unit('model', source)], model }; } });
  f.store.schedule('alice', 'capture-a'); await tick();
  f.materials.revise('alice', 'capture-a', { operationId: 'source-edit', expectedVersion: 2, text: '😀1号提醒2号。' });
  f.store.schedule('alice', 'capture-a'); gate.resolve(); await f.store.idle();
  const result = f.store.read('alice', 'capture-a'); assert.equal(result.history.length, 2); assert.equal(result.current.source.version, 3);
  assert.equal(result.history[0].source.version, 2); assert.equal(result.history[0].stale, true); assert.equal(calls, 2);
});

test('process interruption is persisted as unknown and is not resubmitted after reopen', async t => {
  const gate = deferred(); let f, calls = 0;
  f = fixture(t, { available: true, async classify({ source }) { calls++; await gate.promise; return { units: [f.unit('model', source)], model }; } });
  f.store.schedule('alice', 'capture-a'); await tick(); assert.equal(calls, 1); f.store.close();
  const restarted = f.open(); await restarted.idle(); assert.equal(restarted.read('alice', 'capture-a').status, 'unknown');
  rejects(() => restarted.classify('alice', 'capture-a', { operationId: randomUUID(), expectedSourceVersion: 2, expectedRevision: 0, retry: true }), 'ONLINE_EVIDENCE_OUTCOME_UNKNOWN');
  assert.equal(restarted.schedule('alice', 'capture-a'), false); gate.resolve(); await f.store.idle();
  assert.equal(calls, 1); assert.equal(restarted.read('alice', 'capture-a').history.length, 0);
});

test('model cannot publish forged quote, human status or invented audio alignment', async t => {
  let f; f = fixture(t, { available: true, async classify() { return { units: [f.unit('human')], model }; } });
  f.store.schedule('alice', 'capture-a'); await f.store.idle();
  const result = f.store.read('alice', 'capture-a'); assert.equal(result.status, 'failed'); assert.equal(result.current, null); assert.equal(result.history.length, 0);
});

test('queued source changed before dispatch consumes no injected model call', async t => {
  let calls = 0; const f = fixture(t, { available: true, async classify() { calls++; throw Error('must not dispatch'); } });
  f.store.schedule('alice', 'capture-a');
  f.materials.revise('alice', 'capture-a', { operationId: 'edit-before-dispatch', expectedVersion: 2, text: '😀更正后的文字。' });
  await f.store.idle(); assert.equal(calls, 0); assert.equal(f.store.read('alice', 'capture-a').jobs[0].status, 'superseded');
});

test('opening and closing another connection preserves the active classifier owner', async t => {
  const wait = deferred(); let calls = 0;
  const f = fixture(t, { available: true, async classify() { calls++; await wait.promise; return { units: [], model }; } });
  f.store.schedule('alice', 'capture-a'); await tick();
  assert.equal(f.store.read('alice', 'capture-a').jobs[0].status, 'running');
  const other = f.open();
  assert.equal(other.read('alice', 'capture-a').jobs[0].status, 'running');
  other.close();
  assert.equal(f.store.read('alice', 'capture-a').jobs[0].status, 'running');
  wait.resolve(); await f.store.idle();
  assert.equal(calls, 1);
  assert.equal(f.store.read('alice', 'capture-a').status, 'complete');
});
