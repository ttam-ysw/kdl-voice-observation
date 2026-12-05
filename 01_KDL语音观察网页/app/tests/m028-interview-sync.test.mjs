import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createOnlineInterviewSync, exportSharedInterview, interviewSyncPending } from '../frontend/online-interviews.js';
import { inspectStoredZip } from '../data/zip-archive.mjs';
import { openInterviewStore } from '../backend/m028-interview-store.mjs';
import { dispatchInterviewRequest } from '../backend/m028-interview-api.mjs';
import { createInterviewSession } from '../fusion/interview-session.mjs';
import { emptyInterviewDocument, manualInterviewTurn, appendInterviewTurn, bindInterviewSpeaker, saveInterviewEvidence } from '../fusion/interview-document.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
async function fixture(t, providers = {}) {
  const classId = 'class-a', interviewId = 'interview-a', memberId = 'alice', deviceId = 'phone-a';
  const students = [{ id: 'student-a', name: '虚构甲', number: 1 }];
  const classroom = { id: classId, students, members: [{ memberId }, { memberId: 'admin' }], indicatorIds: ['U001'], assignments: [{ studentId: 'student-a', memberId }] };
  const captureLeases = [{ captureId: 'capture-a', memberId, deviceId, studentIds: ['student-a'], active: true }];
  const onlineClassrooms = {
    materialContext(actor, requestedClass) { assert.equal(requestedClass, classId); return { actor: { id: actor, role: actor === 'admin' ? 'admin' : 'observer' },
      status: 'active', members: [{ memberId, observation: { state: 'observing', localSessionId: 'local-a' } }], captureLeases }; },
    classDetails() { return { classroom }; },
  };
  const server = openInterviewStore({ directory: mkdtempSync(join(tmpdir(), 'kdl-interview-sync-fictional-')), onlineClassrooms, ...providers });
  t.after(() => server.close());
  let session = createInterviewSession({ id: interviewId, classId, observerId: memberId, document: emptyInterviewDocument() });
  session.unrelatedField = { preserved: true }; const chunks = [];
  const store = { get: async id => { assert.equal(id, session.id); return structuredClone(session); },
    updateSession: async (id, transform) => { assert.equal(id, session.id); session = { ...transform(structuredClone(session)), revision: session.revision + 1, updatedAt: new Date().toISOString() }; return structuredClone(session); },
    getChunks: async () => structuredClone(chunks) };
  let intercept = null; const calls = [];
  const fetcher = async (target, input) => {
    assert.ok(target.startsWith('/api/online/interviews')); assert.equal(input.headers['x-kdl-request'], '1'); assert.equal(input.credentials, 'same-origin');
    if (input.method !== 'GET') assert.equal(input.headers['x-csrf-token'], 'fake-csrf');
    const command = input.method === 'POST' ? JSON.parse(input.body) : null;
    calls.push({ target, method: input.method, command });
    try {
      await intercept?.({ phase: 'before', target, input, command });
      const result = dispatchInterviewRequest(server, { target, method: input.method, actor: memberId, input: command,
        bytes: input.method === 'PUT' ? Buffer.from(await input.body.arrayBuffer()) : undefined, contentType: input.headers['content-type'] });
      await intercept?.({ phase: 'after', target, input, command, result });
      return new Response(JSON.stringify(result));
    } catch (error) {
      if (!error.status) throw error;
      return new Response(JSON.stringify({ error: { code: error.code, message: error.message } }), { status: error.status });
    }
  };
  const options = { classId, memberId, deviceId, localSessionId: 'local-a', getCsrfToken: () => 'fake-csrf', fetcher };
  let sync = createOnlineInterviewSync(options);
  async function start(segmentId = 'segment-a', captureId = 'capture-a') {
    await sync.beforeRecord(session, segmentId, store, captureId);
    await store.updateSession(session.id, current => ({ ...current, status: 'recording', segments: [...current.segments,
      { id: segmentId, state: 'open', startMs: current.durationMs, endMs: current.durationMs, chunkCount: 0, startedAt: new Date().toISOString() }] }));
  }
  async function chunk(segmentId = 'segment-a', duration = 1500.75) {
    const segment = session.segments.find(item => item.id === segmentId), content = Buffer.from('synthetic-container-chunk-' + chunks.length), blob = new Blob([content], { type: 'audio/webm' });
    const item = { id: 'chunk-' + (chunks.length + 1), interviewId, segmentId, sequence: chunks.length + 1, segmentSequence: segment.chunkCount + 1,
      startMs: segment.endMs, endMs: segment.endMs + duration, capturedAt: new Date().toISOString(), mimeType: blob.type, byteLength: blob.size, sha256: sha(content), blob };
    chunks.push(item);
    await store.updateSession(session.id, current => ({ ...current, chunkCount: chunks.length, byteLength: current.byteLength + blob.size, durationMs: item.endMs,
      segments: current.segments.map(value => value.id === segmentId ? { ...value, chunkCount: value.chunkCount + 1, endMs: item.endMs } : value) })); return item;
  }
  async function stop(status = 'stopped') {
    await store.updateSession(session.id, current => ({ ...current, status, segments: current.segments.map(segment => segment.state === 'open' ? { ...segment, state: 'complete', endedAt: new Date().toISOString() } : segment) }));
    return sync.afterRecord(session, store);
  }
  const command = (action, payload) => server.execute('admin', { schema: 'kdl.interview.v1', operationId: randomUUID(), action, payload: { classId, interviewId, ...payload } });
  return { classId, interviewId, memberId, deviceId, students, store, server, chunks, captureLeases, calls, start, chunk, stop, command,
    sync: () => sync, resetSync() { sync = createOnlineInterviewSync(options); return sync; }, session: () => structuredClone(session),
    intercept: value => { intercept = value; }, remote: () => server.interview(memberId, classId, interviewId),
    setDocument: document => store.updateSession(interviewId, current => ({ ...current, document })),
  };
}

