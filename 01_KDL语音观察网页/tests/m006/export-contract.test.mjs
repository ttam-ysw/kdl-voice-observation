import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { schemaErrors } from './schema-check.mjs';
import { checksum, jsonBytes, ledgerProjection, renderTxt, readTxtOriginals, buildIndex, validatePair, freezeSnapshotBytes } from './export-contract.mjs';
import { syntheticPair } from './synthetic-example.mjs';

function rewrite(p, { regenerateTxt = true } = {}) {
  p.ledgerFiles.set('账本.json', jsonBytes(p.ledger));
  if (regenerateTxt) p.ledgerFiles.set('账本.txt', renderTxt(p.ledger));
  p.index.ledgerFiles = Object.fromEntries([...p.ledgerFiles].map(([name, bytes]) => [name, checksum(bytes)]));
  p.audioFiles.set('音频索引.json', jsonBytes(p.index));
}
const rejected = p => assert.notDeepEqual(validatePair(p.ledgerFiles, p.audioFiles), []);
function revokeFirst(p) {
  const r = p.ledger.records[0];
  r.revisionHistory.push({ revisionId: `${p.ledger.session.sessionId}-revision-test-revoke`, action: 'revoke', occurredAt: '2026-09-03T10:39:00+08:00', previousRevoked: false, nextRevoked: true });
  r.revoked = true;
  p.index.items[0].revoked = true;
  rewrite(p);
}

