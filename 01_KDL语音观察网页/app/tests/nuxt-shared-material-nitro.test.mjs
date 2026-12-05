import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { readFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createTeamServer } from '../backend/m025-server.mjs';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openSharedMaterialStore } from '../backend/m028-shared-store.mjs';
import { openEvidenceStore } from '../backend/m028-evidence-store.mjs';
import { loadClassroomNitro } from '../backend/nitro/load-classroom-nitro.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { appRoot } from '../scripts/files.mjs';
import { rehearsalCertificate } from '../scripts/m023-certificate.mjs';
import { makeSourceRef } from '../fusion/online-evidence.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const firstWords = { text: '😀虚构学生向空位传球。', textSource: 'manual' };
let artifact, certificate;
before(async () => {
  artifact = await loadClassroomNitro();
  assert.deepEqual(artifact.capabilities, ['classroom', 'shared-materials', 'interviews', 'evidence', 'guidance', 'asr', 'tgmd']);
  if (process.env.KDL_M023_CERT_CONFIG) certificate = await rehearsalCertificate();
  else {
    assert.equal(process.platform, 'win32', 'Supply an isolated KDL_M023_CERT_CONFIG outside Windows.');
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
    request.on('error', reject); request.setTimeout(7000, () => request.destroy(Error('FICTIONAL_SHARED_TIMEOUT'))); request.end(data);
  });
}

