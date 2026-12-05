import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { lstat, mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { joinCollectionWriters, openWriterMaintenance } from '../backend/core/writer-maintenance.mjs';

const origin = 'https://fictional-stop-cli.invalid';
const namespace = 'fictional-stop-cli-6d';
const app = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(app, 'scripts', 'collection-maintenance.mjs');
const rawText = 'FICTIONAL_ORIGINAL_FIRST_TEXT_DO_NOT_PRINT_6D';
const privateKey = 'FICTIONAL_PROVIDER_CREDENTIAL_DO_NOT_PRINT_6D';
const hash = value => createHash('sha256').update(value).digest('hex');

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'kdl-fictional-stop-cli-6d-'));
  const stateDirectory = join(root, 'state'); await mkdir(stateDirectory);
  const files = { text: join(stateDirectory, 'fictional-original-first-text.txt'), audio: join(stateDirectory, 'fictional-original-audio.bin'), authorization: join(stateDirectory, 'fictional-authorization.json'), budget: join(stateDirectory, 'fictional-billing.sqlite') };
  await writeFile(files.text, rawText + '\r\n'); await writeFile(files.audio, Buffer.from([0, 255, 17, 9, 128, 1]));
  await writeFile(files.authorization, JSON.stringify({ originalOperationId: 'original-paid-operation', providerKey: privateKey, maxCalls: 5, usedCalls: 1 }));
  const db = new DatabaseSync(files.budget);
  try { db.exec('CREATE TABLE charges(operation_id TEXT PRIMARY KEY,status TEXT NOT NULL,amount REAL NOT NULL)'); db.prepare('INSERT INTO charges VALUES(?,?,?)').run('original-paid-operation', 'unknown', 0.125); } finally { db.close(); }
  return { root, files, registry: { directory: join(root, 'registry'), stateDirectory, dataNamespace: namespace, origin }, inventory: { stateDirectory } };
}

async function run(f, request) {
  const requestFile = join(f.root, 'request-' + randomUUID() + '.json');
  await writeFile(requestFile, JSON.stringify(request), { mode: 0o600 });
  const env = { NODE_NO_WARNINGS: '1', KDL_CLOUD_CALLS: '0' };
  for (const name of ['SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP', 'TMPDIR']) if (process.env[name]) env[name] = process.env[name];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, '--request', requestFile], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(Error('FICTIONAL_MAINTENANCE_CLI_TIMEOUT')); }, 15000);
    child.stdout.on('data', data => { stdout += data; }); child.stderr.on('data', data => { stderr += data; });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      try {
        assert.equal(signal, null, stderr);
        assert.ok(!stdout.includes(rawText) && !stderr.includes(rawText), 'CLI must not print original first text.');
        assert.ok(!stdout.includes(privateKey) && !stderr.includes(privateKey), 'CLI must not print provider credentials.');
        const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
        const errors = stderr.trim().split(/\r?\n/).filter(Boolean);
        resolve({ code, stdout, stderr, lines: lines.map(value => JSON.parse(value)), errors: errors.map(value => JSON.parse(value)) });
      } catch (error) { reject(error); }
    });
  });
}

async function tree(directory, prefix = '') {
  const entries = [];
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const name = prefix + item.name, file = join(directory, item.name);
    if (item.isDirectory()) entries.push(...await tree(file, name + '/'));
    else entries.push([name, hash(await readFile(file))]);
  }
  return entries.sort((a, b) => a[0].localeCompare(b[0]));
}

async function originalState(f) {
  const db = new DatabaseSync(f.files.budget, { readOnly: true });
  try { assert.deepEqual({ ...db.prepare('SELECT * FROM charges').get() }, { operation_id: 'original-paid-operation', status: 'unknown', amount: 0.125 }); }
  finally { db.close(); }
  return tree(f.inventory.stateDirectory);
}

async function businessBytes(f) {
  return Object.fromEntries(await Promise.all(Object.entries(f.files).map(async ([name, file]) => [name, hash(await readFile(file))])));
}

function initialized(f) {
  const maintenance = openWriterMaintenance({ inventory: f.inventory, dataNamespace: namespace, origin });
  const participant = joinCollectionWriters(f.inventory.stateDirectory, 'fictional-cli-original-owner');
  participant.stopped(); maintenance.close(); return participant.id;
}

function stopRequest(f, action, operationId = 'original-stop-operation') {
  return { action, registry: f.registry, inventory: f.inventory, dataNamespace: namespace, origin, operationId };
}

