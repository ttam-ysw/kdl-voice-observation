import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createTeamServer } from '../backend/m025-server.mjs';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openInterviewStore } from '../backend/m028-interview-store.mjs';
import { openInterviewStore as openCoreInterviewStore } from '../backend/core/interview-store.mjs';
import { loadClassroomNitro } from '../backend/nitro/load-classroom-nitro.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { appRoot } from '../scripts/files.mjs';
import { rehearsalCertificate } from '../scripts/m023-certificate.mjs';
import { makeSourceRef } from '../fusion/online-evidence.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const manualText = '😀虚构学生说自己提醒同伴回去补位。';
const at = '2026-10-17T01:00:00.000Z';
let artifact, certificate;
before(async () => {
  artifact = await loadClassroomNitro();
  assert.deepEqual(artifact.capabilities, ['classroom', 'shared-materials', 'interviews', 'evidence', 'guidance', 'asr', 'tgmd']);
  assert.equal(openInterviewStore, openCoreInterviewStore, 'Compatibility entry must share the actual module-global worker owner registry.');
  if (process.env.KDL_M023_CERT_CONFIG) certificate = await rehearsalCertificate();
  else {
    assert.equal(process.platform, 'win32', 'Supply isolated KDL_M023_CERT_CONFIG outside Windows.');
    const output = execFileSync(process.env.KDL_TEST_POWERSHELL || 'pwsh.exe',
      ['-NoProfile', '-File', resolve(appRoot, 'scripts/prepare-m023-certificate.ps1')],
      { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    certificate = await rehearsalCertificate(JSON.parse(output.trim()).configPath);
  }
});

function call(runtime, target, { method = 'GET', body, bytes, type, cookie, csrf, headers = {}, loseResponse = false } = {}) {
  const data = bytes ?? (body === undefined ? undefined : Buffer.from(JSON.stringify(body)));
  return new Promise((done, reject) => {
    const request = https.request(runtime.origin + target, { method, ca: certificate.ca, servername: 'localhost', agent: false,
      headers: { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1',
        ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}),
        ...(data ? { 'content-type': type ?? 'application/json', 'content-length': data.length } : {}), ...headers } }, response => {
      if (loseResponse) { request.destroy(Error('FICTIONAL_RESPONSE_LOST_AFTER_COMMIT')); return; }
      const chunks = []; response.on('data', chunk => chunks.push(chunk)); response.on('error', reject);
      response.on('end', () => { const bytes = Buffer.concat(chunks); let value;
        try { value = JSON.parse(bytes.toString('utf8')); } catch {}
        done({ status: response.statusCode, bytes, headers: response.headers, value }); });
    });
    request.on('error', reject); request.setTimeout(7000, () => request.destroy(Error('FICTIONAL_INTERVIEW_TIMEOUT'))); request.end(data);
  });
}
async function until(check) {
  for (let i = 0; i < 200; i++) { if (check()) return; await new Promise(done => setTimeout(done, 5)); }
  assert.fail('Fictional interview worker did not settle.');
}
const followupResult = input => ({ question: '刚才发生了什么具体情况？', condition: '愿意继续交流时',
  source_refs: [makeSourceRef(input.source, 0, [...input.source.text].length)],
  subjectIds: input.context.ownedStudentIds.slice(0, 1), indicatorIds: input.context.plannedIndicatorIds.slice(0, 1),
  model: { provider: 'fictional', actualModel: 'no-network' } });
const finalEvent = () => ({ id: 'fixture-final-event', provider: 'iflytek', kind: 'final', raw: { fictional: true, original: '😀原始提供方事件' },
  turn: { id: 'asr-turn', text: '我提醒同伴回去补位。', speakerLabel: 'speaker-a', chunkIds: ['chunk-a'],
    audio: { startMs: 0, endMs: 4000, method: 'asr' }, quality: { clear: true, overlap: false, stable: true, effectiveVoiceMs: 4000 } } });

