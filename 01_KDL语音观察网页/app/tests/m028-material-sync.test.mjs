import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryStore } from './helpers/m017-memory.mjs';
import { createObservationService } from '../data/observation-service.mjs';
import { digest } from '../data/value.mjs';
import { projectOnlineMaterials } from '../fusion/online-material-source.mjs';
import { createOnlineMaterialSync } from '../frontend/online-material-sync.js';

const sessionId = 'online-fictional-session', classId = 'fictional-class', memberId = 'fictional-observer', deviceId = 'fictional-device';
const metadata = { durationMs: 1200, endReason: 'released', audioIntegrity: 'complete', mimeType: 'audio/webm;codecs=opus', fileExtension: 'webm' };
const bytes = new Uint8Array([23, 56, 91, 104]);
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
async function fixture() {
  const data = createObservationService(memoryStore(), { schemaVersion: '1.4' });
  const run = (type, fields = {}) => data.execute(sessionId, { type, operationId: crypto.randomUUID(), ...fields });
  await data.create(sessionId, { observer: '虚构观察员', observationTarget: '虚构课堂' }, crypto.randomUUID()); await run('start');
  const contexts = [];
  async function capture({ previous, metadata: supplied = metadata, verified = true } = {}) {
    const started = await run(previous ? 'rerecord' : 'beginCapture', previous ?? {});
    contexts.push({ captureId: 'capture-' + crypto.randomUUID(), deviceId, studentIds: ['fictional-student'], sourceCapture: structuredClone(started.snapshot.session.activeCapture) });
    await run('stageCapturedAudio', { ...started.result, metadata: supplied, bytes });
    if (verified) await run('verifyAudio', started.result);
    return started.result;
  }
  async function transcript(ref, text = '学生的首次原文') {
    const snapshot = await data.read(sessionId), draft = snapshot.session.pendingCaptures.find(item => item.draftId === ref.draftId);
    return run('asrResult', { ...ref, expectedAsrGeneration: draft.errorHistory.length, text });
  }
  const projection = async () => projectOnlineMaterials({ sessionId, ...(await data.readCaptures(sessionId)), contexts });
  return { data, run, contexts, capture, transcript, projection };
}
function server(contexts, interceptor) {
  const materials = new Map(), audio = new Map(), calls = [];
  const fetcher = async (path, init) => {
    calls.push({ path, method: init.method });
    assert.equal(init.headers['x-kdl-request'], '1'); assert.equal(init.credentials, 'same-origin');
    if (init.method !== 'GET') assert.equal(init.headers['x-csrf-token'], 'test-csrf');
    const [, id, action] = path.match(/\/materials\/([^/]+)(?:\/(source|audio|transcript))?$/) ?? [];
    assert.ok(id, 'sync cannot call an ASR or unrelated route');
    const old = materials.get(id);
    const before = await interceptor?.({ path, init, id, action, old, phase: 'before' });
    if (before) return before;
    if (init.method === 'GET') return old ? json({ protocol: 'kdl.shared.v1', material: old })
      : json({ error: { code: 'ONLINE_MATERIAL_NOT_FOUND' } }, 404);
    if (action === 'source') {
      const input = JSON.parse(init.body), context = contexts.find(context => context.captureId === id);
      assert.equal(input.classId, classId); assert.equal(input.deviceId, context.deviceId);
      if (old) assert.deepEqual(input.source, old.source);
      else materials.set(id, { id, classId, authorId: memberId, deviceId: context.deviceId, studentIds: context.studentIds,
        source: input.source, firstTranscript: null, audioReady: false, version: 1, revisions: [], effectiveText: null });
    } else if (action === 'audio') {
      assert.ok(old); assert.equal(init.headers['content-type'], old.source.audio.mimeType);
      assert.equal((await digest(init.body)).value, old.source.audio.sha256);
      audio.set(id, init.body.slice()); old.audioReady = true;
    } else if (action === 'transcript') {
      assert.ok(old?.audioReady); const input = JSON.parse(init.body);
      if (old.firstTranscript) assert.deepEqual(input, old.firstTranscript);
      else { old.firstTranscript = input; old.effectiveText = input.text; old.version++; }
    }
    const after = await interceptor?.({ path, init, id, action, old: materials.get(id), phase: 'after' });
    if (after) return after;
    return json({ protocol: 'kdl.shared.v1', material: materials.get(id) });
  };
  return { materials, audio, calls, fetcher };
}
function syncFor(f, remote, options = {}) {
  return createOnlineMaterialSync({ classId, memberId, sessionId, deviceId, runtime: { data: f.data },
    readContexts: async () => structuredClone(f.contexts), fetcher: remote.fetcher, getCsrfToken: () => 'test-csrf', ...options });
}

