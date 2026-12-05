import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, lstat, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openWriterMaintenance, joinCollectionWriters } from '../backend/core/writer-maintenance.mjs';
import { openWriterInventory } from '../backend/core/writer-inventory.mjs';
import { createCollectionCohortBackup, preflightCollectionCohortBackup, verifyCollectionCohortBackup, restoreCollectionCohortBackup, verifyCollectedBrowserSnapshot } from '../backend/core/collection-cohort-backup.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const canon = value => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const names = ['kdl-observation-data-v1', 'kdl-m014-tasks-v1', 'kdl-interviews-v1', 'kdl-fusion-workbench-v1', 'kdl-session-navigation-v1', 'kdl-fusion-derived-v1', 'kdl-fusion-guidance-v1', 'kdl-short-capture-journal-v1', 'kdl-command-journal-v1'];
const origin = 'https://fictional.invalid', operationId = 'original-cohort-operation';
const manifestName = 'collection-cohort-backup.json';
const browserName = 'browsers/' + sha('device1') + '.json';
const firstText = '  虚构原首文😀\r\n保留字节。\n';
function encode(value) {
  if (value === null) return { kind: 'null' }; if (value === undefined) return { kind: 'undefined' };
  if (typeof value === 'string' || typeof value === 'boolean') return { kind: typeof value, value };
  if (typeof value === 'number') return { kind: 'number', value: String(value) };
  if (value instanceof Uint8Array) return { kind: 'view', type: 'Uint8Array', base64: Buffer.from(value).toString('base64'), byteOffset: 0, byteLength: value.length };
  if (Array.isArray(value)) return { kind: 'array', values: value.map(encode) };
  return { kind: 'object', entries: Object.entries(value).map(([key, item]) => [key, encode(item)]) };
}
const ix = (name, keyPath, unique = false) => ({ name, keyPath, unique, multiEntry: false });
const table = (name, keyPath, indexes = [], values = []) => ({ name, keyPath, autoIncrement: false, indexes, rows: values.map(([key, value]) => ({ key: encode(key), value: encode(value) })) });
function browserArchive() {
  const command = { type: 'asrResult', operationId: 'original-text-operation', draftId: 'draft1', attemptId: 'attempt1', expectedAsrGeneration: 0, text: firstText };
  const source = { sessionId: 'local1', snapshot: { session: { activeCapture: null }, records: [{ rawText: firstText, sourceAttemptId: 'attempt1' }] }, receipts: [{ operationId: command.operationId, fingerprint: { algorithm: 'sha256', value: sha(canon(command)) } }] };
  const task = { sessionId: 'local1', tasks: [{ id: 'task1', draftId: 'draft1', attemptId: 'attempt1', generation: 0, state: 'completed', command }] };
  const storage = { format: 'kdl.private-browser-backup.v2', origin, createdAt: '2026-10-17T00:00:00.000Z', consistency: 'per-database-transactions', crossDatabaseConsistency: 'not-established',
    databases: [{ name: names[0], version: 1, tables: [table('sessions', 'sessionId', [], [['local1', source]]), table('bytes', 'key', [ix('sessionId', 'sessionId')], [['audio1', { key: 'audio1', bytes: new Uint8Array([0, 255, 128, 9]) }]]), table('identities', 'finalizeId', [ix('capture', ['sessionId', 'captureOrder'], true), ix('sequence', ['sessionId', 'sequence'], true), ix('recordId', 'recordId', true)])] }, { name: names[1], version: 1, tables: [table('sessions', 'sessionId', [], [['local1', task]])] }], missing: names.slice(2) };
  storage.sha256 = sha(JSON.stringify(storage));
  const output = { format: 'kdl.private-browser-backup.v3', origin, createdAt: '2026-10-17T00:00:00.000Z', consistency: 'owned-managed-cohort-quiescent',
    proof: { schema: 'kdl.origin-write-proof.v1', scope: 'owned-managed-cohort', origin, epoch: 'browser-local-different-epoch', preparedAt: '2026-10-17T00:00:00.000Z', excluded: ['unregistered-legacy-pages', 'other-browser-profiles-and-origins', 'offline-or-other-devices', 'server-and-worker-writers'] }, storage, localMetadata: [{ key: 'kdl-online-device-id', value: 'device-fictional', sha256: sha('device-fictional') }],
    firstTextReceipts: [{ sessionId: 'local1', taskId: 'task1', operationId: command.operationId, sourceAttemptId: 'attempt1', textSha256: sha(firstText) }] };
  output.sha256 = sha(JSON.stringify(output)); return output;
}
function rehashArchive(value) { delete value.storage.sha256; value.storage.sha256 = sha(JSON.stringify(value.storage)); delete value.sha256; value.sha256 = sha(JSON.stringify(value)); return value; }
async function absent(path) { await assert.rejects(lstat(path), { code: 'ENOENT' }); }
async function fixture(t, { browser = true, external = true, browserId = 'device1', frozen = true } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'kdl-cohort-backup-fictional-')), stateDirectory = join(home, 'state'), directory = join(home, 'inventory'); await mkdir(stateDirectory);
  const schemas = {
    'online-classrooms.sqlite': 'CREATE TABLE online_state(id INTEGER PRIMARY KEY,revision INTEGER,data TEXT)',
    'shared-materials.sqlite': 'CREATE TABLE shared_materials(capture_id TEXT PRIMARY KEY,class_id TEXT,author_id TEXT,source_key TEXT UNIQUE,metadata TEXT,audio BLOB,source_signature TEXT);CREATE TABLE shared_revision_receipts(capture_id TEXT,actor TEXT,operation_id TEXT,signature TEXT,PRIMARY KEY(capture_id,actor,operation_id))',
    'online-interviews.sqlite': 'CREATE TABLE interviews(id TEXT PRIMARY KEY,class_id TEXT,author_id TEXT,data TEXT);CREATE TABLE interview_chunks(interview_id TEXT,id TEXT,sequence INTEGER,metadata TEXT,audio BLOB,PRIMARY KEY(interview_id,id));CREATE TABLE interview_receipts(actor TEXT,operation_id TEXT,signature TEXT,response TEXT,PRIMARY KEY(actor,operation_id));CREATE TABLE interview_voiceprints(id TEXT PRIMARY KEY,data TEXT);CREATE TABLE interview_outline(id INTEGER PRIMARY KEY,data TEXT);CREATE TABLE interview_provider_events(interview_id TEXT,event_id TEXT,data TEXT,PRIMARY KEY(interview_id,event_id));CREATE TABLE interview_classification_jobs(id TEXT PRIMARY KEY,interview_id TEXT,turn_id TEXT,binding TEXT,status TEXT,data TEXT);CREATE TABLE interview_followup_jobs(id TEXT PRIMARY KEY,interview_id TEXT,binding TEXT,status TEXT,data TEXT)',
    'online-evidence.sqlite': 'CREATE TABLE evidence_heads(material_id TEXT PRIMARY KEY,revision INTEGER,current_batch_id TEXT);CREATE TABLE evidence_batches(id TEXT PRIMARY KEY,material_id TEXT,revision INTEGER,payload TEXT);CREATE TABLE evidence_receipts(material_id TEXT,actor_id TEXT,operation_id TEXT,signature TEXT,PRIMARY KEY(material_id,actor_id,operation_id));CREATE TABLE evidence_jobs(id TEXT PRIMARY KEY,material_id TEXT,actor_id TEXT,status TEXT,payload TEXT)',
    'classroom-guidance.sqlite': 'CREATE TABLE guidance_states(class_id TEXT,actor_id TEXT,data TEXT,PRIMARY KEY(class_id,actor_id));CREATE TABLE guidance_jobs(id TEXT PRIMARY KEY,class_id TEXT,actor_id TEXT,binding TEXT,status TEXT,data TEXT);CREATE TABLE guidance_receipts(class_id TEXT,actor_id TEXT,operation_id TEXT,signature TEXT,PRIMARY KEY(class_id,actor_id,operation_id))',
    '.collection-asr-jobs.sqlite': 'CREATE TABLE asr_jobs(ticket TEXT PRIMARY KEY,client_key TEXT UNIQUE,generation_key TEXT UNIQUE,payload TEXT)',
  };
  for (const [name, schema] of Object.entries(schemas)) { const db = new DatabaseSync(join(stateDirectory, name)); db.exec('PRAGMA journal_mode=WAL;' + schema); if (name === 'online-classrooms.sqlite') db.prepare('INSERT INTO online_state VALUES(1,0,?)').run(JSON.stringify({ schema: 'kdl.online.store.v1', classes: [], roles: [], rosters: [], invitations: [], receipts: [], audit: [] })); db.close(); }
  await writeFile(join(stateDirectory, 'team-members.json'), JSON.stringify({ version: 1, members: [] }));
  await writeFile(join(stateDirectory, 'authorization.json'), JSON.stringify({ version: 'kdl.m024.authorization.v1', authorized: true, scope: 'kdl-team-classroom-trial', batchId: randomUUID(), issuedAt: '2020-01-01T00:00:00.000Z', expiresAt: '2020-01-02T00:00:00.000Z', maxCalls: 5, maxDurationMs: 25000 })); await mkdir(join(stateDirectory, 'dispatch'));
  const maintenance = openWriterMaintenance({ inventory: { stateDirectory }, dataNamespace: 'fictional-cohort', origin });
  const participant = joinCollectionWriters(stateDirectory, 'fictional-cohort-writer'); participant.stopped();
  const inventory = openWriterInventory({ directory, stateDirectory, dataNamespace: 'fictional-cohort', origin });
  inventory.register({ operationId: 'register-runtime', participant: { id: 'runtime1', kind: 'managed-runtime', protocol: 'collection-writer-v1' } });
  let externalPath;
  if (external) { externalPath = join(home, 'original-external-ledger.sqlite'); const db = new DatabaseSync(externalPath); db.exec('PRAGMA journal_mode=WAL;CREATE TABLE original_calls(event_id TEXT PRIMARY KEY,status TEXT,charge REAL,audio BLOB)'); db.prepare('INSERT INTO original_calls VALUES(?,?,?,?)').run('original-paid-event', 'unknown', .125, Buffer.from([0, 255, 17])); db.close(); inventory.register({ operationId: 'register-external', participant: { id: 'external1', kind: 'external-process', protocol: 'sqlite-only', resourcePaths: [externalPath] } }); }
  let archive, filePath, expectedSha256;
  if (browser) { inventory.register({ operationId: 'register-offline', participant: { id: browserId, kind: 'offline-device', protocol: 'legacy-bridge-v1', origin, profileId: 'profile-original' } }); archive = browserArchive(); filePath = join(home, 'device-original.json'); const data = JSON.stringify(archive); await writeFile(filePath, data); expectedSha256 = sha(data); }
  const review = inventory.beginReview({ operationId }), proof = frozen ? await maintenance.freeze({ operationId }) : undefined;
  const snapshot = () => ({ participantId: browserId, filePath, expectedSha256, reviewOperationId: operationId, reviewEpoch: review.epoch, rosterSha256: review.rosterSha256 });
  t.after(() => { maintenance.close(); inventory.close(); });
  return { home, stateDirectory, inventory, maintenance, review, proof, archive, filePath, expectedSha256, externalPath, snapshot,
    async create(extra = {}) { return createCollectionCohortBackup({ proof, review, targetDirectory: join(home, 'bundle'), browserSnapshots: browser ? [snapshot()] : [], externalSqlitePaths: external ? [externalPath] : [], ...extra }); } };
}

