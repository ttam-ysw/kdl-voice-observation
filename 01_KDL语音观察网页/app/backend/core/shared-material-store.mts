import { withCollectionWrite } from './writer-maintenance.mjs';
// Authoritative framework-independent immutable shared-material storage.
// Compiled next to this source; the legacy .mjs file only re-exports this factory.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, chmodSync } from 'node:fs';
import { isAbsolute, join, parse, relative, resolve } from 'node:path';
import { audioType } from '../asr/contract.mjs';
import { SharedMaterialError, SHARED_LIMITS, SHARED_PROTOCOL } from './shared-material-api.mjs';
import type { SharedFields, SharedStoreOptions, SharedMaterialStore, SharedMaterialRow, SharedMetadataRow, SharedRevisionReceiptRow, StoredMaterial } from '../types/shared-store.ts';
import type { MaterialSource, ClassMember, Material, FirstTranscriptRequest, MaterialMemberState } from '../../contracts/collection-contracts.ts';

function required(value: unknown, code = 'INVALID'): asserts value { if (!value) throw new SharedMaterialError(code); }
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value);
const fields = <A extends string, R extends A = A>(value: unknown, keys: readonly A[], mandatory: readonly R[] = keys as readonly R[]): value is SharedFields<A, R> => Boolean(value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every(key => (keys as readonly string[]).includes(key)) && mandatory.every(key => Object.hasOwn(value, key)));
const date = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= SHARED_LIMITS.textCharacters && !value.includes('\0');
const safeInteger = (value: unknown): value is number => Number.isSafeInteger(value);
const finite = (value: unknown): value is number => Number.isFinite(value);
const oneOf = <T extends string>(value: unknown, values: readonly T[]): value is T => (values as readonly unknown[]).includes(value);
const audioMime = (value: unknown): value is string => Boolean(audioType(value));
const canonical = (value: unknown): string => JSON.stringify(value,
  (_key: string, item: unknown): unknown => {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const object = item as Record<string, unknown>;
      return Object.fromEntries(Object.keys(object).sort().map(key => [key, object[key]]));
    }
    return item;
  });
const hash = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
function storedMetadata(metadata: string): StoredMaterial {
  // Existing metadata reads have no schema or deep structural validation. This
  // local trust boundary describes the existing write format without converting
  // historical data or claiming arbitrary external JSON has been validated.
  const parsed: unknown = JSON.parse(metadata);
  return parsed as StoredMaterial;
}

