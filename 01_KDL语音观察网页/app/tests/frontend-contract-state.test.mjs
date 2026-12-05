import { createMemoryCommandJournal } from './fixtures/command-journal.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { ApiClient } from '../frontend-pilot/src/api.ts';
import { ApiError } from '../frontend-pilot/src/contracts.ts';
import { useClassroomStore } from '../frontend-pilot/src/stores/classroom.ts';
import { useMaterialsStore } from '../frontend-pilot/src/stores/materials.ts';

const at = '2026-10-15T01:00:00.000Z';
const person = id => ({ id, role: 'observer', displayName: '虚构观察员' });
const classroom = (id, member = person('observer-a')) => ({ id, title: id, status: 'open', visibility: 'public', plannedStartAt: at, plannedEndAt: '2026-10-15T02:00:00.000Z',
  students: [{ id: 'student-a', name: '虚构学生', number: '1' }], members: [{ memberId: member.id, stage: 'practice', observation: { state: 'joined' } }],
  assignments: [], handoffs: [], indicatorIds: ['U001'], captureLeases: [] });
const workspace = (revision, member = person('observer-a')) => ({ protocol: 'kdl.online.v1', revision, member, members: [member],
  classes: ['class-a', 'class-b'].map(id => ({ ...classroom(id, member), joined: true, canJoin: false, studentCount: 1, memberCount: 1 })), rosters: [], invitations: [], indicators: [] });
const completeness = memberId => ({ classStatus: 'open', asOf: at, incomplete: true, missingAudio: 1, missingTranscript: 1,
  unknownMemberIds: [memberId], unfinishedMemberIds: [memberId], members: [{ memberId, observationState: 'joined', reportedAt: null, recording: null, pendingUploads: null, pendingProcessing: null }] });
const material = id => ({ id: 'source-' + id, classId: id, authorId: 'observer-a', studentIds: ['student-a'], audioReady: false, version: 1, firstTranscript: null, effectiveText: null,
  source: { sequence: 1, capturedAt: at, audio: { sha256: 'a'.repeat(64), byteLength: 3, mimeType: 'audio/webm' } }, revisions: [] });
const response = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const tick = () => new Promise(done => setTimeout(done, 0));
async function fixture(handler = () => null, initialize = true) {
  setActivePinia(createPinia());
  const state = { member: person('observer-a'), revision: 1, visible: ['class-a', 'class-b'], unjoined: [], requests: [], denied: [] };
  const api = new ApiClient(async (path, init) => {
    state.requests.push({ path, init }); const supplied = await handler(path, init, state); if (supplied) return supplied;
    if (path.endsWith('/session')) return response({ protocol: 'kdl.online.v1', member: state.member, csrfToken: 'fixture-session-' + state.member.id });
    if (path.endsWith('/workspace')) { const value = workspace(state.revision, state.member); value.classes = value.classes.filter(c => state.visible.includes(c.id)).map(c => ({ ...c, joined: !state.unjoined.includes(c.id) })); return response(value); }
    const match = path.match(/^\/api\/online\/classes\/([^/]+)(?:\/(materials|evidence))?$/);
    if (match) { const [, id, kind] = match;
      if (kind === 'materials') return response({ protocol: 'kdl.shared.v1', classId: id, materials: [material(id)], state: completeness(state.member.id) });
      if (kind === 'evidence') return response({ protocol: 'kdl.evidence.v1', classId: id, bundles: [] });
      return response({ protocol: 'kdl.online.v1', revision: state.revision, classroom: classroom(id, state.member) });
    }
    if (path.startsWith('/api/online/interviews?')) return response({ schema: 'kdl.interview.v1', interviews: [] });
    throw Error('Unexpected test request: ' + path);
  });
  api.onDenied = (status, path) => state.denied.push({ status, path });
  const classes = useClassroomStore(), materials = useMaterialsStore(); const commands=createMemoryCommandJournal(); classes.configure(api,commands); materials.configure(api,commands);
  if (initialize) await classes.refresh();
  return { api, classes, materials, state };
}

