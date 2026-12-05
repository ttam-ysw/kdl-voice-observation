import test from 'node:test';
import assert from 'node:assert/strict';
import { fork, execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:net';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { mkdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { acquireBackgroundLease } from '../backend/core/background-lease.mjs';
import { startBackgroundWorker } from '../backend/core/background-worker.mjs';
import { startCollectionWorker, requestCollectionWorkerStop } from '../scripts/start-collection-worker.mjs';
import { startProduction } from '../scripts/start-m024-production.mjs';
import { openSharedClassificationRuntime } from '../backend/m028-classification-runtime.mjs';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openSharedMaterialStore } from '../backend/m028-shared-store.mjs';
import { openEvidenceStore } from '../backend/m028-evidence-store.mjs';
import { openInterviewStore } from '../backend/m028-interview-store.mjs';
import { openClassroomGuidanceStore } from '../backend/m028-guidance-store.mjs';
import { createTeamServer } from '../backend/m025-server.mjs';
import { rehearsalCertificate } from '../scripts/m023-certificate.mjs';
import { asrConfiguration } from '../config/asr.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const key = 'SYNTHETIC_WORKER_KEY_0123456789';
const childPath = resolve('tests/fixtures/collection-worker-child.mjs');
const executeFile = promisify(execFile);
async function denyWindowsReplacement(t, path) {
  const child = spawn(process.env.KDL_TEST_POWERSHELL || 'pwsh.exe', ['-NoProfile', '-Command',
    '$handle=[System.IO.File]::Open($env:KDL_TEST_CONTROL_PATH,[System.IO.FileMode]::Open,[System.IO.FileAccess]::Read,[System.IO.FileShare]::ReadWrite); [Console]::WriteLine("LOCKED"); [Console]::In.ReadLine() | Out-Null; $handle.Dispose()'],
  { windowsHide: true, env: { ...process.env, KDL_TEST_CONTROL_PATH: path }, stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = ''; child.stderr.on('data', value => { stderr += value.toString(); });
  const first = await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(() => { throw Error('WINDOWS_FILE_LOCK_FAILED:' + stderr); })]);
  assert.match(first[0].toString(), /LOCKED/);
  const release = async () => { if (child.exitCode !== null) return; child.stdin.end('\n'); await once(child, 'exit'); };
  t.after(release); return release;
}
async function until(check) { for (let i = 0; i < 500; i++) { const value = await check(); if (value) return value; await new Promise(done => setTimeout(done, 10)); } assert.fail('Synthetic worker state did not settle'); }
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'kdl-worker-process-')), directory = join(root, 'private'), publicDirectory = join(root, 'public');
  await mkdir(directory); await mkdir(publicDirectory);
  for (const actor of ['admin', 'alice', 'bob']) changeMember(directory, 'create', actor);
  const members = openMembers(directory), now = Date.now(), approvalRef = 'fictional-standalone-worker';
  const databasePath = join(root, 'existing-budget.sqlite'), authorizationPath = join(root, 'existing-auth.json'), activationPath = join(root, 'activation.json');
  const authorization = JSON.stringify({ schema: 'kdl.fusion.live-authorization.v1', authorized: true, dataClass: 'fictional', approvalRef,
    maxCalls: 80, maxUsd: 5, notBefore: (now - 20000) / 1000, expiresAt: (now - 10000) / 1000 });
  await writeFile(authorizationPath, authorization); await writeFile(activationPath, JSON.stringify({ schema: 'kdl.m028.analysis-activation.v2', authorized: true, approvalRef,
    authorizationSha256: hash(authorization), databasePath, notBefore: now - 1000, expiresAt: now + 3600000, provider: 'deepseek', model: 'deepseek-flash', scope: 'online-analysis',
    tasks: ['shared_evidence_classification', 'classroom_guidance', 'interview_followup'] }));
  const ledger = new DatabaseSync(databasePath); ledger.exec(`CREATE TABLE fusion_live_calls(approval_ref TEXT NOT NULL,event_id TEXT NOT NULL,provider TEXT NOT NULL,request_hash TEXT NOT NULL,reserved_usd REAL NOT NULL,status TEXT NOT NULL,result BLOB,created_at INTEGER NOT NULL,PRIMARY KEY(approval_ref,event_id,provider));`); ledger.close();
  const configPath = join(root, 'classification.json'); await writeFile(configPath, JSON.stringify({ databasePath, authorizationPath, activationPath, approvalRef, model: 'deepseek-flash' }));
  const env = { KDL_DEPLOYMENT_MODE: 'controlled-production', KDL_TEAM_MODE: '1', KDL_ONLINE_CLASSROOMS: '1', KDL_TASK_EXECUTION: 'external', KDL_DEPLOYMENT_STATE_DIR: directory,
    KDL_DEPLOYMENT_BUILD_DIR: publicDirectory, KDL_SHARED_CLASSIFICATION: '1', KDL_SHARED_CLASSIFICATION_CONFIG: configPath, KDL_SHARED_DEEPSEEK_KEY: key };
  const admission = await openSharedClassificationRuntime({ ...env }, { admissionOnly: true });
  let online = openOnlineClassroomStore({ directory, members }); online.initializeAdmin('admin');
  let materials, evidence, interviews, guidance;
  function openSources() {
    materials = openSharedMaterialStore({ directory, onlineClassrooms: online });
    const roles = { executionRole: 'enqueue-only', admission: task => admission.admission(task) };
    evidence = openEvidenceStore({ directory, onlineClassrooms: online, onlineMaterials: materials, ...roles });
    interviews = openInterviewStore({ directory, onlineClassrooms: online, ...roles });
    guidance = openClassroomGuidanceStore({ directory, onlineClassrooms: online, onlineMaterials: materials, onlineEvidence: evidence, onlineInterviews: interviews, ...roles });
  } openSources();
  const command = (actor, command, payload) => online.execute(actor, { operationId: randomUUID(), expectedRevision: online.workspace(actor).revision, command, payload }).result;
  const roster = command('admin', 'saveRoster', { schoolName: '虚构学校', className: '虚构班', students: [{ name: '虚构甲', number: 1 }, { name: '虚构乙', number: 2 }] });
  const classroom = command('admin', 'createClass', { title: '虚构后台课堂', rosterId: roster.id, studentIds: roster.students.map(row => row.id), indicatorIds: ['U001', 'U002'], visibility: 'public',
    plannedStartAt: new Date(now).toISOString(), plannedEndAt: new Date(now + 2400000).toISOString() });
  command('alice', 'joinClass', { classId: classroom.id }); command('alice', 'claimStudents', { classId: classroom.id, studentIds: classroom.students.map(row => row.id) });
  command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'local-a' });
  const report = () => command('alice', 'reportPresence', { classId: classroom.id, deviceId: 'phone-a', stage: 'P2', recording: false, pendingUploads: 0, pendingProcessing: 0 }); report();
  const children = [], web = [];
  const f = { root, directory, publicDirectory, env, configPath, databasePath, members, classroom, command, report,
    get online() { return online; }, get materials() { return materials; }, get evidence() { return evidence; }, get interviews() { return interviews; }, get guidance() { return guidance; },
    ledger() { const db = new DatabaseSync(databasePath, { readOnly: true }); try { return db.prepare('SELECT * FROM fusion_live_calls ORDER BY event_id,provider').all(); } finally { db.close(); } },
    short(id = 'capture-a') {
      command('alice', 'beginCapture', { classId: classroom.id, deviceId: 'phone-a', captureId: id, studentIds: [classroom.students[0].id] }); command('alice', 'finishCapture', { classId: classroom.id, deviceId: 'phone-a', captureId: id });
      const audio = Buffer.from('synthetic-audio-' + id), input = { classId: classroom.id, deviceId: 'phone-a', source: { localSessionId: 'local-a', draftId: 'draft-' + id, attemptId: 'attempt-' + id, finalizeId: 'final-' + id,
        sequence: 1, capturedAt: new Date().toISOString(), durationMs: 1000, audio: { sha256: hash(audio), byteLength: audio.length, mimeType: 'audio/webm' } } };
      materials.registerSource('alice', id, input); materials.putAudio('alice', id, audio, 'audio/webm'); materials.putTranscript('alice', id, { text: '虚构学生与同伴合作练习。', textSource: 'manual' });
      assert.equal(evidence.schedule('alice', id), true); return id;
    },
    interview() {
      const captureId = 'interview-capture'; command('alice', 'beginCapture', { classId: classroom.id, deviceId: 'phone-a', captureId, studentIds: [classroom.students[0].id] });
      const exec = (action, payload) => interviews.execute('alice', { schema: 'kdl.interview.v1', operationId: randomUUID(), action, payload: { classId: classroom.id, interviewId: 'interview-a', ...payload } });
      exec('create', { deviceId: 'phone-a', localSessionId: 'local-a', captureId, segmentId: 'segment-a', startedAt: new Date().toISOString() });
      const audio = Buffer.from('synthetic-interview-audio'); exec('registerChunk', { chunk: { id: 'chunk-a', interviewId: 'interview-a', segmentId: 'segment-a', sequence: 1, segmentSequence: 1,
        startMs: 0, endMs: 15000, capturedAt: new Date().toISOString(), mimeType: 'audio/webm', byteLength: audio.length, sha256: hash(audio), durationMethod: 'capture_clock' } });
      interviews.putAudio('alice', classroom.id, 'interview-a', 'chunk-a', audio, 'audio/webm');
      exec('addManualTurn', { turnId: 'turn-a', text: '我提醒同伴回去补位。', speakerLabel: 'speaker-a', chunkIds: ['chunk-a'], audio: null });
      return exec;
    },
    async child(mode = 'immediate', { workerEntry } = {}) {
      const path = join(root, 'child-' + randomUUID() + '.json'); await writeFile(path, JSON.stringify({ env: { ...env }, mode, workerEntry }));
      const child = fork(childPath, [path], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true, env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('KDL_'))) });
      children.push(child); const events = [], output = []; child.on('message', event => events.push(event)); child.stdout.on('data', value => output.push(value.toString())); child.stderr.on('data', value => output.push(value.toString()));
      child.on('exit', (code, signal) => events.push({ type: 'exit', code, signal }));
      return { child, events, output, async wait(predicate) { return until(() => { const value = events.find(predicate); if (!value && events.some(row => row.type === 'exit')) assert.fail(JSON.stringify({ events, output })); return value; }); },
        send(value) { child.send(value); }, async stop() { if (child.exitCode !== null || child.signalCode) return; child.send({ type: 'stop' }); await until(() => events.some(row => row.type === 'exit')); } };
    },
    async startWeb() { const certificate = await rehearsalCertificate(); const runtime = await createTeamServer({ certificate, port: 0, members, onlineClassrooms: online, onlineMaterials: materials, onlineEvidence: evidence, onlineInterviews: interviews, onlineGuidance: guidance,
      assets: new Map([['/local-transcription.html', { bytes: Buffer.from('synthetic worker web'), type: 'text/html' }]]), manifest: { sha256: 'synthetic-worker-web' }, configuration: asrConfiguration({}),
      authorization: { enabled: false, remaining: () => 0, allow() { throw Error('ASR_FORBIDDEN'); } } }); web.push(runtime); return runtime; },
  };
  t.after(async () => { for (const child of children) if (child.exitCode === null && !child.signalCode) { child.kill(); await once(child, 'exit').catch(() => {}); }
    for (const runtime of web) await runtime.stop(); guidance.close(); interviews.close(); evidence.close(); materials.close(); online.close(); admission.close(); });
  return f;
}

