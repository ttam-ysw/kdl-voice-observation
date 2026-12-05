import { nextTick, ref, shallowRef, toRaw, watch } from 'vue';
import type { InjectionKey } from 'vue';
import { ApiClient } from './api.ts';
import { useClassroomStore } from './stores/classroom.ts';
import { useMaterialsStore } from './stores/materials.ts';
import { useObservationStore } from './stores/observation.ts';
import { observationBridge } from './adapters.ts';
import { object, stale } from './contracts.ts';
import type { Classroom } from './contracts.ts';
import type { LocalController, LocalRecordView } from './local-contracts.ts';
import { useLocalStore } from './stores/local.ts';
import { useLocalPanelStore } from './stores/local-panel.ts';
import { useEvidenceStore } from './stores/evidence.ts';
import { useInterviewStore } from './stores/interviews.ts';
import type { LocalPanelSelection } from './local-panels.ts';
import { transitionPage as transitionTask,type PageTransition } from './ui/motion/page-transition.ts';
import { capturePlayerCards, flyPlayerCards } from './motion/player-flight.ts';
import { createLocalExportSurfaces } from './services/local-export-surfaces.ts';
import type { OnlineObservationSession } from './services/online-observation-controller.ts';
import { beginOriginQuiescence } from './services/origin-write-fence.ts';
import { createConsistentBrowserBackup, verifyConsistentBrowserBackup } from './services/browser-consistent-backup.ts';
import { captureCurrentBrowserParticipant, describeBrowserParticipants } from './services/browser-participant-roster.ts';
export interface ReaderSelection { classroom: Classroom; trigger?: HTMLElement; studentId: string; recordId: string; kind: 'observation' | 'interview' | ''; tool?:'evidence'|'interviews'|'export'; }
export interface LocalDetailSelection { initialView?: LocalRecordView; controller: LocalController; id: string; trigger: HTMLElement; host: HTMLElement; onSaved(): void; onClose?(): void; }
export function createRuntime(options: { api?: ApiClient; bridgeFactory?: typeof observationBridge } = {}) {
  const localExportSurfaces = createLocalExportSurfaces();
  const onlineSession = shallowRef<OnlineObservationSession | null>(null);
  const classrooms = useClassroomStore(), materials = useMaterialsStore(), observation = useObservationStore(), localPanels = useLocalPanelStore();
  const api = options.api ?? new ApiClient(), bridgeFactory = options.bridgeFactory ?? observationBridge; classrooms.configure(api); materials.configure(api);
  const view = ref<'home' | 'recording'>('home'), fault = ref(''), reading = ref(false), preparing = ref(false);
  const selection = shallowRef<ReaderSelection | null>(null), localDetail = shallowRef<LocalDetailSelection | null>(null);
  let bridge: Awaited<ReturnType<typeof observationBridge>> | null = null, mount: HTMLElement | null = null, recordingHost: HTMLElement | null = null;
  let bridgeLoading: ReturnType<typeof observationBridge> | null = null;
  let reader: {destroy():void} | null = null, readerTicket = 0;
  let opening = false, bridgeEpoch = 0;
  let returnMotion:PageTransition|undefined;
  let messageHandler: ObservationMessageHandler = async () => {};
  type ObservationMessageHandler = (trigger: HTMLElement, options?: { beforeNavigate?(): Promise<boolean> }) => Promise<void>;
  function setMessageHandler(handler: ObservationMessageHandler) { messageHandler = handler; }
  function openMessages(trigger: HTMLElement, options?: { beforeNavigate?(): Promise<boolean> }) { return messageHandler(trigger, options); }
  const stopIdentityWatch = watch([() => classrooms.member?.id, () => classrooms.member?.role], (next, previous) => {
    if (previous[0] && (next[0] !== previous[0] || next[1] !== previous[1])) {
      clearReader(); materials.clear(); useEvidenceStore().clear(); useInterviewStore().clear(true);
      disposeBridge(); view.value = 'home'; useLocalStore().clear();
    }
  }, { flush: 'sync' });
  function clearReader() { localExportSurfaces.clear(); readerTicket++; reader?.destroy(); reader = null; selection.value = null; closeLocalPanel(); reading.value = false; }
  function disposeBridge() {
    bridgeEpoch++; opening = false; preparing.value = false; const previous = bridge; bridge = null; bridgeLoading = null;
    previous?.suspend(); previous?.destroy(); onlineSession.value = null; localExportSurfaces.clear(); observation.update(null);
  }
  function responseClass(path: string) {
    const url = new URL(path, 'https://kdl.invalid'), route = url.pathname;
    const classId = route.match(/^\/api\/online\/classes\/([^/]+)/)?.[1];
    if (classId) return decodeURIComponent(classId);
    if (route.startsWith('/api/online/interviews') || route === '/api/online/guidance') return url.searchParams.get('classId') ?? materials.snapshot?.classroom.id;
    const materialId = route.match(/^\/api\/online\/materials\/([^/]+)/)?.[1];
    if (materialId) return materials.snapshot?.materials.some(item => item.id === decodeURIComponent(materialId)) ? materials.snapshot.classroom.id : '';
    return undefined;
  }
  api.onDenied = (status, path) => {
    if (status === 401) { useEvidenceStore().clear();useInterviewStore().clear(true);clearReader(); materials.clear(); disposeBridge(); view.value = 'home'; classrooms.clear(); useLocalStore().clear(); return; }
    const id = responseClass(path), currentIds = [classrooms.selectedId, selection.value?.classroom.id, materials.snapshot?.classroom.id].filter(Boolean);
    if (id !== undefined && (!id || !currentIds.includes(id))) return;
    if(id){useEvidenceStore().clearClass(id);useInterviewStore().clearClass(id);}
    if (!id || selection.value?.classroom.id === id) { readerTicket++; reader?.destroy(); reader = null; selection.value = null; }
    if (!id || materials.snapshot?.classroom.id === id) materials.clear();
    reading.value = !!selection.value || !!localDetail.value || !!localPanels.selection;
    // Losing material access does not remove an administrator's class-management access.
    if (/^\/api\/online\/classes\/[^/?]+(?:\?|$)/.test(path) && id) classrooms.invalidateClass(id);
  };
  function attach(host: HTMLElement, overlays: HTMLElement) {
    mount = overlays; recordingHost = host;
  }
  async function getBridge() {
    if (bridge) return bridge;
    if (!recordingHost) throw Error('观察页面尚未就绪。');
    const ticket = bridgeEpoch;
    const loading = bridgeLoading ??= bridgeFactory(recordingHost, state => {
      if (ticket !== bridgeEpoch) return;
      if (!state) observation.update(null);
      else observation.update({ classId: state.classId, recording: state.recording ?? observation.recording, sharing: state.sharing ?? observation.sharing });
    }, session => { if (ticket !== bridgeEpoch) return; onlineSession.value = session; if (!session) { closeLocalPanel(); localExportSurfaces.clear(); } });
    try { const value = await loading; if (ticket !== bridgeEpoch) { value.destroy(); throw stale(); } bridge = value; return value; }
    finally { if (bridgeLoading === loading) bridgeLoading = null; }
  }
  const controls = () => { const ticket = bridgeEpoch; return ({
    isCurrent: () => ticket === bridgeEpoch,
    getMember: () => classrooms.member, memberName: classrooms.memberName, getCsrfToken: () => api.csrf,
    getClass: async (id: string) => toRaw(await classrooms.getClass(id)), command: classrooms.command, refresh: classrooms.refresh,
    captureClass(id: string) {
      const cached = classrooms.captureClass(id);
      return cached ? { classroom: toRaw(cached.classroom), revision: cached.revision } : null;
    },
    onBeforeReturn: () => { if (typeof HTMLElement !== 'undefined' && recordingHost instanceof HTMLElement) {returnMotion?.cancel();returnMotion=transitionTask(recordingHost, () => {}, -1,()=>[...document.querySelectorAll<HTMLElement>('[data-testid="pilot-shell"]')].find(node=>!!node.getClientRects().length));} },
    onReturn: async () => { view.value = 'home'; await classrooms.refresh(); materials.clear(); requestAnimationFrame(() => mount?.parentElement?.querySelector<HTMLButtonElement>('[data-testid="online-go"]')?.focus({ preventScroll: true })); },
    onMessages: (trigger: HTMLElement, options?: { beforeNavigate?(): Promise<boolean> }) => messageHandler(trigger, options)
  }); };
  async function observe(c: Classroom, existing = false) {
    if (opening || !recordingHost) return; const ticket = bridgeEpoch, memberId = classrooms.member?.id;
    const isCurrent = () => ticket === bridgeEpoch && memberId === classrooms.member?.id && c.id === classrooms.selectedId;
    opening = true; preparing.value = true; fault.value = '';
    const page = typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('[data-testid="pilot-observe"]');
    const sources = page ? capturePlayerCards(page, c.assignments.filter(row => row.memberId === memberId).map(row => row.studentId)) : [];
    try {
      const recorder = await getBridge();
      if (!isCurrent()) throw stale();
      if (!existing) await classrooms.act('observationAction', { classId: c.id, action: 'start' });
      const current = !existing && classrooms.selected?.id === c.id ? classrooms.selected : await classrooms.getClass(c.id);
      if (!isCurrent()) throw stale();
      // Recover the TS session and let the application render its Vue workspace
      // before exposing the persistent acquisition host.
      await recorder.open(toRaw(current), controls());
      if (!isCurrent()) { recorder.destroy(); throw stale(); }
      view.value = 'recording';
      await nextTick();
      if (!isCurrent()) { recorder.destroy(); throw stale(); }
      if (typeof HTMLElement !== 'undefined' && recordingHost instanceof HTMLElement) await flyPlayerCards({ host: recordingHost, sources, destination: recordingHost, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches }).finished;
    } catch (e) { if (isCurrent()) { view.value = 'home'; fault.value = e instanceof Error ? e.message : '进入观察未完成。'; } }
    finally { if (ticket === bridgeEpoch) { opening = false; preparing.value = false; } }
  }
  async function sync() {
    const c = classrooms.selected, memberId = classrooms.member?.id, ticket = bridgeEpoch; if (!c) return;
    try {
      const state = await (await getBridge()).syncSaved(toRaw(c), controls());
      if (ticket !== bridgeEpoch || memberId !== classrooms.member?.id || c.id !== classrooms.selectedId) throw stale();
      if (object(state)) observation.update({ classId: c.id, recording: observation.recording, sharing: { known: state.known === true,
        pendingCount: typeof state.pendingCount === 'number' ? state.pendingCount : null, syncedCount: typeof state.syncedCount === 'number' ? state.syncedCount : undefined,
        error: typeof state.error === 'string' ? state.error : undefined } });
      await materials.load(c.id);
      if (ticket !== bridgeEpoch || memberId !== classrooms.member?.id || c.id !== classrooms.selectedId) throw stale();
      fault.value = object(state) && typeof state.error === 'string' ? state.error : ''; return state;
    } catch (e) { if (ticket === bridgeEpoch && memberId === classrooms.member?.id && c.id === classrooms.selectedId) fault.value = e instanceof Error ? e.message : '补传未完成，本机材料保留。'; throw e; }
  }
  async function tools(trigger?: HTMLElement, studentId = '', materialId = '') {
    const c = classrooms.selected, member = classrooms.member;
    if (!c || !member || !mount) return; readerTicket++; reader?.destroy(); reader = null;
    const ticket = readerTicket; reading.value = true;
    try { await materials.load(c.id);
    if (ticket !== readerTicket || c.id !== classrooms.selectedId || member.id !== classrooms.member?.id) return;
    selection.value={classroom:toRaw(materials.snapshot?.classroom??c),trigger,studentId,recordId:materialId,kind:'',tool:'evidence'};
    } catch (e) { if (ticket === readerTicket && c.id === classrooms.selectedId && member.id === classrooms.member?.id) { reading.value = false; fault.value = e instanceof Error ? e.message : '资料未打开，请重试。'; } }
  }
  function read(trigger?: HTMLElement, studentId = '', recordId = '', kind: ReaderSelection['kind'] = recordId ? 'observation' : '') {
    const c = classrooms.selected; if (!c || !classrooms.member) return;
    if (selection.value?.classroom.id === c.id) selection.value = { ...selection.value, recordId, kind,tool:undefined };
    else { clearReader(); selection.value = { classroom: toRaw(c), trigger, studentId, recordId, kind }; }
    reading.value = true;
  }
  function readLocal(controller: LocalController, id: string, trigger: HTMLElement, host: HTMLElement, onSaved: () => void, onClose?: () => void, initialView: LocalRecordView = 'text') { closeLocal();const parent=host instanceof HTMLDialogElement?host:null,wasInert=parent?.inert??false;if(parent)parent.inert=true; const item = { controller, id, trigger, host, initialView, onSaved, onClose:()=>{if(parent)parent.inert=wasInert;onClose?.();} }; localDetail.value = item; reading.value = true; return { destroy() { if (localDetail.value === item) closeLocal(); } }; }
  function closeLocal() { const previous = localDetail.value; localDetail.value = null; previous?.onClose?.(); reading.value = !!selection.value || !!localPanels.selection; }
  function openLocalPanel(value:LocalPanelSelection) { closeLocalPanel(); localPanels.open(value); reading.value=true; return {destroy(){if(localPanels.selection===value)closeLocalPanel();}}; }
  function closeLocalPanel(){closeLocal();localPanels.close();reading.value=!!selection.value;}
  function suspend() { bridge?.suspend(); }
  function readiness() { bridge?.refreshReadiness(); }
  function destroy() { returnMotion?.cancel();stopIdentityWatch(); clearReader(); disposeBridge(); localExportSurfaces.destroy(); }
  const maintenance = Object.freeze({ begin: beginOriginQuiescence, backup: createConsistentBrowserBackup, verify: verifyConsistentBrowserBackup,
    captureParticipant: captureCurrentBrowserParticipant, describeParticipants: describeBrowserParticipants });
  return { view, fault, reading, preparing, selection, localDetail, localExportSurfaces, onlineSession, maintenance, attach, observe, sync, read, tools, readLocal, closeLocal,openLocalPanel,closeLocalPanel, openMessages, suspend, readiness, destroy, clearReader, setMessageHandler };
}
export type PilotRuntime = ReturnType<typeof createRuntime>;
export const runtimeKey: InjectionKey<PilotRuntime> = Symbol('pilot-runtime');