test('a new workspace denying a never-cached class fences its in-flight detail', async () => {
  const gate = deferred(); let slow = false;
  const { classes, state } = await fixture(path => slow && path.endsWith('/class-a') ? gate.promise : null);
  slow = true; const pending = classes.getClass('class-a'), rejection = assert.rejects(pending, { name: 'AbortError' }); await tick();
  state.visible = ['class-b']; state.revision = 2; await classes.readWorkspace();
  gate.resolve(response({ protocol: 'kdl.online.v1', revision: 1, classroom: classroom('class-a') })); await rejection;
  assert.equal(classes.details['class-a'], undefined);
});

test('a class response older than the observed global revision cannot refill a cache', async () => {
  const gate = deferred(); let slow = false;
  const { classes, state } = await fixture(path => slow && path.endsWith('/class-a') ? gate.promise : null);
  slow = true; const pending = classes.getClass('class-a'), rejection = assert.rejects(pending, { name: 'AbortError' }); await tick();
  state.revision = 5; await classes.readWorkspace(); gate.resolve(response({ protocol: 'kdl.online.v1', revision: 1, classroom: classroom('class-a') })); await rejection;
  assert.equal(classes.details['class-a'], undefined); assert.equal(classes.workspace.revision, 5);
});

test('current permission denial invalidates an already-cached classroom', async () => {
  let denied = false; const { classes } = await fixture(path => denied && path.endsWith('/class-a') ? response({ error: { code: 'ONLINE_FORBIDDEN' } }, 403) : null);
  await classes.getClass('class-a'); denied = true; await assert.rejects(classes.getClass('class-a'), error => error instanceof ApiError && error.status === 403);
  assert.equal(classes.details['class-a'], undefined);
});

test('loss of joined membership clears shared originals even without a subsequent HTTP denial', async () => {
  const { classes, materials, state } = await fixture(); await materials.load('class-a'); assert.ok(materials.snapshot);
  state.revision = 2; state.unjoined = ['class-a']; await classes.readWorkspace();
  assert.equal(materials.snapshot, null); assert.equal(materials.loading, false);
});

test('clearing an account synchronously clears shared material and interview caches', async () => {
  const { classes, materials } = await fixture(); await materials.load('class-a'); classes.clear();
  assert.equal(materials.snapshot, null); assert.equal(materials.error, '');
});

test('a not-yet-read workspace is unknown rather than an explicit membership denial', async () => {
  const { classes, materials } = await fixture(() => null, false); await materials.load('class-a');
  assert.equal(classes.workspace, null); assert.equal(materials.snapshot.classroom.id, 'class-a');
  await classes.refresh(); assert.equal(materials.snapshot, null); // The now-known account must acquire a fresh view.
});

test('an old class audio 404 cannot clear a new class cache or run current permission callbacks', async () => {
  const gate = deferred(); const { materials, state } = await fixture(path => path.endsWith('/audio') ? gate.promise : null);
  await materials.load('class-a'); const pending = materials.detailRequest('class-a', '/api/online/materials/source-class-a/audio', { binary: true }), rejection = assert.rejects(pending, { name: 'AbortError' });
  await materials.load('class-b'); gate.resolve(response({ error: { code: 'ONLINE_MATERIAL_NOT_FOUND' } }, 404)); await rejection;
  assert.equal(materials.snapshot.classroom.id, 'class-b'); assert.deepEqual(state.denied, []);
});

test('an old list denial cannot erase the newly loaded class', async () => {
  const gate = deferred(); const { materials, state } = await fixture(path => path.endsWith('/class-a/materials') ? gate.promise : null);
  const pending = materials.load('class-a'), rejection = assert.rejects(pending, { name: 'AbortError' }); await tick();
  await materials.load('class-b'); gate.resolve(response({ error: { code: 'ONLINE_MATERIAL_FORBIDDEN' } }, 403)); await rejection;
  assert.equal(materials.snapshot.classroom.id, 'class-b'); assert.deepEqual(state.denied, []);
});