test('external admission reads the existing ledger without reading a key file or constructing providers', async t => {
  const f = await fixture(t), config = JSON.parse(await readFile(f.configPath)); config.keyFile = join(f.root, 'absent-key-file'); await writeFile(f.configPath, JSON.stringify(config));
  const before = await readFile(f.databasePath); let opened;
  const runtime = await openSharedClassificationRuntime({ ...f.env }, { admissionOnly: true,
    createClassifier() { throw Error('NO_PROVIDER'); }, createAdvisor() { throw Error('NO_PROVIDER'); } });
  assert.equal(runtime.classifier, undefined); assert.equal(runtime.advisor, undefined); assert.equal(runtime.status().keyConfigured, false);
  assert.equal(runtime.admission('classroom_guidance'), true); assert.throws(() => runtime.budget.reserve({}), /READ_ONLY|REQUEST_INVALID/); runtime.close();
  assert.deepEqual(await readFile(f.databasePath), before);
});

test('execution setting rejects invalid/non-team use before configuration IO', async () => {
  await assert.rejects(startProduction({ KDL_DEPLOYMENT_MODE: 'controlled-production', KDL_TASK_EXECUTION: 'invalid' }), /TASK_EXECUTION_INVALID/);
  await assert.rejects(startProduction({ KDL_DEPLOYMENT_MODE: 'controlled-production', KDL_TASK_EXECUTION: 'external' }), /TASK_ONLINE_TEAM_REQUIRED/);
});

