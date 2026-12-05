import { openTaskStore as openOldTasks } from '/legacy/transcription/task-store.mjs';
import { openObservationStore as openOldObservations } from '/legacy/data/indexeddb-store.mjs';
import { createObservationService as createOldData } from '/legacy/data/observation-service.mjs';
import { openTranscriptionTaskRepository as openNewTasks } from '/frontend-pilot/src/services/transcription-task-repository.ts';
import { openObservationRepository as openNewObservations } from '/frontend-pilot/src/services/observation-repository.ts';
import { createObservationService as createNewData } from '/frontend-pilot/src/services/observation-service.ts';
import { createLedgerExportService } from '/data/ledger-export.mjs';
import { createAudioExportService } from '/data/audio-export.mjs';
import { createExportConfirmationService } from '/data/export-confirmation.mjs';
import { createAudioCleanupService } from '/data/audio-cleanup.mjs';
import { seedClass } from '/tests/helpers/m017-browser-fixture.mjs';

const taskName = 'kdl-fictional-nuxt2c-tasks', observationName = 'kdl-fictional-nuxt2c-observations';
const states = ['eligible', 'reserving', 'uploading', 'processing', 'responded', 'save-text-unknown', 'failure-received', 'manual-received', 'failed', 'unknown', 'expired', 'unsent', 'completed', 'obsolete'];
const bytes = new TextEncoder().encode('FICTIONAL TRANSCRIPTION STORAGE BYTES, NOT A RECORDED AUDIO SOURCE');
const metadata = { mimeType: 'audio/webm;codecs=opus', fileExtension: 'webm', durationMs: 1200, endReason: 'released', audioIntegrity: 'complete' };
const text = '  虚构首次原话😀\n保留所有空白。  ';
const normalize = value => value instanceof Uint8Array ? [...value] : value instanceof Map ? [...value].map(([key, item]) => [key, normalize(item)]).sort(([a], [b]) => a.localeCompare(b))
  : Array.isArray(value) ? value.map(normalize) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, normalize(value[key])])) : value;
const same = (a, b) => JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
const open = name => new Promise((done, reject) => { const r = indexedDB.open(name, 1); r.onupgradeneeded = () => r.transaction.abort(); r.onsuccess = () => done(r.result); r.onerror = () => reject(r.error); });
async function raw(name) {
  const db = await open(name);
  try { return await new Promise((done, reject) => {
    const tx = db.transaction([...db.objectStoreNames], 'readonly'), result = {};
    for (const table of db.objectStoreNames) { const req = tx.objectStore(table).getAll(); req.onsuccess = () => { result[table] = req.result; }; }
    tx.oncomplete = () => done(normalize(result)); tx.onabort = () => reject(Error('FICTIONAL_RAW_ABORT')); tx.onerror = () => {};
  }); } finally { db.close(); }
}
async function schema(name) {
  const db = await open(name);
  try { const tx = db.transaction([...db.objectStoreNames], 'readonly'); return { version: db.version, tables: [...db.objectStoreNames].sort().map(name => {
    const s = tx.objectStore(name); return { name, keyPath: s.keyPath, autoIncrement: s.autoIncrement, indexes: [...s.indexNames].sort().map(name => {
      const index = s.index(name); return { name, keyPath: index.keyPath, unique: index.unique, multiEntry: index.multiEntry };
    }) };
  }) }; } finally { db.close(); }
}
async function seedPending(data, id) {
  await data.create(id, { observer: 'fictional-owner', observationTarget: '虚构蓝01' }, id + '-create');
  const run = (type, rest = {}) => data.execute(id, { type, operationId: id + '-' + type + '-' + crypto.randomUUID(), ...rest });
  await run('start'); const ref = (await run('beginCapture')).result;
  await run('stageCapturedAudio', { ...ref, bytes, metadata }); await run('verifyAudio', ref);
  return { run, ref };
}

