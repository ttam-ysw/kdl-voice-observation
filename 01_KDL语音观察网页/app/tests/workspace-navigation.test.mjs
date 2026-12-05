import test from 'node:test';
import assert from 'node:assert/strict';
import { effectScope, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { ApiClient } from '../frontend-pilot/src/api.ts';
import { createRuntime } from '../frontend-pilot/src/runtime.ts';
import { createWorkspace } from '../frontend-pilot/src/workspace.ts';
import { useClassroomStore } from '../frontend-pilot/src/stores/classroom.ts';
import { useLocalStore } from '../frontend-pilot/src/stores/local.ts';
import { useLocalWorkspaceStore } from '../frontend-pilot/src/stores/local-workspace.ts';
import { useLocalInterviewStore } from '../frontend-pilot/src/stores/local-interviews.ts';
import { useMaterialsStore } from '../frontend-pilot/src/stores/materials.ts';
import { useTgmdStore } from '../frontend-pilot/src/stores/tgmd.ts';

const at = '2026-10-15T00:00:00Z';
const tick = () => new Promise(done => setTimeout(done, 0));
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

async function fixture(t, options = {}) {
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: Object.assign(new EventTarget(), { hidden: false, querySelector: () => null }) });
  setActivePinia(createPinia());
  const state = { member: { id: 'fictional-member', displayName: '虚构观察员', role: options.admin ? 'admin' : 'observer' }, unauthorized: false, reads: [], writes: [] };
  const classroom = id => ({ id, title: id, status: 'open', visibility: 'public', plannedStartAt: at, plannedEndAt: at,
    students: [], members: [{ memberId: state.member.id, stage: 'P4', observation: { state: 'observing' } }], assignments: [], handoffs: [], indicatorIds: [], captureLeases: [] });
  const workspaceReply = () => ({ protocol: 'kdl.online.v1', revision: 1, member: state.member, members: [state.member],
    classes: ['class-a', 'class-b'].map(id => ({ ...classroom(id), joined: true, canJoin: false, studentCount: 0, memberCount: 1 })), rosters: [], invitations: [], indicators: [] });
  const selectionClock = id => ({ protocol: 'kdl.online.selection-sync.v1', classId: id,
    streamGeneration: 'fictional-selection-' + id, cursor: 0, selectionRevision: 0, workspaceRevision: 1 });
  const api = new ApiClient(async (path, init) => {
    if (init.method !== 'GET') { state.writes.push({ path, method: init.method }); throw Error('UNEXPECTED_WRITE'); }
    state.reads.push(path);
    if (state.unauthorized) return json({ error: { code: 'UNAUTHORIZED' } }, 401);
    if (path === '/api/online/session') return json({ protocol: 'kdl.online.v1', member: state.member, csrfToken: 'fictional-only' });
    if (path === '/api/online/workspace') return json(workspaceReply());
    // The workspace now owns selection synchronization. Its snapshot/events
    // endpoints must not fall through as imaginary classroom IDs or consume a
    // detail gate used to model a slow class navigation.
    const selection = /^\/api\/online\/classes\/(class-[ab])\/selection-sync\/(snapshot|events)(?:\?.*)?$/.exec(path);
    if (selection) {
      const [, id, kind] = selection, value = classroom(id), clock = selectionClock(id);
      if (kind === 'snapshot') {
        const { students, members, assignments, handoffs, captureLeases: _leases, ...info } = value;
        return json({ ...clock, calibration: 'journal', view: { classroom: info, students, members, assignments, handoffs, profiles: [state.member] } });
      }
      let close;
      const stream = new ReadableStream({
        start(controller) {
          close = () => { try { controller.close(); } catch {} };
          controller.enqueue(new TextEncoder().encode('event: ready\ndata: ' + JSON.stringify(clock) + '\n\n'));
          if (init.signal?.aborted) close(); else init.signal?.addEventListener('abort', close, { once: true });
        },
        cancel() { init.signal?.removeEventListener('abort', close); },
      });
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
    }
    const detail = /^\/api\/online\/classes\/(class-[ab])$/.exec(path);
    if (!detail) return json({ error: { code: 'NOT_FOUND' } }, 404);
    const id = detail[1];
    const result = options.detail ? await options.detail(id, classroom(id)) : classroom(id);
    return json({ protocol: 'kdl.online.v1', revision: 1, classroom: result });
  });
  const local = useLocalStore();
  local.load = async memberId => {
    local.owner = memberId; local.metadata = { candidates: [], classes: [{ id: 'local-a', title: '虚构本地课堂', selected: [], observer: memberId, createdAt: at }] };
    local.statuses = { 'local-a': 'ongoing' };
  };
  const path = ref(options.initialPath ?? '/'), acceptedPath = ref('/'), acceptedPaths = [], navigations = [], scope = effectScope();
  let runtime, context;
  scope.run(() => {
    runtime = createRuntime({ api, ...(options.bridgeFactory ? { bridgeFactory: options.bridgeFactory } : {}) });
    context = createWorkspace({ runtime, routePath: () => path.value,
      emitNavigate(next, navigationOptions) { navigations.push({ path: next, ...navigationOptions }); path.value = next; },
      onRouteAccepted(next) { acceptedPaths.push(next); acceptedPath.value = next; } });
  });
  await context.start();
  t.after(() => {
    context.stop(); runtime.destroy(); scope.stop();
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument); else delete globalThis.document;
  });
  return { state, runtime, context, path, acceptedPath, acceptedPaths, navigations, classroom, store: useClassroomStore(), local, localWorkspace: useLocalWorkspaceStore(), localInterviews: useLocalInterviewStore(), materials: useMaterialsStore() };
}