test('a real release fork consumes all four persisted derived flows while enqueue-only Web owns no provider', async t => {
  const f = await fixture(t); assert.equal(f.guidance.schedule('alice', f.classroom.id), true); assert.equal(f.ledger().length, 0);
  const manifest = JSON.parse(await readFile(resolve('dist-collection-worker/build-manifest.json')));
  const workerEntry = pathToFileURL(resolve('dist-collection-worker', manifest.entry)).href;
  const child = await f.child('immediate', { workerEntry }); await child.wait(row => row.type === 'ready'); await child.wait(row => row.type === 'sent' && row.task === 'classroom_guidance');
  await until(() => f.guidance.get('alice', f.classroom.id).state.current?.origin === 'model');
  f.short(); await until(() => f.evidence.read('alice', 'capture-a').status === 'complete');
  f.interview(); await child.wait(row => row.type === 'sent' && row.task === 'interview_followup');
  await until(() => f.interviews.interview('alice', f.classroom.id, 'interview-a').followup.status === 'completed');
  assert.equal(child.events.filter(row => row.type === 'sent').length, 4); assert.ok(child.events.filter(row => row.type === 'sent').every(row => row.pid === child.child.pid && row.pid !== process.pid));
  const rows = f.ledger(); assert.equal(rows.filter(row => row.provider === 'deepseek').length, 4); assert.equal(rows.filter(row => row.provider === 'm028_record_slot').length, 4);
  assert.ok(rows.filter(row => row.provider === 'deepseek').every(row => row.status === 'response_received'));
  await child.stop();
});