async function fixture(t, { label = 'A', classification = 'disabled', followup = 'disabled' } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'kdl-nitro-interview-'));
  const credentials = Object.fromEntries(['admin', 'alice', 'bob', 'outsider'].map(actor => [actor, changeMember(directory, 'create', actor)]));
  const members = openMembers(directory), now = () => Date.parse(at);
  let online = openOnlineClassroomStore({ directory, members, now }), store, runtime, classroom;
  online.initializeAdmin('admin');
  const calls = [], stacks = [], classifications = [], followups = [], suppliers = [], pending = [], stores = [], admissions = new Map();
  let classificationMode = classification, followupMode = followup;
  async function result(mode, inputs, input, result) {
    inputs.push(input);
    if (mode === 'hold' || mode === 'hold-first' && inputs.length === 1) await new Promise(done => pending.push(done));
    if (mode === 'failed') throw Object.assign(Error('fictional invalid result'), { code: 'CLASSIFICATION_INVALID_RESPONSE' });
    if (mode === 'unknown') throw Object.assign(Error('fictional unknown result'), { code: 'MODEL_NETWORK_FAILED', outcomeUnknown: true });
    return result(input);
  }
  const classifier = { available: () => classificationMode !== 'disabled', classify: input => result(classificationMode, classifications, input,
    () => ({ units: [], model: { provider: 'fictional', actualModel: 'no-network' } })) };
  const advisor = { available: () => followupMode !== 'disabled', generateInterviewFollowup: input => result(followupMode, followups, input, followupResult) };
  const port = new Proxy({}, { get(_target, name) { const method = store[name];
    return typeof method === 'function' ? (...args) => { stacks.push({ name, stack: new Error().stack }); return method.apply(store, args); } : method;
  } });
  function open() { const value = openInterviewStore({ directory, onlineClassrooms: online, classifier, advisor, now }); stores.push(value); return value; }
  async function start(port = 0) {
    runtime = await createTeamServer({ certificate, port, now,
      members: { ...members, rate(actor) { members.rate(actor); admissions.get(actor)?.shift()?.(); } }, onlineClassrooms: online, onlineInterviews: portObject(),
      classroomNitro: { ...artifact, listener(req, res) { calls.push({ path: req.url, method: req.method }); return artifact.listener(req, res); } },
      assets: new Map([['/local-transcription.html', { bytes: Buffer.from('fictional interview ' + label), type: 'text/html' }]]),
      manifest: { sha256: 'fictional-interview-' + label }, configuration: asrConfiguration({}),
      authorization: { enabled: false, expiresAt: '2020-01-01T00:00:00Z', remaining: () => 0,
        allow() { suppliers.push('authorization'); throw Error('FICTIONAL_SUPPLIER_FORBIDDEN'); } },
      dependencies: { transcribe() { suppliers.push('ASR'); throw Error('FICTIONAL_SUPPLIER_FORBIDDEN'); } } });
  }
  const portObject = () => port;
  store = open(); await start();
  t.after(async () => { await runtime.stop(); pending.splice(0).forEach(done => done()); await Promise.all(stores.map(value => value.idle()));
    for (const value of stores) value.close(); online.close(); });
  const f = { directory, credentials, members, calls, stacks, classifications, followups, suppliers, now,
    get runtime() { return runtime; }, get online() { return online; }, get store() { return store; }, get classroom() { return classroom; },
    audio: Buffer.from(Array.from({ length: 1024 }, (_, i) => i * 73 % 256)), type: 'audio/webm;codecs=opus',
    release() { pending.splice(0).forEach(done => done()); },
    modes(options) { classificationMode = options.classification ?? classificationMode; followupMode = options.followup ?? followupMode; },
    open,
    async pair(actor) {
      const login = await call(runtime, '/m025-connect', { method: 'POST', body: { token: credentials[actor].token } }); assert.equal(login.status, 200);
      const cookie = login.headers['set-cookie'][0].split(';')[0], session = await call(runtime, '/api/online/session', { cookie });
      assert.equal(session.status, 200); return { cookie, csrf: session.value.csrfToken };
    },
    command(actor, command, payload) { return online.execute(actor,
      { operationId: randomUUID(), expectedRevision: online.workspace(actor).revision, command, payload }).result; },
    seed() {
      const roster = f.command('admin', 'saveRoster', { schoolName: '虚构学校', className: '虚构' + label,
        students: [{ name: '虚构学生甲', number: 1 }, { name: '虚构学生乙', number: 2 }] });
      classroom = f.command('admin', 'createClass', { title: '虚构访谈' + label, rosterId: roster.id,
        studentIds: roster.students.map(row => row.id), indicatorIds: ['U001'], visibility: 'public',
        plannedStartAt: '2026-10-17T02:00:00Z', plannedEndAt: '2026-10-17T02:40:00Z' });
      for (const actor of ['alice', 'bob']) f.command(actor, 'joinClass', { classId: classroom.id });
      f.command('alice', 'claimStudents', { classId: classroom.id, studentIds: classroom.students.map(row => row.id) });
      f.command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'fixture-local' });
      f.begin(); return classroom;
    },
    begin(captureId = 'capture-a') { f.command('alice', 'beginCapture', { classId: classroom.id, captureId, deviceId: 'fixture-phone', studentIds: classroom.students.map(row => row.id) }); },
    finish(captureId = 'capture-a') { f.command('alice', 'finishCapture', { classId: classroom.id, captureId, deviceId: 'fixture-phone' }); },
    request(action, payload = {}, operationId = randomUUID()) { return { schema: 'kdl.interview.v1', operationId, action,
      payload: { classId: classroom.id, ...(['saveBaseOutline', 'voiceprint'].includes(action) ? {} : { interviewId: 'interview-a' }), ...payload } }; },
    createPayload: { deviceId: 'fixture-phone', localSessionId: 'fixture-local', captureId: 'capture-a', segmentId: 'segment-a', startedAt: at },
    chunk(extra = {}) { return { id: 'chunk-a', interviewId: 'interview-a', segmentId: 'segment-a', sequence: 1, segmentSequence: 1,
      startMs: 0, endMs: 15000, capturedAt: at, mimeType: f.type, byteLength: f.audio.length, sha256: hash(f.audio), durationMethod: 'capture_clock', ...extra }; },
    turn(extra = {}) { return { turnId: 'turn-a', text: manualText, speakerLabel: 'speaker-a', chunkIds: ['chunk-a'], audio: null, ...extra }; },
    send(auth, body, extra = {}) { return call(runtime, '/api/online/interviews', { ...auth, method: 'POST', body, ...extra }); },
    exec(auth, action, payload, operationId, extra = {}) { return f.send(auth, f.request(action, payload, operationId), extra); },
    detail(auth) { return call(runtime, '/api/online/interviews?classId=' + classroom.id + '&interviewId=interview-a', auth); },
    list(auth) { return call(runtime, '/api/online/interviews?classId=' + classroom.id, auth); },
    audioPath(id = 'chunk-a') { return '/api/online/interviews/audio?classId=' + classroom.id + '&interviewId=interview-a&chunkId=' + id; },
    upload(auth, extra = {}) { return call(runtime, f.audioPath(extra.id), { ...auth, method: 'PUT', bytes: f.audio, type: f.type, ...extra }); },
    async ready(auth) { assert.equal((await f.exec(auth, 'create', f.createPayload)).status, 200);
      assert.equal((await f.exec(auth, 'registerChunk', { chunk: f.chunk() })).status, 200); assert.equal((await f.upload(auth)).status, 200); },
    async restart({ interrupt = false } = {}) {
      const port = runtime.server.address().port; await runtime.stop(); if (!interrupt) await store.idle(); store.close(); online.close();
      online = openOnlineClassroomStore({ directory, members, now }); store = open(); await start(port);
    },
    async partial(auth) {
      const admitted = new Promise(done => { const queue = admissions.get('alice') ?? []; queue.push(done); admissions.set('alice', queue); });
      const request = https.request(runtime.origin + f.audioPath(), { method: 'PUT', ca: certificate.ca, servername: 'localhost', agent: false,
        headers: { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1', cookie: auth.cookie,
          'x-csrf-token': auth.csrf, 'content-type': f.type, 'content-length': f.audio.length } });
      request.on('error', () => {}); request.flushHeaders(); request.write(f.audio.subarray(0, 17)); await admitted;
      return () => new Promise(done => { request.once('close', done); request.destroy(Error('FICTIONAL_UPLOAD_ABORT')); });
    },
  };
  return f;
}
function persisted(directory) {
  const db = new DatabaseSync(join(directory, 'online-interviews.sqlite'), { readOnly: true });
  try { const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(row => row.name);
    return { schema: db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all(),
      rows: Object.fromEntries(names.map(name => [name, db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all()])) }; }
  finally { db.close(); }
}