async function fixture(t, { label = 'A', nitro = true, sharedFactory = openSharedMaterialStore,
  classification = 'disabled', brokenSchedule = false } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'kdl-nitro-shared-'));
  const credentials = Object.fromEntries(['admin', 'alice', 'bob', 'outsider'].map(actor => [actor, changeMember(directory, 'create', actor)]));
  const members = openMembers(directory), now = () => Date.parse('2026-10-17T01:00:00Z');
  let online = openOnlineClassroomStore({ directory, members, now }), materials, evidence, runtime;
  let mode = classification, useNitro = nitro, currentFactory = sharedFactory;
  online.initializeAdmin('admin');
  const calls = [], stacks = [], scheduleCalls = [], classifications = [], suppliers = [], admissions = new Map();
  const classifier = { available: classification !== 'disabled', async classify({ source, classroom, jobId }) {
    classifications.push({ jobId, version: source.version, sha256: source.sha256 });
    if (mode === 'failed') throw Object.assign(Error('fictional invalid result'), { code: 'MODEL_INVALID_RESPONSE' });
    if (mode === 'unknown') throw Object.assign(Error('fictional unknown result'), { code: 'MODEL_NETWORK_FAILED', outcomeUnknown: true });
    return { units: [{ id: 'fixture-unit-' + source.version, subjectIds: [classroom.students[0].id], indicatorIds: ['U001'],
      sourceType: 'observer_description', source_refs: [makeSourceRef(source, 0, [...source.text].length)], audio: null, status: 'candidate' }],
      model: { provider: 'deepseek', requestedModel: 'fixture', actualModel: 'fixture-no-network', promptVersion: 'fixture-v1', usage: { prompt_tokens: 1, completion_tokens: 1 } } };
  } };
  const materialPort = new Proxy({}, { get(_target, name) {
    const method = materials[name]; if (typeof method !== 'function') return method;
    return (...args) => { stacks.push({ name, stack: new Error().stack }); return method.apply(materials, args); };
  } });
  const evidencePort = new Proxy({}, { get(_target, name) {
    const method = evidence[name]; if (name === 'schedule') return (actor, capture) => {
      scheduleCalls.push({ actor, capture }); if (brokenSchedule) throw Error('FICTIONAL_SCHEDULER_UNAVAILABLE');
      return method.call(evidence, actor, capture);
    };
    return typeof method === 'function' ? method.bind(evidence) : method;
  } });
  const serverMembers = { ...members, rate(actor) { members.rate(actor); admissions.get(actor)?.shift()?.(); } };
  function openStores() {
    materials = currentFactory({ directory, onlineClassrooms: online, now });
    evidence = openEvidenceStore({ directory, onlineClassrooms: online, onlineMaterials: materials, classifier, now });
  }
  async function start(port = 0) {
    runtime = await createTeamServer({ certificate, port, now, members: serverMembers, onlineClassrooms: online,
      onlineMaterials: materialPort, onlineEvidence: evidencePort,
      ...(useNitro ? { classroomNitro: { ...artifact, listener(req, res) { calls.push({ path: req.url, method: req.method }); return artifact.listener(req, res); } } } : {}),
      assets: new Map([['/local-transcription.html', { bytes: Buffer.from('fictional shared ' + label), type: 'text/html' }]]),
      manifest: { sha256: 'fictional-shared-' + label }, configuration: asrConfiguration({}),
      authorization: { enabled: false, expiresAt: '2020-01-01T00:00:00Z', remaining: () => 0,
        allow() { suppliers.push('authorization'); throw Error('FICTIONAL_SUPPLIER_FORBIDDEN'); } },
      dependencies: { transcribe() { suppliers.push('ASR'); throw Error('FICTIONAL_SUPPLIER_FORBIDDEN'); } } });
  }
  openStores(); await start();
  t.after(async () => { await runtime.stop(); await evidence.idle(); evidence.close(); materials.close(); online.close(); });
  const f = { directory, credentials, members, calls, stacks, scheduleCalls, classifications, suppliers,
    get runtime() { return runtime; }, get online() { return online; }, get materials() { return materials; }, get evidence() { return evidence; },
    async pair(actor) {
      const login = await call(runtime, '/m025-connect', { method: 'POST', body: { token: credentials[actor].token } });
      assert.equal(login.status, 200);
      const cookie = login.headers['set-cookie'][0].split(';')[0], session = await call(runtime, '/api/online/session', { cookie });
      assert.equal(session.status, 200); return { cookie, csrf: session.value.csrfToken };
    },
    command(actor, command, payload) { return online.execute(actor,
      { operationId: randomUUID(), expectedRevision: online.workspace(actor).revision, command, payload }).result; },
    async seed() {
      const roster = f.command('admin', 'saveRoster', { schoolName: '虚构学校', className: '虚构' + label,
        students: [{ name: '虚构学生甲', number: 1 }, { name: '虚构学生乙', number: 2 }] });
      const classroom = f.command('admin', 'createClass', { title: '虚构共享' + label, rosterId: roster.id,
        studentIds: roster.students.map(row => row.id), indicatorIds: ['U001'], visibility: 'public',
        plannedStartAt: '2026-10-17T02:00:00Z', plannedEndAt: '2026-10-17T02:40:00Z' });
      for (const actor of ['alice', 'bob', 'admin']) f.command(actor, 'joinClass', { classId: classroom.id });
      f.command('alice', 'claimStudents', { classId: classroom.id, studentIds: [classroom.students[0].id] });
      f.command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'fixture-session' });
      return classroom;
    },
    source(classroom, captureId = 'fixture-capture', audio = Buffer.from(Array.from({ length: 1024 }, (_, i) => i * 73 % 256))) {
      f.command('alice', 'beginCapture', { classId: classroom.id, captureId, deviceId: 'fixture-phone', studentIds: [classroom.students[0].id] });
      f.command('alice', 'finishCapture', { classId: classroom.id, captureId, deviceId: 'fixture-phone' });
      return { captureId, audio, type: 'audio/webm;codecs=opus', input: { classId: classroom.id, deviceId: 'fixture-phone',
        source: { localSessionId: 'fixture-session', draftId: 'draft-' + captureId, attemptId: 'attempt-' + captureId,
          finalizeId: 'finalize-' + captureId, sequence: 1, capturedAt: new Date(now()).toISOString(), durationMs: 1500,
          audio: { sha256: hash(audio), byteLength: audio.length, mimeType: 'audio/webm;codecs=opus' } } } };
    },
    write(auth, source, suffix, body, extra = {}) {
      return call(runtime, '/api/online/materials/' + source.captureId + '/' + suffix,
        { ...auth, method: suffix === 'revisions' ? 'POST' : 'PUT', ...(suffix === 'audio' ? { bytes: body, type: source.type } : { body }), ...extra });
    },
    async complete(auth, source) {
      for (const [suffix, value] of [['source', source.input], ['audio', source.audio], ['transcript', firstWords]])
        assert.equal((await f.write(auth, source, suffix, value)).status, 200);
    },
    async restart(options = {}) {
      const port = runtime.server.address().port; await runtime.stop(); await evidence.idle(); evidence.close(); materials.close(); online.close();
      useNitro = options.nitro ?? useNitro; currentFactory = options.sharedFactory ?? currentFactory;
      online = openOnlineClassroomStore({ directory, members, now }); openStores(); await start(port);
    },
    async partial(auth, source) {
      const admitted = new Promise(done => { const queue = admissions.get('alice') ?? []; queue.push(done); admissions.set('alice', queue); });
      const target = runtime.origin + '/api/online/materials/' + source.captureId + '/audio';
      const request = https.request(target, { method: 'PUT', ca: certificate.ca, servername: 'localhost', agent: false,
        headers: { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1', cookie: auth.cookie,
          'x-csrf-token': auth.csrf, 'content-type': source.type, 'content-length': source.audio.length } });
      request.on('error', () => {}); request.flushHeaders(); request.write(source.audio.subarray(0, 17));
      await admitted; return () => new Promise(done => { request.once('close', done); request.destroy(Error('FICTIONAL_UPLOAD_ABORT')); });
    },
  };
  return f;
}

