import { DatabaseSync } from 'node:sqlite';
import { chmod, lstat } from 'node:fs/promises';
import { lstatSync } from 'node:fs';
import { parse, relative, resolve, sep } from 'node:path';
import { validateBackgroundDirectory } from './background-lease.mjs';
import { beginCollectionWrite } from './writer-maintenance.mjs';
import { ensureNoLinks } from '../../scripts/files.mjs';
import { ASR_LIMITS } from '../../config/asr.mjs';
import { fail, sha256, ticketPattern, validateMetadata } from './asr-contract.mjs';
import type { AsrJournal, AsrStoredJob } from '../types/asr-jobs.ts';
import type { AsrMetadata } from '../types/asr-contract.ts';
import type { AsrAckSourcePort, AsrFirstTextAckInput, AsrFirstTextAckReceipt, AsrFirstTextAck } from '../types/asr-first-text-ack.ts';
export type { AsrAckSourcePort, AsrFirstTextAckInput, AsrFirstTextAckReceipt, AsrFirstTextAckPending, AsrFirstTextAck } from '../types/asr-first-text-ack.ts';

export const ASR_FIRST_TEXT_ACK_FILE = '.collection-asr-first-text-acks.sqlite';
export const ASR_FIRST_TEXT_ACK_BODY_BYTES = ASR_LIMITS.metadataBytes + 512;
export const ASR_FIRST_TEXT_ACK_SCHEMA = 'kdl.asr.first-text-ack.v1';
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
/** Stable private hashes; no text normalization or array reordering. */
export function canonicalAsrAck(value: unknown): string {
  return JSON.stringify(value, (_key: string, item: unknown): unknown => object(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}
export function asrAckInputSignature(input: AsrFirstTextAckInput): string { return sha256(canonicalAsrAck(input)); }
const receiptKeys = ['schema', 'scope', 'browserLocalSaved', 'operationId', 'owner', 'ticket', 'materialId', 'classId',
  'metadataSha256', 'resultSha256', 'textSha256', 'sourceSha256', 'sourceBytes', 'mimeType', 'materialSourceSha256',
  'firstTranscriptSha256', 'materialVersion', 'acknowledgedAt'];
/** Used by offline backup verification too; this does not grant write authority. */
export function validateAsrFirstTextAckReceipt(value: unknown): AsrFirstTextAckReceipt {
  if (!object(value) || Object.keys(value).sort().join(',') !== [...receiptKeys].sort().join(',')
    || value.schema !== ASR_FIRST_TEXT_ACK_SCHEMA || value.scope !== 'server-material-saved' || value.browserLocalSaved !== false
    || !identifier(value.operationId) || !identifier(value.owner) || !identifier(value.materialId) || !identifier(value.classId)
    || typeof value.ticket !== 'string' || !ticketPattern.test(value.ticket)
    || ['metadataSha256', 'resultSha256', 'textSha256', 'sourceSha256', 'materialSourceSha256', 'firstTranscriptSha256'].some(key => !digest(value[key]))
    || !Number.isSafeInteger(value.sourceBytes) || Number(value.sourceBytes) < 16 || Number(value.sourceBytes) > ASR_LIMITS.audioBytes
    || typeof value.mimeType !== 'string' || !Number.isSafeInteger(value.materialVersion) || Number(value.materialVersion) < 2
    || typeof value.acknowledgedAt !== 'string' || !Number.isFinite(Date.parse(value.acknowledgedAt))) fail('IDENTITY_CONFLICT');
  return structuredClone(value) as unknown as AsrFirstTextAckReceipt;
}
function syncPaths(path: string): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const target = path + suffix; let current = parse(target).root;
    for (const part of ['', ...relative(current, target).split(sep)]) {
      if (part) current = resolve(current, part);
      try { if (lstatSync(current).isSymbolicLink()) fail('ASR_DISABLED', 'unknown'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') break; throw error; }
    }
  }
}
function readMaterial<T>(read: () => T): T {
  try { return read(); }
  catch (error) {
    const value = (error as { code?: unknown }).code;
    const code = typeof value === 'string' ? value.replace(/^ONLINE_MATERIAL_/, '') : undefined;
    if (['NOT_FOUND', 'FORBIDDEN', 'UNAUTHORIZED'].includes(code ?? '')) fail('UNAUTHORIZED');
    if (['NOT_READY', 'BUSY'].includes(code ?? '')) fail('BUSY');
    if (['CORRUPT', 'CONFLICT', 'INVALID'].includes(code ?? '')) fail('IDENTITY_CONFLICT');
    fail('ASR_DISABLED', 'unknown');
  }
}

/** A receipt proves server material storage only, never browser-local saving. */
export async function openAsrFirstTextAck({ directory, publicDirectory, journal, materials, now = Date.now, beforeWrite }: {
  directory: string; publicDirectory?: string;
  journal: AsrJournal; materials: AsrAckSourcePort;
  now?: () => number; beforeWrite?: () => void;
}): Promise<AsrFirstTextAck> {
  const root = await validateBackgroundDirectory(directory, publicDirectory);
  if (!journal.held || typeof journal.readJob !== 'function' || typeof materials.material !== 'function' || typeof materials.audio !== 'function') fail('ASR_DISABLED');
  const path = resolve(root, ASR_FIRST_TEXT_ACK_FILE);
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    await ensureNoLinks(parse(path).root, path + suffix, { allowMissing: true });
    try { if (!(await lstat(path + suffix)).isFile()) fail('ASR_DISABLED'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  const releaseOpen = beginCollectionWrite(root);
  let database: DatabaseSync | undefined;
  try {
    beforeWrite?.(); database = new DatabaseSync(path);
    await chmod(path, 0o600);
    database.exec('PRAGMA busy_timeout=0; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS asr_first_text_acks(owner TEXT NOT NULL,operation_id TEXT NOT NULL,ticket TEXT NOT NULL UNIQUE,signature TEXT NOT NULL,receipt TEXT NOT NULL,PRIMARY KEY(owner,operation_id));');
  } catch { database?.close(); fail('ASR_DISABLED', 'unknown'); }
  finally { releaseOpen(); }
  const connection = database; let closed = false;
  function requireOpen(): void { if (closed || !journal.held) fail('ASR_DISABLED', 'unknown'); syncPaths(path); }
  function storedReceipt(row: Record<string, unknown> | undefined): AsrFirstTextAckReceipt | undefined {
    if (!row) return undefined;
    if (typeof row.receipt !== 'string' || Buffer.byteLength(row.receipt) > 16384 || !digest(row.signature)) fail('IDENTITY_CONFLICT');
    let parsed: unknown; try { parsed = JSON.parse(row.receipt); } catch { fail('IDENTITY_CONFLICT'); }
    const receipt = validateAsrFirstTextAckReceipt(parsed);
    if (row.owner !== receipt.owner || row.operation_id !== receipt.operationId || row.ticket !== receipt.ticket) fail('IDENTITY_CONFLICT');
    return receipt;
  }
  function readJob(ticket: string): AsrStoredJob {
    let job: AsrStoredJob | undefined;
    try { job = journal.readJob(ticket); } catch { fail('ASR_DISABLED', 'unknown'); }
    if (!job) fail('JOB_UNKNOWN_OR_EXPIRED', 'unknown'); return job;
  }
  function verifyBinding(receipt: AsrFirstTextAckReceipt, job: AsrStoredJob): void {
    if (job.state !== 'succeeded' || !job.result || job.owner !== receipt.owner || job.fingerprint !== receipt.metadataSha256
      || receipt.resultSha256 !== sha256(canonicalAsrAck(job.result)) || receipt.textSha256 !== sha256(job.result.text)
      || receipt.sourceSha256 !== job.metadata.sourceSha256 || receipt.sourceBytes !== job.metadata.byteLength || receipt.mimeType !== job.metadata.mimeType) fail('IDENTITY_CONFLICT');
  }
  const service: AsrFirstTextAck = { path,
    acknowledge(actor, input) {
      requireOpen();
      if (!identifier(actor) || !object(input) || Object.keys(input).sort().join(',') !== 'materialId,metadata,operationId,ticket'
        || !identifier(input.operationId) || !identifier(input.materialId) || typeof input.ticket !== 'string' || !ticketPattern.test(input.ticket)) fail('INVALID_REQUEST');
      const job = readJob(input.ticket); if (job.owner !== actor) fail('UNAUTHORIZED');
      const metadata = validateMetadata(input.metadata, job.metadata.instanceId);
      if (Object.keys(job.metadata).some(key => metadata[key as keyof AsrMetadata] !== job.metadata[key as keyof AsrMetadata])) fail('UNAUTHORIZED');
      if (job.state !== 'succeeded' || !job.result) fail('BUSY', job.outcome);
      const request: AsrFirstTextAckInput = { operationId: input.operationId, ticket: input.ticket, metadata, materialId: input.materialId };
      const material = readMaterial(() => materials.material(actor, request.materialId));
      const source = material.source, first = material.firstTranscript;
      if (material.id !== request.materialId || material.authorId !== actor || source.localSessionId !== metadata.sessionId
        || source.draftId !== metadata.draftId || source.attemptId !== metadata.sourceAttemptId
        || source.audio.sha256 !== metadata.sourceSha256 || source.audio.byteLength !== metadata.byteLength || source.audio.mimeType !== metadata.mimeType
        || source.durationMs !== metadata.durationMs || !material.audioReady || !first || first.textSource !== 'asr'
        || first.text !== job.result.text) fail('IDENTITY_CONFLICT');
      const audio = readMaterial(() => materials.audio(actor, request.materialId));
      try {
        if (!Buffer.isBuffer(audio.bytes) || audio.bytes.length !== metadata.byteLength || sha256(audio.bytes) !== metadata.sourceSha256
          || audio.sha256 !== metadata.sourceSha256 || audio.mimeType !== metadata.mimeType) fail('IDENTITY_CONFLICT');
      } finally { audio.bytes.fill(0); }
      const signature = asrAckInputSignature(request);
      // This callback is a trusted local fence, never an HTTP-provided boolean.
      const releaseWrite = beginCollectionWrite(root); let transaction = false;
      try {
        beforeWrite?.(); connection.exec('BEGIN IMMEDIATE'); transaction = true;
        const previous = connection.prepare('SELECT * FROM asr_first_text_acks WHERE owner=? AND operation_id=?').get(actor, request.operationId);
        if (previous) {
          if (previous.signature !== signature) fail('IDENTITY_CONFLICT');
          const receipt = storedReceipt(previous); if (!receipt) fail('IDENTITY_CONFLICT'); verifyBinding(receipt, job);
          if (receipt.materialSourceSha256 !== sha256(canonicalAsrAck(source)) || receipt.firstTranscriptSha256 !== sha256(canonicalAsrAck(first))) fail('IDENTITY_CONFLICT');
          connection.exec('COMMIT'); transaction = false; return receipt;
        }
        if (connection.prepare('SELECT ticket FROM asr_first_text_acks WHERE ticket=?').get(request.ticket)) fail('IDENTITY_CONFLICT');
        const receipt = validateAsrFirstTextAckReceipt({ schema: ASR_FIRST_TEXT_ACK_SCHEMA, scope: 'server-material-saved', browserLocalSaved: false,
          operationId: request.operationId, owner: actor, ticket: request.ticket, materialId: material.id, classId: material.classId,
          metadataSha256: job.fingerprint, resultSha256: sha256(canonicalAsrAck(job.result)), textSha256: sha256(job.result.text),
          sourceSha256: metadata.sourceSha256, sourceBytes: metadata.byteLength, mimeType: metadata.mimeType,
          materialSourceSha256: sha256(canonicalAsrAck(source)), firstTranscriptSha256: sha256(canonicalAsrAck(first)),
          materialVersion: material.version, acknowledgedAt: new Date(now()).toISOString() });
        const encoded = JSON.stringify(receipt);
        connection.prepare('INSERT INTO asr_first_text_acks VALUES(?,?,?,?,?)').run(actor, request.operationId, request.ticket, signature, encoded);
        const saved = connection.prepare('SELECT receipt FROM asr_first_text_acks WHERE owner=? AND operation_id=?').get(actor, request.operationId);
        if (saved?.receipt !== encoded) fail('IDENTITY_CONFLICT');
        connection.exec('COMMIT'); transaction = false;
        if (connection.prepare('SELECT receipt FROM asr_first_text_acks WHERE owner=? AND operation_id=?').get(actor, request.operationId)?.receipt !== encoded) fail('IDENTITY_CONFLICT');
        return receipt;
      } catch (error) {
        if (transaction) { try { connection.exec('ROLLBACK'); } catch { /* Preserve the original failure. */ } }
        if ((error as { code?: string }).code === 'IDENTITY_CONFLICT') throw error;
        fail('ASR_DISABLED', 'unknown');
      } finally { releaseWrite(); }
    },
    pending() {
      requireOpen(); const succeeded = journal.readAll().filter(job => job.state === 'succeeded'), pendingTickets: string[] = [];
      for (const job of succeeded) {
        const row = connection.prepare('SELECT * FROM asr_first_text_acks WHERE ticket=?').get(job.ticket), receipt = storedReceipt(row);
        if (!receipt) { pendingTickets.push(job.ticket); continue; }
        verifyBinding(receipt, job);
        if (row?.signature !== asrAckInputSignature({ operationId: receipt.operationId, ticket: job.ticket, metadata: job.metadata, materialId: receipt.materialId })) fail('IDENTITY_CONFLICT');
      }
      return { scope: 'server-material-saved', browserLocalSaved: false, totalSucceeded: succeeded.length,
        acknowledged: succeeded.length - pendingTickets.length, pendingTickets };
    },
    close() { if (closed) return; connection.close(); closed = true; },
  };
  return service;
}
