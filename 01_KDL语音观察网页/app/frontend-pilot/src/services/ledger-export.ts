import type { ExportSnapshot, ExportAudioAsset, ExportManifest, ExportLedger, ExportDelivery, ExportEnvelope, LedgerExportMeta, ExportBinaryRow, LedgerExportStore, ExportServiceOptions, ExportState, LedgerArchive } from './export-types.ts';
import { exportErrorCode, exportErrorMessage, checkExportEnvelope } from './export-types.ts';
import validateLedger13 from '../../../data/generated/ledger-snapshot.mjs';
import { validateLedgerInvariants as validateLedgerInvariants13 } from '../../../data/generated/invariants.mjs';
import { checkLedger14 } from '../../../data/delivery-contract-v14.mjs';
import { checkSnapshot } from '../../../data/contract.mjs';
import { createStoredZip, inspectStoredZip } from '../../../data/zip-archive.mjs';
import { DataError, requireState as need, identifier, same, canonical, digest } from '../../../data/value.mjs';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const memberNames = Object.freeze(['账本.txt', '账本.json'] as const);
const audioFields = Object.freeze(['audioId', 'recordId', 'sourceAttemptId', 'mimeType', 'fileExtension', 'byteLength', 'durationMs', 'checksum', 'exportedFileName'] as const);
const sourceLabels: Record<string, string> = Object.freeze({ asr: '语音识别', manual: '手动输入' });
const reasons: Record<string, string> = Object.freeze({
  capture_interrupted: '采集异常中断', audio_too_short: '音频不足最低有效时长', audio_unavailable: '未取得可播放原音',
  asr_unavailable: '语音识别不可用后确认手动输入', max_duration_reached: '达到最长录音时限后确认手动输入',
  audio_unplayable: '已保存原音不可播放后确认手动输入',
});
const evidenceLabels: Record<string, string> = Object.freeze({
  present_local: '快照时原音在本机', present_unplayable: '原音字节已保存但不可播放',
  missing_from_capture: '原音证据缺失（已确认手打特例）', deleted_locally_after_export: '原音已导出后由用户删除',
});
const persistedStages = new Set(['frozen', 'handed_off', 'failed']);
const pick = <T extends object, K extends keyof T>(value: T, fields: readonly K[]): Pick<T, K> => Object.fromEntries(fields.map(key => [key, structuredClone(value[key])])) as Pick<T, K>;
const equalBytes = (left: unknown, right: unknown) => left instanceof Uint8Array && right instanceof Uint8Array
  && left.byteLength === right.byteLength && left.every((byte, index) => byte === right[index]);

function timestamp(now: () => string) {
  const value = now();
  need(typeof value === 'string' && Number.isFinite(Date.parse(value)), 'INVALID_CLOCK');
  return value;
}

function eligible(snapshot: ExportSnapshot) {
  const session = snapshot.session;
  need(session.sessionStatus === 'ended', 'SESSION_NOT_ENDED');
  need(session.activeCapture === null && session.pendingCaptures.length === 0
    && session.endEligibility.canEnd === true && session.endEligibility.pendingItems.length === 0, 'UNFINISHED_OBSERVATIONS');
  need(session.activeIssues.length === 0, 'SESSION_HAS_ACTIVE_ISSUES');
}

function checkEnvelope(envelope: unknown): asserts envelope is ExportEnvelope { checkExportEnvelope(envelope); }

function inventory(snapshot: ExportSnapshot) {
  return snapshot.records.map(record => {
    if (record.audioId === null) {
      need(record.audioEvidenceStatus === 'missing_from_capture', 'LEDGER_FAKE_MISSING_AUDIO');
      return { recordId: record.recordId, audioId: null, expectedFileName: null, evidenceStatus: 'missing_by_confirmed_exception' };
    }
    const matches = snapshot.audioAssets.filter(asset => asset.audioId === record.audioId);
    need(matches.length === 1, 'LEDGER_AUDIO_NOT_ONE_TO_ONE');
    const asset = matches[0]!;
    need(asset.recordId === record.recordId && asset.sourceAttemptId === record.sourceAttemptId
      && asset.checksum?.algorithm === 'sha256' && /^[0-9a-f]{64}$/.test(asset.checksum.value)
      && Number.isInteger(asset.byteLength) && asset.byteLength > 0, 'LEDGER_AUDIO_METADATA_INCOMPLETE');
    const expectedFileName = asset.exportedFileName ?? `${asset.recordId}.${asset.fileExtension}`;
    return { recordId: record.recordId, audioId: asset.audioId, expectedFileName, evidenceStatus: 'present' };
  });
}

