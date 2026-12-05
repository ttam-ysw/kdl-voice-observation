import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { collectionFixture, digest } from './helpers/collection-fixture.mjs';
import { changeMember } from '../backend/m025-members.mjs';
import { workspace, classroom, materials } from '../frontend-pilot/src/contracts.ts';

test('legacy v1 envelopes and current Vue runtime validators agree on actual HTTPS responses', async t => {
  const f = await collectionFixture(t), c = await f.seed(), api = f.clients.get('alice').api;
  const old = await f.raw('alice', '/api/online/workspace');
  assert.equal(old.status, 200); assert.equal(old.value.protocol, 'kdl.online.v1');
  assert.equal(workspace(old.value).member.id, 'alice');
  const current = await api.request('/api/online/classes/' + c.id);
  assert.equal(classroom(current.classroom, c.id).assignments[0].memberId, 'alice');
  const list = await api.request('/api/online/classes/' + c.id + '/materials');
  assert.deepEqual(materials(list, c.id), []);
  assert.equal((await f.raw('outsider', '/api/online/classes/' + c.id + '/materials')).status, 404);
  const rejected = await f.raw('alice', '/api/online/commands', { method: 'POST', json: {}, headers: { 'x-csrf-token': '' } });
  assert.equal(rejected.status, 403); assert.equal(rejected.value.error.automaticRetry, false);
  assert.equal((await f.raw('alice', '/api/online/classes/local:fictional')).status, 404);
  assert.equal((await f.raw(null, '/api/online/workspace')).status, 401);
});

test('aborted and failed audio uploads preserve pending source; successful replays preserve original bytes', async t => {
  const f = await collectionFixture(t), c = await f.seed(), source = await f.source(c);
  const path = '/api/online/materials/' + source.captureId + '/audio';
  const partial = f.partialUpload('alice', path, source.audio, source.type);
  await partial.admitted;
  assert.equal((await f.raw('bob', '/api/online/classes/' + c.id)).status, 200);
  assert.equal(f.shared.material('alice', source.captureId).audioReady, false);
  await partial.abort();
  // Wait for reader cleanup via a harmless rejected request, not a guessed sleep.
  for (let attempt = 0; attempt < 10; attempt++) {
    const probe = await f.raw('alice', '/api/online/commands', { method: 'POST', json: {} });
    if (probe.status === 400) break;
    assert.ok([429, 503].includes(probe.status));
    assert.ok(attempt < 9, 'aborted upload must release its admission slot');
  }
  const control = new DatabaseSync(join(f.directory, 'shared-materials.sqlite'));
  t.after(() => control.close());
  control.exec("CREATE TRIGGER fictional_disk_failure BEFORE UPDATE OF audio ON shared_materials BEGIN SELECT RAISE(ABORT,'FICTIONAL_STORAGE_FAILURE'); END");
  const failed = await f.raw('alice', path, { method: 'PUT', bytes: source.audio, contentType: source.type });
  assert.equal(failed.status, 500); assert.equal(failed.value.error.automaticRetry, false);
  assert.equal(f.shared.material('alice', source.captureId).audioReady, false);
  assert.equal((await f.raw('alice', path)).status, 409);
  control.exec('DROP TRIGGER fictional_disk_failure');
  await assert.rejects(f.raw('alice', path, { method: 'PUT', bytes: source.audio, contentType: source.type, loseResponse: true }),
    /FICTIONAL_RESPONSE_LOST_AFTER_COMMIT/);
  assert.equal(f.shared.material('alice', source.captureId).audioReady, true);
  assert.equal((await f.raw('alice', path, { method: 'PUT', bytes: source.audio, contentType: source.type })).status, 200);
  const changed = await f.raw('alice', path, { method: 'PUT', bytes: Buffer.alloc(source.audio.length), contentType: source.type });
  assert.equal(changed.status, 409);
  const selected = await f.raw('bob', path, { headers: { range: 'bytes=2-7' } });
  assert.equal(selected.status, 206); assert.deepEqual(selected.bytes, source.audio.subarray(2, 8));
  const whole = await f.raw('alice', path);
  assert.equal(digest(whole.bytes), source.metadata.source.audio.sha256);
  const vueBytes = await f.clients.get('alice').api.request(path, { binary: true });
  assert.equal(digest(Buffer.from(vueBytes)), source.metadata.source.audio.sha256);
});