function stopReport(result, expectedStatus = 'STOP_VERIFICATION_BLOCKED') {
  assert.equal(result.lines.length, 1, result.stderr); const report = result.lines[0];
  assert.equal(report.schema, 'kdl.collection.stop-verification.v1'); assert.equal(report.status, expectedStatus);
  assert.equal(report.scope, 'enumerated-inventory-only'); assert.equal(report.wholeSystemConsistency, false);
  assert.equal(report.productionSelected, false); assert.equal(report.automaticRetry, false);
  assert.equal(report.liveAuthority, false); assert.equal(report.liveProofHeld, false); assert.equal(report.inspectionOnly, true);
  assert.equal(report.remoteContinuingQuiescence, false);
  assert.ok(Array.isArray(report.participants));
  for (const participant of report.participants) {
    assert.equal(typeof participant.participantId, 'string'); assert.ok(Array.isArray(participant.codes)); assert.ok(Array.isArray(participant.nextActions));
  }
  return report;
}

const offline = { id: 'original-offline-device', kind: 'offline-device', protocol: 'unmanaged', origin, profileId: 'original-browser-profile' };
async function enroll(f, participant = offline, operationId = 'original-enrollment') {
  const result = await run(f, { action: 'inventory-enroll', registry: f.registry, operationId, participant });
  assert.equal(result.code, 0, result.stderr); assert.equal(result.lines[0].status, 'WRITER_INVENTORY_ENROLLED'); return result;
}

test('real maintenance CLI preserves old status fields and exposes original offline identity and review binding', async () => {
  const f = await fixture(), before = await originalState(f);
  const first = await enroll(f); const replay = await enroll(f);
  assert.deepEqual(replay.lines, first.lines);
  const status = await run(f, { action: 'inventory-status', registry: f.registry });
  assert.equal(status.code, 0, status.stderr); assert.equal(status.lines.length, 1);
  assert.equal(status.lines[0].status, 'WRITER_INVENTORY_STATUS');
  assert.equal(status.lines[0].revision, 1); assert.equal(status.lines[0].wholeSystemConsistency, false);
  assert.equal(status.lines[0].productionSelected, false); assert.deepEqual(status.lines[0].participants, [offline]);
  const reviewed = await run(f, { action: 'inventory-review', registry: f.registry, operationId: 'original-review', expectedRevision: 1 });
  assert.equal(reviewed.code, 0, reviewed.stderr); assert.equal(reviewed.lines[0].status, 'WRITER_INVENTORY_REVIEWED');
  const review = reviewed.lines[0].review;
  assert.equal(review.operationId, 'original-review'); assert.equal(review.revision, 1); assert.equal(review.epoch, 1);
  assert.match(review.rosterSha256, /^[a-f0-9]{64}$/); assert.deepEqual(review.participants, [offline]);
  assert.ok(review.unresolved.some(issue => issue.participantId === offline.id));
  assert.deepEqual(await originalState(f), before);
});

test('real CLI rejects claimed stopped, expiry and replacement identity without retiring the original offline device', async () => {
  const f = await fixture(); await enroll(f); const before = await originalState(f);
  for (const extra of [{ stopped: true }, { expired: true }, { lastSeenAt: '2000-01-01T00:00:00.000Z' }, { proof: { stopped: true } }]) {
    const result = await run(f, { action: 'inventory-enroll', registry: f.registry, operationId: 'forged-' + randomUUID(), participant: { ...offline, ...extra } });
    assert.notEqual(result.code, 0); assert.equal(result.lines.length, 0); assert.ok(result.errors[0].code.includes('INVALID'));
  }
  const replacement = await run(f, { action: 'inventory-enroll', registry: f.registry, operationId: 'replace-original', participant: { ...offline, id: 'replacement-device' } });
  assert.notEqual(replacement.code, 0); assert.equal(replacement.errors[0].code, 'WRITER_INVENTORY_PROFILE_CONFLICT');
  const status = await run(f, { action: 'inventory-status', registry: f.registry });
  assert.deepEqual(status.lines[0].participants, [offline]); assert.equal(status.lines[0].revision, 1);
  assert.deepEqual(await originalState(f), before);
});

test('stop-status on an uninitialized registry and runtime creates no control or business files', async () => {
  const f = await fixture(), before = await originalState(f);
  const result = await run(f, stopRequest(f, 'stop-status'));
  assert.notEqual(result.code, 0);
  if (result.lines.length) stopReport(result);
  else assert.equal(result.errors[0].status, 'MAINTENANCE_NOT_COMPLETE');
  assert.deepEqual(await originalState(f), before);
  await assert.rejects(lstat(f.registry.directory), { code: 'ENOENT' });
});

