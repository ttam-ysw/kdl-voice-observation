import { registerRepositoryWriter } from './origin-write-fence.ts';
import type { CaptureJournal, CaptureJournalBinding, CaptureJournalCandidate, CaptureJournalEntry,
  CaptureJournalWriter, JournalChunk, JournalSaveIntent, JournalTerminal } from './capture-journal-types.ts';
import type { NativeRecordingChunk, RecordedAudioMetadata } from './recording/types.ts';
export type * from './capture-journal-types.ts';

export const captureJournalDatabaseName = 'kdl-short-capture-journal-v1';
const bindingFields = ['ownerId', 'classId', 'sessionId', 'draftId', 'attemptId', 'beginOperationId', 'stageOperationId', 'verifyOperationId', 'cancelOperationId'] as const;
const statuses = ['recording', 'sealed', 'save-intent', 'cancel-intent', 'cancelled', 'promoted'];
const endReasons = ['released', 'max_duration_reached', 'recorder_error', 'user_cancelled', 'page_hidden', 'page_unloading', 'media_track_ended', 'media_track_muted', 'unclean_shutdown_detected'];
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
function need(value: unknown, code: string): asserts value { if (!value) throw Object.assign(new Error(code), { code }); }
function text(value: unknown): asserts value is string { need(typeof value === 'string' && value.length > 0 && value.length <= 512, 'JOURNAL_IDENTITY_INVALID'); }
function canonical(value: unknown): string | undefined {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (object(value)) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const keyOf = (binding: CaptureJournalBinding) => JSON.stringify([binding.ownerId, binding.sessionId, binding.attemptId]);
function checkBinding(value: unknown): asserts value is CaptureJournalBinding {
  need(object(value) && Object.keys(value).length === bindingFields.length, 'JOURNAL_BINDING_INVALID');
  for (const field of bindingFields) text(value[field]);
  need(new Set([value.beginOperationId, value.stageOperationId, value.verifyOperationId, value.cancelOperationId]).size === 4, 'JOURNAL_OPERATIONS_NOT_DISTINCT');
}
function bindingEqual(a: CaptureJournalBinding, b: CaptureJournalBinding): boolean { return bindingFields.every(field => a[field] === b[field]); }
function checkMetadata(value: unknown): asserts value is RecordedAudioMetadata {
  need(object(value) && Object.keys(value).sort().join(',') === 'audioIntegrity,durationMs,endReason,fileExtension,mimeType', 'JOURNAL_METADATA_INVALID');
  need(typeof value.mimeType === 'string' && value.mimeType.length > 0 && value.mimeType.length <= 256
    && typeof value.fileExtension === 'string' && ['webm', 'ogg', 'm4a', 'bin'].includes(value.fileExtension)
    && typeof value.durationMs === 'number' && Number.isFinite(value.durationMs) && value.durationMs > 0
    && typeof value.endReason === 'string' && endReasons.includes(value.endReason)
    && typeof value.audioIntegrity === 'string' && ['complete', 'partial', 'unplayable'].includes(value.audioIntegrity), 'JOURNAL_METADATA_INVALID');
}
function checkHash(value: unknown): asserts value is string { need(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value), 'JOURNAL_HASH_INVALID'); }
function checkCount(value: unknown): asserts value is number { need(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0, 'JOURNAL_COUNT_INVALID'); }
function checkElapsed(value: unknown): asserts value is number { need(typeof value === 'number' && Number.isFinite(value) && value >= 0, 'JOURNAL_CLOCK_INVALID'); }
export async function captureJournalHash(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
function checkTerminal(value: unknown): asserts value is JournalTerminal {
  need(object(value) && typeof value.nativeStopObserved === 'boolean' && typeof value.mimeType === 'string'
    && endReasons.includes(String(value.endReason)), 'JOURNAL_TERMINAL_INVALID');
  checkCount(value.chunkCount); checkCount(value.byteLength); checkElapsed(value.elapsedMs); checkHash(value.sha256);
  if (value.metadata !== null) {
    checkMetadata(value.metadata);
    need(value.metadata.endReason === value.endReason && value.metadata.mimeType === value.mimeType, 'JOURNAL_TERMINAL_MISMATCH');
    need(value.metadata.audioIntegrity !== 'complete' || value.nativeStopObserved, 'JOURNAL_COMPLETION_NOT_OBSERVED');
  }
}
function checkEntry(value: unknown): asserts value is CaptureJournalEntry {
  need(object(value) && value.version === 1 && typeof value.key === 'string' && statuses.includes(String(value.status)), 'JOURNAL_ENTRY_INVALID');
  checkBinding(value.binding); need(value.key === keyOf(value.binding), 'JOURNAL_ENTRY_IDENTITY_MISMATCH');
  checkCount(value.chunkCount); checkCount(value.byteLength); checkElapsed(value.lastElapsedMs);
  need(typeof value.mimeType === 'string' && typeof value.createdAt === 'string' && typeof value.updatedAt === 'string'
    && (value.writerId === null || typeof value.writerId === 'string') && typeof value.restored === 'boolean', 'JOURNAL_ENTRY_INVALID');
  if (value.terminal !== null) checkTerminal(value.terminal);
  if (value.saveIntent !== null) checkIntent(value.saveIntent);
  need(!['sealed', 'save-intent', 'promoted'].includes(String(value.status)) || value.terminal !== null, 'JOURNAL_TERMINAL_MISSING');
  need(!['save-intent', 'promoted'].includes(String(value.status)) || value.saveIntent !== null, 'JOURNAL_SAVE_INTENT_MISSING');
}
function checkIntent(value: unknown): asserts value is JournalSaveIntent {
  need(object(value) && Object.keys(value).sort().join(',') === 'byteLength,metadata,sha256', 'JOURNAL_SAVE_INTENT_INVALID');
  checkMetadata(value.metadata); checkCount(value.byteLength); checkHash(value.sha256); need(value.byteLength > 0, 'JOURNAL_EMPTY_FORMAL_AUDIO');
}
function checkChunk(value: unknown): asserts value is JournalChunk {
  need(object(value) && typeof value.key === 'string' && value.bytes instanceof Uint8Array && value.bytes.buffer instanceof ArrayBuffer
    && value.bytes.byteLength > 0 && typeof value.mimeType === 'string', 'JOURNAL_CHUNK_INVALID');
  checkCount(value.sequence); checkHash(value.sha256); checkElapsed(value.elapsedMs);
}
const request = <T>(req: IDBRequest<T>): Promise<T> => {
  const value = new Promise<T>((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(Object.assign(Error('JOURNAL_REQUEST_FAILED'), { code: 'JOURNAL_REQUEST_FAILED' })); });
  value.catch(() => {}); return value;
};
const completed = (tx: IDBTransaction): Promise<void> => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onabort = () => reject(Object.assign(Error('JOURNAL_TRANSACTION_ABORTED'), { code: 'JOURNAL_TRANSACTION_ABORTED' }));
  tx.onerror = () => {};
});
const copy = <T>(value: T): T => structuredClone(value);
async function assembleCandidate(entry: CaptureJournalEntry, rows: unknown[]): Promise<CaptureJournalCandidate> {
  need(rows.length === entry.chunkCount, 'JOURNAL_CHUNKS_MISSING');
  const chunks: JournalChunk[] = [];
  for (const row of rows) { checkChunk(row); chunks.push(row); }
  chunks.sort((a, b) => a.sequence - b.sequence);
  let offset = 0; const bytes = new Uint8Array(entry.byteLength);
  for (const [sequence, chunk] of chunks.entries()) {
    need(chunk.key === entry.key && chunk.sequence === sequence && await captureJournalHash(chunk.bytes) === chunk.sha256, 'JOURNAL_CHUNK_CORRUPTED');
    need(offset + chunk.bytes.byteLength <= bytes.byteLength, 'JOURNAL_LENGTH_MISMATCH'); bytes.set(chunk.bytes, offset); offset += chunk.bytes.byteLength;
  }
  need(offset === entry.byteLength, 'JOURNAL_LENGTH_MISMATCH'); const sha256 = await captureJournalHash(bytes);
  if (entry.terminal) need(entry.terminal.byteLength === bytes.byteLength && entry.terminal.sha256 === sha256 && entry.terminal.chunkCount === chunks.length, 'JOURNAL_TERMINAL_BYTES_MISMATCH');
  return { entry: copy(entry), bytes, sha256, tailUnknown: !entry.terminal?.nativeStopObserved, cancelled: ['cancel-intent', 'cancelled'].includes(entry.status), promoted: entry.status === 'promoted' };
}

