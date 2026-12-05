import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openInterviewStore } from '../backend/core/interview-store.mjs';
import { dispatchInterviewRequest } from '../backend/core/interview-api.mjs';
import { ApiClient } from '../frontend-pilot/src/api.ts';
import { fullInterview, interviewPacket } from '../frontend-pilot/src/interview-types.ts';
import { exportSharedInterview } from '../frontend-pilot/src/services/shared-interview-export.ts';
import { inspectStoredZip } from '../data/zip-archive.mjs';
import { makeSourceRef } from '../fusion/online-evidence.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
async function originalFactory() {
  const bytes = readFileSync(new URL('../evidence/nuxt-materials-4b-20261017/selected-source-final.json', import.meta.url));
  assert.equal(digest(bytes), '2b3fd434592adcbb7ef6899487c5bc884b83ea806a0b09f1326ee533f65639f3');
  const entry = JSON.parse(bytes).files.find(row => row.path === 'backend/m028-interview-store.mjs');
  const original = Buffer.from(entry.base64, 'base64');
  assert.equal(entry.sha256, '100138fe9b7f3adabbd8fe4402bbd2b23f9869eb1475bb861fd32cb80922bb96');
  assert.equal(digest(original), entry.sha256);
  let source = original.toString('utf8');
  for (const [relative, target] of [['./m028-interview-api.mjs', '../backend/m028-interview-api.mjs'],
    ['../fusion/guidance-catalog.mjs', '../fusion/guidance-catalog.mjs'], ['../fusion/online-evidence.mjs', '../fusion/online-evidence.mjs']]) {
    assert.equal(source.split(`'${relative}'`).length, 2);
    source = source.replace(`'${relative}'`, JSON.stringify(new URL(target, import.meta.url).href));
  }
  return (await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))).openInterviewStore;
}
function persisted(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()
      .map(({ name }) => [name, db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all()]));
  } finally { db.close(); }
}
async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'kdl-4c-asr-consumer-fictional-'));
  const classId = 'fictional-class', interviewId = 'fictional-interview', at = '2026-10-17T01:00:00.000Z';
  const onlineClassrooms = {
    materialContext(actor, id) {
      assert.equal(id, classId); assert.equal(actor, 'alice');
      return { actor: { id: actor, role: 'observer' }, status: 'active',
        members: [{ memberId: actor, stage: 'P3', observation: { state: 'observing', localSessionId: 'fictional-local' } }],
        captureLeases: [{ captureId: 'fictional-capture', memberId: actor, deviceId: 'fictional-phone', active: true, studentIds: ['fictional-student'] }] };
    },
    classDetails(actor, id) { this.materialContext(actor, id); return { classroom: { id: classId,
      students: [{ id: 'fictional-student', name: '虚构学生甲', number: 1 }], members: [{ memberId: actor }],
      assignments: [{ memberId: actor, studentId: 'fictional-student' }], indicatorIds: ['U001'] } }; },
  };
  const options = { directory, onlineClassrooms, now: () => Date.parse(at), classifier: null, advisor: null };
  const legacy = (await originalFactory())(options); let sequence = 0;
  const request = (action, payload) => ({ schema: 'kdl.interview.v1', action,
    operationId: 'fictional-consumer-' + (++sequence), payload: { classId, interviewId, ...payload } });
  legacy.execute('alice', request('create', { deviceId: 'fictional-phone', localSessionId: 'fictional-local',
    captureId: 'fictional-capture', segmentId: 'fictional-segment', startedAt: at }));
  const bytes = Buffer.from('fictional retained audio bytes; never played, decoded or uploaded');
  legacy.execute('alice', request('registerChunk', { chunk: { id: 'fictional-chunk', interviewId,
    segmentId: 'fictional-segment', sequence: 1, segmentSequence: 1, startMs: 0, endMs: 6000, capturedAt: at,
    mimeType: 'audio/webm', byteLength: bytes.length, sha256: digest(bytes), durationMethod: 'capture_clock' } }));
  legacy.putAudio('alice', classId, interviewId, 'fictional-chunk', bytes, 'audio/webm');
  legacy.execute('alice', request('addManualTurn', { turnId: 'fictional-manual', text: '手动首文🏀保持原样。', speakerLabel: 'fictional-speaker',
    chunkIds: ['fictional-chunk'], audio: { startMs: 0, endMs: 2000, method: 'manual' } }));
  legacy.appendProviderEvent('alice', classId, interviewId, { id: 'fictional-final', provider: 'iflytek', kind: 'final',
    raw: { fictional: true, originalText: '服务器首文🏀保持原样。' }, turn: { id: 'fictional-asr', text: '服务器首文🏀保持原样。',
      speakerLabel: 'fictional-speaker', chunkIds: ['fictional-chunk'], audio: { startMs: 2000, endMs: 4500, method: 'asr' },
      quality: { clear: true, overlap: false, stable: true, effectiveVoiceMs: 2000 } } });
  const turn = legacy.interview('alice', classId, interviewId).turns[1];
  legacy.execute('alice', request('saveEvidence', { turnId: turn.id, expectedVersion: 2, expectedIdentityVersion: 0,
    expectedEvidenceRevision: 0, units: [{ id: 'fictional-unit', subjectIds: ['fictional-student'], indicatorIds: ['U001'],
      sourceType: 'student_self_report', source_refs: [makeSourceRef(turn.source, 0, [...turn.effectiveText].length)],
      status: 'human_modified', audio: { startMs: 2100, endMs: 4300, method: 'manual' } }] }));
  legacy.execute('alice', request('setState', { state: 'completed', at, lastSequence: 1 }));
  await legacy.idle(); legacy.close();
  const store = openInterviewStore(options); t.after(() => store.close());
  const snapshot = () => store.interview('alice', classId, interviewId);
  return { store, classId, interviewId, at, bytes, snapshot, before: persisted(store.path) };
}

