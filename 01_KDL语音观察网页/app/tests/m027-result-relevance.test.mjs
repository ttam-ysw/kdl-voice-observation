import test from 'node:test';
import assert from 'node:assert/strict';
import { fusionResultView, reviewableFusionJudgments } from '../fusion/result-view.mjs';
import { reviewTables } from '../fusion/review-export.mjs';

const negative = { q1: false, q1_probability: null, q2: 'not_recorded', q3: 'not_evaluable', q4: 'not_recorded' };
function response(id = 'U030', changes = {}) {
  return { judgment_id: 'j-' + id, indicator_id: id, subject_id: 'sub-7', answers: { ...negative },
    direction: 'not_evaluable', evaluation_use: 'unresolved', evidence_status: 'not_recorded', review_version: 0,
    review_flags: ['NEEDS_REVIEW', 'PROVIDERS_DISAGREE'], metadata: { provider: 'deepseek', indicator_title: '条件变化后调整行动',
      comparison: { provider: 'jev', answers: { ...negative, q1: null, q1_probability: 0.14, q2: 'insufficient' }, disagreements: ['q2'] } },
    ...changes };
}
const result = (...judgments) => ({ supported_indicators: ['U028', 'U030'], judgments });
const positive = () => response('U028', {
  answers: { ...negative, q1: true, q2: 'determinable', q3: 'neutral' },
  direction: 'neutral', evaluation_use: 'usable', evidence_status: 'determinable',
  metadata: { provider: 'deepseek', indicator_title: '围绕任务与队友沟通', comparison: { provider: 'jev',
    answers: { ...negative, q1: null, q1_probability: 0.91, q2: 'determinable', q3: 'support' }, disagreements: ['q3'] } },
});

test('7号 feedback: unrelated downstream differences stay inspectable outside the candidate set', () => {
  const raw = result(positive(), response()), before = JSON.stringify(raw), view = fusionResultView(raw);
  assert.deepEqual(view.judgments.map(j => j.code), ['U028']);
  assert.deepEqual(view.modelDiagnostics.map(j => j.code), ['U030']);
  const diagnostic = view.modelDiagnostics[0];
  assert.equal(diagnostic.hasDifferences, true);
  assert.match(diagnostic.reason, /证据状态（Q2）.*DeepSeek为“未记录”.*JEV为“证据不足”/);
  assert.match(diagnostic.answers[0].answers[1].text, /0\.14（未校准阈值）/);
  assert.equal(diagnostic.answers[0].different, false);
  assert.equal(JSON.stringify(raw), before);
});

test('only genuine candidates enter the full-set confirmation preflight', () => {
  const raw = result(response(), positive());
  assert.deepEqual(reviewableFusionJudgments(raw, { 'j-U028': { direction: 'support', subjectId: 'sub-7' } }).map(j => j.indicator_id), ['U028']);
  assert.throws(() => reviewableFusionJudgments(raw, { 'j-U028': 'support', 'j-U030': 'not_evaluable' }), /候选判断已变化/);
  assert.throws(() => reviewableFusionJudgments(result(response()), { 'j-U030': 'support' }), /无候选判断/);
});

test('a relevant direction disagreement identifies question and both answers', () => {
  const j = fusionResultView(result(positive())).judgments[0];
  assert.match(j.reason, /证据方向（Q3）.*DeepSeek为“中性”.*JEV为“正向”/);
  assert.equal(j.direction, 'neutral');
  assert.equal(j.modelAnswers.filter(r => r.different).length, 1);
  assert.equal(j.modelAnswers.find(r => r.different).question, 'q3');
});

for (const score of [0, 0.5, 0.99, 1]) test(`uncalibrated involvement score ${score} never manufactures a candidate`, () => {
  const raw = response(); raw.metadata.comparison.answers.q1_probability = score;
  raw.metadata.comparison.answers.q2 = 'determinable'; raw.metadata.comparison.answers.q3 = 'support';
  const view = fusionResultView(result(raw));
  assert.equal(view.judgments.length, 0); assert.equal(view.modelDiagnostics.length, 1);
  assert.equal(view.status, 'involvement_unresolved');
  assert.match(view.statusText, /暂未形成明确的候选关联/);
  assert.match(view.modelDiagnostics[0].answers[0].answers[1].text, /未校准阈值/);
});