test('all thirteen commands and five route kinds execute in actual Nitro with two isolated SQLite/HTTPS owners', async t => {
  const [a, b] = await Promise.all([fixture(t, { label: 'A', classification: 'success', followup: 'success' }), fixture(t, { label: 'B' })]);
  const f = a; f.seed(); const auth = await f.pair('alice'), admin = await f.pair('admin');
  f.command('admin', 'joinClass', { classId: f.classroom.id });
  assert.equal((await f.exec(admin, 'saveBaseOutline', { expectedVersion: 0, questions: [{ id: 'question-a', question: '刚才发生了什么？', indicatorIds: ['U001'] }] })).status, 200);
  const voice = await f.exec(auth, 'voiceprint', { profileId: 'profile-a', expectedVersion: 0, operation: 'prepare', identity: { kind: 'student', id: f.classroom.students[0].id } });
  assert.equal(voice.status, 200); assert.equal(voice.value.profile.providerRegistered, false);
  await f.ready(auth); assert.equal((await f.exec(auth, 'addManualTurn', f.turn())).status, 200); await f.store.idle();
  assert.equal((await f.exec(auth, 'classify', { turnId: 'turn-a' })).status, 200);
  assert.equal((await f.exec(auth, 'followup', {})).status, 200); await f.store.idle();
  assert.equal(f.classifications.length, 1); assert.equal(f.followups.length, 1);
  assert.equal((await f.exec(auth, 'saveOutline', { expectedRevision: 0, questions: ['请说一件具体的事情。'] })).status, 200); await f.store.idle();
  assert.equal((await f.exec(auth, 'bindSpeaker', { turnIds: ['turn-a'], identity: { kind: 'student', id: f.classroom.students[0].id }, expectedIdentityVersions: { 'turn-a': 0 } })).status, 200); await f.store.idle();
  assert.equal((await f.exec(auth, 'deferSpeaker', { speakerLabel: 'speaker-a' })).status, 200);
  let view = (await f.detail(auth)).value.interview, turn = view.turns[0];
  assert.equal((await f.exec(auth, 'saveEvidence', { turnId: turn.id, expectedVersion: turn.version, expectedIdentityVersion: turn.identityVersion, expectedEvidenceRevision: turn.evidence.revision, units: [] })).status, 200); await f.store.idle();
  assert.equal((await f.exec(auth, 'reviseTurn', { turnId: turn.id, expectedVersion: turn.version, text: '虚构修订仍保留第一次文字。' })).status, 200); await f.store.idle();
  assert.equal((await f.exec(auth, 'setState', { state: 'completed', at, lastSequence: 1 })).status, 200);
  assert.equal((await f.list(auth)).value.interviews.length, 1); assert.deepEqual((await call(f.runtime, f.audioPath(), auth)).bytes, f.audio);
  view = (await f.detail(auth)).value.interview; assert.equal(view.turns[0].manualOriginal.text, manualText); assert.equal(view.turns[0].firstFinal, null);
  for (const name of ['execute', 'list', 'interview', 'putAudio', 'audio'])
    assert.ok(f.stacks.some(row => row.name === name && /dist-classroom-nitro[\\/]releases.*server[\\/]chunks/.test(row.stack)), name + ' must run from the actual generated Nitro service.');
  b.seed(); const other = await b.pair('alice'); await b.ready(other);
  assert.notEqual(a.classroom.id, b.classroom.id); assert.notEqual(a.runtime.origin, b.runtime.origin);
  assert.equal((await call(b.runtime, '/api/online/interviews?classId=' + a.classroom.id, other)).status, 404);
  assert.equal(persisted(a.directory).rows.interviews.length, 1); assert.equal(persisted(b.directory).rows.interviews.length, 1);
  assert.deepEqual(a.suppliers, []); assert.deepEqual(b.suppliers, []);
});

