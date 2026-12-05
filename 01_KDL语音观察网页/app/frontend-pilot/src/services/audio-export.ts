import type { ExportEnvelope, ExportBinaryRow, AudioExportMeta, AudioExportStore, ExportServiceOptions, ExportState, LedgerArchive, AudioArchive, AudioIndex, AudioIndexItem, ZipMember } from './export-types.ts';
import { exportErrorCode, checkExportEnvelope } from './export-types.ts';
import validateIndex13 from '../../../data/generated/audio-index.mjs';
import { checkAudioIndex14 } from '../../../data/delivery-contract-v14.mjs';
import { createLedgerExportService } from './ledger-export.ts';
import { checkSnapshot } from '../../../data/contract.mjs';
import { createStoredZip, inspectStoredZip } from '../../../data/zip-archive.mjs';
import { DataError, requireState as need, identifier, same, canonical, digest } from '../../../data/value.mjs';

const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true });
const frozenStages = new Set(['frozen', 'failed', 'handed_off']);
const included = (item: AudioIndexItem) => ['included', 'included_unplayable'].includes(item.inclusion);
const equal = (a: unknown, b: unknown) => a instanceof Uint8Array && b instanceof Uint8Array && a.length === b.length && a.every((v, i) => v === b[i]);

/** Validates exact frozen ledger references and actual ZIP members for both supported protocols. */
export async function checkAudioPackage(index: AudioIndex, ledgerResult: LedgerArchive, entries: ZipMember[]) {
  const { ledger, textBytes, jsonBytes } = ledgerResult;
  if (ledger.schemaVersion === '1.4') checkAudioIndex14(index, ledger);
  else need(validateIndex13(index), 'INDEX_SCHEMA_INVALID');
  need(index.protocolVersion === ledger.protocolVersion && index.sessionId === ledger.session.sessionId
    && index.exportSetId === ledger.exportManifest.exportSetId && index.ledgerSnapshotId === ledger.exportManifest.ledgerSnapshotId, 'INDEX_IDENTITY_MISMATCH');
  need(same(index.ledgerFiles['账本.txt'], await digest(textBytes)) && same(index.ledgerFiles['账本.json'], await digest(jsonBytes)), 'INDEX_LEDGER_HASH_MISMATCH');
  need(index.items.length === ledger.records.length && new Set(index.items.map(i => i.recordId)).size === index.items.length, 'INDEX_COUNT_MISMATCH');
  const names = new Set(['音频索引.json']);
  for (let i = 0; i < ledger.records.length; i++) {
    const r = ledger.records[i], item = index.items[i], inventory = ledger.exportManifest.audioInventory[i];
    need(r && item && inventory, 'INDEX_RECORD_MISMATCH');
    need(item.recordId === r.recordId && item.audioId === r.audioId && item.revoked === r.revoked
      && inventory.recordId === r.recordId && inventory.audioId === item.audioId && inventory.expectedFileName === item.expectedFileName, 'INDEX_RECORD_MISMATCH');
    if (r.audioId === null) {
      need(item.inclusion === 'missing_by_confirmed_exception' && r.audioEvidenceStatus === 'missing_from_capture'
        && item.expectedFileName === null && item.byteLength === null && item.checksum === null, 'INDEX_FAKE_AUDIO');
      continue;
    }
    const a = ledger.audioAssets.find(a => a.audioId === r.audioId);
    need(a && a.recordId === r.recordId && a.sourceAttemptId === r.sourceAttemptId && item.expectedFileName === `${r.recordId}.${a.fileExtension}`
      && a.exportedFileName === item.expectedFileName && item.byteLength === a.byteLength && same(item.checksum, a.checksum), 'INDEX_AUDIO_MISMATCH');
    need(item.inclusion === 'unavailable_expected' || item.inclusion === (r.audioEvidenceStatus === 'present_unplayable' ? 'included_unplayable' : 'included'), 'INDEX_PLAYABILITY_MISMATCH');
    if (included(item)) {
      need(!names.has(item.expectedFileName), 'INDEX_DUPLICATE_NAME'); names.add(item.expectedFileName);
      const entry = entries.find(e => e.name === item.expectedFileName);
      need(entry?.bytes.length === a.byteLength && same(await digest(entry.bytes), a.checksum), 'INDEX_AUDIO_BYTES_MISMATCH');
    }
  }
  need(index.packageComplete === index.items.every(i => i.inclusion !== 'unavailable_expected'), 'INDEX_COMPLETENESS_MISMATCH');
  need(entries.length === names.size && new Set(entries.map(e => e.name)).size === entries.length
    && entries.every(e => names.has(e.name)), 'INDEX_ZIP_MEMBER_MISMATCH');
  const indexEntry = entries.find(e => e.name === '音频索引.json');
  need(indexEntry && same(JSON.parse(decoder.decode(indexEntry.bytes)), index), 'INDEX_ZIP_INDEX_MISMATCH');
  return index;
}