function persisted(directory) {
  const database = new DatabaseSync(join(directory, 'shared-materials.sqlite'), { readOnly: true });
  try { return { schema: database.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all(),
    materials: database.prepare('SELECT * FROM shared_materials ORDER BY capture_id').all(),
    receipts: database.prepare('SELECT * FROM shared_revision_receipts ORDER BY capture_id,actor,operation_id').all() }; }
  finally { database.close(); }
}

test('all seven shared operations execute in real Nitro over two isolated SQLite/HTTPS instances', async t => {
  const [a, b] = await Promise.all([fixture(t, { label: 'A' }), fixture(t, { label: 'B' })]);
  for (const f of [a, b]) {
    const auth = await f.pair('alice'), classroom = await f.seed(), source = f.source(classroom);
    await f.complete(auth, source);
    const list = await call(f.runtime, '/api/online/classes/' + classroom.id + '/materials', auth);
    assert.equal(list.status, 200); assert.equal(list.value.materials.length, 1); assert.equal(list.value.materials[0].id, source.captureId);
    const material = await call(f.runtime, '/api/online/materials/' + source.captureId, auth);
    assert.equal(material.status, 200); assert.deepEqual(material.value.material.firstTranscript, firstWords);
    const revision = { operationId: 'fixture-revision', expectedVersion: material.value.material.version, text: '虚构修订😀' };
    assert.equal((await f.write(auth, source, 'revisions', revision)).status, 200);
    assert.deepEqual((await call(f.runtime, '/api/online/materials/' + source.captureId + '/audio', auth)).bytes, source.audio);
    for (const name of ['registerSource', 'putAudio', 'putTranscript', 'revise', 'list', 'material', 'audio'])
      assert.ok(f.stacks.some(row => row.name === name && /dist-classroom-nitro[\\/]releases.*server[\\/]chunks/.test(row.stack)), name + ' must execute inside the actual generated service.');
    assert.equal(f.materials.list('alice', classroom.id).materials[0].effectiveText, revision.text);
    assert.deepEqual(f.suppliers, []); assert.deepEqual(f.classifications, []);
  }
  const aRows = persisted(a.directory), bRows = persisted(b.directory);
  assert.notEqual(aRows.materials[0].class_id, bRows.materials[0].class_id);
  assert.notEqual(a.runtime.origin, b.runtime.origin);
});

test('original binary values, MIME, ETag and complete/open/suffix/invalid ranges remain exact', async t => {
  const f = await fixture(t), auth = await f.pair('alice'), classroom = await f.seed(), source = f.source(classroom);
  await f.complete(auth, source); const path = '/api/online/materials/' + source.captureId + '/audio';
  const full = await call(f.runtime, path, auth); assert.equal(full.status, 200); assert.deepEqual(full.bytes, source.audio);
  assert.ok(full.bytes.includes(0) && full.bytes.includes(255));
  for (const [range, start, end] of [['bytes=2-5', 2, 5], ['bytes=1000-', 1000, 1023], ['bytes=-9', 1015, 1023], ['bytes=1-99999', 1, 1023]]) {
    const result = await call(f.runtime, path, { ...auth, headers: { range } });
    assert.equal(result.status, 206); assert.deepEqual(result.bytes, source.audio.subarray(start, end + 1));
    assert.equal(result.headers['content-range'], `bytes ${start}-${end}/${source.audio.length}`);
    assert.equal(result.headers['content-length'], String(end - start + 1)); assert.equal(result.headers.etag, '"' + hash(source.audio) + '"');
    assert.equal(result.headers['content-type'], source.type); assert.equal(result.headers['accept-ranges'], 'bytes');
    assert.equal(result.headers['cache-control'], 'private, no-store');
  }
  for (const range of ['bytes=1024-', 'bytes=5-2', 'bytes=-0', 'bytes=0-1,3-4', 'items=0-1', 'bytes=']) {
    const result = await call(f.runtime, path, { ...auth, headers: { range } });
    assert.equal(result.status, 416); assert.equal(result.bytes.length, 0);
    assert.equal(result.headers['content-length'], '0'); assert.equal(result.headers['content-range'], 'bytes */1024');
    assert.equal(result.headers['content-type'], source.type);
  }
});

