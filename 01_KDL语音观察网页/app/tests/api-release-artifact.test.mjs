import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createHash, randomUUID } from 'node:crypto';
import { access, copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { verifyApiRelease } from '../scripts/build-api-release.mjs';
import { verifyCollectionWorker } from '../scripts/build-collection-worker.mjs';
import { verifyRuntimeRelease } from '../backend/core/release-integrity.mjs';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openSharedMaterialStore } from '../backend/m028-shared-store.mjs';
import { rehearsalCertificate } from '../scripts/m023-certificate.mjs';
import { openWriterMaintenance } from '../backend/core/writer-maintenance.mjs';
import { streamFixture } from './fixtures/interview-stream-server.mjs';
import { pcmWaveBytes } from '../contracts/interview-stream-contracts.js';
import { pathToFileURL } from 'node:url';
import { checkInterviewStreamRollback } from '../scripts/check-interview-stream-rollback.mjs';

const execute = promisify(execFile), hash = bytes => createHash('sha256').update(bytes).digest('hex');
let apiManifest, workerManifest, certConfig;
before(async () => {
  apiManifest = await verifyApiRelease(); workerManifest = await verifyCollectionWorker();
  if (process.env.KDL_M023_CERT_CONFIG) certConfig = process.env.KDL_M023_CERT_CONFIG;
  else {
    assert.equal(process.platform, 'win32', 'Supply isolated KDL_M023_CERT_CONFIG outside Windows.');
    const result = await execute(process.env.KDL_TEST_POWERSHELL || 'pwsh.exe', ['-NoProfile', '-File', resolve('scripts/prepare-m023-certificate.ps1')],
      { windowsHide: true, timeout: 30000 }); certConfig = JSON.parse(result.stdout.trim()).configPath;
  }
  await rehearsalCertificate(certConfig);
});
async function copyPackage(manifest, sourceDirectory, targetDirectory) {
  const root = join(targetDirectory, manifest.release);
  for (const name of [...Object.keys(manifest.files), 'release-manifest.json']) {
    const target = join(root, name); await mkdir(dirname(target), { recursive: true }); await copyFile(join(sourceDirectory, manifest.release, name), target);
  }
  const metadata = await readFile(join(root, 'release-manifest.json'));
  const ref = { releaseHome: targetDirectory, releaseId: manifest.release.slice('releases/'.length), manifestSha256: hash(metadata) };
  return { root, ref };
}
async function copies() {
  const root = await mkdtemp(join(tmpdir(), 'kdl-5-api-package-fictional-'));
  const api = await copyPackage(apiManifest, resolve('dist-collection-api'), join(root, 'api'));
  const worker = await copyPackage(workerManifest, resolve('dist-collection-worker'), join(root, 'worker'));
  return { root, api, worker };
}
async function runChild(t, program, args, environment = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^KDL_|API_KEY|TOKEN|SECRET|PASSWORD/i.test(key)));
  const child = spawn(process.execPath, [program, ...args], { cwd: dirname(program), env: { ...env, ...environment }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null && !child.signalCode) child.kill(); });
  let output = ''; child.stdout.on('data', bytes => { output += bytes; }); child.stderr.on('data', bytes => { output += bytes; });
  const result = await Promise.race([once(child, 'close').then(([code, signal]) => ({ code, signal })),
    new Promise((_, reject) => { const timer = setTimeout(() => { child.kill(); reject(Error('ISOLATED_API_RELEASE_TIMEOUT:' + output)); }, 60000); timer.unref(); })]);
  assert.equal(result.code, 0, output); return output;
}

test('the API package copies a complete matching core/Nitro/public layout with no private state or dev modules', async () => {
  const f = await copies(); await verifyRuntimeRelease({ ...f.api.ref, role: 'api' }); await verifyRuntimeRelease({ ...f.worker.ref, role: 'worker' });
  for (const root of [f.api.root, f.worker.root]) for (const name of ['node_modules', '.env', 'team-members.json', 'online-classrooms.sqlite', 'authorization.json'])
    await assert.rejects(access(join(root, name)), { code: 'ENOENT' });
  assert.equal(apiManifest.frontendManifestSha256, apiManifest.files['public/frontend-stage.json']);
  assert.equal(apiManifest.nitroManifestSha256, apiManifest.files['dist-classroom-nitro/build-manifest.json']);
  assert.equal(apiManifest.coreSourceInputsHash, workerManifest.coreSourceInputsHash);
  assert.ok(apiManifest.runtimeFiles.includes('scripts/collection-maintenance.mjs'));
  assert.ok(apiManifest.runtimeFiles.includes('backend/core/writer-maintenance.mjs'));
  assert.ok(apiManifest.runtimeFiles.includes('backend/core/asr-first-text-ack.mjs'));
  assert.ok(apiManifest.runtimeFiles.includes('backend/core/collection-consistent-backup.mjs'));
});