test('stop-status exposes each offline blocker and remains byte-for-byte read-only for existing controls', async () => {
  const f = await fixture(); await enroll(f); const ownerId = initialized(f);
  const before = await originalState(f), registryBefore = await tree(f.registry.directory);
  const result = await run(f, stopRequest(f, 'stop-status'));
  assert.equal(result.code, 2, result.stderr); const report = stopReport(result);
  const row = report.participants.find(value => value.participantId === offline.id);
  assert.ok(row); assert.equal(row.kind, offline.kind); assert.equal(row.protocol, offline.protocol);
  assert.notEqual(row.state, 'verified'); assert.ok(row.codes.length); assert.ok(row.nextActions.length);
  assert.equal(report.backend.phase, 'running'); assert.ok(report.backend.participants.some(value => value.id === ownerId && value.status === 'stopped'));
  assert.deepEqual(await originalState(f), before); assert.deepEqual(await tree(f.registry.directory), registryBefore);
});

test('real stop-verify keeps offline devices unresolved, returns the current review binding and changes no original materials or charge', async () => {
  const f = await fixture(); await enroll(f); initialized(f); const before = await businessBytes(f);
  const result = await run(f, { ...stopRequest(f, 'stop-verify'), expectedRevision: 1, timeoutMs: 100 });
  assert.equal(result.code, 2, result.stderr); const report = stopReport(result);
  assert.equal(report.operationId, 'original-stop-operation'); assert.equal(report.revision, 1); assert.ok(report.epoch >= 1);
  assert.match(report.rosterSha256, /^[a-f0-9]{64}$/); assert.equal(report.backend.phase, 'frozen');
  assert.ok(report.participants.some(value => value.participantId === offline.id && value.state !== 'verified' && value.codes.length));
  const later = await run(f, { action: 'inventory-status', registry: f.registry });
  assert.deepEqual(later.lines[0].participants, [offline]); assert.equal(later.lines[0].revision, 1);
  assert.deepEqual(await businessBytes(f), before); await originalState(f);
});

test('a stopped namespace owner cannot verify an unrelated persistent managed-runtime identity', async () => {
  const f = await fixture();
  const alleged = { id: 'unrelated-persistent-runtime', kind: 'managed-runtime', protocol: 'collection-writer-v1' };
  await enroll(f, alleged); const actualId = initialized(f); assert.notEqual(actualId, alleged.id);
  const before = await businessBytes(f);
  const result = await run(f, { ...stopRequest(f, 'stop-verify'), timeoutMs: 100 });
  assert.equal(result.code, 2, result.stderr); const report = stopReport(result);
  const row = report.participants.find(value => value.participantId === alleged.id);
  assert.ok(row && row.state !== 'verified' && row.codes.length); assert.ok(row.nextActions.length);
  assert.ok(report.backend.participants.some(value => value.id === actualId && value.status === 'stopped'));
  assert.deepEqual(await businessBytes(f), before);
});

test('an actually matched original runtime owner can verify only its enumerated scope without selecting production', async () => {
  const f = await fixture(), actualId = initialized(f);
  await enroll(f, { id: actualId, kind: 'managed-runtime', protocol: 'collection-writer-v1' }); const before = await businessBytes(f);
  const result = await run(f, { ...stopRequest(f, 'stop-verify'), timeoutMs: 100 });
  assert.equal(result.code, 0, result.stderr); const report = stopReport(result, 'ENUMERATED_STOP_VERIFIED');
  assert.equal(report.verifiedWhileLocked, true);
  assert.equal(report.participants.length, 1); assert.equal(report.participants[0].participantId, actualId);
  assert.deepEqual(report.participants[0].codes, []); assert.equal(report.backend.phase, 'frozen');
  assert.deepEqual(await businessBytes(f), before); await originalState(f);
});

test('an explicit SQL-only participant is scoped to its actual registered file and cannot imply external process exit', async () => {
  const f = await fixture(); initialized(f);
  await enroll(f, { id: 'original-external-sql-writer', kind: 'external-process', protocol: 'sqlite-only', resourcePaths: [f.files.budget] });
  const before = await businessBytes(f);
  const result = await run(f, { ...stopRequest(f, 'stop-verify'), externalSqlitePaths: [f.files.budget], timeoutMs: 100 });
  assert.equal(result.code, 0, result.stderr); const report = stopReport(result, 'ENUMERATED_STOP_VERIFIED');
  assert.equal(report.participants.length, 1); assert.equal(report.participants[0].protocol, 'sqlite-only');
  assert.deepEqual(report.participants[0].codes, []);
  assert.ok(report.participants[0].resources.some(value => value.path === f.files.budget));
  assert.ok(!JSON.stringify(report).includes('processExited":true'));
  assert.deepEqual(await businessBytes(f), before); await originalState(f);
});