test('durable source, fractional timing, speaker and described student stay separate in shared interview', async t => {
  const f = await fixture(t); await f.start(); const chunk = await f.chunk(); await f.chunk('segment-a', 0);
  let document = appendInterviewTurn(f.session().document, await manualInterviewTurn({ id: 'turn-a', text: '😀小甲提醒队友。', speakerLabel: 'speaker-a', chunkIds: [chunk.id] }));
  document = bindInterviewSpeaker(document, { turnIds: ['turn-a'], identity: { kind: 'member', id: 'alice' }, actor: 'alice' });
  document = saveInterviewEvidence(document, { turnId: 'turn-a', start: 1, end: 8, subjectIds: ['student-a'], indicatorIds: ['U001'], sourceType: 'observer_description',
    students: f.students, durationMs: f.session().durationMs, actor: 'alice' });
  await f.setDocument(document); const result = await f.stop();
  assert.equal(result.pendingCount, 0); const remote = f.remote();
  assert.equal(remote.state, 'completed'); assert.equal(remote.completeAudio, true); assert.equal(remote.chunkCount, 2);
  assert.equal(remote.chunks[0].endMs, 1500.75); assert.equal(remote.chunks[1].startMs, remote.chunks[1].endMs);
  assert.deepEqual(remote.turns[0].identity, { kind: 'member', id: 'alice' });
  assert.deepEqual(remote.turns[0].evidence.current.units[0].subjectIds, ['student-a']);
  assert.equal(remote.turns[0].evidence.current.units[0].source_refs[0].quote, '小甲提醒队友。');
  assert.deepEqual(f.session().unrelatedField, { preserved: true });
  assert.equal(remote.transcriptionStatus, 'not_connected');
});

test('lost creation receipt and reloaded synchronizer reuse durable operation and create one session', async t => {
  const f = await fixture(t); let failed = false;
  f.intercept(({ phase, command }) => { if (!failed && phase === 'after' && command?.action === 'create') { failed = true; throw Error('response lost'); } });
  await assert.rejects(f.start(), /response lost/);
  const operationId = f.session().onlineSync.operations.create.operationId;
  f.resetSync(); f.intercept(null); await f.start();
  assert.equal(f.session().onlineSync.operations.create.operationId, operationId);
  assert.equal(f.server.list('alice', f.classId).interviews.length, 1);
  assert.equal(f.remote().segments.length, 1);
});

