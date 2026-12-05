// Read-only presentation of source-version-matched model answers. Never change
// the stored answer, source record, or teacher decision while hiding a non-match.
export const U031_TRIAL_NOTICE = '当前仅检查 U031「比赛中坚持不懈」，其余34项尚未分析。';
const directions = { support: '正向', reverse: '反向', neutral: '中性', not_evaluable: '无法评价' };
const conflicts = new Set(['INVOLVEMENT_CONFLICT', 'EVIDENCE_CONFLICT', 'DIRECTION_WITHOUT_EVIDENCE', 'ATTRIBUTION_CONFLICT', 'PROVIDERS_DISAGREE']);
const questions = [
  ['q1', '是否涉及'], ['q2', '证据状态'], ['q3', '证据方向'], ['q4', '外部因素'],
];
const answerLabels = {
  q2: { determinable: '可以判断', insufficient: '证据不足', not_recorded: '未记录', not_applicable: '不适用' },
  q3: directions,
  q4: { not_recorded: '未记录', present_without_established_limit: '存在外因，尚未证实限制归因', limits_attribution: '限制归因', uncertain: '影响不确定' },
};
const providerName = value => ({ deepseek: 'DeepSeek', jev: 'JEV' })[value] ?? value ?? '模型';
const indicatorTitle = j => j.metadata?.indicator_title || (j.indicator_id === 'U031' ? '比赛中坚持不懈' : j.indicator_id);

function answerText(question, answers) {
  const value = answers?.[question];
  if (question !== 'q1') return answerLabels[question]?.[value] ?? value ?? '未返回';
  if (value === true) return '涉及';
  if (value === false) return '未涉及';
  return Number.isFinite(answers?.q1_probability)
    ? `未作二元判断；涉及分数 ${answers.q1_probability}（未校准阈值）` : '是否涉及尚未确定';
}

// A probability without a calibrated threshold is not a binary involvement
// decision. Retain every answer for inspection, independently of candidacy.
function modelAnswers(j) {
  const responses = [{ provider: providerName(j.metadata?.provider), answers: j.answers ?? {} }];
  const comparison = j.metadata?.comparison;
  if (comparison?.answers) responses.push({ provider: providerName(comparison.provider ?? 'jev'), answers: comparison.answers });
  return questions.map(([question, label]) => ({
    question, label: `${label}（${question.toUpperCase()}）`,
    different: responses.length > 1 && (question !== 'q1' || responses.every(r => typeof r.answers.q1 === 'boolean'))
      && responses[0].answers[question] !== responses[1].answers[question],
    answers: responses.map(r => ({ provider: r.provider, text: answerText(question, r.answers) })),
  }));
}

function differenceText(rows) {
  return rows.filter(row => row.different).map(row =>
    `${row.label}：${row.answers.map(a => `${a.provider}为“${a.text}”`).join('，')}`).join('；');
}

function isAllIndicatorResult(result) { return result?.supported_indicators?.length > 1; }
function hasExplicitInvolvement(judgment) {
  return judgment.answers?.q1 === true || judgment.metadata?.comparison?.answers?.q1 === true;
}
function isCandidateJudgment(judgment, result) {
  if (!isAllIndicatorResult(result)) return !isUnrelatedJudgment(judgment);
  // Either provider's explicit positive answer can nominate a candidate. The
  // current JEV contract has no binary Q1, so its uncalibrated score stays in
  // diagnostics. Downstream disagreements alone cannot establish relevance.
  // A teacher's saved acceptance establishes the association independently of
  // the model nomination. Reclassification must not remove that decision from
  // object cards or exports.
  return judgment.review?.decision === 'accept' || hasExplicitInvolvement(judgment);
}

export function isUnrelatedJudgment(judgment) {
  const a = judgment.answers;
  // association_status=null also means an unknown subject; it is not sufficient
  // to hide a result. Contradictory answers must remain available for review.
  return a?.q1 === false && ['not_recorded', 'not_applicable'].includes(a.q2)
    && a.q3 === 'not_evaluable' && a.q4 === 'not_recorded'
    && !(judgment.review_flags ?? []).some(flag => conflicts.has(flag));
}

function explanation(j) {
  const a = j.answers ?? {};
  const differences = differenceText(modelAnswers(j));
  if (differences) return `两家模型的判断不一致：${differences}。请结合原文复核。`;
  if (j.review_flags?.includes('PROVIDERS_DISAGREE')) return '两家模型的判断不一致，请结合原文复核。';
  if ((j.review_flags ?? []).some(flag => conflicts.has(flag))) return '涉及、证据或方向的判断存在冲突，请结合原文复核。';
  if (a.q1 !== true) return '是否涉及本指标尚不确定，请先核对原文。';
  if (a.q2 === 'insufficient') return '已涉及本指标，但现有记录的证据不足，暂不能评价。';
  if (a.q4 === 'limits_attribution') return '已涉及本指标，原文中的外部因素限制归因，暂不能评价。';
  if (a.q4 === 'uncertain') return '已涉及本指标，外部因素的影响尚不明确，需要复核。';
  if (j.evaluation_use === 'context_only') return '相关事实已记录，本条仅保留情境关联，暂不能评价。';
  if (j.subject_id == null) return '观察对象尚未确定，请先核对本条记录的归属。';
  return `本指标的模型候选方向为${directions[j.direction] ?? '待核对'}，请结合原文复核。`;
}