function exportedAudio(asset: ExportAudioAsset) {
  return { ...pick(asset, audioFields), exportedFileName: asset.exportedFileName ?? `${asset.recordId}.${asset.fileExtension}` };
}

function localAudioWithExportName(asset: ExportAudioAsset) {
  return { ...structuredClone(asset), exportedFileName: asset.exportedFileName ?? `${asset.recordId}.${asset.fileExtension}` };
}

function ledgerProjection(snapshot: ExportSnapshot, manifest: ExportManifest): ExportLedger  {
  need(manifest, 'LEDGER_MANIFEST_REQUIRED');
  const ledger = {
    protocolVersion: snapshot.schemaVersion === '1.4' ? 'M014-1' : 'M006-1',
    ...pick(snapshot, ['schemaVersion', 'errorCatalogVersion', 'observationContext', 'configSnapshot']),
    session: pick(snapshot.session, ['sessionId', 'sessionStatus', 'contextLockedAt', 'startedAt', 'endedAt', 'errorHistory']),
    records: structuredClone(snapshot.records),
    audioAssets: snapshot.audioAssets.map(exportedAudio),
    exportManifest: structuredClone(manifest),
  };
  if (ledger.schemaVersion === '1.4') checkLedger14(ledger);
  else {
    need(validateLedger13(ledger), 'LEDGER_SCHEMA_INVALID');
    need(validateLedgerInvariants13(ledger).length === 0, 'LEDGER_RELATIONS_INVALID');
  }
  return ledger;
}

export function renderLedgerTxt(ledger: ExportLedger) {
  const q = JSON.stringify;
  const lines = [
    'KDL课堂观察原始账本', `协议版本：${ledger.protocolVersion}`, '状态：已结束',
    `课堂编号：${q(ledger.session.sessionId)}`,
    `本批导出编号：${q(ledger.exportManifest.exportSetId)}`,
    `账本快照编号：${q(ledger.exportManifest.ledgerSnapshotId)}`,
    `快照时间：${q(ledger.exportManifest.snapshotCreatedAt)}`,
    `观察者：${q(ledger.observationContext.observer)}`,
    `观察对象：${q(ledger.observationContext.observationTarget)}`,
    `开始时间：${q(ledger.session.startedAt)}`, `结束时间：${q(ledger.session.endedAt)}`,
    `原始记录：共${ledger.records.length}条`,
    `有效记录：共${ledger.records.filter(record => !record.revoked).length}条`, '', '【原始记录】',
  ];
  for (const record of ledger.records) {
    const asset = ledger.audioAssets.find(item => item.audioId === record.audioId);
    lines.push(`第${record.sequence}条`, `记录编号：${q(record.recordId)}`, `采集顺序：${record.captureOrder}`,
      `采集时间：${q(record.capturedAt)}`, `文字来源：${sourceLabels[record.textSource] ?? record.textSource}`,
      `手动输入原因：${record.manualEntryReason === null ? '无' : reasons[record.manualEntryReason] ?? record.manualEntryReason}`,
      `状态：${record.revoked ? '已撤销' : '有效'}`, `原文：${q(record.rawText)}`, `当前修订文字：${q(record.editedText)}`,
      `原音证据：${evidenceLabels[record.audioEvidenceStatus] ?? record.audioEvidenceStatus}`, `原音文件：${q(asset?.exportedFileName ?? null)}`,
      `技术复核原因：${q(record.reviewReasons)}`, `修订历史：${q(record.revisionHistory)}`, '');
  }
  lines.push('【观察说明】', '原文和当前修订文字分开保存；null 表示没有修订，不是空字符串。',
    '原文使用JSON字符串转义；逐字恢复时使用JSON解析，不删除空格、不转换数字、不润色。',
    '已撤销记录仍保留原文、原音对应关系和操作历史。完整技术历史见同包账本.json。',
    '文字来源属于元数据，不应拼入观察正文。', '未记录不等于0、未发生或未达成。', '');
  return encoder.encode(lines.join('\n'));
}

function jsonBytes(value: unknown) { return encoder.encode(`${JSON.stringify(value, null, 2)}\n`); }

