import type { Classroom, Member, SharingState } from '../contracts.ts';
import { object, stale } from '../contracts.ts';
import type { ObservationControls } from '../adapters.ts';
import type { ClassroomController } from './controller-types.ts';
import type { InterviewCaptureStrategy } from './interview-strategy.ts';
import type { MaterialSyncState, SyncInterview } from './sync-types.ts';
import { collectionRecordingServices as services } from './collection-runtime.ts';
import { digest } from '../../../data/value.mjs';
import { registerOriginWriter, createRetainedOriginCaptureWriters } from './origin-write-fence.ts';

interface OnlineClassroom extends Classroom {
  plannedIndicatorIds?: string[];
  captureLeases: { memberId: string; active: boolean; captureId?: string; deviceId?: string }[];
}
interface CaptureLease {
  captureId: string; beginOperationId: string; finishOperationId: string;
  studentIds: string[]; deviceId: string; state: 'requesting' | 'reserved' | 'rejected'; finishRejected?: boolean;
}
interface CaptureContext extends CaptureLease { at: string; sourceCapture: unknown }
interface OnlineMetadata { online?: unknown; captureContexts?: CaptureContext[]; [key: string]: unknown }
export interface OnlineWorkspacePort {
  canReset(): boolean; interrupt(): Promise<unknown>;
}
export interface OnlineGuidancePort { refresh(): Promise<unknown>; read(): Promise<unknown>; render(): void }
export interface OnlineObservationState {
  classroom: OnlineClassroom; notice: string; showNotice: boolean; recovery: boolean;
  captureBusy: boolean; readOnly: boolean; assignmentsChanged: boolean; completed: boolean;
  sharing: Partial<MaterialSyncState>; interviewPendingCount: number | null; syncError: string;
  recoveryBusy: boolean; syncBusy: boolean; leaving: boolean;
}
export interface OnlineObservationSession {
  readonly sessionId: string; readonly account: Member; readonly controller: ClassroomController;
  readonly controls: ObservationControls; readonly interview: InterviewCaptureStrategy;
  snapshot(): OnlineObservationState; subscribe(fn: (state: OnlineObservationState) => void): () => void;
  bindWorkspace(port: OnlineWorkspacePort | null): void; bindGuidance(port: OnlineGuidancePort | null): void;
  recover(): Promise<void>; sync(): Promise<void>; leave(complete?: boolean): Promise<boolean>;
  setPhase(stage: string): Promise<unknown>; notify(): void; isCurrent(): boolean;
}
interface BridgeOptions {
  onState?(state: { classId: string; recording?: boolean; sharing?: SharingState } | null): void;
  onView?(session: OnlineObservationSession | null): void;
  services?: typeof services;
}
const drainingSessions = new Map<string, Promise<unknown>>();
const retainedOriginCaptureWriters = createRetainedOriginCaptureWriters();
const message = (e: unknown, fallback = '操作尚未完成，请保留本机材料后核对。') => e instanceof Error ? e.message : fallback;
const flags = (e: unknown) => object(e) ? e : {};
function leaseFromStorage(key: string): CaptureLease | null {
  const raw = localStorage.getItem(key); if (!raw) return null;
  const value: unknown = JSON.parse(raw);
  if (!object(value) || !['captureId', 'beginOperationId', 'finishOperationId', 'deviceId'].every(k => typeof value[k] === 'string' && value[k])
    || !Array.isArray(value.studentIds) || !value.studentIds.every(id => typeof id === 'string')
    || !['requesting', 'reserved', 'rejected'].includes(String(value.state))
    || value.finishRejected !== undefined && typeof value.finishRejected !== 'boolean') throw Error('本机录音占用记录尚不能核对，原记录已保留，请勿重新录音。');
  return value as unknown as CaptureLease;
}
async function metadataRow(store: { read(): Promise<unknown> }): Promise<OnlineMetadata> {
  const value = await store.read();
  if (!object(value) || value.captureContexts !== undefined && !Array.isArray(value.captureContexts)) throw Error('本机课堂来源尚不能核对，原资料已保留。');
  return value as OnlineMetadata;
}
/** Page lifecycle and original command identities only. Vue owns every node.
 * Closing a page drains its own runtime; it never borrows a new login's token. */
