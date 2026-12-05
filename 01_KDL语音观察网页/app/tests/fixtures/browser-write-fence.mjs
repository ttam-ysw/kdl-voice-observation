import { openObservationRepository } from '../../frontend-pilot/src/services/observation-repository.ts';
import { createObservationService } from '../../frontend-pilot/src/services/observation-service.ts';
import { openTranscriptionTaskRepository } from '../../frontend-pilot/src/services/transcription-task-repository.ts';
import { createTranscriptionCoordinator } from '../../frontend-pilot/src/services/transcription-coordinator.ts';
import { openInterviewRepository } from '../../frontend-pilot/src/services/interview-repository.ts';
import { createInterviewRuntime } from '../../frontend-pilot/src/services/interview-runtime.ts';
import { openPortalRepository } from '../../frontend-pilot/src/services/portal-repository.ts';
import { openNavigationRepository } from '../../frontend-pilot/src/services/navigation-repository.ts';
import { openDerivedRepository } from '../../frontend-pilot/src/services/derived-repository.ts';
import { openGuidanceRepository } from '../../frontend-pilot/src/services/guidance-repository.ts';
import { openCaptureJournal } from '../../frontend-pilot/src/services/capture-journal.ts';
import { createCommandJournal } from '../../frontend-pilot/src/services/command-journal.ts';
import { beginOriginQuiescence, assertLiveOriginWriteProof, registerOriginWriter } from '../../frontend-pilot/src/services/origin-write-fence.ts';
import { createConsistentBrowserBackup, verifyConsistentBrowserBackup } from '../../frontend-pilot/src/services/browser-consistent-backup.ts';
import { createLegacyBrowserBackup, createExtendedBrowserBackup, decodePrivateValue, encodePrivateValue, privateBackupHash } from '../../frontend-pilot/src/services/legacy-browser-storage.ts';
import { createInterviewSession } from '../../fusion/interview-session.mjs';