/** Validate a private backup before any restore database is created. */
export async function validateCaptureJournalBackup(captures: { key: unknown; value: unknown }[], rows: { key: unknown; value: unknown }[]): Promise<void> {
  const entries = new Map<string, CaptureJournalEntry>(), chunks: JournalChunk[] = [], identities = new Set<string>();
  for (const row of captures) { checkEntry(row.value); need(row.key === row.value.key && !entries.has(row.value.key), 'JOURNAL_BACKUP_KEY'); entries.set(row.value.key, row.value); }
  for (const row of rows) { checkChunk(row.value); const chunk = row.value, identity = JSON.stringify([chunk.key, chunk.sequence]);
    need(same(row.key, [chunk.key, chunk.sequence]) && entries.has(chunk.key) && !identities.has(identity), 'JOURNAL_BACKUP_KEY'); identities.add(identity); chunks.push(chunk); }
  for (const entry of entries.values()) {
    const candidate = await assembleCandidate(entry, chunks.filter(chunk => chunk.key === entry.key));
    if (entry.saveIntent) need(entry.saveIntent.byteLength === candidate.bytes.byteLength && entry.saveIntent.sha256 === candidate.sha256
      && same(entry.saveIntent.metadata, entry.terminal?.metadata), 'JOURNAL_SAVE_INTENT_BYTES_MISMATCH');
  }
}

