import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateClassroomFrequency as frequency, reduceClassroomStage as reduce } from '../backend/m028-stage-guidance.mjs';
import { guidanceFixture, start } from './m028/guidance-fixture.mjs';

function majorityFixture(count = 7) {
  const f = guidanceFixture();
  f.classroom.members = Array.from({ length: count }, (_, i) => ({ ...structuredClone(f.classroom.members[0]), memberId: i ? 'peer-' + i : 'alice', stage: i >= 1 && i <= 4 ? 'P4' : 'P3' }));
  const input = () => ({ classroom: f.classroom, memberId: 'alice', materials: f.data.materials, bundles: f.data.bundles, now: f.data.now });
  return { ...f, input };
}
test('majority requires four supporters, strict half and continuous eight seconds', () => {
  const f = majorityFixture(); let r = reduce(null, f.input());
  assert.equal(r.stageStatus.majority.N, 7); assert.equal(r.stageStatus.majority.m, 4); assert.equal(r.stageReminder, null);
  f.tick(7999); r = reduce(r.state, f.input()); assert.equal(r.stageReminder, null);
  f.tick(1); r = reduce(r.state, f.input()); assert.equal(r.stageReminder.reason, 'majority'); assert.equal(r.stageReminder.stage, 'P4');
  const half = majorityFixture(8); let h = reduce(null, half.input()); half.tick(8000); h = reduce(h.state, half.input()); assert.equal(h.stageReminder, null);
  const three = majorityFixture(5); three.classroom.members[4].stage = 'P3'; let s = reduce(null, three.input()); three.tick(8000);
  assert.equal(reduce(s.state, three.input()).stageReminder, null);
});
test('pause/offline remove members; expired continuity restarts instead of counting unseen time', () => {
  const f = majorityFixture(); let r = reduce(null, f.input());
  f.classroom.members[1].observation.state = 'paused'; f.tick(8000); r = reduce(r.state, f.input()); assert.equal(r.stageStatus.majority.target, null);
  f.classroom.members[1].observation.state = 'observing'; r = reduce(r.state, f.input());
  f.tick(61000); r = reduce(r.state, f.input()); assert.equal(r.stageReminder, null); assert.equal(r.stageStatus.majority.since, f.data.now);
  f.classroom.members[1].reportedState.reportedAt = new Date(f.data.now - 60001).toISOString(); r = reduce(r.state, f.input());
  assert.equal(r.stageStatus.majority.N, 6); assert.equal(r.stageStatus.majority.target, null);
});
test('keep suppresses same majority through reconnect until another stable majority stage', () => {
  const f = majorityFixture(); let r = reduce(null, f.input()); f.tick(8000);
  r = reduce(r.state, f.input(), 'keep-stage'); assert.equal(r.stageReminder, null);
  f.tick(1000); r = reduce(r.state, f.input()); assert.equal(r.stageReminder, null); assert.equal(r.state.keptMajorityStage, 'P4');
  for (const member of f.classroom.members.slice(1, 5)) member.stage = 'P5'; r = reduce(r.state, f.input()); f.tick(8000);
  r = reduce(r.state, f.input()); assert.equal(r.stageReminder.stage, 'P5'); assert.equal(r.state.keptMajorityStage, null);
  assert.equal(f.classroom.members[0].stage, 'P3');
});
test('stage reminders wait through recording and revalidate afterward', () => {
  const f = majorityFixture(); let r = reduce(null, f.input()); f.tick(8000);
  r = reduce(r.state, { ...f.input(), recording: true }); assert.equal(r.stageReminder, null);
  r = reduce(r.state, f.input()); assert.equal(r.stageReminder.reason, 'majority');
  f.classroom.members[1].observation.state = 'paused'; r = reduce(r.state, f.input()); assert.equal(r.stageReminder, null);
});
test('competition checks each twelve actual stage minutes and pause is excluded', () => {
  const f = guidanceFixture(); f.classroom.members[0].stage = 'P3';
  const input = () => ({ classroom: f.classroom, memberId: 'alice', now: f.data.now });
  let r = reduce(null, input()); f.tick(12 * 60000 - 1); r = reduce(r.state, input()); assert.equal(r.stageReminder, null);
  f.tick(1); r = reduce(r.state, input()); assert.equal(r.stageReminder.reason, 'competition_12min'); assert.equal(r.stageReminder.stage, 'P4');
  r = reduce(r.state, input(), 'keep-stage'); assert.equal(r.stageReminder, null);
  const observation = f.classroom.members[0].observation; observation.intervals[0].endAt = new Date(f.data.now).toISOString(); observation.state = 'paused';
  f.tick(20 * 60000); r = reduce(r.state, input()); assert.equal(r.stageStatus.competition.elapsedMs, 12 * 60000); assert.equal(r.stageReminder, null);
  observation.state = 'observing'; observation.intervals.push({ startAt: new Date(f.data.now).toISOString(), endAt: null }); f.tick(12 * 60000);
  r = reduce(r.state, input()); assert.equal(r.stageReminder.source.round, 2);
});
function frequencyFixture() {
  const f = guidanceFixture(); f.classroom.members[0].stage = 'P3'; f.tick(30 * 60000);
  for (let i = 0; i < 5; i++) {
    const r = f.add({ id: 'before-' + i }); r.material.stageAtCapture = 'P3';
    r.material.captureStartedAt = new Date(f.data.now - (9 * 60000) + i * 1000).toISOString();
  }
  for (let i = 0; i < 2; i++) {
    const r = f.add({ id: 'after-' + i }); r.material.stageAtCapture = 'P3';
    r.material.captureStartedAt = new Date(f.data.now - 2 * 60000 + i * 1000).toISOString();
  }
  return f;
}
test('frequency uses unique original records, exact 5+5 windows and effective person-time', () => {
  const f = frequencyFixture(); let r = frequency(f.data);
  assert.equal(r.status, 'decreased'); assert.deepEqual(r.windows.map(window => window.count), [5, 2]);
  assert.deepEqual(r.windows.map(window => window.personMs), [10 * 60000, 10 * 60000]);
  f.data.materials.push(structuredClone(f.data.materials[0])); f.data.bundles[0].current.units.push(structuredClone(f.data.bundles[0].current.units[0]));
  r = frequency(f.data); assert.deepEqual(r.windows.map(window => window.count), [5, 2]);
  // Four records per person-minute before/after should not look like a drop
  // merely because a second observer paused for the second window.
  f.classroom.members[1].observation.intervals[0].endAt = new Date(f.data.now - 5 * 60000).toISOString();
  for (const material of f.data.materials.filter(item => item.id.startsWith('after'))) material.authorId = 'alice';
  const r3 = f.add({ id: 'after-3', authorId: 'alice' }); r3.material.stageAtCapture = 'P3'; r3.material.captureStartedAt = new Date(f.data.now - 60000).toISOString();
  r = frequency(f.data); assert.equal(r.status, 'stable'); assert.deepEqual(r.windows.map(window => window.personMs), [10 * 60000, 5 * 60000]);
});
test('end reminder requires <=13min, previous >=5 and >=50 percent normalized decline', () => {
  const f = frequencyFixture(); f.classroom.plannedEndAt = new Date(f.data.now + 13 * 60000 + 1).toISOString();
  assert.equal(frequency(f.data).status, 'not_due'); f.classroom.plannedEndAt = new Date(f.data.now + 13 * 60000).toISOString();
  assert.equal(frequency(f.data).status, 'decreased'); f.data.materials = f.data.materials.filter(item => item.id !== 'before-4');
  assert.equal(frequency(f.data).status, 'insufficient'); f.classroom.plannedEndAt = null; assert.equal(frequency(f.data).status, 'disabled');
});
test('missing original stage/time/classification or peer sync is unknown, never assumed zero', () => {
  for (const mutate of [f => { delete f.data.materials[0].stageAtCapture; }, f => { delete f.data.materials[0].captureStartedAt; },
    f => { f.data.materials[0].audioReady = false; }, f => { f.data.bundles[0].current.stale = true; },
    f => { f.classroom.members[1].reportedState.pendingUploads = 1; }, f => { f.classroom.members[1].reportedState.reportedAt = new Date(start).toISOString(); }]) {
    const f = frequencyFixture(); mutate(f); assert.equal(frequency(f.data).status, 'unknown');
  }
});
test('ending-frequency decision is once per round, never automatically sets phase', () => {
  const f = frequencyFixture(), input = { ...f.data, memberId: 'alice' };
  let r = reduce(null, input); assert.equal(r.stageReminder.reason, 'ending_frequency'); assert.equal(r.stageReminder.stage, 'P5');
  r = reduce(r.state, input, 'keep-stage'); assert.equal(r.stageReminder, null); r = reduce(r.state, input); assert.equal(r.stageReminder, null);
  assert.equal(f.classroom.members[0].stage, 'P3');
});
