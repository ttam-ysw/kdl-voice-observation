import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, lstat, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openWriterMaintenance, joinCollectionWriters } from '../../backend/core/writer-maintenance.mjs';
import { openWriterInventory } from '../../backend/core/writer-inventory.mjs';
import { createCollectionCohortBackup, preflightCollectionCohortBackup, verifyCollectionCohortBackup, restoreCollectionCohortBackup, verifyCollectedBrowserSnapshot } from '../../backend/core/collection-cohort-backup.mjs';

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
export async function fixture(t, { browser = true, external = true, browserId = 'device1', frozen = true } = {}) {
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

