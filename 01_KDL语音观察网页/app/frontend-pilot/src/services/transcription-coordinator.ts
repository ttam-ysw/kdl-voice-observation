import { identifier, requireState as need } from '../../../data/value.mjs';
import { originWriteFence, registerOriginWriteBlocker } from './origin-write-fence.ts';
import type { ObservationAttempt, ObservationCommand, ObservationDraft, ObservationSnapshot } from './observation-types.ts';
import type { TranscriptionAccess, TranscriptionCoordinator, TranscriptionCoordinatorOptions, TranscriptionMetadata, TranscriptionTask, TranscriptionTaskRow } from './transcription-types.ts';

const id = () => crypto.randomUUID();
const draftList = (snapshot: ObservationSnapshot | null): ObservationDraft[] => snapshot ? [...snapshot.session.pendingCaptures, ...(snapshot.session.activeCapture ? [snapshot.session.activeCapture] : [])] : [];
const currentAttempt = (draft: ObservationDraft | undefined) => draft?.selectedAttemptId ?? draft?.currentAttemptId;
const activePhases = ['queued_for_asr', 'asr_uploading', 'asr_processing'];
const unknownCodes = ['INSTANCE_CHANGED', 'JOB_UNKNOWN_OR_EXPIRED'];
const goodAudio = (attempt: ObservationAttempt | undefined) => attempt?.storageStatus === 'saved' && attempt.audioIntegrity === 'complete' && attempt.endReason === 'released'
  && !attempt.fallbackReason && typeof attempt.durationMs === 'number' && attempt.durationMs >= 800 && attempt.durationMs < 25000;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const code = (error: unknown) => object(error) && typeof error.code === 'string' ? error.code : '';
const metadataKeys = ['version', 'instanceId', 'sessionId', 'draftId', 'sourceAttemptId', 'asrJobId', 'retryNumber', 'expectedAsrGeneration', 'sourceSha256', 'mimeType', 'durationMs', 'byteLength', 'captureState', 'stopReason'];
function completeMetadata(metadata: Partial<TranscriptionMetadata> | undefined, task: TranscriptionTask, sessionId: string): metadata is TranscriptionMetadata {
  return !!metadata && Object.keys(metadata).length === metadataKeys.length && metadataKeys.every(key => Object.hasOwn(metadata, key))
    && metadata.version === 'kdl.asr.v1' && typeof metadata.instanceId === 'string' && metadata.instanceId.length > 0
    && metadata.sessionId === sessionId && metadata.draftId === task.draftId && metadata.sourceAttemptId === task.attemptId && metadata.asrJobId === task.id
    && Number.isSafeInteger(metadata.retryNumber) && metadata.retryNumber === task.retryNumber && metadata.retryNumber! >= 0
    && Number.isSafeInteger(metadata.expectedAsrGeneration) && metadata.expectedAsrGeneration === task.generation && task.generation >= 0
    && typeof metadata.sourceSha256 === 'string' && /^[a-f0-9]{64}$/.test(metadata.sourceSha256)
    && typeof metadata.mimeType === 'string' && metadata.mimeType.length > 0
    && typeof metadata.durationMs === 'number' && metadata.durationMs >= 800 && metadata.durationMs < 25000
    && Number.isSafeInteger(metadata.byteLength) && metadata.byteLength! > 0
    && metadata.captureState === 'saved-valid' && metadata.stopReason === 'user-release';
}
function checkCommand(task: Pick<TranscriptionTask, 'draftId' | 'attemptId' | 'generation'>, value: unknown, failure = false): asserts value is ObservationCommand {
  need(object(value) && value.draftId === task.draftId && value.attemptId === task.attemptId, 'TASK_COMMAND_INVALID');
  identifier(value.operationId);
  if (failure) {
    need(value.type === 'asrFailure' && value.expectedAsrGeneration === task.generation && typeof value.errorCode === 'string' && value.errorCode.length > 0, 'TASK_COMMAND_INVALID');
    return;
  }
  need(typeof value.text === 'string' && /\S/.test(value.text), 'TASK_COMMAND_INVALID');
  if (value.type === 'asrResult') need(value.expectedAsrGeneration === task.generation, 'TASK_COMMAND_INVALID');
  else need(value.type === 'manualText' && value.confirmed === true && typeof value.confirmedAudioMissing === 'boolean', 'TASK_COMMAND_INVALID');
}