test('actual interview binary responses preserve zero/high bytes, original MIME, ETag and range semantics', async t => {
  const f = await fixture(t); f.seed(); const auth = await f.pair('alice'); f.type = 'audio/wav'; await f.ready(auth);
  const path = f.audioPath(), full = await call(f.runtime, path, auth); assert.equal(full.status, 200); assert.deepEqual(full.bytes, f.audio);
  assert.ok(full.bytes.includes(0) && full.bytes.includes(255));
  for (const [range, start, end] of [['bytes=2-5', 2, 5], ['bytes=1000-', 1000, 1023], ['bytes=-9', 1015, 1023], ['bytes=1-99999', 1, 1023]]) {
    const response = await call(f.runtime, path, { ...auth, headers: { range } }); assert.equal(response.status, 206);
    assert.deepEqual(response.bytes, f.audio.subarray(start, end + 1)); assert.equal(response.headers['content-range'], `bytes ${start}-${end}/1024`);
    assert.equal(response.headers['content-length'], String(end - start + 1)); assert.equal(response.headers.etag, '"' + hash(f.audio) + '"');
    assert.equal(response.headers['content-type'], 'audio/wav'); assert.equal(response.headers['accept-ranges'], 'bytes'); assert.equal(response.headers['cache-control'], 'private, no-store');
  }
  for (const range of ['bytes=1024-', 'bytes=5-2', 'bytes=-0', 'bytes=0-1,3-4', 'items=0-1', 'bytes=']) {
    const response = await call(f.runtime, path, { ...auth, headers: { range } }); assert.equal(response.status, 416);
    assert.equal(response.bytes.length, 0); assert.equal(response.headers['content-range'], 'bytes */1024'); assert.equal(response.headers['content-length'], '0');
  }
});

