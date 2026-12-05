import type { ExportEnvelope, AudioExportStore, ExportServiceOptions, ExportState, ConfirmationMeta, ExportBatch } from './export-types.ts';
import { exportErrorCode, checkExportEnvelope } from './export-types.ts';
import { createAudioExportService } from './audio-export.ts';
import { checkSnapshot } from '../../../data/contract.mjs';
import { identifier, requireState as need, digest, canonical, same, DataError } from '../../../data/value.mjs';

export const RETENTION_MS = 604800000;
const encoder = new TextEncoder();
export function createExportConfirmationService(store: AudioExportStore, { now = () => new Date().toISOString() }: ExportServiceOptions = {}) {
  const audio = createAudioExportService(store);
  const instant = () => { const n = Date.parse(now()); need(Number.isFinite(n), 'INVALID_CLOCK'); return n; };
  async function read(id: string) { const v = await store.readEnvelope(identifier(id)); need(v, 'SESSION_NOT_FOUND'); checkExportEnvelope(v, id); checkSnapshot(v.snapshot); return v; }
  function saved(v: ExportEnvelope, openedAt: number): ExportState | null  {
    const m = v.exportConfirmation;
    if (m) {
      const history = m.history?.[0];
      need(m.schemaVersion === 'M018-1' && m.confirmationMethod === 'user_confirmed_files_openable'
        && m.cleanupReminderAt === new Date(Date.parse(m.confirmedAt) + RETENTION_MS).toISOString()
        && m.history?.length === 1 && history && history.userConfirmedAt === m.confirmedAt
        && history.exportSetId === m.exportSetId && history.ledgerSnapshotId === m.ledgerSnapshotId, 'CONFIRMATION_METADATA_INVALID');
      identifier(m.operationId);
      return { ...structuredClone(m), phase: 'confirmed', reminderStatus: openedAt >= Date.parse(m.cleanupReminderAt) ? 'due' : 'not_due' };
    }
    const old = v.snapshot.retentionRuntime;
    if (old?.exportConfirmation.status === 'confirmed') return { ...structuredClone(old.exportConfirmation), phase: 'confirmed', legacy: true,
      cleanupReminderAt: old.cleanupReminderAt, reminderStatus: openedAt >= Date.parse(old.cleanupReminderAt) ? 'due' : 'not_due' };
    return null;
  }
  async function eligibility(v: ExportEnvelope) {
    const l = v.ledgerExport, a = v.audioExport;
    need(l?.stage === 'handed_off' && a?.stage === 'handed_off', 'BOTH_FILES_NOT_HANDED_OFF');
    need(l.exportSetId === a.exportSetId && l.ledgerSnapshotId === a.ledgerSnapshotId, 'CONFIRMATION_BATCH_MISMATCH');
    const verified = await audio.archive(v.sessionId, a.operationId);
    need(verified.packageComplete === true, 'AUDIO_PACKAGE_INCOMPLETE');
    return { exportSetId: l.exportSetId, ledgerSnapshotId: l.ledgerSnapshotId };
  }
  async function inspect(id: string, { openedAt = instant() }: { openedAt?: number } = {}) {
    need(Number.isFinite(openedAt), 'INVALID_CLOCK');
    const v = await read(id), existing = saved(v, openedAt); if (existing) return existing;
    try { return { phase: 'ready', ...await eligibility(v), operationId: null, reminderStatus: 'not_scheduled' }; }
    catch (e) { return { phase: 'blocked', blockedCode: exportErrorCode(e) ?? 'READBACK_FAILED', reminderStatus: 'not_scheduled' }; }
  }
  async function confirm(id: string, operationId: string, expected: Partial<ExportBatch>) {
    identifier(operationId); need(expected?.exportSetId && expected?.ledgerSnapshotId, 'EXPECTED_BATCH_REQUIRED');
    for (let retry = 0; retry < 12; retry++) {
      const v = await read(id), existing = saved(v, instant());
      if (existing) return { ...existing, conflict: existing.operationId !== operationId };
      const batch = await eligibility(v); need(same(batch, { exportSetId: expected.exportSetId, ledgerSnapshotId: expected.ledgerSnapshotId }), 'STALE_CONFIRMATION_BATCH');
      const confirmedAt = new Date(instant()).toISOString();
      const meta: ConfirmationMeta = { schemaVersion: 'M018-1', operationId, ...batch, confirmationMethod: 'user_confirmed_files_openable', confirmedAt,
        cleanupReminderAt: new Date(Date.parse(confirmedAt) + RETENTION_MS).toISOString(),
        history: [{ ...batch, ledgerDeliveredAt: v.ledgerExport!.runtime.ledger.deliveredAt, audioDeliveredAt: v.audioExport!.history[0]!.audioDeliveredAt, userConfirmedAt: confirmedAt }] };
      const receiptId = `m018-confirm-${(await digest(encoder.encode(operationId))).value.slice(0,32)}`;
      need(!v.receipts.some(r => r.operationId === receiptId), 'CONFIRMATION_RECEIPT_CONFLICT');
      const next = { ...v, version: v.version + 1, exportConfirmation: meta,
        receipts: [...v.receipts, { operationId: receiptId, fingerprint: await digest(encoder.encode(canonical(meta))), result: meta }] };
      if (await store.commit(id, v.version, next, [], { allowExport: true })) return saved(next, Date.parse(confirmedAt));
    }
    throw new DataError('CONCURRENT_UPDATE_RETRY_REQUIRED');
  }
  return { inspect, confirm };
}
