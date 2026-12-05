import { identifier, requireState as need } from '../data/value.mjs';

const id = () => crypto.randomUUID();
const draftList = s => [...s.session.pendingCaptures, ...(s.session.activeCapture ? [s.session.activeCapture] : [])];
const currentAttempt = d => d?.selectedAttemptId ?? d?.currentAttemptId;
const activePhases = ['queued_for_asr', 'asr_uploading', 'asr_processing'];
const unknownCodes = ['INSTANCE_CHANGED', 'JOB_UNKNOWN_OR_EXPIRED'];
const goodAudio = a => a?.storageStatus === 'saved' && a.audioIntegrity === 'complete' && a.endReason === 'released'
  && !a.fallbackReason && a.durationMs >= 800 && a.durationMs < 25000;

/** Single owner per classroom; journal-before-network, launch generation never re-read for callbacks. */
export function createTranscriptionCoordinator({ data, tasks, client, sessionId, isOwner = () => true,
  onChange = () => {}, pollMs = 450, pollLimit = 140, canSubmit = () => true }) {
  identifier(sessionId);
  let live = true, access = null, row = { sessionId, revision: 0, tasks: [] }, writeTail = Promise.resolve();
  let snapshot = null, fault = false, busy = 0, message = '', started = false;
  let draining = false, drainPromise = null;
  const running = new Map(), listeners = new Set(), recoveryQueue = new Set();
  const operations = new Set();
  const track = work => {
    const operation = Promise.resolve().then(work).finally(() => operations.delete(operation));
    operations.add(operation); operation.catch(() => {}); return operation;
  };
  const emit = () => { if (live) { onChange(); for (const fn of listeners) fn(); } };
  const owned = () => live && isOwner();
  const find = ref => draftList(snapshot).find(d => d.draftId === ref.draftId && currentAttempt(d) === ref.attemptId);
  const current = task => { const d = find(task); return d && d.rawText === null && d.errorHistory.length === task.generation; };
  const mutate = fn => {
    const result = writeTail.then(async () => {
      need(owned(), 'TASK_OWNER_REQUIRED');
      for (let tries = 0; tries < 4; tries++) {
        const old = await tasks.read(sessionId), next = structuredClone(old); fn(next);
        next.revision++; if (await tasks.write(next, old.revision)) { row = next; emit(); return; }
      }
      throw new Error('TASK_REVISION_CONFLICT');
    });
    writeTail = result.catch(() => { fault = true; message = '任务保存结果待确认，请重新检查；不会重新发送音频。'; emit(); });
    return result;
  };
  const patch = (task, values) => mutate(next => {
    const item = next.tasks.find(t => t.id === task.id); need(item, 'TASK_NOT_FOUND'); Object.assign(item, structuredClone(values)); Object.assign(task, structuredClone(values));
  });
  async function refresh() { snapshot = await data.read(sessionId); emit(); return snapshot; }
  async function execute(command) {
    need(owned(), 'TASK_OWNER_REQUIRED');
    try { return await data.execute(sessionId, command); }
    catch (error) { const receipt = await data.readOperation(sessionId, command.operationId); if (receipt) return receipt; throw error; }
  }
  function checkIdentity(job, task) {
    need(job && job.version === 'kdl.asr.v1' && job.instanceId === task.metadata.instanceId, 'ASR_IDENTITY_MISMATCH');
    for (const key of ['sessionId', 'draftId', 'sourceAttemptId', 'asrJobId', 'retryNumber', 'expectedAsrGeneration', 'sourceSha256']) need(job[key] === task.metadata[key], 'ASR_IDENTITY_MISMATCH');
    if (task.ticket) need(job.ticket === task.ticket, 'ASR_IDENTITY_MISMATCH');
    need(typeof job.ticket === 'string' && /^[0-9a-f-]{36}$/.test(job.ticket), 'ASR_IDENTITY_MISMATCH');
  }
  async function commit(task) {
    await refresh();
    if (!current(task)) {
      const receipt = task.command && await data.readOperation(sessionId, task.command.operationId);
      await patch(task, { state: receipt ? 'completed' : 'obsolete' }); return;
    }
    try {
      await execute(task.command); await refresh(); await patch(task, { state: 'completed' });
    } catch { await patch(task, { state: 'save-text-unknown' }); message = '文字保存待核对，原音和已收到的文字已保留。'; }
  }
  async function consume(task, job) {
    checkIdentity(job, task); await refresh();
    if (!current(task)) { await patch(task, { state: 'obsolete' }); return true; }
    if (job.state === 'succeeded') {
      need(typeof job.result?.text === 'string' && /\S/.test(job.result.text), 'ASR_RESPONSE_INVALID');
      const command = { type: 'asrResult', operationId: `result-${task.id}`, draftId: task.draftId,
        attemptId: task.attemptId, expectedAsrGeneration: task.generation, text: job.result.text };
      await patch(task, { state: 'responded', command }); await commit(task); return true;
    }
    if (['failed', 'cancelled'].includes(job.state)) {
      if (job.outcome === 'unknown') { await patch(task, { state: 'unknown', error: job.error?.code ?? 'RESULT_UNKNOWN' }); return true; }
      const command = { type: 'asrFailure', operationId: `failure-${task.id}`, draftId: task.draftId,
        attemptId: task.attemptId, expectedAsrGeneration: task.generation, errorCode: 'ASR_REQUEST_FAILED' };
      // Durable failure command reconciles a crash between ledger and task updates.
      await patch(task, { state: 'failure-received', failureCommand: command, error: job.error?.code ?? 'ASR_REQUEST_FAILED' });
      await execute(command); await refresh(); await patch(task, { state: 'failed' }); return true;
    }
    if (job.state === 'reserved') { await patch(task, { state: 'unknown' }); return true; }
    need(['queued', 'validating', 'processing'].includes(job.state), 'ASR_RESPONSE_INVALID');
    await patch(task, { state: 'processing' }); return false;
  }
  async function query(task) {
    if (!task.ticket || !task.metadata || (access?.ready && access.instanceId !== task.metadata.instanceId)) {
      await patch(task, { state: access?.ready ? 'expired' : 'unknown' }); return;
    }
    for (let tries = 0; owned() && tries < pollLimit; tries++) {
      const job = access?.ready ? await client.query(task.ticket) : await client.recover(task.ticket, task.metadata);
      if (!owned() || await consume(task, job)) return;
      await new Promise(resolve => setTimeout(resolve, pollMs));
    }
    if (owned()) await patch(task, { state: 'unknown' });
  }
  async function send(task) {
    await refresh(); if (!current(task) || !access?.ready || task.grantId !== access.grantId || !canSubmit(task)) return;
    const d = find(task), a = d.attempts.find(a => a.attemptId === task.attemptId);
    if (!goodAudio(a)) return;
    const saved = await data.readAttemptAudio(sessionId, task.draftId, task.attemptId);
    if (!owned() || !canSubmit(task)) return;
    if (!task.metadata) await patch(task, { state: 'reserving', metadata: {
      version: 'kdl.asr.v1', instanceId: access.instanceId, sessionId, draftId: task.draftId,
      sourceAttemptId: task.attemptId, asrJobId: task.id, retryNumber: task.retryNumber,
      expectedAsrGeneration: task.generation, sourceSha256: saved.attempt.checksum.value,
      mimeType: saved.attempt.mimeType, durationMs: saved.attempt.durationMs, byteLength: saved.bytes.byteLength,
      captureState: 'saved-valid', stopReason: 'user-release',
    } });
    if (access.instanceId !== task.metadata.instanceId) { await patch(task, { state: 'expired' }); return; }
    await execute({ type: 'asrProgress', operationId: `upload-${task.id}`, draftId: task.draftId,
      attemptId: task.attemptId, expectedAsrGeneration: task.generation, status: 'uploading' });
    if (!canSubmit(task)) return;
    const reserved = await client.reserve(task.metadata); checkIdentity(reserved, task);
    if (!owned()) return;
    // Never send bytes until ticket + send intent have completed a durable transaction.
    await patch(task, { ticket: reserved.ticket, state: 'uploading' });
    if (reserved.state !== 'reserved') { if (!await consume(task, reserved)) await query(task); return; }
    if (!owned() || !canSubmit(task)) return;
    const response = await client.upload(task.ticket, saved.bytes, saved.attempt.mimeType);
    if (!owned()) return;
    if (!await consume(task, response)) await query(task);
  }
  function run(task, work) {
    if (draining || !owned() || running.has(task.id) || running.size >= 2) return;
    const promise = (async () => {
      try { await work(); }
      catch (error) {
        if (!owned()) return;
        const state = unknownCodes.includes(error.code) ? 'expired' : ['eligible', 'reserving'].includes(task.state) && !task.ticket ? 'unsent' : 'unknown';
        try { await patch(task, { state, error: error.code ?? 'RESULT_UNKNOWN' }); }
        catch { fault = true; }
      }
    })().finally(() => { running.delete(task.id); emit(); pump(); });
    running.set(task.id, promise); emit();
  }
  function pump() {
    if (draining || !owned() || !started || fault || busy || !snapshot) return;
    for (const taskId of recoveryQueue) {
      if (running.size >= 2) break;
      recoveryQueue.delete(taskId); const task = row.tasks.find(t => t.id === taskId);
      if (task) run(task, () => query(task));
    }
    for (const task of row.tasks) {
      if (running.size >= 2) break;
      if (access?.ready && task.state === 'eligible' && canSubmit(task) && current(task) && goodAudio(find(task)?.attempts.find(a => a.attemptId === task.attemptId)) && task.grantId === access.grantId) run(task, () => send(task));
    }
  }
  async function observe(value) {
    snapshot = value;
    if (draining || !owned() || !started || !access?.ready) { emit(); return; }
    const d = value.session.activeCapture;
    // Only attempts observed recording in this explicitly connected session get auto-send eligibility.
    if (d?.phase === 'recording' && canSubmit({ draftId: d.draftId, attemptId: d.currentAttemptId }) && !row.tasks.some(t => t.attemptId === d.currentAttemptId)) {
      await mutate(next => { if (!next.tasks.some(t => t.attemptId === d.currentAttemptId)) next.tasks.push({ id: id(), draftId: d.draftId,
        attemptId: d.currentAttemptId, generation: d.errorHistory.length, retryNumber: 0, grantId: access.grantId, state: 'eligible' }); });
    }
    pump(); emit();
  }
  async function start() {
    if (draining) return;
    await writeTail;
    snapshot = await data.read(sessionId); row = await tasks.read(sessionId);
    if (!owned()) { emit(); return; }
    try { access = await client.connect(sessionId, snapshot.session.startedAt); }
    catch { access = null; message = '转写连接尚未就绪，已保存的原音不会自动上传。'; }
    started = true; fault = false;
    // Query existing work; no recovered unknown send is converted into a new paid request.
    for (const task of row.tasks) {
      if (!owned()) break;
      if (['responded', 'save-text-unknown', 'manual-received'].includes(task.state)) await commit(task);
      else if (task.state === 'failure-received') { await execute(task.failureCommand); await refresh(); await patch(task, { state: 'failed' }); }
      else if (['uploading', 'processing'].includes(task.state)) await patch(task, { state: 'unknown' });
      else if (task.state === 'reserving') await patch(task, { state: 'unsent' });
      if (task.state === 'unsent' && access?.ready && access.grantId === task.grantId && (!task.metadata || task.metadata.instanceId === access.instanceId)) await patch(task, { state: 'eligible' });
    }
    for (const task of row.tasks.filter(t => t.state === 'unknown' && t.ticket)) recoveryQueue.add(task.id);
    await refresh(); pump(); emit();
  }
  const latest = draftId => row.tasks.filter(t => t.draftId === draftId).at(-1);
  async function stopOld(draftId) {
    await refresh(); const d = draftList(snapshot).find(d => d.draftId === draftId); need(d && d.rawText === null, 'FIRST_TEXT_FROZEN');
    const task = latest(draftId);
    if (d.selectedAttemptId && activePhases.includes(d.phase)) await execute({ type: 'asrFailure', operationId: id(),
      draftId, attemptId: d.selectedAttemptId, expectedAsrGeneration: d.errorHistory.length, errorCode: 'ASR_CANCELLED_BY_USER' });
    if (task) {
      await patch(task, { state: 'obsolete' });
      if (task.ticket) { try { await client.cancel(task.ticket); } catch { /* cancellation cannot erase possible billing */ } }
    }
    await refresh(); return draftList(snapshot).find(d => d.draftId === draftId);
  }
  async function retry(draftId, confirmedUnknown = false) {
    need(!draining && owned() && !busy && access?.ready, 'TRANSCRIPTION_UNAVAILABLE');
    await refresh(); const source = draftList(snapshot).find(d => d.draftId === draftId);
    need(canSubmit({ draftId, attemptId: currentAttempt(source) }), 'TRANSCRIPTION_UNAVAILABLE');
    const previous = latest(draftId); need(previous && !running.has(previous.id), 'TASK_BUSY');
    if (['unknown', 'expired'].includes(previous.state)) need(confirmedUnknown, 'RETRY_CONFIRMATION_REQUIRED');
    busy++; emit();
    try {
      const d = await stopOld(draftId);
      if (d.phase === 'asr_failed_waiting_action') await execute({ type: 'retryAsr', operationId: id(), draftId, attemptId: d.selectedAttemptId });
      await refresh(); const fresh = draftList(snapshot).find(d => d.draftId === draftId);
      need(activePhases.includes(fresh.phase), 'ASR_RETRY_NOT_AVAILABLE');
      need(canSubmit({ draftId, attemptId: fresh.selectedAttemptId }), 'TRANSCRIPTION_UNAVAILABLE');
      await mutate(next => next.tasks.push({ id: id(), draftId, attemptId: fresh.selectedAttemptId, generation: fresh.errorHistory.length,
        grantId: access.grantId, retryNumber: previous.retryNumber + 1, state: 'eligible' }));
    } finally { busy--; emit(); pump(); }
  }
  async function manual(draftId, text, confirmedMissing) {
    need(!draining && owned() && !busy && typeof text === 'string' && /\S/.test(text), 'MANUAL_CONFIRMATION_REQUIRED');
    await refresh(); let d = draftList(snapshot).find(d => d.draftId === draftId);
    const previous = latest(draftId);
    if (previous?.command?.type === 'manualText' && ['manual-received','save-text-unknown'].includes(previous.state)) {
      need(previous.command.text === text, 'MANUAL_CONFIRMATION_PENDING'); await commit(previous); return;
    }
    const a = d?.attempts.find(a => a.attemptId === currentAttempt(d));
    need(snapshot.schemaVersion === '1.4' || (!d?.selectedAttemptId && a?.audioIntegrity !== 'unplayable' && a?.endReason !== 'max_duration_reached'), 'MANUAL_VERSION_REQUIRED');
    need(a && (!['missing', 'unplayable'].includes(a.audioIntegrity) || confirmedMissing), 'MISSING_AUDIO_CONFIRMATION_REQUIRED');
    busy++; emit();
    try {
      d = await stopOld(draftId);
      // Journal the exact manual command before executing. Closing or repeating never changes it.
      const task = { id: id(), draftId, attemptId: currentAttempt(d), generation: d.errorHistory.length, state: 'manual-received',
        command: { type: 'manualText', operationId: id(), draftId, attemptId: currentAttempt(d), text, confirmed: true, confirmedAudioMissing: Boolean(confirmedMissing) } };
      await mutate(next => next.tasks.push(task)); await execute(task.command); await refresh(); await patch(task, { state: 'completed' });
    } finally { busy--; emit(); }
  }
  return {
    start: () => track(start), observe: value => track(() => observe(value)), refresh,
    retry: (draftId, confirmed) => track(() => retry(draftId, confirmed)),
    manual: (draftId, text, confirmed) => track(() => manual(draftId, text, confirmed)),
    stopOld(draftId) { need(!draining, 'TRANSCRIPTION_UNAVAILABLE'); return track(() => stopOld(draftId)); },
    reconnect() { if (!draining && owned() && running.size === 0 && !busy) return track(start); },
    query(draftId) { const task = latest(draftId); if (task) run(task, () => ['responded','save-text-unknown','manual-received'].includes(task.state) ? commit(task) : query(task)); },
    get view() { return { snapshot, tasks: structuredClone(row.tasks), ready: Boolean(access?.ready), fault, busy: busy > 0, message, running: running.size, draining }; },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    async idle() { await writeTail; await Promise.allSettled([...running.values()]); },
    drain() {
      if (drainPromise) return drainPromise;
      // Stop admission synchronously, before awaiting any current write or
      // capture. Existing dispatched work keeps ownership through persistence.
      draining = true;
      drainPromise = (async () => {
        for (;;) {
          const tail = writeTail;
          await Promise.allSettled([tail, ...operations, ...running.values()]);
          await writeTail;
          if (operations.size === 0 && running.size === 0 && tail === writeTail) return;
        }
      })();
      emit(); return drainPromise;
    },
    destroy() { live = false; listeners.clear(); access = null; },
  };
}
