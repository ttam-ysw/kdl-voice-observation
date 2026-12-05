import { element } from './components.js';
import { createFusionWorkspace } from './fusion-workspace.js';
import { createFusionLiveController } from './fusion-live-controller.js';
import { openFusionClassSettings } from './fusion-class-settings.js';
import { createFusionDialog } from './fusion-motion.js';
import { action } from './m021-dialog.js';
import { openFusionPortalStore } from './fusion-portal-store.js';
import { openTranscriptionServices } from './local-transcription-service.js';
import { createPreparedMicrophone } from '../recording/prepared-microphone.mjs';
import { openObservationStore } from '../data/indexeddb-store.mjs';
import { createAudioExportService } from '../data/audio-export.mjs';
import { createExportConfirmationService } from '../data/export-confirmation.mjs';
import { createAudioCleanupService } from '../data/audio-cleanup.mjs';
import { openFusionStore } from '../fusion/derived-store.mjs';
import { digest } from '../data/value.mjs';
import { createOnlineMaterialSync } from './online-material-sync.js';
import { createOnlineInterviewSync, interviewSyncPending } from './online-interviews.js';
import { openInterviewStore } from '../storage/interview-store.mjs';
import { createInterviewRecorder } from './interview-recorder.js';
import { createOnlineGuidance } from './online-guidance.js';