test('a real frozen backend, live roster review, original browser file and external ledger form an explicitly partial bundle', async t => {
  const f = await fixture(t), before = await readFile(f.externalPath), source = await readFile(f.filePath), saved = await f.create();
  const verified = await verifyCollectionCohortBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256 });
  assert.equal(verified.manifest.wholeSystemConsistency, false); assert.equal(verified.manifest.remoteContinuingQuiescence, false); assert.equal(verified.manifest.productionSelected, false);
  assert.equal(verified.manifest.review.operationId, operationId); assert.equal(verified.manifest.backend.operationId, operationId); assert.equal(verified.manifest.browserSnapshots[0].snapshotEpoch, 'browser-local-different-epoch');
  assert.ok(verified.manifest.assessment.unresolved.some(issue => issue.code === 'REMOTE_CONTINUING_QUIESCENCE_UNPROVEN')); assert.ok(verified.manifest.assessment.unresolved.some(issue => issue.code === 'BROWSER_DATABASES_MISSING'));
  assert.deepEqual(await readFile(join(saved.directory, browserName)), source); assert.deepEqual(await readFile(f.filePath), source); assert.deepEqual(await readFile(f.externalPath), before);
  const ledger = new DatabaseSync(join(saved.directory, 'external/0001.sqlite'), { readOnly: true }); try { const row = ledger.prepare('SELECT * FROM original_calls').get(); assert.equal(row.event_id, 'original-paid-event'); assert.equal(row.status, 'unknown'); assert.equal(row.charge, .125); assert.deepEqual(Buffer.from(row.audio), Buffer.from([0, 255, 17])); } finally { ledger.close(); }
  assert.ok(verified.manifest.storageFence.canonicalPaths.includes(f.externalPath)); assert.equal(f.maintenance.status().phase, 'frozen');
});

