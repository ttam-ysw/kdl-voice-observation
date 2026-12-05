// Read-only classroom projection. A split parent never contributes twice.
export const processingStages = Object.freeze([
  ['awaiting_text', '待生成文字'], ['awaiting_sync', '待同步'],
  ['queued', '排队中'], ['analyzing', '分析中'], ['blocked', '分析待处理'],
  ['needs_subject', '待确认对象'], ['needs_review', '待复核'],
  ['reviewed', '已复核'], ['no_candidates', '无候选关联'],
].map(([id, label]) => Object.freeze({ id, label })));

function stageOf(record, modelRoute, subjectIds) {
  const meta = record.processing;
  if (!meta?.sourceReady) return 'awaiting_sync';
  if (meta.state === 'analyzing') return 'analyzing';
  if (meta.state === 'awaiting_model_route') return modelRoute === 'enabled' ? 'queued' : 'blocked';
  if (meta.state !== 'needs_review') return 'blocked';
  const returned = new Set(meta.returnedIndicators || []);
  if (!meta.expectedIndicators?.length || meta.expectedIndicators.some(id => !returned.has(id))) return 'blocked';
  if (!record.subjectNames?.length || (record.judgments || []).some(j => !subjectIds.has(j.subjectId))) return 'needs_subject';
  if (!record.judgments?.length) return 'no_candidates';
  return record.judgments.some(j => !j.accepted) ? 'needs_review' : 'reviewed';
}

function reasonFor(record, stage, modelRoute) {
  if (stage === 'awaiting_sync') return '原始记录已保存，等待同步或补齐修订历史';
  if (stage === 'needs_subject') return '请核对记录中的对象及本堂观察名单';
  if (stage !== 'blocked') return record.statusText || '';
  const state = record.processing?.state;
  if (state === 'needs_review') return '本条应检查的指标结果尚未完整返回';
  if (state === 'analysis_outcome_unknown') return '分析结果待核对，未自动重复请求';
  if (state === 'analysis_failed') return '分析未完成，原始记录已保存';
  if (state === 'analysis_budget_exhausted' || modelRoute === 'budget_exhausted') return '本轮分析额度已用完';
  return ({disabled:'分析服务尚未开启',credentials_required:'分析服务待连接',expired:'分析服务连接已到期'})[modelRoute]
    || record.statusText || '分析状态仍待核对';
}

export function classroomProcessingProgress({ sourceRecords = [], pendingCaptures = [], subjects = [],
  modelRoute = 'disabled', syncState = 'pending', lastSyncedAt = null } = {}) {
  const subjectIds = new Set(subjects.map(s => s.id)), seen = new Set(), rows = [];
  const sources = sourceRecords.filter(record => !record.revoked);
  for (const source of sources) {
    for (const record of source.children?.length ? source.children : [source]) {
      if (record.revoked || seen.has(record.id)) continue;
      seen.add(record.id);
      const stage = stageOf(record, modelRoute, subjectIds);
      rows.push({ id: record.id, sequence: record.sequence, parentId: record.parentId || null,
        stage, text: record.editedText ?? record.rawText ?? '', subjectNames: record.subjectNames || [],
        reason: reasonFor(record, stage, modelRoute), canOpen: true });
    }
  }
  for (const capture of pendingCaptures) {
    if (seen.has(capture.id)) continue;
    seen.add(capture.id);
    rows.push({ id: capture.id, sequence: capture.sequence, parentId: null, stage: 'awaiting_text',
      text: '', subjectNames: [], reason: capture.reason || '原音或转写仍待处理', canOpen: false });
  }
  const counts = Object.fromEntries(processingStages.map(s => [s.id, 0]));
  for (const row of rows) counts[row.stage]++;
  const analyzed = counts.needs_subject + counts.needs_review + counts.reviewed + counts.no_candidates;
  const pipelineComplete = syncState === 'current' && rows.length === analyzed && counts.needs_subject === 0;
  const needsAttention = rows.length - counts.reviewed - counts.no_candidates;
  return { schema: 'kdl.fusion.processing.v1', sourceCount: sources.length,
    derivedCount: rows.filter(r => r.parentId).length, total: rows.length, analyzed, counts, rows,
    needsAttention, syncState, lastSyncedAt, pipelineComplete,
    reviewComplete: pipelineComplete && counts.needs_review === 0,
    // Processing completeness is not an evidence-coverage or attainment score.
    scope: [...new Set(sources.flatMap(r => (r.children?.length ? r.children : [r])
      .flatMap(item => item.processing?.expectedIndicators || [])))],
  };
}