test('lifetime SQLite lease rejects a second process and a new inline owner before any provider is created', async t => {
  const f = await fixture(t), first = await f.child(); await first.wait(row => row.type === 'ready');
  const second = await f.child(); assert.equal((await second.wait(row => row.type === 'failed')).code, 'DEPLOYMENT_TASK_EXECUTOR_BUSY');
  assert.equal(second.events.some(row => row.type === 'provider-created'), false);
  await assert.rejects(acquireBackgroundLease({ directory: f.directory, publicDirectory: f.publicDirectory }), /TASK_EXECUTOR_BUSY/);
  await first.stop(); const released = await acquireBackgroundLease({ directory: f.directory, publicDirectory: f.publicDirectory }); released.release();
});

test('stopping and restarting an actual HTTPS Web does not stop the independent worker or close its ledger', async t => {
  const f = await fixture(t), web = await f.startWeb(), child = await f.child('hold'); await child.wait(row => row.type === 'ready'); f.short(); await child.wait(row => row.type === 'sent');
  await web.stop(); assert.equal(child.child.exitCode, null); child.send({ type: 'release' }); await until(() => f.evidence.read('alice', 'capture-a').status === 'complete');
  const reopened = await f.startWeb(); f.short('capture-b'); await child.wait(row => row.type === 'sent' && row.id === 2); child.send({ type: 'release' });
  await until(() => f.evidence.read('alice', 'capture-b').status === 'complete'); assert.equal(f.ledger().filter(row => row.provider === 'deepseek').length, 2); await reopened.stop(); await child.stop();
});

test('bounded stop retains resources and the lock until a late provider result settles exactly once', async t => {
  const f = await fixture(t), child = await f.child('hold'); await child.wait(row => row.type === 'ready'); f.short(); await child.wait(row => row.type === 'sent');
  child.send({ type: 'stop', timeoutMs: 10 }); await child.wait(row => row.type === 'stop-result' && row.state === 'draining_timeout');
  await assert.rejects(acquireBackgroundLease({ directory: f.directory }), /TASK_EXECUTOR_BUSY/);
  f.short('queued-after-stop'); child.send({ type: 'release' }); await child.wait(row => row.type === 'settled'); await until(() => child.events.some(row => row.type === 'exit'));
  assert.equal(child.events.filter(row => row.type === 'sent').length, 1); assert.equal(f.evidence.read('alice', 'queued-after-stop').status, 'queued');
  assert.deepEqual(f.ledger().filter(row => row.provider === 'deepseek').map(row => row.status), ['response_received']);
  const lease = await acquireBackgroundLease({ directory: f.directory }); lease.release();
});