test('aborted, corrupted, locked and failed uploads retain pending original bytes and release admission', async t => {
  const f = await fixture(t); f.seed(); const auth = await f.pair('alice');
  assert.equal((await f.exec(auth, 'create', f.createPayload)).status, 200); assert.equal((await f.exec(auth, 'registerChunk', { chunk: f.chunk() })).status, 200);
  const abort = await f.partial(auth); assert.deepEqual((await f.detail(auth)).value.interview.pendingAudioChunkIds, ['chunk-a']); await abort();
  const wrong = Buffer.from(f.audio); wrong[0] ^= 255; let response;
  for (let i = 0; i < 20; i++) { response = await f.upload(auth, { bytes: wrong }); if (response.status !== 429) break; await new Promise(done => setImmediate(done)); }
  assert.equal(response.status, 409); assert.equal((await f.exec(auth, 'addManualTurn', f.turn())).status, 409);
  const db = new DatabaseSync(join(f.directory, 'online-interviews.sqlite'));
  try {
    db.exec("CREATE TRIGGER fictional_audio_failure BEFORE UPDATE OF audio ON interview_chunks BEGIN SELECT RAISE(ABORT,'FICTIONAL_WRITE_FAILURE'); END");
    assert.equal((await f.upload(auth)).status, 500); assert.equal(db.prepare('SELECT audio FROM interview_chunks').get().audio, null);
    db.exec('DROP TRIGGER fictional_audio_failure'); db.exec('BEGIN IMMEDIATE');
    try { response = await f.upload(auth); } finally { db.exec('ROLLBACK'); }
    assert.equal(response.status, 429); assert.equal(response.value.error.code, 'ONLINE_INTERVIEW_BUSY');
  } finally { db.close(); }
  assert.equal((await f.upload(auth)).status, 200); assert.deepEqual((await call(f.runtime, f.audioPath(), auth)).bytes, f.audio);
  const control = new DatabaseSync(join(f.directory, 'online-interviews.sqlite'));
  try { control.prepare('UPDATE interview_chunks SET audio=? WHERE id=?').run(Buffer.from('damaged'), 'chunk-a');
    const corrupt = await call(f.runtime, f.audioPath(), auth); assert.equal(corrupt.status, 503); assert.equal(corrupt.value.error.code, 'ONLINE_INTERVIEW_CORRUPT'); }
  finally { control.close(); }
  assert.deepEqual(f.suppliers, []);
});