test('TGMD unsaved scores block SPA history changes until saved or explicitly discarded', async t => {
  const {context,path}=await fixture(t,{initialPath:'/tgmd'}),tgmd=useTgmdStore();
  tgmd.unsavedInput=true;assert.equal(context.checkRoute('/'),false);assert.equal(context.navigate('/'),false);
  assert.equal(path.value,'/tgmd');assert.match(context.routeError.value,/尚未保存/);
  tgmd.unsavedInput=false;tgmd.saving=true;assert.equal(context.checkRoute('/'),false);
  tgmd.saving=false;assert.equal(context.checkRoute('/'),true);assert.equal(context.navigate('/'),true);
});

test('A to B to A rejects both late class responses and keeps the latest route selection', async t => {
  const a1 = gate(), a2 = gate(), b1 = gate(); let aCalls = 0;
  const fixtureState = await fixture(t, { detail: async (id, value) => { await (id === 'class-b' ? b1 : ++aCalls === 1 ? a1 : a2).promise; return value; } });
  const { context, store, state } = fixtureState;
  context.select('class-a'); await tick(); context.select('class-b'); await tick(); context.select('class-a'); await tick();
  a2.resolve(); await tick(); b1.resolve(); a1.resolve(); await tick(); await tick();
  assert.equal(context.path.value, '/classes/class-a'); assert.equal(context.route.value.id, 'class-a');
  assert.equal(store.selectedId, 'class-a'); assert.equal(store.selected.id, 'class-a'); assert.equal(context.loadingRoute.value, false);
  assert.equal(state.reads.filter(path => path === '/api/online/classes/class-a').length, 2); assert.deepEqual(state.writes, []);
});

test('same-class section and recovery routes share one pending read without joining or starting capture', async t => {
  const pending = gate();
  const { context, store, state } = await fixture(t, { detail: async (_id, value) => { await pending.promise; return value; } });
  context.select('class-a'); await tick(); context.switchSection('handoff'); await tick(); context.navigate('/recovery'); await tick();
  pending.resolve(); await tick(); await tick();
  assert.equal(store.selectedId, 'class-a'); assert.equal(context.route.value.kind, 'recovery');
  context.navigate('/classes/class-a/materials'); await tick();
  assert.equal(store.selectedId, 'class-a'); assert.equal(context.route.value.section, 'materials');
  assert.equal(state.reads.filter(path => path === '/api/online/classes/class-a').length, 1); assert.deepEqual(state.writes, []);
});

test('an active online acquisition keeps its class when browser history requests a different class', async t => {
  const { context, runtime, store, path, navigations } = await fixture(t);
  context.select('class-a'); await tick(); runtime.view.value = 'recording';
  assert.equal(context.select('class-b'), false); assert.equal(store.selectedId, 'class-a');
  context.switchSection('materials'); await tick(); context.navigate('/recovery'); await tick();
  assert.equal(context.route.value.kind, 'recovery'); assert.equal(store.selectedId, 'class-a'); assert.equal(runtime.view.value, 'recording');
  path.value = '/classes/class-b'; await tick(); await tick();
  assert.equal(context.path.value, '/recovery'); assert.equal(path.value, '/recovery'); assert.equal(store.selectedId, 'class-a');
  assert.deepEqual(navigations.at(-1), { path: '/recovery', replace: true });
});