export async function runTranscriptionStorageChecks() {
  const checks = [], check = (name, value) => { if (!value) throw Error(name); checks.push({ name, passed: true }); };
  const rejects = async (name, work, code) => { let failure; try { await work(); } catch (error) { failure = error; } check(name, !!failure && (!code || failure.code === code)); };
  const old = await openOldTasks({ name: taskName }), candidate = await openNewTasks({ name: taskName });
  const oldObservation = await openOldObservations({ name: observationName }), newObservation = await openNewObservations({ name: observationName });
  try {
    check('task repository is an independent TypeScript implementation', openOldTasks !== openNewTasks);
    check('observation service is an independent TypeScript implementation', createOldData !== createNewData);
    const expectedSchema = { version: 1, tables: [{ name: 'sessions', keyPath: 'sessionId', autoIncrement: false, indexes: [] }] };
    check('task database retains exact version one primary key and no indexes', same(await schema(taskName), expectedSchema));
    check('missing session reads as the exact legacy empty revision zero row', same(await candidate.read('fictional-empty'), await old.read('fictional-empty')));
    const row = { sessionId: 'fictional-tasks', revision: 1, futureRowField: { preserved: true }, tasks: states.map((state, i) => ({
      id: 'fictional-job-' + i, draftId: 'fictional-draft-' + i, attemptId: 'fictional-attempt-' + i, generation: i, state,
      ...(i % 2 ? { metadata: { instanceId: 'fictional-instance', sourceSha256: 'a'.repeat(64) } } : {}),
      futureField: { originalUnicode: '😀 原样\n', nested: [null, false, i] },
      ...(['responded', 'manual-received', 'save-text-unknown'].includes(state) ? { command: { type: 'asrResult', operationId: 'fixed-command-' + i, text } } : {}),
    })) };
    await old.write(row, 0); const beforeReads = await raw(taskName);
    for (const state of states) check('old task state and partial metadata survive new read: ' + state, same((await candidate.read(row.sessionId)).tasks.find(t => t.state === state), row.tasks.find(t => t.state === state)));
    check('task reads retain all unknown row and nested fields without rewriting', same(await raw(taskName), beforeReads) && same(await candidate.read(row.sessionId), row));
    const next = { ...row, revision: 2, tasks: [...row.tasks, { ...row.tasks[0], id: 'fictional-next-task', state: 'future-state' }] };
    check('new task writes complete successfully in the original version one database', await candidate.write(next, 1));
    check('old API reads new writes exactly including future state and partial metadata', same(await old.read(row.sessionId), next));
    const observed = await candidate.read(row.sessionId); observed.tasks[0].futureField.originalUnicode = 'detached';
    check('returned task values are detached from durable rows', same(await old.read(row.sessionId), next));
    const casA = { ...next, revision: 3, winner: 'old' }, casB = { ...next, revision: 3, winner: 'new' };
    const winners = await Promise.all([old.write(casA, 2), candidate.write(casB, 2)]);
    check('old and new connections permit exactly one compare-and-swap winner', winners.filter(Boolean).length === 1);
    const winning = await old.read(row.sessionId), winningRaw = await raw(taskName);
    check('winning compare-and-swap value remains complete', same(winning, winners[0] ? casA : casB));
    check('stale write reports conflict and preserves rows', await candidate.write({ ...next, revision: 3 }, 2) === false && same(await raw(taskName), winningRaw));
    for (const field of ['pageNonce', 'cookie']) await rejects('forbidden credential field is rejected: ' + field,
      () => candidate.write({ ...winning, revision: 4, tasks: [{ ...row.tasks[0], [field]: 'fictional-forbidden' }] }, 3), 'TASK_ROW_INVALID');
    await rejects('task row revision guard remains exact', () => candidate.write({ ...winning, revision: 99 }, 3), 'TASK_ROW_INVALID');
    await rejects('task capacity remains limited to two thousand', () => candidate.write({ ...winning, revision: 4, tasks: Array.from({ length: 2001 }, () => row.tasks[0]) }, 3), 'TASK_CAPACITY');
    check('rejected writes preserve all original task identities and rows', same(await raw(taskName), winningRaw));
    const nativePut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, ...args) { const req = Reflect.apply(nativePut, this, [value, ...args]);
      if (this.transaction.db.name === taskName) req.addEventListener('success', () => { try { this.transaction.abort(); } catch {} }, { once: true }); return req; };
    try { await rejects('successful task request followed by transaction abort never reports saved', () => candidate.write({ ...winning, revision: 4 }, 3), 'TASK_STORAGE_ABORTED'); }
    finally { IDBObjectStore.prototype.put = nativePut; }
    check('late abort rolls back every task field and revision', same(await raw(taskName), winningRaw));
    const transactionModes = [], nativeTransaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function(names, mode, options) { if (this.name === taskName) transactionModes.push({ mode, durability: options?.durability }); return Reflect.apply(nativeTransaction, this, [names, mode, options]); };
    try { await candidate.read(row.sessionId); await candidate.write({ ...winning, revision: 4 }, 3); }
    finally { IDBDatabase.prototype.transaction = nativeTransaction; }
    check('task writes use strict durability and reads remain read only', same(transactionModes, [{ mode: 'readonly', durability: undefined }, { mode: 'readwrite', durability: 'strict' }]));

    for (const version of ['1.3', '1.4']) {
      const id = 'fictional-first-' + version.replace('.', ''), legacy = createOldData(oldObservation, { schemaVersion: version }), data = createNewData(newObservation, { schemaVersion: version });
      const { ref } = await seedPending(legacy, id);
      check('TS service reads original ' + version + ' snapshot without mutation', same(await data.read(id), await legacy.read(id)));
      check('metadata API keeps original ' + version + ' projection', same(await data.readMetadata(id), await legacy.readMetadata(id)));
      check('saved original audio is independently read back before text for ' + version, same(await data.readAttemptAudio(id, ref.draftId, ref.attemptId), await legacy.readAttemptAudio(id, ref.draftId, ref.attemptId)));
      const command = { type: 'asrResult', operationId: id + '-fixed-result', ...ref, expectedAsrGeneration: 0, text };
      const originalTask = { id: id + '-job', state: 'responded', command, draftId: ref.draftId, attemptId: ref.attemptId, generation: 0 };
      await candidate.write({ sessionId: id, revision: 1, tasks: [originalTask] }, 0);
      const received = await candidate.read(id), beforeLedger = await newObservation.readEnvelope(id);
      const result = await data.execute(id, received.tasks[0].command), readback = await legacy.read(id);
      check('durable response command writes first text exactly once for ' + version, readback.records.length === 1 && readback.records[0].rawText === text && result.replayed === false);
      const replay = await data.execute(id, received.tasks[0].command);
      check('same result operation replays its receipt without replacing first text for ' + version, replay.replayed === true && (await newObservation.readEnvelope(id)).version === beforeLedger.version + 1);
      check('old service can replay new result receipt for ' + version, (await legacy.execute(id, command)).replayed === true);
      await rejects('reusing result operation with altered text is rejected for ' + version, () => data.execute(id, { ...command, text: '替换首次文字' }), 'OPERATION_ID_REUSED_WITH_DIFFERENT_INPUT');
      check('unknown receipt query returns the exact saved first-text operation for ' + version, same(await data.readOperation(id, command.operationId), await legacy.readOperation(id, command.operationId)));
      check('missing operation receipt remains null for ' + version, await data.readOperation(id, 'fictional-not-executed') === null);
      await candidate.write({ ...received, revision: 2, tasks: [{ ...originalTask, state: 'completed' }] }, 1);
      check('task completion preserves original result operation and first text for ' + version, (await old.read(id)).tasks[0].command.operationId === command.operationId && (await data.read(id)).records[0].rawText === text);
      const asset = readback.audioAssets[0];
      check('formal audio bytes remain playable by the unchanged old interface for ' + version, same(await data.readAudio(id, asset.audioId), await legacy.readAudio(id, asset.audioId)));
      check('capture history and source attempt identity remain exact for ' + version, same(await data.readCaptures(id), await legacy.readCaptures(id)));
      await legacy.execute(id, { type: 'edit', operationId: id + '-old-edit', recordId: readback.records[0].recordId, expectedRevisionCount: 0, text: '只修改修订文字' });
      const edited = await data.read(id);
      check('old edit after new first-text write retains immutable original for ' + version, edited.records[0].rawText === text && edited.records[0].editedText === '只修改修订文字' && edited.records[0].revisionHistory.length === 1);
    }
    const unknownId = 'fictional-first-unknown', normal = createNewData(newObservation, { schemaVersion: '1.4' }), pending = await seedPending(normal, unknownId);
    let throwOnce = true;
    const uncertain = createNewData({ ...newObservation, async commit(...args) { const saved = await newObservation.commit(...args); if (saved && throwOnce) { throwOnce = false; throw Error('fictional lost commit acknowledgement'); } return saved; } }, { schemaVersion: '1.4' });
    const unknownCommand = { type: 'asrResult', operationId: 'fictional-unknown-fixed-result', ...pending.ref, expectedAsrGeneration: 0, text };
    await rejects('commit acknowledgement loss remains unknown rather than inventing a replacement operation', () => uncertain.execute(unknownId, unknownCommand));
    check('unknown first-text save is reconciled by its original durable receipt', !!await normal.readOperation(unknownId, unknownCommand.operationId) && (await normal.execute(unknownId, unknownCommand)).replayed === true && (await normal.read(unknownId)).records.length === 1);
    const cancelId = 'fictional-service-cancel', cancel = await normal.create(cancelId, { observer: 'fictional-owner', observationTarget: '虚构绿03' }, 'fictional-cancel-create');
    check('new service create keeps legacy not-started state', cancel.snapshot.session.sessionStatus === 'not_started');
    await normal.execute(cancelId, { type: 'start', operationId: 'fictional-cancel-start' });
    const cancelRef = (await normal.execute(cancelId, { type: 'beginCapture', operationId: 'fictional-cancel-begin' })).result;
    await normal.execute(cancelId, { type: 'cancelCapture', operationId: 'fictional-cancel-fixed', ...cancelRef });
    check('new service preserves original unsaved-capture cancellation boundary', (await createOldData(oldObservation).read(cancelId)).session.activeCapture === null);
    const cleanupId = 'fictional-service-cleanup'; await seedClass(normal, cleanupId, '1.4');
    const ledger = createLedgerExportService(newObservation), audio = createAudioExportService(newObservation), confirm = createExportConfirmationService(newObservation);
    await ledger.prepare(cleanupId, 'fictional-ledger'); await ledger.markHandedOff(cleanupId, 'fictional-ledger');
    await audio.prepare(cleanupId, 'fictional-audio'); await audio.markHandedOff(cleanupId, 'fictional-audio'); await confirm.confirm(cleanupId, 'fictional-confirm', await confirm.inspect(cleanupId));
    const frozen = await normal.read(cleanupId), cleanup = createAudioCleanupService(newObservation), plan = await cleanup.preview(cleanupId);
    await cleanup.remove(cleanupId, 'fictional-delete', plan.planHash, 'user_confirmed_audio_cleanup');
    check('new service still reads exact frozen first text after explicitly confirmed legacy cleanup', same(await normal.read(cleanupId), frozen) && same(await createOldData(oldObservation).read(cleanupId), frozen));
    await rejects('new service never restores or plays audio removed by confirmed cleanup', () => normal.readAudio(cleanupId, frozen.audioAssets[0].audioId), 'AUDIO_DELETED_AFTER_EXPORT');
    check('new service lists the same original session identifiers', same(await normal.listSessionIds(), await createOldData(oldObservation).listSessionIds()));
    const closed = await openNewTasks({ name: taskName }); closed.close();
    await rejects('closed task repository rejects instead of silently reopening', () => closed.read('fictional-tasks'), 'TASK_STORAGE_UNAVAILABLE');
    return { checks, taskSchema: await schema(taskName), observationSchema: await schema(observationName), boundary: 'Genuine isolated Chrome IndexedDB, synthetic fictional bytes only. Fixed pre-migration legacy task/service oracle; no real microphone, paid provider, production process or cross-database atomicity claim.' };
  } finally { candidate.close(); old.close(); newObservation.close(); oldObservation.close(); }
}
export async function transcriptionStorageCheckpoint() {
  return { tasks: await raw(taskName), observations: await raw(observationName), taskSchema: await schema(taskName), observationSchema: await schema(observationName) };
}