test('interrupted, corrupted and failed audio writes retain pending originals and release the original reader slot', async t => {
  const f = await fixture(t), auth = await f.pair('alice'), classroom = await f.seed(), source = f.source(classroom);
  assert.equal((await f.write(auth, source, 'source', source.input)).status, 200);
  const abort = await f.partial(auth, source); assert.equal(f.materials.material('alice', source.captureId).audioReady, false);
  await abort();
  const corrupt = Buffer.from(source.audio); corrupt[0] ^= 255;
  let response;
  for (let attempt = 0; attempt < 20; attempt++) {
    response = await f.write(auth, source, 'audio', corrupt);
    if (response.status !== 429) break;
    await new Promise(done => setImmediate(done));
  }
  assert.equal(response.status, 409); assert.equal(f.materials.material('alice', source.captureId).audioReady, false);
  const control = new DatabaseSync(join(f.directory, 'shared-materials.sqlite'));
  try {
    control.exec("CREATE TRIGGER fictional_audio_failure BEFORE UPDATE OF audio ON shared_materials BEGIN SELECT RAISE(ABORT,'FICTIONAL_WRITE_FAILURE'); END");
    assert.equal((await f.write(auth, source, 'audio', source.audio)).status, 500);
    assert.equal(control.prepare('SELECT audio FROM shared_materials WHERE capture_id=?').get(source.captureId).audio, null);
    control.exec('DROP TRIGGER fictional_audio_failure');
    control.exec('BEGIN IMMEDIATE');
    try { response = await f.write(auth, source, 'audio', source.audio); }
    finally { control.exec('ROLLBACK'); }
    assert.equal(response.status, 429); assert.equal(response.value.error.code, 'ONLINE_MATERIAL_BUSY');
  } finally { control.close(); }
  assert.equal((await f.write(auth, source, 'audio', source.audio)).status, 200);
  assert.deepEqual(f.materials.audio('alice', source.captureId).bytes, source.audio);
  assert.deepEqual(f.suppliers, []);
});

test('lost source/audio/text/revision receipts reconcile after restart using original bytes and operation IDs', async t => {
  const f = await fixture(t), classroom = await f.seed(), source = f.source(classroom); let auth = await f.pair('alice');
  for (const [suffix, value] of [['source', source.input], ['audio', source.audio], ['transcript', firstWords]]) {
    await assert.rejects(f.write(auth, source, suffix, value, { loseResponse: true }), /FICTIONAL_RESPONSE_LOST_AFTER_COMMIT/);
    assert.equal((await f.write(auth, source, suffix, value)).status, 200);
  }
  const revision = { operationId: 'fixture-lost-revision', expectedVersion: 2, text: '原号恢复后的虚构修订' };
  await assert.rejects(f.write(auth, source, 'revisions', revision, { loseResponse: true }), /FICTIONAL_RESPONSE_LOST_AFTER_COMMIT/);
  const before = persisted(f.directory); await f.restart(); auth = await f.pair('alice');
  assert.equal((await f.write(auth, source, 'revisions', revision)).status, 200);
  assert.deepEqual(persisted(f.directory), before);
  assert.equal((await f.write(auth, source, 'revisions', { ...revision, text: '同号不同内容' })).status, 409);
  assert.equal((await f.write(auth, source, 'transcript', { ...firstWords, text: '企图覆盖首文' })).status, 409);
  assert.deepEqual(f.materials.audio('alice', source.captureId).bytes, source.audio);
  assert.deepEqual(f.materials.material('alice', source.captureId).firstTranscript, firstWords);
});