test('lost command and audio receipts replay exact old operation IDs after restart without replacing originals', async t => {
  const f = await fixture(t); f.seed(); let auth = await f.pair('alice'); const requests = [];
  for (const [action, payload] of [['create', f.createPayload], ['registerChunk', { chunk: f.chunk() }]]) {
    const request = f.request(action, payload); requests.push(request);
    await assert.rejects(f.send(auth, request, { loseResponse: true }), /FICTIONAL_RESPONSE_LOST_AFTER_COMMIT/); assert.equal((await f.send(auth, request)).status, 200);
  }
  await assert.rejects(f.upload(auth, { loseResponse: true }), /FICTIONAL_RESPONSE_LOST_AFTER_COMMIT/); assert.equal((await f.upload(auth)).status, 200);
  for (const [action, payload] of [['addManualTurn', f.turn()], ['reviseTurn', { turnId: 'turn-a', expectedVersion: 2, text: '修订文字😀' }], ['setState', { state: 'completed', at, lastSequence: 1 }]]) {
    const request = f.request(action, payload); requests.push(request);
    await assert.rejects(f.send(auth, request, { loseResponse: true }), /FICTIONAL_RESPONSE_LOST_AFTER_COMMIT/);
  }
  const before = persisted(f.directory); await f.restart(); auth = await f.pair('alice');
  for (const request of requests) assert.equal((await f.send(auth, request)).status, 200);
  assert.equal((await f.upload(auth)).status, 200); assert.deepEqual(persisted(f.directory), before);
  const view = (await f.detail(auth)).value.interview; assert.equal(view.state, 'completed'); assert.equal(view.turns[0].manualOriginal.text, manualText); assert.equal(view.turns[0].effectiveText, '修订文字😀');
  const replay = await f.send(auth, requests[0]); assert.equal(replay.value.interview.state, 'recording', 'Original receipt remains its original snapshot.');
  assert.equal((await f.detail(auth)).value.interview.state, 'completed', 'Receipt replay cannot revive the persisted recording.');
  assert.equal((await f.send(auth, { ...requests[2], payload: { ...requests[2].payload, text: '同号不同内容' } })).status, 409);
  assert.deepEqual(f.classifications, []); assert.deepEqual(f.followups, []);
});

test('joined membership, administrator join, author-only original audio and withdrawn credentials apply before cached receipts', async t => {
  const f = await fixture(t); f.seed(); const alice = await f.pair('alice'), bob = await f.pair('bob'), admin = await f.pair('admin'), outsider = await f.pair('outsider');
  await f.ready(alice);
  assert.equal((await f.list(outsider)).status, 404); assert.equal((await f.list(admin)).status, 404);
  assert.deepEqual((await call(f.runtime, f.audioPath(), bob)).bytes, f.audio);
  assert.equal((await f.exec(bob, 'addManualTurn', f.turn())).status, 403); assert.equal((await f.upload(bob)).status, 403);
  f.command('admin', 'joinClass', { classId: f.classroom.id }); assert.equal((await f.exec(admin, 'addManualTurn', f.turn())).status, 200);
  assert.equal((await f.upload(admin)).status, 403);
  const request = f.request('reviseTurn', { turnId: 'turn-a', expectedVersion: 2, text: '管理员修订。' }); assert.equal((await f.send(admin, request)).status, 200);
  f.command('admin', 'setRole', { memberId: 'bob', role: 'admin' });
  f.command('bob', 'setRole', { memberId: 'admin', role: 'observer' });
  assert.equal((await f.send(admin, request)).status, 403);
  changeMember(f.directory, 'revoke', 'alice'); assert.equal((await f.list(alice)).status, 401);
});

test('strict raw interview methods, queries, CSRF and original headers stay behind the host gateway', async t => {
  const f = await fixture(t); f.seed(); const auth = await f.pair('alice'); await f.ready(auth); const before = f.calls.length;
  for (const target of ['/api/online/interviews?classId=' + f.classroom.id + '&classId=duplicate',
    '/api/online/interviews?classId=' + f.classroom.id + '&unknown=x', '/api/online/interviews?classId=%61',
    '/api/online/interviews/?classId=' + f.classroom.id, '/api/online/interviews?classId=' + 'a'.repeat(730)]) {
    const response = await call(f.runtime, target, auth); assert.ok([400, 404].includes(response.status)); assert.equal(response.value.error.code, 'INVALID_REQUEST');
  }
  for (const method of ['HEAD', 'DELETE', 'PATCH']) assert.equal((await call(f.runtime, f.audioPath(), { ...auth, method })).status, 400);
  assert.equal((await f.exec({ cookie: auth.cookie }, 'followup', {})).status, 403);
  assert.equal((await f.list({ ...auth, headers: { origin: 'https://other.invalid' } })).status, 403);
  assert.equal((await f.list({ ...auth, headers: { 'x-kdl-trusted-context': '{"actor":"admin"}' } })).status, 200);
  assert.equal(f.calls.length, before + 1, 'Only the legitimate list reaches Nitro; an external context header grants no authority.');
  const reversed = await call(f.runtime, '/api/online/interviews/audio?chunkId=chunk-a&interviewId=interview-a&classId=' + f.classroom.id, auth);
  assert.equal(reversed.status, 200); assert.deepEqual(reversed.bytes, f.audio);
});