/** Independent v1 database. It never opens, upgrades, deletes or writes a legacy database. */
export async function openCaptureJournal({ name = captureJournalDatabaseName, factory = globalThis.indexedDB }: { name?: string; factory?: IDBFactory } = {}): Promise<CaptureJournal> {
  text(name); need(name !== 'kdl-observation-data-v1' && name.startsWith('kdl-short-capture-journal-'), 'JOURNAL_DATABASE_SCOPE_INVALID');
  need(factory && typeof factory.open === 'function', 'JOURNAL_INDEXEDDB_UNAVAILABLE');
  const guard = await registerRepositoryWriter(name);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(name, 1); let abandoned = false;
    req.onblocked = () => { abandoned = true; reject(Object.assign(Error('JOURNAL_DATABASE_BLOCKED'), { code: 'JOURNAL_DATABASE_BLOCKED' })); };
    req.onerror = () => reject(Object.assign(Error('JOURNAL_DATABASE_OPEN_FAILED'), { code: 'JOURNAL_DATABASE_OPEN_FAILED' }));
    req.onupgradeneeded = () => {
      const captures = req.result.createObjectStore('captures', { keyPath: 'key' });
      captures.createIndex('scope', ['binding.ownerId', 'binding.classId', 'binding.sessionId']);
      const chunks = req.result.createObjectStore('chunks', { keyPath: ['key', 'sequence'] }); chunks.createIndex('capture', 'key');
    };
    req.onsuccess = () => { if (abandoned) { req.result.close(); return; } req.result.onversionchange = () => guard.close(req.result); resolve(req.result); };
  }).catch(error => { guard.close(); throw error; });
  async function transaction<T>(mode: IDBTransactionMode, work: (headers: IDBObjectStore, chunks: IDBObjectStore) => Promise<T>): Promise<T> {
    const tx = guard.transaction(db, ['captures', 'chunks'], mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
    const done = completed(tx); done.catch(() => {});
    try { const result = await work(tx.objectStore('captures'), tx.objectStore('chunks')); await done; return result; }
    catch (error) { try { tx.abort(); } catch {} await done.catch(() => {}); throw error; }
  }
  async function header(store: IDBObjectStore, binding: CaptureJournalBinding): Promise<CaptureJournalEntry> {
    const entry: unknown = await request(store.get(keyOf(binding))); checkEntry(entry);
    need(bindingEqual(entry.binding, binding), 'JOURNAL_BINDING_CHANGED'); return entry;
  }
  async function mutate(binding: CaptureJournalBinding, change: (entry: CaptureJournalEntry) => void): Promise<void> {
    checkBinding(binding); await transaction('readwrite', async headers => {
      const entry = await header(headers, binding); change(entry); entry.updatedAt = new Date().toISOString(); await request(headers.put(entry));
    });
  }
  const journal: CaptureJournal = {
    async create(binding) {
      checkBinding(binding); const captured = copy(binding);
      return transaction('readwrite', async headers => {
        const existing: unknown = await request(headers.get(keyOf(captured)));
        if (existing !== undefined) { checkEntry(existing); need(bindingEqual(existing.binding, captured), 'JOURNAL_BINDING_CHANGED'); return copy(existing); }
        const now = new Date().toISOString();
        const entry: CaptureJournalEntry = { version: 1, key: keyOf(captured), binding: captured, status: 'recording', chunkCount: 0, byteLength: 0,
          lastElapsedMs: 0, mimeType: '', terminal: null, saveIntent: null, createdAt: now, updatedAt: now, writerId: null, restored: false };
        await request(headers.add(entry)); return copy(entry);
      });
    },
    async claimWriter(binding, writerId) {
      text(writerId); await mutate(binding, entry => {
        need(!['promoted', 'cancelled'].includes(entry.status), 'JOURNAL_WRITER_CLOSED'); entry.writerId = writerId;
      });
    },
    async appendChunk(binding, input, writerId) {
      checkBinding(binding); const chunk = { ...copy(input), key: keyOf(binding) }; checkChunk(chunk);
      need(await captureJournalHash(chunk.bytes) === chunk.sha256, 'JOURNAL_CHUNK_HASH_MISMATCH');
      await transaction('readwrite', async (headers, chunks) => {
        const entry = await header(headers, binding);
        need(entry.writerId === writerId && !!writerId, 'JOURNAL_WRITER_REPLACED');
        const previous: unknown = await request(chunks.get([entry.key, chunk.sequence]));
        if (previous !== undefined) {
          checkChunk(previous); need(previous.sha256 === chunk.sha256 && previous.bytes.byteLength === chunk.bytes.byteLength
            && previous.mimeType === chunk.mimeType && previous.elapsedMs === chunk.elapsedMs
            && previous.bytes.every((byte, index) => byte === chunk.bytes[index]), 'JOURNAL_SEQUENCE_REUSED'); return;
        }
        need(['recording', 'cancel-intent'].includes(entry.status) && entry.terminal === null, 'JOURNAL_APPEND_CLOSED');
        need(chunk.sequence === entry.chunkCount, 'JOURNAL_CHUNK_GAP');
        need(!entry.mimeType || !chunk.mimeType || entry.mimeType === chunk.mimeType, 'JOURNAL_MIME_CHANGED');
        need(chunk.elapsedMs >= entry.lastElapsedMs, 'JOURNAL_CLOCK_REVERSED');
        entry.chunkCount++; entry.byteLength += chunk.bytes.byteLength; entry.lastElapsedMs = chunk.elapsedMs;
        entry.mimeType ||= chunk.mimeType; entry.updatedAt = new Date().toISOString();
        await request(chunks.add(chunk)); await request(headers.put(entry));
      });
    },
    async seal(binding, terminal, writerId) {
      checkBinding(binding); checkTerminal(terminal); const frozen = copy(terminal);
      const candidate = await journal.readCandidate(binding);
      need(candidate.entry.chunkCount === frozen.chunkCount && candidate.bytes.byteLength === frozen.byteLength && candidate.sha256 === frozen.sha256, 'JOURNAL_TERMINAL_BYTES_MISMATCH');
      await mutate(binding, entry => {
        need(entry.writerId === writerId && !!writerId, 'JOURNAL_WRITER_REPLACED');
        if (entry.terminal) { need(same(entry.terminal, frozen), 'JOURNAL_TERMINAL_CHANGED'); return; }
        need(['recording', 'cancel-intent'].includes(entry.status), 'JOURNAL_SEAL_CLOSED');
        need(entry.chunkCount === frozen.chunkCount && entry.byteLength === frozen.byteLength, 'JOURNAL_CONCURRENT_APPEND');
        need(!entry.mimeType || entry.mimeType === frozen.mimeType, 'JOURNAL_MIME_CHANGED');
        entry.terminal = frozen; entry.mimeType = frozen.mimeType;
        if (entry.status === 'recording') entry.status = 'sealed';
      });
      return (await journal.readCandidate(binding)).entry;
    },
    async freezeSaveIntent(binding, intent) {
      checkIntent(intent); const frozen = copy(intent); const candidate = await journal.readCandidate(binding);
      need(candidate.bytes.byteLength === frozen.byteLength && candidate.sha256 === frozen.sha256, 'JOURNAL_FORMAL_BYTES_MISMATCH');
      await mutate(binding, entry => {
        need(entry.status === 'sealed' || entry.status === 'save-intent', 'JOURNAL_SAVE_NOT_ALLOWED');
        need(entry.terminal && entry.terminal.byteLength === frozen.byteLength && entry.terminal.sha256 === frozen.sha256, 'JOURNAL_TERMINAL_BYTES_MISMATCH');
        need(same(entry.terminal.metadata, frozen.metadata), 'JOURNAL_FORMAL_METADATA_MISMATCH');
        if (entry.saveIntent) need(same(entry.saveIntent, frozen), 'JOURNAL_SAVE_INTENT_CHANGED');
        else entry.saveIntent = frozen;
        entry.status = 'save-intent';
      });
    },
    async markRestoreIntent(binding) {
      await mutate(binding, entry => { need(!['cancel-intent', 'cancelled'].includes(entry.status), 'JOURNAL_CANCELLED_CANNOT_RESTORE'); entry.restored = true; });
    },
    async requestCancel(binding) {
      await mutate(binding, entry => {
        need(!entry.saveIntent && entry.status !== 'promoted', 'JOURNAL_SAVED_CAPTURE_CANNOT_CANCEL');
        if (entry.status !== 'cancelled') entry.status = 'cancel-intent';
      });
    },
    async markCancelled(binding, formal) {
      checkBinding(binding);
      const entry = await transaction('readonly', headers => header(headers, binding));
      // A cancellation receipt does not certify audio integrity. Retain damaged
      // blocks for private rescue, but do not let them prevent confirmed cancellation.
      need(entry.status === 'cancel-intent' || entry.status === 'cancelled', 'JOURNAL_CANCEL_INTENT_REQUIRED');
      const receipt = await formal.readOperation(binding.sessionId, binding.cancelOperationId);
      need(object(receipt) && object(receipt.snapshot) && object(receipt.snapshot.session) && receipt.snapshot.session.sessionId === binding.sessionId, 'JOURNAL_CANCEL_RECEIPT_REQUIRED');
      const active = receipt.snapshot.session.activeCapture;
      need(!object(active) || active.draftId !== binding.draftId || active.currentAttemptId !== binding.attemptId, 'JOURNAL_CANCEL_NOT_CONFIRMED');
      await mutate(binding, entry => { need(entry.status === 'cancel-intent' || entry.status === 'cancelled', 'JOURNAL_CANCEL_INTENT_REQUIRED'); entry.status = 'cancelled'; });
    },
    async markPromoted(binding, formal) {
      const candidate = await journal.readCandidate(binding), intent = candidate.entry.saveIntent;
      need(intent && ['save-intent', 'promoted'].includes(candidate.entry.status), 'JOURNAL_SAVE_INTENT_REQUIRED');
      for (const operationId of [binding.stageOperationId, binding.verifyOperationId]) {
        const receipt = await formal.readOperation(binding.sessionId, operationId);
        need(object(receipt) && object(receipt.snapshot) && object(receipt.snapshot.session) && receipt.snapshot.session.sessionId === binding.sessionId, 'JOURNAL_FORMAL_RECEIPT_REQUIRED');
      }
      const saved = await formal.readAttemptAudio(binding.sessionId, binding.draftId, binding.attemptId);
      need(object(saved) && saved.bytes instanceof Uint8Array && saved.bytes.buffer instanceof ArrayBuffer && object(saved.attempt), 'JOURNAL_FORMAL_READBACK_REQUIRED');
      need(saved.attempt.attemptId === binding.attemptId && saved.attempt.storageStatus === 'saved'
        && saved.bytes.byteLength === intent.byteLength && await captureJournalHash(new Uint8Array(saved.bytes)) === intent.sha256, 'JOURNAL_FORMAL_READBACK_MISMATCH');
      need(saved.attempt.byteLength === intent.byteLength && object(saved.attempt.checksum)
        && saved.attempt.checksum.algorithm === 'sha256' && saved.attempt.checksum.value === intent.sha256, 'JOURNAL_FORMAL_READBACK_MISMATCH');
      for (const field of ['mimeType', 'fileExtension', 'durationMs', 'endReason', 'audioIntegrity'] as const) need(saved.attempt[field] === intent.metadata[field], 'JOURNAL_FORMAL_METADATA_MISMATCH');
      await mutate(binding, entry => { need(entry.status === 'save-intent' || entry.status === 'promoted', 'JOURNAL_SAVE_INTENT_REQUIRED'); need(same(entry.saveIntent, intent), 'JOURNAL_SAVE_INTENT_CHANGED'); entry.status = 'promoted'; });
    },
    async readCandidate(binding) {
      checkBinding(binding);
      const { entry, rows } = await transaction('readonly', async (headers, chunks) => ({ entry: await header(headers, binding), rows: await request(chunks.index('capture').getAll(keyOf(binding))) as unknown[] }));
      return assembleCandidate(entry, rows);
    },
    async list(scope) {
      text(scope.ownerId); text(scope.classId); text(scope.sessionId);
      return transaction('readonly', async headers => {
        const rows: unknown[] = await request(headers.index('scope').getAll([scope.ownerId, scope.classId, scope.sessionId]));
        return rows.map(row => { checkEntry(row); need(row.binding.ownerId === scope.ownerId && row.binding.classId === scope.classId && row.binding.sessionId === scope.sessionId, 'JOURNAL_SCOPE_MISMATCH'); return copy(row); });
      });
    },
    async exportPrivate(binding) {
      checkBinding(binding);
      const raw = await transaction('readonly', async (headers, chunks) => ({ entry: await header(headers, binding), rows: await request(chunks.index('capture').getAll(keyOf(binding))) as unknown[] }));
      const base64 = (bytes: Uint8Array): string => {
        let binary = ''; for (let offset = 0; offset < bytes.length; offset += 32768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768)); return btoa(binary);
      };
      // Rescue preserves readable original blocks even when a hash or sequence is damaged.
      const blocks = await Promise.all(raw.rows.map(async row => {
        const record = object(row) ? row : {};
        const bytes = record.bytes instanceof Uint8Array ? new Uint8Array(record.bytes) : null;
        return { sequence: record.sequence, mimeType: record.mimeType, elapsedMs: record.elapsedMs, storedSha256: record.sha256,
          actualSha256: bytes ? await captureJournalHash(bytes) : null, byteLength: bytes?.byteLength ?? null, bytesBase64: bytes ? base64(bytes) : null };
      }));
      let candidate = null, damage: string | null = null;
      try { candidate = await assembleCandidate(raw.entry, raw.rows); } catch (error) { damage = object(error) && typeof error.code === 'string' ? error.code : 'JOURNAL_CANDIDATE_INVALID'; }
      return new Blob([JSON.stringify({ format: 'kdl.private-short-capture-rescue.v1', boundary: 'private original chunks; not a formal ledger or confirmed export batch',
        entry: raw.entry, integrity: damage ? 'damaged' : 'verified', damage, chunks: blocks,
        sha256: candidate?.sha256 ?? null, bytesBase64: candidate ? base64(candidate.bytes) : null, tailUnknown: candidate?.tailUnknown ?? true })], { type: 'application/json' });
    },
    close() { guard.close(db); },
  };
  return journal;
}