test('hard-killed in-flight work becomes unknown on a fresh process and original receipt replay never redispatches', async t => {
  const f = await fixture(t), first = await f.child('hold'); await first.wait(row => row.type === 'ready'); f.short(); await first.wait(row => row.type === 'sent');
  first.child.kill(); await until(() => first.events.some(row => row.type === 'exit'));
  const before = f.ledger().filter(row => row.provider === 'deepseek'); assert.equal(before.length, 1);
  const second = await f.child(); await second.wait(row => row.type === 'ready');
  await until(() => f.evidence.read('alice', 'capture-a').status === 'unknown');
  for (let i = 0; i < 3; i++) assert.equal(f.evidence.schedule('alice', 'capture-a'), false);
  await requestCollectionWorkerStop(f.env); await second.wait(row => row.type === 'settled');
  assert.equal(second.events.some(row => row.type === 'sent'), false); assert.deepEqual(f.ledger().filter(row => row.provider === 'deepseek'), before);
});

test('real cross-process member revocation rejects late evidence and blocks the next claim without a cached admin', async t => {
  const f = await fixture(t), child = await f.child('hold'); await child.wait(row => row.type === 'ready'); f.short(); await child.wait(row => row.type === 'sent');
  f.short('capture-after-revocation');
  changeMember(f.directory, 'revoke', 'alice'); child.send({ type: 'release' });
  await until(() => { const db = new DatabaseSync(join(f.directory, 'online-evidence.sqlite'), { readOnly: true }); try { return db.prepare('SELECT status FROM evidence_jobs').all().every(row => !['queued', 'running'].includes(row.status)); } finally { db.close(); } });
  assert.throws(() => f.evidence.read('alice', 'capture-a'), /UNAUTHORIZED/);
  await child.stop(); assert.equal(child.events.filter(row => row.type === 'sent').length, 1);
  const rows = f.ledger().filter(row => row.provider === 'deepseek'); assert.equal(rows.length, 1); assert.equal(rows[0].status, 'response_received');
});

test('private stop control uses the matching instance and never consumes budget or initializes a provider', async t => {
  const f = await fixture(t), child = await f.child(); await child.wait(row => row.type === 'ready'); const before = f.ledger();
  await writeFile(join(f.directory, 'collection-worker-stop.json'), JSON.stringify({ protocol: 'kdl.collection-worker-control.v1', instanceId: randomUUID(), pid: child.child.pid }));
  f.short(); await until(() => f.evidence.read('alice', 'capture-a').status === 'complete');
  const result = await executeFile(process.execPath, [resolve('scripts/start-collection-worker.mjs'), '--stop'], { windowsHide: true, env: { ...process.env, ...f.env } });
  assert.equal(JSON.parse(result.stdout.trim()).status, 'COLLECTION_WORKER_STOP_REQUESTED'); await child.wait(row => row.type === 'settled');
  assert.equal(child.events.filter(row => row.type === 'provider-created').length, 2); assert.equal(before.length, 0); assert.equal(f.ledger().filter(row => row.provider === 'deepseek').length, 1);
});

test('the actual production external Web starts with an absent derived key file and cannot replace the live inline execution owner', async t => {
  const f = await fixture(t), child = await f.child(); await child.wait(row => row.type === 'ready');
  const config = JSON.parse(await readFile(f.configPath)); config.keyFile = join(f.root, 'absent-key-file'); await writeFile(f.configPath, JSON.stringify(config));
  const bytes = Buffer.from('<!doctype html><title>fictional production worker</title>'), files = {};
  for (const name of ['index.html', 'local-transcription.html', 'fusion-live.html']) { await writeFile(join(f.publicDirectory, name), bytes); files[name] = hash(bytes); }
  await writeFile(join(f.publicDirectory, 'build-manifest.json'), JSON.stringify({ files, sha256: hash(JSON.stringify(files)) }));
  const now = Date.now(), authorizationPath = join(f.directory, 'authorization.json');
  await writeFile(authorizationPath, JSON.stringify({ version: 'kdl.m024.authorization.v1', authorized: true, scope: 'kdl-team-classroom-trial', batchId: randomUUID(),
    issuedAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 3600000).toISOString(), maxCalls: 5, maxDurationMs: 25000 }));
  const certificateDirectory = resolve(process.env.KDL_M023_CERT_CONFIG, '..');
  const temporary = createServer(); temporary.listen(0, '127.0.0.1'); await once(temporary, 'listening'); const port = temporary.address().port; await new Promise(done => temporary.close(done));
  const production = { ...f.env, KDL_DEPLOYMENT_PORT: String(port), KDL_DEPLOYMENT_ORIGIN: 'https://localhost:' + port,
    KDL_DEPLOYMENT_AUTH_FILE: authorizationPath, KDL_DEPLOYMENT_CERT_FILE: join(certificateDirectory, 'server.crt'), KDL_DEPLOYMENT_KEY_FILE: join(certificateDirectory, 'server.key'), KDL_DEPLOYMENT_CA_FILE: join(certificateDirectory, 'root.crt'),
    KDL_ASR_ENABLE: '1', KDL_ASR_PROVIDER: 'aliyun', KDL_ASR_API_KEY: 'SYNTHETIC_ASR_KEY_0123456789', KDL_ASR_CLIENT_TOKEN: 'SYNTHETIC_ASR_CLIENT_TOKEN_0123456789', KDL_ASR_HOTWORDS_ENABLE: '0',
    KDL_ASR_FFMPEG: process.env.KDL_ASR_FFMPEG, KDL_ASR_FFPROBE: process.env.KDL_ASR_FFPROBE };
  const runtime = await startProduction({ ...production }); t.after(() => runtime.runtime.stop());
  assert.equal(runtime.status, 'M025_TEAM_DEPLOYMENT_READY'); assert.equal(runtime.taskExecution, 'external'); assert.equal(runtime.classification.admissionOnly, true);
  assert.equal(runtime.classification.keyConfigured, false); assert.equal(f.ledger().length, 0);
  await assert.rejects(startProduction({ ...production, KDL_TASK_EXECUTION: 'inline' }), /TASK_EXECUTOR_BUSY/);
  await runtime.runtime.stop(); f.short(); await until(() => f.evidence.read('alice', 'capture-a').status === 'complete'); await child.stop();
});