test('pending saved audio shares before text; later ASR first text is separate and edits never replace it', async () => {
  const f = await fixture(), ref = await f.capture(), remote = server(f.contexts), sync = syncFor(f, remote);
  assert.equal(sync.snapshot().pendingCount, null);
  await sync.flush();
  assert.equal(sync.snapshot().syncedCount, 1); assert.equal(sync.snapshot().waitingTranscriptCount, 1);
  assert.deepEqual([...remote.audio.values()][0], bytes);
  await f.transcript(ref);
  const record = (await f.data.read(sessionId)).records[0];
  await f.run('edit', { recordId: record.recordId, expectedRevisionCount: 0, text: '人工修改后的文字' });
  await sync.flush();
  const material = [...remote.materials.values()][0];
  assert.equal(material.firstTranscript.text, '学生的首次原文');
  assert.equal(material.source.attemptId, record.sourceAttemptId); assert.equal(material.source.finalizeId, record.finalizeId);
  assert.equal(sync.snapshot().waitingTranscriptCount, 0); assert.equal(sync.snapshot().pendingCount, 0);
  material.effectiveText = '管理员独立修订'; material.revisions.push({ text: material.effectiveText }); material.version++;
  await sync.flush();
  assert.equal(material.effectiveText, '管理员独立修订');
  assert.equal(remote.calls.filter(call => call.path.endsWith('/audio')).length, 1);
  assert.equal(remote.calls.filter(call => call.path.endsWith('/transcript')).length, 1);
});

test('a text-ready draft waiting behind an earlier record still shares its actual first transcript', async () => {
  const f = await fixture(); await f.capture(); const second = await f.capture(); await f.transcript(second, '第二条的首次文字');
  assert.equal((await f.data.read(sessionId)).records.length, 0);
  const remote = server(f.contexts), sync = syncFor(f, remote); await sync.flush();
  assert.equal(remote.materials.get(f.contexts[0].captureId).firstTranscript, null);
  assert.equal(remote.materials.get(f.contexts[1].captureId).firstTranscript.text, '第二条的首次文字');
});

test('rerecord keeps both original audio attempts but only assigns text to the selected attempt', async () => {
  const f = await fixture();
  const first = await f.capture({ metadata: { ...metadata, endReason: 'page_hidden', audioIntegrity: 'partial' } });
  const second = await f.capture({ previous: first }); await f.transcript(second, '重录的首次原文');
  const remote = server(f.contexts), sync = syncFor(f, remote); await sync.flush();
  const values = [...remote.materials.values()]; assert.equal(values.length, 2);
  assert.equal(values[0].firstTranscript, null); assert.equal(values[1].firstTranscript.text, '重录的首次原文');
  assert.equal(sync.snapshot().waitingTranscriptCount, 0, 'superseded audio is preserved without a fabricated pending transcription');
  assert.notEqual(values[0].id, values[1].id); assert.equal(values[0].source.finalizeId, values[1].source.finalizeId);
  assert.deepEqual([...remote.audio.values()], [bytes, bytes]);
});

test('manual first text is identified as manual and missing-audio records are not invented into uploads', async () => {
  const f = await fixture(), ref = await f.capture();
  await f.run('manualText', { ...ref, text: '手工录入的原文', confirmed: true, confirmedAudioMissing: false });
  const started = await f.run('beginCapture');
  await f.run('captureUnavailable', { ...started.result, endReason: 'start_failed' });
  await f.run('manualText', { ...started.result, text: '无原音的手工文字', confirmed: true, confirmedAudioMissing: true });
  const remote = server(f.contexts), sync = syncFor(f, remote); await sync.flush();
  assert.equal([...remote.materials.values()][0].firstTranscript.textSource, 'manual');
  assert.equal(remote.materials.size, 1); assert.equal(sync.snapshot().pendingCount, 1);
  assert.equal(sync.snapshot().issues[0].code, 'SOURCE_AUDIO_MISSING');
});