test('lost audio receipt is reconciled and cannot duplicate upload or finalization', async t => {
  const f = await fixture(t); await f.start(); await f.chunk(); let failed = false;
  f.intercept(({ phase, input }) => { if (!failed && phase === 'after' && input.method === 'PUT') { failed = true; throw Error('upload receipt lost'); } });
  await assert.rejects(f.stop(), /upload receipt lost/);
  assert.equal(f.remote().state, 'completed');
  f.resetSync(); f.intercept(null); await f.sync().afterRecord(f.session(), f.store); await f.sync().afterRecord(f.session(), f.store);
  assert.equal(f.remote().chunkCount, 1); assert.equal(f.remote().completeAudio, true);
  assert.equal(f.calls.filter(item => item.method === 'PUT').length, 1);
});

test('pause and resume keep one interview with separate encoder runs and capture leases', async t => {
  const f = await fixture(t); await f.start(); await f.chunk(); await f.stop('paused');
  f.captureLeases[0].active = false;
  f.captureLeases.push({ captureId: 'capture-b', memberId: 'alice', deviceId: 'phone-a', studentIds: ['student-a'], active: true });
  await f.start('segment-b', 'capture-b'); await f.chunk('segment-b'); await f.stop();
  assert.equal(f.remote().segments.length, 2); assert.equal(f.server.list('alice', f.classId).interviews.length, 1);
  assert.equal(f.remote().chunks[1].segmentSequence, 1); assert.equal(f.remote().completeAudio, true);
});

test('shared admin revision is preserved when local text is unchanged and concurrent edits conflict', async t => {
  const f = await fixture(t); await f.start(); const chunk = await f.chunk();
  await f.setDocument(appendInterviewTurn(f.session().document, await manualInterviewTurn({ id: 'turn-a', text: '首次原话', chunkIds: [chunk.id] })));
  await f.stop(); f.command('reviseTurn', { turnId: 'turn-a', expectedVersion: 2, text: '管理员独立修订' });
  await f.sync().flush(f.session(), f.store); assert.equal(f.remote().turns[0].effectiveText, '管理员独立修订');
  const document = f.session().document; document.turns[0].effectiveText = '本机另外修订'; await f.setDocument(document);
  await assert.rejects(f.sync().flush(f.session(), f.store), error => error.code === 'INTERVIEW_SYNC_CONFLICT');
  assert.equal(f.remote().turns[0].effectiveText, '管理员独立修订'); assert.equal(f.session().document.turns[0].effectiveText, '本机另外修订');
});

test('failed material remains local while completed remote state allows later audio supplementation', async t => {
  const f = await fixture(t); await f.start(); await f.chunk();
  f.intercept(({ phase, input }) => { if (phase === 'before' && input.method === 'PUT') throw Error('offline audio'); });
  await assert.rejects(f.stop(), /offline audio/);
  assert.equal(f.remote().state, 'completed'); assert.equal(f.remote().completeAudio, false); assert.equal(f.session().chunkCount, 1);
  f.intercept(null); await f.sync().flush(f.session(), f.store); assert.equal(f.remote().completeAudio, true);
});

test('custom outline, future speaker binding and deferred labels synchronize independently', async t => {
  const f = await fixture(t); await f.start(); const chunk = await f.chunk();
  let document = appendInterviewTurn(f.session().document, await manualInterviewTurn({ id: 'turn-a', text: '我说的', speakerLabel: 'speaker-a', chunkIds: [chunk.id] }));
  document = appendInterviewTurn(document, await manualInterviewTurn({ id: 'turn-b', text: '还有一句', speakerLabel: 'speaker-b', chunkIds: [chunk.id] }));
  document = bindInterviewSpeaker(document, { turnIds: ['turn-a'], identity: { kind: 'student', id: 'student-a' }, futureLabel: 'speaker-a', actor: 'alice' });
  document.outline = ['请说刚才一次具体配合。']; document.deferredSpeakerKeys.push('speaker-b');
  await f.setDocument(document); await f.stop();
  assert.deepEqual(f.remote().outline, document.outline);
  assert.deepEqual(f.remote().speakerBindings['speaker-a'], { kind: 'student', id: 'student-a' });
  assert.deepEqual(f.remote().deferredSpeakerLabels, ['speaker-b']);
  const version = f.remote().turns[0].identityVersion;
  await f.sync().flush(f.session(), f.store);
  assert.equal(f.remote().turns[0].identityVersion, version);
  assert.equal(f.remote().outlineRevision, 1);
});