test('lost transcript and revision responses reconcile after server restart without overwriting first text', async t => {
  const f = await collectionFixture(t), c = await f.seed(), source = await f.source(c);
  const path = '/api/online/materials/' + source.captureId;
  await f.raw('alice', path + '/audio', { method: 'PUT', bytes: source.audio, contentType: source.type });
  const first = { text: '虚构首次文字：我提醒了队友。', textSource: 'manual' };
  await assert.rejects(f.raw('alice', path + '/transcript', { method: 'PUT', json: first, loseResponse: true }),
    /FICTIONAL_RESPONSE_LOST_AFTER_COMMIT/);
  const before = await f.raw('alice', path);
  const revision = { operationId: 'revision-response-lost', expectedVersion: before.value.material.version, text: '虚构人工修订文字。' };
  await assert.rejects(f.raw('alice', path + '/revisions', { method: 'POST', json: revision, loseResponse: true }),
    /FICTIONAL_RESPONSE_LOST_AFTER_COMMIT/);
  await f.stop();
  const reopened = await collectionFixture(t, { directory: f.directory, accounts: f.accounts });
  await reopened.connect('alice');
  assert.equal((await reopened.raw('alice', path + '/transcript', { method: 'PUT', json: first })).status, 200);
  const replay = await reopened.raw('alice', path + '/revisions', { method: 'POST', json: revision });
  assert.equal(replay.status, 200); assert.equal(replay.value.material.revisions.length, 1);
  assert.deepEqual(replay.value.material.firstTranscript, first);
  assert.equal(replay.value.material.effectiveText, revision.text);
  assert.equal(digest((await reopened.raw('alice', path + '/audio')).bytes), digest(source.audio));
  assert.equal((await reopened.raw('alice', path + '/transcript', { method: 'PUT', json: { ...first, text: '不同首次文字' } })).status, 409);
});

test('simultaneous claims through HTTPS and stale writes have one owner and explicit conflict', async t => {
  const f = await collectionFixture(t), c = await f.seed();
  const revision = (await f.clients.get('alice').api.request('/api/online/workspace')).revision;
  const requests = ['alice', 'bob'].map(actor => f.raw(actor, '/api/online/commands', { method: 'POST', json: {
    operationId: randomUUID(), expectedRevision: revision, command: 'claimStudents',
    payload: { classId: c.id, studentIds: [c.students[1].id] } } }));
  const responses = await Promise.all(requests);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  const detail = await f.clients.get('bob').api.request('/api/online/classes/' + c.id);
  const checked = classroom(detail.classroom, c.id);
  assert.equal(checked.assignments.filter(a => a.studentId === c.students[1].id).length, 1);
  const conflict = responses.find(r => r.status === 409);
  assert.equal(conflict.value.error.code, 'ONLINE_CONFLICT'); assert.equal(conflict.value.error.automaticRetry, false);
});

test('committed command response can be manually replayed after restart and changed payload is rejected', async t => {
  const f = await collectionFixture(t), c = await f.seed();
  const input = { operationId: 'claim-response-lost', expectedRevision: f.online.workspace('bob').revision,
    command: 'claimStudents', payload: { classId: c.id, studentIds: [c.students[1].id] } };
  await assert.rejects(f.raw('bob', '/api/online/commands', { method: 'POST', json: input, loseResponse: true }),
    /FICTIONAL_RESPONSE_LOST_AFTER_COMMIT/);
  await f.stop();
  const reopened = await collectionFixture(t, { directory: f.directory, accounts: f.accounts }); await reopened.connect('bob');
  const revision = reopened.online.workspace('bob').revision;
  assert.equal((await reopened.raw('bob', '/api/online/commands', { method: 'POST', json: input })).status, 200);
  assert.equal(reopened.online.workspace('bob').revision, revision);
  assert.equal((await reopened.raw('bob', '/api/online/commands', { method: 'POST', json: {
    ...input, payload: { ...input.payload, studentIds: [c.students[0].id] } } })).status, 409);
});

