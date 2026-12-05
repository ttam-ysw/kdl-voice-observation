import { requireState as need, identifier, same } from './value.mjs';

export const cleanupKey = (v, key) => typeof key === 'string' && (key.startsWith(`audio/${v.sessionId}/`) || key.startsWith(`temp/${v.sessionId}/`) || key === v.audioExport?.archive?.key);
export function confirmedBatch(v) {
  const m = v.exportConfirmation ?? v.snapshot.retentionRuntime?.exportConfirmation;
  const h = v.exportConfirmation?.history?.[0] ?? v.snapshot.exportRuntime?.history?.find(h => h.exportSetId === m?.exportSetId);
  if(v.exportConfirmation) need(m.schemaVersion==='M018-1' && m.history?.length===1
    && Number.isFinite(Date.parse(m.confirmedAt)) && Date.parse(m.cleanupReminderAt)-Date.parse(m.confirmedAt)===604800000
    && v.receipts.some(r=>r.operationId.startsWith('m018-confirm-')&&same(r.result,m)), 'CLEANUP_CONFIRMATION_RECEIPT_INVALID');
  need(v.snapshot.session.sessionStatus === 'ended' && m?.confirmationMethod === 'user_confirmed_files_openable'
    && Number.isFinite(Date.parse(m.confirmedAt)) && h?.userConfirmedAt === m.confirmedAt
    && h.ledgerDeliveredAt && h.audioDeliveredAt && h.exportSetId === v.ledgerExport?.exportSetId
    && h.ledgerSnapshotId === v.ledgerExport?.ledgerSnapshotId && m.exportSetId === h.exportSetId
    && v.audioExport?.exportSetId === h.exportSetId && v.audioExport?.ledgerSnapshotId === h.ledgerSnapshotId
    && v.ledgerExport.stage === 'handed_off' && v.audioExport.stage === 'handed_off' && v.audioExport.packageComplete === true
    && h.ledgerDeliveredAt === v.ledgerExport.runtime.ledger.deliveredAt && h.audioDeliveredAt === v.audioExport.history[0].audioDeliveredAt, 'CLEANUP_CONFIRMATION_REQUIRED');
  return { exportSetId: h.exportSetId, ledgerSnapshotId: h.ledgerSnapshotId, confirmedAt: m.confirmedAt };
}
export function checkAudioCleanup(v) {
  const m = v.audioCleanup; if (!m) return null;
  const batch = confirmedBatch(v);
  need(m.schemaVersion === 'M019-1' && m.status === 'deleted_after_export' && m.confirmationMethod === 'user_confirmed_audio_cleanup'
    && same(m.batch, batch) && Number.isFinite(Date.parse(m.deletedAt)) && Array.isArray(m.objects) && m.objects.length > 0
    && new Set(m.objects.map(o => o.key)).size === m.objects.length
    && m.objects.every(o => cleanupKey(v, o.key) && Number.isSafeInteger(o.byteLength) && o.byteLength > 0 && o.checksum?.algorithm === 'sha256' && /^[a-f0-9]{64}$/.test(o.checksum.value))
    && m.totalBytes === m.objects.reduce((n,o) => n+o.byteLength,0)
    && m.objects.some(o => o.key === v.audioExport.archive.key && same(o.checksum,v.audioExport.archive.checksum)), 'CLEANUP_METADATA_INVALID');
  identifier(m.operationId);
  need(v.receipts.some(r => r.operationId === `m019-${m.operationId}` && same(r.result,m)), 'CLEANUP_RECEIPT_MISSING');
  return m;
}

// Called inside the same IndexedDB transaction as exact-key deletion.
export function checkCleanupCommit(previous, next, rows) {
  need(!previous.audioCleanup, 'CLEANUP_ALREADY_RECORDED');
  const m = checkAudioCleanup(next);
  need(m && next.version === previous.version+1 && same({ ...next, version:previous.version, receipts:previous.receipts, audioCleanup:undefined }, { ...previous, audioCleanup:undefined }), 'CLEANUP_CHANGED_UNRELATED_STATE');
  need(next.receipts.length === previous.receipts.length+1 && previous.receipts.every((r,i)=>same(r,next.receipts[i])), 'RECEIPT_HISTORY_CHANGED');
  const selected=rows.filter(r=>cleanupKey(previous,r.key)).sort((a,b)=>a.key.localeCompare(b.key));
  need(same(selected.map(r=>({key:r.key,byteLength:r.bytes.byteLength,checksum:r.checksum})),m.objects), 'CLEANUP_OBJECTS_CHANGED');
  need(selected.every(r=>r.sessionId===previous.sessionId), 'CLEANUP_FOREIGN_ROW');
  return m.objects;
}