test('lease rejects a public directory and graceful empty drain releases exclusion after resources close', async t => {
  const f = await fixture(t); await assert.rejects(acquireBackgroundLease({ directory: f.directory, publicDirectory: f.directory }), /PATH_ISOLATION/);
  const lease = await acquireBackgroundLease({ directory: f.directory }); const order = [];
  const worker = startBackgroundWorker({ lease, controllers: [{ start() {}, async drainQueued() {}, stopClaiming() { order.push('stop'); }, async idle() { order.push('idle'); } }], close() { assert.equal(lease.held, true); order.push('close'); } });
  assert.deepEqual(await worker.stop({ timeoutMs: 1000 }), { state: 'stopped' }); await worker.finished; assert.deepEqual(order, ['stop', 'idle', 'close']); assert.equal(lease.held, false);
});

const schedulerClockFlush = async () => { for (let index = 0; index < 12; index++) await Promise.resolve(); };
function schedulerLease() {
  let held = true, releases = 0;
  return { path: 'fictional-scheduler-only', get held() { return held; }, get releases() { return releases; }, release() { held = false; releases++; } };
}

test('background scheduling gives an overlong synchronous poll the full delay after completion', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const lease = schedulerLease(); let polls = 0;
  const worker = startBackgroundWorker({ lease, pollMs: 250, controllers: [{ start() {}, stopClaiming() {}, async idle() {},
    async drainQueued() { polls++; if (polls === 1) t.mock.timers.tick(1001); } }], close() {} });
  try {
    await worker.activated; await schedulerClockFlush(); assert.equal(polls, 1);
    t.mock.timers.tick(249); await schedulerClockFlush(); assert.equal(polls, 1, 'an overdue fixed interval must not catch up before the full post-completion delay');
    t.mock.timers.tick(1); await schedulerClockFlush(); assert.equal(polls, 2);
    await worker.stop(); await worker.finished; assert.equal(lease.releases, 1);
    t.mock.timers.tick(5000); await schedulerClockFlush(); assert.equal(polls, 2);
  } finally { await worker.stop(); t.mock.timers.reset(); }
});

