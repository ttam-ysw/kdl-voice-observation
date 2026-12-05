// Fictional records only. The /legacy/ modules are immutable snapshot blobs.
import { openObservationStore } from '/legacy/data/indexeddb-store.mjs';
import { createObservationService } from '/legacy/data/observation-service.mjs';
import { openTaskStore } from '/legacy/transcription/task-store.mjs';
import { openInterviewStore } from '/legacy/storage/interview-store.mjs';
import { createInterviewSession, interviewHash } from '/legacy/fusion/interview-session.mjs';
import { openFusionPortalStore } from '/legacy/frontend/fusion-portal-store.js';
import { openSessionNavigation } from '/legacy/data/session-navigation.mjs';
import { openFusionStore } from '/legacy/fusion/derived-store.mjs';
import { openGuidanceStore } from '/legacy/fusion/guidance-store.mjs';
import { createLegacyStoreAdapters } from '/frontend-pilot/src/services/legacy-store-adapters.ts';
import { openTranscriptionTaskRepository } from '/frontend-pilot/src/services/transcription-task-repository.ts';
import { createLegacyBrowserBackup, decodePrivateValue, encodePrivateValue, legacyBrowserDatabases, verifyPrivateBrowserBackup } from '/frontend-pilot/src/services/legacy-browser-storage.ts';
import { restoreFictionalIndexedDB } from '/tests/helpers/restore-fictional-indexeddb.ts';

const owner = 'fictional-storage-owner', sid = 'fictional-storage-14', classId = 'fictional-class';
const originalText = '  虚构首次原话😀：先看队友，再传球。\n保留空白。  ';
const audioBytes = new TextEncoder().encode('FICTIONAL STORAGE COMPATIBILITY BYTES; NOT PLAYABLE AUDIO');
const audioMetadata = { mimeType: 'audio/webm;codecs=opus', fileExtension: 'webm', durationMs: 1200, endReason: 'released', audioIntegrity: 'complete' };
const eventA = 'fe-' + 'b'.repeat(64), eventB = 'fe-' + 'c'.repeat(64);
const factories = { observation: openObservationStore, tasks: openTaskStore, interviews: openInterviewStore, workbench: openFusionPortalStore,
  navigation: openSessionNavigation, derived: openFusionStore, guidance: openGuidanceStore };
const adapters = createLegacyStoreAdapters({ ...factories, tasks: openTranscriptionTaskRepository });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const payload = backup => JSON.stringify({ databases: backup.databases, missing: backup.missing });
const hash = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(v => v.toString(16).padStart(2, '0')).join('');
async function exactManagedCatalog(restoredNames = []) {
  const expected = [...legacyBrowserDatabases.map(row => row.name), 'kdl-browser-participants-v1', ...restoredNames].sort();
  const actual = await indexedDB.databases();
  // Only the one explicitly introduced control database is additional. Unknown
  // databases, changed versions or accidental operation journals still fail.
  return same(actual.map(row => row.name).sort(), expected) && actual.every(row => row.version === 1);
}

