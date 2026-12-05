import { createMemoryCommandJournal } from './fixtures/command-journal.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { ApiClient } from '../frontend-pilot/src/api.ts';
import { ApiError, classroom } from '../frontend-pilot/src/contracts.ts';
import { useClassroomStore } from '../frontend-pilot/src/stores/classroom.ts';
import { useMaterialsStore } from '../frontend-pilot/src/stores/materials.ts';
const member = { id: 'observer-a', displayName: '虚构观察员', role: 'observer' };
const c = id => ({ id, title: id, status: 'open', visibility: 'public', plannedStartAt: new Date().toISOString(), plannedEndAt: new Date(Date.now() + 60000).toISOString(),
  students: [{ id: 'student-a', name: '示例学生', number: 1 }], members: [{ memberId: member.id, stage: 'practice', observation: { state: 'joined' } }], assignments: [], handoffs: [], indicatorIds: ['U001'], captureLeases: [] });
const workspace = (revision = 1) => ({ protocol: 'kdl.online.v1', revision, member, members: [member], classes: ['class-a', 'class-b'].map(id => ({ ...c(id), joined: true, canJoin: false, studentCount: 1, memberCount: 1 })), rosters: [], invitations: [], indicators: [{ id: 'U001', name: '示例指标', label: '示例指标' }] });
const response = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function setup(fetcher) { setActivePinia(createPinia()); const api = new ApiClient(fetcher), store = useClassroomStore(), materials = useMaterialsStore(); const commands=createMemoryCommandJournal(); store.configure(api,commands); materials.configure(api,commands); return { api, store, materials }; }
async function initialized(handler = () => null) {
  const state = setup(async (path, init) => await handler(path, init) ?? response(path.endsWith('/session') ? { protocol: 'kdl.online.v1', csrfToken: 'fictional-csrf', member }
    : path.endsWith('/workspace') ? workspace() : { protocol: 'kdl.online.v1', revision: 1, classroom: c(path.split('/').at(-1)) }));
  await state.store.refresh(); return state;
}
test('slow class A never selects itself after navigating to B', async () => {
  const slow = deferred();
  const { store } = await initialized(path => path.endsWith('/class-a') ? slow.promise : null);
  const a = store.selectClass('class-a'); await store.selectClass('class-b');
  slow.resolve(response({ protocol: 'kdl.online.v1', revision: 1, classroom: c('class-a') })); await a;
  assert.equal(store.selectedId, 'class-b'); assert.equal(store.selected.id, 'class-b'); assert.equal(store.loading, false);
});
test('data-only reads cannot navigate away from selected class', async () => {
  const { store } = await initialized(); await store.selectClass('class-b'); await store.getClass('class-a'); assert.equal(store.selected.id, 'class-b');
});
test('logout invalidates in-flight protected data and loading state', async () => {
  const slow = deferred(); const { store } = await initialized(path => path.endsWith('/class-a') ? slow.promise : null);
  const load = store.selectClass('class-a'); store.clear(); slow.resolve(response({ protocol: 'kdl.online.v1', revision: 1, classroom: c('class-a') })); await load;
  assert.equal(store.member, null); assert.deepEqual(store.details, {}); assert.equal(store.loading, false);
});
test('classroom response cannot contain duplicate owners or foreign students', () => {
  const duplicate = c('class-a'); duplicate.assignments = [{ studentId: 'student-a', memberId: member.id }, { studentId: 'student-a', memberId: member.id }];
  assert.throws(() => classroom(duplicate, 'class-a')); const foreign = c('class-a'); foreign.assignments = [{ studentId: 'other', memberId: member.id }]; assert.throws(() => classroom(foreign, 'class-a'));
});
test('uncertain write keeps operation ID and original expected revision for manual replay', async () => {
  const writes = []; let fail = true, currentRevision = 1;
  const { store } = await initialized((path, init) => {
    if (path.endsWith('/workspace')) return response(workspace(currentRevision));
    if (path.endsWith('/class-a')) return response({ protocol: 'kdl.online.v1', revision: currentRevision, classroom: c('class-a') });
    if (!path.endsWith('/commands')) return null; writes.push(JSON.parse(init.body));
    currentRevision = 2;
    if (fail) { fail = false; throw Error('response lost'); }
    return response({ protocol: 'kdl.online.v1', revision: 2, result: { saved: true } });
  });
  await assert.rejects(store.command('joinClass', { classId: 'class-a' }), ApiError);
  await store.command('joinClass', { classId: 'class-a' }); assert.deepEqual(writes[0], writes[1]); assert.equal(writes.length, 2);
});
test('commands are serialized without automatically repeating failures', async () => {
  const gate = deferred(), writes = [];
  const { store } = await initialized((path, init) => {
    if (!path.endsWith('/commands')) return null;
    writes.push(JSON.parse(init.body)); return writes.length === 1 ? gate.promise : response({ protocol: 'kdl.online.v1', revision: 3, result: {} });
  });
  const first = store.command('joinClass', { classId: 'class-a' }), second = store.command('joinClass', { classId: 'class-b' });
  await new Promise(r => setTimeout(r, 0)); assert.equal(writes.length, 1);
  gate.resolve(response({ protocol: 'kdl.online.v1', revision: 2, result: {} })); await Promise.all([first, second]); assert.equal(writes.length, 2); assert.equal(writes[1].expectedRevision, 2);
});
test('stale workspace cannot erase newer class revision', async () => {
  let version = 1;
  const { store } = await initialized(path => path.endsWith('/class-a') ? response({ protocol: 'kdl.online.v1', revision: 5, classroom: { ...c('class-a'), title: 'new' } }) : path.endsWith('/workspace') ? response(workspace(version)) : null);
  await store.selectClass('class-a'); version = 2; await store.readWorkspace(); assert.equal(store.selected.title, 'new');
});
test('material results from prior class are rejected after a class switch', async () => {
  const gate = deferred();
  const { materials } = await initialized(path => path.endsWith('/class-a/materials') ? gate.promise
    : path.endsWith('/materials') ? response({ protocol: 'kdl.shared.v1', classId: 'class-b', materials: [] })
    : path.endsWith('/evidence') ? response({ protocol: 'kdl.evidence.v1', classId: 'class-b', bundles: [] })
    : path.includes('/interviews?') ? response({ schema: 'kdl.interview.v1', interviews: [] }) : null);
  const first = materials.load('class-a'); const rejection = assert.rejects(first, { name: 'AbortError' }); await new Promise(r => setTimeout(r, 0));
  await materials.load('class-b'); gate.resolve(response({ protocol: 'kdl.shared.v1', classId: 'class-a', materials: [] })); await rejection;
  assert.equal(materials.snapshot.classroom.id, 'class-b');
});
test('wrong-class material cannot appear in current list', async () => {
  const { materials } = await initialized(path => path.endsWith('/materials') ? response({ protocol: 'kdl.shared.v1', classId: 'class-b', materials: [] }) : null);
  await assert.rejects(materials.load('class-a')); assert.equal(materials.snapshot, null);
});
test('permissions failure clears protected material cache', async () => {
  let denied = false;
  const { materials } = await initialized(path => path.endsWith('/materials') ? denied ? response({ error: { code: 'ONLINE_NOT_FOUND' } }, 404) : response({ protocol: 'kdl.shared.v1', classId: 'class-a', materials: [] })
    : path.endsWith('/evidence') ? response({ protocol: 'kdl.evidence.v1', classId: 'class-a', bundles: [] })
    : path.includes('/interviews?') ? response({ schema: 'kdl.interview.v1', interviews: [] }) : null);
  await materials.load('class-a'); assert.ok(materials.snapshot); denied = true; await assert.rejects(materials.load('class-a')); assert.equal(materials.snapshot, null);
});

