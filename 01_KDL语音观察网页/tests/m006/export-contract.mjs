// M006 test-only reference model: in-memory files, no ZIP generation, audio or UI.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { schemaErrors } from './schema-check.mjs';
import { validateLocalInvariants, validateLedgerInvariants } from './invariants.mjs';

export const checksum = bytes => ({ algorithm: 'sha256', value: createHash('sha256').update(bytes).digest('hex') });
export const jsonBytes = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
// Contract simulation only. Production must persist these immutable bytes before
// the first download, then reuse them for retries and the second-stage index.
export function freezeSnapshotBytes(snapshotId, files, cache) {
  const previous = cache.get(snapshotId);
  if (previous && (previous.size !== files.size || [...previous].some(([name, bytes]) => !files.get(name)?.equals(bytes)))) {
    throw new Error('SNAPSHOT_ID_REUSED_WITH_CHANGED_BYTES');
  }
  if (!previous) cache.set(snapshotId, new Map([...files].map(([name, bytes]) => [name, Buffer.from(bytes)])));
  return new Map([...cache.get(snapshotId)].map(([name, bytes]) => [name, Buffer.from(bytes)]));
}
const pick = (value, fields) => Object.fromEntries(fields.map(key => [key, structuredClone(value[key])]));
const audioFields = ['audioId', 'recordId', 'sourceAttemptId', 'mimeType', 'fileExtension', 'byteLength', 'durationMs', 'checksum', 'exportedFileName'];
const sourceLabels = { asr: '语音识别', manual: '手动输入' };
const reasons = { capture_interrupted: '采集异常中断', audio_too_short: '音频不足最低有效时长', audio_unavailable: '未取得可播放原音' };
const evidenceLabels = { present_local: '快照时原音在本机', missing_from_capture: '原音证据缺失（已确认手打特例）', deleted_locally_after_export: '原音已导出后由用户删除' };

export function ledgerProjection(local) {
  const errors = [...schemaErrors('observation-local', local), ...validateLocalInvariants(local)];
  if (errors.length) throw new Error(`Invalid local fixture: ${errors.join('; ')}`);
  if (local.session.sessionStatus !== 'ended' || !local.exportManifest) throw new Error('Only ended snapshots may be exported');
  const ledger = {
    protocolVersion: 'M006-1',
    ...pick(local, ['schemaVersion', 'errorCatalogVersion', 'observationContext', 'configSnapshot']),
    session: pick(local.session, ['sessionId', 'sessionStatus', 'contextLockedAt', 'startedAt', 'endedAt', 'errorHistory']),
    records: structuredClone(local.records),
    audioAssets: local.audioAssets.map(a => pick(a, audioFields)),
    exportManifest: structuredClone(local.exportManifest)
  };
  const errorsAfter = schemaErrors('ledger-snapshot', ledger);
  if (errorsAfter.length) throw new Error(`Invalid ledger fixture: ${errorsAfter.join('; ')}`);
  return ledger;
}

// JSON string quoting preserves CR/LF, leading spaces, quotes and apparent headers.
// Chinese remains readable. Unquote with JSON.parse, never trim or normalize rawText.
export function renderTxt(ledger) {
  const q = JSON.stringify;
  const lines = [
    'KDL课堂观察原始账本', '协议版本：M006-1', '状态：已结束',
    `课堂编号：${q(ledger.session.sessionId)}`,
    `本批导出编号：${q(ledger.exportManifest.exportSetId)}`,
    `账本快照编号：${q(ledger.exportManifest.ledgerSnapshotId)}`,
    `快照时间：${q(ledger.exportManifest.snapshotCreatedAt)}`,
    `观察者：${q(ledger.observationContext.observer)}`,
    `观察对象：${q(ledger.observationContext.observationTarget)}`,
    `开始时间：${q(ledger.session.startedAt)}`, `结束时间：${q(ledger.session.endedAt)}`,
    `原始记录：共${ledger.records.length}条`,
    `有效记录：共${ledger.records.filter(r => !r.revoked).length}条`, '', '【原始记录】'
  ];
  for (const r of ledger.records) {
    const a = ledger.audioAssets.find(a => a.audioId === r.audioId);
    lines.push(`第${r.sequence}条`, `记录编号：${q(r.recordId)}`, `采集顺序：${r.captureOrder}`,
      `采集时间：${q(r.capturedAt)}`, `文字来源：${sourceLabels[r.textSource]}`,
      `手动输入原因：${r.manualEntryReason === null ? '无' : reasons[r.manualEntryReason]}`,
      `状态：${r.revoked ? '已撤销' : '有效'}`, `原文：${q(r.rawText)}`, `当前修订文字：${q(r.editedText)}`,
      `原音证据：${evidenceLabels[r.audioEvidenceStatus]}`, `原音文件：${q(a?.exportedFileName ?? null)}`,
      `技术复核原因：${q(r.reviewReasons)}`, `修订历史：${q(r.revisionHistory)}`, '');
  }
  lines.push('【观察说明】', '原文和当前修订文字分开保存；null 表示没有修订，不是空字符串。',
    '原文使用JSON字符串转义；逐字恢复时使用JSON解析，不删除空格、不转换数字、不润色。',
    '已撤销记录仍保留原文、原音对应关系和操作历史。完整技术历史见同包账本.json。',
    '文字来源属于元数据，不应拼入观察正文。', '未记录不等于0、未发生或未达成。', '');
  return Buffer.from(lines.join('\n'), 'utf8');
}

export function readTxtOriginals(bytes) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  return text.split('\n').filter(line => line.startsWith('原文：')).map(line => JSON.parse(line.slice(3)));
}