test('missing offline snapshots remain in the assessment without inventing empty data or all-system success', async t => {
  const f = await fixture(t), saved = await f.create({ browserSnapshots: [] }); assert.equal(saved.manifest.browserSnapshots.length, 0); assert.ok(saved.manifest.assessment.unresolved.some(issue => issue.participantId === 'device1' && issue.code === 'BROWSER_SNAPSHOT_MISSING'));
});

test('read-only preflight checks pins, paths and namespace without freezing or creating output', async t => {
  const f = await fixture(t, { frozen: false }), targetDirectory = join(f.home, 'preflight-target'), before = await readFile(join(f.stateDirectory, 'online-classrooms.sqlite'));
  const request = { review: f.review, inventory: { stateDirectory: f.stateDirectory }, dataNamespace: 'fictional-cohort', origin, targetDirectory, browserSnapshots: [f.snapshot()], externalSqlitePaths: [f.externalPath] };
  const planned = await preflightCollectionCohortBackup(request); assert.equal(planned.targetsCreated, false); assert.equal(planned.writersFrozen, false); assert.equal(f.maintenance.status().phase, 'running'); await absent(targetDirectory);
  for (const change of [{ dataNamespace: 'different' }, { targetDirectory: f.stateDirectory }, { targetDirectory: f.home }, { browserSnapshots: [{ ...f.snapshot(), expectedSha256: 'a'.repeat(64) }] }, { externalSqlitePaths: [join(f.home, 'unknown.sqlite')] }]) await assert.rejects(preflightCollectionCohortBackup({ ...request, ...change }));
  assert.equal(f.maintenance.status().phase, 'running'); await absent(targetDirectory); assert.deepEqual(await readFile(join(f.stateDirectory, 'online-classrooms.sqlite')), before);
});

