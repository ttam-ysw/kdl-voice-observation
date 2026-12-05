import { DataError, requireState as need, identifier, same, canonical, digest } from '../../../data/value.mjs';
import { checkSnapshot } from '../../../data/contract.mjs';
import { createSnapshot, reduce, commandKeys } from '../../../data/domain.mjs';
import { captureCancellationBaseline } from '../../../data/capture-cancellation.mjs';
import { checkAudioCleanup } from '../../../data/audio-cleanup-contract.mjs';
import type { ObservationRepository } from './observation-repository.ts';
import type { ObservationService, ObservationSnapshot, ObservationCaptureIndex, ObservationCaptureView, ObservationAttempt, ObservationChecksum } from './observation-types.ts';

export type ObservationServiceStore = Pick<ObservationRepository, 'listSessionIds' | 'read' | 'commit'> & Partial<Pick<ObservationRepository, 'readEnvelope'>>;
interface Receipt { operationId: string; fingerprint: ObservationChecksum; result: unknown }
interface Envelope {
  sessionId: string; version: number; snapshot: ObservationSnapshot; receipts: Receipt[];
  localCaptureIndex?: ObservationCaptureIndex[]; captureOrderHighWater?: number;
  captureRollback?: unknown; audioCleanup?: unknown; [key: string]: unknown;
}
interface BinaryRow { key: string; sessionId: string; bytes: Uint8Array<ArrayBuffer>; checksum: ObservationChecksum }
interface ReadView { envelope: Envelope | null; blobs: Map<string, BinaryRow> }
interface CleanupObject { key: string; byteLength: number; checksum: ObservationChecksum }
interface PreparedAudio {
  bytes: Uint8Array<ArrayBuffer>; checksum: ObservationChecksum;
  metadata: { audioIntegrity: unknown; durationMs: number | null; endReason: unknown; fileExtension: unknown; mimeType: unknown };
}
const encoder = new TextEncoder();
const draftItems = (s: ObservationSnapshot) => [...s.session.pendingCaptures, ...(s.session.activeCapture ? [s.session.activeCapture] : [])];
// Replay metadata remains outside the exported ledger schema, in its original transaction.
function captureIndex(previous: ObservationCaptureIndex[] | undefined, snapshot: ObservationSnapshot): ObservationCaptureIndex[] {
  const items = new Map((previous ?? []).map(d => [d.draftId, d]));
  for (const d of draftItems(snapshot)) items.set(d.draftId, {
    draftId: d.draftId, finalizeId: d.finalizeId, captureOrder: d.captureOrder,
    capturedAt: d.capturedAt, attempts: structuredClone(d.attempts),
  });
  return [...items.values()].sort((a, b) => a.captureOrder - b.captureOrder);
}
function checkEnvelope(input: unknown): asserts input is Envelope {
  const e = input as Envelope | null;
  need(e && Number.isInteger(e.version) && e.version > 0 && Array.isArray(e.receipts)
    && new Set(e.receipts.map(r => r.operationId)).size === e.receipts.length, 'ENVELOPE_INVALID');
  checkSnapshot(e.snapshot);
}
async function verifyBytes({ envelope, blobs }: ReadView): Promise<void> {
  // Every caller checks the envelope first. Row projections are checked here,
  // never returned to the application as validated storage merely by a cast.
  need(envelope, 'SESSION_NOT_FOUND');
  const s = envelope.snapshot;
  const cleanup = checkAudioCleanup(envelope) as { objects: CleanupObject[] } | null;
  const removed = new Map((cleanup?.objects ?? []).map(o => [o.key, o]));
  need([...removed.keys()].every(k => !blobs.has(k)), 'CLEANUP_BYTES_REAPPEARED');
  // Verify superseded bytes too: rerecording does not discard earlier evidence.
  for (const row of blobs.values()) {
    need(row.sessionId === s.session.sessionId && row.bytes instanceof Uint8Array && row.bytes.byteLength > 0
      && same(await digest(row.bytes), row.checksum), 'STORAGE_INTEGRITY_MISMATCH');
  }
  const references = [...s.audioAssets.filter(a => a.localAvailability === 'present').map(a => ({ key: a.storageKey, byteLength: a.byteLength, checksum: a.checksum })),
    ...draftItems(s).flatMap(d => d.attempts.filter(a => a.temporaryAudioKey).map(a => ({ key: a.temporaryAudioKey as string, byteLength: a.byteLength, checksum: a.checksum })))];
  for (const ref of references) {
    const discarded = removed.get(ref.key);
    if (discarded) { need(discarded.byteLength === ref.byteLength && same(discarded.checksum, ref.checksum), 'CLEANUP_REFERENCE_MISMATCH'); continue; }
    const row = blobs.get(ref.key);
    need(row, 'STORAGE_EXPECTED_DATA_MISSING_ON_RECOVERY');
    need(row.bytes.byteLength === ref.byteLength && same(ref.checksum, row.checksum), 'STORAGE_INTEGRITY_MISMATCH');
  }
  for (const r of s.records) for (const a of r.captureAttemptHistory) {
    if (['retained_pending_cleanup', 'promoted_to_formal_audio'].includes(a.temporaryAudioDisposition)) {
      need(blobs.has(`temp/${s.session.sessionId}/${a.attemptId}`) || removed.has(`temp/${s.session.sessionId}/${a.attemptId}`), 'STORAGE_EXPECTED_DATA_MISSING_ON_RECOVERY');
    }
  }
}