test('a copied package starts real production HTTPS, six Nitro capabilities and its independent worker outside the workspace', async t => {
  const f = await copies(), stateDirectory = join(f.root, 'fictional-private'); await mkdir(stateDirectory);
  const admin = changeMember(stateDirectory, 'create', 'admin'), member = changeMember(stateDirectory, 'create', 'alice'), outsider = changeMember(stateDirectory, 'create', 'bob'), members = openMembers(stateDirectory);
  const online = openOnlineClassroomStore({ directory: stateDirectory, members }); online.initializeAdmin('admin');
  const command = (actor, command, payload) => online.execute(actor, { operationId: randomUUID(), expectedRevision: online.workspace(actor).revision, command, payload }).result;
  const roster = command('admin', 'saveRoster', { schoolName: '虚构发布校', className: '虚构发布班', students: [{ name: '虚构甲', number: 1 }] });
  const classroom = command('admin', 'createClass', { title: '虚构封存包课堂', rosterId: roster.id, studentIds: roster.students.map(row => row.id),
    indicatorIds: ['U001'], visibility: 'public', plannedStartAt: new Date().toISOString(), plannedEndAt: new Date(Date.now() + 3600000).toISOString() });
  command('alice', 'joinClass', { classId: classroom.id });
  command('alice', 'claimStudents', { classId: classroom.id, studentIds: classroom.students.map(row => row.id) });
  command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'fictional-release-local' });
  const materialId = 'fictional-release-capture', audio = Buffer.from('fictional original release audio bytes');
  command('alice', 'beginCapture', { classId: classroom.id, captureId: materialId, deviceId: 'fictional-release-device', studentIds: classroom.students.map(row => row.id) });
  command('alice', 'finishCapture', { classId: classroom.id, captureId: materialId, deviceId: 'fictional-release-device' });
  const materials = openSharedMaterialStore({ directory: stateDirectory, onlineClassrooms: online });
  materials.registerSource('alice', materialId, { classId: classroom.id, deviceId: 'fictional-release-device', source: { localSessionId: 'fictional-release-local',
    draftId: 'fictional-release-draft', attemptId: 'fictional-release-attempt', finalizeId: 'fictional-release-final', sequence: 1,
    capturedAt: new Date().toISOString(), durationMs: 3000, audio: { byteLength: audio.length, sha256: hash(audio), mimeType: 'audio/webm' } } });
  materials.putAudio('alice', materialId, audio, 'audio/webm'); materials.putTranscript('alice', materialId, { text: '虚构甲提醒同伴回追。', textSource: 'asr' });
  materials.close(); online.close(); assert.ok(admin.token && member.token && outsider.token);
  const now = Date.now(), approvalRef = 'fictional-independent-api-release', budgetPath = join(f.root, 'fictional-budget.sqlite');
  const authorizationPath = join(f.root, 'fictional-model-authorization.json'), activationPath = join(f.root, 'fictional-activation.json');
  const authorization = JSON.stringify({ schema: 'kdl.fusion.live-authorization.v1', authorized: true, dataClass: 'fictional', approvalRef, maxCalls: 10, maxUsd: 1,
    notBefore: (now - 20000) / 1000, expiresAt: (now - 10000) / 1000 });
  await writeFile(authorizationPath, authorization); await writeFile(activationPath, JSON.stringify({ schema: 'kdl.m028.analysis-activation.v2', authorized: true, approvalRef,
    authorizationSha256: hash(authorization), databasePath: budgetPath, notBefore: now - 1000, expiresAt: now + 3600000, provider: 'deepseek', model: 'deepseek-flash',
    scope: 'online-analysis', tasks: ['shared_evidence_classification', 'classroom_guidance', 'interview_followup'] }));
  const ledger = new DatabaseSync(budgetPath); ledger.exec(`CREATE TABLE fusion_live_calls(approval_ref TEXT NOT NULL,event_id TEXT NOT NULL,provider TEXT NOT NULL,request_hash TEXT NOT NULL,reserved_usd REAL NOT NULL,status TEXT NOT NULL,result BLOB,created_at INTEGER NOT NULL,PRIMARY KEY(approval_ref,event_id,provider));`); ledger.close();
  const configPath = join(f.root, 'fictional-classification.json'), workerConfigPath = join(f.root, 'fictional-worker-classification.json');
  const classification = { databasePath: budgetPath, authorizationPath, activationPath, approvalRef, model: 'deepseek-flash' };
  await writeFile(configPath, JSON.stringify({ ...classification, keyFile: join(f.root, 'absent-derived-key-file') }));
  await writeFile(workerConfigPath, JSON.stringify(classification));
  const asrAuthorizationPath = join(stateDirectory, 'authorization.json');
  await writeFile(asrAuthorizationPath, JSON.stringify({ version: 'kdl.m024.authorization.v1', authorized: true, scope: 'kdl-team-classroom-trial', batchId: randomUUID(),
    issuedAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 3600000).toISOString(), maxCalls: 5, maxDurationMs: 25000 }));
  const temporary = createServer(); temporary.listen(0, '127.0.0.1'); await once(temporary, 'listening'); const port = temporary.address().port; await new Promise(done => temporary.close(done));
  const origin = 'https://localhost:' + port, binding = { origin, stateDirectory, budgetPath }, pointerPath = join(f.root, 'active.json');
  const writerInventory = { stateDirectory, budgetPath, authorizationPath, activationPath };
  const writeControl = openWriterMaintenance({ inventory: writerInventory, dataNamespace: 'fictional-copied-api-worker', origin }); writeControl.close();
  const pointer = { schema: 'kdl.managed-release.active.v1', api: f.api.ref, worker: f.worker.ref, releaseId: '20261018010101000-' + randomUUID(),
    applicationManifestSha256: hash('fictional verified capsule'), generation: 1, operationId: randomUUID(), selection: 'SELECTED', binding };
  const pointerBytes = Buffer.from(JSON.stringify(pointer, null, 2) + '\n'); await writeFile(pointerPath, pointerBytes);
  const certificateDirectory = dirname(certConfig), env = { KDL_DEPLOYMENT_MODE: 'controlled-production', KDL_TASK_EXECUTION: 'external', KDL_TEAM_MODE: '1', KDL_ONLINE_CLASSROOMS: '1',
    KDL_CLASSROOM_NITRO: '1', KDL_SHARED_CLASSIFICATION: '1', KDL_DEPLOYMENT_ORIGIN: origin, KDL_DEPLOYMENT_PORT: String(port), KDL_DEPLOYMENT_STATE_DIR: stateDirectory,
    KDL_DEPLOYMENT_AUTH_FILE: asrAuthorizationPath, KDL_DEPLOYMENT_CERT_FILE: join(certificateDirectory, 'server.crt'), KDL_DEPLOYMENT_KEY_FILE: join(certificateDirectory, 'server.key'),
    KDL_DEPLOYMENT_CA_FILE: join(certificateDirectory, 'root.crt'), KDL_SHARED_CLASSIFICATION_CONFIG: configPath,
    KDL_ASR_DURABLE: '1', KDL_ASR_ENABLE: '1', KDL_ASR_PROVIDER: 'aliyun', KDL_ASR_API_KEY: 'SYNTHETIC_RELEASE_ASR_KEY_0123456789', KDL_ASR_CLIENT_TOKEN: 'SYNTHETIC_RELEASE_ASR_TOKEN_0123456789',
    KDL_ASR_HOTWORDS_ENABLE: '0', KDL_ASR_FFMPEG: process.env.KDL_ASR_FFMPEG, KDL_ASR_FFPROBE: process.env.KDL_ASR_FFPROBE };
  assert.ok(env.KDL_ASR_FFMPEG && env.KDL_ASR_FFPROBE, 'Supply the isolated test decoder executable paths.');
  const childPath = join(f.root, 'fictional-child.mjs'), settingsPath = join(f.root, 'fictional-child-input.json');
  await copyFile(resolve('tests/fixtures/managed-api-child.mjs'), childPath);
  await writeFile(settingsPath, JSON.stringify({ apiRoot: f.api.root, workerRoot: f.worker.root, pointerPath, pointerSha256: hash(pointerBytes), env,
    workerConfigPath, budgetPath, caPath: join(certificateDirectory, 'root.crt'), classId: classroom.id, memberToken: member.token,
    outsiderToken: outsider.token, materialId, audioBase64: audio.toString('base64') }));
  const output = await runChild(t, childPath, [settingsPath]);
  const proof = output.split(/\r?\n/).map(line => { try { return JSON.parse(line); } catch { return null; } }).find(row => row?.status === 'ISOLATED_MANAGED_RELEASE_RUNTIME_PASSED');
  assert.ok(proof, output); assert.equal(proof.providerCalls, 0); assert.equal(proof.ledgerCalls, 0); assert.equal(proof.copiedCodeOnly, true);
  assert.notEqual(proof.worker.pid, proof.pid); assert.equal(proof.worker.liveReceipt.pid, proof.worker.pid);
  assert.equal(proof.worker.settled, true); assert.equal(proof.worker.networkCalls, 0); assert.equal(proof.worker.providerCalls, 0); assert.equal(proof.worker.ledgerCalls, 0);
  assert.deepEqual(proof.capabilities, ['classroom', 'shared-materials', 'interviews', 'evidence', 'guidance', 'asr', 'tgmd']);
  const writerAfter = openWriterMaintenance({ inventory: writerInventory, dataNamespace: 'fictional-copied-api-worker', origin });
  try {
    const roster = writerAfter.status().participants;
    assert.deepEqual(roster.map(row => row.kind).sort(), ['background-worker', 'https-host']);
    assert.ok(roster.every(row => row.status === 'stopped'), 'Both copied process entrypoints must confirm actual resource closure.');
    await assert.rejects(writerAfter.freeze({ operationId: 'external-budget-remains-unproven' }), { code: 'UNVERIFIED_EXTERNAL_BUDGET_WRITERS' });
  } finally { writerAfter.close(); }
  t.diagnostic(JSON.stringify({ preservedFictionalRoot: f.root, ...proof }));
});

