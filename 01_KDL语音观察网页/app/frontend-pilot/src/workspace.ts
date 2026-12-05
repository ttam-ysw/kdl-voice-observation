import { computed, inject, ref, shallowRef, watch } from 'vue';
import type { InjectionKey } from 'vue';
import type { Classroom, Member, Roster } from './contracts.ts';
import type { PilotRuntime } from './runtime.ts';
import { useClassroomStore } from './stores/classroom.ts';
import { useMaterialsStore } from './stores/materials.ts';
import { useLocalStore } from './stores/local.ts';
import { useLocalWorkspaceStore } from './stores/local-workspace.ts';
import { useLocalInterviewStore } from './stores/local-interviews.ts';
import { useTgmdStore } from './stores/tgmd.ts';
import { useTgmdCollaborationStore } from './stores/tgmd-collaboration.ts';
import { interviewCaptureBusy } from './local-interview.ts';
import { classroomPath, localClassroomPath, parseWorkspaceRoute } from './workspace-routes.ts';
import type { ClassroomSection, WorkspaceRoute } from './workspace-routes.ts';
import { createSelectionSync } from './services/selection-sync.ts';
import { runPageEntry, runPageReturn } from './ui/motion/page-entry.ts';
import { cancelPageTransition, runPageTransition } from './ui/motion/page-transition.ts';

export type WorkspaceModal = { kind: 'local' | 'candidates'; trigger?: HTMLElement }
  | { kind: 'class'; classroom?: Classroom; trigger?: HTMLElement }
  | { kind: 'roster'; roster?: Roster; trigger?: HTMLElement }
  | { kind: 'claim' | 'allocate' | 'delegated'; trigger?: HTMLElement }
  | { kind: 'invite' | 'closeClass' | 'complete' | 'account'; account?: Member; trigger?: HTMLElement }
  | { kind: 'messages'; trigger?: HTMLElement };
export interface NavigateOptions { replace?: boolean; direction?: 1 | -1; motion?: boolean }
interface WorkspaceOptions {
  runtime: PilotRuntime;
  routePath(): string | undefined;
  emitNavigate(path: string, options?: NavigateOptions): void;
  onRouteAccepted?(path: string): void;
}

/** One application coordinator for both Nuxt routes and the retained Vite entry.
 * Client resources remain in runtime; the pages only consume this UI context. */