test('serialized inventory review and serialized backend lock cannot create a target', async t => {
  const f = await fixture(t);
  for (const input of [{ review: JSON.parse(JSON.stringify(f.review)) }, { proof: JSON.parse(JSON.stringify(f.proof)) }]) { const targetDirectory = join(f.home, randomUUID()); await assert.rejects(f.create({ ...input, targetDirectory })); await absent(targetDirectory); }
});

test('an in-progress bundle holds both live owners across awaits and refuses close, release or resume', async t => {
  const f = await fixture(t), saving = f.create();
  assert.throws(() => f.inventory.close(), { code: 'WRITER_INVENTORY_REVIEW_IN_PROGRESS' });
  for (const action of [() => f.maintenance.close(), () => f.maintenance.release(f.proof), () => f.maintenance.resume(f.proof)]) assert.throws(action, { code: 'MAINTENANCE_BACKUP_IN_PROGRESS' });
  const saved = await saving; await verifyCollectionCohortBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256 });
  assert.equal(f.maintenance.status().phase, 'frozen');
});

test('registry IDs containing Windows path punctuation keep their original identity in a safe hashed archive filename', async t => {
  const browserId = 'device.profile:original-1', f = await fixture(t, { browserId }), saved = await f.create();
  assert.equal(saved.manifest.browserSnapshots[0].participantId, browserId); assert.equal(saved.manifest.browserSnapshots[0].file, 'browsers/' + sha(browserId) + '.json');
  assert.ok((await readFile(join(saved.directory, saved.manifest.browserSnapshots[0].file))).equals(await readFile(f.filePath)));
});