test('non-core package tampering is rejected before the copied host entry can run', async () => {
  const f = await copies(); await writeFile(join(f.api.root, 'backend/m028-classification-runtime.mjs'), 'throw Error("TAMPERED_HOST_IMPORT");\n');
  await assert.rejects(verifyRuntimeRelease({ ...f.api.ref, role: 'api' }), /RELEASE_FILE_CHANGED/);
});

test('compatible rollback package reads canonical audio and first text with provider execution disabled', async t => {
  const fixture = streamFixture(t, false);
  for (let sequence=1;sequence<=3;sequence++) fixture.store.stream.append(fixture.binding,fixture.block(sequence));
  fixture.store.stream.seal(fixture.binding,fixture.seal(3));
  fixture.exec('addManualTurn',{turnId:'rollback-original',text:'虚构原始文字',speakerLabel:'unknown',chunkIds:[],audio:null});
  fixture.store.close();
  const f=await copies(),{openInterviewStore}=await import(pathToFileURL(join(f.api.root,'backend/core/interview-store.mjs')).href);
  const recovered=openInterviewStore({directory:fixture.directory,onlineClassrooms:fixture.online,executionRole:'enqueue-only'});
  try {
    const view=recovered.interview('alice',fixture.binding.classId,'interview-a');
    assert.equal(view.turns[0].manualOriginal.text,'虚构原始文字');
    assert.deepEqual(recovered.audio('alice',fixture.binding.classId,'interview-a','block-2').bytes,Buffer.from(pcmWaveBytes(fixture.block(2).pcm)));
    const stream=recovered.stream.exportAudio(fixture.binding,'segment-a',0,9600);
    const bytes=[];for await(const part of stream.bytes)bytes.push(part);
    assert.deepEqual(Buffer.concat(bytes),Buffer.from(pcmWaveBytes(Buffer.concat([1,2,3].map(sequence=>Buffer.from(fixture.block(sequence).pcm))))));
    assert.equal(recovered.stream.state(fixture.binding).available,false);assert.equal(fixture.calls.length,0);
    const reference=JSON.parse(await readFile(resolve('dist-application/build-manifest.json'),'utf8'));
    assert.equal((await checkInterviewStreamRollback(reference)).legacyFrontendAllowed,false);
  } finally { recovered.close(); }
});

test('an unlisted package file is rejected even when every listed core file remains intact', async () => {
  const f = await copies(); await writeFile(join(f.api.root, 'backend/unlisted.mjs'), 'throw Error("UNLISTED_RUNTIME");\n');
  await assert.rejects(verifyRuntimeRelease({ ...f.api.ref, role: 'api' }), /RELEASE_EXTRA_FILE/);
});