test('old SQLite ASR and manual turn ranges survive the real current detail and list parsers unchanged', async t => {
  const f = await fixture(t), original = f.snapshot();
  const detail = fullInterview(JSON.parse(JSON.stringify(original)), f.classId, f.interviewId);
  const packet = interviewPacket(JSON.parse(JSON.stringify(f.store.list('alice', f.classId))), f.classId);
  assert.deepEqual(detail, original); assert.deepEqual(packet.interviews[0], original);
  assert.deepEqual(detail.turns.map(turn => turn.audio.method), ['manual', 'asr']);
  assert.equal(detail.turns[0].manualOriginal.text, '手动首文🏀保持原样。'); assert.equal(detail.turns[0].firstFinal, null);
  assert.equal(detail.turns[1].firstFinal.text, '服务器首文🏀保持原样。'); assert.equal(detail.turns[1].manualOriginal, null);
  assert.equal(detail.turns[1].evidence.current.units[0].audio.method, 'manual');
  assert.deepEqual(persisted(f.store.path), f.before);
});

test('actual interview dispatch and browser ApiClient preserve ASR JSON and exact original binary bytes', async t => {
  const f = await fixture(t), calls = [];
  const client = new ApiClient(async (target, init) => {
    calls.push({ target, method: init.method }); assert.equal(init.credentials, 'same-origin');
    const result = dispatchInterviewRequest(f.store, { target, method: init.method, actor: 'alice' });
    if (result.binary) return new Response(result.bytes, { status: result.status, headers: { ...result.headers, 'content-type': result.type } });
    return new Response(JSON.stringify(result), { headers: { 'content-type': 'application/json' } });
  });
  const listPath = '/api/online/interviews?classId=' + f.classId;
  const list = interviewPacket(await client.request(listPath), f.classId);
  const detail = await client.request(listPath + '&interviewId=' + f.interviewId);
  assert.deepEqual(fullInterview(detail.interview, f.classId, f.interviewId), list.interviews[0]);
  const raw = await client.request('/api/online/interviews/audio?classId=' + f.classId + '&interviewId=' + f.interviewId + '&chunkId=fictional-chunk', { binary: true });
  assert.deepEqual(Buffer.from(raw), f.bytes); assert.equal(calls.length, 3); assert.ok(calls.every(call => call.method === 'GET'));
  assert.deepEqual(persisted(f.store.path), f.before);
});