test('shared export retains partial materials and refuses access-revoked exports', async t => {
  const f = await fixture(t); await f.start(); const chunk = await f.chunk(); await f.stop();
  const remote = f.remote(), result = await exportSharedInterview({ interview: remote, includeAudio: true,
    fetchAudio: async () => new Uint8Array(await chunk.blob.arrayBuffer()), now: '2026-10-11T01:00:00.000Z' });
  const entries = inspectStoredZip(result.bytes);
  assert.equal(result.index.completeness, 'known_audio_complete');
  assert.ok(entries.some(item => item.name.startsWith('可回听原音-')));
  const partial = await exportSharedInterview({ interview: { ...remote, completeAudio: false }, includeAudio: true, fetchAudio: async () => { throw Error('offline'); } });
  assert.equal(partial.index.completeness, 'partial_or_unknown'); assert.equal(partial.index.issues.length, 1);
  await assert.rejects(exportSharedInterview({ interview: remote, includeAudio: true, fetchAudio: async () => { throw Object.assign(Error('revoked'), { status: 403 }); } }), /revoked/);
});

test('server create without local microphone start can be closed and resumed after a lost response', async t => {
  const f = await fixture(t); let failed = false;
  f.intercept(({ phase, command }) => { if (!failed && phase === 'after' && command?.action === 'create') { failed = true; throw Error('lost before microphone'); } });
  await assert.rejects(f.start(), /lost before microphone/); assert.equal(f.session().status, 'idle');
  f.intercept(null); f.resetSync();
  await f.sync().afterRecord(f.session(), f.store); assert.equal(f.remote().state, 'interrupted');
  f.captureLeases[0].active = false; f.captureLeases.push({ captureId: 'capture-b', memberId: 'alice', deviceId: 'phone-a', studentIds: ['student-a'], active: true });
  await f.start('segment-b', 'capture-b'); await f.chunk('segment-b'); await f.stop();
  assert.equal(f.remote().segments.length, 2); assert.equal(f.remote().chunkCount, 1); assert.equal(f.remote().state, 'completed');
});

test('matching text in a newer remote version never silently rebinds a local evidence source', async t => {
  const f = await fixture(t); await f.start(); const chunk = await f.chunk();
  let document = appendInterviewTurn(f.session().document, await manualInterviewTurn({ id: 'turn-a', text: '小甲提醒队友。', chunkIds: [chunk.id] }));
  await f.setDocument(document); await f.stop();
  f.command('reviseTurn', { turnId: 'turn-a', expectedVersion: 2, text: '小甲提醒队友。' });
  document = saveInterviewEvidence(f.session().document, { turnId: 'turn-a', start: 0, end: 7, subjectIds: ['student-a'], indicatorIds: ['U001'],
    sourceType: 'observer_description', students: f.students, durationMs: 1500, actor: 'alice' }); await f.setDocument(document);
  await assert.rejects(f.sync().flush(f.session(), f.store), error => error.code === 'INTERVIEW_SYNC_CONFLICT');
  assert.equal(f.session().document.turns[0].evidence.units[0].source_refs[0].raw_revision, 2);
  assert.equal(f.remote().turns[0].evidence.current, null);
});

test('concurrent sync owners keep one persistent operation identity per step', async t => {
  const f = await fixture(t), first = f.sync(), second = f.resetSync();
  await Promise.all([first.beforeRecord(f.session(), 'segment-a', f.store, 'capture-a'),
    second.beforeRecord(f.session(), 'segment-a', f.store, 'capture-a')]);
  const creates = f.calls.filter(call => call.command?.action === 'create').map(call => call.command.operationId);
  assert.ok(creates.length >= 2);
  assert.equal(new Set(creates).size, 1);
  assert.equal(f.remote().segments.length, 1);
});