test('local recovery preserves the owner and controller, and failed draining never clears them', async t => {
  const { context, local, localWorkspace, localInterviews, path } = await fixture(t);
  context.selectLocal('local-a'); await tick();
  const controller = { observation: { snapshot: () => ({ busy: false }), capture: { interrupt() {} } }, exportController: { idle: async () => { throw Error('save failed'); } } };
  localWorkspace.controller = controller; localWorkspace.view = 'observe';
  context.navigate('/recovery'); await tick(); context.selectLocal('local-a'); await tick();
  assert.equal(local.selectedId, 'local-a'); assert.equal(localWorkspace.controller, controller); assert.equal(context.navigate('/'), false);
  localWorkspace.view = 'workbench'; localInterviews.capture = { phase: 'failed', canRetrySave: true, pendingCount: 1 };
  assert.equal(context.select('class-b'), false); assert.equal(local.selectedId, 'local-a');
  localInterviews.capture = null; context.navigate('/'); await tick(); await tick();
  assert.equal(local.selectedId, 'local-a'); assert.equal(localWorkspace.controller, controller); assert.equal(path.value, '/local/local-a');
  controller.exportController.idle = async () => {}; context.navigate('/'); await tick(); await tick();
  assert.equal(local.selectedId, ''); assert.equal(path.value, '/');
});

test('role withdrawal closes administrator forms and protected readers, then 401 clears route and account caches', async t => {
  const { context, state, runtime, store, materials, local, path } = await fixture(t, { admin: true });
  context.select('class-a', true); await tick(); runtime.read();
  materials.snapshot = { classroom: store.selected, materials: [], interviews: [], bundles: [], state: null, serviceNotice: '' };
  context.open('class'); state.member.role = 'observer'; await store.refresh(); await tick(); await tick();
  assert.equal(context.modal.value, null); assert.equal(runtime.selection.value, null); assert.equal(materials.snapshot, null);
  assert.equal(path.value, '/'); assert.equal(store.isAdmin, false);
  context.select('class-b'); await tick(); state.unauthorized = true; await store.refresh(); await tick();
  assert.equal(context.route.value.kind, 'home'); assert.equal(path.value, '/'); assert.equal(store.selectedId, ''); assert.deepEqual(store.details, {});
  assert.equal(store.workspace, null); assert.deepEqual(local.metadata.classes, []); assert.match(context.routeError.value, /登录已失效/);
});

test('message guards can deny navigation and cannot escape into a later message dialog', async t => {
  const { context, runtime } = await fixture(t); let denied = 0;
  await runtime.openMessages({}, { beforeNavigate: async () => { denied++; return false; } });
  await context.messageOpen('class-a', true); assert.equal(context.modal.value.kind, 'messages'); assert.equal(context.path.value, '/');
  context.saved(); context.open('messages'); await context.messageOpen('class-b', false); await tick();
  assert.equal(context.path.value, '/classes/class-b'); assert.equal(denied, 1);
  const pending = gate(); await runtime.openMessages({}, { beforeNavigate: () => pending.promise });
  const navigation = context.messageOpen('class-a', true); context.saved(); context.open('messages'); const current = context.modal.value;
  pending.resolve(true); await navigation; await tick();
  assert.equal(context.modal.value, current); assert.equal(context.path.value, '/classes/class-b');
});