test('internally contradictory negatives are retained as diagnostics and not asserted to involve the indicator', () => {
  const raw = response('U030', { answers: { ...negative, q2: 'determinable', q3: 'support' },
    review_flags: ['INVOLVEMENT_CONFLICT'], metadata: { provider: 'deepseek' } });
  const view = fusionResultView(result(raw));
  assert.equal(view.judgments.length, 0);
  assert.match(view.modelDiagnostics[0].reason, /回答存在冲突/);
  assert.equal(view.modelDiagnostics[0].answers[2].answers[0].text, '正向');
});

test('selection does not hard-code a preferred provider when the other returns an explicit involvement decision', () => {
  const raw = response(); raw.metadata.comparison.answers.q1 = true;
  const view = fusionResultView(result(raw));
  assert.equal(view.judgments.length, 1);
  assert.equal(view.judgments[0].modelAnswers[0].different, true);
  assert.match(view.judgments[0].differenceText, /是否涉及（Q1）.*未涉及.*涉及/);
});

test('prior teacher-confirmed association remains on the card and in the export-facing judgment set', () => {
  const raw = response('U030', { review: { decision: 'accept', teacher_direction: 'neutral', teacher_subject_id: 'sub-12' } });
  const before = JSON.stringify(raw), view = fusionResultView(result(raw));
  assert.equal(view.judgments.length, 1); assert.equal(view.modelDiagnostics.length, 0);
  assert.equal(view.judgments[0].accepted, true);
  assert.equal(view.judgments[0].direction, 'neutral');
  assert.equal(view.judgments[0].modelDirection, 'not_evaluable');
  assert.equal(view.judgments[0].subjectId, 'sub-12');
  assert.match(view.judgments[0].reason, /教师已确认本条与该指标关联，方向为中性/);
  assert.equal(view.statusText, '教师已确认');
  assert.equal(reviewableFusionJudgments(result(raw), { 'j-U030': { direction: 'neutral', subjectId: 'sub-12' } }).length, 1);
  assert.equal(view.judgments[0].modelAnswers[0].answers[0].text, '未涉及');
  const exported = reviewTables({ subjects: [{ id: 'sub-12', name: '12' }],
    records: [{ id: 'record-1', sequence: 1, rawText: '虚构观察记录', subjectNames: ['12'], ...view }] })[0].rows[1];
  assert.equal(exported[2], '12'); assert.match(exported[5], /^U030 /);
  assert.equal(exported[6], '中性'); assert.equal(exported[7], '教师已确认');
  assert.equal(JSON.stringify(raw), before);
});

test('a discarded or absent teacher decision does not manufacture a confirmed association', () => {
  for (const decision of ['discard', 'reject', undefined]) {
    const raw = response('U030', { review: decision ? { decision, teacher_direction: 'neutral' } : null });
    const view = fusionResultView(result(raw));
    assert.equal(view.judgments.length, 0); assert.equal(view.modelDiagnostics.length, 1);
  }
});

test('legacy U031 scope continues to display its unresolved result for the original single-indicator review', () => {
  const raw = response('U031');
  for (const scope of [{}, { supported_indicators: ['U031'] }]) {
    const input = { ...scope, judgments: [raw] }, view = fusionResultView(input);
    assert.equal(view.judgments.length, 1); assert.equal(view.modelDiagnostics.length, 0);
    assert.equal(reviewableFusionJudgments(input, { 'j-U031': 'not_evaluable' }).length, 1);
  }
});

test('no analysis response is still pending and does not acquire a model diagnosis', () => {
  const view = fusionResultView(result());
  assert.equal(view.status, null); assert.deepEqual(view.modelDiagnostics, []);
});