/** Independent TS owner. Original task identities and domain operation receipts
 * survive navigation; an uncertain send is only reconciled, never recreated. */
export function createTranscriptionCoordinator({ data, tasks, client, sessionId, isOwner = () => true, onChange = () => {}, pollMs = 450, pollLimit = 140, canSubmit = () => true }: TranscriptionCoordinatorOptions): TranscriptionCoordinator {
  identifier(sessionId);
  let live = true, access: TranscriptionAccess | null = null, row: TranscriptionTaskRow = { sessionId, revision: 0, tasks: [] }, writeTail: Promise<void> = Promise.resolve();
  let snapshot: ObservationSnapshot | null = null, fault = false, busy = 0, message = '', started = false;
  let draining = false, drainPromise: Promise<void> | null = null, startPromise: Promise<void> | null = null;
  const running = new Map<string, Promise<void>>(), listeners = new Set<() => void>(), recoveryQueue = new Set<string>(), operations = new Set<Promise<unknown>>();
  const removeWriteBlocker = registerOriginWriteBlocker('transcription/' + sessionId, () => fault || busy || running.size || operations.size
    || row.tasks.some(task => ['responded', 'save-text-unknown', 'manual-received', 'failure-received'].includes(task.state))
    ? [{ code: fault ? 'TRANSCRIPTION_STORAGE_UNKNOWN' : 'TRANSCRIPTION_SETTLEMENT_PENDING' }] : []);
  function track<T>(work: () => Promise<T>): Promise<T> {
    const operation = Promise.resolve().then(work).finally(() => operations.delete(operation));
    operations.add(operation); void operation.catch(() => {}); return operation;
  }
  const emit = () => { if (live) { onChange(); for (const fn of listeners) fn(); } };
  const owned = () => live && isOwner();
  const find = (ref: { draftId: string; attemptId: string }) => draftList(snapshot).find(draft => draft.draftId === ref.draftId && currentAttempt(draft) === ref.attemptId);
  const current = (task: TranscriptionTask) => { const draft = find(task); return !!draft && draft.rawText === null && draft.errorHistory.length === task.generation; };
  async function readTasks(): Promise<TranscriptionTaskRow> {
    const value: unknown = await tasks.read(sessionId);
    need(object(value) && value.sessionId === sessionId && Number.isSafeInteger(value.revision) && Number(value.revision) >= 0
      && Array.isArray(value.tasks) && value.tasks.length <= 2000, 'TASK_ROW_INVALID');
    const identities = new Set<string>();
    for (const task of value.tasks as unknown[]) {
      need(object(task) && typeof task.state === 'string' && task.state.length > 0 && Number.isSafeInteger(task.generation) && Number(task.generation) >= 0, 'TASK_ROW_INVALID');
      const taskId = identifier(task.id), draftId = identifier(task.draftId), attemptId = identifier(task.attemptId);
      need(!identities.has(taskId), 'TASK_ROW_INVALID'); identities.add(taskId);
      if (task.retryNumber !== undefined) need(Number.isSafeInteger(task.retryNumber) && Number(task.retryNumber) >= 0, 'TASK_ROW_INVALID');
      if (task.grantId !== undefined) need(typeof task.grantId === 'string' && task.grantId.length > 0, 'TASK_ROW_INVALID');
      if (task.ticket !== undefined) need(typeof task.ticket === 'string' && /^[0-9a-f-]{36}$/.test(task.ticket), 'TASK_ROW_INVALID');
      if (task.metadata !== undefined) need(object(task.metadata), 'TASK_ROW_INVALID');
      for (const key of ['command', 'failureCommand']) if (task[key] !== undefined) {
        checkCommand({ draftId, attemptId, generation: Number(task.generation) }, task[key], key === 'failureCommand');
      }
      if (['responded', 'save-text-unknown', 'manual-received'].includes(task.state)) need(task.command !== undefined, 'TASK_COMMAND_INVALID');
      if (task.state === 'manual-received') need(object(task.command) && task.command.type === 'manualText', 'TASK_COMMAND_INVALID');
      if (task.state === 'responded') need(object(task.command) && task.command.type === 'asrResult', 'TASK_COMMAND_INVALID');
      if (task.state === 'failure-received') need(task.failureCommand !== undefined, 'TASK_COMMAND_INVALID');
    }
    // This proves the journal's control structure, not source eligibility or a
    // complete metadata object. Unknown fields and partial old rows survive.
    return value as unknown as TranscriptionTaskRow;
  }
  const mutate = (fn: (next: TranscriptionTaskRow) => void): Promise<void> => {
    const result = writeTail.then(async () => {
      need(owned(), 'TASK_OWNER_REQUIRED');
      for (let tries = 0; tries < 4; tries++) {
        const old = await readTasks(), next = structuredClone(old); need(owned(), 'TASK_OWNER_REQUIRED'); fn(next);
        next.revision++; if (await tasks.write(next, old.revision)) { row = next; emit(); return; }
      }
      throw new Error('TASK_REVISION_CONFLICT');
    });
    writeTail = result.catch(() => { fault = true; message = '任务保存结果待确认，请重新检查；不会重新发送音频。'; emit(); });
    return result;
  };
  // Do not mutate the caller's launch task until the transaction commits. A lost
  // transaction response freezes admission until a fresh journal read.
  const patch = async (task: TranscriptionTask, values: Partial<TranscriptionTask>) => {
    await mutate(next => { const item = next.tasks.find(item => item.id === task.id); need(item, 'TASK_NOT_FOUND'); Object.assign(item, structuredClone(values)); });
    Object.assign(task, structuredClone(values));
  };
  async function refresh() { snapshot = await data.read(sessionId); emit(); return snapshot; }
  async function execute(command: ObservationCommand | undefined) {
    need(command, 'TASK_COMMAND_REQUIRED'); need(owned(), 'TASK_OWNER_REQUIRED');
    try { return await data.execute(sessionId, command); }
    catch (error) {
      if (code(error) === 'OPERATION_ID_REUSED_WITH_DIFFERENT_INPUT') throw error;
      const receipt = await data.readOperation(sessionId, command.operationId); if (receipt) return receipt; throw error;
    }
  }
  function checkIdentity(value: unknown, task: TranscriptionTask): asserts value is Record<string, unknown> & { ticket: string; state: string } {
    const metadata = task.metadata;
    need(metadata && metadata.version === 'kdl.asr.v1' && metadata.sessionId === sessionId && metadata.draftId === task.draftId
      && metadata.sourceAttemptId === task.attemptId && metadata.asrJobId === task.id && metadata.expectedAsrGeneration === task.generation
      && typeof metadata.instanceId === 'string' && typeof metadata.sourceSha256 === 'string' && typeof metadata.retryNumber === 'number', 'ASR_IDENTITY_MISMATCH');
    need(object(value) && value.version === 'kdl.asr.v1' && value.instanceId === metadata.instanceId, 'ASR_IDENTITY_MISMATCH');
    for (const key of ['sessionId', 'draftId', 'sourceAttemptId', 'asrJobId', 'retryNumber', 'expectedAsrGeneration', 'sourceSha256'] as const) need(value[key] === metadata[key], 'ASR_IDENTITY_MISMATCH');
    if (task.ticket) need(value.ticket === task.ticket, 'ASR_IDENTITY_MISMATCH');
    need(typeof value.ticket === 'string' && /^[0-9a-f-]{36}$/.test(value.ticket), 'ASR_IDENTITY_MISMATCH');
    need(typeof value.state === 'string', 'ASR_RESPONSE_INVALID');
  }
  async function commit(task: TranscriptionTask) {
    checkCommand(task, task.command);
    await refresh();
    if (!current(task)) {
      const receipt = task.command && await data.readOperation(sessionId, task.command.operationId);
      // A receipt lookup contains the result, not the command fingerprint.
      // Replaying the same command verifies that this is its own receipt.
      if (receipt) await execute(task.command);
      await patch(task, { state: receipt ? 'completed' : 'obsolete' }); return;
    }
    try { await execute(task.command); await refresh(); await patch(task, { state: 'completed' }); }
    catch { await patch(task, { state: 'save-text-unknown' }); message = '文字保存待核对，原音和已收到的文字已保留。'; }
  }
  async function commitFailure(task: TranscriptionTask) {
    checkCommand(task, task.failureCommand, true);
    if (task.state !== 'failure-received') await patch(task, { state: 'failure-received' });
    await execute(task.failureCommand); await refresh(); await patch(task, { state: 'failed' });
  }
  async function consume(task: TranscriptionTask, job: unknown): Promise<boolean> {
    checkIdentity(job, task); await refresh();
    if (!current(task)) { await patch(task, { state: 'obsolete' }); return true; }
    const source = find(task)?.attempts.find(attempt => attempt.attemptId === task.attemptId);
    need(source?.checksum.value === task.metadata?.sourceSha256, 'ASR_IDENTITY_MISMATCH');
    if (job.state === 'succeeded') {
      need(object(job.result) && typeof job.result.text === 'string' && /\S/.test(job.result.text), 'ASR_RESPONSE_INVALID');
      const command: ObservationCommand = { type: 'asrResult', operationId: `result-${task.id}`, draftId: task.draftId,
        attemptId: task.attemptId, expectedAsrGeneration: task.generation, text: job.result.text };
      await patch(task, { state: 'responded', command }); await commit(task); return true;
    }
    if (['failed', 'cancelled'].includes(job.state)) {
      need(['not_sent', 'responded', 'unknown'].includes(String(job.outcome)), 'ASR_RESPONSE_INVALID');
      const responseError = object(job.error) && typeof job.error.code === 'string' ? job.error.code : undefined;
      if (job.outcome === 'unknown') { await patch(task, { state: 'unknown', error: responseError ?? 'RESULT_UNKNOWN' }); return true; }
      const command: ObservationCommand = { type: 'asrFailure', operationId: `failure-${task.id}`, draftId: task.draftId,
        attemptId: task.attemptId, expectedAsrGeneration: task.generation, errorCode: 'ASR_REQUEST_FAILED' };
      await patch(task, { state: 'failure-received', failureCommand: command, error: responseError ?? 'ASR_REQUEST_FAILED' });
      await commitFailure(task); return true;
    }
    if (job.state === 'reserved') { await patch(task, { state: 'unknown' }); return true; }
    need(['queued', 'validating', 'processing'].includes(job.state), 'ASR_RESPONSE_INVALID');
    await patch(task, { state: 'processing' }); return false;
  }
  async function query(task: TranscriptionTask) {
    if (!task.ticket || !task.metadata) {
      await patch(task, { state: access?.ready ? 'expired' : 'unknown' }); return;
    }
    if (access?.ready && access.instanceId !== task.metadata.instanceId) {
      if (!completeMetadata(task.metadata, task, sessionId)) { await patch(task, { state: 'expired' }); return; }
      // A new host cannot grant authority to upload an old task. Reconcile only
      // its retained opaque ticket and exact launch metadata, once per request.
      const job = await client.recover(task.ticket, task.metadata);
      if (owned() && !await consume(task, job)) await patch(task, { state: 'unknown' });
      return;
    }
    for (let tries = 0; owned() && tries < pollLimit; tries++) {
      const job = access?.ready ? await client.query(task.ticket) : await client.recover(task.ticket, task.metadata);
      if (!owned() || await consume(task, job)) return;
      await new Promise<void>(resolve => setTimeout(resolve, pollMs));
    }
    if (owned()) await patch(task, { state: 'unknown' });
  }
  const canDispatch = (task: TranscriptionTask) => !originWriteFence().frozen && !draining && !fault && owned() && !!access?.ready && task.grantId === access.grantId
    && current(task) && canSubmit(task) && (!task.metadata || completeMetadata(task.metadata, task, sessionId));
  async function send(task: TranscriptionTask) {
    if (task.ticket) { await query(task); return; }
    await refresh(); if (!canDispatch(task)) return;
    const draft = find(task), attempt = draft?.attempts.find(attempt => attempt.attemptId === task.attemptId);
    if (!goodAudio(attempt)) return;
    const saved = await data.readAttemptAudio(sessionId, task.draftId, task.attemptId);
    if (!canDispatch(task)) return;
    if (!task.metadata) {
      need(typeof saved.attempt.durationMs === 'number' && Number.isSafeInteger(task.retryNumber), 'ASR_IDENTITY_MISMATCH');
      await patch(task, { state: 'reserving', metadata: {
        version: 'kdl.asr.v1', instanceId: access!.instanceId, sessionId, draftId: task.draftId, sourceAttemptId: task.attemptId,
        asrJobId: task.id, retryNumber: task.retryNumber, expectedAsrGeneration: task.generation, sourceSha256: saved.attempt.checksum.value,
        mimeType: saved.attempt.mimeType, durationMs: saved.attempt.durationMs, byteLength: saved.bytes.byteLength,
        captureState: 'saved-valid', stopReason: 'user-release',
      } });
    }
    need(completeMetadata(task.metadata, task, sessionId), 'ASR_IDENTITY_MISMATCH');
    if (access?.instanceId !== task.metadata.instanceId) { await patch(task, { state: 'expired' }); return; }
    need(task.metadata.sourceSha256 === saved.attempt.checksum.value && task.metadata.byteLength === saved.bytes.byteLength
      && task.metadata.mimeType === saved.attempt.mimeType && task.metadata.durationMs === saved.attempt.durationMs, 'ASR_IDENTITY_MISMATCH');
    await execute({ type: 'asrProgress', operationId: `upload-${task.id}`, draftId: task.draftId,
      attemptId: task.attemptId, expectedAsrGeneration: task.generation, status: 'uploading' });
    if (!canDispatch(task)) return;
    const reserved = await client.reserve(task.metadata); checkIdentity(reserved, task);
    if (!owned()) return;
    // A possibly charged upload is impossible before this durable ticket write.
    await patch(task, { ticket: reserved.ticket, state: 'uploading' });
    if (reserved.state !== 'reserved') { if (!await consume(task, reserved)) await query(task); return; }
    if (!canDispatch(task)) return;
    const response = await client.upload(reserved.ticket, saved.bytes, saved.attempt.mimeType);
    if (!owned()) return;
    if (!await consume(task, response)) await query(task);
  }
  function run(task: TranscriptionTask, work: () => Promise<void>) {
    if (draining || fault || !owned() || running.has(task.id) || running.size >= 2) return;
    const promise = (async () => {
      try { await work(); }
      catch (error) {
        if (!owned()) return;
        // The last journal write may have committed even though its response
        // was lost. Do not overwrite that durable ticket using stale memory.
        if (fault) return;
        if (task.state === 'failure-received' && task.failureCommand) {
          message = '识别结果保存待核对，原音和原任务已保留；请先核对原操作。'; return;
        }
        const state = unknownCodes.includes(code(error)) ? 'expired' : ['eligible', 'reserving'].includes(task.state) && !task.ticket ? 'unsent' : 'unknown';
        try { await patch(task, { state, error: code(error) || 'RESULT_UNKNOWN' }); } catch { fault = true; }
      }
    })().finally(() => { running.delete(task.id); emit(); pump(); });
    running.set(task.id, promise); emit();
  }
  function pump() {
    if (draining || !owned() || !started || fault || busy || !snapshot) return;
    for (const taskId of recoveryQueue) {
      if (running.size >= 2) break;
      recoveryQueue.delete(taskId); const task = row.tasks.find(task => task.id === taskId);
      if (task) run(task, () => query(task));
    }
    for (const task of row.tasks) {
      if (running.size >= 2) break;
      if (task.state === 'eligible' && !task.ticket && canDispatch(task) && goodAudio(find(task)?.attempts.find(attempt => attempt.attemptId === task.attemptId))) run(task, () => send(task));
    }
  }
  async function observe(value: ObservationSnapshot) {
    snapshot = value;
    if (originWriteFence().frozen || draining || !owned() || !started || !access?.ready) { emit(); return; }
    const draft = value.session.activeCapture;
    if (draft?.phase === 'recording' && draft.currentAttemptId && canSubmit({ draftId: draft.draftId, attemptId: draft.currentAttemptId }) && !row.tasks.some(task => task.attemptId === draft.currentAttemptId)) {
      const attemptId = draft.currentAttemptId, grantId = access.grantId;
      await mutate(next => { if (!next.tasks.some(task => task.attemptId === attemptId)) next.tasks.push({ id: id(), draftId: draft.draftId,
        attemptId, generation: draft.errorHistory.length, retryNumber: 0, grantId, state: 'eligible' }); });
    }
    pump(); emit();
  }
  async function startCore() {
    await writeTail;
    snapshot = await data.read(sessionId); row = await readTasks();
    if (!owned() || draining) { emit(); return; }
    try { access = await client.connect(sessionId, snapshot.session.startedAt); }
    catch { access = null; message = '转写连接尚未就绪，已保存的原音不会自动上传。'; }
    if (!owned() || draining) return;
    fault = false;
    for (const task of row.tasks) {
      if (!owned()) break;
      if (task.ticket && ['eligible', 'reserving', 'unsent'].includes(task.state)) await patch(task, { state: 'unknown' });
      if (['responded', 'save-text-unknown', 'manual-received'].includes(task.state)) await commit(task);
      else if (task.failureCommand && ['failure-received', 'unknown', 'expired'].includes(task.state)) await commitFailure(task);
      else if (['uploading', 'processing'].includes(task.state)) await patch(task, { state: 'unknown' });
      else if (task.state === 'reserving') await patch(task, { state: 'unsent' });
      if (task.state === 'unsent' && access?.ready && access.grantId === task.grantId
        && (!task.metadata || completeMetadata(task.metadata, task, sessionId) && task.metadata.instanceId === access.instanceId)) await patch(task, { state: 'eligible' });
    }
    for (const task of row.tasks.filter(task => task.state === 'unknown' && task.ticket)) recoveryQueue.add(task.id);
    await refresh(); started = true;
  }
  function start(): Promise<void> {
    if (startPromise) return startPromise;
    if (draining || !owned() || busy || running.size) return Promise.resolve();
    // Single-flight recovery owns the control slot before its first await.
    started = false; recoveryQueue.clear(); busy++;
    startPromise = track(async () => {
      try { await startCore(); }
      catch (error) { fault = true; message = '任务信息无法核对，请保留原音并重新检查；不会重新提交识别。'; throw error; }
      finally { busy--; startPromise = null; emit(); pump(); }
    });
    emit();
    return startPromise;
  }
  const latest = (draftId: string) => row.tasks.filter(task => task.draftId === draftId).at(-1);
  async function stopOld(draftId: string): Promise<ObservationDraft> {
    await refresh(); const draft = draftList(snapshot).find(draft => draft.draftId === draftId); need(draft && draft.rawText === null, 'FIRST_TEXT_FROZEN');
    const task = latest(draftId);
    // A received original text already belongs to its durable command. Even a
    // direct rerecord/stop call must reconcile it before replacing that work.
    need(!task || !['responded', 'save-text-unknown', 'manual-received', 'failure-received'].includes(task.state), 'FIRST_TEXT_SAVE_PENDING');
    if (draft.selectedAttemptId && activePhases.includes(draft.phase)) await execute({ type: 'asrFailure', operationId: id(),
      draftId, attemptId: draft.selectedAttemptId, expectedAsrGeneration: draft.errorHistory.length, errorCode: 'ASR_CANCELLED_BY_USER' });
    if (task) {
      await patch(task, { state: 'obsolete' });
      if (task.ticket) { try { await client.cancel(task.ticket); } catch { /* cancellation cannot establish that billing did not occur */ } }
    }
    await refresh(); const fresh = draftList(snapshot).find(draft => draft.draftId === draftId); need(fresh, 'FIRST_TEXT_FROZEN'); return fresh;
  }
  async function retry(draftId: string, confirmedUnknown: boolean) {
    need(access?.ready, 'TRANSCRIPTION_UNAVAILABLE');
    await refresh(); const source = draftList(snapshot).find(draft => draft.draftId === draftId);
    need(canSubmit({ draftId, attemptId: currentAttempt(source) }), 'TRANSCRIPTION_UNAVAILABLE');
    const previous = latest(draftId); need(previous && !running.has(previous.id), 'TASK_BUSY');
    need(!['responded', 'save-text-unknown', 'manual-received', 'failure-received'].includes(previous.state), 'FIRST_TEXT_SAVE_PENDING');
    if (['unknown', 'expired'].includes(previous.state)) need(confirmedUnknown, 'RETRY_CONFIRMATION_REQUIRED');
    const draft = await stopOld(draftId);
    if (draft.phase === 'asr_failed_waiting_action') await execute({ type: 'retryAsr', operationId: id(), draftId, attemptId: draft.selectedAttemptId });
    await refresh(); const fresh = draftList(snapshot).find(draft => draft.draftId === draftId);
    need(fresh && activePhases.includes(fresh.phase) && fresh.selectedAttemptId, 'ASR_RETRY_NOT_AVAILABLE');
    need(canSubmit({ draftId, attemptId: fresh.selectedAttemptId }), 'TRANSCRIPTION_UNAVAILABLE');
    await mutate(next => next.tasks.push({ id: id(), draftId, attemptId: fresh.selectedAttemptId!, generation: fresh.errorHistory.length,
      grantId: access!.grantId, retryNumber: (previous.retryNumber ?? 0) + 1, state: 'eligible' }));
  }
  async function manual(draftId: string, text: string, confirmedMissing: boolean) {
    need(typeof text === 'string' && /\S/.test(text), 'MANUAL_CONFIRMATION_REQUIRED');
    await refresh(); let draft = draftList(snapshot).find(draft => draft.draftId === draftId);
    const previous = latest(draftId);
    if (previous?.command?.type === 'manualText' && ['manual-received', 'save-text-unknown'].includes(previous.state)) {
      need(previous.command.text === text, 'MANUAL_CONFIRMATION_PENDING'); await commit(previous); return;
    }
    need(!previous || !['responded', 'save-text-unknown', 'manual-received'].includes(previous.state), 'FIRST_TEXT_SAVE_PENDING');
    const attempt = draft?.attempts.find(attempt => attempt.attemptId === currentAttempt(draft));
    need(snapshot?.schemaVersion === '1.4' || (!draft?.selectedAttemptId && attempt?.audioIntegrity !== 'unplayable' && attempt?.endReason !== 'max_duration_reached'), 'MANUAL_VERSION_REQUIRED');
    need(attempt && (!['missing', 'unplayable'].includes(attempt.audioIntegrity) || confirmedMissing), 'MISSING_AUDIO_CONFIRMATION_REQUIRED');
    draft = await stopOld(draftId); const attemptId = currentAttempt(draft); need(attemptId, 'MISSING_AUDIO_CONFIRMATION_REQUIRED');
    const task: TranscriptionTask = { id: id(), draftId, attemptId, generation: draft.errorHistory.length, state: 'manual-received',
      command: { type: 'manualText', operationId: id(), draftId, attemptId, text, confirmed: true, confirmedAudioMissing: Boolean(confirmedMissing) } };
    await mutate(next => next.tasks.push(task)); await execute(task.command); await refresh(); await patch(task, { state: 'completed' });
  }
  function control<T>(work: () => Promise<T>, unavailable: string): Promise<T> {
    try { need(!originWriteFence().frozen && !draining && owned() && !busy && !fault, unavailable); }
    catch (error) { return Promise.reject(error); }
    busy++;
    const operation = track(async () => { try { return await work(); } finally { busy--; emit(); pump(); } });
    emit(); return operation;
  }
  async function confirmLocalFirstTexts() {
    need(owned() && !fault, 'TASK_OWNER_REQUIRED');
    await writeTail;
    for (const task of row.tasks.filter(task => ['responded', 'save-text-unknown', 'manual-received'].includes(task.state))) await commit(task);
    const saved = await readTasks(), operationIds: string[] = [];
    for (const task of saved.tasks.filter(task => task.command && task.state === 'completed')) {
      checkCommand(task, task.command); const command = task.command!;
      need(await data.readOperation(sessionId, command.operationId), 'FIRST_TEXT_SAVE_PENDING');
      const value = await data.read(sessionId), original = value.records.find(record => record.sourceAttemptId === task.attemptId)
        ?? draftList(value).find(draft => draft.draftId === task.draftId && currentAttempt(draft) === task.attemptId);
      need(original?.rawText === command.text, 'FIRST_TEXT_SAVE_PENDING'); operationIds.push(command.operationId);
    }
    need(!saved.tasks.some(task => ['responded', 'save-text-unknown', 'manual-received'].includes(task.state)), 'FIRST_TEXT_SAVE_PENDING');
    return { scope: 'browser-local-saved' as const, serverMaterialSaved: false as const, operationIds };
  }
  return {
    start, observe: value => track(() => observe(value)), refresh, confirmLocalFirstTexts,
    retry: (draftId, confirmed = false) => control(() => retry(draftId, confirmed), 'TRANSCRIPTION_UNAVAILABLE'),
    manual: (draftId, text, confirmed = false) => control(() => manual(draftId, text, confirmed), 'MANUAL_CONFIRMATION_REQUIRED'),
    stopOld: draftId => control(() => stopOld(draftId), 'TRANSCRIPTION_UNAVAILABLE'),
    reconnect() { if (!draining && owned() && running.size === 0 && !busy) return start(); return startPromise ?? undefined; },
    query(draftId) {
      const task = latest(draftId); if (!task || busy) return;
      run(task, () => ['responded', 'save-text-unknown', 'manual-received'].includes(task.state) ? commit(task)
        : task.failureCommand && ['failure-received', 'unknown', 'expired'].includes(task.state) ? commitFailure(task) : query(task));
    },
    get view() { return { snapshot, tasks: structuredClone(row.tasks), ready: Boolean(access?.ready), fault, busy: busy > 0, message, running: running.size, draining }; },
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    async idle() { await writeTail; await Promise.allSettled([...running.values()]); },
    drain() {
      if (drainPromise) return drainPromise;
      draining = true;
      drainPromise = (async () => {
        for (;;) {
          const tail = writeTail;
          await Promise.allSettled([tail, ...operations, ...running.values()]); await writeTail;
          if (operations.size === 0 && running.size === 0 && tail === writeTail) { await confirmLocalFirstTexts(); return; }
        }
      })();
      emit(); return drainPromise;
    },
    destroy() { live = false; listeners.clear(); access = null; removeWriteBlocker(); },
  };
}
