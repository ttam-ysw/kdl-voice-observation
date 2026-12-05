import { openObservationStore as oldStore } from '/legacy/data/indexeddb-store.mjs';
import { openObservationRepository as newStore } from '/frontend-pilot/src/services/observation-repository.ts';
import { createObservationService } from '/data/observation-service.mjs';
import { createLedgerExportService } from '/data/ledger-export.mjs';
import { createAudioExportService } from '/data/audio-export.mjs';
import { createExportConfirmationService } from '/data/export-confirmation.mjs';
import { createAudioCleanupService } from '/data/audio-cleanup.mjs';
import { digest } from '/data/value.mjs';
import { seedClass } from '/tests/helpers/m017-browser-fixture.mjs';

const name = 'kdl-fictional-nuxt2a-observation';
const bytes = new TextEncoder().encode('FICTIONAL REPOSITORY BYTES, NOT A RECORDED OR PLAYABLE AUDIO SOURCE');
const metadata = { mimeType: 'audio/webm;codecs=opus', fileExtension: 'webm', durationMs: 1200, endReason: 'released', audioIntegrity: 'complete' };
const normalize = value => value instanceof Uint8Array ? [...value] : value instanceof Map ? [...value].map(([key, item]) => [key, normalize(item)]).sort(([a], [b]) => a.localeCompare(b))
  : Array.isArray(value) ? value.map(normalize) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, normalize(value[key])])) : value;
const same = (left, right) => JSON.stringify(normalize(left)) === JSON.stringify(normalize(right));
async function database() {
  return new Promise((done, reject) => { const request = indexedDB.open(name, 1); request.onupgradeneeded = () => request.transaction.abort(); request.onsuccess = () => done(request.result); request.onerror = () => reject(request.error); });
}
async function raw() {
  const db = await database();
  try { return await new Promise((done, reject) => {
    const tx = db.transaction(['sessions', 'bytes', 'identities'], 'readonly'), result = {};
    for (const table of ['sessions', 'bytes', 'identities']) { const request = tx.objectStore(table).getAll(); request.onsuccess = () => { result[table] = request.result; }; }
    tx.oncomplete = () => done(normalize(result)); tx.onabort = () => reject(Error('FIXTURE_RAW_READ_ABORTED')); tx.onerror = () => {};
  }); } finally { db.close(); }
}
async function schema() {
  const db = await database();
  try { const tx = db.transaction([...db.objectStoreNames], 'readonly'); return { version: db.version, tables: [...db.objectStoreNames].sort().map(name => {
    const store = tx.objectStore(name); return { name, keyPath: store.keyPath, autoIncrement: store.autoIncrement, indexes: [...store.indexNames].sort().map(name => { const index = store.index(name); return { name, keyPath: index.keyPath, unique: index.unique, multiEntry: index.multiEntry }; }) };
  }) }; } finally { db.close(); }
}
async function seed(store, id, version) {
  const data = createObservationService(store, { schemaVersion: version });
  await data.create(id, { observer: 'fictional-repository-owner', observationTarget: '虚构蓝01' }, id + '-create');
  const run = (type, rest = {}) => data.execute(id, { type, operationId: id + '-' + type + '-' + crypto.randomUUID(), ...rest });
  await run('start'); const ref = (await run('beginCapture')).result;
  await run('stageAudio', { ...ref, bytes, metadata }); await run('verifyAudio', ref);
  await run('asrResult', { ...ref, text: '  虚构首次原话😀\n原始空白保留。  ', expectedAsrGeneration: 0 });
  return { data, id, ref, snapshot: await data.read(id) };
}
async function nextReceipt(store, id, operationId) {
  const before = await store.readEnvelope(id);
  return { before, next: { ...before, version: before.version + 1, receipts: [...before.receipts, { operationId, fingerprint: await digest(new TextEncoder().encode(operationId)), result: { fictionalRepositoryProbe: true } }] } };
}