test('pending interview inventory includes audio, text and session state until each is synchronized', async t => {
  const f = await fixture(t);
  assert.equal(await interviewSyncPending(f.session()), false);
  await f.start(); await f.chunk();
  assert.equal(await interviewSyncPending(f.session()), true);
  await f.stop();
  assert.equal(await interviewSyncPending(f.session()), false);
  await f.setDocument({ ...f.session().document, outline: ['本次临时问题'] });
  assert.equal(await interviewSyncPending(f.session()), true);
  await f.sync().flush(f.session(), f.store);
  assert.equal(await interviewSyncPending(f.session()), false);
});


test('derived reads never submit work and an uncertain manual retry reuses its saved operation', async t => {
  let paid = 0;
  const f = await fixture(t, { classifier: { available: true, async classify() { paid++; if (paid === 1) throw Error('fictional failure'); return { units: [] }; } } });
  await f.start(); const chunk = await f.chunk();
  await f.setDocument(appendInterviewTurn(f.session().document, await manualInterviewTurn({ id: 'manual-derived', text: '我提醒了虚构甲。', chunkIds: [chunk.id] })));
  await f.sync().flush(f.session(), f.store); await f.server.idle();
  assert.equal(f.remote().turns[0].classificationStatus, 'failed'); const posts = f.calls.filter(call => call.method === 'POST').length;
  for (let i = 0; i < 3; i++) await f.sync().readDerived(f.session(), f.store);
  assert.equal(f.calls.filter(call => call.method === 'POST').length, posts); assert.equal(paid, 1);
  let lost = false;
  f.intercept(({ phase, command }) => { if (!lost && phase === 'after' && command?.action === 'classify') { lost = true; throw Error('lost receipt'); } });
  await assert.rejects(f.sync().derive(f.session(), f.store, { turnId: 'manual-derived', retry: true })); await f.server.idle();
  const first = f.calls.find(call => call.command?.action === 'classify').command.operationId;
  await f.resetSync().derive(f.session(), f.store, { turnId: 'manual-derived', retry: true }); await f.server.idle();
  assert.deepEqual(f.calls.filter(call => call.command?.action === 'classify').map(call => call.command.operationId), [first, first]); assert.equal(paid, 2);
  assert.equal(f.remote().turns[0].classificationStatus, 'completed');
  assert.equal(f.session().document.turns[0].firstFinal, null); assert.equal(f.session().document.turns[0].evidence, null);
});

test('unknown paid derivation cannot be retried and an explicit human edit can replace a candidate', async t => {
  let mode = 'unknown';
  const f = await fixture(t, { classifier: { available: true, async classify() { if (mode === 'unknown') throw Object.assign(Error('uncertain'), { outcomeUnknown: true }); return { units: [] }; } } });
  await f.start(); const chunk = await f.chunk();
  await f.setDocument(appendInterviewTurn(f.session().document, await manualInterviewTurn({ id: 'unknown-turn', text: '我提醒了虚构甲。', chunkIds: [chunk.id] })));
  await f.sync().flush(f.session(), f.store); await f.server.idle();
  assert.equal(f.remote().turns[0].classificationStatus, 'unknown');
  await assert.rejects(f.sync().derive(f.session(), f.store, { turnId: 'unknown-turn', retry: true }), /结果尚待核对/);
  mode = 'success';
  await f.setDocument(appendInterviewTurn(f.session().document, await manualInterviewTurn({ id: 'next-turn', text: '我说的是刚才那一次。', chunkIds: [chunk.id] })));
  await f.sync().flush(f.session(), f.store); await f.server.idle();
  assert.equal(f.remote().turns[0].evidence.current.origin, 'model');
  await f.setDocument(saveInterviewEvidence(f.session().document, { turnId: 'unknown-turn', start: 0, end: 3, subjectIds: ['student-a'], indicatorIds: ['U001'], sourceType: 'observer_description', students: f.students, durationMs: f.session().durationMs, actor: 'alice' }));
  await f.sync().flush(f.session(), f.store);
  assert.equal(f.remote().turns[0].evidence.current.origin, 'human'); assert.equal(f.session().document.turns[0].firstFinal, null);
});