export function buildIndex(ledger, ledgerFiles, audioFiles) {
  const items = ledger.exportManifest.audioInventory.map(entry => {
    const r = ledger.records.find(r => r.recordId === entry.recordId);
    const a = ledger.audioAssets.find(a => a.audioId === entry.audioId);
    return {
      recordId: entry.recordId, audioId: entry.audioId, expectedFileName: entry.expectedFileName,
      inclusion: entry.audioId === null ? 'missing_by_confirmed_exception' : audioFiles.has(entry.expectedFileName) ? 'included' : 'unavailable_expected',
      byteLength: a?.byteLength ?? null, checksum: a?.checksum ?? null, revoked: r.revoked
    };
  });
  return { protocolVersion: 'M006-1', sessionId: ledger.session.sessionId,
    exportSetId: ledger.exportManifest.exportSetId, ledgerSnapshotId: ledger.exportManifest.ledgerSnapshotId,
    ledgerFiles: { '账本.txt': checksum(ledgerFiles.get('账本.txt')), '账本.json': checksum(ledgerFiles.get('账本.json')) },
    packageComplete: items.every(i => i.inclusion !== 'unavailable_expected'), items };
}

export function validatePair(ledgerFiles, audioFiles) {
  const errors = [];
  const check = (condition, message) => { if (!condition) errors.push(message); };
  let ledger, index;
  try {
    ledger = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(ledgerFiles.get('账本.json')));
    index = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(audioFiles.get('音频索引.json')));
  } catch { return ['PAIR_JSON_INVALID']; }
  errors.push(...schemaErrors('ledger-snapshot', ledger), ...schemaErrors('audio-index', index));
  if (errors.length) return errors;
  errors.push(...validateLedgerInvariants(ledger));
  check(ledgerFiles.size === 2 && ledgerFiles.has('账本.txt'), 'LEDGER_FILES_MISMATCH');
  const manifest = ledger.exportManifest;
  check(index.sessionId === ledger.session.sessionId && index.exportSetId === manifest.exportSetId && index.ledgerSnapshotId === manifest.ledgerSnapshotId, 'PAIR_ID_MISMATCH');
  for (const name of ['账本.txt', '账本.json']) {
    const bytes = ledgerFiles.get(name);
    check(bytes && isDeepStrictEqual(checksum(bytes), index.ledgerFiles[name]), `LEDGER_HASH_MISMATCH:${name}`);
  }
  check(ledgerFiles.get('账本.txt')?.equals(renderTxt(ledger)), 'TXT_JSON_MISMATCH');
  check(index.items.length === ledger.records.length && manifest.audioInventory.length === ledger.records.length, 'RECORD_COUNT_MISMATCH');
  const expectedNames = new Set(['音频索引.json']);
  const audioIds = new Set(), recordIds = new Set(), sequences = new Set(), finalizeIds = new Set();
  let previousOrder = 0;
  ledger.records.forEach((r, pos) => {
    check(!recordIds.has(r.recordId) && !sequences.has(r.sequence) && !finalizeIds.has(r.finalizeId) && r.sequence === pos + 1 && r.captureOrder > previousOrder, 'RECORD_ORDER_OR_ID');
    recordIds.add(r.recordId); sequences.add(r.sequence); finalizeIds.add(r.finalizeId); previousOrder = r.captureOrder;
    const e = manifest.audioInventory[pos], item = index.items[pos];
    if (!e || !item) return;
    check(e.recordId === r.recordId && item.recordId === r.recordId && e.audioId === r.audioId && item.audioId === r.audioId && e.expectedFileName === item.expectedFileName && item.revoked === r.revoked, 'INVENTORY_RECORD_MISMATCH');
    if (r.audioId === null) {
      check(e.evidenceStatus === 'missing_by_confirmed_exception' && item.inclusion === 'missing_by_confirmed_exception' && e.expectedFileName === null && r.audioEvidenceStatus === 'missing_from_capture', 'MISSING_EXCEPTION_MISMATCH');
      return;
    }
    check(!audioIds.has(r.audioId), 'DUPLICATE_AUDIO_REFERENCE'); audioIds.add(r.audioId);
    const assets = ledger.audioAssets.filter(a => a.audioId === r.audioId);
    check(assets.length === 1, 'AUDIO_NOT_ONE_TO_ONE');
    const a = assets[0]; if (!a) return;
    check(a.recordId === r.recordId && a.sourceAttemptId === r.sourceAttemptId && a.exportedFileName === item.expectedFileName && a.exportedFileName === `${r.recordId}.${a.fileExtension}`, 'AUDIO_LINK_MISMATCH');
    check(e.evidenceStatus === 'present' && item.byteLength === a.byteLength && isDeepStrictEqual(item.checksum, a.checksum), 'AUDIO_METADATA_MISMATCH');
    const bytes = audioFiles.get(item.expectedFileName);
    if (item.inclusion === 'included') {
      check(!expectedNames.has(item.expectedFileName), 'DUPLICATE_AUDIO_FILENAME'); expectedNames.add(item.expectedFileName);
      check(bytes && bytes.length === a.byteLength && isDeepStrictEqual(checksum(bytes), a.checksum), 'AUDIO_BYTES_MISMATCH');
    } else {
      check(item.inclusion === 'unavailable_expected' && !bytes, 'AUDIO_INCLUSION_MISMATCH');
      errors.push('EXPECTED_AUDIO_UNAVAILABLE');
    }
  });
  check(ledger.audioAssets.length === audioIds.size, 'ORPHAN_AUDIO_METADATA');
  check(audioFiles.size === expectedNames.size && [...audioFiles.keys()].every(name => expectedNames.has(name)), 'UNDECLARED_PACKAGE_FILE');
  check(index.packageComplete === index.items.every(i => i.inclusion !== 'unavailable_expected'), 'FALSE_PACKAGE_COMPLETE');
  return errors;
}