test('an unexpected __proto__ filename cannot disappear from the exact archive inventory', async t => {
  const f = await fixture(t), saved = await f.create(); await writeFile(join(saved.directory, '__proto__'), 'unknown-writer-payload');
  await assert.rejects(verifyCollectionCohortBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256 }), { code: 'COHORT_BACKUP_FILES_CHANGED' });
});

test('wrong namespace or operation cannot combine unrelated real review and backend proof', async t => {
  const f = await fixture(t), other = openWriterInventory({ directory: join(f.home, 'other-inventory'), stateDirectory: f.stateDirectory, dataNamespace: 'fictional-other', origin }); t.after(() => other.close());
  other.register({ operationId: 'register', participant: { id: 'other', kind: 'managed-runtime', protocol: 'collection-writer-v1' } }); const review = other.beginReview({ operationId });
  await assert.rejects(f.create({ review }), { code: 'COHORT_BACKUP_REVIEW_MISMATCH' }); await absent(join(f.home, 'bundle'));
});

for (const field of ['reviewOperationId', 'reviewEpoch', 'rosterSha256', 'participantId', 'expectedSha256']) test('a browser pin with mismatched ' + field + ' is rejected before output', async t => {
  const f = await fixture(t), snapshot = f.snapshot(); snapshot[field] = field === 'reviewEpoch' ? snapshot[field] + 1 : field === 'expectedSha256' || field === 'rosterSha256' ? 'f'.repeat(64) : 'different';
  await assert.rejects(f.create({ browserSnapshots: [snapshot] })); await absent(join(f.home, 'bundle'));
});

test('duplicate participant snapshots or duplicate source files are rejected', async t => {
  const f = await fixture(t); await assert.rejects(f.create({ browserSnapshots: [f.snapshot(), f.snapshot()] }), { code: 'COHORT_BACKUP_BROWSER_BINDING_MISMATCH' }); await absent(join(f.home, 'bundle'));
});

test('an unregistered external SQLite path cannot be silently appended', async t => {
  const f = await fixture(t), unknown = join(f.home, 'unregistered.sqlite'); const db = new DatabaseSync(unknown); db.exec('CREATE TABLE arbitrary(id INTEGER)'); db.close();
  await assert.rejects(f.create({ externalSqlitePaths: [unknown] }), { code: 'COHORT_BACKUP_EXTERNAL_BINDING_MISMATCH' }); await absent(join(f.home, 'bundle'));
});

test('a direct uncooperative SQLite writer blocks the entire operation without clearing its transaction', async t => {
  const f = await fixture(t), writer = new DatabaseSync(f.externalPath); writer.exec("BEGIN IMMEDIATE;UPDATE original_calls SET status='still-owned'");
  try { await assert.rejects(f.create()); await absent(join(f.home, 'bundle')); assert.equal(writer.prepare('SELECT status FROM original_calls').get().status, 'still-owned'); } finally { writer.exec('ROLLBACK'); writer.close(); }
  const saved = await f.create(); assert.equal(saved.manifest.wholeSystemConsistency, false);
});