export function buildLedgerArtifacts(snapshot: ExportSnapshot, manifest: ExportManifest) {
  const ledger = ledgerProjection(snapshot, manifest);
  const text = renderLedgerTxt(ledger), json = jsonBytes(ledger);
  const archive = new Uint8Array(createStoredZip([{ name: memberNames[0], bytes: text }, { name: memberNames[1], bytes: json }], {
    timestamp: ledger.exportManifest.snapshotCreatedAt,
  }));
  const inspected = inspectStoredZip(archive);
  need(inspected.length === 2 && inspected.every((entry, index) => entry.name === memberNames[index]
    && equalBytes(entry.bytes, index === 0 ? text : json)), 'LEDGER_ZIP_READBACK_MISMATCH');
  return { ledger, text, json, archive };
}

function delivery(status: string, fileName: string | null = null, createdAt: string | null = null): ExportDelivery  {
  return { deliveryStatus: status, fileName, contains: fileName ? [...memberNames] : [], createdAt, deliveredAt: null };
}

async function identities(sessionId: string, operationId: string) {
  const value = (await digest(encoder.encode(`${sessionId}|${operationId}`))).value.slice(0, 32);
  return { exportSetId: `m016-${value}`, ledgerSnapshotId: `ledger-${value}` };
}

function sourceValue(snapshot: ExportSnapshot) {
  return structuredClone(snapshot);
}

function publicState(envelope: ExportEnvelope, { recovered = false, conflict = false }: { recovered?: boolean; conflict?: boolean } = {}): ExportState  {
  const snapshot = envelope.snapshot, meta = envelope.ledgerExport ?? null;
  if (!meta) {
    try { eligible(snapshot); }
    catch (error) { return { phase: 'blocked', blockedCode: exportErrorCode(error) ?? exportErrorMessage(error), operationId: null, fileName: null, recovered, conflict }; }
    return { phase: 'ready', operationId: null, fileName: null, recovered, conflict };
  }
  const phase = meta.stage === 'preparing' ? 'unknown' : meta.stage === 'handed_off' ? 'handed-off' : meta.stage;
  return { phase, operationId: meta.operationId, exportSetId: meta.exportSetId, ledgerSnapshotId: meta.ledgerSnapshotId,
    fileName: meta.fileName, failureCode: meta.failureCode, recovered, conflict, version: envelope.version };
}

function assertMeta(envelope: ExportEnvelope): LedgerExportMeta  {
  const meta = envelope.ledgerExport;
  need(meta && meta.schemaVersion === 'M016-1' && ['preparing', ...persistedStages].includes(meta.stage), 'LEDGER_EXPORT_METADATA_INVALID');
  identifier(meta.operationId); identifier(meta.exportSetId); identifier(meta.ledgerSnapshotId);
  need(meta.fileName === `KDL-${meta.exportSetId}-账本.zip` && meta.sourceSnapshotChecksum?.algorithm === 'sha256'
    && /^[0-9a-f]{64}$/.test(meta.sourceSnapshotChecksum.value), 'LEDGER_EXPORT_METADATA_INVALID');
  const manifest = meta.manifest;
  need(manifest?.exportSetId === meta.exportSetId && manifest.ledgerSnapshotId === meta.ledgerSnapshotId
    && manifest.snapshotCreatedAt === meta.snapshotCreatedAt, 'LEDGER_EXPORT_MANIFEST_MISMATCH');
  const projected = structuredClone(envelope.snapshot);
  projected.audioAssets = projected.audioAssets.map(localAudioWithExportName);
  projected.exportManifest = structuredClone(meta.manifest);
  projected.exportRuntime = structuredClone(meta.runtime);
  checkSnapshot(projected);
  if (meta.stage === 'preparing') need(meta.members.length === 0 && meta.archive === null, 'LEDGER_EXPORT_PREPARING_HAS_BYTES');
  else {
    need(Array.isArray(meta.members) && meta.members.length === 2 && meta.members.every((item, index) => item.name === memberNames[index]
      && item.key === `export/${envelope.sessionId}/${meta.ledgerSnapshotId}/${index === 0 ? 'txt' : 'json'}`
      && Number.isInteger(item.byteLength) && item.byteLength > 0 && item.checksum?.algorithm === 'sha256'
      && /^[0-9a-f]{64}$/.test(item.checksum.value)), 'LEDGER_EXPORT_MEMBER_METADATA_INVALID');
    need(meta.archive?.key === `export/${envelope.sessionId}/${meta.ledgerSnapshotId}/zip`
      && Number.isInteger(meta.archive!.byteLength) && meta.archive!.byteLength > 0 && meta.archive!.checksum?.algorithm === 'sha256'
      && /^[0-9a-f]{64}$/.test(meta.archive!.checksum.value), 'LEDGER_EXPORT_ARCHIVE_METADATA_INVALID');
  }
  return meta;
}