export async function runObservationRepositoryChecks() {
  const checks = [], check = (label, value) => { if (!value) throw Error(label); checks.push({ name: label, passed: true }); };
  const reject = async (label, action, codes) => { let failure; try { await action(); } catch (error) { failure = error; } check(label, !!failure && (!codes || codes.includes(failure.code ?? failure.message))); };
  const old = await oldStore({ name }), candidate = await newStore({ name });
  try {
    check('candidate is a separate implementation, not the immutable old factory', oldStore !== newStore);
    const expectedSchema = { version: 1, tables: [
      { name: 'bytes', keyPath: 'key', autoIncrement: false, indexes: [{ name: 'sessionId', keyPath: 'sessionId', unique: false, multiEntry: false }] },
      { name: 'identities', keyPath: 'finalizeId', autoIncrement: false, indexes: [
        { name: 'capture', keyPath: ['sessionId', 'captureOrder'], unique: true, multiEntry: false },
        { name: 'recordId', keyPath: 'recordId', unique: true, multiEntry: false },
        { name: 'sequence', keyPath: ['sessionId', 'sequence'], unique: true, multiEntry: false }] },
      { name: 'sessions', keyPath: 'sessionId', autoIncrement: false, indexes: [] }] };
    check('actual IndexedDB v1 primary keys and all unique indexes remain exact', same(await schema(), expectedSchema));
    for (const version of ['1.3', '1.4']) {
      const fromOld = await seed(old, 'fictional-old-' + version.replace('.', ''), version);
      check('old writes are read exactly by independent TS repository for ledger ' + version, same(await candidate.read(fromOld.id), await old.read(fromOld.id)));
      const data = createObservationService(candidate, { schemaVersion: version }), original = fromOld.snapshot.records[0];
      await data.execute(fromOld.id, { type: 'edit', operationId: fromOld.id + '-new-edit', recordId: original.recordId, expectedRevisionCount: 0, text: '虚构TS修改' });
      const reread = await createObservationService(old).read(fromOld.id);
      check('new writes stay readable by old domain service without replacing source ' + version, reread.records[0].rawText === original.rawText && reread.records[0].editedText === '虚构TS修改' && same(reread.audioAssets, fromOld.snapshot.audioAssets));
      const fromNew = await seed(candidate, 'fictional-new-' + version.replace('.', ''), version);
      check('new writes are read exactly by immutable old repository for ledger ' + version, same(await old.read(fromNew.id), await candidate.read(fromNew.id)));
      await createObservationService(old).execute(fromNew.id, { type: 'revoke', operationId: fromNew.id + '-old-revoke', recordId: fromNew.snapshot.records[0].recordId, expectedRevisionCount: 0 });
      check('old follow-up writes remain readable by TS repository ' + version, (await createObservationService(candidate).read(fromNew.id)).records[0].revoked);
    }
    check('both repositories list the same original session identities', same(await candidate.listSessionIds(), await old.listSessionIds()));
    const id = 'fictional-new-14', view = await candidate.read(id), binary = [...view.blobs.values()][0];
    check('real readback preserves each independent audio digest', same(await digest(binary.bytes), binary.checksum));
    const cas = await nextReceipt(candidate, id, 'fictional-cas');
    const results = await Promise.all([candidate.commit(id, cas.before.version, cas.next), old.commit(id, cas.before.version, cas.next)]);
    check('old and new connections allow exactly one compare-and-swap winner', results.filter(Boolean).length === 1 && same(await old.readEnvelope(id), cas.next));
    const beforeOverwrite = await raw(), overwrite = await nextReceipt(candidate, id, 'fictional-overwrite');
    await reject('original byte keys cannot be overwritten by new repository', () => candidate.commit(id, overwrite.before.version, overwrite.next, [{ ...binary, bytes: new Uint8Array([8, 9]) }]), ['STORAGE_REQUEST_FAILED', 'STORAGE_TRANSACTION_ABORTED']);
    check('duplicate byte failure rolls back session bytes and identities together', same(await raw(), beforeOverwrite));
    const frozen = await raw(), duplicateIdentity = frozen.identities.find(row => row.recordId);
    for (const index of ['capture', 'sequence', 'recordId']) {
      const db = await database(); let aborted;
      try { aborted = await new Promise(done => {
        const tx = db.transaction(['sessions', 'identities'], 'readwrite');
        tx.objectStore('sessions').put({ ...cas.next, fictionalShouldRollback: true });
        const row = { ...duplicateIdentity, finalizeId: 'fictional-conflicting-' + index,
          ...(index === 'capture' ? { recordId: 'fictional-new-record', sequence: 999 } : index === 'sequence' ? { captureOrder: 999, recordId: 'fictional-new-record' } : { captureOrder: 999, sequence: 999 }) };
        tx.objectStore('identities').add(row); tx.oncomplete = () => done(false); tx.onabort = () => done(true); tx.onerror = () => {};
      }); } finally { db.close(); }
      check('real unique ' + index + ' index abort preserves both tables', aborted && same(await raw(), frozen));
    }
    const beforeQuota = await raw(), quota = await nextReceipt(candidate, id, 'fictional-quota'), nativeAdd = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (value, ...args) { if (this.transaction.db.name === name && this.name === 'bytes' && value.key.endsWith('/quota-two')) throw new DOMException('fictional quota', 'QuotaExceededError'); return Reflect.apply(nativeAdd, this, [value, ...args]); };
    try { await reject('synchronous quota failure aborts an earlier queued append', () => candidate.commit(id, quota.before.version, quota.next,
      ['quota-one', 'quota-two'].map(key => ({ ...binary, key: 'temp/' + id + '/' + key }))), ['STORAGE_WRITE_FAILED']); }
    finally { IDBObjectStore.prototype.add = nativeAdd; }
    check('quota failure leaves all three real stores unchanged', same(await raw(), beforeQuota));
    const beforeLateAbort = await raw(), abort = await nextReceipt(candidate, id, 'fictional-late-abort'), nativePut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, ...args) { const request = Reflect.apply(nativePut, this, [value, ...args]);
      if (this.transaction.db.name === name && this.name === 'sessions') request.addEventListener('success', () => { try { this.transaction.abort(); } catch {} }, { once: true }); return request; };
    try { await reject('request success followed by transaction abort never reports durability', () => candidate.commit(id, abort.before.version, abort.next), ['STORAGE_TRANSACTION_ABORTED']); }
    finally { IDBObjectStore.prototype.put = nativePut; }
    check('late transaction abort restores every original row', same(await raw(), beforeLateAbort));
    const data = createObservationService(candidate, { schemaVersion: '1.4' }), cancelId = 'fictional-cancel';
    await data.create(cancelId, { observer: 'fictional-owner', observationTarget: '虚构绿03' }, 'cancel-create'); await data.execute(cancelId, { type: 'start', operationId: 'cancel-start' });
    const ref = (await data.execute(cancelId, { type: 'beginCapture', operationId: 'cancel-begin' })).result;
    await data.execute(cancelId, { type: 'cancelCapture', operationId: 'cancel-unstarted', ...ref });
    check('cancel before any saved bytes preserves the original rollback boundary', (await createObservationService(old).read(cancelId)).session.activeCapture === null && (await old.read(cancelId)).blobs.size === 0);
    const savedRef = (await data.execute(cancelId, { type: 'beginCapture', operationId: 'saved-begin' })).result;
    await data.execute(cancelId, { type: 'stageAudio', operationId: 'saved-stage', ...savedRef, bytes, metadata }); const beforeCancel = await raw();
    await reject('cancel cannot discard already saved source bytes', () => data.execute(cancelId, { type: 'cancelCapture', operationId: 'saved-cancel', ...savedRef }), ['SAVED_CAPTURE_CANNOT_BE_CANCELLED']);
    check('rejected saved cancellation preserves source and receipt identities', same(await raw(), beforeCancel));
    const cleanupId = 'fictional-cleanup', cleanupData = createObservationService(candidate, { schemaVersion: '1.4' });
    await seedClass(cleanupData, cleanupId, '1.4');
    const ledger = createLedgerExportService(candidate), audio = createAudioExportService(candidate), confirm = createExportConfirmationService(candidate);
    await ledger.prepare(cleanupId, 'fictional-ledger'); await ledger.markHandedOff(cleanupId, 'fictional-ledger');
    await audio.prepare(cleanupId, 'fictional-audio'); await audio.markHandedOff(cleanupId, 'fictional-audio'); await confirm.confirm(cleanupId, 'fictional-confirm', await confirm.inspect(cleanupId));
    const beforeCleanup = await old.read(cleanupId), foreign = await old.read(id), cleanup = createAudioCleanupService(candidate), plan = await cleanup.preview(cleanupId);
    await reject('cleanup requires the existing explicit confirmation', () => cleanup.remove(cleanupId, 'fictional-delete', plan.planHash, 'not-confirmed'), ['CLEANUP_EXPLICIT_CONFIRMATION_REQUIRED']);
    await reject('cleanup rejects a stale exact-object plan', () => cleanup.remove(cleanupId, 'fictional-delete', 'stale', 'user_confirmed_audio_cleanup'), ['CLEANUP_PLAN_CHANGED']);
    const removal = await cleanup.remove(cleanupId, 'fictional-delete', plan.planHash, 'user_confirmed_audio_cleanup'), afterCleanup = await old.read(cleanupId);
    check('TS cleanup deletes exactly confirmed source/archive keys while preserving frozen ledger and source metadata', removal.phase === 'deleted' && plan.objects.every(row => !afterCleanup.blobs.has(row.key))
      && afterCleanup.blobs.has(beforeCleanup.envelope.ledgerExport.archive.key) && same(afterCleanup.envelope.snapshot, beforeCleanup.envelope.snapshot)
      && same(afterCleanup.envelope.exportConfirmation, beforeCleanup.envelope.exportConfirmation) && same(await old.read(id), foreign));
    await cleanup.remove(cleanupId, 'fictional-delete', plan.planHash, 'user_confirmed_audio_cleanup');
    check('old reader and service recognize an idempotent TS cleanup receipt', same(await old.read(cleanupId), afterCleanup) && same(await createObservationService(old).read(cleanupId), beforeCleanup.envelope.snapshot));
    check('closed repository rejects reads instead of silently reopening', await (async () => { const closed = await newStore({ name }); closed.close(); try { await closed.read(id); } catch (e) { return e.code === 'DATABASE_CONNECTION_CLOSED'; } return false; })());
    return { checks, schema: await schema(), checkpoint: await raw(), boundary: 'Independent TS IndexedDB driver versus fixed pre-batch old driver; genuine Chrome transactions, fictional synthetic bytes only. Existing non-migrated domain/export validators remain shared and fingerprinted. No real microphone, provider, real user data, power-loss or user acceptance claim.' };
  } finally { candidate.close(); old.close(); }
}
export async function observationRepositoryCheckpoint() { return raw(); }