test('background scheduling does not overlap a pending drain or rearm after an in-flight stop', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const originalSetInterval = globalThis.setInterval, originalClearInterval = globalThis.clearInterval, heldIntervals = new Set();
  globalThis.setInterval = (callback, delay, ...args) => { const timer = originalSetInterval(callback, delay, ...args); heldIntervals.add(timer); return timer; };
  globalThis.clearInterval = timer => { heldIntervals.delete(timer); return originalClearInterval(timer); };
  const lease = schedulerLease(), first = Promise.withResolvers(), second = Promise.withResolvers(); let polls = 0, active = 0, maximum = 0, closed = false;
  const worker = startBackgroundWorker({ lease, pollMs: 250, controllers: [{ start() {}, stopClaiming() {}, async idle() { await second.promise; },
    async drainQueued() { polls++; active++; maximum = Math.max(maximum, active); await (polls === 1 ? first.promise : second.promise); active--; } }], close() { closed = true; } });
  try {
    await worker.activated; assert.equal(heldIntervals.size, 1, 'a pending drain retains a process-lifetime handle');
    t.mock.timers.tick(5001); await schedulerClockFlush(); assert.equal(polls, 1); assert.equal(maximum, 1); assert.equal(heldIntervals.size, 1, 'keepalive ticks never dispatch another poll or expire authority');
    first.resolve(); await schedulerClockFlush(); t.mock.timers.tick(249); await schedulerClockFlush(); assert.equal(polls, 1);
    assert.equal(heldIntervals.size, 0, 'the next referenced timeout keeps the worker alive between settled rounds');
    t.mock.timers.tick(1); await schedulerClockFlush(); assert.equal(polls, 2); assert.equal(maximum, 1);
    const stopping = worker.stop(); assert.equal(worker.state, 'draining'); assert.equal(closed, false); assert.equal(lease.held, true);
    t.mock.timers.tick(5001); await schedulerClockFlush(); assert.equal(polls, 2); assert.equal(lease.held, true);
    second.resolve(); await stopping; await worker.finished; assert.equal(closed, true); assert.equal(lease.releases, 1); assert.equal(heldIntervals.size, 0);
    t.mock.timers.tick(5000); await schedulerClockFlush(); assert.equal(polls, 2);
  } finally { first.resolve(); second.resolve(); await worker.stop(); globalThis.setInterval = originalSetInterval; globalThis.clearInterval = originalClearInterval; t.mock.timers.reset(); }
});

test('background scheduling waits for a rejected round siblings and delays its next attempt', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const lease = schedulerLease(), sibling = Promise.withResolvers(), errors = []; let attempts = 0, siblings = 0;
  const worker = startBackgroundWorker({ lease, pollMs: 250, onError: error => errors.push(error.message), controllers: [
    { start() {}, stopClaiming() {}, async idle() {}, async drainQueued() { if (++attempts === 1) throw Error('FICTIONAL_SCHEDULER_REJECTION'); } },
    { start() {}, stopClaiming() {}, async idle() {}, async drainQueued() { if (++siblings === 1) await sibling.promise; } },
  ], close() {} });
  try {
    await worker.activated; t.mock.timers.tick(5001); await schedulerClockFlush(); assert.equal(attempts, 1); assert.equal(siblings, 1); assert.deepEqual(errors, []);
    sibling.resolve(); await schedulerClockFlush(); assert.deepEqual(errors, ['FICTIONAL_SCHEDULER_REJECTION']);
    t.mock.timers.tick(249); await schedulerClockFlush(); assert.equal(attempts, 1);
    t.mock.timers.tick(1); await schedulerClockFlush(); assert.equal(attempts, 2); assert.equal(siblings, 2);
    await worker.stop(); await worker.finished; t.mock.timers.tick(5000); await schedulerClockFlush(); assert.equal(attempts, 2); assert.equal(lease.releases, 1);
  } finally { sibling.resolve(); await worker.stop(); t.mock.timers.reset(); }
});

test('background scheduling stopped before deferred activation never starts or polls a controller', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const lease = schedulerLease(); let starts = 0, polls = 0;
  const worker = startBackgroundWorker({ lease, controllers: [{ start() { starts++; }, async drainQueued() { polls++; }, stopClaiming() {}, async idle() {} }], close() {} });
  try {
    await worker.stop(); await worker.activated; await worker.finished; t.mock.timers.tick(5000); await schedulerClockFlush();
    assert.equal(starts, 0); assert.equal(polls, 0); assert.equal(lease.releases, 1);
  } finally { await worker.stop(); t.mock.timers.reset(); }
});

test('unwritable control metadata prevents activation and releases the lease without any request or reservation', async t => {
  const f = await fixture(t); let calls = 0;
  await assert.rejects(startCollectionWorker({ ...f.env }, { runtimeOptions: {
    createClassifier() { unlinkSync(join(f.directory, 'collection-worker-control.json')); mkdirSync(join(f.directory, 'collection-worker-control.json'));
      return { available: true, async classify() { calls++; return { units: [] }; } }; },
    createAdvisor() { return { available: true, async generateClassroomGuidance() { calls++; }, async generateInterviewFollowup() { calls++; } }; },
  } }));
  assert.equal(calls, 0); assert.equal(f.ledger().length, 0); const lease = await acquireBackgroundLease({ directory: f.directory }); lease.release();
});

