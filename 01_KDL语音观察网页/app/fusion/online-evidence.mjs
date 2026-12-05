// Shared evidence uses the existing source_refs convention. Offsets are Unicode
// code points, never UTF-16 DOM offsets or positions in rewritten child text.
const identifier = /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/;
const sha256 = /^[a-f0-9]{64}$/;
/** @param {unknown} value @returns {value is string} */
const validId = value => typeof value === 'string' && identifier.test(value);
/** @param {unknown} value @returns {asserts value} */
function requireValue(value) { if (!value) throw Object.assign(Error('证据来源或关联格式不正确，请核对后保存。'), { code: 'EVIDENCE_INVALID' }); }
/** @param {unknown} value @param {readonly string[]} allowed @returns {asserts value is Record<string, unknown>} */
function keys(value, allowed) {
  requireValue(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every(key => allowed.includes(key)));
}
/** @param {import('../backend/types/online-evidence.ts').EvidenceSource | null | undefined} source @param {unknown} ref @returns {ref is import('../backend/types/online-evidence.ts').EvidenceSourceRef} */
export function validateSourceRef(source, ref) {
  if (!source || typeof source.text !== 'string' || !sha256.test(source.sha256 ?? '') || !ref) return false;
  const points = [...source.text];
  // Property access preserves the existing loose read; the comparisons below validate every source field.
  const candidate = /** @type {Record<string, unknown>} */ (ref);
  return candidate.record_id === source.materialId && candidate.raw_revision === source.version && candidate.text_sha256 === source.sha256
    && candidate.offset_unit === 'unicode_code_points' && safeInteger(candidate.start) && safeInteger(candidate.end)
    && candidate.start >= 0 && candidate.end > candidate.start && candidate.end <= points.length
    && points.slice(candidate.start, candidate.end).join('') === candidate.quote;
}
/** @param {string} text @param {number} index @returns {number} */
export function utf16ToCodePoint(text, index) {
  requireValue(typeof text === 'string' && Number.isSafeInteger(index) && index >= 0 && index <= text.length);
  // A DOM selection splitting a surrogate pair must not silently move the quote.
  requireValue(!(index > 0 && index < text.length && /[\uD800-\uDBFF]/.test(text[index - 1]) && /[\uDC00-\uDFFF]/.test(text[index])));
  return [...text.slice(0, index)].length;
}
/** @param {string} text @param {number} index @returns {number} */
export function codePointToUtf16(text, index) {
  const points = [...text]; requireValue(Number.isSafeInteger(index) && index >= 0 && index <= points.length);
  return points.slice(0, index).join('').length;
}
/** @param {import('../backend/types/online-evidence.ts').EvidenceSource} source @param {number} start @param {number} end @returns {import('../backend/types/online-evidence.ts').EvidenceSourceRef} */
export function makeSourceRef(source, start, end) {
  const ref = { record_id: source.materialId, raw_revision: source.version, text_sha256: source.sha256,
    offset_unit: /** @type {const} */ ('unicode_code_points'), start, end, quote: [...source.text].slice(start, end).join('') };
  requireValue(validateSourceRef(source, ref)); return ref;
}
/** @param {unknown} units @param {import('../backend/types/online-evidence.ts').EvidenceValidation} options @returns {import('../backend/types/online-evidence.ts').EvidenceUnit[]} */
export function validateUnits(units, { source, students, indicatorIds, origin, durationMs, allowedSourceTypes = ['observer_description', 'unknown'] }) {
  requireValue(['model', 'human'].includes(origin) && validId(source?.materialId)
    && Number.isSafeInteger(source.version) && source.version >= 2 && typeof source.text === 'string'
    && sha256.test(source.sha256 ?? '') && Array.isArray(units) && units.length <= 100);
  const subjects = new Set(students.map(student => student.id)), indicators = new Set(indicatorIds);
  const seen = new Set();
  /** @type {import('../backend/types/online-evidence.ts').EvidenceUnit[]} */
  const normalized = [];
  for (const unit of /** @type {unknown[]} */ (units)) {
    keys(unit, ['id', 'subjectIds', 'indicatorIds', 'sourceType', 'source_refs', 'audio', 'status']);
    requireValue(validId(unit.id) && !seen.has(unit.id)); seen.add(unit.id);
    for (const [values, allowed] of /** @type {[unknown, Set<string>][]} */ ([[unit.subjectIds, subjects], [unit.indicatorIds, indicators]])) {
      requireValue(Array.isArray(values) && values.length <= allowed.size && values.every(id => validId(id) && allowed.has(id))
        && new Set(values).size === values.length);
    }
    requireValue(allowedSourceTypes.includes(/** @type {string} */ (unit.sourceType))
      && Array.isArray(unit.source_refs) && unit.source_refs.length > 0 && unit.source_refs.length <= 8);
    for (const ref of /** @type {unknown[]} */ (unit.source_refs)) {
      keys(ref, ['record_id', 'raw_revision', 'start', 'end', 'quote', 'text_sha256', 'offset_unit']);
      requireValue(validateSourceRef(source, ref));
    }
    const ranges = [.../** @type {import('../backend/types/online-evidence.ts').EvidenceSourceRef[]} */ (unit.source_refs)].sort((a, b) => a.start - b.start);
    requireValue(ranges.every((ref, index) => !index || ranges[index - 1].end <= ref.start));
    requireValue(['candidate', 'human_modified', 'rejected'].includes(/** @type {string} */ (unit.status)));
    if (origin === 'model') requireValue(unit.status === 'candidate' && unit.audio === null);
    else if (unit.audio !== null) {
      keys(unit.audio, ['startMs', 'endMs', 'method']);
      requireValue(unit.audio.method === 'manual' && safeInteger(unit.audio.startMs)
        && safeInteger(unit.audio.endMs) && unit.audio.startMs >= 0
        && unit.audio.endMs > unit.audio.startMs && Number.isFinite(durationMs) && unit.audio.endMs <= /** @type {number} */ (durationMs));
    }
    // All fields of this evidence unit have passed the existing checks above.
    normalized.push(/** @type {import('../backend/types/online-evidence.ts').EvidenceUnit} */ (/** @type {unknown} */ (structuredClone(unit))));
  }
  return normalized;
}
/** @param {{ audio?: import('../backend/types/online-evidence.ts').PlaybackRange | null } | null | undefined} unit @param {number} durationMs @param {number} [paddingMs] @returns {import('../backend/types/online-evidence.ts').PlaybackRange | null} */
export function playbackRange(unit, durationMs, paddingMs = 3000) {
  const range = unit?.audio;
  if (!range || range.method !== 'manual' || !Number.isFinite(durationMs) || durationMs <= 0
    || !Number.isFinite(paddingMs) || paddingMs < 0 || !Number.isSafeInteger(range.startMs)
    || !Number.isSafeInteger(range.endMs) || range.startMs < 0 || range.endMs <= range.startMs || range.endMs > durationMs) return null;
  return { startMs: Math.max(0, range.startMs - paddingMs), endMs: Math.min(durationMs, range.endMs + paddingMs), method: 'manual' };
}

/** @param {import('../backend/types/online-evidence.ts').EvidenceMaterial[]} materials @param {import('../backend/types/online-evidence.ts').EvidenceBundle[] | null | undefined} bundles */
export function evidenceAvailability(materials, bundles) {
  const byId = new Map((bundles || []).map(bundle => [bundle.materialId, bundle]));
  const counts = { complete: 0, pending: 0, failed: 0, stale: 0, unknown: 0, unavailable: 0 };
  for (const material of materials.filter(item => item.firstTranscript)) {
    const bundle = byId.get(material.id);
    if (!bundle) { counts.unknown++; continue; }
    if (bundle.status === 'stale') counts.stale++;
    else if (bundle.status === 'failed') counts.failed++;
    else if (bundle.status === 'unknown') counts.unknown++;
    else if (bundle.current?.source?.version === material.version && bundle.status === 'complete') counts.complete++;
    else if (!bundle.available) counts.unavailable++;
    else counts.pending++;
  }
  return counts;
}

/** @param {unknown} value @returns {value is number} */
function safeInteger(value) { return Number.isSafeInteger(value); }