test('lost committed audio and transcript responses reconcile after reload without duplicate uploads', async () => {
  const f = await fixture(), ref = await f.capture(); await f.transcript(ref);
  const dropped = new Set();
  const remote = server(f.contexts, ({ action, phase }) => {
    if (phase === 'after' && ['audio', 'transcript'].includes(action) && !dropped.has(action)) {
      dropped.add(action); throw TypeError('模拟已提交但回执丢失');
    }
  });
  const first = syncFor(f, remote); await first.flush(); assert.equal(first.snapshot().pendingCount, 1); first.stop();
  const second = syncFor(f, remote); await second.flush(); assert.equal(second.snapshot().pendingCount, 1); second.stop();
  const third = syncFor(f, remote); await third.flush(); assert.equal(third.snapshot().pendingCount, 0);
  assert.equal(remote.calls.filter(call => call.path.endsWith('/audio')).length, 1);
  assert.equal(remote.calls.filter(call => call.path.endsWith('/transcript')).length, 1);
  assert.deepEqual(await f.data.readAttemptAudio(sessionId, ref.draftId, ref.attemptId).then(value => value.bytes), bytes);
});

test('missing provenance and conflicting provenance are pending, never guessed from classroom assignments', async () => {
  const f = await fixture(); await f.capture(); await f.capture();
  const forgotten = f.contexts.shift();
  f.contexts.push({ ...f.contexts[0], studentIds: ['different-student'] });
  const remote = server(f.contexts), sync = syncFor(f, remote); await sync.flush();
  assert.equal(remote.calls.length, 0); assert.equal(sync.snapshot().pendingCount, 2);
  assert.deepEqual(sync.snapshot().issues.map(issue => issue.code), ['SOURCE_CONTEXT_MISSING', 'SOURCE_CONTEXT_CONFLICT']);
  f.contexts.splice(1, 1); f.contexts.unshift(forgotten); await sync.flush(); assert.equal(sync.snapshot().pendingCount, 0);
});

test('source captured on an earlier device keeps that device and immutable original assignment', async () => {
  const f = await fixture(); await f.capture(); f.contexts[0].deviceId = 'earlier-device';
  const remote = server(f.contexts), sync = syncFor(f, remote); await sync.flush();
  const material = [...remote.materials.values()][0];
  assert.equal(material.deviceId, 'earlier-device'); assert.deepEqual(material.studentIds, ['fictional-student']);
});

test('one remote failure does not block another source, and forbidden 404 never creates a material', async () => {
  const f = await fixture(); await f.capture(); await f.capture();
  const remote = server(f.contexts, ({ id, phase }) => phase === 'before' && id === f.contexts[0].captureId
    ? json({ error: { code: 'ONLINE_NOT_FOUND', message: '课堂权限已变化' } }, 404) : null);
  const sync = syncFor(f, remote); await sync.flush();
  assert.equal(sync.snapshot().pendingCount, 1); assert.equal(sync.snapshot().syncedCount, 1);
  assert.equal(remote.calls.filter(call => call.path.includes(f.contexts[0].captureId) && call.method !== 'GET').length, 0);
});

test('mismatched receipts or local audio checksums cannot mark a material synced', async () => {
  const f = await fixture(); await f.capture();
  const remote = server(f.contexts, ({ phase, action, old }) => phase === 'after' && action === 'source'
    ? json({ protocol: 'kdl.shared.v1', material: { ...old, authorId: 'wrong-person' } }) : null);
  const sync = syncFor(f, remote); await sync.flush();
  assert.equal(sync.snapshot().issues[0].code, 'SHARED_RECEIPT_MISMATCH'); assert.equal(remote.audio.size, 0);
  const corrupt = syncFor(f, remote, { runtime: { data: { ...f.data, readAttemptAudio: async (...args) => ({ ...(await f.data.readAttemptAudio(...args)), bytes: new Uint8Array([5, 6, 7, 8]) }) } } });
  const before = remote.calls.length; await corrupt.flush();
  assert.equal(corrupt.snapshot().issues[0].code, 'SHARED_LOCAL_AUDIO_MISMATCH'); assert.equal(remote.calls.length, before);
});

test('saved bytes awaiting verification are not shared; unreadable ledger reports unknown rather than zero pending', async () => {
  const f = await fixture(); await f.capture({ verified: false }); const remote = server(f.contexts), sync = syncFor(f, remote);
  await sync.flush(); assert.equal(remote.calls.length, 0); assert.equal(sync.snapshot().awaitingLocalCount, 1);
  const broken = syncFor(f, remote, { runtime: { data: { ...f.data, readCaptures: async () => { throw Error('模拟本机读取失败'); } } } });
  await broken.flush(); assert.equal(broken.snapshot().known, false); assert.equal(broken.snapshot().pendingCount, null);
});