/** Synchronously retain each Blob, then serialize conversion/hash/IDB transactions. */
export function createCaptureJournalWriter(journal: CaptureJournal, binding: CaptureJournalBinding,
  { writerId, isCurrent, onFault = () => {} }: { writerId: string; isCurrent: () => boolean; onFault?: (error: unknown) => void }): CaptureJournalWriter {
  checkBinding(binding); const captured = copy(binding), pending = new Map<number, NativeRecordingChunk>();
  text(writerId);
  let next = 0, tail: Promise<void> = Promise.resolve(), fault: unknown = null, sealed = false, notified = false;
  function report(error: unknown): void { fault = error; if (!notified) { notified = true; try { onFault(error); } catch {} } }
  async function flush(): Promise<void> {
    for (const [sequence, chunk] of pending) {
      need(isCurrent(), 'JOURNAL_CAPTURE_LEASE_LOST');
      const bytes = new Uint8Array(await chunk.blob.arrayBuffer());
      const sha256 = await captureJournalHash(bytes); need(isCurrent(), 'JOURNAL_CAPTURE_LEASE_LOST');
      await journal.appendChunk(captured, { sequence, bytes, sha256, mimeType: chunk.mimeType, elapsedMs: chunk.elapsedMs }, writerId);
      pending.delete(sequence);
    }
  }
  function queue(): void {
    tail = tail.then(async () => { if (fault) return; try { await flush(); } catch (error) { report(error); } });
    tail.catch(() => {});
  }
  const writer: CaptureJournalWriter = {
    enqueue(chunk) {
      need(!sealed && chunk.sequence === next && chunk.blob instanceof Blob && chunk.blob.size > 0, 'JOURNAL_WRITER_SEQUENCE_INVALID');
      checkElapsed(chunk.elapsedMs); need(typeof chunk.mimeType === 'string', 'JOURNAL_MIME_INVALID');
      pending.set(next++, { ...chunk }); queue();
    },
    async drain() { await tail; if (fault) throw fault; },
    async retryPending() {
      await tail; fault = null; notified = false;
      tail = (async () => { try { await flush(); } catch (error) { report(error); } })(); await writer.drain();
    },
    async seal(result, terminal) {
      sealed = true; await writer.drain();
      need(isCurrent(), 'JOURNAL_CAPTURE_LEASE_LOST');
      need(terminal.chunkCount === next, 'JOURNAL_TERMINAL_CHUNK_COUNT_MISMATCH');
      const sha256 = await captureJournalHash(result.bytes); need(isCurrent(), 'JOURNAL_CAPTURE_LEASE_LOST');
      await journal.seal(captured, { ...terminal, byteLength: result.bytes.byteLength, sha256, metadata: result.metadata }, writerId);
      return journal.readCandidate(captured);
    },
    get pendingCount() { return pending.size; }, get fault() { return fault; },
    pendingBlobs() { return [...pending.values()].map(chunk => ({ ...chunk })); },
  };
  return writer;
}