test('unregistered external paths and forged stop or remote-proof fields fail before draining original owners', async () => {
  const f = await fixture(); await enroll(f); initialized(f); const before = await originalState(f);
  for (const extra of [{ stopped: true }, { proof: { stopped: true, epoch: 1 } }, { remoteProof: { profileId: offline.profileId, stopped: true } }, { scope: 'all-writers' }, { externalSqlitePaths: [f.files.budget] }]) {
    const result = await run(f, { ...stopRequest(f, 'stop-verify'), ...extra });
    assert.notEqual(result.code, 0); assert.equal(result.lines.length, 0); assert.equal(result.errors[0].status, 'MAINTENANCE_NOT_COMPLETE');
    assert.deepEqual(await originalState(f), before);
  }
  const mismatched = await run(f, { ...stopRequest(f, 'stop-verify'), dataNamespace: 'wrong-original-binding' });
  assert.notEqual(mismatched.code, 0); assert.deepEqual(await originalState(f), before);
});

test('one live SQL lock cannot verify the second registered resource of the same external writer', async () => {
  const f = await fixture(); initialized(f);
  f.files.otherBudget = join(f.inventory.stateDirectory, 'fictional-second-billing.sqlite');
  await writeFile(f.files.otherBudget, await readFile(f.files.budget));
  await enroll(f, { id: 'two-original-sql-resources', kind: 'external-process', protocol: 'sqlite-only', resourcePaths: [f.files.budget, f.files.otherBudget] });
  const before = await businessBytes(f);
  const result = await run(f, { ...stopRequest(f, 'stop-verify'), externalSqlitePaths: [f.files.budget], timeoutMs: 100 });
  assert.equal(result.code, 2, result.stderr); const report = stopReport(result);
  const row = report.participants.find(value => value.participantId === 'two-original-sql-resources');
  assert.equal(row.state, 'blocked'); assert.ok(row.codes.length);
  assert.ok(row.resources.some(value => value.path === f.files.budget && value.sqlWritesBlocked === true));
  assert.ok(row.resources.some(value => value.path === f.files.otherBudget && value.sqlWritesBlocked === false));
  assert.deepEqual(await businessBytes(f), before);
});

test('a crashed actual process remains a durable CLI blocker after its PID disappears', async t => {
  const f = await fixture(); initialized(f);
  const module = new URL('../backend/core/writer-maintenance.mjs', import.meta.url).href;
  const code = `import {joinCollectionWriters} from ${JSON.stringify(module)}; const owner=joinCollectionWriters(process.argv[1],'fictional-crashed-cli-owner'); console.log(owner.id); setInterval(()=>{},1000);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code, f.inventory.stateDirectory], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { NODE_NO_WARNINGS: '1' } });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill(); });
  const ownerId = await new Promise((resolve, reject) => {
    let output = '', errorOutput = '';
    const timer = setTimeout(() => { child.kill(); reject(Error('FICTIONAL_OWNER_START_TIMEOUT')); }, 10000);
    child.stderr.on('data', bytes => { errorOutput += bytes; });
    child.stdout.on('data', bytes => { output += bytes; if (output.includes('\n')) { clearTimeout(timer); resolve(output.trim()); } });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', () => { clearTimeout(timer); reject(Error(errorOutput || 'FICTIONAL_OWNER_EXITED_BEFORE_ENROLLMENT')); });
  });
  const closed = new Promise(resolve => child.once('close', resolve)); child.kill('SIGKILL'); await closed;
  await enroll(f, { id: ownerId, kind: 'managed-runtime', protocol: 'collection-writer-v1' });
  const before = await businessBytes(f);
  const result = await run(f, { ...stopRequest(f, 'stop-verify'), timeoutMs: 10 });
  assert.equal(result.code, 2, result.stderr); const report = stopReport(result);
  assert.equal(report.backend.phase, 'draining');
  assert.ok(report.codes.includes('MAINTENANCE_WRITERS_UNRESOLVED'));
  assert.ok(report.backend.participants.some(value => value.id === ownerId && value.status === 'active'));
  assert.ok(report.participants.some(value => value.participantId === ownerId && value.state === 'blocked'));
  assert.deepEqual(await businessBytes(f), before);
  const status = await run(f, { action: 'inventory-status', registry: f.registry });
  assert.ok(status.lines[0].participants.some(value => value.id === ownerId));
});

test('the same original inventory binding remains compatible when private request JSON keys have a different order', async () => {
  const f = await fixture();
  f.inventory = { authorizationPath: f.files.authorization, stateDirectory: f.registry.stateDirectory, budgetPath: f.files.budget };
  const actualId = initialized(f);
  await enroll(f, { id: actualId, kind: 'managed-runtime', protocol: 'collection-writer-v1' });
  const before = await businessBytes(f);
  const result = await run(f, { ...stopRequest(f, 'stop-verify'), timeoutMs: 100 });
  assert.equal(result.code, 0, result.stderr); stopReport(result, 'ENUMERATED_STOP_VERIFIED');
  assert.deepEqual(await businessBytes(f), before);
});
