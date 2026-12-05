import test from 'node:test';
import assert from 'node:assert/strict';
import { buildClassroomGuidanceContext as build, reduceClassroomGuidance as reduce, validateClassroomGuidance as validate } from '../backend/m028-classroom-guidance.mjs';
import { guidanceFixture, answerFor, start } from './m028/guidance-fixture.mjs';

test('all-classroom valid source contributes to current ownership without personal-score changes', () => {
  const f = guidanceFixture(), before = structuredClone(f.classroom); f.add();
  const c = build(f.data);
  assert.equal(c.coverage[0].involved, 1); assert.deepEqual(c.scope.subjectIds, ['student-a']);
  assert.equal(c.sources.length, 1); assert.deepEqual(f.classroom, before);
  assert.equal(c.cells.find(cell => cell.indicatorId === 'U001').sourceIds[0], 'short:record-a');
  assert.equal(c.requestInput.context.sources[0].text, f.data.materials[0].firstTranscript.text);
});
test('stale, missing audio, unknown attribution and pending sync do not become zero-record gaps', () => {
  const f = guidanceFixture(), r = f.add(); r.bundle.current.stale = true;
  let c = build(f.data); assert.equal(c.coverage[0].pending, 3); assert.equal(c.candidates.length, 0);
  r.bundle.current.stale = false; r.material.audioReady = false;
  c = build(f.data); assert.equal(c.coverage[0].involved, 0); assert.equal(c.coverage[0].pending, 3);
  r.material.audioReady = true; r.bundle.current.units[0].subjectIds = [];
  c = build(f.data); assert.equal(c.coverage[0].pending, 1);
  f.classroom.members[1].reportedState.pendingUploads = 1;
  c = build(f.data); assert.equal(c.ready, false); assert.equal(c.status, 'pending');
});
test('rejected and unrelated current records do not inflate coverage or suppress another observer', () => {
  const f = guidanceFixture(); f.add({ status: 'rejected' }); const other = f.add({ id: 'record-b', subjectIds: ['student-b'] });
  other.material.audioReady = false;
  const c = build(f.data); assert.equal(c.coverage[0].involved, 0); assert.equal(c.coverage[0].pending, 0); assert.ok(c.ready);
});
test('joined but not started member needs no upload heartbeat, actual participant still blocks when unknown', () => {
  const f = guidanceFixture();
  f.classroom.members.push({ memberId: 'waiting', stage: 'P0', observation: { state: 'not_started', startedAt: null }, reportedState: null });
  assert.equal(build(f.data).ready, true);
  f.classroom.members[1].reportedState = null; assert.equal(build(f.data).ready, false);
  f.classroom.members[1].reportedState = { reportedAt: new Date(f.data.now).toISOString(), pendingUploads: 1, pendingProcessing: 0 };
  assert.equal(build(f.data).ready, false);
});
test('original version changes invalidate references, and complete plan uses involved-only notice', () => {
  const f = guidanceFixture(), r = f.add({ indicatorIds: f.classroom.indicatorIds });
  let c = build(f.data); assert.equal(c.allInvolved, true); assert.equal(c.notice, '本课计划指标均已涉及'); assert.equal(c.ready, false);
  r.material.version++; r.material.effectiveText += '修订'; c = build(f.data);
  assert.equal(c.allInvolved, false); assert.equal(c.coverage[0].pending, 3); assert.equal(c.sources.length, 0);
});
test('shared interview original and current identity revision participate, interviewer questions never cover indicators', () => {
  const f = guidanceFixture(), r = f.add({ id: 'turn-a' }); f.data.materials = []; f.data.bundles = [];
  r.bundle.current.identityVersion = 3;
  const turn = { id: 'turn-a', version: 2, identityVersion: 3, effectiveText: r.source.text, firstFinal: { text: r.source.text },
    chunkIds: ['chunk-a'], evidence: { revision: 1, current: r.bundle.current } };
  f.data.interviews = [{ id: 'interview-a', classId: 'class-a', authorId: 'bob', turns: [turn], chunks: [{ id: 'chunk-a', audioReady: true }] }];
  assert.equal(build(f.data).coverage[0].involved, 1);
  r.bundle.current.units[0].sourceType = 'interviewer_question'; assert.equal(build(f.data).coverage[0].involved, 0);
  r.bundle.current.units[0].sourceType = 'student_statement'; turn.identityVersion = 4;
  const stale = build(f.data); assert.equal(stale.coverage[0].involved, 0); assert.equal(stale.coverage[0].pending, 3);
});
test('semantic binding ignores ticks and presence but changes with assignment, stage and source', () => {
  const f = guidanceFixture(), first = build(f.data).binding; f.tick(1000);
  f.classroom.members[0].reportedState.recording = true; assert.equal(build(f.data).binding, first);
  f.classroom.assignments[0].version++; assert.notEqual(build(f.data).binding, first);
  const second = build(f.data).binding; f.classroom.members[0].stage = 'P3'; assert.notEqual(build(f.data).binding, second);
  f.classroom.members[0].stage = 'P6'; assert.equal(build(f.data).phase, 'P5'); assert.equal(f.classroom.members[0].stage, 'P6');
});
test('source validation is exact and condition cannot imply opportunity or sufficient evidence', () => {
  const f = guidanceFixture(); f.add(); const c = build(f.data), answer = answerFor(c.requestInput);
  assert.equal(validate(answer, c).origin, 'model');
  assert.throws(() => validate({ ...answer, source_refs: [] }, c));
  assert.throws(() => validate({ ...answer, subjectIds: ['student-b'] }, c));
  assert.throws(() => validate({ ...answer, condition: '现在一定有机会。' }, c));
  assert.throws(() => validate({ ...answer, question: '该生总体能力不足。' }, c));
  assert.throws(() => validate({ ...answer, source_refs: [{ ...answer.source_refs[0], quote: '改写的话' }] }, c));
});
test('recording freezes current card, ownership invalidation clears it, model failures keep valid card', () => {
  const f = guidanceFixture(), c = build(f.data), first = reduce(null, { type: 'refresh' }, c);
  let next = reduce(first.state, { type: 'result', result: answerFor(c.requestInput) }, c, { recording: true });
  assert.equal(next.suggestion.id, first.suggestion.id); assert.equal(next.notify, false);
  next = reduce(next.state, { type: 'refresh' }, c); assert.equal(next.suggestion.origin, 'model');
  const stable = reduce(next.state, { type: 'result', result: answerFor(c.requestInput, '另一个问题') }, c);
  assert.equal(stable.suggestion.id, next.suggestion.id);
  f.classroom.assignments = []; next = reduce(stable.state, { type: 'refresh' }, build(f.data), { recording: true });
  assert.equal(next.suggestion, null);
});
test('next defers for ten actual observation minutes, pause time cannot expire cooldown', () => {
  const f = guidanceFixture(), first = reduce(null, { type: 'refresh' }, build(f.data));
  const deferred = reduce(first.state, { type: 'next' }, build(f.data));
  const id = first.suggestion.candidateId; assert.equal(deferred.state.cooldowns[id], 600000);
  f.classroom.members[0].observation.intervals[0].endAt = new Date(start + 60000).toISOString(); f.tick(20 * 60000);
  let c = build(f.data); assert.equal(c.observationElapsedMs, 60000);
  assert.equal(deferred.state.cooldowns[id] > c.observationElapsedMs, true);
  f.classroom.members[0].observation.intervals.push({ startAt: new Date(f.data.now).toISOString(), endAt: null }); f.tick(9 * 60000);
  c = build(f.data); assert.equal(c.observationElapsedMs, 600000);
  const restored = reduce({ ...deferred.state, current: null }, { type: 'refresh' }, c);
  assert.ok(restored.suggestion); assert.ok(c.candidates.some(candidate => candidate.id === id));
});