test('membership, role withdrawal and closed-class late upload retain original source ownership', async t => {
  const f = await fixture(t), classroom = await f.seed(), source = f.source(classroom), alice = await f.pair('alice'), bob = await f.pair('bob');
  const admin = await f.pair('admin'), outsider = await f.pair('outsider');
  f.command('alice', 'observationAction', { classId: classroom.id, action: 'complete' });
  f.command('bob', 'observationAction', { classId: classroom.id, action: 'start' });
  f.command('bob', 'observationAction', { classId: classroom.id, action: 'complete' });
  f.command('admin', 'observationAction', { classId: classroom.id, action: 'start' });
  f.command('admin', 'observationAction', { classId: classroom.id, action: 'complete' });
  f.command('admin', 'closeClass', { classId: classroom.id, confirmation: 'END_CLASS' });
  await f.complete(alice, source);
  const path = '/api/online/materials/' + source.captureId;
  assert.equal((await call(f.runtime, path, outsider)).status, 404);
  assert.equal((await f.write(bob, source, 'audio', source.audio)).status, 403);
  const edit = { operationId: 'fixture-admin-edit', expectedVersion: 2, text: '虚构管理员追加修订' };
  assert.equal((await f.write(admin, source, 'revisions', edit)).status, 200);
  f.command('admin', 'setRole', { memberId: 'bob', role: 'admin' });
  f.command('bob', 'setRole', { memberId: 'admin', role: 'observer' });
  assert.equal((await f.write(admin, source, 'revisions', edit)).status, 403);
  changeMember(f.directory, 'revoke', 'alice');
  assert.equal((await call(f.runtime, path + '/audio', alice)).status, 401);
  assert.equal((await f.write(alice, source, 'transcript', firstWords)).status, 401);
});

test('an unavailable evidence hook cannot roll back a committed original or cause a client retry', async t => {
  const f = await fixture(t, { brokenSchedule: true }), auth = await f.pair('alice'), classroom = await f.seed(), source = f.source(classroom);
  await f.complete(auth, source);
  assert.equal(f.scheduleCalls.length, 3); assert.equal(f.materials.material('alice', source.captureId).audioReady, true);
  assert.deepEqual(f.materials.material('alice', source.captureId).firstTranscript, firstWords);
  assert.deepEqual(f.classifications, []); assert.deepEqual(f.suppliers, []);
});

for (const mode of ['success', 'failed', 'unknown']) test('real evidence owner deduplicates shared HTTP replays in ' + mode + ' outcome', async t => {
  const f = await fixture(t, { classification: mode }), auth = await f.pair('alice'), classroom = await f.seed(), source = f.source(classroom);
  assert.equal((await f.write(auth, source, 'source', source.input)).status, 200); await f.evidence.idle();
  assert.equal(f.classifications.length, 0);
  // Preserve the pre-existing text-before-audio path: a saved first transcript
  // is durable and pending, and cannot dispatch before the original is ready.
  assert.equal((await f.write(auth, source, 'transcript', firstWords)).status, 200); await f.evidence.idle();
  assert.equal(f.classifications.length, 0);
  assert.equal((await f.write(auth, source, 'audio', source.audio)).status, 200); await f.evidence.idle();
  assert.equal(f.classifications.length, 1);
  for (const [suffix, value] of [['source', source.input], ['audio', source.audio], ['transcript', firstWords]])
    assert.equal((await f.write(auth, source, suffix, value)).status, 200);
  await f.evidence.idle(); assert.equal(f.classifications.length, 1);
  let evidence = f.evidence.read('alice', source.captureId);
  assert.equal(evidence.jobs.length, 1); assert.equal(evidence.status, { success: 'complete', failed: 'failed', unknown: 'unknown' }[mode]);
  await f.restart(); const restored = await f.pair('alice');
  assert.equal((await f.write(restored, source, 'audio', source.audio)).status, 200); await f.evidence.idle();
  assert.equal(f.classifications.length, 1); evidence = f.evidence.read('alice', source.captureId); assert.equal(evidence.jobs.length, 1);
  assert.deepEqual(f.suppliers, []);
});

test('a new material revision may schedule a new source version but replay cannot duplicate either job', async t => {
  const f = await fixture(t, { classification: 'success' }), auth = await f.pair('alice'), classroom = await f.seed(), source = f.source(classroom);
  await f.complete(auth, source); await f.evidence.idle(); assert.equal(f.classifications.length, 1);
  const edit = { operationId: 'fixture-new-source', expectedVersion: 2, text: '😀新的虚构来源版本。' };
  assert.equal((await f.write(auth, source, 'revisions', edit)).status, 200); await f.evidence.idle();
  assert.equal(f.classifications.length, 2); assert.deepEqual(f.classifications.map(item => item.version), [2, 3]);
  assert.equal((await f.write(auth, source, 'revisions', edit)).status, 200); await f.evidence.idle();
  assert.equal(f.classifications.length, 2); assert.equal(f.evidence.read('alice', source.captureId).jobs.length, 2);
  assert.deepEqual(f.materials.material('alice', source.captureId).firstTranscript, firstWords);
});