test('first transcript conflict never overwrites remote or local original', async () => {
  const f = await fixture(), ref = await f.capture(); await f.transcript(ref, '本机首次文字');
  const remote = server(f.contexts), sync = syncFor(f, remote); await sync.flush();
  const material = [...remote.materials.values()][0]; material.firstTranscript.text = '不同的远端首次文字';
  const reloaded = syncFor(f, remote); await reloaded.flush(); assert.equal(reloaded.snapshot().issues[0].code, 'SHARED_FIRST_TEXT_CONFLICT');
  assert.equal((await f.data.read(sessionId)).records[0].rawText, '本机首次文字');
  assert.equal(material.firstTranscript.text, '不同的远端首次文字');
});

test('stop aborts in-flight shared transport and keeps original durable outbox for a new synchronizer', async () => {
  const f = await fixture(), ref = await f.capture(); let entered;
  const ready = new Promise(resolve => { entered = resolve; });
  const sync = syncFor(f, { fetcher: async (_path, init) => { entered(); return new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })); } });
  const pending = sync.flush(); await ready; sync.stop(); await pending;
  assert.equal(sync.snapshot().stopped, true); assert.equal(sync.snapshot().pendingCount, 1);
  assert.deepEqual((await f.data.readAttemptAudio(sessionId, ref.draftId, ref.attemptId)).bytes, bytes);
  const remote = server(f.contexts), resumed = syncFor(f, remote, { onChange() { throw Error('模拟界面回调失败'); } });
  await resumed.flush(); assert.equal(resumed.snapshot().pendingCount, 0);
});

test('concurrent flush is serialized and notices a new capture requested while scanning', async () => {
  const f = await fixture(); await f.capture(); let release, entered;
  const ready = new Promise(resolve => { entered = resolve; }); const gate = new Promise(resolve => { release = resolve; }); let first = true;
  const remote = server(f.contexts, async ({ phase }) => { if (phase === 'before' && first) { first = false; entered(); await gate; } });
  const sync = syncFor(f, remote), pending = sync.flush(); await ready; await f.capture();
  assert.equal(sync.flush(), pending); release(); await pending;
  assert.equal(sync.snapshot().totalCount, 2); assert.equal(sync.snapshot().syncedCount, 2);
  assert.equal(remote.calls.filter(call => call.path.endsWith('/audio')).length, 2);
});

test('unchanged acknowledged materials skip network and attempt reads; first text and reload reconcile again', async () => {
  const f = await fixture(), ref = await f.capture(); let attemptReads = 0;
  const data = { ...f.data, async readAttemptAudio(...args) { attemptReads++; return f.data.readAttemptAudio(...args); } };
  const remote = server(f.contexts), sync = syncFor(f, remote, { runtime: { data } });
  await sync.flush(); assert.equal(remote.calls.length, 3); assert.equal(attemptReads, 1);
  for (let i = 0; i < 5; i++) await sync.flush();
  assert.equal(remote.calls.length, 3); assert.equal(attemptReads, 1);
  assert.equal(sync.snapshot().pendingCount, 0); assert.equal(sync.snapshot().waitingTranscriptCount, 1);
  await f.transcript(ref, '稍后保存的首次文字'); await sync.flush();
  assert.equal(remote.calls.length, 5); assert.equal(attemptReads, 2);
  await sync.flush(); assert.equal(remote.calls.length, 5); assert.equal(attemptReads, 2);
  const reloaded = syncFor(f, remote, { runtime: { data } }); await reloaded.flush();
  assert.equal(remote.calls.length, 6); assert.equal(attemptReads, 3, 'new synchronizer does not trust the previous in-memory receipt');
});

test('a changed provenance claim invalidates cache; failures remain pending and local read failures remain unknown', async () => {
  const f = await fixture(); await f.capture(); const remote = server(f.contexts), sync = syncFor(f, remote);
  await sync.flush(); assert.equal(remote.calls.length, 3);
  f.contexts[0].studentIds = ['different-original-claim']; await sync.flush();
  assert.equal(remote.calls.length, 4); assert.equal(sync.snapshot().pendingCount, 1);
  assert.equal(sync.snapshot().issues[0].code, 'SHARED_RECEIPT_MISMATCH');
  await sync.flush(); assert.equal(remote.calls.length, 5, 'failed altered claim cannot acquire an acknowledgement cache entry');
  f.data.readCaptures = async () => { throw Error('模拟原账本读取失败'); }; await sync.flush();
  assert.equal(sync.snapshot().known, false); assert.equal(sync.snapshot().pendingCount, null);
  assert.equal(sync.snapshot().syncedCount, 0, 'cache does not replace reading the durable local ledger');
});