export function createWorkspace(options: WorkspaceOptions) {
  const store = useClassroomStore(), materials = useMaterialsStore(), local = useLocalStore(), tgmd = useTgmdStore();
  const tgmdCollaboration=useTgmdCollaborationStore();
  const selectionSync = createSelectionSync(store);
  const localWorkspace = useLocalWorkspaceStore(), localInterviews = useLocalInterviewStore();
  const runtime = options.runtime;
  const path = ref(options.routePath() ?? '/'), route = shallowRef<WorkspaceRoute>(parseWorkspaceRoute(path.value));
  const modal = shallowRef<WorkspaceModal | null>(null), routeError = ref(''), messageError = ref(''), ready = ref(false);
  const loadingRoute = ref(false), scrollPositions = new Map<string, number>();
  const classLoads = new Map<string, Promise<unknown>>();
  let active = true, routeTicket = 0, poll: ReturnType<typeof setInterval> | undefined;
  let pageEntry:ReturnType<typeof runPageEntry>|undefined,entryPath='';
  let routeMotion:ReturnType<typeof runPageTransition>|undefined;
  let motionHint: { path: string; options?: NavigateOptions } | undefined;
  let classroomEntry: { path: string; origin: string; anchor: string } | undefined;
  let messageGuard: (() => Promise<boolean>) | undefined;
  const summary = computed(() => store.workspace?.classes.find(item => item.id === store.selectedId));
  const showOnlineRecorder = computed(() => runtime.view.value === 'recording' && route.value.kind === 'classroom' && route.value.section === 'observe');
  const showLocalClassroom = computed(() => route.value.kind === 'local' && route.value.id === local.selectedId);
  const showPage = computed(() => !showOnlineRecorder.value && !showLocalClassroom.value);
  function administratorRoute(next: WorkspaceRoute) {
    return ['management', 'rosters', 'accounts'].includes(next.kind) || next.kind === 'classroom' && next.section === 'manage';
  }
  function sameLocal(next: WorkspaceRoute) { return next.kind === 'local' && next.id === local.selectedId; }
  function availableReturnPath() { return runtime.view.value === 'recording' && store.selectedId ? classroomPath(store.selectedId) : local.selectedId ? localClassroomPath(local.selectedId) : '/'; }
  function navigationReason(next: WorkspaceRoute, fromMessages = false): string {
    if (route.value.kind === 'tgmd' && (tgmd.saving || tgmd.unsavedInput || tgmdCollaboration.saving || tgmdCollaboration.unsavedInput)) return 'TGMD 评分尚未保存，请重试保存或明确放弃本次输入后再离开。';
    if (runtime.preparing?.value) return '正在准备观察，请完成后再切换页面。';
    if (runtime.reading.value) return fromMessages ? '请先返回资料页，再切换课堂或查看交接。' : '请先返回或关闭当前任务，再切换页面。';
    if (modal.value && !fromMessages) return '请先返回或关闭当前任务，再切换页面。';
    if (store.writing || local.writing) return '正在保存，请完成后再切换页面。';
    if (next.kind === 'recovery') return '';
    if (runtime.view.value === 'recording' && !(next.kind === 'classroom' && next.id === store.selectedId)) return '请先从观察页面返回课堂，核对原音与保存结果后再离开。';
    if (local.selectedId && !sameLocal(next)) {
      if (localWorkspace.busy || localWorkspace.view === 'observe' || localWorkspace.controller?.observation.snapshot().busy || interviewCaptureBusy(localInterviews.capture)) return '本地采集或保存尚未结束，请先返回本地课堂处理，再切换页面。';
    }
    return '';
  }
  function reportNavigation(pathname: string, navigationOptions?: NavigateOptions) { options.emitNavigate(pathname, navigationOptions); }
  function restoreAddress() { if (options.routePath() !== undefined) reportNavigation(path.value, { replace: true }); }
  async function loadClass(id: string) {
    let loading: Promise<unknown> | undefined;
    if (store.selectedId !== id) { runtime.clearReader(); materials.clear(); loading = store.selectClass(id); }
    else loading = classLoads.get(id) ?? (!store.selected && (summary.value?.joined || store.isAdmin) ? store.getClass(id) : undefined);
    if (!loading) return;
    classLoads.set(id, loading);
    try { await loading; }
    finally { if (classLoads.get(id) === loading) classLoads.delete(id); }
  }
  // The Nuxt router calls this before committing history or unmounting a page.
  // The post-navigation applyRoute check remains necessary for async changes.
  function checkRoute(pathname: string): boolean {
    if (pathname === path.value) return true;
    const next = parseWorkspaceRoute(pathname), reason = navigationReason(next);
    if (reason) { routeError.value = reason; return false; }
    if (administratorRoute(next) && store.member && !store.isAdmin) { routeError.value = '当前账号没有管理权限。'; return false; }
    if (next.kind === 'missing') { routeError.value = '没有找到这个页面，请返回课堂列表。'; return false; }
    return true;
  }
  function navigate(pathname: string, navigationOptions?: NavigateOptions): boolean {
    if (!checkRoute(pathname)) return false;
    motionHint = { path: pathname, options: navigationOptions };
    if (options.routePath() !== undefined) reportNavigation(pathname, navigationOptions);
    else void applyRoute(pathname);
    return true;
  }
  async function applyRoute(pathname: string) {
    if (!active || !ready.value || pathname === path.value && routeTicket > 0) return;
    if(pageEntry&&pathname!==entryPath){pageEntry.cancel();pageEntry=undefined;}
    const next = parseWorkspaceRoute(pathname), reason = navigationReason(next);
    if (reason) { routeError.value = reason; restoreAddress(); return; }
    if (administratorRoute(next) && !store.isAdmin) {
      routeError.value = '当前账号没有管理权限。';
      const destination = availableReturnPath();
      if (options.routePath() !== undefined) reportNavigation(destination, { replace: true });
      else await applyRoute(destination);
      return;
    }
    const ticket = ++routeTicket;
    const leavingLocal = !!local.selectedId && next.kind !== 'recovery' && !sameLocal(next);
    if (leavingLocal) {
      try { await localWorkspace.controller?.exportController.idle(); }
      catch { routeError.value = '本地保存尚未完成，原页面保持保留，请先核对。'; restoreAddress(); return; }
      if (ticket !== routeTicket || !active) return;
    }
    if (options.routePath() === undefined) prepareRouteMotion(pathname);
    path.value = pathname; route.value = next; routeError.value = ''; loadingRoute.value = true;
    let accepted = false;
    try {
      if (next.kind === 'recovery') return;
      if (leavingLocal) { runtime.closeLocalPanel(); runtime.localExportSurfaces.clear(); local.selectedId = ''; }
      if (next.kind === 'classroom') {
        await loadClass(next.id);
        accepted = store.selected?.id === next.id || summary.value?.id === next.id;
      } else if (next.kind === 'local') {
        if (store.selectedId) { runtime.clearReader(); materials.clear(); store.back(); }
        if (!store.member) { routeError.value = '请先核验当前账号，再打开本地课堂。'; return; }
        if (local.owner !== store.member.id) await local.load(store.member.id);
        if (ticket !== routeTicket || !active) return;
        if (!local.metadata.classes.some(item => item.id === next.id)) { routeError.value = '本地课堂不存在或不属于当前账号，请返回工作台核对。'; return; }
        local.selectedId = next.id;
        accepted = true;
      } else {
        if (store.selectedId) { runtime.clearReader(); materials.clear(); store.back(); }
        accepted = next.kind !== 'missing';
      }
    } catch (error) {
      if (ticket === routeTicket && active && !(error instanceof Error && error.name === 'AbortError')) routeError.value = error instanceof Error ? error.message : '页面尚未读完，请刷新核对。';
    } finally {
      if (ticket === routeTicket) {
        loadingRoute.value = false;
        if (accepted && active) options.onRouteAccepted?.(pathname);
      }
    }
  }
  function visiblePage() {
    return [...document.querySelectorAll<HTMLElement>('#app [data-testid="pilot-shell"],#app [data-testid="pilot-local-workspace"]')]
      .find(node => node.getClientRects().length && getComputedStyle(node).display !== 'none');
  }
  function waitPage(pathname: string, signal: AbortSignal, selector?: string): Promise<HTMLElement> {
    return new Promise((resolve, reject) => {
      let frame = 0;
      const stop = () => { cancelAnimationFrame(frame); signal.removeEventListener('abort', stop); reject(new DOMException('Navigation canceled', 'AbortError')); };
      signal.addEventListener('abort', stop, { once: true });
      const poll = () => {
        if (signal.aborted || !active) return stop();
        const page = selector ? document.querySelector<HTMLElement>(selector) : visiblePage();
        const preparingLocal = route.value.kind === 'local' && !page?.querySelector('[data-testid="workbench"]');
        const preparingTgmd = page?.querySelector('[data-testid="tgmd-page"][data-ready="false"]');
        if (path.value === pathname && !loadingRoute.value && !preparingLocal && !preparingTgmd && page?.getClientRects().length) {
          signal.removeEventListener('abort', stop); resolve(page); return;
        }
        frame = requestAnimationFrame(poll);
      };
      poll();
    });
  }
  function inferredDirection(pathname: string): 1 | -1 {
    const current = route.value, next = parseWorkspaceRoute(pathname);
    if (next.kind === 'home') return -1;
    if (current.kind === 'home') return 1;
    if (next.kind === 'management') return current.kind === 'rosters' || current.kind === 'accounts' || current.kind === 'classroom' ? -1 : 1;
    if (current.kind === 'classroom' && next.kind === 'classroom' && current.id === next.id) {
      const order = ['observe', 'handoff', 'materials', 'manage'];
      return order.indexOf(next.section) >= order.indexOf(current.section) ? 1 : -1;
    }
    return 1;
  }
  /** Called before Nuxt unmounts a route; persistent acquisition siblings stay put. */
  function prepareRouteMotion(pathname: string, historyDirection?: 1 | -1) {
    if (!ready.value || pathname === path.value || typeof document === 'undefined') return;
    const hint = motionHint?.path === pathname ? motionHint.options : undefined; motionHint = undefined;
    if (entryPath === pathname) return; // The card entry already owns this navigation.
    pageEntry?.cancel(); pageEntry = undefined; entryPath = '';
    routeMotion?.cancel();
    const currentRoute = route.value, nextRoute = parseWorkspaceRoute(pathname);
    // Peer tabs replace content immediately, including browser back/forward.
    // Entering a classroom, a detail page or returning to its card keeps its motion.
    const workspaceTabs = (currentRoute.kind === 'home' || currentRoute.kind === 'management')
      && (nextRoute.kind === 'home' || nextRoute.kind === 'management');
    const classroomTabs = currentRoute.kind === 'classroom' && nextRoute.kind === 'classroom'
      && currentRoute.id === nextRoute.id && currentRoute.section !== 'manage' && nextRoute.section !== 'manage';
    if (workspaceTabs || classroomTabs || hint?.motion === false || hint?.replace) { cancelPageTransition(); return; }
    const source = visiblePage(); if (!source) return;
    const host = document.querySelector<HTMLElement>('#kdl-dialog-host');
    if (classroomEntry?.origin === path.value && classroomEntry.path === pathname && host) {
      const selected = source.querySelector<HTMLElement>(`[data-testid="${CSS.escape(classroomEntry.anchor)}"]`);
      const trigger = selected?.closest<HTMLElement>('.pilot-class-tile') ?? selected;
      if (trigger) {
        entryPath = pathname;
        const current = runPageEntry({ trigger, host, update() {}, page: signal => waitPage(pathname, signal) }); pageEntry = current;
        void current.finished.catch(() => {}).finally(() => { if (pageEntry === current) { pageEntry = undefined; entryPath = ''; } });
        return;
      }
    }
    if (classroomEntry?.path === path.value && classroomEntry.origin === pathname && host) {
      const entry = classroomEntry; entryPath = pathname;
      const current = runPageReturn({ source, host, update() {}, page: signal => waitPage(pathname, signal),
        anchor: page => { const selected = page.querySelector<HTMLElement>(`[data-testid="${CSS.escape(entry.anchor)}"]`); return selected?.closest<HTMLElement>('.pilot-class-tile') ?? selected ?? undefined; } });
      pageEntry = current;
      void current.finished.catch(() => {}).finally(() => { if (pageEntry === current) { pageEntry = undefined; entryPath = ''; } });
      return;
    }
    const current = runPageTransition({ source, update() {}, direction: hint?.direction ?? historyDirection ?? inferredDirection(pathname), page: signal => waitPage(pathname, signal) });
    routeMotion = current;
    void current.finished.finally(() => { if (routeMotion === current) routeMotion = undefined; });
  }
  function cancelNavigationMotion() { pageEntry?.cancel(); routeMotion?.cancel(); pageEntry = undefined; routeMotion = undefined; entryPath = ''; }
  function enterPage(pathname:string,id:string,localPage:boolean,trigger?:HTMLElement){
    const host=typeof document==='undefined'?null:document.querySelector<HTMLElement>('#kdl-dialog-host');
    if(!trigger||!host)return navigate(pathname);if(!checkRoute(pathname))return false;
    pageEntry?.cancel();routeMotion?.cancel();entryPath=pathname;
    classroomEntry={path:pathname,origin:path.value,anchor:trigger.dataset.testid??''};
    trigger=trigger.closest<HTMLElement>('.pilot-class-tile')??trigger;
    pageEntry=runPageEntry({trigger,host,update(){if(!navigate(pathname))throw Error('课堂入口已变化，请重新打开。');},page(signal){return new Promise<HTMLElement>((resolve,reject)=>{const started=performance.now();let frame=0;const stop=()=>{cancelAnimationFrame(frame);reject(new DOMException('Navigation canceled','AbortError'));};signal.addEventListener('abort',stop,{once:true});const poll=()=>{if(signal.aborted||!active)return stop();const root=document.querySelector<HTMLElement>(`[data-testid="${localPage?'pilot-local-workspace':'pilot-shell'}"][data-class-id="${CSS.escape(id)}"]`);if(root&&root.getClientRects().length&&(!localPage||root.querySelector('[data-testid="workbench"]'))&&!loadingRoute.value){signal.removeEventListener('abort',stop);resolve(root);return;}if(routeError.value||performance.now()-started>15000){signal.removeEventListener('abort',stop);reject(Error(routeError.value||'课堂读取尚未完成，请稍后查看。'));return;}frame=requestAnimationFrame(poll);};poll();});}});
    const current=pageEntry;void current.finished.catch(error=>{if(active&&pageEntry===current)routeError.value=error instanceof Error?error.message:'课堂尚未打开。';}).finally(()=>{if(pageEntry===current){pageEntry=undefined;entryPath='';}});return true;
  }
  function select(id: string, manage = false, trigger?:HTMLElement) { return enterPage(classroomPath(id, manage ? 'manage' : 'observe'),id,false,trigger); }
  function selectLocal(id: string, trigger?:HTMLElement) { return enterPage(localClassroomPath(id),id,true,trigger); }
  function switchSection(section: ClassroomSection) { if (route.value.kind === 'classroom') navigate(classroomPath(route.value.id, section)); }
  function back() {
    const current = route.value;
    if (current.kind === 'classroom') navigate(current.section === 'manage' ? '/management' : current.section === 'observe' ? '/' : classroomPath(current.id), { direction: -1 });
    else navigate(current.kind === 'rosters' || current.kind === 'accounts' ? '/management' : '/', { direction: -1 });
  }
  async function refreshWorkspace() {
    await store.refresh();
    if (store.member) await local.load(store.member.id).catch(() => {});
    if (ready.value) void store.refreshMessages({ includeSelected: false });
  }
  function open(kind: WorkspaceModal['kind'], trigger?: HTMLElement, payload?: Roster | Member) {
    if (runtime.preparing.value) { routeError.value = '正在准备观察，请完成后再打开其他任务。'; return; }
    if (kind === 'messages') { messageGuard = undefined; messageError.value = ''; }
    if (kind === 'class') modal.value = { kind, classroom: store.selected ?? undefined, trigger };
    else if (kind === 'roster') modal.value = { kind, roster: payload as Roster | undefined, trigger };
    else if (kind === 'account') modal.value = { kind, account: payload as Member | undefined, trigger };
    else modal.value = { kind, trigger };
  }
  function saved() { if (modal.value?.kind === 'messages') { messageGuard = undefined; messageError.value = ''; } modal.value = null; }
  function savedLocal(id: string) { saved(); selectLocal(id); }
  function savedClass(id: string) { saved(); if (id) select(id, store.isAdmin); }
  async function messageOpen(id: string, handoff: boolean) {
    const currentModal = modal.value;
    if (currentModal?.kind !== 'messages') return;
    messageError.value = '';
    try {
      if (messageGuard && await messageGuard() === false) { if (modal.value === currentModal) messageError.value = '当前采集或保存尚未结束，请先返回原页面处理。'; return; }
    } catch (error) { if (modal.value === currentModal) messageError.value = error instanceof Error ? error.message : '原页面尚未完成保存，请先返回核对。'; return; }
    if (modal.value !== currentModal) return;
    const pathname = classroomPath(id, handoff ? 'handoff' : 'observe'), reason = navigationReason(parseWorkspaceRoute(pathname), true);
    if (reason) { messageError.value = reason; return; }
    messageGuard = undefined; modal.value = null;
    navigate(pathname);
  }
  async function localBack() { if (navigate('/', { direction: -1 })) { if (store.member) await local.load(store.member.id).catch(() => {}); } }
  async function messageOpenTgmd(id:string) {
    const currentModal=modal.value;if(currentModal?.kind!=='messages')return;messageError.value='';
    try {if(messageGuard&&await messageGuard()===false){if(modal.value===currentModal)messageError.value='当前采集或保存尚未结束，请先返回原页面处理。';return;}}
    catch(error){if(modal.value===currentModal)messageError.value=error instanceof Error?error.message:'原页面尚未完成保存，请先返回核对。';return;}
    if(modal.value!==currentModal)return;
    const reason=navigationReason({kind:'tgmd'},true);if(reason){messageError.value=reason;return;}
    if(!tgmdCollaboration.workspace.assessments.some(item=>item.id===id)){messageError.value='请先接受邀请并核对测评权限。';return;}
    tgmdCollaboration.requestedAssessmentId=id;messageGuard=undefined;modal.value=null;navigate('/tgmd');
  }
  async function act(name: string, payload: unknown) { try { await store.act(name, payload); } catch {} }
  runtime.setMessageHandler(async (trigger, messageOptions) => { open('messages', trigger); messageGuard = messageOptions?.beforeNavigate; });
  watch(() => options.routePath(), next => { if (next !== undefined && ready.value) void applyRoute(next); });
  watch(() => store.member?.id, async (memberId, previous) => {
    if (!ready.value || memberId === previous) return;
    scrollPositions.clear();
    if (!memberId) {
      void tgmdCollaboration.close();
      routeTicket++; loadingRoute.value = false; local.clear(); saved();
      path.value = '/'; route.value = parseWorkspaceRoute('/'); routeError.value = '登录已失效，请重新核验账号。';
      options.onRouteAccepted?.('/');
      if (options.routePath() !== undefined) reportNavigation('/', { replace: true });
      return;
    }
    await tgmdCollaboration.open(memberId).catch(()=>{});await local.load(memberId).catch(() => {});
    if (active && store.member?.id === memberId) { routeTicket = 0; void applyRoute(options.routePath() ?? path.value); }
  });
  watch(() => store.isAdmin, admin => {
    if (admin || !ready.value) return;
    if (runtime.selection.value || materials.snapshot) { runtime.clearReader(); materials.clear(); }
    if (modal.value && ['class', 'roster', 'allocate', 'delegated', 'invite', 'closeClass', 'account'].includes(modal.value.kind)) modal.value = null;
    if (administratorRoute(route.value)) { routeError.value = '管理权限已变化，请返回课堂工作台。'; const destination = availableReturnPath(); if (options.routePath() !== undefined) reportNavigation(destination, { replace: true }); else void applyRoute(destination); }
  });
  async function start() {
    await refreshWorkspace();
    if (!active) return;
    ready.value = true;if(store.member)void tgmdCollaboration.open(store.member.id); await applyRoute(options.routePath() ?? path.value);
    if (!active) return;
    void store.refreshMessages({ includeSelected: false });
    poll = setInterval(async () => {
      if (document.hidden || store.loading || store.writing || runtime.preparing.value) return;
      try {
        await store.readWorkspace();
        if (runtime.view.value === 'home' && !local.selectedId && !runtime.reading.value && !modal.value) {
          const id = store.selectedId; if (id && (summary.value?.joined || store.isAdmin)) await store.getClass(id);
        }
        await store.refreshMessages({ includeSelected: false });
      }
      catch (error) { if (error instanceof Error && error.name !== 'AbortError') store.error = error.message; }
    }, 10000);
  }
  function stop() { active = false; routeTicket++; clearInterval(poll); selectionSync.destroy();pageEntry?.cancel();routeMotion?.cancel();void tgmdCollaboration.close(); }
  return { store, local, runtime, path, route, modal, routeError, messageError, ready, loadingRoute, summary, showOnlineRecorder, showLocalClassroom, showPage,
    checkRoute, prepareRouteMotion, cancelNavigationMotion, navigate, select, selectLocal, switchSection, back, refreshWorkspace, open, saved, savedLocal, savedClass, messageOpen, messageOpenTgmd, localBack, act, start, stop,
    rememberScroll(key: string, top: number) { scrollPositions.set(key, top); }, scrollPosition(key: string) { return scrollPositions.get(key) ?? 0; } };
}
export type WorkspaceContext = ReturnType<typeof createWorkspace>;
export const workspaceKey: InjectionKey<WorkspaceContext> = Symbol('workspace');
export function useWorkspace(): WorkspaceContext {
  const workspace = inject(workspaceKey);
  if (!workspace) throw Error('课堂工作台尚未就绪。');
  return workspace;
}