// The shared classroom owns membership and assignments. Original recordings
// still use the established local, recoverable capture pipeline. No private
// analysis class is silently substituted for a shared online classroom.
export function createOnlineObservationBridge({ mount, onState = () => {}, recordingServices = {}, createObservationWorkspace, createInterviewCapture }) {
  const { openRuntime = () => openTranscriptionServices().get(), openStore = openObservationStore,
    createMicrophone = createPreparedMicrophone, createCaptureController, createTranscriptionCoordinator, createTranscriptionClient, openInterviewStore: interviewStoreFactory = openInterviewStore, createInterviewRecorder: interviewRecorderFactory = createInterviewRecorder, bindAudio, playAudio, releaseAudio, stopAudio, acquireSound,
    openPortalStore = openFusionPortalStore, openDerivedStore = openFusionStore,
    createAudioExportService: audioExports = createAudioExportService, createExportConfirmationService: confirmations = createExportConfirmationService,
    createAudioCleanupService: audioCleanup = createAudioCleanupService, createExportController,
    createOnlineMaterialSync: materialSyncFactory = createOnlineMaterialSync, createOnlineInterviewSync: interviewSyncFactory = createOnlineInterviewSync,
    interviewSyncPending: interviewPendingFactory = interviewSyncPending, createFusionSync,
    createClassroomController = createFusionLiveController, createGuidanceCommands, createReviewWorkbook, durableCommands = false } = recordingServices;
  let active = null, opening = false;
  const draining = new Map();
  const savedSyncs = new Map();
  const deviceKey = 'kdl-online-device-id';
  let deviceId;
  // A late drain may finish for its original actor, but must never borrow a
  // replacement login's CSRF token or fill a replacement screen's state.
  function scopedControls(controls, member) {
    const token = controls.getCsrfToken(), role = member.role;
    let invalidated = false;
    const isCurrent = () => {
      if (controls.isCurrent?.() === false || controls.getMember()?.id !== member.id
        || controls.getMember()?.role !== role || controls.getCsrfToken() !== token) invalidated = true;
      return !invalidated;
    };
    const requireCurrent = () => { if (!isCurrent()) throw Object.assign(Error('原账号连接已变化，本机待传材料保留。'), { code: 'SYNC_SCOPE_CHANGED' }); };
    const guarded = fn => async (...args) => { requireCurrent(); const value = await fn(...args); requireCurrent(); return value; };
    return { ...controls, isCurrent, command: guarded(controls.command), getClass: guarded(controls.getClass), refresh: guarded(controls.refresh),
      onReturn: guarded(controls.onReturn), onBeforeReturn() { requireCurrent(); controls.onBeforeReturn?.(); }, getCsrfToken() {
      requireCurrent();
      return token;
    } };
  }
  async function syncSavedInterviews(classId, memberId, localSessionId, controls) {
    const savedInterviews = await interviewStoreFactory({ scope: 'online:' + classId + ':' + memberId });
    let synced = 0, pending = 0, error = '';
    try {
      for (let session of await savedInterviews.list()) {
        if (!session.onlineSync?.deviceId || !Object.keys(session.onlineSync.operations || {}).length) continue;
        const sync = interviewSyncFactory({ classId, memberId, localSessionId, deviceId: session.onlineSync.deviceId, getCsrfToken: controls.getCsrfToken, isCurrent: controls.isCurrent });
        try {
          if (!active) {
            const recovery = interviewRecorderFactory({ store: savedInterviews, sessionId: session.id });
            try { const state = await recovery.recover(); if (state.canRetrySave || state.pendingCount || state.error === 'INTERVIEW_LOCKS_UNAVAILABLE') throw Error('本机仍有原音或保存状态待核对，请回到原访谈重试保存。'); session = await savedInterviews.get(session.id); } finally { await recovery.dispose(); }
          }
          await sync.afterRecord(session, savedInterviews); synced++;
        }
        catch (failure) { pending++; error = failure.message; }
        finally { sync.stop(); }
      }
      return { interviewSyncedCount: synced, interviewPendingCount: pending, ...(error ? { error: '访谈补传：' + error } : {}) };
    } finally { savedInterviews.close(); }
  }

  async function open(initial, controls) {
    if (active) throw Error('请先暂时退出当前个人观察。');
    const openingResources = [];
    try {
    deviceId ??= localStorage.getItem(deviceKey) || 'device-' + crypto.randomUUID();
    localStorage.setItem(deviceKey, deviceId);
    const account = controls.getMember(), classId = initial.id;
    if (!account) throw Error('请重新进入在线课堂。');
    controls = scopedControls(controls, account);
    let classroom = initial, own = () => classroom.members.find(item => item.memberId === account.id);
    if (!own()) throw Error('请先加入本课。');
    const mine = () => classroom.assignments.filter(item => item.memberId === account.id).map(item => item.studentId);
    const initialAssignments = mine().sort().join(',');
    const assignmentsChanged = () => mine().sort().join(',') !== initialAssignments;
    const completed = () => own()?.observation.state === 'completed';
    const readOnly = () => completed() || !mine().length;
    if (!mine().length && !own()?.observation.startedAt && !completed()) throw Error('请先领取观察对象。');
    const suffix = (await digest(new TextEncoder().encode(classId + ':' + account.id))).value.slice(0, 32);
    const sessionId = 'online-' + suffix;
    // A prior screen may still be committing an already submitted ASR result.
    // Do not open a second owner of that local session until it has released it.
    if (draining.has(sessionId)) await draining.get(sessionId);
    const metadata = await openPortalStore('online:' + classId + ':' + account.id);
    openingResources.push(() => metadata.close());
    let saved = await metadata.read();
    const localInfo = { classId, sessionId, memberId: account.id, students: structuredClone(classroom.students),
      rosterVersion: classroom.rosterVersion ?? null };
    if (!saved.online) { saved.online = localInfo; await metadata.save(saved); }
    const runtime = await openRuntime();
    const store = await openStore();
    openingResources.push(() => store.close());
    const derived = await openDerivedStore();
    openingResources.push(() => derived.close());
    const microphone = createMicrophone();
    openingResources.push(() => microphone.release());
    const observationTarget = '在线课堂：' + classroom.title;
    let existing;
    try { existing = await runtime.data.readMetadata(sessionId); }
    catch (error) { if (error.code !== 'SESSION_NOT_FOUND') throw error; }
    if (!existing && readOnly()) {
      throw Error('这台设备尚未保存本课记录，请在原采集设备查看。');
    }
    if (!existing) await runtime.data.create(sessionId, { observer: account.displayName, observationTarget }, sessionId + '-create');
    if ((await runtime.data.readMetadata(sessionId)).session.sessionStatus === 'not_started')
      await runtime.data.execute(sessionId, { type: 'start', operationId: sessionId + '-start' });
    const selected = classroom.students.filter(student => mine().includes(student.id));
    const controller = await createClassroomController({
      classroom: { id: sessionId, title: classroom.title, observer: account.displayName,
        selected: selected.map(student => student.name), observationTarget,
        subjects: classroom.students.map(student => ({ id: student.id, name: student.name, number: student.number })),
        unsyncedNotice: '原音与首次文字分别保存；同课共享状态见上方。' },
      runtime, microphone, derived, api: {}, createCaptureController, createTranscriptionCoordinator, createTranscriptionClient,
      captureScope: { ownerId: account.id, classId, sessionId },
      createExportController, createSync: createFusionSync, isCurrent: controls.isCurrent,
      exportServices: { ledger: runtime.ledgerExports, audio: audioExports(store),
        confirm: confirmations(store), cleanup: audioCleanup(store) },
      async endSession() {
        if (!completed()) return false;
        if ((await runtime.data.readMetadata(sessionId)).session.sessionStatus !== 'ended')
          await runtime.data.execute(sessionId, { type: 'end', operationId: sessionId + '-end' });
        return true;
      },
    });
    openingResources.push(() => controller.destroy());
    const frame = element('section', { className: 'online-observation-screen', testId: 'online-observation' });
    const notice = element('p', { className: 'fusion-demo-notice', role: 'status', testId: 'online-observation-status' });
    const recovery = element('button', { type: 'button', className: 'online-button', testId: 'online-capture-recover', text: '核对录音状态' });
    recovery.hidden = true;
    const statusRegion = element('div', { className: 'online-observation-state' });
    const syncBar = element('div', { className: 'online-material-sync' });
    const syncDetails = element('details', { className: 'online-capture-sharing', testId: 'online-capture-sharing' });
    const syncSummary = element('summary', { text: '共享状态待核对' });
    const syncStatus = element('p', { role: 'status', testId: 'online-material-sync-status', text: '正在核对本机待同步材料…' });
    const syncRetry = element('button', { type: 'button', className: 'online-button', testId: 'online-material-sync-retry', text: '补传' });
    const interviewSyncStatus = element('p', { role: 'status', text: '访谈共享状态待核对。' });
    syncDetails.append(syncSummary, syncStatus, interviewSyncStatus); syncBar.append(syncDetails, syncRetry);
    let shortSharing = { known: false }, interviewPendingCount = null, syncError = '', disposed = false;
    function renderSharing() {
      if (disposed || controls.isCurrent?.() === false) return;
      const state = shortSharing;
      onState({ classId, sharing: state });
      const needsRetry = !!syncError || !state.known || !!state.error || state.pendingCount > 0 || interviewPendingCount > 0;
      const retryHost = needsRetry ? syncBar : syncDetails;
      if (syncRetry.parentElement !== retryHost) {
        const focused = document.activeElement === syncRetry;
        syncDetails.open = false; retryHost.append(syncRetry);
        if (focused) syncSummary.focus();
      }
      syncRetry.textContent = needsRetry ? '补传' : '重新核对与补传';
      syncBar.dataset.attention = String(needsRetry || state.awaitingLocalCount > 0);
      syncSummary.textContent = syncError ? '共享未完成 · 本机材料保留'
        : !state.known ? '采集共享状态待核对'
        : state.error ? '共享未完成 · 本机材料保留'
          : state.pendingCount > 0 || interviewPendingCount > 0 ? `待共享：${state.pendingCount || 0} 份采集、${interviewPendingCount ?? '未知'} 次访谈`
            : state.awaitingLocalCount > 0 ? '有采集待本机保存核对'
              : `已共享 ${state.syncedCount} 份采集` + (state.waitingTranscriptCount ? ` · ${state.waitingTranscriptCount} 份首次文字待补` : '')
                + (interviewPendingCount === null ? ' · 访谈待核对' : ' · 访谈已核对');
    }
    const syncMetadata = await openPortalStore('online:' + classId + ':' + account.id);
    openingResources.push(() => syncMetadata.close());
    const sharedSync = materialSyncFactory({ classId, memberId: account.id, sessionId, deviceId, runtime,
      getCsrfToken: controls.getCsrfToken, isCurrent: controls.isCurrent, readContexts: async () => (await syncMetadata.read()).captureContexts ?? [],
      onChange(state) {
        if (disposed || controls.isCurrent?.() === false) return;
        shortSharing = state;
        syncStatus.textContent = !state.known ? '待同步数量尚未核对，本机原音保持保存。'
          : state.error ? `本机材料已保留，${state.pendingCount ?? '未知'} 份待同步。${state.error}`
            : `已共享 ${state.syncedCount} 份采集，${state.pendingCount} 份待同步；${state.waitingTranscriptCount} 份首次文字待补。`
              + (state.awaitingLocalCount ? `${state.awaitingLocalCount} 份仍待本机保存核对。` : '');
        renderSharing();
      } });
    openingResources.push(() => sharedSync.stop());
    const interviewSync = interviewSyncFactory({ classId, memberId: account.id, deviceId, localSessionId: sessionId, getCsrfToken: controls.getCsrfToken, isCurrent: controls.isCurrent });
    const leaseKey = 'kdl-online-capture:' + classId + ':' + account.id;
    let lease = JSON.parse(localStorage.getItem(leaseKey) || 'null'), captureBusy = false, leaving = false, lastError = '', captureGeneration = 0;
    let workspace, guidance, poller, dialog, syncTimer, stopSyncSubscription, pollBusy = false, reservation = null, releasing = null;
    const scheduleSync = () => {
      if (disposed || captureBusy) return;
      clearTimeout(syncTimer); syncTimer = setTimeout(() => { void sharedSync.flush().then(() => guidance?.refresh()).catch(() => {}); }, 500);
    };
    const saveLease = value => {
      if (value) localStorage.setItem(leaseKey, JSON.stringify(value));
      else if (JSON.parse(localStorage.getItem(leaseKey) || 'null')?.captureId === lease?.captureId) localStorage.removeItem(leaseKey);
      lease = value;
    };
    function showStatus() {
      if (disposed || controls.isCurrent?.() === false) return;
      onState({ classId, recording: captureBusy });
      guidance?.render();
      frame.dataset.classState = classroom.status; frame.dataset.readOnly = String(readOnly());
      notice.textContent = lastError || syncError || (controller.observation.snapshot().captureOwned === false ? '当前个人观察正在另一页面处理。返回课堂不会暂停那个页面。'
        : assignmentsChanged() ? '观察分工已变化，请暂时退出后重新进入，核对最新观察对象。' : readOnly() ? (completed() ? '本次个人观察已完成，可查看本机材料。' : '观察对象已全部交接，可查看本机已有材料。')
        : classroom.status === 'open' ? '在线课堂 · 返回时只暂停自己的观察。'
          : '管理员已发出结束提醒，你仍可继续记录，完成后再退出。');
      notice.hidden = !lastError && !syncError && controller.observation.snapshot().captureOwned !== false && !assignmentsChanged() && !readOnly() && classroom.status === 'open';
      recovery.hidden = !lease || captureBusy;
      if (captureBusy) syncDetails.open = false;
    }
    async function refreshClass() {
      classroom = await controls.getClass(classId);
      if (!classroom || !own()) throw Error('本课成员状态已变化，请返回课堂核对。');
      showStatus(); workspace?.refreshInterview(); return classroom;
    }
    async function report() {
      const snapshot = controller.observation.snapshot();
      if (snapshot.captureOwned === false) return;
      const sharing = sharedSync.snapshot();
      const inventory = await interviewStoreFactory({ scope: 'online:' + classId + ':' + account.id });
      let interviewPending;
      try { interviewPending = (await Promise.all((await inventory.list()).map(interviewPendingFactory))).filter(Boolean).length; }
      finally { inventory.close(); }
      interviewSyncStatus.textContent = interviewPending ? `${interviewPending} 次访谈仍有内容待共享，本机原音保留。` : '本机访谈共享已核对。';
      interviewPendingCount = interviewPending; renderSharing();
      await controls.command('reportPresence', { classId, deviceId, recording: captureBusy,
        pendingProcessing: snapshot.pending.length, ...(sharing.known && Number.isInteger(sharing.pendingCount) ? { pendingUploads: sharing.pendingCount + interviewPending } : {}) });
    }
    async function finishReservation({ explicit = false } = {}) {
      await reservation?.catch(() => {});
      if (!lease) return;
      const current = await refreshClass();
      let known = current.captureLeases.find(item => item.captureId === lease.captureId && item.deviceId === deviceId);
      if (!known && lease.state !== 'rejected') {
        // Absence in one read cannot prove that an interrupted admission never
        // committed. Recovery must not create/replay permission to start a mic.
        if (durableCommands) throw Object.assign(Error('上次录音准入结果仍待核对，本次未重新开始录音；请稍后再次读取状态。'), { code: 'CAPTURE_ADMISSION_UNKNOWN', uncertain: true });
        // Separate rollback entry keeps its original receipt lookup semantics.
        known = await controls.command('beginCapture', { classId, deviceId, captureId: lease.captureId, studentIds: lease.studentIds }, { operationId: lease.beginOperationId });
        await refreshClass();
      }
      if (known?.active) {
        if (durableCommands && lease.finishRejected) {
          if (!explicit) throw Object.assign(Error('上次录音收尾已被拒绝，请点击“核对录音状态”后再结束原占用。'), { code: 'CAPTURE_FINISH_REFUSED', uncertain: false });
          // Only an explicit new action after a current lease read may replace a
          // definitively rejected request. Unknown requests keep their old ID.
          saveLease({ ...lease, finishOperationId: crypto.randomUUID(), finishRejected: false });
        }
        try { await controls.command('finishCapture', { classId, deviceId, captureId: lease.captureId }, { operationId: lease.finishOperationId }); }
        catch (error) {
          if (durableCommands && error.dispatched === true && error.uncertain === false) saveLease({ ...lease, finishRejected: true });
          throw error;
        }
      }
      saveLease(null); lastError = ''; showStatus();
    }
    function releaseLease(options) {
      if (!releasing) releasing = finishReservation(options).finally(() => { releasing = null; });
      return releasing;
    }
    async function afterCapture(operation) {
      try {
        await operation(); captureBusy = false;
        await releaseLease(); await report().catch(() => {});
      } catch (error) { captureBusy = false; lastError = error.message; showStatus(); throw error; }
      finally { scheduleSync(); }
    }
    const capture = controller.observation.capture;
    const wrappedCapture = {
      ...capture,
      async prepare() { if (readOnly()) throw Error(completed() ? '本次个人观察已完成。' : '观察对象已全部交接，当前仅可查看已有材料。'); return capture.prepare(); },
      async begin() {
        if (captureBusy) throw Error('当前已有录音。');
        const generation = ++captureGeneration;
        await refreshClass();
        if (generation !== captureGeneration) throw Error('本次录音已取消。');
        if (controller.observation.snapshot().captureOwned === false) throw Error('当前个人观察正在另一页面处理，请回到原页面。');
        lease = JSON.parse(localStorage.getItem(leaseKey) || 'null');
        if (readOnly() || own().observation.state !== 'observing') throw Error('请返回课堂点击 GO 继续观察。');
        if (assignmentsChanged()) throw Error('观察分工已变化，请暂时退出后重新进入，核对最新观察对象。');
        if (lease) throw Error('上一次录音状态尚未核对，请先点击“核对录音状态”。');
        const studentIds = mine(); if (!studentIds.length) throw Error('观察对象已交接，请返回课堂核对分工。');
        const pending = { captureId: 'capture-' + crypto.randomUUID(), beginOperationId: crypto.randomUUID(),
          finishOperationId: crypto.randomUUID(), studentIds, deviceId, state: 'requesting' };
        saveLease(pending);
        try {
          reservation = controls.command('beginCapture', { classId, deviceId, captureId: pending.captureId, studentIds }, { operationId: pending.beginOperationId });
          await reservation;
          reservation = null;
          saveLease({ ...pending, state: 'reserved' });
          if (generation !== captureGeneration) { await releaseLease(); throw Error('本次录音已取消。'); }
          captureBusy = true; showStatus();
          const token = await capture.begin();
          // Stable classroom/person/assignment context is additional provenance,
          // never a rewrite of the local ledger or first transcription.
          const source = await runtime.data.readMetadata(sessionId);
          saved = await metadata.read();
          saved.captureContexts ??= [];
          saved.captureContexts.push({ ...pending, at: new Date().toISOString(),
            sourceCapture: structuredClone(source.session.activeCapture ?? null) });
          await metadata.save(saved);
          return token;
        } catch (error) {
          reservation = null;
          if (lease?.state === 'requesting' && !error.uncertain) saveLease({ ...lease, state: 'rejected' });
          if (captureBusy) { await Promise.resolve(capture.interrupt()).catch(() => {}); captureBusy = false; }
          lastError = error.message; showStatus(); throw error;
        }
      },
      async finish(...args) {
        return afterCapture(() => capture.finish(...args));
      },
      async cancel(...args) {
        captureGeneration++;
        return afterCapture(() => capture.cancel(...args));
      },
      async interrupt(...args) {
        captureGeneration++;
        if (disposed) return capture.interrupt(...args);
        return afterCapture(async () => { await capture.interrupt(...args); await controller.exportController.idle(); });
      },
    };
    const observed = controller.observation;
    const onlineSnapshot = value => ({ ...value,
      // ASR readiness and shared-source transport are independent in an online class.
      message: value.message === '转写连接尚未就绪，已保存的原音不会自动上传。'
        ? '转写连接尚未就绪，可手动输入文字；共享状态见上方。' : value.message,
      recordingBlocked: readOnly() || value.recordingBlocked,
      preparationBlocked: readOnly() || value.preparationBlocked });
    const onlineObservation = { ...observed, capture: wrappedCapture,
      snapshot: () => onlineSnapshot(observed.snapshot()),
      subscribe: callback => observed.subscribe(value => callback(onlineSnapshot(value))),
    };
    const onlineController = { ...controller, observation: onlineObservation, updateGuidance: undefined };
    function dispose() {
      if (disposed) return; disposed = true;
      const captureStopped = Promise.resolve(capture.interrupt()).catch(() => {});
      clearInterval(poller); guidance?.destroy(); interviewSync.stop(); dialog?.destroy(); workspace?.destroy();
      clearTimeout(syncTimer); stopSyncSubscription?.(); window.removeEventListener('online', scheduleSync);
      // Leaving the screen must not discard the result of an already submitted
      // transcription. Drain current work; this never retries a failed request.
      const drain = captureStopped.then(() => controller.exportController.drain()).finally(() => {
        controller.destroy(); microphone.release(); store.close(); derived.close(); if (draining.get(sessionId) === drain) draining.delete(sessionId);
      });
      draining.set(sessionId, drain);
      void drain.catch(() => {}).then(() => sharedSync.flush()).catch(() => {}).finally(() => { sharedSync.stop(); syncMetadata.close(); });
      metadata.close(); frame.remove(); if (active?.frame === frame) { active = null; onState(null); }
    }
    async function leave(complete = false) {
      if (leaving || captureBusy || !workspace.canReset()) return;
      leaving = true;
      try {
        const local = controller.observation.snapshot();
        if (local.sourceRecoveryNeeded || local.preparationBlocked)
          throw Error('原音保存或修改结果尚未核对。请留在此页完成卡片上的核对或重试，再暂时退出。');
        if (local.captureOwned === false) { controls.onBeforeReturn?.(); dispose(); await controls.onReturn(); return; }
        await releaseLease(); await refreshClass();
        if (!readOnly()) await controls.command('observationAction', { classId, action: complete ? 'complete' : 'pause' });
        controls.onBeforeReturn?.(); dispose(); await controls.onReturn();
      } catch (error) { lastError = error.message; showStatus(); }
      finally { leaving = false; }
    }
    function finish(trigger) {
      if (readOnly()) { void leave(); return; }
      workspace.recorder.setLocked(true);
      dialog = createFusionDialog({ shell: frame, trigger, title: '完成本次个人观察',
        onClose() { dialog = null; workspace.recorder.setLocked(readOnly()); },
        build(d) {
          const body = element('div', { className: 'fusion-dialog-body' });
          body.append(element('p', { text: classroom.status === 'open'
            ? '课堂仍然开放。现在可以暂时退出，之后点击 GO 继续观察。'
            : '完成后不能重新开始个人观察。已有原音和待处理材料会保留。' }));
          body.append(action(classroom.status === 'open' ? '暂时退出' : '确认完成', 'online-finish-confirm', async () => {
            d.close(() => { void leave(classroom.status !== 'open'); });
          }, true)); d.append(body);
        } });
    }
    workspace = createFusionWorkspace({ controller: onlineController, createObservationWorkspace,
      interviewContext: { openInterviewStore: interviewStoreFactory, createInterviewRecorder: interviewRecorderFactory, createCaptureSurface: createInterviewCapture, bindAudio, playAudio, releaseAudio, stopAudio, scope: 'online:' + classId + ':' + account.id, classId, observerId: account.id,
        students: classroom.students, members: classroom.members.map(item => ({ id: item.memberId, name: controls.memberName?.(item.memberId) || (item.memberId === account.id ? account.displayName : item.memberId) })),
        ownedStudentIds: mine(), indicatorIds: classroom.plannedIndicatorIds || classroom.indicatorIds || [],
        canRecord: () => !readOnly() && own()?.observation.state === 'observing', getPhase: () => own()?.stage,
        getOutline: () => interviewSync.getOutline(),
        async afterRecovery(session, interviewStore) {
          try { await interviewSync.afterRecord(session, interviewStore); }
          finally {
            if (lease && Object.values(session.onlineSync?.segmentCaptures || {}).some(item => item.captureId === lease.captureId)) {
              captureBusy = false; await releaseLease(); await report().catch(() => {});
            }
          }
        },
        async beforeRecord(session, segmentId, interviewStore) {
          await refreshClass();
          if (readOnly() || own()?.observation.state !== 'observing' || assignmentsChanged()) throw Error('请返回课堂核对当前分工并点击 GO。');
          if (captureBusy || lease || controller.observation.snapshot().captureOwned === false) throw Error('已有录音或采集状态待核对。');
          const pending = { captureId: 'capture-' + crypto.randomUUID(), beginOperationId: crypto.randomUUID(), finishOperationId: crypto.randomUUID(), studentIds: mine(), deviceId, state: 'requesting' };
          saveLease(pending);
          try {
            await controls.command('beginCapture', { classId, deviceId, captureId: pending.captureId, studentIds: pending.studentIds }, { operationId: pending.beginOperationId });
            saveLease({ ...pending, state: 'reserved' }); captureBusy = true;
            await interviewSync.beforeRecord(session, segmentId, interviewStore, pending.captureId); await report().catch(() => {});
          } catch (error) {
            captureBusy = false;
            if (lease?.captureId === pending.captureId && lease.state === 'requesting' && !error.uncertain) saveLease({ ...lease, state: 'rejected' });
            try { await interviewSync.afterRecord(await interviewStore.get(session.id), interviewStore); await releaseLease(); } catch {}
            lastError = error.message; showStatus(); throw error;
          }
        },
        async afterRecord(session, interviewStore) {
          try { await interviewSync.afterRecord(session, interviewStore); }
          finally { captureBusy = false; await releaseLease(); await report().catch(() => {}); showStatus(); }
        },
        afterEdit: (session, interviewStore) => interviewSync.flush(session, interviewStore),
        getDerived: (session, interviewStore) => interviewSync.readDerived(session, interviewStore),
        retryClassification: (session, turnId, interviewStore) => interviewSync.derive(session, interviewStore, { turnId, retry: true }),
        retryFollowup: (session, interviewStore) => interviewSync.followup(session, interviewStore, { retry: true }),
      },
      selectedCards: selected.map(student => ({ id: student.id, name: student.name, number: student.number, tone: 'blue', corner: student.name })),
      backLabel: readOnly() ? '返回课堂' : '暂时退出', finishLabel: '完成本次观察',
      onBack: () => { void leave(); }, onFinish: finish,
      onMessages: trigger => controls.onMessages?.(trigger, { beforeNavigate: async () => { await leave(); return active?.frame !== frame; } }),
      onSettings: (trigger, onClose, appendExtras) => openFusionClassSettings({ controller: onlineController, trigger, host: frame, onClose, appendExtras, createReviewWorkbook }),
    });
    recovery.addEventListener('click', async () => {
      if (captureBusy) return; recovery.disabled = true;
      try {
        await controller.exportController.recover();
        if (controller.observation.snapshot().recoveryNeeded) throw Error('请先完成录音卡片上的保存核对。');
        await releaseLease({ explicit: true }); await report();
      }
      catch (error) { lastError = error.message; }
      finally { recovery.disabled = false; showStatus(); }
    });
    syncRetry.addEventListener('click', async () => {
      if (syncRetry.disabled) return;
      syncRetry.disabled = true;
      try {
        const sharing = await sharedSync.flush();
        const result = await syncSavedInterviews(classId, account.id, sessionId, controls);
        syncError = sharing.error || result.error || '';
        await report().catch(() => {});
      } catch {
        syncError = '补传未完成，本机材料已保留。请稍后重试。';
      } finally { syncRetry.disabled = false; renderSharing(); showStatus(); }
    });
    stopSyncSubscription = controller.observation.subscribe(scheduleSync);
    window.addEventListener('online', scheduleSync);
    guidance = createOnlineGuidance({ classId, getCsrfToken: controls.getCsrfToken, host: frame,
      commands: createGuidanceCommands?.({ classId, getMember: controls.getMember, getCsrfToken: controls.getCsrfToken, isCurrent: controls.isCurrent }),
      getClassroom: () => classroom, getMemberId: () => account.id,
      acquireSound,
      isBusy: () => captureBusy || !workspace.canReset(),
      async setPhase(stage) { await controls.command('reportPresence', { classId, deviceId, stage, recording: captureBusy }); await refreshClass(); } });
    statusRegion.append(notice, recovery, syncBar, guidance.element);
    workspace.element.querySelector('.fusion-class').after(statusRegion);
    frame.append(workspace.element); mount.append(frame);
    active = { frame, dispose, sessionId, sharedSync, suspend() {
      const settling = workspace.recorder.interrupt('page_hidden');
      void Promise.resolve(settling).catch(error => { lastError = error.message; showStatus(); }).finally(() => microphone.release());
    }, microphone };
    showStatus();
    poller = setInterval(async () => {
      if (disposed || pollBusy || reservation || document.hidden) return;
      pollBusy = true;
      try { await refreshClass(); await report(); scheduleSync(); }
      catch (error) { lastError = error.message; showStatus(); }
      finally { pollBusy = false; }
    }, 10000);
    scheduleSync();
    await report().catch(error => { lastError = error.message; showStatus(); });
    } catch (error) {
      for (const release of openingResources.reverse()) { try { await release(); } catch {} }
      throw error;
    }
  }
  async function syncSaved(classroom, controls) {
    const member = controls.getMember();
    if (!member || !classroom.members.some(item => item.memberId === member.id)) throw Error('请先加入课堂。');
    controls = scopedControls(controls, member);
    const sessionId = 'online-' + (await digest(new TextEncoder().encode(classroom.id + ':' + member.id))).value.slice(0, 32);
    if (active?.sessionId === sessionId) return { ...await active.sharedSync.flush(), ...await syncSavedInterviews(classroom.id, member.id, sessionId, controls) };
    if (savedSyncs.has(sessionId)) return savedSyncs.get(sessionId);
    const work = (async () => {
      if (draining.has(sessionId)) await draining.get(sessionId);
      const meta = await openPortalStore('online:' + classroom.id + ':' + member.id);
      let sync;
      try {
        const runtime = await openRuntime();
        const row = await meta.read();
        if (!row.online) {
          try { await runtime.data.readMetadata(sessionId); }
          catch (error) {
            if (error.code === 'SESSION_NOT_FOUND') return { known: true, pendingCount: 0, syncedCount: 0, waitingTranscriptCount: 0 };
            throw error;
          }
        }
        sync = materialSyncFactory({ classId: classroom.id, memberId: member.id, sessionId,
          deviceId: localStorage.getItem(deviceKey) || row.captureContexts?.find(item => item.deviceId)?.deviceId || 'source-device-unknown', runtime, getCsrfToken: controls.getCsrfToken, isCurrent: controls.isCurrent,
          readContexts: async () => (await meta.read()).captureContexts ?? [] });
        return { ...await sync.flush(), ...await syncSavedInterviews(classroom.id, member.id, sessionId, controls) };
      } finally { sync?.stop(); meta.close(); }
    })().finally(() => savedSyncs.delete(sessionId));
    savedSyncs.set(sessionId, work); return work;
  }
  return { async open(...args) {
      if (opening) throw Error('正在进入观察，请稍候。');
      opening = true; try { return await open(...args); } finally { opening = false; }
    }, syncSaved, suspend: () => active?.suspend(), refreshReadiness: () => active?.microphone.refreshReadiness(),
    destroy: () => active?.dispose() };
}