test('a superseded class read quietly preserves the last valid material view', async () => {
  const gate = deferred(); let slow = false;
  const { classes, materials } = await fixture(path => { if (slow && path.endsWith('/class-a')) { slow = false; return gate.promise; } return null; });
  await materials.load('class-a'); const previous = materials.snapshot;
  slow = true; const pending = materials.load('class-a'), rejection = assert.rejects(pending, { name: 'AbortError' }); await tick();
  await classes.getClass('class-a'); gate.resolve(response({ protocol: 'kdl.online.v1', revision: 1, classroom: classroom('class-a') })); await rejection;
  assert.equal(materials.snapshot, previous); assert.equal(materials.error, ''); assert.equal(materials.loading, false);
});

for (const status of [200, 503]) test('an old account write ending with HTTP ' + status + ' cannot clear a new write indicator', async () => {
  const first = deferred(), second = deferred(); let count = 0;
  const { classes, state } = await fixture(path => path.endsWith('/commands') ? (++count === 1 ? first.promise : second.promise) : null);
  const oldWrite = classes.act('joinClass', { classId: 'class-a' }), rejection = assert.rejects(oldWrite, { name: 'AbortError' }); await tick();
  classes.clear(); state.member = person('observer-b'); await classes.refresh();
  const newWrite = classes.act('joinClass', { classId: 'class-b' }); await tick(); assert.equal(classes.writing, true);
  first.resolve(response(status === 200 ? { protocol: 'kdl.online.v1', revision: 2, result: {} } : { error: { code: 'UNAVAILABLE' } }, status)); await rejection;
  assert.equal(classes.writing, true); assert.equal(classes.error, ''); assert.equal(classes.member.id, 'observer-b');
  state.revision = 2; second.resolve(response({ protocol: 'kdl.online.v1', revision: 2, result: {} })); await newWrite;
  assert.equal(classes.writing, false);
});

test('queued commands freeze caller payload and operation ID before waiting', async () => {
  const gate = deferred(), writes = [];
  const { classes, state } = await fixture((path, init, current) => {
    if (!path.endsWith('/commands')) return null; writes.push(JSON.parse(init.body));
    if (writes.length === 1) return gate.promise; current.revision = 3; return response({ protocol: 'kdl.online.v1', revision: 3, result: {} });
  });
  const first = classes.command('joinClass', { classId: 'class-a' }); await tick();
  const payload = { classId: 'class-b', studentIds: ['student-a'] }, options = { operationId: 'fixed-operation' };
  const second = classes.command('claimStudents', payload, options); payload.studentIds.push('foreign-student'); options.operationId = 'changed-operation';
  state.revision = 2; gate.resolve(response({ protocol: 'kdl.online.v1', revision: 2, result: {} })); await Promise.all([first, second]);
  assert.deepEqual(writes[1].payload.studentIds, ['student-a']); assert.equal(writes[1].operationId, 'fixed-operation'); assert.equal(writes[1].expectedRevision, 2);
});

test('manual replay rejects a changed explicit operation payload without losing the original request', async () => {
  const writes = []; let lose = true;
  const { classes } = await fixture((path, init, state) => {
    if (!path.endsWith('/commands')) return null; writes.push(JSON.parse(init.body)); state.revision = 2;
    if (lose) { lose = false; throw Error('fictional lost response'); }
    return response({ protocol: 'kdl.online.v1', revision: 2, result: {} });
  });
  await assert.rejects(classes.command('joinClass', { classId: 'class-a' }, { operationId: 'fixed-replay' }));
  await assert.rejects(classes.command('joinClass', { classId: 'class-b' }, { operationId: 'fixed-replay' }), error => error.code === 'OPERATION_ID_REUSED');
  assert.equal(writes.length, 1); await classes.command('joinClass', { classId: 'class-a' }, { operationId: 'fixed-replay' });
  assert.deepEqual(writes[1], writes[0]);
});