test('three strict schemas compile and the fictitious complete pair validates', () => {
  const p = syntheticPair();
  for (const [name, value] of [['observation-local', p.local], ['ledger-snapshot', p.ledger], ['audio-index', p.index]]) assert.deepEqual(schemaErrors(name, value), []);
  assert.deepEqual(validatePair(p.ledgerFiles, p.audioFiles), []);
});
test('snapshot excludes local storage, delivery and future confirmation/deletion state', () => {
  const p = syntheticPair();
  assert.equal(p.ledger.exportRuntime, undefined);
  assert.equal(p.ledger.retentionRuntime, undefined);
  assert.equal(p.ledger.session.activeCapture, undefined);
  assert.ok(p.ledger.audioAssets.every(a => !('storageKey' in a) && !('deletedAt' in a)));
  const frozenBytes = jsonBytes(p.ledger);
  p.local.retentionRuntime.cleanupReminderStatus = 'due';
  p.local.audioAssets[0].localAvailability = 'deleted';
  assert.deepEqual(jsonBytes(p.ledger), frozenBytes);
});
test('TXT preserves exact Unicode, whitespace, quotes, CR/LF and fake record headers', () => {
  const p = syntheticPair();
  const original = '  黄三说："好"\r\n原文："不是新记录"\n第99条 😀 e\u0301  ';
  p.ledger.records[0].rawText = original;
  p.ledger.records[0].editedText = null;
  p.ledger.records[0].revisionHistory = [];
  const bytes = renderTxt(p.ledger);
  assert.equal(bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), false);
  assert.equal(bytes.includes(13), false);
  assert.equal(bytes.at(-1), 10);
  assert.deepEqual(readTxtOriginals(bytes), p.ledger.records.map(r => r.rawText));
});
test('TXT lists all original sequences, including revoked records and missing-audio exception', () => {
  const p = syntheticPair(); revokeFirst(p); const text = renderTxt(p.ledger).toString('utf8');
  assert.equal(readTxtOriginals(renderTxt(p.ledger)).length, 5);
  assert.ok(text.includes('状态：已撤销'));
  assert.ok(text.includes('原音证据：原音证据缺失'));
  assert.ok(text.includes('原音文件：null'));
});
test('unfinished local session cannot become an export snapshot', () => {
  const p = syntheticPair(); p.local.session.sessionStatus = 'observing'; p.local.session.endedAt = null;
  assert.throws(() => ledgerProjection(p.local));
});
test('export requires computed checksums, not the pre-export null placeholder', () => {
  const p = syntheticPair(); p.local.audioAssets[0].checksum = null;
  assert.throws(() => ledgerProjection(p.local));
});
test('unknown analysis fields and leaked runtime fields are rejected by closed schemas', () => {
  const p = syntheticPair(); p.ledger.records[0].studentId = 'invented';
  assert.notDeepEqual(schemaErrors('ledger-snapshot', p.ledger), []);
  delete p.ledger.records[0].studentId; p.ledger.retentionRuntime = {};
  assert.notDeepEqual(schemaErrors('ledger-snapshot', p.ledger), []);
});
test('swapping either export-set or snapshot identifier is detected', () => {
  for (const key of ['exportSetId', 'ledgerSnapshotId', 'sessionId']) {
    const p = syntheticPair(); p.index[key] += '-other'; rewrite(p); rejected(p);
  }
});
test('changing TXT, even only its line endings, is detected', () => {
  const p = syntheticPair(); p.ledgerFiles.set('账本.txt', Buffer.from(p.ledgerFiles.get('账本.txt').toString('utf8').replaceAll('\n', '\r\n'))); rejected(p);
});
test('changing JSON bytes after indexing is detected', () => {
  const p = syntheticPair(); p.ledgerFiles.set('账本.json', Buffer.concat([p.ledgerFiles.get('账本.json'), Buffer.from(' ')])); rejected(p);
});
test('rehashing inconsistent TXT still fails content matching', () => {
  const p = syntheticPair(); p.ledger.records[0].rawText += '篡改'; rewrite(p, { regenerateTxt: false }); rejected(p);
});
test('corrupted original bytes fail size/hash verification', () => {
  const p = syntheticPair(); const key = p.ledger.audioAssets[0].exportedFileName;
  const bytes = Buffer.from(p.audioFiles.get(key)); bytes[0] ^= 1; p.audioFiles.set(key, bytes); rejected(p);
});
test('expected audio missing cannot masquerade as a complete pair', () => {
  const p = syntheticPair(); p.audioFiles.delete(p.ledger.audioAssets[0].exportedFileName);
  p.index = buildIndex(p.ledger, p.ledgerFiles, p.audioFiles);
  assert.equal(p.index.packageComplete, false);
  assert.equal(p.index.items[0].inclusion, 'unavailable_expected');
  p.audioFiles.set('音频索引.json', jsonBytes(p.index)); rejected(p);
});
test('claiming completeness with an unavailable expected clip fails', () => {
  const p = syntheticPair(); p.index.items[0].inclusion = 'unavailable_expected'; p.index.packageComplete = true;
  p.audioFiles.delete(p.index.items[0].expectedFileName); rewrite(p); rejected(p);
});
test('an explicitly recorded no-audio exception is not a missing ZIP member', () => {
  const p = syntheticPair(); const missing = p.index.items.find(i => i.audioId === null);
  assert.equal(missing.inclusion, 'missing_by_confirmed_exception');
  assert.equal(p.index.packageComplete, true);
  assert.equal(missing.checksum, null);
  assert.deepEqual(validatePair(p.ledgerFiles, p.audioFiles), []);
});
test('revoked observations still require their original clips', () => {
  const p = syntheticPair(); revokeFirst(p); assert.deepEqual(validatePair(p.ledgerFiles, p.audioFiles), []);
  const r = p.ledger.records.find(r => r.revoked && r.audioId);
  assert.ok(r); p.audioFiles.delete(p.ledger.audioAssets.find(a => a.audioId === r.audioId).exportedFileName); rejected(p);
});
test('extra archive members and path traversal filenames are rejected', () => {
  const p = syntheticPair(); p.audioFiles.set('../hidden.txt', Buffer.from('extra')); rejected(p);
  const other = syntheticPair(); other.ledger.audioAssets[0].exportedFileName = '../audio.webm';
  assert.notDeepEqual(schemaErrors('ledger-snapshot', other.ledger), []);
});
test('reordered records, duplicate identities and broken audio joins are rejected', () => {
  for (const mutate of [
    p => p.ledger.records.reverse(),
    p => { p.ledger.records[1].recordId = p.ledger.records[0].recordId; },
    p => { p.ledger.records[1].finalizeId = p.ledger.records[0].finalizeId; },
    p => { p.ledger.audioAssets[0].sourceAttemptId = 'unknown-attempt'; },
    p => { p.index.items[0].revoked = !p.index.items[0].revoked; }
  ]) { const p = syntheticPair(); mutate(p); rewrite(p); rejected(p); }
});
test('malformed UTF-8 and invalid JSON are rejected', () => {
  const p = syntheticPair(); p.ledgerFiles.set('账本.json', Buffer.from([0xff, 0xfe])); rejected(p);
  assert.throws(() => readTxtOriginals(Buffer.from([0xff])));
});
test('immutable snapshot bytes are reused and cannot change under the same snapshot ID', () => {
  const p = syntheticPair(), cache = new Map(), id = p.ledger.exportManifest.ledgerSnapshotId;
  const saved = freezeSnapshotBytes(id, p.ledgerFiles, cache);
  assert.deepEqual(freezeSnapshotBytes(id, p.ledgerFiles, cache), saved);
  saved.get('账本.txt')[0] ^= 1;
  assert.notDeepEqual(saved, freezeSnapshotBytes(id, p.ledgerFiles, cache));
  p.ledgerFiles.set('账本.json', Buffer.from('{}'));
  assert.throws(() => freezeSnapshotBytes(id, p.ledgerFiles, cache), /SNAPSHOT_ID_REUSED/);
});
test('matching hashes cannot conceal an edited-text or revocation history mismatch', () => {
  for (const mutate of [
    p => { p.ledger.records[0].editedText = '虚构篡改但未追加修订事件'; },
    p => { p.ledger.records[0].revoked = true; p.index.items[0].revoked = true; },
    p => { p.ledger.records[0].revisionHistory[0].beforeText = '并非原文'; }
  ]) { const p = syntheticPair(); mutate(p); rewrite(p); rejected(p); }
});
test('checked-in illustrative text and JSON bytes match the reproducible synthetic model', () => {
  const p = syntheticPair();
  for (const [name, expected] of [...p.ledgerFiles, ['音频索引.json', p.audioFiles.get('音频索引.json')]]) {
    assert.deepEqual(readFileSync(new URL(`./examples/${name}`, import.meta.url)), expected, name);
  }
});
