import { createMemoryCommandJournal } from './fixtures/command-journal.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { ApiClient } from '../frontend-pilot/src/api.ts';
import { useClassroomStore } from '../frontend-pilot/src/stores/classroom.ts';

const member = { id: 'fictional-a', displayName: '虚构观察员', role: 'observer' };
const at = '2026-10-16T01:00:00.000Z';
const classroom = id => ({ id, title: id, status: 'open', visibility: 'public', plannedStartAt: at, plannedEndAt: at,
  students: [{ id: 'fictional-student', name: '虚构学生', number: 1 }], members: [{ memberId: member.id, stage: 'P4', observation: { state: 'observing' } }, { memberId: 'fictional-other', stage: 'P4', observation: { state: 'joined' } }],
  assignments: [], handoffs: [], indicatorIds: [], captureLeases: [] });
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const tick = () => new Promise(done => setTimeout(done, 0));
async function fixture(options = {}) {
  setActivePinia(createPinia());
  const state = { revision: 1, joined: true, invitations: [], classes: { 'class-a': classroom('class-a'), 'class-b': classroom('class-b') }, reads: [] };
  const store = useClassroomStore(); store.configureJournal(createMemoryCommandJournal());
  store.configure(new ApiClient(async (path, init) => {
    state.reads.push(path);
    if (path.endsWith('/session')) return json({ protocol: 'kdl.online.v1', member, csrfToken: 'fictional-session' });
    if (path.endsWith('/workspace')) return json({ protocol: 'kdl.online.v1', revision: state.revision, member, members: [member], rosters: [], indicators: [], invitations: state.invitations,
      classes: Object.values(state.classes).map(c => ({ ...c, joined: state.joined, canJoin: !state.joined, studentCount: 1, memberCount: 1 })) });
    await options.beforeDetail?.(path, init);
    return json({ protocol: 'kdl.online.v1', revision: state.revision, classroom: state.classes[path.split('/').at(-1)] });
  }));
  await store.refresh(); return { store, state };
}

test('notification badge keeps the original incoming invitation, handoff and unfinished closing semantics', async () => {
  const { store, state } = await fixture();
  state.invitations = [{ id: 'invite-a', status: 'pending', toMemberId: member.id }, { id: 'invite-other', status: 'pending', toMemberId: 'fictional-other' }];
  state.classes['class-a'].handoffs = [
    { id: 'incoming', status: 'pending', fromMemberId: 'fictional-other', toMemberId: member.id, studentIds: ['fictional-student'] },
    { id: 'outgoing', status: 'pending', fromMemberId: member.id, toMemberId: 'fictional-other', studentIds: ['fictional-student'] }];
  state.classes['class-b'].status = 'closing';
  await store.readWorkspace(); await store.refreshMessages();
  assert.equal(store.pendingMessageCount, 3); assert.equal(store.selectedId, '');
  state.revision++; state.invitations[0].status = 'declined'; state.classes['class-a'].handoffs[0].status = 'declined';
  state.classes['class-b'].members[0].observation.state = 'completed';
  await store.readWorkspace(); await store.refreshMessages(); assert.equal(store.pendingMessageCount, 0);
  assert.equal(store.messageClasses[0].handoffs.some(h => h.id === 'outgoing'), true);
});

test('foreground navigation adopts a pending notification read once without a duplicate request', async () => {
  let release; const pending = new Promise(done => { release = done; });
  const { store, state } = await fixture({ beforeDetail: path => path.endsWith('/class-a') ? pending : undefined });
  const refreshing = store.refreshMessages(); await tick(); const selecting = store.selectClass('class-a'); await tick();
  assert.equal(state.reads.filter(path => path.endsWith('/class-a')).length, 1);
  release(); await Promise.all([refreshing, selecting]); assert.equal(store.selected.id, 'class-a');
});

test('notification reads never supersede a pending foreground class load', async () => {
  let release; const pending = new Promise(done => { release = done; });
  const { store, state } = await fixture({ beforeDetail: path => path.endsWith('/class-a') ? pending : undefined });
  const selecting = store.selectClass('class-a'); await tick(); await store.refreshMessages();
  assert.equal(state.reads.filter(path => path.endsWith('/class-a')).length, 1);
  release(); await selecting; assert.equal(store.selected.id, 'class-a');
});

test('membership loss and account clearing remove previously cached pending notifications', async () => {
  const { store, state } = await fixture(); state.classes['class-a'].status = 'closing';
  await store.refreshMessages(); assert.equal(store.pendingMessageCount, 1);
  state.revision++; state.joined = false; await store.readWorkspace();
  assert.equal(store.pendingMessageCount, 0); assert.equal(store.messageClasses.length, 0);
  store.clear(); assert.equal(store.pendingMessageCount, 0);
});
