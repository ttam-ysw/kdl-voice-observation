import test from 'node:test';
import assert from 'node:assert/strict';
import { fusionResultView, isUnrelatedJudgment, reviewableFusionJudgments, U031_TRIAL_NOTICE } from '../fusion/result-view.mjs';

const judgment = (changes = {}) => ({ judgment_id: 'j1', indicator_id: 'U031', subject_id: 's1',
  answers: { q1: false, q2: 'not_recorded', q3: 'not_evaluable', q4: 'not_recorded' },
  analysis_state: 'no_related', association_status: null, direction: 'not_evaluable',
  evidence_status: 'not_recorded', external_factors: 'not_recorded', evaluation_use: 'unresolved',
  review_flags: ['NEEDS_REVIEW'], metadata: { provider: 'deepseek' }, review_version: 0, ...changes });
const related = (changes = {}) => judgment({
  answers: { q1: true, q2: 'determinable', q3: 'support', q4: 'not_recorded' },
  analysis_state: 'needs_review', association_status: 'candidate', evidence_status: 'determinable',
  direction: 'support', evaluation_use: 'usable', ...changes });
const result = (...judgments) => ({ analysis_state: 'needs_review', judgments });

test('a non-match has no candidate and does not inherit server needs_review', () => {
  const raw = result(judgment()), before = JSON.stringify(raw), view = fusionResultView(raw);
  assert.equal(view.status, 'no_related'); assert.deepEqual(view.judgments, []);
  assert.deepEqual(view.unrelatedIndicators, ['U031']); assert.match(view.statusText, /本条未涉及 U031/);
  assert.equal(view.scopeNote, U031_TRIAL_NOTICE); assert.match(view.scopeNote, /其余34项尚未分析/);
  assert.equal(JSON.stringify(raw), before);
});
test('unrelated results do not become candidates when the subject boundary is unclear', () => {
  assert.equal(isUnrelatedJudgment(judgment({ subject_id: null, analysis_state: 'needs_attribution',
    review_flags: ['NEEDS_REVIEW', 'SOURCE_ATTRIBUTION_REQUIRED'] })), true);
});
test('a not-applicable non-match is also excluded', () => {
  assert.equal(isUnrelatedJudgment(judgment({ answers: { q1: false, q2: 'not_applicable', q3: 'not_evaluable', q4: 'not_recorded' } })), true);
});
test('context-only injury remains reviewable and is explained separately', () => {
  const raw = related({ answers: { q1: true, q2: 'determinable', q3: 'not_evaluable', q4: 'limits_attribution' },
    direction: 'not_evaluable', external_factors: 'limits_attribution', evaluation_use: 'context_only' });
  const view = fusionResultView(result(raw)); assert.equal(view.judgments.length, 1);
  assert.match(view.statusText, /仅保留情境关联/); assert.match(view.judgments[0].reason, /外部因素限制归因/);
});
test('insufficient evidence remains distinct from no involvement', () => {
  const raw = related({ answers: { q1: true, q2: 'insufficient', q3: 'not_evaluable', q4: 'not_recorded' },
    evidence_status: 'insufficient', direction: 'not_evaluable', evaluation_use: 'unresolved' });
  const view = fusionResultView(result(raw)); assert.equal(view.judgments.length, 1);
  assert.match(view.statusText, /证据不足/); assert.match(view.judgments[0].reason, /证据不足/);
});
for (const direction of ['support', 'reverse', 'neutral']) test(`preserves the actual ${direction} answer`, () => {
  const raw = related({ direction, answers: { q1: true, q2: 'determinable', q3: direction, q4: 'not_recorded' } });
  assert.equal(fusionResultView(result(raw)).judgments[0].direction, direction);
});
test('unknown involvement probability does not silently become false', () => {
  const raw = judgment({ answers: { q1: null, q1_probability: 0.01, q2: 'not_recorded', q3: 'not_evaluable', q4: 'not_recorded' } });
  const view = fusionResultView(result(raw)); assert.equal(view.judgments.length, 1);
  assert.match(view.judgments[0].reason, /尚不确定/);
});
test('conflicting answers remain visible for review', () => {
  const raw = judgment({ review_flags: ['INVOLVEMENT_CONFLICT'] });
  const view = fusionResultView(result(raw)); assert.equal(view.judgments.length, 1);
  assert.match(view.judgments[0].reason, /存在冲突/);
  assert.equal(isUnrelatedJudgment(judgment({ answers: { q1: false, q2: 'determinable', q3: 'support', q4: 'not_recorded' } })), false);
});
test('a provider disagreement cannot be silently hidden as a non-match', () => {
  const view = fusionResultView(result(judgment({ review_flags: ['NEEDS_REVIEW', 'PROVIDERS_DISAGREE'] })));
  assert.equal(view.judgments.length, 1); assert.match(view.judgments[0].reason, /两家模型的判断不一致/);
});
test('no response stays pending rather than becoming a non-match', () => {
  assert.equal(fusionResultView(null).status, null);
  assert.equal(fusionResultView(result()).status, null);
});
test('existing teacher decisions and model answers remain separate and unchanged', () => {
  const raw = related({ review: { decision: 'accept', teacher_direction: 'reverse', teacher_subject_id: 's2' } });
  const before = JSON.stringify(raw), view = fusionResultView(result(raw));
  assert.equal(view.judgments[0].direction, 'reverse'); assert.equal(view.judgments[0].modelDirection, 'support');
  assert.equal(view.judgments[0].subjectId, 's2'); assert.equal(view.statusText, '教师已确认');
  assert.equal(JSON.stringify(raw), before);
});
test('legacy accepted non-match is hidden without deleting its saved review', () => {
  const raw = judgment({ review: { decision: 'accept', teacher_direction: 'neutral' } });
  assert.deepEqual(fusionResultView(result(raw)).judgments, []);
  assert.equal(raw.review.teacher_direction, 'neutral');
});
test('non-match cannot be confirmed, even with forged choices', () => {
  assert.throws(() => reviewableFusionJudgments(result(judgment()), {}), /无候选判断/);
  assert.throws(() => reviewableFusionJudgments(result(judgment()), { j1: 'support' }), /无候选判断/);
});
test('mixed results submit exactly the visible candidates', () => {
  const raw = result(judgment(), related({ judgment_id: 'j2', indicator_id: 'U007' }));
  assert.deepEqual(reviewableFusionJudgments(raw, { j2: { direction: 'reverse', subjectId: 's1' } }).map(j => j.judgment_id), ['j2']);
  assert.throws(() => reviewableFusionJudgments(raw, { j1: 'support', j2: 'reverse' }), /已变化/);
});
test('all choices are validated before any review can be sent', () => {
  const raw = result(related(), related({ judgment_id: 'j2' }));
  assert.throws(() => reviewableFusionJudgments(raw, { j1: 'support' }), /已变化/);
  assert.throws(() => reviewableFusionJudgments(raw, { j1: 'support', j2: { direction: 'invalid' } }), /方向/);
});