test('late detail audio response cannot return after closing or switching classroom', async () => {
  const gate = deferred();
  const { materials } = await initialized(path => path.endsWith('/materials') ? response({ protocol: 'kdl.shared.v1', classId: 'class-a', materials: [] })
    : path.endsWith('/evidence') ? response({ protocol: 'kdl.evidence.v1', classId: 'class-a', bundles: [] })
    : path.includes('/interviews?') ? response({ schema: 'kdl.interview.v1', interviews: [] })
    : path.endsWith('/audio') ? gate.promise : null);
  await materials.load('class-a');
  const audio = materials.detailRequest('class-a', '/api/online/materials/source-a/audio', { binary: true });
  const rejection = assert.rejects(audio, { name: 'AbortError' }); materials.clear();
  gate.resolve(new Response(new Uint8Array([1, 2, 3]))); await rejection;
  assert.equal(materials.snapshot, null);
});

test('details permission loss clears originals and revision views', async () => {
  const { materials } = await initialized(path => path.endsWith('/materials') ? response({ protocol: 'kdl.shared.v1', classId: 'class-a', materials: [] })
    : path.endsWith('/evidence') ? response({ protocol: 'kdl.evidence.v1', classId: 'class-a', bundles: [] })
    : path.includes('/interviews?') ? response({ schema: 'kdl.interview.v1', interviews: [] })
    : path.endsWith('/audio') ? response({ error: { code: 'FORBIDDEN' } }, 403) : null);
  await materials.load('class-a'); await assert.rejects(materials.detailRequest('class-a', '/api/online/materials/source-a/audio', { binary: true })); assert.equal(materials.snapshot, null);
});

test('local metadata retains existing identities and rejects another account source', async () => {
  const { localMetadata } = await import('../frontend-pilot/src/local-contracts.ts');
  const original = { candidates: ['蓝01'], classes: [{ id: 'original-class', title: '原本地课', observer: 'owner-a', createdAt: '2026-10-01T00:00:00Z', selected: ['蓝01'], extraHistory: { original: true } }], candidateTones: { 蓝01: 'blue' }, revision: 7 };
  const before = JSON.stringify(original); assert.equal(localMetadata(original, 'owner-a').classes[0].id, 'original-class'); assert.equal(JSON.stringify(original), before);
  assert.throws(() => localMetadata(original, 'owner-b')); assert.throws(() => localMetadata({ ...original, classes: [...original.classes, ...original.classes] }, 'owner-a'));
});
