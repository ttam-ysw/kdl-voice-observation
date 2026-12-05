import { chmod, lstat } from 'node:fs/promises';
import { lstatSync } from 'node:fs';
import { parse, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { validateBackgroundDirectory } from './background-lease.mjs';
import { ensureNoLinks } from '../../scripts/files.mjs';
import { generationKey, sha256, ticketPattern, validateMetadata } from './asr-contract.mjs';
import { beginCollectionWrite, assertCollectionConstructionAdmission } from './writer-maintenance.mjs';
import type { AsrJournal, AsrStoredJob, JobState } from '../types/asr-jobs.ts';

function fail(code: string): never { throw Object.assign(new Error(code), { code }); }
const states: ReadonlySet<string> = new Set<JobState>(['reserved', 'queued', 'validating', 'processing', 'succeeded', 'failed', 'cancelled']);
const recordKeys = ['ticket', 'metadata', 'fingerprint', 'owner', 'clientKey', 'generationKey', 'state', 'outcome', 'createdAt', 'updatedAt', 'expiresAt'];
const optionalKeys = ['error', 'result', 'audioEvidence'];
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Validate the new private format without converting any preexisting database. */
function checked(value: unknown): AsrStoredJob {
  if (!object(value) || recordKeys.some(key => !Object.hasOwn(value, key))
    || Object.keys(value).some(key => !recordKeys.includes(key) && !optionalKeys.includes(key))
    || typeof value.ticket !== 'string' || !ticketPattern.test(value.ticket)
    || typeof value.owner !== 'string' || value.owner.length > 200 || /[\0\r\n]/.test(value.owner)
    || !states.has(String(value.state)) || !['not_sent', 'unknown', 'responded'].includes(String(value.outcome))
    || !object(value.metadata) || typeof value.metadata.instanceId !== 'string' || !ticketPattern.test(value.metadata.instanceId)) fail('ASR_JOURNAL_INVALID');
  const metadata = validateMetadata(value.metadata, value.metadata.instanceId);
  if (value.fingerprint !== sha256(JSON.stringify(metadata)) || value.clientKey !== JSON.stringify([value.owner, metadata.asrJobId])
    || value.generationKey !== JSON.stringify([value.owner, generationKey(metadata)])) fail('ASR_JOURNAL_INVALID');
  for (const key of ['createdAt', 'updatedAt', 'expiresAt']) if (typeof value[key] !== 'number' || !Number.isSafeInteger(value[key]) || value[key] < 0) fail('ASR_JOURNAL_INVALID');
  if ((value.updatedAt as number) < (value.createdAt as number) || (value.expiresAt as number) < (value.createdAt as number)) fail('ASR_JOURNAL_INVALID');
  if (value.error !== undefined && (typeof value.error !== 'string' || !/^[A-Z][A-Z0-9_]{0,95}$/.test(value.error))) fail('ASR_JOURNAL_INVALID');
  if (value.result !== undefined) {
    if (!object(value.result) || typeof value.result.text !== 'string' || !value.result.text.trim()
      || Object.keys(value.result).some(key => !['text', 'providerRequestId', 'usageDurationSeconds', 'providerLogId', 'upstreamLatencyMs'].includes(key))) fail('ASR_JOURNAL_INVALID');
  }
  if (value.state === 'succeeded' && (value.result === undefined || value.outcome !== 'responded')
    || value.state !== 'succeeded' && value.result !== undefined || value.state === 'processing' && value.outcome !== 'unknown'
    || ['reserved', 'queued', 'validating'].includes(String(value.state)) && value.outcome !== 'not_sent') fail('ASR_JOURNAL_INVALID');
  if (value.audioEvidence !== undefined) {
    const audio = value.audioEvidence, fields = ['sourceSha256', 'sourceBytes', 'sourceMimeType', 'codec', 'measuredDurationMs', 'durationDeltaMs', 'durationToleranceMs', 'converted', 'uploadSha256', 'uploadBytes', 'uploadFormat'];
    if (!object(audio) || Object.keys(audio).sort().join(',') !== fields.sort().join(',') || audio.sourceSha256 !== metadata.sourceSha256
      || audio.sourceBytes !== metadata.byteLength || audio.sourceMimeType !== metadata.mimeType || typeof audio.converted !== 'boolean'
      || typeof audio.uploadSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(audio.uploadSha256)
      || ['codec', 'uploadFormat'].some(key => typeof audio[key] !== 'string' || (audio[key] as string).length > 128)
      || ['sourceBytes', 'measuredDurationMs', 'durationDeltaMs', 'durationToleranceMs', 'uploadBytes'].some(key => typeof audio[key] !== 'number' || !Number.isFinite(audio[key]))) fail('ASR_JOURNAL_INVALID');
  }
  // Values are checked above; cloning ensures callers cannot mutate cached state.
  return JSON.parse(JSON.stringify(value)) as AsrStoredJob;
}

function syncNoLinks(path: string): void {
  let current = parse(path).root;
  for (const part of ['', ...relative(current, path).split(sep)]) {
    if (part) current = resolve(current, part);
    try { if (lstatSync(current).isSymbolicLink()) fail('ASR_JOURNAL_INVALID'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  }
}

/** Own one private ASR journal for a host lifetime, separately from task workers. */
export async function openAsrJournal({ directory, publicDirectory, capacity = 10000 }: {
  directory: string; publicDirectory?: string; capacity?: number; wallNow?: () => number;
}): Promise<AsrJournal> {
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 100000) fail('ASR_JOURNAL_INVALID');
  const root = await validateBackgroundDirectory(directory, publicDirectory);
  assertCollectionConstructionAdmission(root);
  const path = resolve(root, '.collection-asr-jobs.sqlite'), ownerPath = resolve(root, '.collection-asr-owner.sqlite');
  for (const file of [path, ownerPath]) for (const suffix of ['', '-journal', '-wal', '-shm']) {
    await ensureNoLinks(parse(file).root, file + suffix, { allowMissing: true });
    try { if (!(await lstat(file + suffix)).isFile()) fail('ASR_JOURNAL_INVALID'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  let owner: DatabaseSync | undefined, database: DatabaseSync | undefined;
  let held = false;
  try {
    owner = new DatabaseSync(ownerPath); await chmod(ownerPath, 0o600);
    try { owner.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE'); held = true; }
    catch (error) { if (/locked|busy/i.test((error as Error).message)) fail('ASR_JOURNAL_OWNER_BUSY'); throw error; }
    database = new DatabaseSync(path); await chmod(path, 0o600);
    database.exec('PRAGMA busy_timeout=0; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
    const tables = database.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    const version = database.prepare('PRAGMA user_version').get() as { user_version: number };
    if (tables.length === 0 && version.user_version === 0) database.exec('BEGIN IMMEDIATE; CREATE TABLE asr_jobs(ticket TEXT PRIMARY KEY,client_key TEXT NOT NULL UNIQUE,generation_key TEXT NOT NULL UNIQUE,payload TEXT NOT NULL); PRAGMA user_version=1; COMMIT');
    else if (version.user_version !== 1 || tables.length !== 1 || tables[0]?.name !== 'asr_jobs'
      || JSON.stringify(database.prepare('PRAGMA table_info(asr_jobs)').all().map(row => [row.name, row.type, row.notnull, row.pk]))
      !== JSON.stringify([['ticket', 'TEXT', 0, 1], ['client_key', 'TEXT', 1, 0], ['generation_key', 'TEXT', 1, 0], ['payload', 'TEXT', 1, 0]])) fail('ASR_JOURNAL_INVALID');
    const connection = database;
    function requireHeld(): void {
      if (!held) fail('ASR_JOURNAL_CLOSED');
      for (const file of [path, ownerPath]) for (const suffix of ['', '-wal', '-shm', '-journal']) syncNoLinks(file + suffix);
    }
    function readAll(): AsrStoredJob[] {
      requireHeld();
      try {
        const count = connection.prepare('SELECT count(*) AS count FROM asr_jobs').get() as { count: number };
        if (count.count > capacity) fail('ASR_JOURNAL_CAPACITY');
        return connection.prepare('SELECT ticket,client_key,generation_key,payload FROM asr_jobs ORDER BY rowid').all().map(row => {
          if (typeof row.payload !== 'string' || Buffer.byteLength(row.payload) > 512 * 1024) fail('ASR_JOURNAL_INVALID');
          const result = checked(JSON.parse(row.payload));
          if (result.ticket !== row.ticket || result.clientKey !== row.client_key || result.generationKey !== row.generation_key) fail('ASR_JOURNAL_INVALID');
          return result;
        });
      } catch (error) { if ((error as { code?: string }).code === 'ASR_JOURNAL_CAPACITY') throw error; fail('ASR_JOURNAL_INVALID'); }
    }
    const journal: AsrJournal = { path, capacity, get held() { return held; }, readAll,
      readJob(ticket) {
        requireHeld();
        if (!ticketPattern.test(ticket)) fail('ASR_JOURNAL_INVALID');
        try {
          const row = connection.prepare('SELECT ticket,client_key,generation_key,payload FROM asr_jobs WHERE ticket=?').get(ticket);
          if (!row) return undefined;
          if (typeof row.payload !== 'string' || Buffer.byteLength(row.payload) > 512 * 1024) fail('ASR_JOURNAL_INVALID');
          const result = checked(JSON.parse(row.payload));
          if (result.ticket !== row.ticket || result.clientKey !== row.client_key || result.generationKey !== row.generation_key) fail('ASR_JOURNAL_INVALID');
          return result;
        } catch { fail('ASR_JOURNAL_INVALID'); }
      },
      write(input) {
        requireHeld(); const record = checked(input), payload = JSON.stringify(record);
        if (Buffer.byteLength(payload) > 512 * 1024) fail('ASR_JOURNAL_INVALID');
        const releaseWrite = beginCollectionWrite(root);
        let transaction = false;
        try {
          connection.exec('BEGIN IMMEDIATE'); transaction = true;
          const previous = connection.prepare('SELECT payload FROM asr_jobs WHERE ticket=?').get(record.ticket) as { payload: string } | undefined;
          if (!previous) {
            const count = connection.prepare('SELECT count(*) AS count FROM asr_jobs').get() as { count: number };
            if (count.count >= capacity) fail('ASR_JOURNAL_CAPACITY');
            connection.prepare('INSERT INTO asr_jobs VALUES(?,?,?,?)').run(record.ticket, record.clientKey, record.generationKey, payload);
          } else {
            const old = checked(JSON.parse(previous.payload));
            if (old.fingerprint !== record.fingerprint || old.owner !== record.owner || old.clientKey !== record.clientKey || old.generationKey !== record.generationKey || old.createdAt !== record.createdAt) fail('ASR_JOURNAL_IDENTITY_CONFLICT');
            connection.prepare('UPDATE asr_jobs SET payload=? WHERE ticket=?').run(payload, record.ticket);
          }
          const actual = connection.prepare('SELECT payload FROM asr_jobs WHERE ticket=?').get(record.ticket) as { payload: string } | undefined;
          if (actual?.payload !== payload) fail('ASR_JOURNAL_INVALID');
          connection.exec('COMMIT'); transaction = false;
          // Verify after COMMIT as well as inside the transaction.
          const committed = connection.prepare('SELECT payload FROM asr_jobs WHERE ticket=?').get(record.ticket) as { payload: string } | undefined;
          if (committed?.payload !== payload) fail('ASR_JOURNAL_INVALID');
        } catch (error) {
          if (transaction) { try { connection.exec('ROLLBACK'); } catch { /* Retain the original failure. */ } }
          throw error;
        } finally { releaseWrite(); }
      },
      close() { if (!held) return; connection.close(); held = false; try { owner!.exec('ROLLBACK'); } finally { owner!.close(); owner = undefined; } },
    };
    readAll(); return journal;
  } catch (error) {
    try { database?.close(); } finally { try { if (held) owner?.exec('ROLLBACK'); } finally { owner?.close(); held = false; } }
    if (['ASR_JOURNAL_OWNER_BUSY', 'ASR_JOURNAL_CAPACITY'].includes((error as { code?: string }).code ?? '')) throw error;
    fail('ASR_JOURNAL_INVALID');
  }
}