test('provider finals remain server-only immutable events and never turn a manual first text into ASR', async t => {
  const f = await fixture(t); f.seed(); const auth = await f.pair('alice'); await f.ready(auth);
  assert.equal((await f.exec(auth, 'appendProviderEvent', { event: finalEvent() })).status, 400);
  assert.equal((await f.exec(auth, 'addManualTurn', f.turn())).status, 200);
  f.store.appendProviderEvent('alice', f.classroom.id, 'interview-a', finalEvent());
  const before = persisted(f.directory); f.store.appendProviderEvent('alice', f.classroom.id, 'interview-a', finalEvent()); assert.deepEqual(persisted(f.directory), before);
  assert.throws(() => f.store.appendProviderEvent('alice', f.classroom.id, 'interview-a', { ...finalEvent(), raw: { changed: true } }), error => error.code === 'ONLINE_INTERVIEW_CONFLICT');
  await f.restart(); const view = (await f.detail(await f.pair('alice'))).value.interview;
  assert.equal(view.turns[0].firstFinal, null); assert.equal(view.turns[0].manualOriginal.text, manualText);
  assert.equal(view.turns[1].manualOriginal, null); assert.equal(view.turns[1].firstFinal.text, finalEvent().turn.text); assert.deepEqual(view.providerEvents[0].raw, finalEvent().raw);
});

test('legacy and core factories share one real live worker owner across a second SQLite connection', async t => {
  const f = await fixture(t, { classification: 'hold' }); f.seed(); const auth = await f.pair('alice'); await f.ready(auth);
  assert.equal((await f.exec(auth, 'addManualTurn', f.turn())).status, 200); await until(() => f.classifications.length === 1);
  const second = f.open(); assert.equal(second.interview('alice', f.classroom.id, 'interview-a').classificationJobs[0].status, 'running');
  second.schedule('alice', f.classroom.id, 'interview-a'); await second.idle(); second.close();
  assert.equal((await f.detail(auth)).value.interview.classificationJobs[0].status, 'running'); assert.equal(f.classifications.length, 1);
  f.release(); await f.store.idle(); assert.equal((await f.detail(auth)).value.interview.classificationJobs[0].status, 'completed');
});

for (const kind of ['classification', 'followup']) {
  test('failed ' + kind + ' waits through reads/restart and only one explicit retry operation creates a new task', async t => {
    const f = await fixture(t, { [kind]: 'failed' }); f.seed(); let auth = await f.pair('alice'); await f.ready(auth);
    const original = f.request('addManualTurn', f.turn()); assert.equal((await f.send(auth, original)).status, 200); await f.store.idle();
    const calls = kind === 'classification' ? f.classifications : f.followups;
    const status = view => kind === 'classification' ? view.classificationJobs.at(-1).status : view.followup.status;
    assert.equal(calls.length, 1); assert.equal(status((await f.detail(auth)).value.interview), 'failed');
    await f.list(auth); assert.equal((await f.send(auth, original)).status, 200); await f.store.idle(); await f.restart(); auth = await f.pair('alice');
    assert.equal(calls.length, 1); f.modes({ [kind]: 'success' });
    const retry = f.request(kind === 'classification' ? 'classify' : 'followup', { ...(kind === 'classification' ? { turnId: 'turn-a' } : {}), retry: true });
    await assert.rejects(f.send(auth, retry, { loseResponse: true }), /FICTIONAL_RESPONSE_LOST_AFTER_COMMIT/); await f.store.idle();
    assert.equal((await f.send(auth, retry)).status, 200); await f.store.idle(); assert.equal(calls.length, 2);
    assert.equal(status((await f.detail(auth)).value.interview), 'completed');
  });
  test('lost acknowledgement and close of an in-flight ' + kind + ' retain unknown and never redispatch on restart', async t => {
    const f = await fixture(t, { [kind]: 'hold' }); f.seed(); let auth = await f.pair('alice'); await f.ready(auth);
    const original = f.request('addManualTurn', f.turn());
    await assert.rejects(f.send(auth, original, { loseResponse: true }), /FICTIONAL_RESPONSE_LOST_AFTER_COMMIT/);
    const calls = kind === 'classification' ? f.classifications : f.followups; await until(() => calls.length === 1);
    await f.restart({ interrupt: true }); f.release(); auth = await f.pair('alice');
    assert.equal((await f.send(auth, original)).status, 200); await f.store.idle();
    let view = (await f.detail(auth)).value.interview;
    assert.equal(kind === 'classification' ? view.classificationJobs[0].status : view.followup.status, 'unknown');
    assert.equal((await f.exec(auth, kind === 'classification' ? 'classify' : 'followup', { ...(kind === 'classification' ? { turnId: 'turn-a' } : {}), retry: true })).status, 409);
    f.store.refreshContext(f.classroom.id); await f.list(auth); await f.store.idle(); assert.equal(calls.length, 1);
    view = (await f.detail(auth)).value.interview;
    assert.equal(kind === 'classification' ? view.turns[0].evidence.current : view.followup.current, null, 'Late closed-owner result cannot become current evidence.');
  });
}