for (const receipt of [{ revision: 2 }, { revision: -1, result: {} }, { revision: 2.5, result: {} }]) test('an unverifiable successful receipt remains unknown and reuses its original request: ' + JSON.stringify(receipt), async () => {
  const writes = [];
  const { classes } = await fixture((path, init, state) => {
    if (!path.endsWith('/commands')) return null; writes.push(JSON.parse(init.body)); state.revision = 2;
    return response({ protocol: 'kdl.online.v1', ...(writes.length === 1 ? receipt : { revision: 2, result: {} }) });
  });
  await assert.rejects(classes.command('joinClass', { classId: 'class-a' }), error => error.uncertain === true);
  await classes.command('joinClass', { classId: 'class-a' }); assert.deepEqual(writes[1], writes[0]);
});

test('historical successful receipts read current class state without moving the global version backwards', async () => {
  let writes = 0; const { classes, state } = await fixture((path, init, current) => {
    if (path.endsWith('/commands')) { writes++; if (writes === 1) return response({ protocol: 'kdl.online.v1', revision: 2, result: { title: '旧回执' } }); assert.equal(JSON.parse(init.body).expectedRevision, 5); current.revision = 6; return response({ protocol: 'kdl.online.v1', revision: 6, result: {} }); }
    if (path.endsWith('/class-a')) return response({ protocol: 'kdl.online.v1', revision: current.revision, classroom: { ...classroom('class-a'), title: '当前课堂' } }); return null;
  });
  state.revision = 5; await classes.readWorkspace(); const result = await classes.command('joinClass', { classId: 'class-a' });
  assert.equal(result.title, '旧回执'); assert.equal(classes.details['class-a'].title, '当前课堂'); assert.equal(classes.workspace.revision, 5);
  await classes.command('joinClass', { classId: 'class-b' });
});

test('reportPresence preserves the unchanged global revision for the next ordinary command', async () => {
  const writes = []; const { classes } = await fixture((path, init) => {
    if (!path.endsWith('/commands')) return null; const input = JSON.parse(init.body); writes.push(input);
    return response({ protocol: 'kdl.online.v1', revision: input.command === 'reportPresence' ? 1 : 2, result: { reportedAt: at } });
  });
  await classes.command('reportPresence', { classId: 'class-a', deviceId: 'fixture-device', recording: false }); await classes.command('joinClass', { classId: 'class-b' });
  assert.equal(writes[1].expectedRevision, 1);
});

test('materials retain null member state, missing first words and incomplete interview originals', async () => {
  const incomplete = { id: 'interview-a', classId: 'class-a', authorId: 'observer-a', createdAt: at, state: 'completed', completeAudio: false,
    missingSequenceCount: 5, missingSequenceRanges: [{ start: 2, end: 6 }], pendingAudioChunkIds: ['chunk-a'], segments: [{ studentIds: ['student-a'] }],
    turns: [{ id: 'turn-a', version: 2, effectiveText: '虚构人工说明', firstFinal: null, manualOriginal: { text: '虚构人工说明' }, history: [], identity: null }] };
  const { materials } = await fixture(path => path.startsWith('/api/online/interviews?') ? response({ schema: 'kdl.interview.v1', interviews: [incomplete] }) : null);
  const saved = await materials.load('class-a');
  assert.equal(saved.state.members[0].pendingUploads, null); assert.equal(saved.state.members[0].recording, null); assert.equal(saved.materials[0].effectiveText, null);
  assert.equal(saved.interviews[0].completeAudio, false); assert.equal(saved.interviews[0].missingSequenceCount, 5); assert.equal(saved.interviews[0].turns[0].firstFinal, null);
});

test('an older material service omitting completeness remains explicitly unknown', async () => {
  const { materials } = await fixture(path => path.endsWith('/materials') ? response({ protocol: 'kdl.shared.v1', classId: 'class-a', materials: [material('class-a')] }) : null);
  const saved = await materials.load('class-a'); assert.equal(saved.state, null);
});