test('current membership and role still protect readbacks and successful privileged receipts', async t => {
  const f = await collectionFixture(t), c = await f.seed(), source = await f.source(c);
  const path = '/api/online/materials/' + source.captureId;
  await f.raw('alice', path + '/audio', { method: 'PUT', bytes: source.audio, contentType: source.type });
  await f.raw('alice', path + '/transcript', { method: 'PUT', json: { text: '虚构首次文字', textSource: 'manual' } });
  const original = await f.raw('admin', path);
  const edit = { operationId: 'privileged-revision', expectedVersion: original.value.material.version, text: '虚构管理员修订' };
  assert.equal((await f.raw('admin', path + '/revisions', { method: 'POST', json: edit })).status, 200);
  await f.command('admin', 'setRole', { memberId: 'bob', role: 'admin' });
  await f.command('bob', 'setRole', { memberId: 'admin', role: 'observer' });
  assert.equal((await f.raw('admin', path + '/revisions', { method: 'POST', json: edit })).status, 403);
  changeMember(f.directory, 'revoke', 'alice');
  assert.equal((await f.raw('alice', path + '/audio')).status, 401);
  assert.equal((await f.raw('alice', path + '/transcript', { method: 'PUT', json: { text: '虚构首次文字', textSource: 'manual' } })).status, 401);
});

test('handoff through HTTPS keeps original owner until acceptance and replays do not transfer twice', async t => {
  const f = await collectionFixture(t), c = await f.seed(), studentId = c.students[0].id;
  const sent = await f.command('alice', 'sendHandoff', { classId: c.id, studentIds: [studentId], toMemberId: 'bob' });
  assert.equal(f.online.classDetails('bob', c.id).classroom.assignments[0].memberId, 'alice');
  const input = { operationId: 'handoff-accept-response-lost', expectedRevision: f.online.workspace('bob').revision,
    command: 'respondHandoff', payload: { classId: c.id, handoffId: sent.result.id, action: 'accept' } };
  await assert.rejects(f.raw('bob', '/api/online/commands', { method: 'POST', json: input, loseResponse: true }),
    /FICTIONAL_RESPONSE_LOST_AFTER_COMMIT/);
  const revision = f.online.workspace('bob').revision;
  assert.equal((await f.raw('bob', '/api/online/commands', { method: 'POST', json: input })).status, 200);
  assert.equal(f.online.workspace('bob').revision, revision);
  const current = f.online.classDetails('bob', c.id).classroom;
  assert.equal(current.assignments[0].memberId, 'bob'); assert.equal(current.assignments[0].version, 2);
  assert.equal(current.assignmentHistory.filter(a => a.studentId === studentId).length, 2);
  assert.equal((await f.raw('bob', '/api/online/commands', { method: 'POST', json: {
    ...input, payload: { ...input.payload, action: 'decline' } } })).status, 409);
});

test('interview lock contention returns bounded BUSY and keeps a pending audio chunk unchanged', async t => {
  const f = await collectionFixture(t), c = await f.seed(), interview = await f.interview(c);
  const control = new DatabaseSync(join(f.directory, 'online-interviews.sqlite'));
  t.after(() => control.close());
  control.exec('BEGIN IMMEDIATE');
  let response;
  try { response = await f.raw('alice', interview.path, { method: 'PUT', bytes: interview.audio, contentType: interview.chunk.mimeType }); }
  finally { control.exec('ROLLBACK'); }
  assert.equal(response.status, 429);
  assert.equal(response.value.error.code, 'ONLINE_INTERVIEW_BUSY');
  assert.equal(response.value.error.automaticRetry, false);
  assert.equal(f.interviews.interview('alice', c.id, 'interview-a').chunks[0].audioReady, false);
  assert.equal((await f.raw('alice', interview.path, { method: 'PUT', bytes: interview.audio, contentType: interview.chunk.mimeType })).status, 200);
  assert.equal(digest((await f.raw('bob', interview.path)).bytes), digest(interview.audio));
});
