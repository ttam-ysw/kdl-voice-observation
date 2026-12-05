// Copied to an isolated temporary directory by api-release-artifact.test.mjs.
// It may import executable code only from the two copied sealed packages.
import assert from 'node:assert/strict';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

const config = JSON.parse(await readFile(process.argv[2], 'utf8'));
const prefixes = [config.apiRoot, config.workerRoot].map(root => pathToFileURL(root + sep).href);
const modules = new Set();
registerHooks({ resolve(specifier, context, next) {
  if (!specifier.startsWith('node:') && !specifier.startsWith('.') && !specifier.startsWith('file:') && !specifier.startsWith('/')) throw Error('UNEXPECTED_RUNTIME_PACKAGE:' + specifier);
  const result = next(specifier, context);
  if (result.url.startsWith('file:')) {
    if (!prefixes.some(prefix => result.url.startsWith(prefix))) throw Error('EXECUTABLE_OUTSIDE_RELEASE:' + result.url);
    modules.add(result.url);
  }
  return result;
} });
let providerCalls = 0;
globalThis.fetch = () => { providerCalls++; throw Error('UNEXPECTED_PROVIDER_REQUEST'); };
const selection = { pointerPath: config.pointerPath, pointerSha256: config.pointerSha256 };
if (process.argv[3] === '--worker') {
  let networkCalls = 0;
  const forbidNetwork = () => { networkCalls++; throw Error('UNEXPECTED_WORKER_NETWORK'); };
  http.request = http.get = https.request = https.get = net.connect = net.createConnection = forbidNetwork;
  syncBuiltinESMExports();
  const { startManagedRelease } = await import(pathToFileURL(resolve(config.workerRoot, 'scripts/start-managed-release.mjs')).href);
  let worker;
  try {
    worker = await startManagedRelease({ ...selection, role: 'worker', env: { ...config.env,
      KDL_DEPLOYMENT_BUILD_DIR: resolve(config.apiRoot, 'public'), KDL_SHARED_CLASSIFICATION_CONFIG: config.workerConfigPath,
      KDL_SHARED_DEEPSEEK_KEY: 'SYNTHETIC_RELEASE_DERIVED_KEY_0123456789' } });
    assert.equal(worker.runtime.status, 'COLLECTION_WORKER_READY'); assert.equal(worker.liveReceipt.selection, 'RUNNING');
    assert.equal(worker.liveReceipt.pid, process.pid);
    const liveReceipt = worker.liveReceipt;
    await worker.runtime.stop({ timeoutMs: 1000 }); await worker.runtime.settled();
    assert.equal(worker.runtime.worker.state, 'stopped'); worker = undefined;
    const ledger = new DatabaseSync(config.budgetPath, { readOnly: true });
    const charges = ledger.prepare('SELECT count(*) AS count FROM fusion_live_calls').get().count; ledger.close();
    assert.equal(charges, 0); assert.equal(providerCalls, 0); assert.equal(networkCalls, 0);
    console.log(JSON.stringify({ status: 'ISOLATED_MANAGED_WORKER_PROCESS_PASSED', pid: process.pid, liveReceipt,
      state: 'stopped', settled: true, moduleCount: modules.size, copiedCodeOnly: true, providerCalls, networkCalls, ledgerCalls: charges }));
  } finally { if (worker) { await worker.runtime.stop(); await worker.runtime.settled(); } }
} else {
const { startManagedRelease } = await import(pathToFileURL(resolve(config.apiRoot, 'scripts/start-managed-release.mjs')).href);
const ca = await readFile(config.caPath), origin = new URL(config.env.KDL_DEPLOYMENT_ORIGIN);
async function request(path, { method = 'GET', body, authenticated = false, token = config.memberToken, headers = {} } = {}) {
  const bytes = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  return new Promise((yes, no) => {
    const req = https.request({ hostname: '127.0.0.1', port: Number(origin.port), servername: 'localhost', path, method, ca, agent: false,
      headers: { host: origin.host, origin: origin.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1',
        ...(authenticated ? { cookie: 'kdl_team=' + token } : {}),
        ...(bytes ? { 'content-type': 'application/json', 'content-length': bytes.length } : {}), ...headers } }, res => {
      const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('error', no); res.on('end', () => {
        const bytes = Buffer.concat(chunks), text = bytes.toString('utf8'); let value; try { value = JSON.parse(text); } catch {}
        yes({ status: res.statusCode, headers: res.headers, bytes, text, value });
      });
    }); req.on('error', no); req.setTimeout(8000, () => req.destroy(Error('FICTIONAL_RELEASE_HTTPS_TIMEOUT'))); req.end(bytes);
  });
}
let api, workerChild;
try {
  const checked = await startManagedRelease({ ...selection, role: 'api', check: true, env: {} });
  assert.equal(checked.status, 'MANAGED_RELEASE_VERIFIED'); assert.equal(checked.liveReceipt, undefined);
  api = await startManagedRelease({ ...selection, role: 'api', env: config.env });
  assert.equal(api.runtime.runtime.inner.manager.durable, true);
  assert.equal(api.runtime.runtime.inner.manager.drainStatus().accepting, true);
  assert.equal(api.liveReceipt.selection, 'RUNNING'); assert.equal(api.runtime.taskExecution, 'external');
  assert.equal(api.runtime.classification.keyConfigured, false); assert.equal(api.runtime.classification.admissionOnly, true);
  const { loadClassroomNitro } = await import(pathToFileURL(resolve(config.apiRoot, 'backend/nitro/load-classroom-nitro.mjs')).href);
  const nitro = await loadClassroomNitro(); assert.deepEqual(nitro.capabilities, ['classroom', 'shared-materials', 'interviews', 'evidence', 'guidance', 'asr', 'tgmd']);
  const routes = {};
  for (const path of ['/healthz', '/readyz', '/', '/app/', '/app/tgmd', '/app/management', '/app/classes/' + config.classId + '/materials']) {
    const response = await request(path); assert.equal(response.status, 200, path + ': ' + response.text); routes[path] = response.status;
    assert.equal(response.headers['x-frame-options'], 'DENY');
  }
  for (const [capability, path] of [
    ['classroom', '/api/online/workspace'], ['shared-materials', '/api/online/classes/' + config.classId + '/materials'],
    ['interviews', '/api/online/interviews?classId=' + config.classId], ['evidence', '/api/online/classes/' + config.classId + '/evidence'],
    ['guidance', '/api/online/guidance?classId=' + config.classId],
    ['tgmd', '/api/tgmd/workspace'],
  ]) { const response = await request(path, { authenticated: true }); assert.equal(response.status, 200, capability + ': ' + response.text); routes[capability] = response.status; }
  // Exercise the copied TGMD module through the actual packaged HTTPS/Nitro
  // boundary. These are isolated fictional records; no task/provider is used.
  const session = await request('/api/online/session', { authenticated: true });
  assert.equal(session.status, 200); assert.equal(typeof session.value.csrfToken, 'string');
  const tgmdInitial = await request('/api/tgmd/workspace', { authenticated: true });
  assert.equal(tgmdInitial.value.protocol, 'kdl.tgmd.v1'); assert.equal(tgmdInitial.value.revision, 0);
  const originalClassroom = await request('/api/online/workspace', { authenticated: true });
  const tgmdCommand = { operationId: 'fictional-release-tgmd-' + randomUUID(), expectedRevision: 0, command: 'saveRoster', payload: {
    roster: { id: 'tgmd-roster-release-' + randomUUID(), ownerId: session.value.member.id, version: 0, schoolName: '虚构发布学校', className: '虚构发布测评班', archived: false,
      students: [{ id: 'tgmd-student-release-' + randomUUID(), name: '虚构发布测评学生', number: '001', sex: 'unknown', birthDate: '' }] },
  } };
  const tgmdOptions = { method: 'POST', authenticated: true, body: tgmdCommand, headers: { 'x-csrf-token': session.value.csrfToken } };
  const tgmdSaved = await request('/api/tgmd/commands', tgmdOptions);
  assert.equal(tgmdSaved.status, 200); assert.equal(tgmdSaved.value.operationId, tgmdCommand.operationId);
  assert.equal(tgmdSaved.value.workspace.revision, 1); assert.equal(tgmdSaved.value.workspace.rosters[0].students[0].number, '001');
  const tgmdConfirmed = await request('/api/tgmd/commands/reconcile', tgmdOptions);
  assert.equal(tgmdConfirmed.status, 200); assert.equal(tgmdConfirmed.value.status, 'confirmed');
  assert.deepEqual(tgmdConfirmed.value.workspace, tgmdSaved.value.workspace);
  const tgmdReplay = await request('/api/tgmd/commands', tgmdOptions); assert.deepEqual(tgmdReplay.value, tgmdSaved.value);
  const outsiderTgmd = await request('/api/tgmd/workspace', { authenticated: true, token: config.outsiderToken });
  assert.equal(outsiderTgmd.status, 200); assert.equal(outsiderTgmd.value.revision, 0); assert.deepEqual(outsiderTgmd.value.rosters, []);
  const classroomAfter = await request('/api/online/workspace', { authenticated: true });
  assert.deepEqual(classroomAfter.value, originalClassroom.value, 'TGMD writes in the original database leave classroom state and revisions intact');
  routes.tgmdWrite = tgmdSaved.status; routes.tgmdReconcile = tgmdConfirmed.status; routes.tgmdReplay = tgmdReplay.status;
  const audioPath = '/api/online/materials/' + config.materialId + '/audio', expectedAudio = Buffer.from(config.audioBase64, 'base64');
  const audio = await request(audioPath, { authenticated: true }); assert.equal(audio.status, 200); assert.deepEqual(audio.bytes, expectedAudio);
  const range = await request(audioPath, { authenticated: true, headers: { range: 'bytes=2-7' } }); assert.equal(range.status, 206); assert.deepEqual(range.bytes, expectedAudio.subarray(2, 8));
  const denied = await request(audioPath, { authenticated: true, token: config.outsiderToken }); assert.equal(denied.status, 404); assert.notDeepEqual(denied.bytes, expectedAudio);
  routes.originalAudio = audio.status; routes.originalAudioRange = range.status; routes.nonMemberAudio = denied.status;
  const connected = await request('/api/m014/connect', { method: 'POST', authenticated: true,
    body: { sessionId: 'fictional-release-session', createdAt: new Date().toISOString() } });
  assert.equal(connected.status, 200); assert.equal(connected.value.ready, true); routes.asr = connected.status;
  assert.equal(api.runtime.runtime.inner.manager.stats().retainedJobs, 0);
  workerChild = spawn(process.execPath, [fileURLToPath(import.meta.url), process.argv[2], '--worker'],
    { cwd: config.workerRoot, env: process.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let workerOutput = ''; workerChild.stdout.on('data', bytes => { workerOutput += bytes; }); workerChild.stderr.on('data', bytes => { workerOutput += bytes; });
  const workerExit = await Promise.race([once(workerChild, 'close').then(([code]) => code), new Promise((_, reject) => {
    const timer = setTimeout(() => { workerChild.kill(); reject(Error('ISOLATED_WORKER_RELEASE_TIMEOUT:' + workerOutput)); }, 20000); timer.unref();
  })]);
  assert.equal(workerExit, 0, workerOutput);
  const workerProof = workerOutput.split(/\r?\n/).map(line => { try { return JSON.parse(line); } catch { return null; } })
    .find(row => row?.status === 'ISOLATED_MANAGED_WORKER_PROCESS_PASSED');
  assert.ok(workerProof, workerOutput); assert.notEqual(workerProof.pid, process.pid); assert.equal(workerProof.pid, workerChild.pid);
  assert.equal(workerProof.liveReceipt.pid, workerProof.pid); assert.equal(api.liveReceipt.pid, process.pid);
  assert.equal(workerProof.settled, true); assert.equal(workerProof.state, 'stopped'); assert.equal(workerProof.copiedCodeOnly, true);
  assert.equal(workerProof.providerCalls, 0); assert.equal(workerProof.ledgerCalls, 0); assert.equal(workerProof.networkCalls, 0);
  await api.runtime.runtime.stop(); api = undefined; workerChild = undefined;
  const ledger = new DatabaseSync(config.budgetPath, { readOnly: true });
  const charges = ledger.prepare('SELECT count(*) AS count FROM fusion_live_calls').get().count; ledger.close();
  assert.equal(charges, 0); assert.equal(providerCalls, 0);
  console.log(JSON.stringify({ status: 'ISOLATED_MANAGED_RELEASE_RUNTIME_PASSED', routes, capabilities: nitro.capabilities,
    moduleCount: modules.size, providerCalls, ledgerCalls: charges, copiedCodeOnly: true, pid: process.pid, worker: workerProof }));
} finally {
  if (workerChild && workerChild.exitCode === null && !workerChild.signalCode) workerChild.kill();
  if (api) await api.runtime.runtime.stop();
}
}