/** Independent TypeScript service, preserving the original command, receipt,
 * audio-readback and cleanup protocols. Domain rules remain shared pure code. */
export function createObservationService(store: ObservationServiceStore, { now = () => new Date().toISOString(), retries = 12, schemaVersion = '1.3' }: {
  now?: () => string; retries?: number; schemaVersion?: string;
} = {}): ObservationService {
  need(['1.3', '1.4'].includes(schemaVersion), 'UNSUPPORTED_SCHEMA_VERSION');
  const time = () => { const t = now(); need(typeof t === 'string' && Number.isFinite(Date.parse(t)), 'INVALID_CLOCK'); return t; };
  // Storage remains untrusted until checkEnvelope and verifyBytes below finish.
  const readView = async (sessionId: string) => await store.read(sessionId) as ReadView;
  return {
    async listSessionIds() { return (await store.listSessionIds()).map(identifier); },
    async create(sessionId, context, operationId) {
      identifier(sessionId); identifier(operationId);
      const snapshot = createSnapshot(sessionId, context, time()) as ObservationSnapshot;
      snapshot.schemaVersion = schemaVersion; checkSnapshot(snapshot);
      const fingerprint = await digest(encoder.encode(canonical({ type: 'create', context })));
      for (let attempt = 0; attempt < retries; attempt++) {
        const view = await readView(sessionId);
        if (view.envelope) {
          checkEnvelope(view.envelope); await verifyBytes(view);
          const old = view.envelope.receipts.find(r => r.operationId === operationId);
          need(old && same(old.fingerprint, fingerprint), 'SESSION_ALREADY_EXISTS');
          return { snapshot: view.envelope.snapshot, result: old.result, replayed: true };
        }
        const envelope = { sessionId, version: 1, snapshot, receipts: [{ operationId, fingerprint, result: null }] };
        if (await store.commit(sessionId, 0, envelope)) return { snapshot: structuredClone(snapshot), result: null, replayed: false };
      }
      throw new DataError('CONCURRENT_UPDATE_RETRY_REQUIRED');
    },
    async read(sessionId) {
      const view = await readView(identifier(sessionId)); need(view.envelope, 'SESSION_NOT_FOUND');
      checkEnvelope(view.envelope); await verifyBytes(view);
      return structuredClone(view.envelope.snapshot);
    },
    async readMetadata(sessionId) {
      identifier(sessionId);
      if (typeof store.readEnvelope !== 'function') {
        const view = await readView(sessionId); need(view.envelope, 'SESSION_NOT_FOUND');
        checkEnvelope(view.envelope); await verifyBytes(view); return structuredClone(view.envelope.snapshot);
      }
      const envelope = await store.readEnvelope(sessionId); need(envelope, 'SESSION_NOT_FOUND');
      checkEnvelope(envelope); return structuredClone(envelope.snapshot);
    },
    async readAudio(sessionId, audioId) {
      const view = await readView(identifier(sessionId)); need(view.envelope, 'SESSION_NOT_FOUND');
      checkEnvelope(view.envelope); await verifyBytes(view);
      const asset = view.envelope.snapshot.audioAssets.find(a => a.audioId === audioId);
      need(!view.envelope.audioCleanup, 'AUDIO_DELETED_AFTER_EXPORT');
      need(asset?.localAvailability === 'present', 'AUDIO_NOT_AVAILABLE');
      return view.blobs.get(asset.storageKey)!.bytes.slice();
    },
    async readAttemptAudio(sessionId, draftId, attemptId) {
      const view = await readView(identifier(sessionId)); need(view.envelope, 'SESSION_NOT_FOUND');
      checkEnvelope(view.envelope); await verifyBytes(view);
      need(!view.envelope.audioCleanup, 'AUDIO_DELETED_AFTER_EXPORT');
      const s = view.envelope.snapshot.session;
      const draft = [...s.pendingCaptures, ...(s.activeCapture ? [s.activeCapture] : [])].find(d => d.draftId === identifier(draftId));
      const indexed = view.envelope.localCaptureIndex?.find(d => d.draftId === draftId);
      const record = view.envelope.snapshot.records.find(r => r.finalizeId === indexed?.finalizeId || r.recordId === draftId);
      const asset = view.envelope.snapshot.audioAssets.find(a => a.recordId === record?.recordId && a.sourceAttemptId === attemptId);
      const archived = record?.captureAttemptHistory.some(a => a.attemptId === identifier(attemptId));
      const attempt = draft?.attempts.find(a => a.attemptId === identifier(attemptId))
        ?? (archived ? indexed?.attempts.find(a => a.attemptId === attemptId) : null)
        ?? (asset ? { ...asset, attemptId, temporaryAudioKey: `temp/${sessionId}/${attemptId}`, storageStatus: 'saved' } as unknown as ObservationAttempt : null);
      need(attempt?.storageStatus === 'saved' && attempt.temporaryAudioKey, 'AUDIO_NOT_AVAILABLE');
      const row = view.blobs.get(attempt.temporaryAudioKey);
      need(row, 'STORAGE_EXPECTED_DATA_MISSING_ON_RECOVERY');
      return { bytes: row.bytes.slice(), attempt: structuredClone(attempt) };
    },
    async readCaptures(sessionId) {
      const view = await readView(identifier(sessionId)); need(view.envelope, 'SESSION_NOT_FOUND');
      checkEnvelope(view.envelope); await verifyBytes(view);
      const snapshot = view.envelope.snapshot;
      const items: ObservationCaptureView[] = captureIndex(view.envelope.localCaptureIndex, snapshot).filter(d =>
        draftItems(snapshot).some(item => item.draftId === d.draftId) || snapshot.records.some(r => r.finalizeId === d.finalizeId));
      for (const r of snapshot.records) if (!items.some(d => d.finalizeId === r.finalizeId)) {
        const asset = snapshot.audioAssets.find(a => a.recordId === r.recordId);
        items.push({ draftId: r.recordId, finalizeId: r.finalizeId, captureOrder: r.captureOrder,
          capturedAt: r.capturedAt as string, attempts: r.captureAttemptHistory.map(a => ({ ...a,
            ...(asset?.sourceAttemptId === a.attemptId ? { ...asset, temporaryAudioKey: `temp/${sessionId}/${a.attemptId}`, storageStatus: 'saved' } : {}),
          })) });
      }
      return { snapshot: structuredClone(snapshot), captures: structuredClone(items.sort((a, b) => a.captureOrder - b.captureOrder)) };
    },
    async readOperation(sessionId, operationId) {
      const view = await readView(identifier(sessionId)); need(view.envelope, 'SESSION_NOT_FOUND');
      checkEnvelope(view.envelope); await verifyBytes(view);
      const receipt = view.envelope.receipts.find(r => r.operationId === identifier(operationId));
      return receipt ? { result: structuredClone(receipt.result), snapshot: structuredClone(view.envelope.snapshot) } : null;
    },
    async execute(sessionId, input) {
      identifier(sessionId);
      const command = structuredClone(input); commandKeys(command);
      let prepared: PreparedAudio | null = null;
      if (['stageAudio', 'stageCapturedAudio'].includes(command.type)) {
        need(command.bytes instanceof Uint8Array && command.bytes.byteLength > 0, 'NONEMPTY_BYTES_REQUIRED');
        const m = command.metadata as PreparedAudio['metadata'];
        need(m && same(Object.keys(m).sort(), ['audioIntegrity', 'durationMs', 'endReason', 'fileExtension', 'mimeType'])
          && (m.durationMs === null || typeof m.durationMs === 'number' && Number.isFinite(m.durationMs) && m.durationMs > 0), 'INVALID_AUDIO_METADATA');
        prepared = { bytes: command.bytes as Uint8Array<ArrayBuffer>, metadata: m, checksum: await digest(command.bytes as Uint8Array<ArrayBuffer>) };
      }
      const fingerprintCommand = { ...command, ...(prepared ? { bytes: prepared.checksum } : {}) };
      const fingerprint = await digest(encoder.encode(canonical(fingerprintCommand)));
      for (let attempt = 0; attempt < retries; attempt++) {
        const view = await readView(sessionId); need(view.envelope, 'SESSION_NOT_FOUND');
        checkEnvelope(view.envelope); await verifyBytes(view);
        const old = view.envelope.receipts.find(r => r.operationId === command.operationId);
        if (old) {
          need(same(old.fingerprint, fingerprint), 'OPERATION_ID_REUSED_WITH_DIFFERENT_INPUT');
          return { snapshot: view.envelope.snapshot, result: old.result, replayed: true };
        }
        const before = view.envelope.snapshot, stamp = time();
        let baseline = before;
        if (command.type === 'cancelCapture') {
          baseline = captureCancellationBaseline(view.envelope, command) as ObservationSnapshot;
          need(!view.blobs.has(`temp/${sessionId}/${command.attemptId}`), 'SAVED_CAPTURE_CANNOT_BE_CANCELLED');
        }
        const changed = reduce(baseline, command.type === 'cancelCapture' ? { type: 'recoverCapture' } : command,
          { time: stamp, blobs: view.blobs, prepared, captureOrderFloor: view.envelope.captureOrderHighWater ?? 0 });
        checkSnapshot(changed.snapshot, baseline);
        const snapshot = changed.snapshot as ObservationSnapshot;
        const captureRollback = ['beginCapture', 'rerecord'].includes(command.type) ? {
          attemptId: (changed.result as { attemptId: string }).attemptId,
          draft: command.type === 'rerecord' ? structuredClone(draftItems(before).find(d => d.draftId === command.draftId)) : null,
          pending: command.type === 'rerecord' && before.session.pendingCaptures.some(d => d.draftId === command.draftId),
        } : command.type === 'cancelCapture' ? null : view.envelope.captureRollback;
        const envelope = { ...view.envelope, sessionId, version: view.envelope.version + 1, snapshot,
          localCaptureIndex: captureIndex(captureIndex(view.envelope.localCaptureIndex, before), snapshot),
          captureRollback, captureOrderHighWater: Math.max(view.envelope.captureOrderHighWater ?? 0,
            ...draftItems(snapshot).map(d => d.captureOrder), ...snapshot.records.map(r => r.captureOrder)),
          receipts: [...view.envelope.receipts, { operationId: command.operationId, fingerprint, result: changed.result }] };
        if (await store.commit(sessionId, view.envelope.version, envelope, changed.additions,
          command.type === 'cancelCapture' ? { cancelCapture: { draftId: command.draftId, attemptId: command.attemptId } } : {})) {
          return { snapshot: structuredClone(snapshot), result: structuredClone(changed.result), replayed: false };
        }
      }
      throw new DataError('CONCURRENT_UPDATE_RETRY_REQUIRED');
    },
  };
}