const id = () => crypto.randomUUID(), until = async predicate => { for (let index = 0; index < 300; index++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 10)); } throw Error('FICTIONAL_BROWSER_SETTLEMENT_TIMEOUT'); };
let main, maintenance, proof, archive, interviewCase;
export async function prepareNine() {
  const observation = await openObservationRepository(), data = createObservationService(observation, { schemaVersion: '1.4' }), tasks = await openTranscriptionTaskRepository();
  const interviews = await openInterviewRepository({ scope: 'fictional-managed-interviews' }), portal = await openPortalRepository('fictional-managed-owner');
  const navigation = await openNavigationRepository(), derived = await openDerivedRepository(), guidance = await openGuidanceRepository('fictional-managed-owner');
  const capture = await openCaptureJournal(), sessionId = id(), operation = (type, body = {}) => data.execute(sessionId, { type, operationId: id(), ...body });
  await data.create(sessionId, { observer: '虚构停写观察员', observationTarget: '虚构学生' }, id()); await operation('start');
  const ref = (await operation('beginCapture')).result, bytes = new Uint8Array(128).fill(29);
  await operation('stageCapturedAudio', { ...ref, bytes, metadata: { mimeType: 'audio/webm', fileExtension: 'webm', durationMs: 1200, endReason: 'released', audioIntegrity: 'complete' } });
  await operation('verifyAudio', ref);
  const command = { type: 'asrResult', operationId: id(), ...ref, expectedAsrGeneration: 0, text: '  虚构首文原字节😀。\n' }, taskId = id();
  await tasks.write({ sessionId, revision: 1, tasks: [{ id: taskId, ...ref, generation: 0, state: 'responded', command }] }, 0);
  let lose = true, lostRead = false, committed = 0;
  const port = { ...data, async execute(sid, input) { if (input.type === 'asrResult') { committed++; if (lose) { lose = false; await data.execute(sid, input); lostRead = true; throw Error('FICTIONAL_COMMITTED_ACK_LOST'); } } return data.execute(sid, input); },
    async readOperation(...args) { if (lostRead) { lostRead = false; throw Error('FICTIONAL_FIRST_PROBE_LOST'); } return data.readOperation(...args); } };
  const paid = { reserve: 0, upload: 0 }, engine = createTranscriptionCoordinator({ data: port, tasks, sessionId,
    client: { connect: async () => ({ ready: false }), async reserve() { paid.reserve++; throw Error('MUST_NOT_RESERVE'); }, async upload() { paid.upload++; throw Error('MUST_NOT_UPLOAD'); } } });
  await engine.start(); await engine.idle();
  await interviews.saveSession(createInterviewSession({ classId: 'fictional-class', observerId: 'fictional-owner' }));
  await portal.read(); await portal.save({ candidates: [], classes: [], retainedOriginalOperation: 'fictional-original-operation' });
  await navigation.claim(0, { id: sessionId, fields: { observer: '虚构停写观察员', target: '虚构学生' }, createOperation: id(), startOperation: id(), resumed: false });
  await derived.putBinding({ localSessionId: sessionId, classId: 'fictional-class', contextVersion: 'fictional-v1', dataClass: 'fictional', enabled: true, ruleHash: 'a'.repeat(64) });
  await derived.acknowledge(sessionId, 'fictional-class', ['fe-' + 'b'.repeat(64)]);
  await guidance.change('fictional-class', { type: 'focus', codes: [], expectedRevision: 0 }, { actor: 'fictional-owner', role: 'teacher', subjects: [], ended: false });
  const cancelledRef = (await operation('beginCapture')).result, binding = { ownerId: 'fictional-owner', classId: 'fictional-class', sessionId, ...cancelledRef,
    beginOperationId: id(), stageOperationId: id(), verifyOperationId: id(), cancelOperationId: id() };
  await capture.create(binding); await capture.requestCancel(binding);
  await data.execute(sessionId, { type: 'cancelCapture', operationId: binding.cancelOperationId, ...cancelledRef }); await capture.markCancelled(binding, data);
  let releaseCommand, readyCommand;
  const commandReady = new Promise(resolve => { readyCommand = resolve; }), heldCommand = new Promise(resolve => { releaseCommand = resolve; });
  const journal = createCommandJournal(), commandWork = journal.withOwner({ actorId: 'fictional-owner', role: 'teacher', family: 'fictional-maintenance', resource: 'fictional-class' }, () => true, async owner => {
    const entry = await owner.prepare({ slot: 'fictional-slot', operationId: id(), path: '/api/online/commands', method: 'POST', body: { action: 'fictional-no-network' }, policy: 'replay' });
    readyCommand(); await heldCommand; await owner.confirm(entry, { localFictionalReceipt: true });
  });
  await commandReady;
  localStorage.setItem('kdl-online-device-id', 'device-fictional-managed');
  localStorage.setItem('kdl-online-capture:fictional-class:fictional-owner', JSON.stringify({ captureId: 'fictional-original-capture', beginOperationId: 'fictional-original-begin',
    finishOperationId: 'fictional-original-finish', studentIds: ['fictional-student'], deviceId: 'device-fictional-managed', state: 'rejected', finishRejected: true }));
  localStorage.setItem('fictional-secret-token', 'EXCLUDED_TEST_SECRET');
  main = { observation, data, tasks, interviews, portal, navigation, derived, guidance, capture, sessionId, engine, paid, bytes, command, taskId,
    get committed() { return committed; }, async releaseCommand() { releaseCommand(); await commandWork; }, };
  return { state: (await tasks.read(sessionId)).tasks[0].state, databases: (await indexedDB.databases()).filter(db => db.name !== 'kdl-browser-participants-v1').map(db => db.name).sort(), nativeWriters: (await navigator.locks.query()).held.filter(lock => lock.name.startsWith('kdl-origin-writer-v1:')).length };
}
export async function begin(scope = 'owned-managed-cohort', unknownParticipants = []) { maintenance = await beginOriginQuiescence({ scope, unknownParticipants }); return maintenance.inspect(); }
export async function attemptProof() { try { proof = await maintenance.prove(); return { ok: true, proof }; } catch (error) { return { ok: false, code: error.code, issues: error.issues }; } }
export async function confirmAndClose() {
  const local = await main.engine.confirmLocalFirstTexts();
  await main.releaseCommand(); const row = await main.tasks.read(main.sessionId), snapshot = await main.data.read(main.sessionId);
  main.engine.destroy(); for (const resource of [main.observation, main.tasks, main.interviews, main.portal, main.navigation, main.derived, main.guidance, main.capture]) resource.close();
  await until(async () => !(await navigator.locks.query()).held.some(lock => lock.name.startsWith('kdl-origin-writer-v1:')));
  return { local, row, records: snapshot.records, committed: main.committed, paid: main.paid };
}
export async function newWriteAttempt() { try { const repo = await openPortalRepository('late-fictional-writer'); repo.close(); return { ok: true }; } catch (error) { return { ok: false, code: error.code }; } }
export async function backup() {
  archive = await createConsistentBrowserBackup({ proof }); await verifyConsistentBrowserBackup(JSON.parse(JSON.stringify(archive)));
  const source = archive.storage.databases.find(db => db.name === 'kdl-observation-data-v1'), bytes = source.tables.find(table => table.name === 'bytes');
  const originals = await Promise.all(bytes.rows.map(row => decodePrivateValue(row.value)));
  let forgedRejected = false; try { assertLiveOriginWriteProof(JSON.parse(JSON.stringify(proof))); } catch (error) { forgedRejected = error.code === 'ORIGIN_WRITE_PROOF_INVALID'; }
  return { format: archive.format, scope: archive.proof.scope, databases: archive.storage.databases.length, missing: archive.storage.missing, firstTextReceipts: archive.firstTextReceipts,
    sourceBytes: originals.filter(row => row.bytes instanceof Uint8Array).map(row => [...row.bytes]), localMetadata: archive.localMetadata, sha256: archive.sha256,
    forgedRejected, secretExcluded: !JSON.stringify(archive).includes('EXCLUDED_TEST_SECRET'), excluded: archive.proof.excluded };
}
export async function oldBackupCompatibility() { return [(await createLegacyBrowserBackup()).format, (await createExtendedBrowserBackup()).format]; }
export async function release() { await maintenance.release(); let rejected = false; try { assertLiveOriginWriteProof(proof); } catch { rejected = true; } return { rejected }; }
export async function corruptMetadataAndBackup() { localStorage.setItem('kdl-online-capture:fictional-class:fictional-owner', '{broken'); try { await createConsistentBrowserBackup({ proof }); return { ok: true }; } catch (error) { return { ok: false, code: error.code ?? error.name }; } }
export async function tamperedFirstTextReceipt() {
  const copy = structuredClone(archive), table = copy.storage.databases.find(db => db.name === 'kdl-m014-tasks-v1').tables[0];
  const value = await decodePrivateValue(table.rows[0].value); value.tasks[0].command.text = '不能伪装成原首文的替换文字'; table.rows[0].value = await encodePrivateValue(value);
  const { sha256: oldInner, ...inner } = copy.storage; copy.storage.sha256 = await privateBackupHash(new TextEncoder().encode(JSON.stringify(inner)));
  const { sha256: oldOuter, ...outer } = copy; copy.sha256 = await privateBackupHash(new TextEncoder().encode(JSON.stringify(outer)));
  try { await verifyConsistentBrowserBackup(copy); return { ok: true }; } catch (error) { return { ok: false, code: error.code }; }
}

