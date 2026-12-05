// Contract checking only. This module does not produce files, upload, or export a classroom.
import validateLedger from './generated/v14/ledger-snapshot.mjs';
import validateIndex from './generated/v14/audio-index.mjs';
import { validateLedgerInvariants } from './generated/v14/invariants.mjs';
import { requireState as need, same } from './value.mjs';

export function checkLedger14(ledger) {
  need(validateLedger(ledger), 'LEDGER_SCHEMA_INVALID');
  need(validateLedgerInvariants(ledger).length === 0, 'LEDGER_RELATIONS_INVALID');
  return ledger;
}
export function checkAudioIndex14(index, ledger) {
  checkLedger14(ledger); need(validateIndex(index), 'INDEX_SCHEMA_INVALID');
  need(index.sessionId === ledger.session.sessionId && index.exportSetId === ledger.exportManifest.exportSetId
    && index.ledgerSnapshotId === ledger.exportManifest.ledgerSnapshotId, 'INDEX_IDENTITY_MISMATCH');
  need(index.items.length === ledger.records.length, 'INDEX_COUNT_MISMATCH');
  ledger.records.forEach((r,i) => {
    const item=index.items[i]; need(item.recordId===r.recordId && item.audioId===r.audioId && item.revoked===r.revoked, 'INDEX_RECORD_MISMATCH');
    if(r.audioId===null) { need(item.inclusion==='missing_by_confirmed_exception' && r.audioEvidenceStatus==='missing_from_capture', 'INDEX_FAKE_AUDIO'); return; }
    const asset=ledger.audioAssets.find(a=>a.audioId===r.audioId);
    need(asset && item.expectedFileName===asset.exportedFileName && item.byteLength===asset.byteLength && same(item.checksum,asset.checksum), 'INDEX_AUDIO_MISMATCH');
    need(item.inclusion==='unavailable_expected' || item.inclusion===(r.audioEvidenceStatus==='present_unplayable'?'included_unplayable':'included'), 'INDEX_PLAYABILITY_MISMATCH');
  });
  need(index.packageComplete===index.items.every(i=>i.inclusion!=='unavailable_expected'), 'INDEX_COMPLETENESS_MISMATCH');
  return index;
}
