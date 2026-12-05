import { backup, DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, open, readdir, readFile, copyFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, isAbsolute, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withFrozenRead } from './writer-maintenance.mjs';
import type { FrozenReadLease } from './writer-maintenance.mjs';
import { canonicalAsrAck, validateAsrFirstTextAckReceipt, asrAckInputSignature } from './asr-first-text-ack.mjs';
import type { AsrMetadata } from '../types/asr-contract.ts';
import { validateMetadata, generationKey, ticketPattern } from './asr-contract.mjs';
import {validateAudioBlock,pcmWaveBytes} from '../../contracts/interview-stream-contracts.ts';
import { collectionRecoveryHoldName, createCollectionRecoveryHold, verifyCollectionRecoveryHold } from './recovery-isolation.mjs';
import { assertCollectionBackupSourceScope,withCollectionBackupSourceScopeRead } from './collection-backup-source-scope.mjs';

const SCHEMA = 'kdl.collection.consistent-backup.v1';
const MANIFEST = 'collection-consistent-backup.json';
const REPOSITORY = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const DB_NAMES = ['online-classrooms.sqlite', 'shared-materials.sqlite', 'online-interviews.sqlite', 'online-evidence.sqlite', 'classroom-guidance.sqlite', '.collection-asr-jobs.sqlite'] as const;
const ACK = '.collection-asr-first-text-acks.sqlite';
const EXCLUDED = ['.collection-write-control.sqlite', '.collection-write-gate.sqlite', '.collection-asr-owner.sqlite', '.collection-task-owner.sqlite'];
const CONTROL_FILES = ['collection-worker-control.json', 'collection-worker-stop.json'];
const hash = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
function fail(code: string): never { throw Object.assign(Error(code), { code }); }
function need(value: unknown, code = 'COLLECTION_BACKUP_INVALID'): asserts value { if (!value) fail(code); }
const key = (value: string) => process.platform === 'win32' ? resolve(value).toLowerCase() : resolve(value);
function inside(root: string, path: string): boolean { const part = relative(key(root), key(path)); return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep); }
function safeName(name: string): boolean {
  return name.length > 0 && !name.includes('\\') && !name.startsWith('/') && name.split('/').every(part => part !== '' && part !== '.' && part !== '..'
    && !/[\x00-\x1f<>:"|?*]/.test(part) && !/[. ]$/.test(part) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}
async function noLinks(path: string, allowMissing = false): Promise<void> {
  need(isAbsolute(path)); let current = parse(path).root;
  const parts = relative(current, path).split(/[\\/]/).filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    current = resolve(current, parts[i]!);
    try { const stat = await lstat(current); need(!stat.isSymbolicLink() && (i === parts.length - 1 || stat.isDirectory())); }
    catch (error) { if (allowMissing && (error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  }
}
async function file(path: string): Promise<Buffer> {
  await noLinks(path); const before = await lstat(path); need(before.isFile() && before.nlink === 1);
  const bytes = await readFile(path), after = await lstat(path);
  need(before.dev === after.dev && before.ino === after.ino && before.size === after.size && before.mtimeMs === after.mtimeMs && after.nlink === 1 && !after.isSymbolicLink(), 'COLLECTION_BACKUP_CHANGED');
  return bytes;
}
async function syncFile(path: string): Promise<void> { const handle = await open(path, 'r+'); try { await handle.sync(); } finally { await handle.close(); } }
async function writeNew(path: string, bytes: Uint8Array): Promise<void> {
  await noLinks(path, true); const handle = await open(path, 'wx', 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
}
async function newDirectory(path: string, forbidden: readonly string[]): Promise<string> {
  need(isAbsolute(path)); const target = resolve(path); await noLinks(target, true);
  need([...forbidden, REPOSITORY].every(value => !inside(value, target) && !inside(target, value)), 'COLLECTION_BACKUP_PATH_OVERLAP');
  // Requiring an existing private parent avoids recursively creating an unreviewed tree.
  await noLinks(dirname(target)); need((await lstat(dirname(target))).isDirectory());
  await mkdir(target, { mode: 0o700 }); await chmod(target, 0o700); return target;
}
function quote(name: string): string { return '"' + name.replaceAll('"', '""') + '"'; }
function readDb(path: string): DatabaseSync { const db = new DatabaseSync(path, { readOnly: true }); db.exec('PRAGMA busy_timeout=0; PRAGMA query_only=ON'); return db; }
export interface DatabaseSummary { logicalSha256: string; tables: Record<string, number>; userVersion: number }
function logicalDatabase(db: DatabaseSync): DatabaseSummary {
  need(db.prepare('PRAGMA integrity_check').all().every(row => row.integrity_check === 'ok'), 'COLLECTION_BACKUP_DATABASE_INVALID');
  need(db.prepare('PRAGMA foreign_key_check').all().length === 0, 'COLLECTION_BACKUP_DATABASE_INVALID');
  const h = createHash('sha256'); const tables: Record<string, number> = {};
  const schema = db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' OR name='sqlite_sequence' ORDER BY type,name").all();
  h.update(canonicalAsrAck(schema));
  for (const entry of schema.filter(row => row.type === 'table')) {
    const name = String(entry.name); const columns = db.prepare(`PRAGMA table_info(${quote(name)})`).all();
    const order = columns.filter(column => Number(column.pk) > 0).sort((a, b) => Number(a.pk) - Number(b.pk)).map(column => quote(String(column.name)));
    const statement = db.prepare(`SELECT * FROM ${quote(name)} ORDER BY ${order.length ? order.join(',') : 'rowid'}`); statement.setReadBigInts(true);
    let rows = 0; h.update(canonicalAsrAck({ table: name }));
    for (const row of statement.iterate()) {
      h.update(JSON.stringify(Object.entries(row).map(([column, value]) => [column, value instanceof Uint8Array
        ? ['blob', value.byteLength, hash(value)] : typeof value === 'bigint' ? ['integer', value.toString()]
          : value === null ? ['null'] : [typeof value, value]]))); h.update('\n'); rows++;
    }
    tables[name] = rows;
  }
  const userVersion = Number(db.prepare('PRAGMA user_version').get()?.user_version); h.update(String(userVersion));
  return { logicalSha256: h.digest('hex'), tables, userVersion };
}
interface PayloadEntry { role: string; sha256: string; size: number; database?: DatabaseSummary }
interface Coverage { budget: 'included' | 'not-configured'; firstTextAcknowledgments: 'included' | 'not-configured' }
export interface ConsistentCollectionBackupManifest {
  schema: typeof SCHEMA | 'kdl.collection.consistent-backup.v2'; scope: 'owned-managed-cohort'; wholeSystemConsistency: false; browserSnapshotIncluded: false;
  createdAt: string; dataNamespace: string; origin: string; operationId: string; epoch: number; rosterHash: string;
  sourceInventory: { stateDirectory: string; budgetPath?: string; authorizationPath?: string; activationPath?: string; ackDatabasePath?: string };
  coverage: Coverage; excludedAuthority: string[]; files: Record<string, PayloadEntry>; crossReferences: Record<string, number>;
}
interface Input { source: string; destination: string; role: string; database: boolean }
function plainShape(role: string, value: Record<string, unknown>): void {
  const allowed: Record<string, string[]> = {
    'team-members.json': ['version', 'members'],
    'authorization.json': ['version', 'authorized', 'scope', 'batchId', 'issuedAt', 'expiresAt', 'maxCalls', 'maxDurationMs', 'unlimited', 'previousBatches'],
    'asr-dispatch': ['batchId', 'ticket', 'sourceSha256', 'durationMs', 'reservedAt'],
    'budget-authorizationPath': ['schema', 'authorized', 'dataClass', 'approvalRef', 'maxCalls', 'maxUsd', 'notBefore', 'expiresAt'],
    'budget-activationPath': ['schema', 'authorized', 'approvalRef', 'authorizationSha256', 'databasePath', 'notBefore', 'expiresAt', 'provider', 'model', 'scope', 'tasks'],
  };
  const keys = allowed[role]; need(keys && Object.keys(value).every(name => keys.includes(name)), role === 'budget-authorizationPath' ? 'COLLECTION_BACKUP_BUDGET_AUTHORIZATION_INVALID' : 'COLLECTION_BACKUP_PLAIN_FILE_INVALID');
  if (role === 'team-members.json') need(Array.isArray(value.members) && value.members.every(member => record(member) && Object.keys(member).sort().join(',') === 'hash,id,revoked'), 'COLLECTION_BACKUP_MEMBERS_INVALID');
}
async function inventory(lease: FrozenReadLease,extension?:{paths:readonly string[];sqlitePaths:readonly string[]}): Promise<{ inputs: Input[]; coverage: Coverage }> {
  const root = resolve(lease.inventory.stateDirectory); await noLinks(root); need((await lstat(root)).isDirectory());
  const inputs: Input[] = DB_NAMES.map(name => ({ source: resolve(root, name), destination: 'state/' + name, role: name, database: true }));
  const coverage: Coverage = { budget: 'not-configured', firstTextAcknowledgments: 'not-configured' };
  const ackPath = lease.inventory.ackDatabasePath ? resolve(lease.inventory.ackDatabasePath) : resolve(root, ACK);
  const names = await readdir(root);
  if (lease.inventory.ackDatabasePath || names.includes(ACK)) { inputs.push({ source: ackPath, destination: 'state/' + ACK, role: 'asr-first-text-acks', database: true }); coverage.firstTextAcknowledgments = 'included'; }
  for (const name of ['team-members.json', 'authorization.json']) inputs.push({ source: resolve(root, name), destination: 'state/' + name, role: name, database: false });
  const dispatch = resolve(root, 'dispatch'); await noLinks(dispatch); need((await lstat(dispatch)).isDirectory());
  const extra=(path:string)=>extension?.paths.some(source=>inside(source,path))===true;
  const allDispatchNames = await readdir(dispatch); need(allDispatchNames.every(name => /^[1-9]\d*\.json$/.test(name)||extra(resolve(dispatch,name))), 'COLLECTION_BACKUP_UNSUPPORTED_SOURCE');
  const dispatchNames=allDispatchNames.filter(name=>/^[1-9]\d*\.json$/.test(name));
  dispatchNames.sort((a, b) => Number.parseInt(a) - Number.parseInt(b));
  need(dispatchNames.every((name, index) => name === `${index + 1}.json`), 'COLLECTION_BACKUP_DISPATCH_INVALID');
  for (const name of dispatchNames) inputs.push({ source: resolve(dispatch, name), destination: 'state/dispatch/' + name, role: 'asr-dispatch', database: false });
  if (lease.inventory.budgetPath) { inputs.push({ source: resolve(lease.inventory.budgetPath), destination: 'budget/ledger.sqlite', role: 'budget', database: true }); coverage.budget = 'included'; }
  for (const [field, destination] of [['authorizationPath', 'authorization.json'], ['activationPath', 'activation.json']] as const) {
    if (lease.inventory[field]) inputs.push({ source: resolve(lease.inventory[field]!), destination: 'budget/' + destination, role: 'budget-' + field, database: false });
  }
  need(new Set(inputs.map(input => key(input.source))).size === inputs.length, 'COLLECTION_BACKUP_INVENTORY_INVALID');
  for (const input of inputs) { await noLinks(input.source); const stat = await lstat(input.source); need(stat.isFile() && stat.nlink === 1); }
  const allowed = new Set(inputs.filter(input => inside(root, input.source)).map(input => relative(root, input.source).replaceAll('\\', '/')));
  for (const input of inputs.filter(input => input.database)) {
    need(inside(root, input.source)||extension?.sqlitePaths.some(path=>key(path)===key(input.source)), 'COLLECTION_BACKUP_UNVERIFIED_EXTERNAL_WRITER');
    if(!inside(root,input.source))continue;
    const name = relative(root, input.source).replaceAll('\\', '/'); for (const suffix of ['-wal', '-shm', '-journal']) allowed.add(name + suffix);
  }
  for (const name of [...EXCLUDED, ...CONTROL_FILES]) { allowed.add(name); if (name.endsWith('.sqlite')) for (const suffix of ['-wal', '-shm', '-journal']) allowed.add(name + suffix); }
  const dirs = new Set(['dispatch']); for (const name of allowed) { let parent = name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : ''; while (parent) { dirs.add(parent); parent = parent.includes('/') ? parent.slice(0, parent.lastIndexOf('/')) : ''; } }
  async function check(at: string): Promise<void> { for (const entry of await readdir(resolve(root, at), { withFileTypes: true })) {
    const name = at ? at + '/' + entry.name : entry.name; need(safeName(name), 'COLLECTION_BACKUP_UNSUPPORTED_SOURCE'); await noLinks(resolve(root, name));
    if (entry.isDirectory()) { need(dirs.has(name)||extra(resolve(root,name)), 'COLLECTION_BACKUP_UNSUPPORTED_SOURCE'); await check(name); }
    else need(entry.isFile() && (allowed.has(name)||extra(resolve(root,name))), 'COLLECTION_BACKUP_UNSUPPORTED_SOURCE');
  } } await check('');
  return { inputs, coverage };
}
function json(value: unknown): Record<string, unknown> { need(typeof value === 'string'); const parsed: unknown = JSON.parse(value); need(record(parsed)); return parsed; }
function rows(db: DatabaseSync, sql: string): Record<string, unknown>[] { return db.prepare(sql).all(); }
/** Cold validation reads one canonical block at a time and never opens a runtime. */
function verifyInterviewStreamBackup(db:DatabaseSync,interviews:ReadonlySet<string>,members:ReadonlySet<string>){
  const names=['blocks','receipts','seals','epochs','submissions','events','provider_events','speakers','sources','targets','attempts','retries'].map(name=>'interview_stream_'+name);
  const present=names.filter(name=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));if(!present.length)return;
  const code='COLLECTION_BACKUP_STREAM_INVALID';need(present.length===names.length,code);
  const natural=(value:unknown)=>Number.isSafeInteger(value)&&Number(value)>=0;
  let previous:{interviewId:string;sequence:number;segmentId:string;startSample:number;sampleCount:number}|undefined;
  for(const row of db.prepare('SELECT * FROM interview_stream_blocks ORDER BY interview_id,sequence').iterate()){
    const meta=json(row.metadata);need(row.pcm instanceof Uint8Array,code);const block={...meta,pcm:Uint8Array.from(row.pcm).buffer};
    try{validateAudioBlock(block);}catch{need(false,code);}
    need(interviews.has(block.interviewId)&&row.interview_id===block.interviewId&&row.sequence===block.sequence&&row.segment_id===block.segmentId&&row.start_sample===block.startSample&&row.sample_count===block.sampleCount&&hash(row.pcm)===block.sha256,code);
    if(previous?.interviewId===block.interviewId){need(previous.startSample+previous.sampleCount<=block.startSample,code);if(previous.sequence+1===block.sequence)need(previous.startSample+previous.sampleCount===block.startSample&&(previous.segmentId!==block.segmentId||previous.sampleCount===3200),code);}
    previous=block;
    const receipt=db.prepare('SELECT data FROM interview_stream_receipts WHERE interview_id=? AND sequence=?').get(block.interviewId,block.sequence);need(receipt,code);const saved=json(receipt.data);
    need(['sequence','segmentId','sha256','startSample','sampleCount'].every(key=>saved[key]===meta[key]),code);
    const source=db.prepare('SELECT metadata FROM interview_chunks WHERE interview_id=? AND id=?').get(block.interviewId,block.id);need(source,code);const compat=json(source.metadata),wave=pcmWaveBytes(block.pcm);
    need(compat.sha256===hash(wave)&&compat.byteLength===wave.length&&compat.startMs===block.startSample/16&&compat.endMs===(block.startSample+block.sampleCount)/16,code);
  }
  need(!db.prepare('SELECT 1 FROM interview_stream_receipts r LEFT JOIN interview_stream_blocks b ON b.interview_id=r.interview_id AND b.sequence=r.sequence WHERE b.sequence IS NULL LIMIT 1').get(),code);
  for(const row of db.prepare('SELECT * FROM interview_stream_epochs').iterate()){const value=json(row.data);need(value.id===row.id&&value.interviewId===row.interview_id&&interviews.has(String(row.interview_id))&&members.has(String(value.actor))&&value.state===row.state&&['opening','open','ended','unknown'].includes(String(value.state))&&natural(value.startSample)&&natural(value.endSample)&&Number(value.endSample)>=Number(value.startSample),code);}
  for(const table of ['interview_stream_submissions','interview_stream_attempts'])for(const row of db.prepare(`SELECT * FROM ${table}`).iterate()){
    const epoch=db.prepare('SELECT interview_id FROM interview_stream_epochs WHERE id=?').get(String(row.epoch_id));
    need(epoch?.interview_id===row.interview_id&&['possibly_sent','sent','final','settled','unknown','retry_ready'].includes(String(row.state))&&db.prepare('SELECT 1 FROM interview_stream_blocks WHERE interview_id=? AND sequence=?').get(String(row.interview_id),Number(row.sequence)),code);
  }
  for(const row of db.prepare('SELECT * FROM interview_stream_seals').iterate()){const value=json(row.data);need(interviews.has(String(row.interview_id))&&value.segmentId===row.segment_id&&natural(value.lastSequence)&&natural(value.endSample),code);
    const overflow=db.prepare('SELECT 1 FROM interview_stream_blocks WHERE interview_id=? AND segment_id=? AND (sequence>? OR start_sample+sample_count>?) LIMIT 1').get(String(row.interview_id),String(row.segment_id),Number(value.lastSequence),Number(value.endSample));need(!overflow,code);
  }
  for(const row of db.prepare('SELECT * FROM interview_stream_events').iterate()){const value=json(row.data);need(interviews.has(String(row.interview_id))&&natural(row.cursor)&&['transcript.final','transcript.revision','recognition','stream.state'].includes(String(row.kind)),code);
    if(value.turn!==undefined){need(record(value.turn)&&record(value.turn.firstFinal),code);const parent=db.prepare('SELECT data FROM interviews WHERE id=?').get(String(row.interview_id));need(parent,code);const session=json(parent.data);need(Array.isArray(session.turns),code);const turn=session.turns.find((turn:unknown)=>record(turn)&&turn.id===(value.turn as Record<string,unknown>).id);need(record(turn)&&record(turn.firstFinal)&&turn.firstFinal.text===value.turn.firstFinal.text&&turn.firstFinal.eventId===value.turn.firstFinal.eventId,code);}
  }
  for(const row of db.prepare('SELECT * FROM interview_stream_provider_events').iterate()){need(db.prepare('SELECT 1 FROM interview_stream_epochs WHERE id=?').get(String(row.epoch_id)),code);json(row.data);}
  for(const table of ['interview_stream_sources','interview_stream_targets','interview_stream_speakers','interview_stream_retries'])for(const row of db.prepare(`SELECT * FROM ${table}`).iterate()){need(interviews.has(String(row.interview_id)),code);const value=json(row.data);
    if(table==='interview_stream_targets'||table==='interview_stream_retries')need(value.interviewId===row.interview_id&&members.has(String(value.actor)),code);
    if(table==='interview_stream_retries')need(natural(value.samples)&&Array.isArray(value.sequences)&&db.prepare('SELECT 1 FROM interview_stream_epochs WHERE id=? AND interview_id=?').get(String(value.epochId),String(row.interview_id)),code);
  }
}
/** Password accounts share the original classroom database. Inspect their
 * stored rows without opening a runtime, initializing tables or renewing a
 * session while a backup or cold restore is being checked. */
function verifyTeacherAccounts(database: DatabaseSync, legacyMembers: ReadonlySet<string>): ReadonlySet<string> {
  const names = ['teacher_accounts', 'teacher_account_sessions', 'teacher_account_operations'];
  const present = rows(database, "SELECT type,name FROM sqlite_schema WHERE name IN ('teacher_accounts','teacher_account_sessions','teacher_account_operations')");
  const found = names.filter(name => present.some(row => row.name === name));
  if (!found.length) return legacyMembers;
  need(found.length === names.length && present.every(row => row.type === 'table'), 'COLLECTION_BACKUP_ACCOUNTS_INVALID');
  const expectedColumns: Record<string, string[]> = {
    teacher_accounts: ['member_id', 'username', 'display_name', 'source', 'salt', 'password_hash', 'credential_version', 'disabled', 'created_at', 'updated_at'],
    teacher_account_sessions: ['token_hash', 'member_id', 'credential_version', 'expires_at', 'created_at'],
    teacher_account_operations: ['actor', 'operation_id', 'command', 'request_metadata', 'salt', 'password_hash', 'response_json', 'member_id', 'created_at'],
  };
  for (const name of names) need(rows(database, `PRAGMA table_info(${quote(name)})`).map(row => String(row.name)).sort().join(',') === [...expectedColumns[name]!].sort().join(','), 'COLLECTION_BACKUP_ACCOUNTS_INVALID');
  const memberId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value);
  const username = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9][a-z0-9_.-]{2,31}$/.test(value);
  const displayName = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 80 && !/[\x00-\x1f\x7f]/.test(value);
  const milliseconds = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
  const version = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 1;
  const salt = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
  const fields = (value: Record<string, unknown>, expected: string[]): boolean => Object.keys(value).sort().join(',') === [...expected].sort().join(',');
  function accountJson(value: unknown): Record<string, unknown> { try { return json(value); } catch { return fail('COLLECTION_BACKUP_ACCOUNTS_INVALID'); } }
  const accounts = new Map<string, Record<string, unknown>>(), usernames = new Set<string>(), members = new Set(legacyMembers);
  for (const account of rows(database, 'SELECT * FROM teacher_accounts')) {
    need(memberId(account.member_id) && !accounts.has(account.member_id) && username(account.username) && !usernames.has(account.username)
      && displayName(account.display_name)
      && ['legacy', 'password'].includes(String(account.source)) && salt(account.salt) && digest(account.password_hash)
      && version(account.credential_version) && (account.disabled === 0 || account.disabled === 1) && milliseconds(account.created_at)
      && milliseconds(account.updated_at) && account.updated_at >= account.created_at
      && (account.source === 'legacy' ? legacyMembers.has(account.member_id) : !legacyMembers.has(account.member_id)), 'COLLECTION_BACKUP_ACCOUNTS_INVALID');
    accounts.set(account.member_id, account); usernames.add(account.username); members.add(account.member_id);
  }
  const tokens = new Set<string>();
  for (const session of rows(database, 'SELECT * FROM teacher_account_sessions')) {
    const account = accounts.get(String(session.member_id));
    need(account && digest(session.token_hash) && !tokens.has(session.token_hash) && version(session.credential_version)
      && session.credential_version <= Number(account.credential_version) && milliseconds(session.created_at)
      && milliseconds(session.expires_at) && session.expires_at > session.created_at, 'COLLECTION_BACKUP_ACCOUNTS_INVALID');
    tokens.add(session.token_hash);
  }
  const operations = new Set<string>();
  for (const operation of rows(database, 'SELECT * FROM teacher_account_operations')) {
    const operationKey = JSON.stringify([operation.actor, operation.operation_id]);
    need(members.has(String(operation.actor)) && accounts.has(String(operation.member_id)) && typeof operation.operation_id === 'string'
      && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(operation.operation_id) && !operations.has(operationKey)
      && ['createTeacher', 'setCredentials'].includes(String(operation.command)) && salt(operation.salt)
      && digest(operation.password_hash) && milliseconds(operation.created_at), 'COLLECTION_BACKUP_ACCOUNTS_INVALID');
    const metadata = accountJson(operation.request_metadata), response = accountJson(operation.response_json);
    need(metadata.command === operation.command && username(metadata.username)
      && (operation.command === 'createTeacher'
        ? fields(metadata, ['command', 'displayName', 'username']) && displayName(metadata.displayName) && accounts.get(String(operation.member_id))?.source === 'password'
        : fields(metadata, ['command', 'memberId', 'username']) && metadata.memberId === operation.member_id)
      && fields(response, ['protocol', 'operationId', 'account']) && response.protocol === 'kdl.accounts.v1' && response.operationId === operation.operation_id
      && record(response.account) && fields(response.account, ['id', 'displayName', 'role', 'username']) && response.account.id === operation.member_id
      && displayName(response.account.displayName) && (response.account.role === 'observer' || response.account.role === 'admin')
      && response.account.username === metadata.username, 'COLLECTION_BACKUP_ACCOUNTS_INVALID');
    operations.add(operationKey);
  }
  return members;
}
function verifyReferences(directory: string, entries: Record<string, PayloadEntry>, coverage: Coverage, members: ReadonlySet<string>): Record<string, number> {
  const dbs = new Map<string, DatabaseSync>();
  try {
    for (const [name, entry] of Object.entries(entries)) if (entry.database) dbs.set(entry.role, readDb(resolve(directory, name)));
    const get = (name: string) => { const db = dbs.get(name); need(db, 'COLLECTION_BACKUP_DATABASE_INVALID'); return db; };
    const online = get('online-classrooms.sqlite'); const state = json(online.prepare('SELECT data FROM online_state WHERE id=1').get()?.data);
    members = verifyTeacherAccounts(online, members);
    need(state.schema === 'kdl.online.store.v1' && Array.isArray(state.classes));
    const classes = new Set(state.classes.map(value => { need(record(value) && typeof value.id === 'string'); return value.id; }));
    const materials = new Map<string, { row: Record<string, unknown>; value: Record<string, unknown> }>();
    for (const row of rows(get('shared-materials.sqlite'), 'SELECT * FROM shared_materials')) {
      const value = json(row.metadata); need(value.id === row.capture_id && value.classId === row.class_id && value.authorId === row.author_id && members.has(String(row.author_id)) && classes.has(String(row.class_id)), 'COLLECTION_BACKUP_CROSS_REFERENCE_INVALID');
      need(record(value.source) && record(value.source.audio));
      if (row.audio !== null) need(row.audio instanceof Uint8Array && row.audio.byteLength === value.source.audio.byteLength && hash(row.audio) === value.source.audio.sha256, 'COLLECTION_BACKUP_AUDIO_INVALID');
      need(value.audioReady === (row.audio !== null), 'COLLECTION_BACKUP_AUDIO_INVALID');
      materials.set(String(row.capture_id), { row, value });
    }
    for (const row of rows(get('shared-materials.sqlite'), 'SELECT capture_id FROM shared_revision_receipts')) need(materials.has(String(row.capture_id)), 'COLLECTION_BACKUP_CROSS_REFERENCE_INVALID');
    const interviews = new Set<string>();
    for (const row of rows(get('online-interviews.sqlite'), 'SELECT * FROM interviews')) { const value = json(row.data); need(value.id === row.id && value.classId === row.class_id && value.authorId === row.author_id && members.has(String(row.author_id)) && classes.has(String(row.class_id)), 'COLLECTION_BACKUP_CROSS_REFERENCE_INVALID'); interviews.add(String(row.id)); }
    for (const row of rows(get('online-interviews.sqlite'), 'SELECT * FROM interview_chunks')) {
      const value = json(row.metadata); need(interviews.has(String(row.interview_id)), 'COLLECTION_BACKUP_CROSS_REFERENCE_INVALID');
      if (row.audio !== null) need(row.audio instanceof Uint8Array && row.audio.byteLength === value.byteLength && hash(row.audio) === value.sha256, 'COLLECTION_BACKUP_AUDIO_INVALID');
    }
    for (const table of ['interview_provider_events', 'interview_classification_jobs', 'interview_followup_jobs']) for (const row of rows(get('online-interviews.sqlite'), `SELECT interview_id FROM ${table}`)) need(interviews.has(String(row.interview_id)), 'COLLECTION_BACKUP_CROSS_REFERENCE_INVALID');
    // The original database includes speech sources. Cold verification never
    // resumes a connection, registration or other provider operation.
    const speechDb = get('online-interviews.sqlite');
    verifyInterviewStreamBackup(speechDb,interviews,members);
    const speechTables = ['interview_speech_streams', 'interview_speech_operations', 'interview_speech_frames', 'interview_speech_events',
      'interview_speech_features', 'interview_speech_usage', 'interview_speech_groups'];
    const speechPresent = speechTables.filter(table => speechDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table));
    if (speechPresent.length) {
      need(speechPresent.length === speechTables.length, 'COLLECTION_BACKUP_SPEECH_INVALID');
      const streams = new Map<string, Record<string, unknown>>();
      const chunks = new Map(rows(speechDb, 'SELECT * FROM interview_chunks').map(row => [String(row.interview_id) + ':' + String(row.id), row]));
      for (const row of rows(speechDb, 'SELECT * FROM interview_speech_streams')) {
        const item = json(row.data);
        need(item.id === row.id && item.interviewId === row.interview_id && interviews.has(String(item.interviewId)) && members.has(String(item.actor))
          && Number.isSafeInteger(item.nextSequence) && Number(item.nextSequence) > 0
          && ['prepared', 'opening', 'open', 'finishing', 'completed', 'unknown', 'failed'].includes(String(item.state)), 'COLLECTION_BACKUP_SPEECH_INVALID');
        streams.set(String(row.id), item);
      }
      for (const row of rows(speechDb, 'SELECT * FROM interview_speech_frames')) {
        const item = json(row.data), parent = streams.get(String(row.stream_id));
        need(parent && item.streamId === row.stream_id && item.interviewId === parent.interviewId && item.sequence === row.sequence
          && Number.isFinite(item.startMs) && Number.isFinite(item.endMs) && Number(item.endMs) > Number(item.startMs)
          && row.audio instanceof Uint8Array && hash(row.audio) === item.sha256 && Array.isArray(item.chunkIds) && item.chunkIds.length > 0,
        'COLLECTION_BACKUP_SPEECH_INVALID');
        for (const id of item.chunkIds) { const source = chunks.get(String(parent.interviewId) + ':' + String(id));
          need(source?.audio instanceof Uint8Array && source.audio.byteLength > 0, 'COLLECTION_BACKUP_SPEECH_INVALID'); }
      }
      for (const row of rows(speechDb, 'SELECT * FROM interview_speech_operations')) {
        const item = json(row.data);
        need(item.id === row.operation_id && item.actor === row.actor && members.has(String(item.actor)) && interviews.has(String(item.interviewId))
          && ['running', 'completed', 'unknown', 'failed'].includes(String(item.state))
          && (item.streamId === undefined || streams.has(String(item.streamId))), 'COLLECTION_BACKUP_SPEECH_INVALID');
      }
      for (const row of rows(speechDb, 'SELECT * FROM interview_speech_events')) { need(streams.has(String(row.stream_id)), 'COLLECTION_BACKUP_SPEECH_INVALID'); json(row.data); }
      const profiles = new Set(rows(speechDb, 'SELECT id FROM interview_voiceprints').map(row => String(row.id)));
      for (const row of rows(speechDb, 'SELECT * FROM interview_speech_features')) {
        const item = json(row.data); need(item.profileId === row.profile_id && profiles.has(String(row.profile_id))
          && typeof item.featureId === 'string' && typeof item.groupId === 'string', 'COLLECTION_BACKUP_SPEECH_INVALID');
      }
      for (const row of rows(speechDb, 'SELECT * FROM interview_speech_usage')) {
        const item = json(row.data); need(row.id === 1 && Number.isFinite(item.audioMs) && Number.isSafeInteger(Number(item.audioMs)*16) && Number(item.audioMs) >= 0
          && Number.isSafeInteger(item.voiceprintRequests) && Number(item.voiceprintRequests) >= 0 && record(item.authorizations), 'COLLECTION_BACKUP_SPEECH_INVALID');
      }
      for (const row of rows(speechDb, 'SELECT * FROM interview_speech_groups')) { const item = json(row.data);
        need(typeof row.id === 'string' && ['pending', 'ready', 'unknown'].includes(String(item.state)), 'COLLECTION_BACKUP_SPEECH_INVALID'); }
    }
    const batches = new Map(rows(get('online-evidence.sqlite'), 'SELECT id,material_id FROM evidence_batches').map(row => [String(row.id), String(row.material_id)]));
    for (const table of ['evidence_heads', 'evidence_batches', 'evidence_receipts', 'evidence_jobs']) for (const row of rows(get('online-evidence.sqlite'), `SELECT * FROM ${table}`)) {
      need(materials.has(String(row.material_id)), 'COLLECTION_BACKUP_CROSS_REFERENCE_INVALID');
      if (table === 'evidence_heads' && row.current_batch_id !== null) need(batches.get(String(row.current_batch_id)) === row.material_id, 'COLLECTION_BACKUP_CROSS_REFERENCE_INVALID');
    }
    for (const table of ['guidance_states', 'guidance_jobs', 'guidance_receipts']) for (const row of rows(get('classroom-guidance.sqlite'), `SELECT class_id FROM ${table}`)) need(classes.has(String(row.class_id)), 'COLLECTION_BACKUP_CROSS_REFERENCE_INVALID');
    const jobs = new Map<string, Record<string, unknown>>();
    for (const row of rows(get('.collection-asr-jobs.sqlite'), 'SELECT * FROM asr_jobs')) {
      const job = json(row.payload); need(job.ticket === row.ticket && job.clientKey === row.client_key && job.generationKey === row.generation_key && record(job.metadata) && job.fingerprint === hash(JSON.stringify(job.metadata)), 'COLLECTION_BACKUP_ASR_INVALID');
      const metadata = validateMetadata(job.metadata, String(job.metadata.instanceId));
      need(ticketPattern.test(String(job.ticket)) && members.has(String(job.owner)) && job.clientKey === JSON.stringify([job.owner, metadata.asrJobId])
        && job.generationKey === JSON.stringify([job.owner, generationKey(metadata)]) && ['succeeded', 'failed', 'cancelled', 'processing', 'validating', 'queued', 'reserved'].includes(String(job.state))
        && ['responded', 'not_sent', 'unknown'].includes(String(job.outcome)) && (job.state !== 'succeeded' || record(job.result) && typeof job.result.text === 'string' && job.outcome === 'responded'), 'COLLECTION_BACKUP_ASR_INVALID');
      need(!['processing', 'validating', 'queued', 'reserved'].includes(String(job.state)), 'COLLECTION_BACKUP_ASR_UNSETTLED'); jobs.set(String(row.ticket), job);
    }
    const interviewDb = get('online-interviews.sqlite');
    if (interviewDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='interview_asr_sources'").get()) {
      for (const row of rows(interviewDb, 'SELECT * FROM interview_asr_sources')) {
        const parent = interviewDb.prepare('SELECT data FROM interviews WHERE id=?').get(String(row.interview_id)); need(parent, 'COLLECTION_BACKUP_CROSS_REFERENCE_INVALID');
        const session = json(parent.data), metadata = json(row.metadata), job = jobs.get(String(row.ticket));
        need(job && job.state === 'succeeded' && record(job.result) && canonicalAsrAck(job.metadata) === canonicalAsrAck(metadata)
          && job.owner === session.authorId && metadata.sessionId === session.id && metadata.stopReason === 'segment-boundary'
          && metadata.mimeType === 'audio/wav' && row.first_text === job.result.text && Array.isArray(session.turns), 'COLLECTION_BACKUP_ASR_INVALID');
        const turn = session.turns.find(value => record(value) && value.id === row.turn_id); need(record(turn) && record(turn.firstFinal) && turn.firstFinal.text === row.first_text, 'COLLECTION_BACKUP_ACK_INVALID');
        need(row.audio instanceof Uint8Array && row.audio.byteLength === metadata.byteLength && hash(row.audio) === metadata.sourceSha256, 'COLLECTION_BACKUP_AUDIO_INVALID');
        need(!materials.has(String(row.turn_id)), 'COLLECTION_BACKUP_CROSS_REFERENCE_INVALID');
        materials.set(String(row.turn_id), { row, value: { id: row.turn_id, authorId: session.authorId, classId: session.classId, version: 2, audioReady: true,
          source: { localSessionId: metadata.sessionId, draftId: metadata.draftId, attemptId: metadata.sourceAttemptId, durationMs: metadata.durationMs,
            audio: { sha256: metadata.sourceSha256, byteLength: metadata.byteLength, mimeType: metadata.mimeType } }, firstTranscript: { text: row.first_text, textSource: 'asr' } } });
      }
    }
    let acknowledgments = 0; const acknowledged = new Set<string>();
    if (coverage.firstTextAcknowledgments === 'included') for (const row of rows(get('asr-first-text-acks'), 'SELECT * FROM asr_first_text_acks')) {
      const receipt = validateAsrFirstTextAckReceipt(json(row.receipt)), job = jobs.get(receipt.ticket), material = materials.get(receipt.materialId);
      need(job && material && record(job.metadata) && record(job.result) && record(material.value.source) && record(material.value.firstTranscript), 'COLLECTION_BACKUP_ACK_INVALID');
      const source = material.value.source, first = material.value.firstTranscript;
      need(row.owner === receipt.owner && row.operation_id === receipt.operationId && row.ticket === receipt.ticket && job.owner === receipt.owner && job.state === 'succeeded'
        && material.value.authorId === receipt.owner && material.value.classId === receipt.classId && Number(material.value.version) >= receipt.materialVersion
        && receipt.metadataSha256 === job.fingerprint && receipt.resultSha256 === hash(canonicalAsrAck(job.result)) && receipt.textSha256 === hash(String(job.result.text))
        && receipt.sourceSha256 === job.metadata.sourceSha256 && receipt.sourceBytes === job.metadata.byteLength && receipt.mimeType === job.metadata.mimeType
        && source.localSessionId === job.metadata.sessionId && source.draftId === job.metadata.draftId && source.attemptId === job.metadata.sourceAttemptId
        && source.durationMs === job.metadata.durationMs && first.textSource === 'asr' && first.text === job.result.text
        && receipt.materialSourceSha256 === hash(canonicalAsrAck(source)) && receipt.firstTranscriptSha256 === hash(canonicalAsrAck(first))
        && record(source.audio) && source.audio.sha256 === receipt.sourceSha256 && source.audio.byteLength === receipt.sourceBytes && source.audio.mimeType === receipt.mimeType
        && material.row.audio instanceof Uint8Array && hash(material.row.audio) === receipt.sourceSha256
        && row.signature === asrAckInputSignature({ operationId: receipt.operationId, ticket: receipt.ticket, metadata: job.metadata as unknown as AsrMetadata, materialId: receipt.materialId }), 'COLLECTION_BACKUP_ACK_INVALID');
      acknowledgments++; acknowledged.add(receipt.ticket);
    }
    const succeeded = [...jobs.values()].filter(job => job.state === 'succeeded');
    const pending = succeeded.filter(job => !acknowledged.has(String(job.ticket)));
    if (pending.length) throw Object.assign(Error('BACKUP_FIRST_TEXT_UNACKNOWLEDGED'), { code: 'BACKUP_FIRST_TEXT_UNACKNOWLEDGED', pendingCount: pending.length, pendingTickets: pending.map(job => String(job.ticket)) });
    if (coverage.budget === 'included') get('budget').prepare('SELECT approval_ref,event_id,provider,reserved_usd,status,result FROM fusion_live_calls').all();
    return { classes: classes.size, materials: materials.size, interviews: interviews.size, asrJobs: jobs.size, succeededAsrJobs: succeeded.length, firstTextAcknowledgments: acknowledgments };
  } finally { for (const db of dbs.values()) db.close(); }
}
async function verifyPlainFiles(directory: string, entries: Record<string, PayloadEntry>, sourceInventory: ConsistentCollectionBackupManifest['sourceInventory']): Promise<ReadonlySet<string>> {
  const members = json((await file(resolve(directory, 'state/team-members.json'))).toString('utf8'));
  need(members.version === 1 && Array.isArray(members.members) && members.members.every(value => record(value) && typeof value.id === 'string' && digest(value.hash) && typeof value.revoked === 'boolean'), 'COLLECTION_BACKUP_MEMBERS_INVALID');
  need(new Set(members.members.map(value => (value as Record<string, unknown>).id)).size === members.members.length, 'COLLECTION_BACKUP_MEMBERS_INVALID');
  const authorization = json((await file(resolve(directory, 'state/authorization.json'))).toString('utf8'));
  need(authorization.version === 'kdl.m024.authorization.v1' && authorization.authorized === true && typeof authorization.batchId === 'string' && ticketPattern.test(authorization.batchId)
    && ['fictional-deployment-validation', 'kdl-team-classroom-trial'].includes(String(authorization.scope)) && authorization.maxDurationMs === 25000
    && typeof authorization.issuedAt === 'string' && typeof authorization.expiresAt === 'string' && Date.parse(authorization.issuedAt) < Date.parse(authorization.expiresAt)
    && (authorization.unlimited === true ? authorization.maxCalls === null : Number.isSafeInteger(authorization.maxCalls) && Number(authorization.maxCalls) >= 1), 'COLLECTION_BACKUP_AUTHORIZATION_INVALID');
  const batches = new Map<string, Record<string, unknown>>([[authorization.batchId, authorization]]);
  if (authorization.previousBatches !== undefined) { need(Array.isArray(authorization.previousBatches)); for (const previous of authorization.previousBatches) { need(record(previous) && typeof previous.batchId === 'string' && typeof previous.issuedAt === 'string' && typeof previous.expiresAt === 'string' && !batches.has(previous.batchId) && Date.parse(previous.issuedAt) < Date.parse(previous.expiresAt), 'COLLECTION_BACKUP_AUTHORIZATION_INVALID'); batches.set(previous.batchId, previous); } }
  const tickets = new Set<string>();
  for (const [name, entry] of Object.entries(entries)) if (!entry.database) {
    const value = json((await file(resolve(directory, name))).toString('utf8').replace(/^\uFEFF/, '')); plainShape(entry.role, value);
    if (entry.role === 'asr-dispatch') {
      const batch = batches.get(String(value.batchId)), at = Date.parse(String(value.reservedAt));
      need(batch && typeof value.ticket === 'string' && ticketPattern.test(value.ticket) && !tickets.has(value.ticket) && digest(value.sourceSha256)
        && typeof value.durationMs === 'number' && value.durationMs >= 800 && value.durationMs <= 25000
        && at >= Date.parse(String(batch.issuedAt)) && at < Date.parse(String(batch.expiresAt)), 'COLLECTION_BACKUP_DISPATCH_INVALID'); tickets.add(value.ticket);
    }
  }
  need(authorization.unlimited === true || tickets.size <= Number(authorization.maxCalls), 'COLLECTION_BACKUP_DISPATCH_INVALID');
  const authEntry = entries['budget/authorization.json'];
  if (authEntry) {
    const bytes = await file(resolve(directory, 'budget/authorization.json')), budgetAuth = json(bytes.toString('utf8').replace(/^\uFEFF/, ''));
    const fields = ['schema', 'authorized', 'dataClass', 'approvalRef', 'maxCalls', 'maxUsd', 'notBefore', 'expiresAt'];
    need(Object.keys(budgetAuth).sort().join(',') === fields.sort().join(',') && budgetAuth.schema === 'kdl.fusion.live-authorization.v1' && budgetAuth.authorized === true
      && budgetAuth.dataClass === 'fictional' && typeof budgetAuth.approvalRef === 'string' && Number.isSafeInteger(budgetAuth.maxCalls)
      && Number(budgetAuth.maxCalls) >= 2 && Number(budgetAuth.maxCalls) <= 400 && Number(budgetAuth.maxCalls) % 2 === 0
      && typeof budgetAuth.maxUsd === 'number' && budgetAuth.maxUsd > 0 && budgetAuth.maxUsd <= 20 && typeof budgetAuth.notBefore === 'number' && typeof budgetAuth.expiresAt === 'number'
      && Number.isFinite(budgetAuth.notBefore) && Number.isFinite(budgetAuth.expiresAt) && budgetAuth.notBefore < budgetAuth.expiresAt, 'COLLECTION_BACKUP_BUDGET_AUTHORIZATION_INVALID');
    if (entries['budget/activation.json']) {
      const active = json((await file(resolve(directory, 'budget/activation.json'))).toString('utf8').replace(/^\uFEFF/, '')), modern = active.schema === 'kdl.m028.analysis-activation.v2';
      const activationFields = ['schema', 'authorized', 'approvalRef', 'authorizationSha256', 'databasePath', 'notBefore', 'expiresAt', 'provider', 'model', 'scope', ...(modern ? ['tasks'] : [])];
      need(Object.keys(active).sort().join(',') === activationFields.sort().join(',') && (modern || active.schema === 'kdl.m028.classification-activation.v1') && active.authorized === true
        && active.approvalRef === budgetAuth.approvalRef && active.authorizationSha256 === hash(bytes) && typeof active.databasePath === 'string' && isAbsolute(active.databasePath)
        && sourceInventory.budgetPath && key(active.databasePath) === key(sourceInventory.budgetPath) && active.provider === 'deepseek' && active.model === 'deepseek-flash'
        && typeof active.notBefore === 'number' && typeof active.expiresAt === 'number' && Number.isFinite(active.notBefore) && Number.isFinite(active.expiresAt)
        && active.notBefore >= 0 && active.expiresAt > active.notBefore && active.expiresAt - active.notBefore <= 86400000
        && (modern ? active.scope === 'online-analysis' && Array.isArray(active.tasks) && active.tasks.length > 0 && new Set(active.tasks).size === active.tasks.length
          && active.tasks.every(task => ['shared_evidence_classification', 'classroom_guidance', 'interview_followup'].includes(String(task))) : active.scope === 'online-classification'), 'COLLECTION_BACKUP_BUDGET_ACTIVATION_INVALID');
    }
  } else need(!entries['budget/activation.json'], 'COLLECTION_BACKUP_BUDGET_AUTHORIZATION_INVALID');
  return new Set(members.members.map(value => String((value as Record<string, unknown>).id)));
}
async function exactFiles(directory: string, names: string[]): Promise<void> {
  const wanted = new Set(names), dirs = new Set<string>(['']);
  for (const name of names) { let parent = name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : ''; while (parent) { dirs.add(parent); parent = parent.includes('/') ? parent.slice(0, parent.lastIndexOf('/')) : ''; } }
  const found = new Set<string>();
  async function walk(at: string): Promise<void> { for (const child of await readdir(resolve(directory, at), { withFileTypes: true })) {
    const name = at ? at + '/' + child.name : child.name; need(safeName(name)); await noLinks(resolve(directory, name));
    if (child.isDirectory()) { need(dirs.has(name), 'COLLECTION_BACKUP_EXTRA_FILE'); await walk(name); }
    else { need(child.isFile() && wanted.has(name), 'COLLECTION_BACKUP_EXTRA_FILE'); found.add(name); }
  } }
  await walk(''); need(found.size === wanted.size, 'COLLECTION_BACKUP_FILE_MISSING');
}
export async function createConsistentCollectionBackup({ proof, targetDirectory, sourceScope }: { proof: unknown; targetDirectory: string; sourceScope?:unknown }): Promise<{ directory: string; manifestSha256: string; manifest: ConsistentCollectionBackupManifest }> {
  const run=()=>withFrozenRead(proof, async lease => {
    const extension=sourceScope===undefined?undefined:assertCollectionBackupSourceScope(sourceScope,proof,lease.inventory.stateDirectory);
    lease.assertCurrent(); const { inputs, coverage } = await inventory(lease,extension); lease.assertCurrent();
    // Reject key/config-shaped JSON before creating any output or copying it.
    for (const input of inputs.filter(value => !value.database)) plainShape(input.role, json((await file(input.source)).toString('utf8').replace(/^\uFEFF/, '')));
    lease.assertCurrent();
    const target = await newDirectory(targetDirectory, [lease.inventory.stateDirectory, ...inputs.map(input => input.source)]);
    const files: Record<string, PayloadEntry> = {}, original = new Map<string, string>();
    for (const input of inputs) {
      lease.assertCurrent(); const destination = resolve(target, input.destination); await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
      if (input.database) {
        await noLinks(input.source); const source = readDb(input.source);
        try {
          const before = logicalDatabase(source); await backup(source, destination); lease.assertCurrent();
          const owned = new DatabaseSync(destination); try { owned.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL'); need(logicalDatabase(owned).logicalSha256 === before.logicalSha256, 'COLLECTION_BACKUP_CHANGED'); } finally { owned.close(); }
          need(logicalDatabase(source).logicalSha256 === before.logicalSha256, 'COLLECTION_BACKUP_CHANGED'); original.set(input.source, before.logicalSha256);
          await chmod(destination, 0o600); await syncFile(destination); const bytes = await file(destination);
          files[input.destination] = { role: input.role, sha256: hash(bytes), size: bytes.length, database: before };
        } finally { source.close(); }
      } else { const bytes = await file(input.source); original.set(input.source, hash(bytes)); await writeNew(destination, bytes); files[input.destination] = { role: input.role, sha256: hash(bytes), size: bytes.length }; }
      lease.assertCurrent();
    }
    const members = await verifyPlainFiles(target, files, lease.inventory); const crossReferences = verifyReferences(target, files, coverage, members);
    if(sourceScope!==undefined)assertCollectionBackupSourceScope(sourceScope,proof,lease.inventory.stateDirectory);
    const after = await inventory(lease,extension); need(canonicalAsrAck(after.inputs) === canonicalAsrAck(inputs), 'COLLECTION_BACKUP_CHANGED');
    for (const input of inputs) { lease.assertCurrent(); if (input.database) { const db = readDb(input.source); try { need(logicalDatabase(db).logicalSha256 === original.get(input.source), 'COLLECTION_BACKUP_CHANGED'); } finally { db.close(); } } else need(hash(await file(input.source)) === original.get(input.source), 'COLLECTION_BACKUP_CHANGED'); }
    const manifest: ConsistentCollectionBackupManifest = { schema: sourceScope===undefined?SCHEMA:'kdl.collection.consistent-backup.v2', scope: lease.scope, wholeSystemConsistency: false, browserSnapshotIncluded: false,
      createdAt: new Date().toISOString(), dataNamespace: lease.dataNamespace, origin: lease.origin, operationId: lease.operationId, epoch: lease.epoch, rosterHash: lease.rosterHash,
      sourceInventory: { ...lease.inventory }, coverage, excludedAuthority: [...EXCLUDED, ...CONTROL_FILES], files, crossReferences };
    await exactFiles(target, Object.keys(files)); lease.assertCurrent(); const encoded = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
    await writeNew(resolve(target, MANIFEST), encoded); lease.assertCurrent();
    return { directory: target, manifestSha256: hash(encoded), manifest };
  });return sourceScope===undefined?run():withCollectionBackupSourceScopeRead(sourceScope,proof,run);
}
function validateManifest(value: unknown): asserts value is ConsistentCollectionBackupManifest {
  const fields = ['schema', 'scope', 'wholeSystemConsistency', 'browserSnapshotIncluded', 'createdAt', 'dataNamespace', 'origin', 'operationId', 'epoch', 'rosterHash', 'sourceInventory', 'coverage', 'excludedAuthority', 'files', 'crossReferences'];
  need(record(value) && [SCHEMA,'kdl.collection.consistent-backup.v2'].includes(String(value.schema)) && value.scope === 'owned-managed-cohort' && value.wholeSystemConsistency === false && value.browserSnapshotIncluded === false
    && Object.keys(value).sort().join(',') === fields.sort().join(',')
    && typeof value.createdAt === 'string' && Number.isFinite(Date.parse(value.createdAt)) && typeof value.dataNamespace === 'string' && typeof value.origin === 'string'
    && typeof value.operationId === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value.operationId) && Number.isSafeInteger(value.epoch) && Number(value.epoch) >= 1 && digest(value.rosterHash) && record(value.sourceInventory) && typeof value.sourceInventory.stateDirectory === 'string'
    && isAbsolute(value.sourceInventory.stateDirectory) && record(value.files) && record(value.coverage) && record(value.crossReferences) && Array.isArray(value.excludedAuthority));
  const files = value.files; need(Object.keys(files).length > 0 && new Set(Object.keys(files).map(name => name.toLowerCase())).size === Object.keys(files).length);
  for (const [name, entry] of Object.entries(files)) need(safeName(name) && record(entry) && typeof entry.role === 'string' && digest(entry.sha256) && Number.isSafeInteger(entry.size) && Number(entry.size) >= 0
    && (!entry.database || record(entry.database) && digest(entry.database.logicalSha256) && record(entry.database.tables) && Number.isSafeInteger(entry.database.userVersion)));
  need(value.coverage.budget === 'included' || value.coverage.budget === 'not-configured'); need(value.coverage.firstTextAcknowledgments === 'included' || value.coverage.firstTextAcknowledgments === 'not-configured');
  need(Object.keys(value.coverage).sort().join(',') === 'budget,firstTextAcknowledgments');
  for (const [name, path] of Object.entries(value.sourceInventory)) need(['stateDirectory', 'budgetPath', 'authorizationPath', 'activationPath', 'ackDatabasePath'].includes(name) && typeof path === 'string' && isAbsolute(path));
  need((value.coverage.budget === 'included') === (value.sourceInventory.budgetPath !== undefined));
  if (value.sourceInventory.budgetPath && value.schema===SCHEMA) need(inside(value.sourceInventory.stateDirectory, String(value.sourceInventory.budgetPath)));
  if (value.sourceInventory.ackDatabasePath) need(value.coverage.firstTextAcknowledgments === 'included' && (value.schema!==SCHEMA||inside(value.sourceInventory.stateDirectory, String(value.sourceInventory.ackDatabasePath))));
  need(canonicalAsrAck(value.excludedAuthority) === canonicalAsrAck([...EXCLUDED, ...CONTROL_FILES]));
  const required = new Map<string, string>(DB_NAMES.map(name => ['state/' + name, name]));
  required.set('state/team-members.json', 'team-members.json'); required.set('state/authorization.json', 'authorization.json');
  if (value.coverage.firstTextAcknowledgments === 'included') required.set('state/' + ACK, 'asr-first-text-acks');
  if (value.coverage.budget === 'included') required.set('budget/ledger.sqlite', 'budget');
  for (const [name, role] of required) need(record(files[name]) && files[name].role === role);
  for (const [name, entry] of Object.entries(files)) need(required.get(name) === (entry as PayloadEntry).role
    || /^state\/dispatch\/[1-9]\d*\.json$/.test(name) && (entry as PayloadEntry).role === 'asr-dispatch'
    || name === 'budget/authorization.json' && (entry as PayloadEntry).role === 'budget-authorizationPath'
    || name === 'budget/activation.json' && (entry as PayloadEntry).role === 'budget-activationPath');
  for (const [name, entry] of Object.entries(files)) need(Boolean((entry as PayloadEntry).database) === (DB_NAMES.some(db => name === 'state/' + db) || name === 'state/' + ACK || name === 'budget/ledger.sqlite'));
  need(Boolean(files['budget/authorization.json']) === (value.sourceInventory.authorizationPath !== undefined)); need(Boolean(files['budget/activation.json']) === (value.sourceInventory.activationPath !== undefined));
  const dispatch = Object.keys(files).filter(name => name.startsWith('state/dispatch/')).sort((a, b) => Number.parseInt(a.split('/').at(-1)!) - Number.parseInt(b.split('/').at(-1)!));
  need(dispatch.every((name, index) => name === `state/dispatch/${index + 1}.json`));
}
export async function verifyConsistentCollectionBackup({ directory, expectedManifestSha256 }: { directory: string; expectedManifestSha256?: string }): Promise<{ directory: string; manifestSha256: string; manifest: ConsistentCollectionBackupManifest }> {
  need(isAbsolute(directory)); const root = resolve(directory); await noLinks(root); const encoded = await file(resolve(root, MANIFEST)); const manifestSha256 = hash(encoded);
  if (expectedManifestSha256 !== undefined) need(digest(expectedManifestSha256) && manifestSha256 === expectedManifestSha256, 'COLLECTION_BACKUP_PIN_MISMATCH');
  const manifest: unknown = JSON.parse(encoded.toString('utf8')); validateManifest(manifest);
  await exactFiles(root, [...Object.keys(manifest.files), MANIFEST]);
  for (const [name, entry] of Object.entries(manifest.files)) { const bytes = await file(resolve(root, name)); need(bytes.length === entry.size && hash(bytes) === entry.sha256, 'COLLECTION_BACKUP_HASH_MISMATCH');
    if (entry.database) { const db = readDb(resolve(root, name)); try { need(canonicalAsrAck(logicalDatabase(db)) === canonicalAsrAck(entry.database), 'COLLECTION_BACKUP_DATABASE_INVALID'); } finally { db.close(); } }
  }
  const members = await verifyPlainFiles(root, manifest.files, manifest.sourceInventory); need(canonicalAsrAck(verifyReferences(root, manifest.files, manifest.coverage, members)) === canonicalAsrAck(manifest.crossReferences), 'COLLECTION_BACKUP_CROSS_REFERENCE_INVALID');
  // Cross-database checks yield and reopen files. Re-pin every payload after
  // those checks instead of treating an earlier per-file hash as still current.
  await verifyPayloadPins(root, manifest.files);
  await exactFiles(root, [...Object.keys(manifest.files), MANIFEST]);
  need(hash(await file(resolve(root, MANIFEST))) === manifestSha256, 'COLLECTION_BACKUP_CHANGED');
  return { directory: root, manifestSha256, manifest };
}
export async function restoreConsistentCollectionBackup({ directory, targetDirectory, expectedManifestSha256 }: { directory: string; targetDirectory: string; expectedManifestSha256: string }): Promise<{ directory: string; stateDirectory: string; budgetPath?: string; manifestSha256: string; automaticallyStarted: false; authorityRestored: false }> {
  need(digest(expectedManifestSha256), 'COLLECTION_BACKUP_PIN_REQUIRED'); const verified = await verifyConsistentCollectionBackup({ directory, expectedManifestSha256 });
  const target = await newDirectory(targetDirectory, [verified.directory, ...Object.values(verified.manifest.sourceInventory).filter((value): value is string => typeof value === 'string')]);
  await createCollectionRecoveryHold({ directory: target, sourceManifestSha256: expectedManifestSha256, kind: 'backend' });
  for (const [name, entry] of Object.entries(verified.manifest.files)) {
    const source = resolve(verified.directory, name), destination = resolve(target, name); await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    const bytes = await file(source); need(hash(bytes) === entry.sha256 && bytes.length === entry.size, 'COLLECTION_BACKUP_CHANGED');
    await copyFile(source, destination, constants.COPYFILE_EXCL); await chmod(destination, 0o600); await syncFile(destination); need(hash(await file(destination)) === entry.sha256, 'COLLECTION_BACKUP_CHANGED');
  }
  const members = await verifyPlainFiles(target, verified.manifest.files, verified.manifest.sourceInventory); verifyReferences(target, verified.manifest.files, verified.manifest.coverage, members);
  await verifyPayloadPins(target, verified.manifest.files);
  await exactFiles(target, [...Object.keys(verified.manifest.files), collectionRecoveryHoldName]);
  await verifyConsistentCollectionBackup({ directory: verified.directory, expectedManifestSha256 });
  await writeNew(resolve(target, 'restore-receipt.json'), Buffer.from(JSON.stringify({ schema: 'kdl.collection.consistent-restore.v1', sourceManifestSha256: expectedManifestSha256,
    restoredAt: new Date().toISOString(), selectionStreamGeneration: randomUUID(), scope: verified.manifest.scope, automaticallyStarted: false, authorityRestored: false, originalBindingsUnchanged: true }) + '\n'));
  return { directory: target, stateDirectory: resolve(target, 'state'), ...(verified.manifest.coverage.budget === 'included' ? { budgetPath: resolve(target, 'budget/ledger.sqlite') } : {}), manifestSha256: expectedManifestSha256, automaticallyStarted: false, authorityRestored: false };
}

async function verifyPayloadPins(directory: string, entries: Record<string, PayloadEntry>): Promise<void> {
  for (const [name, entry] of Object.entries(entries)) {
    const bytes = await file(resolve(directory, name));
    need(bytes.length === entry.size && hash(bytes) === entry.sha256, 'COLLECTION_BACKUP_CHANGED');
  }
}

/** Independently verifies a cold restore against an externally pinned original
 * manifest. No original source package is required and nothing is activated. */
export async function verifyRestoredConsistentCollectionBackup({ directory, sourceManifestPath, expectedManifestSha256 }: {
  directory: string; sourceManifestPath: string; expectedManifestSha256: string;
}): Promise<{ directory: string; manifestSha256: string; manifest: ConsistentCollectionBackupManifest; crossReferences: Record<string, number>; automaticallyStarted: false; authorityRestored: false }> {
  need(isAbsolute(directory) && isAbsolute(sourceManifestPath) && digest(expectedManifestSha256), 'COLLECTION_BACKUP_PIN_REQUIRED');
  const root = resolve(directory), manifestBytes = await file(resolve(sourceManifestPath));
  need(hash(manifestBytes) === expectedManifestSha256, 'COLLECTION_BACKUP_PIN_MISMATCH');
  const decoded: unknown = JSON.parse(manifestBytes.toString('utf8')); validateManifest(decoded); const manifest = decoded;
  await noLinks(root);
  await verifyCollectionRecoveryHold({ directory: root, sourceManifestSha256: expectedManifestSha256, kind: 'backend' });
  const expected = [...Object.keys(manifest.files), collectionRecoveryHoldName, 'restore-receipt.json'];
  await exactFiles(root, expected);
  const holdBytes = await file(resolve(root, collectionRecoveryHoldName)), receiptBytes = await file(resolve(root, 'restore-receipt.json'));
  const receipt: unknown = JSON.parse(receiptBytes.toString('utf8'));
  need(record(receipt) && Object.keys(receipt).sort().join(',') === ['schema', 'sourceManifestSha256', 'restoredAt', 'scope', 'automaticallyStarted', 'authorityRestored', 'originalBindingsUnchanged', ...(Object.hasOwn(receipt, 'selectionStreamGeneration') ? ['selectionStreamGeneration'] : [])].sort().join(',')
    && receipt.schema === 'kdl.collection.consistent-restore.v1' && receipt.sourceManifestSha256 === expectedManifestSha256
    && receipt.scope === manifest.scope && typeof receipt.restoredAt === 'string' && Number.isFinite(Date.parse(receipt.restoredAt))
    && (!Object.hasOwn(receipt, 'selectionStreamGeneration') || typeof receipt.selectionStreamGeneration === 'string' && /^[a-f0-9-]{36}$/.test(receipt.selectionStreamGeneration))
    && receipt.automaticallyStarted === false && receipt.authorityRestored === false && receipt.originalBindingsUnchanged === true, 'COLLECTION_RESTORE_RECEIPT_INVALID');
  for (const [name, entry] of Object.entries(manifest.files)) {
    const bytes = await file(resolve(root, name)); need(bytes.length === entry.size && hash(bytes) === entry.sha256, 'COLLECTION_BACKUP_HASH_MISMATCH');
    if (entry.database) { const db = readDb(resolve(root, name)); try { need(canonicalAsrAck(logicalDatabase(db)) === canonicalAsrAck(entry.database), 'COLLECTION_BACKUP_DATABASE_INVALID'); } finally { db.close(); } }
  }
  const members = await verifyPlainFiles(root, manifest.files, manifest.sourceInventory), crossReferences = verifyReferences(root, manifest.files, manifest.coverage, members);
  need(canonicalAsrAck(crossReferences) === canonicalAsrAck(manifest.crossReferences), 'COLLECTION_BACKUP_CROSS_REFERENCE_INVALID');
  await verifyPayloadPins(root, manifest.files); await exactFiles(root, expected);
  need((await file(resolve(root, collectionRecoveryHoldName))).equals(holdBytes) && (await file(resolve(root, 'restore-receipt.json'))).equals(receiptBytes)
    && hash(await file(resolve(sourceManifestPath))) === expectedManifestSha256, 'COLLECTION_BACKUP_CHANGED');
  return { directory: root, manifestSha256: expectedManifestSha256, manifest, crossReferences, automaticallyStarted: false, authorityRestored: false };
}