class FakeRecorder extends EventTarget {
  static isTypeSupported() { return true; }
  state = 'inactive'; mimeType = 'audio/webm';
  start() { this.state = 'recording'; queueMicrotask(() => this.dispatchEvent(new Event('start'))); }
  stop() { this.state = 'inactive'; queueMicrotask(() => this.dispatchEvent(new Event('stop'))); }
}
export async function prepareRetainedInterview() {
  let fail = true, mediaCalls = 0;
  const runtime = createInterviewRuntime({ async openRepository(options) { const repository = await openInterviewRepository(options); return { ...repository,
    async appendChunk(...args) { const result = await repository.appendChunk(...args); if (fail) { fail = false; throw Error('FICTIONAL_CHUNK_COMMIT_ACK_LOST'); } return result; } }; } });
  const store = await runtime.openCollectionInterviewStore({ scope: 'fictional-ram-tail' }), session = createInterviewSession({ classId: 'fictional-class', observerId: 'fictional-owner' }); await store.saveSession(session);
  const track = new EventTarget(); track.readyState = 'live'; track.stop = () => { track.readyState = 'ended'; };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  let native;
  class Recorder extends FakeRecorder { constructor() { super(); native = this; } }
  const recorder = runtime.createCollectionInterviewRecorder({ store, sessionId: session.id, MediaRecorderImpl: Recorder,
    getUserMedia: async () => { mediaCalls++; return stream; }, startTimeoutMs: 100 });
  await recorder.start(); const event = new Event('dataavailable'); event.data = new Blob(['FICTIONAL_RETAINED_ORIGINAL_AUDIO'], { type: 'audio/webm' }); native.dispatchEvent(event);
  await until(() => recorder.snapshot().canRetrySave); await recorder.pause(); await recorder.dispose(); store.close();
  interviewCase = { recorder, store, get mediaCalls() { return mediaCalls; } }; return { snapshot: recorder.snapshot(), mediaCalls };
}
export async function reconcileRetainedInterview() {
  await interviewCase.recorder.retrySave(); await interviewCase.recorder.dispose();
  await until(async () => !(await navigator.locks.query()).held.some(lock => lock.name.startsWith('kdl-origin-writer-v1:')));
  return { snapshot: interviewCase.recorder.snapshot(), mediaCalls: interviewCase.mediaCalls };
}
