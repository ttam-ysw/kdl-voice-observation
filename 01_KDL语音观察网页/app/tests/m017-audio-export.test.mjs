import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryStore, seed } from './helpers/m017-memory.mjs';
import { createObservationService } from '../data/observation-service.mjs';
import { createLedgerExportService } from '../data/ledger-export.mjs';
import { createAudioExportService, checkAudioPackage } from '../data/audio-export.mjs';
import { inspectStoredZip, createStoredZip } from '../data/zip-archive.mjs';
import { digest, DataError } from '../data/value.mjs';

async function setup(version = '1.4') {
  const store = memoryStore(), fixture = await seed(store, version), ledger = createLedgerExportService(store);
  await ledger.prepare(fixture.id, 'ledger'); await ledger.markHandedOff(fixture.id, 'ledger');
  return { store, ...fixture, ledger, audio: createAudioExportService(store) };
}
for (const version of ['1.3', '1.4']) test(`M017 ${version}: exact bytes, revoked, exception, concurrent freeze, retry and immutable ledger`, async () => {
  const { store, id, before, ledger, audio } = await setup(version);
  const original = store.rowsFor(id), ledgerBefore = store.envelopeFor(id).ledgerExport;
  const results = await Promise.all([audio.prepare(id, 'left'), audio.prepare(id, 'right')]);
  const winner = results.find(r => !r.conflict), loser = results.find(r => r.conflict);
  assert(winner && loser); assert.equal(winner.phase, 'frozen');
  assert.equal(winner.index.protocolVersion, version === '1.3' ? 'M006-1' : 'M014-1');
  assert.equal(winner.index.items[0].revoked, true); assert.equal(winner.index.items[1].inclusion, 'missing_by_confirmed_exception');
  assert.equal(winner.index.packageComplete, true);
  const entries = inspectStoredZip(winner.archiveBytes), source = before.audioAssets[0];
  assert.deepEqual(entries.find(e => e.name === `${source.recordId}.${source.fileExtension}`).bytes, original.get(source.storageKey).bytes);
  const frozen = await ledger.archive(id, 'ledger');
  assert.deepEqual(winner.index.ledgerFiles['账本.txt'], await digest(frozen.textBytes));
  assert.deepEqual(winner.index.ledgerFiles['账本.json'], await digest(frozen.jsonBytes));
  await audio.markFailure(id, winner.operationId);
  assert.deepEqual((await audio.prepare(id, winner.operationId)).archiveBytes, winner.archiveBytes);
  await audio.markHandedOff(id, winner.operationId); const receipts = store.envelopeFor(id).receipts.length;
  await Promise.all([audio.markHandedOff(id, winner.operationId), audio.markHandedOff(id, winner.operationId)]);
  assert.equal(store.envelopeFor(id).receipts.length, receipts);
  assert.deepEqual((await createAudioExportService(store).archive(id, winner.operationId)).archiveBytes, winner.archiveBytes);
  assert.deepEqual(store.envelopeFor(id).ledgerExport, ledgerBefore); assert.deepEqual(store.envelopeFor(id).snapshot, before);
  for (const [key, row] of original) assert.deepEqual(store.rowsFor(id).get(key), row);
});
test('M017 missing original freezes an explicit incomplete package and keeps metadata', async () => {
  const { store, id, before, audio } = await setup(); const key = before.audioAssets[0].storageKey;
  store.testRows.delete(key); // Test-only loss fixture, never a product deletion path.
  const result = await audio.prepare(id, 'audio');
  assert.equal(result.index.packageComplete, false); assert.equal(result.missingCount, 1);
  assert.equal(result.index.items[0].inclusion, 'unavailable_expected');
  assert.deepEqual(inspectStoredZip(result.archiveBytes).map(e => e.name), ['音频索引.json']);
  await audio.markHandedOff(id, 'audio');
  assert.equal(store.envelopeFor(id).audioExport.history[0].userConfirmedAt, null);
  assert.deepEqual(store.envelopeFor(id).snapshot, before);
});
test('M017 corrupt original fails closed and never freezes or claims handoff', async () => {
  const { store, id, before, audio } = await setup(); store.testRows.get(before.audioAssets[0].storageKey).bytes[0] ^= 1;
  await assert.rejects(audio.prepare(id, 'audio'), { code: 'AUDIO_SOURCE_BYTES_DAMAGED' });
  assert.equal(store.envelopeFor(id).audioExport.archive, null);
  await assert.rejects(audio.markHandedOff(id, 'audio'), { code: 'AUDIO_EXPORT_NOT_FROZEN' });
});
test('M017 refuses missing or unhanded ledger and unfinished classroom without new batch', async () => {
  const store = memoryStore(), data = createObservationService(store), ledger = createLedgerExportService(store), audio = createAudioExportService(store);
  await data.create('empty', { observer: '虚构', observationTarget: '虚构1' }, 'create');
  await assert.rejects(audio.prepare('empty', 'audio'), { code: 'SESSION_NOT_ENDED' });
  await data.execute('empty', { type: 'start', operationId: 'start' });
  await assert.rejects(audio.prepare('empty', 'audio'), { code: 'SESSION_NOT_ENDED' });
  await data.execute('empty', { type: 'end', operationId: 'end' });
  await assert.rejects(audio.prepare('empty', 'audio'), { code: 'LEDGER_NOT_HANDED_OFF' });
  await ledger.prepare('empty', 'ledger');
  await assert.rejects(audio.prepare('empty', 'audio'), { code: 'LEDGER_NOT_HANDED_OFF' });
  assert.equal(store.envelopeFor('empty').audioExport, undefined);
});
test('M017 unknown commit outcomes resume one operation and one freeze', async () => {
  const { store, id } = await setup(); let thrown = false;
  const uncertainStore = { ...store, async commit(...args) { const ok = await store.commit(...args); if (ok && !thrown && args[2].audioExport?.stage === 'frozen') { thrown = true; throw new DataError('STORAGE_TRANSACTION_ABORTED'); } return ok; } };
  const audio = createAudioExportService(uncertainStore);
  await assert.rejects(audio.prepare(id, 'audio'), { code: 'STORAGE_TRANSACTION_ABORTED' });
  const retry = await audio.prepare(id, 'audio'); assert.equal(retry.phase, 'frozen');
  assert.equal(store.envelopeFor(id).receipts.filter(r => r.operationId.startsWith('m017-freeze-')).length, 1);
});
test('M017 altered frozen index/archive, undeclared member and unsafe path are rejected', async () => {
  const { store, id, ledger, audio } = await setup(), result = await audio.prepare(id, 'audio'), frozen = await ledger.archive(id, 'ledger');
  const entries = inspectStoredZip(result.archiveBytes);
  await assert.rejects(checkAudioPackage(result.index, frozen, [...entries, { name: 'extra.wav', bytes: new Uint8Array([1]) }]), { code: 'INDEX_ZIP_MEMBER_MISMATCH' });
  assert.throws(() => createStoredZip([{ name: '../bad.wav', bytes: new Uint8Array([1]) }], { timestamp: new Date().toISOString() }), { code: 'ZIP_UNSAFE_MEMBER_NAME' });
  const m = store.envelopeFor(id).audioExport; store.testRows.get(m.archive.key).bytes[50] ^= 1;
  await assert.rejects(audio.archive(id, 'audio'), { code: 'AUDIO_EXPORT_BYTES_DAMAGED' });
});