function openSharedMaterialStoreOwned({ directory, onlineClassrooms, now = Date.now }: SharedStoreOptions = {}): SharedMaterialStore {
  required(Number(process.versions.node.split('.')[0]) >= 24 && isAbsolute(directory ?? '')
    && typeof onlineClassrooms?.materialContext === 'function');
  const classrooms = onlineClassrooms;
  // isAbsolute above rejects an omitted directory before this assertion.
  const location = resolve(directory as string), root = parse(location).root;
  let ancestor = root;
  for (const part of relative(root, location).split(/[\\/]/).filter(Boolean)) {
    ancestor = join(ancestor, part);
    try { const info = lstatSync(ancestor); required(info.isDirectory() && !info.isSymbolicLink()); }
    catch (error) { if ((error as { code?: unknown }).code !== 'ENOENT') throw error; }
  }
  mkdirSync(location, { recursive: true, mode: 0o700 });
  const path = join(location, 'shared-materials.sqlite');
  for (const candidate of [path, path + '-wal', path + '-shm', path + '-journal']) {
    try { const info = lstatSync(candidate); required(info.isFile() && !info.isSymbolicLink()); }
    catch (error) { if ((error as { code?: unknown }).code !== 'ENOENT') throw error; }
  }
  const database = new DatabaseSync(path);
  if (process.platform !== 'win32') chmodSync(path, 0o600);
  database.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000;
    CREATE TABLE IF NOT EXISTS shared_materials (
      capture_id TEXT PRIMARY KEY, class_id TEXT NOT NULL, author_id TEXT NOT NULL, source_key TEXT NOT NULL UNIQUE,
      metadata TEXT NOT NULL, audio BLOB, source_signature TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS shared_materials_class ON shared_materials(class_id);
    CREATE TABLE IF NOT EXISTS shared_revision_receipts (
      capture_id TEXT NOT NULL, actor TEXT NOT NULL, operation_id TEXT NOT NULL, signature TEXT NOT NULL,
      PRIMARY KEY(capture_id,actor,operation_id)
    );`);
  const find = (captureId: string): SharedMaterialRow | undefined => database.prepare('SELECT * FROM shared_materials WHERE capture_id=?').get(captureId) as unknown as SharedMaterialRow | undefined;
  const save = (material: StoredMaterial) => database.prepare('UPDATE shared_materials SET metadata=? WHERE capture_id=?').run(JSON.stringify(material), material.id);
  function transaction<T>(action: () => T): T {
 return withCollectionWrite(location, () => {
    let begun = false;
    try { database.exec('BEGIN IMMEDIATE'); begun = true; const result = action(); database.exec('COMMIT'); begun = false; return result; }
    catch (error) { if (begun) database.exec('ROLLBACK');
      const native = error as { code?: unknown; message: string };
      if (native.code === 'ERR_SQLITE_ERROR' && /locked|busy/i.test(native.message)) throw new SharedMaterialError('BUSY');
      if (native.code === 'ERR_SQLITE_ERROR' && /UNIQUE constraint/i.test(native.message)) throw new SharedMaterialError('CONFLICT');
      throw error;
    }
  
 });
}
  function context(actor: string, classId: string) { return classrooms.materialContext(actor, classId); }
  function readable(actor: string, captureId: string) {
    required(id(captureId)); const row = find(captureId); required(row, 'NOT_FOUND');
    const material = storedMetadata(row.metadata), access = context(actor, material.classId);
    return { row, material, access };
  }
  const author = (actor: string, material: StoredMaterial) => required(material.authorId === actor, 'FORBIDDEN');
  function verifyAudio(row: SharedMaterialRow, material: StoredMaterial): Buffer {
    required(row.audio !== null, 'NOT_READY'); const bytes = Buffer.from(row.audio);
    required(bytes.length === material.source.audio.byteLength && hash(bytes) === material.source.audio.sha256, 'CORRUPT');
    return bytes;
  }
  const publicMaterial = (material: StoredMaterial): Material => structuredClone(material);
  return {
    close() { database.close(); },
    registerSource(actor, captureId, input) {
      required(id(captureId) && fields(input, ['classId', 'deviceId', 'source']) && id(input.classId) && id(input.deviceId));
      const { classId, deviceId } = input;
      const source = input.source;
      required(fields(source, ['localSessionId', 'draftId', 'attemptId', 'finalizeId', 'sequence', 'capturedAt', 'durationMs', 'audio'])
        && id(source.localSessionId) && id(source.draftId) && id(source.attemptId) && id(source.finalizeId)
        && safeInteger(source.sequence) && source.sequence > 0 && date(source.capturedAt)
        && finite(source.durationMs) && source.durationMs > 0 && source.durationMs <= 60000
        // Preserve the original RegExp coercion before its separate string
        // check. The cast affects only this native call, not the payload type.
        && fields(source.audio, ['sha256', 'byteLength', 'mimeType']) && /^[a-f0-9]{64}$/.test(source.audio.sha256 as string)
        && typeof source.audio.sha256 === 'string' && safeInteger(source.audio.byteLength)
        && source.audio.byteLength >= 1 && source.audio.byteLength <= SHARED_LIMITS.audioBytes && audioMime(source.audio.mimeType));
      // Every nested field has now passed the original runtime checks above.
      const validatedSource = source as MaterialSource;
      return transaction(() => {
        const access = context(actor, classId), lease = access.captureLeases.find(item => item.captureId === captureId);
        required(lease && lease.memberId === actor && lease.deviceId === deviceId, 'FORBIDDEN');
        // materialContext authorizes joined members; keep the existing direct
        // lookup behavior rather than adding a historical-data validation rule.
        const member = access.members.find(item => item.memberId === actor) as ClassMember;
        required(!member.observation.localSessionId || member.observation.localSessionId === validatedSource.localSessionId, 'CONFLICT');
        const signature = canonical(input), existing = find(captureId);
        if (existing) { required(existing.author_id === actor, 'FORBIDDEN'); required(existing.source_signature === signature, 'CONFLICT'); return publicMaterial(storedMetadata(existing.metadata)); }
        const at = new Date(now()).toISOString();
        const material: StoredMaterial = { id: captureId, classId, authorId: actor, deviceId,
          studentIds: structuredClone(lease.studentIds), source: structuredClone(validatedSource), captureStartedAt: lease.startedAt,
          // Only the server's phase at reservation time. Old sources stay unknown;
          // a later phase change or delayed upload cannot relabel their scene.
          stageAtCapture: lease.stageAtCapture ?? null,
          registeredAt: at, firstTranscript: null, audioReady: false, version: 1, revisions: [], effectiveText: null };
        const sourceKey = canonical([actor, validatedSource.localSessionId, validatedSource.draftId, validatedSource.attemptId]);
        database.prepare('INSERT INTO shared_materials(capture_id,class_id,author_id,source_key,metadata,source_signature) VALUES(?,?,?,?,?,?)')
          .run(captureId, classId, actor, sourceKey, JSON.stringify(material), signature);
        return publicMaterial(material);
      });
    },
    putAudio(actor, captureId, bytes, mimeType) {
      required(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= SHARED_LIMITS.audioBytes);
      const audioBytes = bytes;
      return transaction(() => {
        const { row, material } = readable(actor, captureId); author(actor, material);
        required(mimeType === material.source.audio.mimeType && audioBytes.length === material.source.audio.byteLength
          && hash(audioBytes) === material.source.audio.sha256, 'CONFLICT');
        if (row.audio !== null) { verifyAudio(row, material); return publicMaterial(material); }
        database.prepare('UPDATE shared_materials SET audio=? WHERE capture_id=? AND audio IS NULL').run(audioBytes, captureId);
        // The row was just read and updated inside this same transaction.
        verifyAudio(find(captureId) as SharedMaterialRow, material); material.audioReady = true; save(material);
        return publicMaterial(material);
      });
    },
    putTranscript(actor, captureId, input) {
      required(fields(input, ['text', 'textSource', 'recordId', 'recordedAt'], ['text', 'textSource']) && text(input.text)
        && oneOf(input.textSource, ['asr', 'manual']) && (input.recordId === undefined || id(input.recordId))
        && (input.recordedAt === undefined || date(input.recordedAt)));
      // All fields, including optional fields, were checked before this local
      // projection; the incoming API value itself remains unknown to callers.
      const transcript = input as FirstTranscriptRequest;
      return transaction(() => {
        const { material } = readable(actor, captureId); author(actor, material);
        if (material.firstTranscript) { required(canonical(material.firstTranscript) === canonical(transcript), 'CONFLICT'); return publicMaterial(material); }
        material.firstTranscript = structuredClone(transcript); material.effectiveText = transcript.text; material.version++; save(material);
        return publicMaterial(material);
      });
    },
    revise(actor, captureId, input) {
      required(fields(input, ['operationId', 'expectedVersion', 'text', 'reason'], ['operationId', 'expectedVersion', 'text'])
        && id(input.operationId) && safeInteger(input.expectedVersion) && input.expectedVersion >= 1 && text(input.text)
        && (input.reason === undefined || typeof input.reason === 'string' && input.reason.length <= 2000 && !input.reason.includes('\0')));
      const { operationId, expectedVersion, text: revisedText, reason } = input;
      return transaction(() => {
        const { material, access } = readable(actor, captureId);
        required(actor === material.authorId || access.actor.role === 'admin', 'FORBIDDEN');
        const signature = canonical(input);
        const receipt = database.prepare('SELECT signature FROM shared_revision_receipts WHERE capture_id=? AND actor=? AND operation_id=?').get(captureId, actor, operationId) as unknown as SharedRevisionReceiptRow | undefined;
        if (receipt) { required(receipt.signature === signature, 'CONFLICT'); return publicMaterial(material); }
        required(material.firstTranscript && material.version === expectedVersion, 'CONFLICT');
        // Successful first-transcript writes set effectiveText; later revisions
        // also retain a string. This existing write invariant is not a new deep
        // validator for manually altered historical metadata.
        const beforeText = material.effectiveText as string;
        material.revisions.push({ id: 'revision-' + randomUUID(), actor, at: new Date(now()).toISOString(), beforeText,
          text: revisedText, reason: reason ?? '' });
        material.effectiveText = revisedText; material.version++; save(material);
        database.prepare('INSERT INTO shared_revision_receipts(capture_id,actor,operation_id,signature) VALUES(?,?,?,?)').run(captureId, actor, operationId, signature);
        return publicMaterial(material);
      });
    },
    material(actor, captureId) { return publicMaterial(readable(actor, captureId).material); },
    audio(actor, captureId) { const { row, material } = readable(actor, captureId); return { bytes: verifyAudio(row, material), ...material.source.audio }; },
    list(actor, classId) {
      required(id(classId)); const access = context(actor, classId);
      const rows = database.prepare('SELECT metadata FROM shared_materials WHERE class_id=? ORDER BY rowid').all(classId) as unknown as SharedMetadataRow[];
      const materials = rows.map(row => storedMetadata(row.metadata));
      materials.sort((a, b) => a.source.capturedAt.localeCompare(b.source.capturedAt) || a.id.localeCompare(b.id));
      const members = access.members.map(
        (member): MaterialMemberState => {
        const reported = member.reportedState, fresh = reported && now() - Date.parse(reported.reportedAt) <= 60000;
        return { memberId: member.memberId, observationState: member.observation.state, reportedAt: reported?.reportedAt ?? null,
          recording: access.captureLeases.some(lease => lease.memberId === member.memberId && lease.active) ? true : fresh ? reported.recording ?? null : null,
          pendingUploads: fresh ? reported.pendingUploads ?? null : null, pendingProcessing: fresh ? reported.pendingProcessing ?? null : null };
      });
      const missingAudio = materials.filter(item => !item.audioReady).length, missingTranscript = materials.filter(item => !item.firstTranscript).length;
      const unknownMemberIds = members.filter(member => member.pendingUploads === null || member.pendingProcessing === null).map(member => member.memberId);
      const unfinishedMemberIds = members.filter(member => ['observing', 'paused'].includes(member.observationState)).map(member => member.memberId);
      const incomplete = missingAudio > 0 || missingTranscript > 0 || unknownMemberIds.length > 0 || unfinishedMemberIds.length > 0
        || members.some(member => member.recording || member.pendingUploads !== null && member.pendingUploads > 0
          || member.pendingProcessing !== null && member.pendingProcessing > 0);
      return { protocol: SHARED_PROTOCOL, classId, materials: materials.map(publicMaterial), state: { classStatus: access.status,
        asOf: new Date(now()).toISOString(), incomplete, missingAudio, missingTranscript, unknownMemberIds, unfinishedMemberIds, members } };
    },
  };
}

export function openSharedMaterialStore(options: NonNullable<Parameters<typeof openSharedMaterialStoreOwned>[0]> = {}): ReturnType<typeof openSharedMaterialStoreOwned> {
 return withCollectionWrite(options.directory ?? '', () => openSharedMaterialStoreOwned(options));
}