export function fusionResultView(result) {
  const raw = result?.judgments ?? [];
  const allIndicators = isAllIndicatorResult(result);
  const unrelatedIndicators = [...new Set(raw.filter(isUnrelatedJudgment).map(j => j.indicator_id))];
  const modelDiagnostics = allIndicators ? raw.filter(j => !isCandidateJudgment(j, result)).map(j => {
    const answers = modelAnswers(j), differences = differenceText(answers);
    return {
      id: j.judgment_id, code: j.indicator_id, title: indicatorTitle(j), answers,
      hasDifferences: !!differences || (j.review_flags ?? []).some(flag => conflicts.has(flag)),
      reason: differences ? `模型回答存在差异：${differences}。这些差异不代表本条已涉及该指标。`
        : (j.review_flags ?? []).some(flag => conflicts.has(flag)) ? '回答存在冲突，尚未形成明确的涉及判断。'
        : '尚未形成明确的涉及判断，未列入相关指标。',
      accepted: j.review?.decision === 'accept',
      teacherDirection: j.review?.teacher_direction ? directions[j.review.teacher_direction] ?? j.review.teacher_direction : null,
    };
  }) : [];
  const judgments = raw.filter(j => isCandidateJudgment(j, result)).map(j => ({
    id: j.judgment_id, code: j.indicator_id,
    title: indicatorTitle(j),
    direction: j.review?.teacher_direction ?? j.direction, modelDirection: j.direction,
    use: j.evaluation_use, evidence: j.evidence_status, external: j.external_factors,
    accepted: j.review?.decision === 'accept', reason: allIndicators && j.review?.decision === 'accept' && !hasExplicitInvolvement(j)
      ? `教师已确认本条与该指标关联，方向为${directions[j.review.teacher_direction] ?? '待核对'}。模型原始判断保留供查看。`
      : j.reason ?? j.rationale ?? explanation(j),
    reviewVersion: j.review_version, subjectId: j.review?.teacher_subject_id ?? j.subject_id,
    providers: [j.metadata?.provider, ...(j.metadata?.comparison ? ['jev'] : [])].filter(Boolean),
    modelAnswers: modelAnswers(j),
    differenceText: differenceText(modelAnswers(j)),
  }));
  let status = null, statusText = '';
  if (judgments.length) {
    status = 'ready';
    statusText = judgments.every(j => j.accepted) ? '教师已确认'
      : judgments.every(j => j.use === 'context_only') ? '已涉及 · 暂不能评价，仅保留情境关联'
      : judgments.every(j => j.evidence === 'insufficient') ? '已涉及 · 证据不足，待复核'
      : '候选关联 · 待教师复核';
  } else if (allIndicators && modelDiagnostics.length) {
    status = 'involvement_unresolved';
    statusText = '暂未形成明确的候选关联，原始记录已保留；可展开查看其他指标的模型回答。';
  } else if (unrelatedIndicators.length) {
    status = 'no_related';
    statusText = unrelatedIndicators.length > 3 ? '本条未发现相关指标，原始记录已保留。' : `本条未涉及 ${unrelatedIndicators.join('、')}，原始记录已保留。`;
  }
  return { judgments, modelDiagnostics, unrelatedIndicators, status, statusText, scopeNote: allIndicators ? `本条检查 ${result.supported_indicators.length} 项指标 · 候选结果需复核。` : U031_TRIAL_NOTICE };
}

// Validate the entire visible set before sending the first review request.
// A hidden non-match cannot be accepted through an empty or stale dialog.
export function reviewableFusionJudgments(result, choices) {
  const judgments = (result?.judgments ?? []).filter(j => isCandidateJudgment(j, result));
  if (!judgments.length) throw Error('本条未涉及当前检查指标，无候选判断可确认。');
  const ids = judgments.map(j => j.judgment_id);
  if (!choices || Object.keys(choices).length !== ids.length || Object.keys(choices).some(id => !ids.includes(id)))
    throw Error('候选判断已变化，请关闭详情重新核对。');
  for (const id of ids) {
    const value = typeof choices[id] === 'string' ? choices[id] : choices[id]?.direction;
    if (!Object.hasOwn(directions, value)) throw Error('请核对每项候选判断的方向。');
  }
  return judgments;
}