test('role withdrawal invalidates the old acquisition bridge and returns to an available workbench without a redirect loop', async t => {
  const bridge = { opened: 0, suspended: 0, destroyed: 0 }; let controls;
  const bridgeFactory = async () => ({
    async open(_classroom, input) { bridge.opened++; controls = input; },
    async syncSaved() { return { known: true }; },
    suspend() { bridge.suspended++; }, refreshReadiness() {}, destroy() { bridge.destroyed++; },
  });
  const { context, runtime, state, store, path, navigations } = await fixture(t, { admin: true, bridgeFactory });
  context.select('class-a', true); await tick(); runtime.attach({}, {}); await runtime.observe(store.selected, true);
  assert.equal(runtime.view.value, 'recording'); assert.equal(controls.isCurrent(), true); assert.equal(bridge.opened, 1);
  const originalClass = JSON.parse(JSON.stringify(store.selected));
  // runtime.ts deliberately fences both account and role changes synchronously:
  // it disposes the old bridge and sets view=home before workspace redirects.
  // A role change cannot retain or silently reactivate that old acquisition.
  state.member.role = 'observer'; await store.refresh(); await tick(); await tick();
  assert.equal(path.value, '/'); assert.equal(context.route.value.kind, 'home');
  assert.equal(store.selectedId, ''); assert.equal(runtime.view.value, 'home'); assert.equal(store.isAdmin, false);
  assert.equal(controls.isCurrent(), false); assert.equal(bridge.suspended, 1); assert.equal(bridge.destroyed, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(store.details['class-a'])), originalClass, 'permitted classroom recovery metadata remains available after role invalidation');
  assert.ok(navigations.length < 5); assert.deepEqual(state.writes, []);
  context.navigate('/recovery'); await tick(); path.value = '/classes/class-a/manage'; await tick(); await tick();
  assert.equal(path.value, '/'); assert.equal(runtime.view.value, 'home'); assert.equal(store.selectedId, '');
  assert.equal(context.checkRoute('/classes/class-a/manage'), false); assert.equal(controls.isCurrent(), false);
  assert.equal(context.select('class-a'), true); await tick();
  assert.equal(path.value, '/classes/class-a'); assert.equal(context.route.value.section, 'observe'); assert.equal(store.selectedId, 'class-a');
  assert.equal(runtime.view.value, 'home'); assert.equal(bridge.opened, 1); assert.equal(bridge.destroyed, 1);
  assert.ok(navigations.length < 7); assert.deepEqual(state.writes, []);
});

test('recovery return tracks only accepted pages after an attempted cross-class history navigation', async t => {
  const { context, runtime, path, store, acceptedPath, acceptedPaths } = await fixture(t);
  context.select('class-a'); await tick(); runtime.view.value = 'recording';
  assert.equal(acceptedPath.value, '/classes/class-a');
  context.navigate('/recovery'); await tick(); path.value = '/classes/class-b'; await tick(); await tick();
  assert.equal(path.value, '/recovery'); assert.equal(acceptedPath.value, '/classes/class-a');
  context.navigate(acceptedPath.value); await tick();
  assert.equal(path.value, '/classes/class-a'); assert.equal(store.selectedId, 'class-a'); assert.equal(runtime.view.value, 'recording');
  assert.ok(!acceptedPaths.includes('/classes/class-b')); assert.ok(!acceptedPaths.includes('/recovery'));
});

test('router precheck rejects leaving a dialog without invalidating the current pending class load', async t => {
  const pending = gate();
  const { context, store, path, acceptedPath, acceptedPaths, runtime } = await fixture(t, { detail: async (_id, value) => { await pending.promise; return value; } });
  context.select('class-a'); await tick(); context.open('messages');
  const currentModal = context.modal.value;
  assert.equal(context.checkRoute('/classes/class-b'), false);
  assert.equal(context.checkRoute('/classes/class-a'), true); // The router passes pathname, so query-only changes are harmless.
  assert.equal(path.value, '/classes/class-a'); assert.equal(context.modal.value, currentModal); assert.equal(store.selectedId, 'class-a');
  pending.resolve(); await tick(); await tick();
  assert.equal(store.selected.id, 'class-a'); assert.equal(context.loadingRoute.value, false); assert.equal(acceptedPath.value, '/classes/class-a');
  context.saved(); runtime.read(); assert.equal(context.checkRoute('/'), false);
  assert.equal(runtime.selection.value.classroom.id, 'class-a'); assert.equal(store.selectedId, 'class-a');
  runtime.clearReader(); assert.equal(context.checkRoute('/'), true);
  assert.equal(context.checkRoute('/missing-page'), false); assert.ok(!acceptedPaths.includes('/classes/class-b'));
});

test('message navigation from a reader keeps both layers and reports why the route cannot change', async t => {
  const { context, runtime, store } = await fixture(t);
  context.select('class-a'); await tick(); runtime.read(); context.open('messages');
  const currentModal = context.modal.value, reader = runtime.selection.value;
  await context.messageOpen('class-b', true);
  assert.equal(context.modal.value, currentModal); assert.equal(runtime.selection.value, reader); assert.equal(store.selectedId, 'class-a');
  assert.equal(context.path.value, '/classes/class-a'); assert.match(context.messageError.value, /先返回资料页/);
  context.saved(); assert.equal(context.messageError.value, '');
  await runtime.openMessages({}, { beforeNavigate: async () => { throw Error('原音保存仍待核对'); } });
  const guardedModal = context.modal.value; await context.messageOpen('class-b', false);
  assert.equal(context.modal.value, guardedModal); assert.equal(runtime.selection.value, reader); assert.match(context.messageError.value, /原音保存仍待核对/);
});