async function observation(store, id, schema) {
  const data = createObservationService(store, { schemaVersion: schema });
  const command = (type, fields = {}) => data.execute(id, { type, operationId: id + '-' + type + '-' + crypto.randomUUID(), ...fields });
  await data.create(id, { observer: owner, observationTarget: '虚构蓝01' }, id + '-create'); await command('start');
  const ref = (await command('beginCapture')).result;
  await command('stageAudio', { ...ref, bytes: audioBytes, metadata: audioMetadata }); await command('verifyAudio', ref);
  await command('asrResult', { ...ref, text: originalText, expectedAsrGeneration: 0 });
  const recordId = (await data.read(id)).records[0].recordId;
  await command('edit', { recordId, expectedRevisionCount: 0, text: '虚构修订后文字' });
  await command('revoke', { recordId, expectedRevisionCount: 1 }); await command('restore', { recordId, expectedRevisionCount: 2 });
  const pending = (await command('beginCapture')).result;
  await command('stageAudio', { ...pending, bytes: audioBytes, metadata: audioMetadata }); await command('verifyAudio', pending);
  return { snapshot: await data.read(id), pending };
}
async function readAll(reader = factories, names = {}) {
  const observationStore = await reader.observation({ name: names['kdl-observation-data-v1'] });
  const taskStore = await reader.tasks({ name: names['kdl-m014-tasks-v1'] });
  const interviewStore = await reader.interviews({ scope: owner, name: names['kdl-interviews-v1'] });
  // The historical workbench has no name/factory injection. Remap only its open
  // inside this isolated test context; no production implementation is patched.
  const realOpen = IDBFactory.prototype.open;
  if (names['kdl-fusion-workbench-v1']) IDBFactory.prototype.open = function(name, ...args) { return realOpen.call(this, name === 'kdl-fusion-workbench-v1' ? names[name] : name, ...args); };
  let workbench;
  try { workbench = await reader.workbench(owner); } finally { IDBFactory.prototype.open = realOpen; }
  const nav = await reader.navigation({ name: names['kdl-session-navigation-v1'] });
  const derived = await reader.derived({ name: names['kdl-fusion-derived-v1'] });
  const guidance = await reader.guidance(owner, { name: names['kdl-fusion-guidance-v1'] });
  try {
    const data = createObservationService(observationStore);
    const snapshots = await Promise.all((await observationStore.listSessionIds()).map(id => data.read(id)));
    const interview = await interviewStore.get('fictional-interview'), chunks = await interviewStore.getChunks('fictional-interview');
    return { snapshots, task: await taskStore.read(sid), interview,
      chunks: await Promise.all(chunks.map(async ({ blob, ...chunk }) => ({ ...chunk, blob: [...new Uint8Array(await blob.arrayBuffer())] }))),
      workbench: await workbench.read(), navigation: await nav.read(), binding: await derived.readBinding(sid),
      acknowledged: [...await derived.acknowledged([eventA, eventB])], guidance: await guidance.read(classId) };
  } finally { for (const store of [observationStore, taskStore, interviewStore, workbench, nav, derived, guidance]) store.close(); }
}
async function schemaOf(name) {
  const db = await new Promise((done, reject) => { const r = indexedDB.open(name); r.onsuccess = () => done(r.result); r.onerror = () => reject(r.error); r.onupgradeneeded = () => r.transaction.abort(); });
  try {
    const tx = db.transaction([...db.objectStoreNames], 'readonly');
    return { version: db.version, tables: [...db.objectStoreNames].map(name => { const store = tx.objectStore(name); return { name, keyPath: store.keyPath, autoIncrement: store.autoIncrement,
      indexes: [...store.indexNames].map(name => { const index = store.index(name); return { name, keyPath: index.keyPath, unique: index.unique, multiEntry: index.multiEntry }; }) }; }) };
  } finally { db.close(); }
}
export async function runStorageCompatibility() {
  const checks = [], check = (name, value) => { if (!value) throw Error(name); checks.push({ name, pass: true }); };
  const rejects = async (name, action, code) => { let thrown; try { await action(); } catch (error) { thrown = error; } check(name, !!thrown && (!code || (thrown.code ?? thrown.message) === code)); };
  const empty = await createLegacyBrowserBackup();
  check('strict readonly probe leaves absent seven databases absent', empty.databases.length === 0 && empty.missing.length === 7 && (await indexedDB.databases()).length === 0);
  const staleEnumeration = { databases: async () => [{ name: 'kdl-observation-data-v1', version: 1 }], open: indexedDB.open.bind(indexedDB) };
  await rejects('database disappearing after enumeration aborts creation rather than making an empty legacy database', () => createLegacyBrowserBackup({ factory: staleEnumeration }));
  check('aborted absent database probe leaves actual IndexedDB empty', (await indexedDB.databases()).length === 0);

  let oldObservation = await openObservationStore();
  const seeded13 = await observation(oldObservation, 'fictional-storage-13', '1.3'), seeded14 = await observation(oldObservation, sid, '1.4'); oldObservation.close();
  const task = { id: 'fictional-job', draftId: seeded14.pending.draftId, attemptId: seeded14.pending.attemptId, generation: 0, retryNumber: 0,
    grantId: 'fictional-grant', state: 'unknown', ticket: '00000000-0000-4000-8000-000000000001', metadata: { version: 'kdl.asr.v1', instanceId: 'fictional-instance', sessionId: sid,
      draftId: seeded14.pending.draftId, sourceAttemptId: seeded14.pending.attemptId, asrJobId: 'fictional-job', retryNumber: 0, expectedAsrGeneration: 0, sourceSha256: await hash(audioBytes) } };
  const oldTasks = await openTaskStore(); await oldTasks.write({ sessionId: sid, revision: 1, tasks: [task] }, 0); oldTasks.close();
  const oldInterview = await openInterviewStore({ scope: owner });
  const originalInterviewText = '虚构访谈首次文字😀';
  await oldInterview.saveSession(createInterviewSession({ id: 'fictional-interview', classId, observerId: owner, document: { turns: [{ id: 'fictional-turn', version: 2,
    firstFinal: { text: originalInterviewText }, manualOriginal: null, effectiveText: originalInterviewText, history: [], chunkIds: ['fictional-chunk'] }], bindings: {}, deferredSpeakerKeys: [], outline: [], history: [] } }));
  await oldInterview.updateSession('fictional-interview', session => ({ ...session, status: 'recording', segments: [{ id: 'fictional-segment', state: 'open', startMs: 0, endMs: 0, chunkCount: 0, startedAt: session.createdAt }] }));
  const blob = new Blob([audioBytes], { type: 'audio/webm' });
  const chunk = { id: 'fictional-chunk', interviewId: 'fictional-interview', segmentId: 'fictional-segment', sequence: 1, segmentSequence: 1, startMs: 0, endMs: 1200,
    capturedAt: new Date().toISOString(), mimeType: blob.type, byteLength: blob.size, blob, sha256: await interviewHash(blob) };
  await oldInterview.appendChunk('fictional-interview', chunk); oldInterview.close();
  const workbench = await openFusionPortalStore(owner); await workbench.read(); await workbench.save({ candidates: ['虚构蓝01'], classes: [{ id: sid, observer: owner, title: '虚构课堂', selected: ['虚构蓝01'], createdAt: '2026-10-15T00:00:00.000Z' }],
    devicePreferences: { exactMime: 'audio/webm;codecs=opus', unsupportedFutureField: { retained: true } } }); workbench.close();
  const nav = await openSessionNavigation(); await nav.claim(0, { id: sid, createOperation: sid + '-create', startOperation: sid + '-start', resumed: true, fields: { observer: owner, target: '虚构蓝01' } }); nav.close();
  const derived = await openFusionStore(); await derived.putBinding({ classId, localSessionId: sid, enabled: true, dataClass: 'fictional', contextVersion: 'fictional-v1', ruleHash: 'a'.repeat(64) }); await derived.acknowledge(sid, classId, [eventA]); derived.close();
  const guidance = await openGuidanceStore(owner); await guidance.change(classId, { type: 'focus', codes: ['U001'], expectedRevision: 0 }, { actor: owner, role: 'teacher', ended: false, subjects: [], coverage: { cells: [] } }, 1000); guidance.close();

  const before = await readAll(), baseline = await createLegacyBrowserBackup();
  const newRead = await readAll(adapters);
  check('old writes are read unchanged through new TypeScript ports for all seven databases', same(newRead, before));
  check('old 1.3 and 1.4 observation ledgers both remain readable', same(newRead.snapshots.map(s => s.schemaVersion).sort(), ['1.3', '1.4']));
  check('first text whitespace Unicode and three edit revoke restore events survive', newRead.snapshots.every(s => s.records[0].rawText === originalText && s.records[0].revisionHistory.length === 3 && !s.records[0].revoked));
  check('pending task retains source attempt generation ticket instance and unknown state', same(newRead.task.tasks[0], task));
  check('scoped interview preserves Blob hash first text and chunk identity', newRead.interview.document.turns[0].firstFinal.text === originalInterviewText && newRead.chunks[0].sha256 === chunk.sha256 && same(newRead.chunks[0].blob, [...audioBytes]));
  for (const known of legacyBrowserDatabases) {
    const actual = await schemaOf(known.name), sorted = structuredClone(known.tables).sort((a,b) => a.name.localeCompare(b.name));
    sorted.forEach(table => table.indexes.sort((a,b) => a.name.localeCompare(b.name)));
    check('legacy database version primary keys and indexes retained: ' + known.name, actual.version === 1 && same(actual.tables, sorted));
  }
  const unmodified = await createLegacyBrowserBackup();
  check('new reads preserve all seven original rows schemas metadata and add only the explicit v1 participant roster', payload(unmodified) === payload(baseline) && await exactManagedCatalog());
  const rosterSchema = await schemaOf('kdl-browser-participants-v1');
  check('the independent participant roster has only its declared two v1 control tables', same(rosterSchema, { version: 1, tables: [
    { name: 'participants', keyPath: 'profileId', autoIncrement: false, indexes: [] },
    { name: 'snapshots', keyPath: ['profileId', 'epoch'], autoIncrement: false, indexes: [] },
  ] }));

  const newObservation = await adapters.observation(); const fromNew = await observation(newObservation, 'fictional-new-write', '1.4'); newObservation.close();
  const newTasks = await adapters.tasks(); await newTasks.write({ ...newRead.task, revision: 2, tasks: [...newRead.task.tasks, { ...task, id: 'fictional-second-job', state: 'unsent' }] }, 1); newTasks.close();
  const newInterview = await adapters.interviews({ scope: owner });
  await newInterview.updateSession('fictional-interview', session => { const next = structuredClone(session), turn = next.document.turns[0]; turn.history.push({ type: 'text', text: turn.effectiveText, actor: owner, version: turn.version }); turn.version++; turn.effectiveText = '虚构访谈修订'; return next; });
  const duplicate = await newInterview.appendChunk('fictional-interview', chunk); newInterview.close();
  const newWorkbench = await adapters.workbench(owner); const oldMetadata = await newWorkbench.read(); await newWorkbench.save({ ...oldMetadata, candidates: [...oldMetadata.candidates, '虚构红02'] }); newWorkbench.close();
  const newNavigation = await adapters.navigation(); await newNavigation.markCreated(sid); newNavigation.close();
  const newDerived = await adapters.derived(); await newDerived.acknowledge(sid, classId, [eventB]); await newDerived.setEnabled(sid, false); newDerived.close();
  const newGuidance = await adapters.guidance(owner); await newGuidance.change(classId, { type: 'pause', paused: true, expectedRevision: 1 }, { actor: owner, role: 'teacher', ended: false, subjects: [], coverage: { cells: [] } }, 2000); newGuidance.close();
  const oldRead = await readAll();
  check('new observation writes are readable by original service with raw audio hash verified', same(oldRead.snapshots.find(s => s.session.sessionId === 'fictional-new-write'), fromNew.snapshot));
  check('new task writes remain readable without resetting original unknown task identity', oldRead.task.revision === 2 && same(oldRead.task.tasks[0], task) && oldRead.task.tasks.length === 2);
  check('new interview edit preserves first text source chunk and duplicate receipt', oldRead.interview.document.turns[0].firstFinal.text === originalInterviewText && oldRead.interview.document.turns[0].history.length === 1 && duplicate.duplicate && oldRead.interview.chunkCount === 1);
  check('new workbench navigation derived and guidance writes are readable by original APIs', oldRead.workbench.revision === 2 && oldRead.workbench.candidates.length === 2 && oldRead.workbench.devicePreferences.unsupportedFutureField.retained === true
    && oldRead.navigation.intent.created === true && oldRead.navigation.revision === 2 && oldRead.binding.enabled === false && oldRead.acknowledged.length === 2 && oldRead.guidance.history.length === 2 && oldRead.guidance.paused);
  const newPeer = await adapters.interviews({ scope: 'fictional-other-owner' }); check('new adapter preserves original account scope isolation', await newPeer.get('fictional-interview') === null); newPeer.close();
  const staleTasks = await adapters.tasks(); check('new task adapter preserves revision conflict outcome', await staleTasks.write({ ...oldRead.task, revision: 2 }, 1) === false);
  await rejects('new task adapter preserves cookie rejection guard', () => staleTasks.write({ ...oldRead.task, revision: 3, tasks: [{ ...task, cookie: 'fictional-forbidden' }] }, 2), 'TASK_ROW_INVALID'); staleTasks.close();
  const staleInterview = await adapters.interviews({ scope: owner }); await rejects('new interview adapter preserves source identity guard', () => staleInterview.updateSession('fictional-interview', row => ({ ...row, observerId: 'fictional-other-owner' })), 'INTERVIEW_IMMUTABLE_SOURCE'); staleInterview.close();

  const source = await createLegacyBrowserBackup(), serialized = JSON.stringify(source), verified = await verifyPrivateBrowserBackup(JSON.parse(serialized));
  check('private backup survives JSON transport while preserving supported structured values', payload(verified) === payload(source));
  check('backup declares only per database transaction consistency', source.consistency === 'per-database-transactions' && source.crossDatabaseConsistency === 'not-established');
  const modes = [], originalTransaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function(names, mode, ...rest) { modes.push(mode); return originalTransaction.call(this, names, mode, ...rest); };
  try { await createLegacyBrowserBackup(); } finally { IDBDatabase.prototype.transaction = originalTransaction; }
  check('private backup executes exactly seven readonly transactions and no write transaction', modes.length === 7 && modes.every(mode => mode === 'readonly'));
  const corrupted = JSON.parse(serialized); const savedChunk = corrupted.databases.find(db => db.name === 'kdl-interviews-v1').tables.find(table => table.name === 'chunks').rows[0].value.entries.find(([key]) => key === 'blob')[1]; savedChunk.base64 = btoa('FICTIONAL CORRUPTION');
  await rejects('binary corruption is rejected before restore creates databases', () => restoreFictionalIndexedDB(corrupted, { fictional: true, prefix: 'kdl-fictional-restore-corrupted-' }), 'PRIVATE_BACKUP_BINARY_CORRUPT');
  const textChanged = JSON.parse(serialized); textChanged.origin += '-changed'; await rejects('backup checksum detects metadata corruption', () => verifyPrivateBrowserBackup(textChanged), 'PRIVATE_BACKUP_CHECKSUM_MISMATCH');
  await rejects('restore refuses unscoped original database names', () => restoreFictionalIndexedDB(source, { fictional: true, prefix: '' }), 'FICTIONAL_RESTORE_SCOPE_REQUIRED');
  check('rejected restores leave the seven original databases and only the explicit control roster', await exactManagedCatalog() && payload(await createLegacyBrowserBackup()) === payload(source));

  const prefix = 'kdl-fictional-restore-compatibility-', mapping = await restoreFictionalIndexedDB(JSON.parse(serialized), { fictional: true, prefix });
  const restored = await readAll(factories, mapping);
  check('isolated restored seven databases are readable by original APIs without changing identities or history', same(restored, oldRead));
  for (const known of legacyBrowserDatabases) check('isolated restore recreates exact primary key and index schema: ' + known.name, same(await schemaOf(mapping[known.name]), await schemaOf(known.name)));
  await rejects('restore refuses to overwrite any existing isolated database', () => restoreFictionalIndexedDB(source, { fictional: true, prefix }), 'FICTIONAL_RESTORE_TARGET_EXISTS');
  const restoredObservation = await openObservationStore({ name: mapping['kdl-observation-data-v1'] }), restoredData = createObservationService(restoredObservation);
  const current = await restoredData.read(sid), record = current.records[0];
  await restoredData.execute(sid, { type: 'edit', operationId: 'fictional-restored-edit', recordId: record.recordId, expectedRevisionCount: 3, text: '恢复后的虚构修订' });
  const edited = await restoredData.read(sid); restoredObservation.close();
  check('restored data accepts a further original transactional write without replacing first text audio or prior history', edited.records[0].rawText === originalText && edited.records[0].revisionHistory.length === 4 && same(edited.audioAssets, current.audioAssets));
  const openRestored = await new Promise((done,reject) => { const r = indexedDB.open(mapping['kdl-observation-data-v1']); r.onsuccess = () => done(r.result); r.onerror = () => reject(r.error); });
  const conflict = await new Promise(done => { const tx = openRestored.transaction('identities', 'readwrite'), table = tx.objectStore('identities'); table.openCursor().onsuccess = e => { if (e.target.result) table.add({ ...e.target.result.value, finalizeId: 'fictional-conflicting-finalize' }); }; tx.oncomplete = () => done(false); tx.onabort = () => done(true); tx.onerror = () => {}; }); openRestored.close();
  check('restored observation identity unique indexes reject conflicting capture identity', conflict);

  const originalAdd = IDBObjectStore.prototype.add;
  IDBObjectStore.prototype.add = function(value, ...args) { if (this.transaction.db.name.startsWith('kdl-fictional-restore-quota-test-') && this.name === 'bytes') throw new DOMException('Fictional quota failure', 'QuotaExceededError'); return originalAdd.call(this, value, ...args); };
  try { await rejects('failed restore creation transaction aborts on storage failure', () => restoreFictionalIndexedDB(source, { fictional: true, prefix: 'kdl-fictional-restore-quota-test-' }), 'FICTIONAL_RESTORE_ABORTED'); } finally { IDBObjectStore.prototype.add = originalAdd; }
  check('failed first database restore leaves only the original seven control roster and seven intended restore databases', await exactManagedCatalog(Object.values(mapping)) && payload(await createLegacyBrowserBackup()) === payload(source));
  const subarray = new Uint8Array([9, 1, 2, 8]).subarray(1, 3), decoded = await decodePrivateValue(await encodePrivateValue({ subarray, date: new Date('2026-10-15T00:00:00Z'), absent: undefined, array: [null, undefined, -0, NaN] }));
  check('backup binary codec retains array buffer view offsets date undefined and special numbers', decoded.subarray.byteOffset === 1 && same([...decoded.subarray], [1,2]) && decoded.subarray.buffer.byteLength === 4 && decoded.date.toISOString() === '2026-10-15T00:00:00.000Z' && Object.hasOwn(decoded, 'absent') && decoded.array[1] === undefined && Object.is(decoded.array[2], -0) && Number.isNaN(decoded.array[3]));
  await rejects('private backup rejects sparse arrays rather than replacing holes with null', () => encodePrivateValue(new Array(2)), 'PRIVATE_BACKUP_VALUE_UNSUPPORTED');
  await rejects('private backup rejects File objects rather than dropping file name metadata', () => encodePrivateValue(new File(['fictional'], 'fictional.webm', { type: 'audio/webm' })), 'PRIVATE_BACKUP_VALUE_UNSUPPORTED');
  const cycle = {}; cycle.self = cycle; await rejects('private backup rejects cyclic unsupported values rather than producing a lossy JSON backup', () => encodePrivateValue(cycle), 'PRIVATE_BACKUP_VALUE_UNSUPPORTED');
  check('all compatibility and isolated restoration work leaves the original seven databases unchanged', payload(await createLegacyBrowserBackup()) === payload(source));
  return { checks, originalDatabaseCount: 7, restoredDatabaseCount: 7, ledgerVersions: [seeded13.snapshot.schemaVersion, seeded14.snapshot.schemaVersion], originalAudioSha256: await hash(audioBytes), interviewAudioSha256: chunk.sha256,
    backupSha256: source.sha256, boundary: 'Actual desktop Chrome IndexedDB, fictional byte fixtures (not playable audio), isolated browser context; no real microphone, provider, cloud, user profile, device, crash/power-loss, cross-database hot-copy or product acceptance claim.' };
}
export async function readStorageCompatibilityCheckpoint() {
  return { domainSha256: await hash(new TextEncoder().encode(JSON.stringify(await readAll()))), storageSha256: await hash(new TextEncoder().encode(payload(await createLegacyBrowserBackup()))) };
}