test('method/raw-path/CSRF/body-limit rejections preserve the old shared HTTP contract', async t => {
  const [old, modern] = await Promise.all([fixture(t, { nitro: false }), fixture(t)]);
  const [oldAuth, newAuth] = await Promise.all([old.pair('alice'), modern.pair('alice')]);
  const cases = [['/api/online/materials/fixture/audio', { method: 'HEAD' }],
    ['/api/online/materials/fixture/audio/', {}], ['/api/online/materials/fixture/audio?x=1', {}],
    ['/api/online/materials/%66ixture/audio', {}], ['/app/api/online/materials/fixture/audio', {}],
    ['/api/online/materials/fixture/source', { method: 'PUT', body: {}, csrf: '' }],
    ['/api/online/materials/fixture/source', { method: 'PUT', bytes: Buffer.from('{"classId":1,"classId":2}') }],
    ['/api/online/materials/fixture/source', { method: 'PUT', bytes: Buffer.from([255]) }],
    ['/api/online/materials/fixture/audio', { method: 'PUT', headers: { 'content-length': '4194305' } }],
    ['/api/online/materials/fixture/source', { method: 'PUT', headers: { 'content-type': 'application/json', 'content-length': '524289' } }]];
  for (const [path, options] of cases) {
    const [a, b] = await Promise.all([call(old.runtime, path, { ...oldAuth, ...options }), call(modern.runtime, path, { ...newAuth, ...options })]);
    assert.equal(b.status, a.status, path); assert.deepEqual(b.bytes, a.bytes, path); assert.notEqual(b.status, 200, path);
    for (const header of ['content-type', 'content-length', 'cache-control', 'content-security-policy', 'strict-transport-security'])
      assert.equal(b.headers[header], a.headers[header], header);
  }
});

test('a real pre-types shared database continues through Nitro without converting schema, originals or receipts', async t => {
  const beforePath = process.env.KDL_SHARED_PRE_TYPES_SOURCE ?? resolve(appRoot,
    '../../.co-creation/snapshots/snapshot_6daa74e34b9c41e8bbf8438c351adcaf/blobs/dfc4089b5751eb69cec173e4cb1d5328b6faba74556e154416e827c9ade35fad.bin');
  const bytes = await readFile(beforePath); assert.equal(hash(bytes), 'dfc4089b5751eb69cec173e4cb1d5328b6faba74556e154416e827c9ade35fad');
  let sourceCode = bytes.toString('utf8');
  for (const path of ['./asr/contract.mjs', './m028-shared-api.mjs']) {
    assert.equal(sourceCode.split("'" + path + "'").length, 2);
    sourceCode = sourceCode.replace("'" + path + "'", JSON.stringify(new URL('../backend/' + path.slice(2), import.meta.url).href));
  }
  const oldFactory = (await import('data:text/javascript;base64,' + Buffer.from(sourceCode).toString('base64'))).openSharedMaterialStore;
  const f = await fixture(t, { nitro: false, sharedFactory: oldFactory }), classroom = await f.seed(), source = f.source(classroom); let auth = await f.pair('alice');
  await f.complete(auth, source);
  const edit = { operationId: 'fixture-old-receipt', expectedVersion: 2, text: '虚构旧版修订' };
  assert.equal((await f.write(auth, source, 'revisions', edit)).status, 200);
  const before = persisted(f.directory); await f.restart({ nitro: true, sharedFactory: openSharedMaterialStore }); auth = await f.pair('alice');
  assert.deepEqual(persisted(f.directory), before);
  for (const [suffix, value] of [['source', source.input], ['audio', source.audio], ['transcript', firstWords], ['revisions', edit]])
    assert.equal((await f.write(auth, source, suffix, value)).status, 200);
  assert.deepEqual(persisted(f.directory), before);
  assert.equal((await f.write(auth, source, 'revisions', { operationId: 'fixture-new-receipt', expectedVersion: 3, text: '虚构新版本修订' })).status, 200);
  const replay = await f.write(auth, source, 'revisions', edit); assert.equal(replay.value.material.version, 4);
  assert.deepEqual(replay.value.material.firstTranscript, firstWords); assert.deepEqual(f.materials.audio('alice', source.captureId).bytes, source.audio);
  assert.equal(persisted(f.directory).receipts.length, 2);
});
