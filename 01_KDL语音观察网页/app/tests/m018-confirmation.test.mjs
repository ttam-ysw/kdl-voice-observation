import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryStore, seed } from './helpers/m017-memory.mjs';
import { createLedgerExportService } from '../data/ledger-export.mjs';
import { createAudioExportService } from '../data/audio-export.mjs';
import { createExportConfirmationService, RETENTION_MS } from '../data/export-confirmation.mjs';
import { DataError } from '../data/value.mjs';
async function setup(version = '1.4', missing = false) {
  const store = memoryStore(), { id, before } = await seed(store, version);
  const ledger = createLedgerExportService(store), audio = createAudioExportService(store);
  await ledger.prepare(id, 'ledger'); await ledger.markHandedOff(id, 'ledger');
  if (missing) store.testRows.delete(before.audioAssets[0].storageKey);
  await audio.prepare(id, 'audio'); await audio.markHandedOff(id, 'audio');
  let clock = '2026-09-10T10:00:00.000Z';
  const options = { now: () => clock }, service = createExportConfirmationService(store, options);
  return { store, id, ledger, audio, service, options, setTime: t => clock = t };
}
for (const version of ['1.3','1.4']) test(`M018 ${version}: explicit, atomic, concurrent, immutable, exact time and repeated export`, async () => {
  const f = await setup(version), { store, id, service } = f;
  const before = store.envelopeFor(id), rows = store.rowsFor(id), ready = await service.inspect(id);
  assert.equal(ready.phase, 'ready'); assert.equal(store.envelopeFor(id).exportConfirmation, undefined);
  const results = await Promise.all([service.confirm(id, 'left', ready), service.confirm(id, 'right', ready)]);
  assert.equal(results.filter(r => r.conflict).length, 1);
  const first = results.find(r => !r.conflict); assert.equal(Date.parse(first.cleanupReminderAt) - Date.parse(first.confirmedAt), RETENTION_MS);
  const after = store.envelopeFor(id); assert.equal(after.receipts.length, before.receipts.length + 1);
  assert.deepEqual(after.snapshot, before.snapshot); assert.deepEqual(after.audioExport, before.audioExport); assert.deepEqual(after.ledgerExport, before.ledgerExport); assert.deepEqual(store.rowsFor(id), rows);
  f.setTime(new Date(Date.parse(first.cleanupReminderAt) - 1).toISOString()); assert.equal((await service.inspect(id)).reminderStatus, 'not_due');
  f.setTime(first.cleanupReminderAt); assert.equal((await service.inspect(id)).reminderStatus, 'due');
  await f.ledger.prepare(id, 'ledger'); await f.audio.prepare(id, 'audio');
  await service.confirm(id, first.operationId, ready);
  assert.deepEqual(store.envelopeFor(id).exportConfirmation, after.exportConfirmation);
  assert.equal(store.envelopeFor(id).receipts.length, after.receipts.length);
});
test('M018 unknown saved outcome is recovered without writing; unsaved query never confirms', async () => {
  const f = await setup(), ready = await f.service.inspect(f.id); let once = false;
  const wrapper = { ...f.store, async commit(...args) { const ok = await f.store.commit(...args); if (ok && !once) { once = true; throw new DataError('STORAGE_WRITE_FAILED'); } return ok; } };
  const service = createExportConfirmationService(wrapper, f.options);
  await assert.rejects(service.confirm(f.id, 'explicit', ready));
  const before = f.store.envelopeFor(f.id); assert.equal((await service.inspect(f.id)).phase, 'confirmed');
  await service.confirm(f.id, 'explicit', ready); assert.deepEqual(f.store.envelopeFor(f.id), before);
  const other = await setup(); await other.service.inspect(other.id); assert.equal(other.store.envelopeFor(other.id).exportConfirmation, undefined);
});
test('M018 blocks incomplete, absent handoff, stale batch and damaged archive', async () => {
  const incomplete = await setup('1.4', true); assert.equal((await incomplete.service.inspect(incomplete.id)).blockedCode, 'AUDIO_PACKAGE_INCOMPLETE');
  await assert.rejects(incomplete.service.confirm(incomplete.id, 'op', { exportSetId:'x',ledgerSnapshotId:'y' }));
  const f = await setup(), ready = await f.service.inspect(f.id);
  await assert.rejects(f.service.confirm(f.id, 'op', { ...ready, exportSetId:'stale' }), { code:'STALE_CONFIRMATION_BATCH' });
  const meta = f.store.testEnvelopes.get(f.id); meta.audioExport.stage = 'frozen';
  assert.equal((await f.service.inspect(f.id)).blockedCode, 'BOTH_FILES_NOT_HANDED_OFF'); meta.audioExport.stage = 'handed_off';
  f.store.testRows.get(meta.audioExport.archive.key).bytes[50] ^= 1;
  assert.equal((await f.service.inspect(f.id)).phase, 'blocked'); await assert.rejects(f.service.confirm(f.id,'op',ready));
  assert.equal(f.store.envelopeFor(f.id).exportConfirmation, undefined);
});
test('M018 preserves pre-existing snapshot confirmation on read without migration', async () => {
  const f = await setup(), v = f.store.testEnvelopes.get(f.id), old = v.snapshot.retentionRuntime;
  Object.assign(old, { exportConfirmation:{status:'confirmed',exportSetId:v.ledgerExport.exportSetId,confirmedAt:'2026-09-01T00:00:00.000Z',confirmationMethod:'user_confirmed_files_openable'}, cleanupReminderAt:'2026-09-08T00:00:00.000Z',cleanupReminderStatus:'not_due' });
  v.snapshot.exportManifest = structuredClone(v.ledgerExport.manifest);
  v.snapshot.audioAssets = v.snapshot.audioAssets.map(a=>({...a,exportedFileName:a.recordId+'.'+a.fileExtension}));
  v.snapshot.exportRuntime = structuredClone(v.ledgerExport.runtime);
  const r=v.snapshot.exportRuntime; r.status='completed'; r.audio={...r.audio,deliveryStatus:'handed_off',createdAt:v.audioExport.createdAt,deliveredAt:v.audioExport.history[0].audioDeliveredAt,fileName:v.audioExport.fileName,contains:['音频索引.json',...v.snapshot.exportManifest.audioInventory.filter(i=>i.expectedFileName).map(i=>i.expectedFileName)]};
  r.history[0].audioDeliveredAt=r.audio.deliveredAt; r.history[0].userConfirmedAt=old.exportConfirmation.confirmedAt;
  const before = structuredClone(v); const result = await f.service.inspect(f.id); assert.equal(result.legacy,true); assert.equal(result.reminderStatus,'due'); assert.deepEqual(f.store.envelopeFor(f.id),before);
});