async function receipt(type: string, operationId: string, result: unknown) {
  const fingerprint = await digest(encoder.encode(canonical({ type, operationId, result })));
  return { operationId: `m016-${type}-${fingerprint.value.slice(0, 32)}`, fingerprint, result: structuredClone(result) };
}

async function frozenReadback(store: LedgerExportStore, envelope: ExportEnvelope): Promise<LedgerArchive>  {
  const meta = assertMeta(envelope);
  need(persistedStages.has(meta.stage), 'LEDGER_EXPORT_NOT_FROZEN');
  const expected = [...meta.members.map(item => item.key), meta.archive!.key];
  const rows = await store.readBytes(envelope.sessionId, expected) as Map<string, ExportBinaryRow>;
  need(rows.size === expected.length, 'LEDGER_EXPORT_BYTES_MISSING');
  for (const item of [...meta.members, meta.archive!]) {
    const row = rows.get(item.key);
    need(row?.sessionId === envelope.sessionId && row.bytes instanceof Uint8Array && row.bytes.byteLength === item.byteLength
      && same(row.checksum, item.checksum) && same(await digest(row.bytes), item.checksum), 'LEDGER_EXPORT_BYTES_DAMAGED');
  }
  const text = rows.get(meta.members[0]!.key)!.bytes.slice(), json = rows.get(meta.members[1]!.key)!.bytes.slice();
  const archive = rows.get(meta.archive!.key)!.bytes.slice();
  need(text[0] !== 0xef || text[1] !== 0xbb || text[2] !== 0xbf, 'LEDGER_UTF8_BOM_NOT_ALLOWED');
  need(json[0] !== 0xef || json[1] !== 0xbb || json[2] !== 0xbf, 'LEDGER_UTF8_BOM_NOT_ALLOWED');
  let ledger: ExportLedger, textValue: string, jsonValue: string;
  try { textValue = decoder.decode(text); jsonValue = decoder.decode(json); ledger = JSON.parse(jsonValue) as ExportLedger; }
  catch { throw new DataError('LEDGER_UTF8_OR_JSON_INVALID'); }
  need(textValue.endsWith('\n') && jsonValue.endsWith('\n') && !textValue.includes('\r') && !jsonValue.includes('\r'), 'LEDGER_LINE_ENDING_INVALID');
  if (ledger.schemaVersion === '1.4') checkLedger14(ledger);
  else { need(validateLedger13(ledger), 'LEDGER_SCHEMA_INVALID'); need(validateLedgerInvariants13(ledger).length === 0, 'LEDGER_RELATIONS_INVALID'); }
  need(same(ledger.exportManifest, meta.manifest) && equalBytes(text, renderLedgerTxt(ledger)), 'LEDGER_MEMBER_RELATION_MISMATCH');
  const entries = inspectStoredZip(archive);
  need(entries.length === 2 && entries.every((entry, index) => entry.name === memberNames[index]
    && equalBytes(entry.bytes, index === 0 ? text : json)), 'LEDGER_ZIP_READBACK_MISMATCH');
  return { ...publicState(envelope), archiveBytes: archive, textBytes: text, jsonBytes: json, ledger };
}

