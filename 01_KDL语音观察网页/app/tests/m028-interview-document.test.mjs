import test from 'node:test';
import assert from 'node:assert/strict';
import { manualInterviewTurn, appendInterviewTurn, emptyInterviewDocument, bindInterviewSpeaker, pendingInterviewSpeakers,
  saveInterviewEvidence, interviewAudioSlices, interviewOutline, interviewDerivedTurn } from '../fusion/interview-document.mjs';
import { prepareInterviewTextRevision, applyInterviewTextRevision } from '../fusion/interview-document.mjs';
const students = [{ id: 's1', name: '虚构甲' }, { id: 's2', name: '虚构乙' }];
async function fixture() {
  let doc = emptyInterviewDocument();
  for (let i = 1; i <= 3; i++) doc = appendInterviewTurn(doc, await manualInterviewTurn({ id: 'turn-' + i, text: '😀我提醒虚构乙补位。', speakerLabel: 'voice-A' }));
  return doc;
}
test('manual text remains distinct from ASR and stable source offsets include emoji', async () => {
  const doc = await fixture(), next = saveInterviewEvidence(doc, { turnId: 'turn-1', start: 1, end: 8,
    subjectIds: ['s1'], indicatorIds: ['U021'], sourceType: 'student_self_report', students, durationMs: 10000, actor: 'observer' });
  const turn = next.turns[0]; assert.equal(turn.firstFinal, null); assert.equal(turn.manualOriginal.text, '😀我提醒虚构乙补位。');
  assert.equal(turn.evidence.units[0].source_refs[0].quote, '我提醒虚构乙补');
  assert.equal(turn.evidence.units[0].audio, null);
  assert.equal(doc.turns[0].evidence, null);
});
test('correction changes selected turns only, preserves originals and invalidates affected evidence', async () => {
  const doc = await fixture(); doc.turns[0].evidence = { stale: false, units: [] }; doc.turns[1].evidence = { stale: false, units: [] };
  const next = bindInterviewSpeaker(doc, { turnIds: ['turn-1'], identity: { kind: 'student', id: 's2' }, actor: 'observer' });
  assert.equal(next.turns[0].identity.id, 's2'); assert.equal(next.turns[0].evidence.stale, true);
  assert.equal(next.turns[1].identity, null); assert.equal(next.turns[1].evidence.stale, false);
  assert.deepEqual(next.bindings, {}); assert.equal(next.turns[0].history.length, 1);
});
test('future binding requires explicit first confirmation, unrelated stays session scoped', async () => {
  const doc = bindInterviewSpeaker(await fixture(), { turnIds: ['turn-1'], identity: { kind: 'unrelated' }, futureLabel: 'voice-A', actor: 'observer' });
  const next = appendInterviewTurn(doc, await manualInterviewTurn({ id: 'turn-4', text: '旁边的一句话', speakerLabel: 'voice-A' }));
  assert.equal(next.turns.at(-1).identity.kind, 'unrelated'); assert.deepEqual(emptyInterviewDocument().bindings, {});
  assert.equal(next.turns[1].identity, null);
});
test('three text segments and fabricated duration alone never satisfy quality gate', async () => {
  const doc = await fixture(); for (const turn of doc.turns) turn.quality.effectiveVoiceMs = 4000;
  assert.equal(pendingInterviewSpeakers(doc)[0].prompt, false);
  for (const turn of doc.turns) turn.quality = { clarity: 'clear', overlap: 'none', verified: true, effectiveVoiceMs: 4000 };
  assert.equal(pendingInterviewSpeakers(doc)[0].prompt, true);
  doc.deferredSpeakerKeys.push('voice-A'); assert.equal(pendingInterviewSpeakers(doc)[0].prompt, false);
  assert.equal(pendingInterviewSpeakers(doc, { ended: true })[0].prompt, true);
  doc.turns[2].quality.overlap = 'unknown'; doc.deferredSpeakerKeys = []; assert.equal(pendingInterviewSpeakers(doc)[0].prompt, false);
});
test('interviewer questions cannot become student performance evidence', async () => {
  const doc = await fixture(); assert.throws(() => saveInterviewEvidence(doc, { turnId: 'turn-1', start: 1, end: 8,
    subjectIds: ['s1'], indicatorIds: ['U021'], sourceType: 'interviewer_question', students, durationMs: 1000 }), /采访问题/);
});
test('playback adds three seconds, crosses segment boundaries without including wallclock pauses', () => {
  const segments = [{ id: 'seg1', startMs: 0, endMs: 10000 }, { id: 'seg2', startMs: 10000, endMs: 20000 }];
  assert.deepEqual(interviewAudioSlices(segments, { startMs: 9000, endMs: 11000, method: 'manual' }), [
    { segmentId: 'seg1', startMs: 6000, endMs: 10000 }, { segmentId: 'seg2', startMs: 0, endMs: 4000 }]);
  assert.deepEqual(interviewAudioSlices(segments, null), []);
});
test('outline selects neutral base and only relevant indicator questions', () => {
  assert.deepEqual(interviewOutline(['U021'], [{ question: '具体发生了什么？', indicatorIds: [] },
    { question: '当时你怎么考虑的？', indicatorIds: ['U021'] }, { question: '未选指标问题', indicatorIds: ['U001'] }]), ['具体发生了什么？', '当时你怎么考虑的？']);
});
test('text correction leaves first text and historical quote version intact', async () => {
  const doc = saveInterviewEvidence(await fixture(), { turnId: 'turn-1', start: 1, end: 8,
    subjectIds: ['s1'], indicatorIds: ['U021'], sourceType: 'student_self_report', students, durationMs: 1000, actor: 'observer' });
  const revision = await prepareInterviewTextRevision(doc.turns[0], '我记不清当时是谁说的。');
  const next = applyInterviewTextRevision(doc, revision, 'observer');
  assert.equal(next.turns[0].source.version, 3); assert.equal(next.turns[0].manualOriginal.text, doc.turns[0].manualOriginal.text);
  assert.equal(next.turns[0].evidence.stale, true); assert.equal(next.turns[0].evidence.source.text, doc.turns[0].effectiveText);
  assert.throws(() => applyInterviewTextRevision(next, revision, 'observer'), /原话已更新/);
});


test('shared derivation is a detached view and becomes unavailable after a local source or identity edit', async () => {
  const doc = await fixture(), local = doc.turns[0], shared = structuredClone(local);
  shared.classificationStatus = 'completed'; shared.evidence = { current: { origin: 'model', source: local.source, identity: null, identityVersion: 0, units: [], stale: false }, history: [] };
  const view = interviewDerivedTurn(local, shared); assert.equal(view.evidence.origin, 'model'); view.evidence.units.push({ id: 'display-only' });
  assert.equal(shared.evidence.current.units.length, 0); assert.equal(local.evidence, null);
  const revised = applyInterviewTextRevision(doc, await prepareInterviewTextRevision(local, '新核对的原话。'), 'observer');
  assert.equal(interviewDerivedTurn(revised.turns[0], shared), null);
  const bound = bindInterviewSpeaker(doc, { turnIds: [local.id], identity: { kind: 'student', id: 's1' }, actor: 'observer' });
  assert.equal(interviewDerivedTurn(bound.turns[0], shared), null); assert.equal(local.firstFinal, null);
});