test('a late classification cannot replace human evidence written through actual Nitro', async t => {
  const f = await fixture(t, { classification: 'hold-first' }); f.seed(); const auth = await f.pair('alice'); await f.ready(auth);
  assert.equal((await f.exec(auth, 'addManualTurn', f.turn())).status, 200); await until(() => f.classifications.length === 1);
  assert.equal((await f.exec(auth, 'saveEvidence', { turnId: 'turn-a', expectedVersion: 2, expectedIdentityVersion: 0, expectedEvidenceRevision: 0, units: [] })).status, 200);
  f.release(); await f.store.idle(); const view = (await f.detail(auth)).value.interview;
  assert.equal(view.classificationJobs[0].status, 'stale'); assert.equal(view.turns[0].evidence.current.origin, 'human'); assert.equal(f.classifications.length, 1);
});

test('a late followup from an old source stays stale after an HTTP text revision and the new question uses the new source', async t => {
  const f = await fixture(t, { followup: 'hold-first' }); f.seed(); const auth = await f.pair('alice'); await f.ready(auth);
  assert.equal((await f.exec(auth, 'addManualTurn', f.turn())).status, 200); await until(() => f.followups.length === 1);
  assert.equal((await f.exec(auth, 'reviseTurn', { turnId: 'turn-a', expectedVersion: 2, text: '新修订来源只描述后来发生的事情。' })).status, 200);
  f.release(); await f.store.idle(); const view = (await f.detail(auth)).value.interview;
  assert.equal(f.followups.length, 2); assert.equal(view.followup.jobs[0].status, 'stale');
  assert.deepEqual(view.followup.current.source_refs, [makeSourceRef(view.turns[0].source, 0, [...view.turns[0].effectiveText].length)]);
  assert.equal(view.turns[0].source.version, 3); assert.equal(view.turns[0].manualOriginal.text, manualText);
  const count = f.followups.length; await f.list(auth); await f.detail(auth); f.store.refreshContext(f.classroom.id); await f.store.idle(); assert.equal(f.followups.length, count);
});

test('pause/resume retains distinct segments and closing permits original late upload without reviving the observation', async t => {
  const f = await fixture(t); f.seed(); const auth = await f.pair('alice'); await f.ready(auth);
  assert.equal((await f.exec(auth, 'setState', { state: 'paused', at, lastSequence: 1 })).status, 200); f.finish();
  f.command('admin', 'closeClass', { classId: f.classroom.id, confirmation: 'END_CLASS' }); assert.equal(f.online.classDetails('alice', f.classroom.id).classroom.status, 'closing');
  f.begin('capture-b'); assert.equal((await f.exec(auth, 'setState', { state: 'recording', captureId: 'capture-b', segmentId: 'segment-b', at })).status, 200);
  assert.equal((await f.exec(auth, 'registerChunk', { chunk: f.chunk({ id: 'chunk-b', segmentId: 'segment-b', sequence: 2, segmentSequence: 1, startMs: 15000, endMs: 30000 }) })).status, 200);
  assert.equal((await f.exec(auth, 'setState', { state: 'completed', at, lastSequence: 2 })).status, 200); f.finish('capture-b');
  f.command('alice', 'observationAction', { classId: f.classroom.id, action: 'complete' }); assert.equal(f.online.classDetails('alice', f.classroom.id).classroom.status, 'closed');
  await f.restart(); const resumed = await f.pair('alice'); assert.equal((await f.upload(resumed, { id: 'chunk-b' })).status, 200);
  const view = (await f.detail(resumed)).value.interview; assert.equal(view.state, 'completed'); assert.equal(view.segments.length, 2); assert.equal(view.completeAudio, true);
  assert.deepEqual((await call(f.runtime, f.audioPath('chunk-b'), resumed)).bytes, f.audio); assert.deepEqual(f.suppliers, []);
});