export function createOnlineObservationBridge(options: BridgeOptions = {}) {
  const s = options.services ?? services, onState = options.onState ?? (() => {}), onView = options.onView ?? (() => {});
  let closed = false, generation = 0, opening = false;
  let active: { model: OnlineObservationSession; dispose(): void; suspend(): void; readiness(): void; sync(): Promise<MaterialSyncState> } | null = null;
  const savedSyncs = new Map<string, Promise<unknown>>();
  const deviceKey = 'kdl-online-device-id';
  function scopedControls(controls: ObservationControls, member: Member) {
    const token = controls.getCsrfToken(), role = member.role, epoch = generation;
    let invalid = false;
    const isCurrent = () => {
      if (closed || epoch !== generation || controls.isCurrent?.() === false || controls.getMember()?.id !== member.id
        || controls.getMember()?.role !== role || controls.getCsrfToken() !== token) invalid = true;
      return !invalid;
    };
    const current = () => { if (!isCurrent()) throw stale(); };
    return { ...controls, isCurrent, current,
      async command(...args: Parameters<ObservationControls['command']>) { current(); const value = await controls.command(...args); current(); return value; },
      async getClass(id: string) { current(); const value = await controls.getClass(id); current(); return value as OnlineClassroom; },
      async refresh() { current(); await controls.refresh(); current(); },
      async onReturn() { current(); await controls.onReturn(); current(); },
      onBeforeReturn() { current(); controls.onBeforeReturn?.(); }, getCsrfToken() { current(); return token; },
    };
  }
  async function syncSavedInterviews(classId: string, memberId: string, localSessionId: string, controls: ReturnType<typeof scopedControls>) {
    controls.current(); const store = await s.openInterviewStore({ scope: 'online:' + classId + ':' + memberId });
    let synced = 0, pending = 0, error = '';
    try {
      controls.current();
      for (let session of await store.list()) {
        controls.current(); const saved = session as SyncInterview;
        if (!saved.onlineSync?.deviceId || !Object.keys(saved.onlineSync.operations ?? {}).length) continue;
        const sync = s.createOnlineInterviewSync({ classId, memberId, localSessionId, deviceId: saved.onlineSync.deviceId, getCsrfToken: controls.getCsrfToken, isCurrent: controls.isCurrent });
        try {
          if (!active) {
            const recorder = s.createInterviewRecorder({ store, sessionId: session.id });
            try { const state = await recorder.recover(); controls.current();
              if (state.canRetrySave || state.pendingCount || state.error === 'INTERVIEW_LOCKS_UNAVAILABLE') throw Error('本机仍有原音或保存状态待核对，请回到原访谈重试保存。');
              const recovered = await store.get(session.id); controls.current(); if (!recovered) throw Error('原访谈尚不能读取，请保留本机材料。'); session = recovered;
            } finally { await recorder.dispose(); }
          }
          await sync.afterRecord(session, store); controls.current(); synced++;
        } catch (e) { pending++; error = message(e); }
        finally { sync.stop(); }
      }
      return { interviewSyncedCount: synced, interviewPendingCount: pending, ...(error ? { error: '访谈补传：' + error } : {}) };
    } finally { store.close(); }
  }
  async function open(initial: Classroom, originalControls: ObservationControls) {
    if (closed) throw stale(); if (opening) throw Error('正在进入观察，请稍候。'); if (active) throw Error('请先暂时退出当前个人观察。');
    opening = true; const releases: (() => unknown | Promise<unknown>)[] = [];
    try {
      const originWriter = await registerOriginWriter('online-runtime/' + initial.id); releases.push(() => originWriter.release());
      const currentAccount = originalControls.getMember(); if (!currentAccount) throw Error('请重新进入在线课堂。');
      const account = { ...currentAccount };
      const controls = scopedControls(originalControls, { ...account }), current = controls.current;
      let classroom: OnlineClassroom = initial;
      const classId = initial.id, own = () => classroom.members.find(row => row.memberId === account.id);
      const mine = () => classroom.assignments.filter(row => row.memberId === account.id).map(row => row.studentId);
      if (!own()) throw Error('请先加入本课。');
      const originalAssignments = mine().sort().join(','), assignmentsChanged = () => mine().sort().join(',') !== originalAssignments;
      const completed = () => own()?.observation.state === 'completed', readOnly = () => completed() || !mine().length;
      if (!mine().length && !own()?.observation.startedAt && !completed()) throw Error('请先领取观察对象。');
      const deviceId = localStorage.getItem(deviceKey) || 'device-' + crypto.randomUUID(); localStorage.setItem(deviceKey, deviceId);
      const sessionId = 'online-' + (await digest(new TextEncoder().encode(classId + ':' + account.id))).value.slice(0, 32); current();
      if (drainingSessions.has(sessionId)) { await drainingSessions.get(sessionId); current(); }
      const metadata = await s.openPortalStore('online:' + classId + ':' + account.id); releases.push(() => metadata.close()); current();
      let saved = await metadataRow(metadata); current();
      if (!saved.online) { saved.online = { classId, sessionId, memberId: account.id, students: structuredClone(classroom.students), rosterVersion: classroom.rosterVersion ?? null }; await metadata.save(saved); current(); }
      const runtime = await s.openRuntime(); releases.push(() => runtime.close()); current();
      const store = await s.openStore(); releases.push(() => store.close()); current();
      const derived = await s.openDerivedStore(); releases.push(() => derived.close()); current();
      const microphone = s.createMicrophone(); releases.push(() => microphone.release());
      const observationTarget = '在线课堂：' + classroom.title;
      let existing;
      try { existing = await runtime.data.readMetadata(sessionId); current(); } catch (e) { current(); if (flags(e).code !== 'SESSION_NOT_FOUND') throw e; }
      if (!existing && readOnly()) throw Error('这台设备尚未保存本课记录，请在原采集设备查看。');
      if (!existing) { await runtime.data.create(sessionId, { observer: account.displayName, observationTarget }, sessionId + '-create'); current(); }
      if ((await runtime.data.readMetadata(sessionId)).session.sessionStatus === 'not_started') { current(); await runtime.data.execute(sessionId, { type: 'start', operationId: sessionId + '-start' }); current(); }
      const selected = classroom.students.filter(student => mine().includes(student.id));
      const controller = await s.createClassroomController({
        classroom: { id: sessionId, title: classroom.title, observer: account.displayName, selected: selected.map(row => row.name), observationTarget,
          subjects: classroom.students.map(row => ({ id: row.id, name: row.name, number: row.number })), unsyncedNotice: '原音与首次文字分别保存；同课共享状态见上方。' },
        runtime, microphone, derived, api: {}, createCaptureController: s.createCaptureController, createTranscriptionCoordinator: s.createTranscriptionCoordinator,
        createTranscriptionClient: s.createTranscriptionClient, captureScope: { ownerId: account.id, classId, sessionId }, createExportController: s.createExportController,
        createSync: s.createFusionSync, isCurrent: controls.isCurrent,
        exportServices: { ledger: runtime.ledgerExports, audio: s.createAudioExportService(store), confirm: s.createExportConfirmationService(store), cleanup: s.createAudioCleanupService(store) },
        async endSession() { current(); if (!completed()) return false;
          if ((await runtime.data.readMetadata(sessionId)).session.sessionStatus !== 'ended') { current(); await runtime.data.execute(sessionId, { type: 'end', operationId: sessionId + '-end' }); current(); } return true; },
      });
      releases.push(async () => { try { await Promise.resolve(controller.observation.capture.interrupt()).catch(() => {}); await controller.exportController.drain(); } finally { controller.destroy(); } }); current();
      let disposed = false, captureBusy = false, captureGeneration = 0, leaving = false, lastError = '', presenceError = '', syncError = '', recoveryBusy = false, syncBusy = false;
      let shortSharing: Partial<MaterialSyncState> = { known: false }, interviewPendingCount: number | null = null;
      let workspace: OnlineWorkspacePort | null = null, guidance: OnlineGuidancePort | null = null;
      let lease = leaseFromStorage('kdl-online-capture:' + classId + ':' + account.id);
      let reservation: Promise<unknown> | null = null, releasing: Promise<void> | null = null;
      let pollBusy = false, poller: ReturnType<typeof setInterval> | undefined, syncTimer: ReturnType<typeof setTimeout> | undefined;
      const listeners = new Set<(state: OnlineObservationState) => void>(), stopTones = new Set<() => void>();
      const leaseKey = 'kdl-online-capture:' + classId + ':' + account.id;
      const valid = () => !disposed && controls.isCurrent();
      function snapshot(): OnlineObservationState {
        const captureOwned = controller.observation.snapshot().captureOwned;
        const notice = lastError || presenceError || syncError || (captureOwned === false ? '当前个人观察正在另一页面处理。返回课堂不会暂停那个页面。'
          : assignmentsChanged() ? '观察分工已变化，请暂时退出后重新进入，核对最新观察对象。' : readOnly() ? completed() ? '本次个人观察已完成，可查看本机材料。' : '观察对象已全部交接，可查看本机已有材料。'
            : classroom.status === 'open' ? '在线课堂 · 返回时只暂停自己的观察。' : '管理员已发出结束提醒，你仍可继续记录，完成后再退出。');
        return { classroom, notice, showNotice: !!lastError || !!presenceError || !!syncError || captureOwned === false || assignmentsChanged() || readOnly() || classroom.status !== 'open',
          recovery: !!lease && !captureBusy, captureBusy, readOnly: readOnly(), assignmentsChanged: assignmentsChanged(), completed: completed(), sharing: shortSharing, interviewPendingCount, syncError, recoveryBusy, syncBusy, leaving };
      }
      function emit() { if (!valid()) return; const state = snapshot(); onState({ classId, recording: captureBusy, sharing: { known: shortSharing.known === true, pendingCount: shortSharing.pendingCount,
        syncedCount: shortSharing.syncedCount, waitingTranscriptCount: shortSharing.waitingTranscriptCount ?? undefined, error: shortSharing.error } });
        for (const listener of listeners) listener(state); guidance?.render(); }
      const syncMetadata = await s.openPortalStore('online:' + classId + ':' + account.id); releases.push(() => syncMetadata.close()); current();
      const sharedSync = s.createOnlineMaterialSync({ classId, memberId: account.id, sessionId, deviceId, runtime, getCsrfToken: controls.getCsrfToken, isCurrent: controls.isCurrent,
        readContexts: async () => (await metadataRow(syncMetadata)).captureContexts ?? [], onChange(state) { if (valid()) { shortSharing = state; emit(); } } });
      releases.push(() => sharedSync.stop());
      const interviewSync = s.createOnlineInterviewSync({ classId, memberId: account.id, deviceId, localSessionId: sessionId, getCsrfToken: controls.getCsrfToken, isCurrent: controls.isCurrent });
      releases.push(() => interviewSync.stop());
      function scheduleSync() { if (!valid() || captureBusy) return; clearTimeout(syncTimer); syncTimer = setTimeout(() => { if (valid()) void sharedSync.flush().then(() => guidance?.refresh()).catch(() => {}); }, 500); }
      function saveLease(value: CaptureLease | null) {
        const original = lease;
        if (value) localStorage.setItem(leaseKey, JSON.stringify(value));
        else if (leaseFromStorage(leaseKey)?.captureId === lease?.captureId) localStorage.removeItem(leaseKey);
        lease = value;
        if (original && value) retainedOriginCaptureWriters.advanceRejectedFinish(leaseKey, original, value, localStorage.getItem(leaseKey));
        const resolved = value?.state === 'rejected' ? value : value === null ? original : null;
        if (resolved) void retainedOriginCaptureWriters.resolve(leaseKey, resolved, localStorage.getItem(leaseKey)).catch(() => {});
      }
      async function refreshClass() { current(); classroom = await controls.getClass(classId); current(); if (!own()) throw Error('本课成员状态已变化，请返回课堂核对。'); emit(); return classroom; }
      async function report() {
        current(); const observation = controller.observation.snapshot(); if (observation.captureOwned === false) return;
        const sharing = sharedSync.snapshot(), inventory = await s.openInterviewStore({ scope: 'online:' + classId + ':' + account.id });
        let pending = 0;
        try { current(); pending = (await Promise.all((await inventory.list()).map(s.interviewSyncPending))).filter(Boolean).length; current(); } finally { inventory.close(); }
        interviewPendingCount = pending; emit();
        try {
          await controls.command('reportPresence', { classId, deviceId, recording: captureBusy, pendingProcessing: observation.pending.length,
            ...(sharing.known && Number.isInteger(sharing.pendingCount) ? { pendingUploads: (sharing.pendingCount ?? 0) + pending } : {}) });
          current(); presenceError = ''; emit();
        } catch (cause) { if (valid()) { presenceError = message(cause); emit(); } throw cause; }
      }
      async function finishReservation(explicit = false) {
        await reservation?.catch(() => {}); current(); if (!lease) return;
        const currentClass = await refreshClass(); current();
        const known = currentClass.captureLeases.find(row => row.captureId === lease?.captureId && row.deviceId === deviceId);
        if (!known && lease.state !== 'rejected') throw Object.assign(Error('上次录音准入结果仍待核对，本次未重新开始录音；请稍后再次读取状态。'), { code: 'CAPTURE_ADMISSION_UNKNOWN', uncertain: true });
        if (known?.active) {
          if (lease.finishRejected) { if (!explicit) throw Object.assign(Error('上次录音收尾已被拒绝，请点击“核对录音状态”后再结束原占用。'), { code: 'CAPTURE_FINISH_REFUSED', uncertain: false });
            saveLease({ ...lease, finishOperationId: crypto.randomUUID(), finishRejected: false }); }
          try { await controls.command('finishCapture', { classId, deviceId, captureId: lease.captureId }, { operationId: lease.finishOperationId }); }
          catch (e) { if (flags(e).dispatched === true && flags(e).uncertain === false) saveLease({ ...lease, finishRejected: true }); throw e; }
        }
        current(); saveLease(null); lastError = ''; emit();
      }
      function releaseLease(explicit = false) { if (!releasing) releasing = finishReservation(explicit).finally(() => { releasing = null; }); return releasing; }
      async function afterCapture<T>(operation: () => Promise<T>) {
        try { const result = await operation(); captureBusy = false; current(); await releaseLease(); await report().catch(() => {}); return result; }
        catch (e) { captureBusy = false; lastError = message(e); emit(); throw e; } finally { scheduleSync(); }
      }
      const capture = controller.observation.capture;
      const wrappedCapture: typeof capture = { ...capture,
        async prepare() { current(); if (readOnly()) throw Error(completed() ? '本次个人观察已完成。' : '观察对象已全部交接，当前仅可查看已有材料。'); return capture.prepare(); },
        async begin() {
          current(); if (captureBusy) throw Error('当前已有录音。'); const tokenGeneration = ++captureGeneration;
          const cached = controls.captureClass?.(classId);
          if (cached) classroom = cached.classroom;
          else await refreshClass();
          current();
          if (tokenGeneration !== captureGeneration) throw Error('本次录音已取消。');
          if (controller.observation.snapshot().captureOwned === false) throw Error('当前个人观察正在另一页面处理，请回到原页面。');
          lease = leaseFromStorage(leaseKey);
          if (readOnly() || own()?.observation.state !== 'observing') throw Error('请返回课堂点击 GO 继续观察。');
          if (assignmentsChanged()) throw Error('观察分工已变化，请暂时退出后重新进入，核对最新观察对象。');
          if (lease) throw Error('上一次录音状态尚未核对，请先点击“核对录音状态”。');
          const pending: CaptureLease = { captureId: 'capture-' + crypto.randomUUID(), beginOperationId: crypto.randomUUID(), finishOperationId: crypto.randomUUID(), studentIds: mine(), deviceId, state: 'requesting' }; saveLease(pending);
          try { reservation = controls.command('beginCapture', { classId, deviceId, captureId: pending.captureId, studentIds: pending.studentIds }, { operationId: pending.beginOperationId, ...(cached ? { captureRevision:cached.revision } : {}) }); await reservation; current(); reservation = null; saveLease({ ...pending, state: 'reserved' });
            if (tokenGeneration !== captureGeneration) { await releaseLease(); throw Error('本次录音已取消。'); }
            captureBusy = true; emit(); const token = await capture.begin(); current();
            const source = await runtime.data.readMetadata(sessionId); current(); saved = await metadataRow(metadata); current(); saved.captureContexts ??= [];
            saved.captureContexts.push({ ...pending, at: new Date().toISOString(), sourceCapture: structuredClone(source.session.activeCapture ?? null) });
            await metadata.save(saved); current(); return token;
          } catch (e) { reservation = null; const originalLease = leaseFromStorage(leaseKey); if (originalLease?.captureId === pending.captureId && originalLease.state === 'requesting' && flags(e).uncertain === false) saveLease({ ...originalLease, state: 'rejected' });
            if (captureBusy) { await Promise.resolve(capture.interrupt()).catch(() => {}); captureBusy = false; }
            lastError = message(e); emit(); throw e; }
        },
        finish(...args) { return afterCapture(() => capture.finish(...args)); },
        cancel(...args) { captureGeneration++; return afterCapture(() => capture.cancel(...args)); },
        interrupt(...args) { captureGeneration++; if (disposed) return capture.interrupt(...args); return afterCapture(async () => { const result = await capture.interrupt(...args); await controller.exportController.idle(); return result; }); },
      };
      const observed = controller.observation;
      const onlineSnapshot = (value: ReturnType<typeof observed.snapshot>) => ({ ...value, message: value.message === '转写连接尚未就绪，已保存的原音不会自动上传。' ? '转写连接尚未就绪，可手动输入文字；共享状态见上方。' : value.message,
        recordingBlocked: readOnly() || value.recordingBlocked, preparationBlocked: readOnly() || value.preparationBlocked });
      const onlineController: ClassroomController = { ...controller, observation: { ...observed, capture: wrappedCapture, snapshot: () => onlineSnapshot(observed.snapshot()), subscribe: callback => observed.subscribe(value => callback(onlineSnapshot(value))) } };
      let stopSync: (() => void) | undefined;
      function dispose() {
        if (disposed) return; disposed = true; captureGeneration++; clearInterval(poller); clearTimeout(syncTimer); stopSync?.(); window.removeEventListener('online', scheduleSync);
        workspace = null; guidance = null; listeners.clear(); for (const stop of stopTones) stop(); stopTones.clear(); interviewSync.stop();
        if (active?.model === model) { active = null; onView(null); onState(null); }
        const drain = (async () => { try { await Promise.resolve(capture.interrupt()).catch(() => {}); await controller.exportController.drain(); }
          finally { controller.destroy(); microphone.release();
            try { await sharedSync.flush(); } catch {} finally { sharedSync.stop(); syncMetadata.close(); metadata.close(); store.close(); derived.close(); await runtime.close();
              // An unresolved original capture lease keeps its managed writer.
              // A disposer is not a receipt and cannot manufacture quiescence.
              const retainedLease = leaseFromStorage(leaseKey);
              if (!retainedLease || retainedLease.state === 'rejected') await originWriter.release();
              else retainedOriginCaptureWriters.retain(leaseKey, retainedLease, originWriter); }
          } })();
        drainingSessions.set(sessionId, drain); void drain.finally(() => { if (drainingSessions.get(sessionId) === drain) drainingSessions.delete(sessionId); }).catch(() => {});
      }
      async function leave(complete = false) {
        if (!valid() || leaving || captureBusy || workspace?.canReset() === false) return false;
        leaving = true; emit();
        try { const local = observed.snapshot(); if (local.sourceRecoveryNeeded || local.preparationBlocked) throw Error('原音保存或修改结果尚未核对。请留在此页完成卡片上的核对或重试，再暂时退出。');
          if (local.captureOwned !== false) { await releaseLease(); await refreshClass(); if (!readOnly()) await controls.command('observationAction', { classId, action: complete ? 'complete' : 'pause' }); }
          current(); controls.onBeforeReturn(); dispose(); await controls.onReturn(); return true;
        } catch (e) { lastError = message(e); emit(); return false; } finally { leaving = false; emit(); }
      }
      const interview: InterviewCaptureStrategy = {
        scope: 'online:' + classId + ':' + account.id, classId, observerId: account.id, students: structuredClone(classroom.students),
        members: classroom.members.map(row => ({ id: row.memberId, name: controls.memberName(row.memberId) || (row.memberId === account.id ? account.displayName : row.memberId) })),
        ownedStudentIds: mine(), indicatorIds: classroom.plannedIndicatorIds ?? classroom.indicatorIds ?? [], canRecord: () => valid() && !readOnly() && !assignmentsChanged() && own()?.observation.state === 'observing', getPhase: () => own()?.stage, isCurrent: valid,
        getOutline: () => interviewSync.getOutline(true),
        async afterRecovery(session, interviewStore) { current(); try { await interviewSync.afterRecord(session, interviewStore); }
          finally { if (lease && Object.values((session as SyncInterview).onlineSync?.segmentCaptures ?? {}).some(row => row.captureId === lease?.captureId)) { captureBusy = false; await releaseLease(); await report().catch(() => {}); } } },
        async beforeRecord(session, segmentId, interviewStore) {
          current();
          const cached = controls.captureClass?.(classId);
          if (cached) classroom = cached.classroom;
          else await refreshClass();
          current(); if (readOnly() || own()?.observation.state !== 'observing' || assignmentsChanged()) throw Error('请返回课堂核对当前分工并点击 GO。');
          if (captureBusy || lease || observed.snapshot().captureOwned === false) throw Error('已有录音或采集状态待核对。');
          const pending: CaptureLease = { captureId: 'capture-' + crypto.randomUUID(), beginOperationId: crypto.randomUUID(), finishOperationId: crypto.randomUUID(), studentIds: mine(), deviceId, state: 'requesting' }; saveLease(pending);
          try { await controls.command('beginCapture', { classId, deviceId, captureId: pending.captureId, studentIds: pending.studentIds }, { operationId: pending.beginOperationId, ...(cached ? { captureRevision: cached.revision } : {}) }); current(); saveLease({ ...pending, state: 'reserved' }); captureBusy = true; emit();
            await interviewSync.beforeRecord(session, segmentId, interviewStore, pending.captureId); current();
            // Admission is confirmed. Inventory and presence are advisory and can
            // run while the admitted recorder opens the microphone.
            void report().catch(() => {});
          } catch (e) { captureBusy = false; const originalLease = leaseFromStorage(leaseKey); if (originalLease?.captureId === pending.captureId && originalLease.state === 'requesting' && flags(e).uncertain === false) saveLease({ ...originalLease, state: 'rejected' });
            try { const originalSession = await interviewStore.get(session.id); if (!originalSession) throw Error('原访谈尚不能读取。'); await interviewSync.afterRecord(originalSession, interviewStore); await releaseLease(); } catch {} lastError = message(e); emit(); throw e; }
        },
        async afterRecord(session, interviewStore) { current(); try { await interviewSync.afterRecord(session, interviewStore); } finally { captureBusy = false; await releaseLease(); await report().catch(() => {}); emit(); } },
        afterEdit: (session, interviewStore) => interviewSync.flush(session, interviewStore), getDerived: (session, interviewStore) => interviewSync.readDerived(session, interviewStore),
          speechRequest: body => interviewSync.speechRequest(body), streamRequest: (kind,body) => interviewSync.streamRequest(kind,body), syncAudio: (session, interviewStore, boundary) => interviewSync.syncAudio(session, interviewStore, boundary),
        retryClassification: (session, turnId, interviewStore) => interviewSync.derive(session, interviewStore, { turnId, retry: true }), retryFollowup: (session, interviewStore) => interviewSync.followup(session, interviewStore, { retry: true }),
      };
      const model: OnlineObservationSession = { sessionId, account: { ...account }, controller: onlineController, controls, interview, snapshot,
        subscribe(fn) { listeners.add(fn); fn(snapshot()); return () => listeners.delete(fn); }, bindWorkspace(value) { workspace = value; }, bindGuidance(value) { guidance = value; }, isCurrent: valid,
        async recover() { if (!valid() || captureBusy || recoveryBusy) return; recoveryBusy = true; emit(); try { await controller.exportController.recover(); current(); if (observed.snapshot().recoveryNeeded) throw Error('请先完成录音卡片上的保存核对。'); await releaseLease(true); await report(); }
          catch (e) { lastError = message(e); } finally { recoveryBusy = false; emit(); } },
        async sync() { if (!valid() || syncBusy) return; syncBusy = true; emit(); try { const result = await sharedSync.flush(); current(); const interviews = await syncSavedInterviews(classId, account.id, sessionId, controls); current(); syncError = result.error || interviews.error || ''; await report().catch(() => {}); }
          catch (e) { syncError = message(e, '补传未完成，本机材料已保留。请稍后重试。'); } finally { syncBusy = false; emit(); } },
        leave, async setPhase(stage) { current(); await controls.command('reportPresence', { classId, deviceId, stage, recording: captureBusy }); const value = await refreshClass(); current(); presenceError = ''; emit(); return value; },
        notify() {
          const audible = () => valid() && !captureBusy && workspace?.canReset() !== false && !document.hidden;
          if (!audible() || !globalThis.AudioContext) return;
          void (async () => {
            let lease: Awaited<ReturnType<typeof s.acquireSound>> | undefined, context: AudioContext | undefined;
            let timer: ReturnType<typeof setTimeout> | undefined, stop: (() => void) | undefined;
            try {
              lease = await s.acquireSound(); if (!audible()) return;
              context = new AudioContext(); const oscillator = context.createOscillator(), gain = context.createGain();
              oscillator.connect(gain); gain.connect(context.destination); gain.gain.value = 0.025; oscillator.frequency.value = 660;
              const ended = new Promise<void>(resolve => { stop = resolve; oscillator.onended = () => resolve(); timer = setTimeout(resolve, 150); });
              stopTones.add(stop!); oscillator.start(); oscillator.stop(context.currentTime + 0.075); await ended;
            } catch { /* A silent or unavailable tone never interrupts observation. */ }
            finally { if (timer) clearTimeout(timer); if (stop) stopTones.delete(stop); await context?.close().catch(() => {}); await lease?.release(); }
          })().catch(() => {});
        },
      };
      current(); active = { model, dispose, readiness: () => microphone.refreshReadiness(), suspend() { const stopped = workspace?.interrupt() ?? wrappedCapture.interrupt(); void Promise.resolve(stopped).catch(e => { lastError = message(e); emit(); }).finally(() => microphone.release()); }, sync: () => sharedSync.flush() };
      stopSync = observed.subscribe(scheduleSync); window.addEventListener('online', scheduleSync); onView(model); emit();
      poller = setInterval(() => { if (!valid() || pollBusy || reservation || document.hidden) return; pollBusy = true; void refreshClass().then(report).then(scheduleSync).catch(e => { presenceError = message(e); emit(); }).finally(() => { pollBusy = false; }); }, 10000);
      // Keep a rollback disposer until the final awaited admission/report is current.
      releases.length = 0; releases.push(dispose); scheduleSync(); await report().catch(e => { presenceError = message(e); emit(); }); current(); releases.length = 0;
    } catch (e) { for (const release of releases.reverse()) { try { await release(); } catch {} } throw e; }
    finally { opening = false; }
  }
  async function syncSaved(classroom: Classroom, rawControls: ObservationControls) {
    const member = rawControls.getMember(); if (closed || !member || !classroom.members.some(row => row.memberId === member.id)) throw Error('请先加入课堂。');
    const controls = scopedControls(rawControls, { ...member }), current = controls.current;
    const sessionId = 'online-' + (await digest(new TextEncoder().encode(classroom.id + ':' + member.id))).value.slice(0, 32); current();
    if (active?.model.sessionId === sessionId) return { ...await active.sync(), ...await syncSavedInterviews(classroom.id, member.id, sessionId, controls) };
    const existing = savedSyncs.get(sessionId); if (existing) return existing;
    const work = (async () => {
      if (drainingSessions.has(sessionId)) { await drainingSessions.get(sessionId); current(); }
      const metadata = await s.openPortalStore('online:' + classroom.id + ':' + member.id); let runtime: Awaited<ReturnType<typeof s.openRuntime>> | undefined, sync: ReturnType<typeof s.createOnlineMaterialSync> | undefined;
      try { current(); runtime = await s.openRuntime(); current(); const row = await metadataRow(metadata); current();
        if (!row.online) { try { await runtime.data.readMetadata(sessionId); current(); } catch (e) { current(); if (flags(e).code === 'SESSION_NOT_FOUND') return { known: true, pendingCount: 0, syncedCount: 0, waitingTranscriptCount: 0 }; throw e; } }
        sync = s.createOnlineMaterialSync({ classId: classroom.id, memberId: member.id, sessionId, runtime, deviceId: localStorage.getItem(deviceKey) || row.captureContexts?.find(item => item.deviceId)?.deviceId || 'source-device-unknown', getCsrfToken: controls.getCsrfToken, isCurrent: controls.isCurrent, readContexts: async () => (await metadataRow(metadata)).captureContexts ?? [] });
        return { ...await sync.flush(), ...await syncSavedInterviews(classroom.id, member.id, sessionId, controls) };
      } finally { sync?.stop(); metadata.close(); await runtime?.close(); }
    })().finally(() => savedSyncs.delete(sessionId)); savedSyncs.set(sessionId, work); return work;
  }
  return { open, syncSaved, suspend: () => active?.suspend(), refreshReadiness: () => active?.readiness(), destroy() { if (closed) return; closed = true; generation++; active?.dispose(); } };
}