export function createLedgerExportService(store: LedgerExportStore, { now = () => new Date().toISOString(), retries = 12 }: ExportServiceOptions = {}) {
  need(store && typeof store.readEnvelope === 'function' && typeof store.readBytes === 'function' && typeof store.commit === 'function', 'LEDGER_EXPORT_STORE_REQUIRED');

  async function readEnvelope(sessionId: string) {
    const envelope = await store.readEnvelope(identifier(sessionId));
    need(envelope, 'SESSION_NOT_FOUND'); checkEnvelope(envelope);
    need(envelope.snapshot.exportManifest === undefined && envelope.snapshot.exportRuntime === undefined, 'LEDGER_EXPORT_SOURCE_ALREADY_MUTATED');
    if (envelope.ledgerExport) assertMeta(envelope);
    return envelope;
  }

  async function commit(view: ExportEnvelope, snapshot: ExportSnapshot, meta: LedgerExportMeta, additions: ExportBinaryRow[], type: string, result: unknown) {
    const nextReceipt = await receipt(type, meta.operationId, result);
    const envelope = { ...view, version: view.version + 1, snapshot, ledgerExport: meta,
      receipts: [...view.receipts, nextReceipt] };
    return store.commit(view.sessionId, view.version, envelope, additions, { allowExport: true });
  }

  async function begin(sessionId: string, operationId: string) {
    identifier(sessionId); identifier(operationId);
    for (let attempt = 0; attempt < retries; attempt++) {
      const view = await readEnvelope(sessionId);
      if (view.ledgerExport) return { ...publicState(view, { conflict: view.ledgerExport!.operationId !== operationId }), envelope: view };
      eligible(view.snapshot);
      const createdAt = timestamp(now), ids = await identities(sessionId, operationId);
      const manifest = { ...ids, snapshotCreatedAt: createdAt, audioInventory: inventory(view.snapshot) };
      const fileName = `KDL-${ids.exportSetId}-账本.zip`;
      const snapshot = structuredClone(view.snapshot);
      const runtime = { localOnly: true, exportSetId: ids.exportSetId, status: 'ledger_preparing',
        ledger: delivery('preparing', fileName, createdAt), audio: delivery('not_started'),
        history: [{ ...ids, ledgerDeliveredAt: null, audioDeliveredAt: null, userConfirmedAt: null }] };
      const meta: LedgerExportMeta = { schemaVersion: 'M016-1', operationId, ...ids, snapshotCreatedAt: createdAt, fileName,
        stage: 'preparing', failureCode: null, sourceSnapshotChecksum: await digest(encoder.encode(canonical(sourceValue(view.snapshot)))),
        manifest, runtime, members: [], archive: null, updatedAt: createdAt };
      assertMeta({ ...view, snapshot, ledgerExport: meta });
      if (await commit(view, snapshot, meta, [], 'begin', { ...ids })) return { ...publicState({ ...view, version: view.version + 1, snapshot, ledgerExport: meta }), envelope: { ...view, version: view.version + 1, snapshot, ledgerExport: meta } };
    }
    throw new DataError('CONCURRENT_UPDATE_RETRY_REQUIRED');
  }

  async function freeze(sessionId: string, operationId: string) {
    identifier(sessionId); identifier(operationId);
    for (let attempt = 0; attempt < retries; attempt++) {
      const view = await readEnvelope(sessionId), meta = view.ledgerExport;
      need(meta, 'LEDGER_EXPORT_NOT_STARTED');
      if (meta.operationId !== operationId) return { ...publicState(view, { conflict: true }), envelope: view };
      if (meta.stage === 'handed_off' || meta.stage === 'frozen') return { ...(await frozenReadback(store, view)), envelope: view };
      if (meta.stage === 'failed') {
        await frozenReadback(store, view);
        const restored = structuredClone(view.snapshot);
        const nextMeta = structuredClone(meta);
        nextMeta.runtime.status = 'ledger_preparing'; nextMeta.runtime.ledger.deliveryStatus = 'ready'; nextMeta.runtime.ledger.deliveredAt = null;
        Object.assign(nextMeta, { stage: 'frozen', failureCode: null, updatedAt: timestamp(now) });
        if (await commit(view, restored, nextMeta, [], 'retry', { ledgerSnapshotId: meta.ledgerSnapshotId })) continue;
        continue;
      }
      need(meta.stage === 'preparing', 'LEDGER_EXPORT_STATE_INVALID');
      const artifacts = buildLedgerArtifacts(view.snapshot, meta.manifest);
      const keys = [`export/${sessionId}/${meta.ledgerSnapshotId}/txt`, `export/${sessionId}/${meta.ledgerSnapshotId}/json`, `export/${sessionId}/${meta.ledgerSnapshotId}/zip`] as const;
      const values = [artifacts.text, artifacts.json, artifacts.archive] as const;
      const checksums = await Promise.all([digest(artifacts.text), digest(artifacts.json), digest(artifacts.archive)] as const);
      const members = memberNames.map((name, index) => ({ name, key: keys[index]!, byteLength: values[index]!.byteLength, checksum: checksums[index]! }));
      const archive = { key: keys[2], byteLength: values[2].byteLength, checksum: checksums[2] };
      const snapshot = structuredClone(view.snapshot);
      const nextMeta = structuredClone(meta); nextMeta.runtime.ledger.deliveryStatus = 'ready';
      Object.assign(nextMeta, { stage: 'frozen', members, archive, updatedAt: timestamp(now) });
      const additions = values.map((bytes, index) => ({ key: keys[index]!, sessionId, bytes, checksum: checksums[index]! }));
      if (await commit(view, snapshot, nextMeta, additions, 'freeze', { ledgerSnapshotId: meta.ledgerSnapshotId, archiveChecksum: archive.checksum })) continue;
    }
    const current = await readEnvelope(sessionId);
    if (current.ledgerExport?.operationId === operationId && persistedStages.has(current.ledgerExport.stage)) return { ...(await frozenReadback(store, current)), envelope: current };
    throw new DataError('CONCURRENT_UPDATE_RETRY_REQUIRED');
  }

  async function prepare(sessionId: string, operationId: string) {
    const started = await begin(sessionId, operationId);
    if (started.conflict) return started;
    return freeze(sessionId, identifier(started.operationId));
  }

  async function inspect(sessionId: string, { recovered = false }: { recovered?: boolean } = {}) {
    const view = await readEnvelope(sessionId);
    if (!view.ledgerExport) return publicState(view, { recovered });
    if (persistedStages.has(view.ledgerExport!.stage)) await frozenReadback(store, view);
    return publicState(view, { recovered });
  }

  async function archive(sessionId: string, operationId: string) {
    const view = await readEnvelope(sessionId);
    need(view.ledgerExport?.operationId === identifier(operationId), 'STALE_EXPORT_OPERATION');
    return frozenReadback(store, view);
  }

  async function markHandedOff(sessionId: string, operationId: string) {
    identifier(sessionId); identifier(operationId);
    for (let attempt = 0; attempt < retries; attempt++) {
      const view = await readEnvelope(sessionId), meta = view.ledgerExport;
      need(meta, 'LEDGER_EXPORT_NOT_STARTED');
      if (meta.operationId !== operationId) return publicState(view, { conflict: true });
      if (meta.stage === 'handed_off') { await frozenReadback(store, view); return publicState(view); }
      need(meta.stage === 'frozen', 'LEDGER_EXPORT_NOT_READY'); await frozenReadback(store, view);
      const handedAt = timestamp(now), snapshot = structuredClone(view.snapshot);
      const nextMeta = structuredClone(meta); nextMeta.runtime.status = 'ledger_exported'; nextMeta.runtime.ledger.deliveryStatus = 'handed_off';
      need(nextMeta.runtime.history[0], 'LEDGER_EXPORT_HISTORY_INVALID');
      nextMeta.runtime.ledger.deliveredAt = handedAt; nextMeta.runtime.history[0].ledgerDeliveredAt = handedAt;
      Object.assign(nextMeta, { stage: 'handed_off', failureCode: null, updatedAt: handedAt });
      if (await commit(view, snapshot, nextMeta, [], 'handoff', { handedAt })) return publicState({ ...view, version: view.version + 1, snapshot, ledgerExport: nextMeta });
    }
    throw new DataError('CONCURRENT_UPDATE_RETRY_REQUIRED');
  }

  async function markFailure(sessionId: string, operationId: string, failureCode = 'DOWNLOAD_TRIGGER_FAILED') {
    identifier(sessionId); identifier(operationId); identifier(failureCode);
    for (let attempt = 0; attempt < retries; attempt++) {
      const view = await readEnvelope(sessionId), meta = view.ledgerExport;
      need(meta, 'LEDGER_EXPORT_NOT_STARTED');
      if (meta.operationId !== operationId) return publicState(view, { conflict: true });
      if (meta.stage === 'handed_off' || meta.stage === 'failed') return publicState(view);
      need(meta.stage === 'frozen', 'LEDGER_EXPORT_NOT_READY'); await frozenReadback(store, view);
      const snapshot = structuredClone(view.snapshot);
      const nextMeta = structuredClone(meta); nextMeta.runtime.status = 'failed'; nextMeta.runtime.ledger.deliveryStatus = 'failed'; nextMeta.runtime.ledger.deliveredAt = null;
      Object.assign(nextMeta, { stage: 'failed', failureCode, updatedAt: timestamp(now) });
      if (await commit(view, snapshot, nextMeta, [], 'failure', { failureCode })) return publicState({ ...view, version: view.version + 1, snapshot, ledgerExport: nextMeta });
    }
    throw new DataError('CONCURRENT_UPDATE_RETRY_REQUIRED');
  }

  return { inspect, begin, freeze, prepare, archive, markHandedOff, markFailure };
}