test('shared ZIP exports retain ASR/manual origins, source indices and original chunk bytes without editing SQLite', async t => {
  const f = await fixture(t); let reads = 0;
  const exported = await exportSharedInterview({ interview: f.snapshot(), includeAudio: true, now: f.at,
    fetchAudio: async chunk => { reads++; return f.store.audio('alice', f.classId, f.interviewId, chunk.id).bytes; } });
  const files = inspectStoredZip(exported.bytes), index = JSON.parse(new TextDecoder().decode(files.find(file => file.name === '访谈索引.json').bytes));
  assert.equal(reads, 1); assert.equal(index.completeness, 'known_audio_complete');
  assert.deepEqual(index.interview.turns.map(turn => turn.audio.method), ['manual', 'asr']);
  assert.equal(index.interview.turns[1].firstFinal.text, f.snapshot().turns[1].firstFinal.text);
  assert.deepEqual(index.interview.turns[1].evidence.current.source, f.snapshot().turns[1].source);
  assert.deepEqual(Buffer.from(files.find(file => file.name === '原音分块-1.webm').bytes), f.bytes);
  assert.deepEqual(persisted(f.store.path), f.before);
});

test('turn ranges accept only manual, asr or null and keep the original strict time checks', async t => {
  const f = await fixture(t), good = f.snapshot();
  for (const audio of [null, { startMs: 0, endMs: 1, method: 'manual' }, { startMs: 0, endMs: 1, method: 'asr' }]) {
    const row = structuredClone(good); row.turns[1].audio = audio;
    assert.deepEqual(fullInterview(row, f.classId, f.interviewId).turns[1].audio, audio);
  }
  for (const audio of [undefined, {}, { startMs: 0, endMs: 1, method: 'model' }, { startMs: 0, endMs: 1, method: 'ASR' },
    { startMs: 0, endMs: 1 }, { startMs: -1, endMs: 1, method: 'asr' }, { startMs: 0.5, endMs: 1, method: 'asr' },
    { startMs: 0, endMs: 1.5, method: 'asr' }, { startMs: 0, endMs: 0, method: 'asr' }, { startMs: 2, endMs: 1, method: 'asr' },
    { startMs: 0, endMs: Number.MAX_SAFE_INTEGER + 1, method: 'asr' }, { startMs: 0, endMs: Infinity, method: 'asr' },
    { startMs: 0, endMs: NaN, method: 'asr' }, { startMs: '0', endMs: 1, method: 'asr' }]) {
    const row = structuredClone(good); row.turns[1].audio = audio;
    assert.throws(() => fullInterview(row, f.classId, f.interviewId), error => error.code === 'INVALID_INTERVIEW_RESPONSE');
  }
});

test('ASR acceptance never relaxes class identity, text source/version or manual-only evidence audio', async t => {
  const f = await fixture(t), original = f.snapshot();
  assert.throws(() => fullInterview(original, 'different-class', f.interviewId));
  assert.throws(() => fullInterview(original, f.classId, 'different-interview'));
  for (const mutation of [row => { row.turns[1].source.version++; }, row => { row.turns[1].source.materialId = 'different-turn'; },
    row => { row.turns[1].source.text = 'different text'; }, row => { row.turns[1].source.sha256 = 'not-a-hash'; },
    row => { row.turns[1].evidence.current.units[0].audio.method = 'asr'; },
    row => { row.turns[1].evidence.history.push({ ...structuredClone(row.turns[1].evidence.current),
      units: [{ ...row.turns[1].evidence.current.units[0], audio: { startMs: 2100, endMs: 4300, method: 'asr' } }] }); }]) {
    const row = structuredClone(original); mutation(row);
    assert.throws(() => fullInterview(row, f.classId, f.interviewId), error => error.code === 'INVALID_INTERVIEW_RESPONSE');
  }
  assert.deepEqual(persisted(f.store.path), f.before);
});
