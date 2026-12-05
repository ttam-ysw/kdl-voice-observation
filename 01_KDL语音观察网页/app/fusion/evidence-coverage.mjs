import { guidanceCatalog } from './guidance-catalog.mjs';
import { resultMatches } from './source-event.mjs';

export const coverageLabels = Object.freeze({
  NO_RELATED_RECORD: '尚无相关记录', RELATED_ONLY: '已涉及 · 暂不能评价',
  HAS_EVALUABLE_EVIDENCE: '已有可评价证据', SUFFICIENT_EVIDENCE: '本课证据充分',
});
const directions = new Set(['support', 'reverse', 'neutral']);
const invalidFlags = new Set(['SOURCE_INVALID', 'STALE_SOURCE', 'INVALID_SOURCE_REF']);
export const coverageKey = (subjectId, code) => JSON.stringify([subjectId, code]);

// A separate read-only projection retains the source/decision provenance which
// the compact record cards do not need. No provider answer or review is changed.
export function coverageJudgments(result) {
  const source = result?.source;
  return (result?.judgments || []).map(j => {
    const ref = j.source_ref, text = [...(source?.effective_text || '')];
    const valid = !!source && resultMatches(source, j) && result.history_complete === true
      && ref?.offset_unit === 'unicode_code_points' && Number.isInteger(ref.start) && Number.isInteger(ref.end)
      && ref.start >= 0 && ref.end > ref.start && ref.end <= text.length
      && text.slice(ref.start, ref.end).join('') === ref.quote
      && !(j.review_flags || []).some(flag => invalidFlags.has(flag));
    const review = j.review, reviewed = !!review && review.source_event_id === source?.event_id;
    const accepted = reviewed && review.decision === 'accept';
    const candidate = j.answers?.q1 === true || j.metadata?.comparison?.answers?.q1 === true || accepted;
    return { id: j.judgment_id, code: j.indicator_id, candidate,
      rejected: reviewed && review.decision === 'reject', accepted,
      subjectId: reviewed ? review.teacher_subject_id : j.subject_id,
      valid, quote: ref?.quote || '', evidence: j.evidence_status, use: j.evaluation_use,
      direction: accepted ? review.teacher_direction : j.direction, external: j.external_factors,
      unresolved: !candidate && j.answers?.q1 !== false,
      // Full canonical identity, not a count or a lossy hash. New reviews also
      // invalidate an old sufficiency basis even if their direction is equal.
      basis: JSON.stringify([j.judgment_id, j.event_id, j.rule_hash, j.context_version,
        j.source_revision, j.text_sha256, reviewed ? review.version : 0,
        reviewed ? review.teacher_subject_id : j.subject_id,
        accepted ? review.teacher_direction : j.direction, j.evidence_status, j.evaluation_use]),
    };
  });
}

export function evidenceCoverage(snapshot, saved = {}, catalog = guidanceCatalog.indicators) {
  const sources = (snapshot.sourceRecords || []).filter(r => !r.revoked), seen = new Set(), units = [];
  for (const source of sources) for (const r of source.children?.length ? source.children : [source]) {
    if (r.revoked || seen.has(r.id)) continue;
    const checksByCode = new Map(), knownSubjects = new Set();
    for (const j of r.coverageJudgments || []) {
      if (j.subjectId) knownSubjects.add(j.subjectId);
      const list = checksByCode.get(j.code) || []; list.push(j); checksByCode.set(j.code, list);
    }
    seen.add(r.id); units.push({ ...r, originId: source.id, checksByCode, knownSubjects,
      expected: new Set(r.processing?.expectedIndicators || []) });
  }
  const syncCurrent = snapshot.progress?.syncState === 'current';
  const supported = new Set(snapshot.supportedIndicators || snapshot.progress?.scope || []);
  const pendingAudio = (snapshot.progress?.counts?.awaiting_text || 0) > 0;
  const cells = [];
  for (const subject of snapshot.subjects || []) for (const indicator of catalog) {
    const key = coverageKey(subject.id, indicator.id), evidence = [], related = new Set(), context = new Set();
    let uncertain = !syncCurrent || pendingAudio || !supported.has(indicator.id);
    for (const r of units) {
      const same = r.checksByCode.get(indicator.id) || [], knownSubjects = r.knownSubjects;
      const couldBelong = r.subjectNames?.includes(subject.name) || knownSubjects.has(subject.id)
        || (!r.subjectNames?.length && !knownSubjects.size);
      if (!couldBelong) continue;
      if (!r.processing?.sourceReady || r.processing.state !== 'needs_review'
        || !r.expected.has(indicator.id) || !same.length) uncertain = true;
      for (const j of same) {
        if (j.rejected) continue;
        if (!j.valid || !j.subjectId || j.unresolved) { uncertain = true; continue; }
        if (j.subjectId !== subject.id || !j.candidate) continue;
        related.add(r.originId);
        if (j.use === 'context_only') context.add(r.originId);
        const usable = j.evidence === 'determinable' && j.use === 'usable'
          && directions.has(j.direction) && !['limits_attribution', 'uncertain'].includes(j.external);
        evidence.push({ ...j, recordId: r.id, originId: r.originId, sequence: r.sequence,
          confirmed: j.accepted && usable, candidateEvidence: !j.accepted && usable });
      }
    }
    const confirmed = evidence.filter(j => j.confirmed), basis = confirmed.map(j => j.basis).sort();
    const decision = saved.sufficiency?.[key];
    const sufficient = !!decision && decision.scope === 'class' && !!decision.reason?.trim()
      && decision.basis?.length > 0 && decision.basis.every(value => basis.includes(value));
    const state = sufficient ? 'SUFFICIENT_EVIDENCE' : confirmed.length ? 'HAS_EVALUABLE_EVIDENCE'
      : related.size ? 'RELATED_ONLY' : 'NO_RELATED_RECORD';
    cells.push({ key, subjectId: subject.id, subjectName: subject.name, code: indicator.id, name: indicator.name,
      state, label: state === 'NO_RELATED_RECORD' && uncertain ? '尚待确认是否涉及' : coverageLabels[state],
      uncertain, supported: supported.has(indicator.id), relatedCount: related.size, contextCount: context.size,
      candidateCount: evidence.filter(j => j.candidateEvidence).length, confirmedCount: confirmed.length,
      needsReview: evidence.some(j => !j.accepted), evidence, basis, sufficiency: decision || null,
      restrictedBasis: evidence.filter(j => ['limits_attribution', 'uncertain'].includes(j.external)).map(j => j.basis).sort(),
      staleSufficiency: !!decision && !sufficient, canConfirm: syncCurrent && confirmed.length > 0,
    });
  }
  const observationCounts = Object.fromEntries((snapshot.subjects || []).map(subject => [subject.id,
    new Set(units.filter(r => r.subjectNames?.includes(subject.name) || r.knownSubjects.has(subject.id)).map(r => r.originId)).size]));
  return { schema: 'kdl.coverage.v1', cells, syncCurrent, sourceCount: sources.length, observationCounts,
    counts: Object.fromEntries(Object.keys(coverageLabels).map(key => [key, cells.filter(c => c.state === key && !(key === 'NO_RELATED_RECORD' && c.uncertain)).length])),
    uncertainCount: cells.filter(c => c.uncertain).length };
}