export function createAudioExportService(store: AudioExportStore, { now = () => new Date().toISOString(), retries = 12 }: ExportServiceOptions = {}) {
  const ledgers = createLedgerExportService(store);
  const time = () => { const value = now(); need(typeof value === 'string' && Number.isFinite(Date.parse(value)), 'INVALID_CLOCK'); return value; };
  function eligible(view: ExportEnvelope) {
    need(!view.audioCleanup, 'AUDIO_DELETED_AFTER_EXPORT');
    const s = view.snapshot.session;
    need(s.sessionStatus === 'ended', 'SESSION_NOT_ENDED');
    need(s.activeCapture === null && !s.pendingCaptures.length && s.endEligibility.canEnd
      && !s.endEligibility.pendingItems.length && !s.activeIssues.length, 'UNFINISHED_OBSERVATIONS');
    need(view.ledgerExport?.stage === 'handed_off' && view.ledgerExport!.runtime.ledger.deliveryStatus === 'handed_off'
      && view.ledgerExport!.runtime.ledger.deliveredAt, 'LEDGER_NOT_HANDED_OFF');
  }
  function state(view: ExportEnvelope, conflict = false): ExportState  {
    const meta = view.audioExport;
    if (!meta) {
      try { eligible(view); return { phase: 'ready', operationId: null, conflict }; }
      catch (e) { return { phase: 'blocked', blockedCode: exportErrorCode(e), operationId: null, conflict }; }
    }
    return { phase: meta.stage === 'preparing' ? 'unknown' : meta.stage === 'handed_off' ? 'handed-off' : meta.stage,
      operationId: meta.operationId, exportSetId: meta.exportSetId, ledgerSnapshotId: meta.ledgerSnapshotId, fileName: meta.fileName,
      packageComplete: meta.packageComplete, missingCount: meta.missingCount, failureCode: meta.failureCode, version: view.version, conflict };
  }
  function assertMeta(view: ExportEnvelope): AudioExportMeta  {
    const m = view.audioExport, l = view.ledgerExport!;
    need(m?.schemaVersion === 'M017-1' && ['preparing', ...frozenStages].includes(m.stage), 'AUDIO_EXPORT_METADATA_INVALID');
    identifier(m.operationId);
    need(m.exportSetId === l.exportSetId && m.ledgerSnapshotId === l.ledgerSnapshotId
      && m.fileName === `KDL-${l.exportSetId}-原音.zip` && m.sourceSnapshotChecksum && same(m.sourceSnapshotChecksum, l.sourceSnapshotChecksum), 'AUDIO_EXPORT_BATCH_MISMATCH');
    const history = m.history?.[0];
    need(m.history?.length === 1 && history && history.exportSetId === m.exportSetId && history.ledgerSnapshotId === m.ledgerSnapshotId
      && history.userConfirmedAt === null, 'AUDIO_EXPORT_HISTORY_INVALID');
    need((m.stage === 'handed_off') === Boolean(history.audioDeliveredAt), 'AUDIO_EXPORT_HANDOFF_INVALID');
    if (m.stage === 'preparing') need(m.index === null && m.archive === null && m.packageComplete === null, 'AUDIO_EXPORT_PREPARING_HAS_BYTES');
    else for (const [field, suffix] of [['index', 'index'], ['archive', 'zip']] as const) {
      const item = m[field];
      need(item?.key === `export/${view.sessionId}/${m.ledgerSnapshotId}/audio-${suffix}` && item.byteLength > 0
        && item.checksum?.algorithm === 'sha256' && /^[a-f0-9]{64}$/.test(item.checksum.value), 'AUDIO_EXPORT_MEMBER_METADATA_INVALID');
    }
    return m;
  }
  async function read(sessionId: string) {
    const view = await store.readEnvelope(identifier(sessionId)); need(view, 'SESSION_NOT_FOUND'); checkExportEnvelope(view, sessionId); checkSnapshot(view.snapshot);
    need(view.sessionId === sessionId && view.snapshot.session.sessionId === sessionId && Number.isInteger(view.version)
      && Array.isArray(view.receipts) && new Set(view.receipts.map(r => r.operationId)).size === view.receipts.length, 'ENVELOPE_INVALID');
    if (view.audioExport) { eligible(view); assertMeta(view); }
    return view;
  }
  async function ledgerFor(view: ExportEnvelope) {
    eligible(view);
    need(same(await digest(encoder.encode(canonical(view.snapshot))), view.ledgerExport!.sourceSnapshotChecksum), 'AUDIO_EXPORT_SOURCE_CHANGED');
    return ledgers.archive(view.sessionId, view.ledgerExport!.operationId);
  }
  async function commit(view: ExportEnvelope, meta: AudioExportMeta, additions: ExportBinaryRow[], type: string) {
    const operationId = `m017-${type}-${(await digest(encoder.encode(meta.operationId))).value.slice(0, 32)}`;
    const result = { stage: meta.stage, exportSetId: meta.exportSetId, ledgerSnapshotId: meta.ledgerSnapshotId };
    const receipt = { operationId, fingerprint: await digest(encoder.encode(canonical(result))), result };
    const next = { ...view, version: view.version + 1, audioExport: meta, receipts: [...view.receipts, receipt] };
    assertMeta(next);
    return store.commit(view.sessionId, view.version, next, additions, { allowExport: true });
  }
  async function readback(view: ExportEnvelope): Promise<AudioArchive>  {
    const meta = assertMeta(view); need(frozenStages.has(meta.stage), 'AUDIO_EXPORT_NOT_FROZEN');
    const ledgerResult = await ledgerFor(view);
    const rows = await store.readBytes(view.sessionId, [meta.index!.key, meta.archive!.key]) as Map<string, ExportBinaryRow>;
    for (const item of [meta.index!, meta.archive!]) {
      const row = rows.get(item.key);
      need(row?.sessionId === view.sessionId && row.bytes instanceof Uint8Array && row.bytes.length === item.byteLength
        && same(row.checksum, item.checksum) && same(await digest(row.bytes), item.checksum), 'AUDIO_EXPORT_BYTES_DAMAGED');
    }
    const indexBytes = rows.get(meta.index!.key)!.bytes.slice(), archiveBytes = rows.get(meta.archive!.key)!.bytes.slice();
    const text = decoder.decode(indexBytes); need(text.endsWith('\n') && !text.includes('\r') && indexBytes[0] !== 0xef, 'INDEX_ENCODING_INVALID');
    const index = JSON.parse(text) as AudioIndex, entries = inspectStoredZip(archiveBytes);
    need(equal(entries.find(e => e.name === '音频索引.json')?.bytes, indexBytes), 'AUDIO_INDEX_BYTES_MISMATCH');
    await checkAudioPackage(index, ledgerResult, entries);
    need(meta.packageComplete === index.packageComplete && meta.missingCount === index.items.filter(i => i.inclusion === 'unavailable_expected').length, 'AUDIO_EXPORT_COMPLETENESS_MISMATCH');
    return { ...state(view), indexBytes, archiveBytes, index };
  }
  async function begin(sessionId: string, operationId: string) {
    identifier(operationId);
    for (let attempt = 0; attempt < retries; attempt++) {
      const view = await read(sessionId); await ledgerFor(view);
      if (view.audioExport) return state(view, view.audioExport.operationId !== operationId);
      const l = view.ledgerExport!, createdAt = time();
      const meta: AudioExportMeta = { schemaVersion: 'M017-1', operationId, exportSetId: l.exportSetId, ledgerSnapshotId: l.ledgerSnapshotId,
        fileName: `KDL-${l.exportSetId}-原音.zip`, sourceSnapshotChecksum: l.sourceSnapshotChecksum, createdAt, updatedAt: createdAt,
        stage: 'preparing', index: null, archive: null, packageComplete: null, missingCount: null, failureCode: null,
        history: [{ exportSetId: l.exportSetId, ledgerSnapshotId: l.ledgerSnapshotId, ledgerDeliveredAt: l.runtime.ledger.deliveredAt, audioDeliveredAt: null, userConfirmedAt: null }] };
      if (await commit(view, meta, [], 'begin')) return state({ ...view, audioExport: meta });
    }
    throw new DataError('CONCURRENT_UPDATE_RETRY_REQUIRED');
  }
  async function freeze(sessionId: string, operationId: string) {
    identifier(operationId);
    for (let attempt = 0; attempt < retries; attempt++) {
      const view = await read(sessionId), meta = view.audioExport; need(meta, 'AUDIO_EXPORT_NOT_STARTED');
      if (meta.operationId !== operationId) return state(view, true);
      if (frozenStages.has(meta.stage)) return readback(view);
      const ledgerResult = await ledgerFor(view), ledger = ledgerResult.ledger;
      // Raw read deliberately avoids observation-service's all-evidence recovery gate:
      // an absent expected original must be represented, never silently dropped.
      const raw = await store.read(sessionId) as { envelope: ExportEnvelope | null; blobs: Map<string, ExportBinaryRow> };
      if (raw.envelope?.version !== view.version) continue;
      const items: AudioIndexItem[] = [], entries: ZipMember[] = [];
      for (const r of ledger.records) {
        if (r.audioId === null) { items.push({ recordId: r.recordId, audioId: null, expectedFileName: null, inclusion: 'missing_by_confirmed_exception', byteLength: null, checksum: null, revoked: r.revoked }); continue; }
        const a = ledger.audioAssets.find(a => a.audioId === r.audioId), local = view.snapshot.audioAssets.find(a => a.audioId === r.audioId);
        need(a && local && local.recordId === r.recordId && local.storageKey === `audio/${sessionId}/${r.audioId}`, 'AUDIO_EXPORT_SOURCE_LINK_INVALID');
        const fileName = `${r.recordId}.${a.fileExtension}`;
        need(fileName === a.exportedFileName, 'AUDIO_EXPORT_FILENAME_MISMATCH');
        const row = raw.blobs.get(local.storageKey);
        if (row) need(row.sessionId === sessionId && row.bytes instanceof Uint8Array && row.bytes.length === a.byteLength
          && same(row.checksum, a.checksum) && same(await digest(row.bytes), a.checksum), 'AUDIO_SOURCE_BYTES_DAMAGED');
        const inclusion = !row ? 'unavailable_expected' : r.audioEvidenceStatus === 'present_unplayable' ? 'included_unplayable' : 'included';
        items.push({ recordId: r.recordId, audioId: r.audioId, expectedFileName: fileName, inclusion, byteLength: a.byteLength, checksum: a.checksum, revoked: r.revoked });
        if (row) entries.push({ name: fileName, bytes: row.bytes.slice() });
      }
      const index = { protocolVersion: ledger.protocolVersion, sessionId, exportSetId: meta.exportSetId, ledgerSnapshotId: meta.ledgerSnapshotId,
        ledgerFiles: { '账本.txt': await digest(ledgerResult.textBytes), '账本.json': await digest(ledgerResult.jsonBytes) },
        packageComplete: items.every(i => i.inclusion !== 'unavailable_expected'), items };
      const indexBytes = encoder.encode(JSON.stringify(index, null, 2) + '\n');
      entries.unshift({ name: '音频索引.json', bytes: indexBytes });
      const archiveBytes = new Uint8Array(createStoredZip(entries, { timestamp: meta.createdAt }));
      await checkAudioPackage(index, ledgerResult, inspectStoredZip(archiveBytes));
      const next = structuredClone(meta), additions: ExportBinaryRow[] = [];
      for (const [field, suffix, bytes] of [['index', 'index', indexBytes], ['archive', 'zip', archiveBytes]] as const) {
        const key = `export/${sessionId}/${meta.ledgerSnapshotId}/audio-${suffix}`, checksum = await digest(bytes);
        next[field] = { key, byteLength: bytes.length, checksum }; additions.push({ key, sessionId, bytes, checksum });
      }
      Object.assign(next, { stage: 'frozen', packageComplete: index.packageComplete, missingCount: items.filter(i => i.inclusion === 'unavailable_expected').length, updatedAt: time() });
      if (await commit(view, next, additions, 'freeze')) return readback(await read(sessionId));
    }
    throw new DataError('CONCURRENT_UPDATE_RETRY_REQUIRED');
  }
  async function finish(sessionId: string, operationId: string, failed: boolean) {
    identifier(operationId);
    for (let attempt = 0; attempt < retries; attempt++) {
      const view = await read(sessionId), meta = view.audioExport; need(meta, 'AUDIO_EXPORT_NOT_STARTED');
      if (meta.operationId !== operationId) return state(view, true);
      await readback(view);
      if (meta.stage === 'handed_off' || failed && meta.stage === 'failed') return state(view);
      const next = structuredClone(meta); next.stage = failed ? 'failed' : 'handed_off'; next.failureCode = failed ? 'DOWNLOAD_TRIGGER_FAILED' : null;
      next.updatedAt = time(); if (!failed) next.history[0]!.audioDeliveredAt = next.updatedAt;
      if (await commit(view, next, [], failed ? 'failure' : 'handoff')) return state({ ...view, audioExport: next, version: view.version + 1 });
    }
    throw new DataError('CONCURRENT_UPDATE_RETRY_REQUIRED');
  }
  return { begin, freeze,
    async prepare(sessionId: string, operationId: string) { const first = await begin(sessionId, operationId); return first.conflict ? first : freeze(sessionId, operationId); },
    async inspect(sessionId: string) { const view = await read(sessionId); if (view.audioExport && frozenStages.has(view.audioExport.stage)) await readback(view); return state(view); },
    async archive(sessionId: string, operationId: string) { const view = await read(sessionId); need(view.audioExport?.operationId === identifier(operationId), 'STALE_EXPORT_OPERATION'); return readback(view); },
    markHandedOff: (id: string, op: string) => finish(id, op, false), markFailure: (id: string, op: string) => finish(id, op, true),
  };
}