test('an activation exception after the first controller dispatch drains its late result before releasing exclusion', async t => {
  const f = await fixture(t), lease = await acquireBackgroundLease({ directory: f.directory }); let release, closed = false;
  const late = new Promise(done => { release = done; });
  const worker = startBackgroundWorker({ lease, controllers: [
    { start() {}, async drainQueued() {}, stopClaiming() {}, async idle() { await late; } },
    { start() { throw Error('FICTIONAL_SECOND_CONTROLLER_START_FAILURE'); }, async drainQueued() {}, stopClaiming() {}, async idle() {} },
  ], close() { closed = true; } });
  await assert.rejects(worker.activated, /SECOND_CONTROLLER_START_FAILURE/);
  assert.deepEqual(await worker.stop({ timeoutMs: 5 }), { state: 'draining_timeout' }); assert.equal(closed, false);
  await assert.rejects(acquireBackgroundLease({ directory: f.directory }), /TASK_EXECUTOR_BUSY/);
  release(); await worker.finished; assert.equal(closed, true); assert.equal(lease.held, false);
});

test('two real stop CLIs survive a Windows deny-delete reader and preserve one in-flight reservation and settlement', { skip: process.platform !== 'win32' && 'Requires the actual Windows deny-delete file-sharing boundary' }, async t => {
  const f = await fixture(t), child = await f.child('hold'); await child.wait(row => row.type === 'ready'); f.short(); await child.wait(row => row.type === 'sent');
  const path = join(f.directory, 'collection-worker-stop.json');
  await writeFile(path, JSON.stringify({ protocol: 'kdl.collection-worker-control.v1', instanceId: randomUUID(), pid: child.child.pid }));
  const releaseFile = await denyWindowsReplacement(t, path);
  let completed = 0;
  const requests = [1, 2].map(() => executeFile(process.execPath, [resolve('scripts/start-collection-worker.mjs'), '--stop'], { windowsHide: true, env: { ...process.env, ...f.env } }).then(value => { completed++; return value; }));
  const temporaries = () => readdir(f.directory).then(names => names.filter(name => name.startsWith('collection-worker-stop.json.')));
  await until(async () => (await temporaries()).length === 2);
  // Exercise an actual refusal interval, rather than releasing the handle as
  // soon as a temporary file first appears before its initial rename attempt.
  await new Promise(done => setTimeout(done, 100)); assert.equal(completed, 0); assert.equal((await temporaries()).length, 2);
  await releaseFile();
  for (const value of await Promise.all(requests)) assert.equal(JSON.parse(value.stdout.trim()).status, 'COLLECTION_WORKER_STOP_REQUESTED');
  await child.wait(row => row.type === 'state' && row.state === 'draining');
  assert.equal(child.child.exitCode, null); await assert.rejects(acquireBackgroundLease({ directory: f.directory }), /TASK_EXECUTOR_BUSY/);
  child.send({ type: 'release' }); await child.wait(row => row.type === 'settled');
  assert.equal(child.events.filter(row => row.type === 'sent').length, 1); const rows = f.ledger().filter(row => row.provider === 'deepseek');
  assert.equal(rows.length, 1); assert.equal(rows[0].status, 'response_received'); assert.equal((await temporaries()).length, 0);
});

test('permanent Windows replacement refusal stops after one second with one retained temporary and no task dispatch', { skip: process.platform !== 'win32' && 'Requires the actual Windows deny-delete file-sharing boundary' }, async t => {
  const f = await fixture(t), path = join(f.directory, 'collection-worker-stop.json'), instanceId = randomUUID();
  await writeFile(path, JSON.stringify({ protocol: 'kdl.collection-worker-control.v1', instanceId: randomUUID(), pid: process.pid }));
  await writeFile(join(f.directory, 'collection-worker-control.json'), JSON.stringify({ protocol: 'kdl.collection-worker-control.v1', instanceId, pid: process.pid, state: 'running' }));
  const release = await denyWindowsReplacement(t, path), started = performance.now();
  await assert.rejects(requestCollectionWorkerStop(f.env), error => error.code === 'EPERM' || error.code === 'EACCES' || error.code === 'EBUSY');
  const elapsed = performance.now() - started; assert.ok(elapsed >= 900 && elapsed < 3000, String(elapsed));
  assert.equal((await readdir(f.directory)).filter(name => name.startsWith('collection-worker-stop.json.')).length, 1);
  assert.equal(f.ledger().length, 0); await release();
});