test('a rehashed replacement first text cannot impersonate the original stored command receipt', () => {
  const archive = browserArchive(), tasks = archive.storage.databases[1].tables[0].rows[0].value;
  const entries = tasks.entries.find(([name]) => name === 'tasks')[1].values[0].entries, command = entries.find(([name]) => name === 'command')[1]; command.entries.find(([name]) => name === 'text')[1].value = '替换首文';
  rehashArchive(archive); assert.throws(() => verifyCollectedBrowserSnapshot(archive), { code: 'COHORT_BROWSER_FIRST_TEXT_INVALID' });
});

test('an archive with a forged live-scope flag or changed original catalog is rejected', () => {
  const archive = browserArchive(); archive.proof.scope = 'all-system'; delete archive.sha256; archive.sha256 = sha(JSON.stringify(archive)); assert.throws(() => verifyCollectedBrowserSnapshot(archive));
  const other = browserArchive(); other.storage.databases[0].tables[0].keyPath = 'different'; rehashArchive(other); assert.throws(() => verifyCollectedBrowserSnapshot(other), { code: 'COHORT_BROWSER_SCHEMA_CHANGED' });
});

for (const mutation of ['claim', 'extra-file', 'changed-browser', 'changed-ledger', 'missing-browser']) test('verification refuses ' + mutation + ' even when the outer manifest pin is refreshed', async t => {
  const f = await fixture(t), saved = await f.create(); const raw = JSON.parse(await readFile(join(saved.directory, manifestName), 'utf8'));
  if (mutation === 'claim') raw.wholeSystemConsistency = true;
  else if (mutation === 'extra-file') { await writeFile(join(saved.directory, 'extra.txt'), 'unlisted'); raw.files['extra.txt'] = { sha256: sha('unlisted'), size: 8 }; }
  else if (mutation === 'changed-browser') { const path = join(saved.directory, browserName); await writeFile(path, '{}'); raw.files[browserName] = { sha256: sha('{}'), size: 2 }; }
  else if (mutation === 'changed-ledger') { const path = join(saved.directory, 'external/0001.sqlite'), db = new DatabaseSync(path); db.exec("UPDATE original_calls SET status='replacement'"); db.close(); const data = await readFile(path); raw.files['external/0001.sqlite'] = { sha256: sha(data), size: data.length }; }
  else { raw.browserSnapshots = []; }
  const encoded = JSON.stringify(raw); await writeFile(join(saved.directory, manifestName), encoded); await assert.rejects(verifyCollectionCohortBackup({ directory: saved.directory, expectedManifestSha256: sha(encoded) }));
});

test('restoration preserves original browser bytes as exports, never opens IDB or rebinds the original ledger', async t => {
  const f = await fixture(t), saved = await f.create(), targetDirectory = join(f.home, 'restored'); const originalLedger = await readFile(f.externalPath);
  const restored = await restoreCollectionCohortBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256, targetDirectory });
  assert.equal(restored.automaticallyStarted, false); assert.equal(restored.authorityRestored, false); assert.equal(restored.browserStorageModified, false);
  assert.deepEqual(await readFile(join(restored.browserExportsDirectory, sha('device1') + '.json')), await readFile(f.filePath)); assert.deepEqual(await readFile(f.externalPath), originalLedger);
  assert.ok((await readdir(restored.backendStateDirectory)).includes('shared-materials.sqlite')); assert.ok(!(await readdir(restored.backendStateDirectory)).includes('.collection-write-control.sqlite'));
  const receipt = JSON.parse(await readFile(join(targetDirectory, 'cohort-restore-receipt.json'), 'utf8')); assert.equal(receipt.originalBindingsUnchanged, true);
  await assert.rejects(restoreCollectionCohortBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256, targetDirectory }));
});
