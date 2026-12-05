import { ApiError, object } from './contracts.ts';
import type { Material, Student } from './contracts.ts';

// The source-ref format follows fusion/online-evidence.mjs. DOM selections use
// UTF-16, while saved quotes always use Unicode code points.
export interface EvidenceSource { materialId: string; version: number; text: string; sha256: string }
export interface EvidenceRef { record_id: string; raw_revision: number; text_sha256: string; offset_unit: 'unicode_code_points'; start: number; end: number; quote: string }
export interface EvidenceAudio { startMs: number; endMs: number; method: 'manual' }
export interface EvidenceUnit { id: string; subjectIds: string[]; indicatorIds: string[]; sourceType: string; source_refs: EvidenceRef[]; audio: EvidenceAudio | null; status: 'candidate' | 'human_modified' | 'rejected' }
export interface EvidenceBatch { id: string; revision: number; source: EvidenceSource; origin: string; actorId: string; createdAt: string; units: EvidenceUnit[]; stale?: boolean; reason?: string }
export interface EvidenceJob { id: string; materialId: string; sourceVersion: number; sourceHash: string; status: string; retryOf?: string | null; retryAllowed?: boolean }
export interface EvidenceState { protocol: 'kdl.evidence.v1'; materialId: string; revision: number; status: string; available: boolean; retryAllowed?: boolean; current: EvidenceBatch | null; history: EvidenceBatch[]; jobs: EvidenceJob[] }
export const evidenceStatus: Record<string, string> = { idle: '尚无分类结果', queued: '分类排队中', running: '正在分类', failed: '分类未完成，请核对当前重试状态', unknown: '分类结果待核对，不能重复发起', stale: '原文已更新，旧引用仍可查看', complete: '分类结果已保存', unavailable: '分类模型尚未配置' };
export const evidenceLabels: Record<string, string> = { candidate: '模型关联', human_modified: '人工修订', rejected: '已否定关联' };
export const sourceTypeLabels: Record<string, string> = { observer_description: '观察员描述', unknown: '来源待确认', student_self_report: '学生自述', peer_report: '同伴描述', interviewer_question: '访谈提问' };
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(v);
const integer = (v: unknown, min = 0): v is number => Number.isSafeInteger(v) && Number(v) >= min;
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(id) && new Set(v).size === v.length;
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
export const cloneEvidence = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
export function sourceRefValid(source: EvidenceSource, ref: EvidenceRef): boolean {
  return !!source && typeof source.text === 'string' && hash(source.sha256) && !!ref && ref.record_id === source.materialId && ref.raw_revision === source.version
    && ref.text_sha256 === source.sha256 && ref.offset_unit === 'unicode_code_points' && integer(ref.start) && integer(ref.end)
    && ref.end > ref.start && ref.end <= [...source.text].length && [...source.text].slice(ref.start, ref.end).join('') === ref.quote;
}
export function utf16ToPoint(text: string, index: number): number {
  if (!integer(index) || index > text.length || index > 0 && index < text.length && /[\uD800-\uDBFF]/.test(text[index - 1]!) && /[\uDC00-\uDFFF]/.test(text[index]!)) throw Error('选区不能截断一个字符，请重新选择。');
  return [...text.slice(0, index)].length;
}
export function selectedRef(source: EvidenceSource, from: number, to: number): EvidenceRef {
  const start = utf16ToPoint(source.text, from), end = utf16ToPoint(source.text, to);
  const ref: EvidenceRef = { record_id: source.materialId, raw_revision: source.version, text_sha256: source.sha256, offset_unit: 'unicode_code_points', start, end, quote: [...source.text].slice(start, end).join('') };
  if (!sourceRefValid(source, ref)) throw Error('请先在原文中选中有效的一段文字。'); return ref;
}
export function sourcePieces(source: EvidenceSource, refs: EvidenceRef[]): { text: string; marked: boolean }[] {
  if (!refs.every(ref => sourceRefValid(source, ref))) return [{ text: source.text, marked: false }];
  const points = [...source.text], result: {text:string;marked:boolean}[] = []; let cursor = 0;
  for (const ref of [...refs].sort((a,b) => a.start - b.start)) { if (ref.start < cursor) continue; if (ref.start > cursor) result.push({ text: points.slice(cursor,ref.start).join(''), marked:false }); result.push({text:points.slice(ref.start,ref.end).join(''),marked:true}); cursor = ref.end; }
  if (cursor < points.length) result.push({text:points.slice(cursor).join(''),marked:false}); return result;
}
export async function evidenceSource(material: Material): Promise<EvidenceSource> {
  const text = material.effectiveText ?? material.firstTranscript?.text ?? '';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return { materialId: material.id, version: material.version, text, sha256: [...new Uint8Array(digest)].map(v => v.toString(16).padStart(2,'0')).join('') };
}
export function audioRange(from: string, to: string, durationMs: number): EvidenceAudio | null {
  if (!from && !to) return null;
  const startMs = Number(from) * 1000, endMs = Number(to) * 1000;
  if (!from || !to || !Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs < 0 || endMs <= startMs || endMs > durationMs) throw Error('请填写有效的起止秒数，终点不能超过原音时长。');
  return { startMs: Math.round(startMs), endMs: Math.round(endMs), method: 'manual' };
}
export function evidencePlayback(audio: EvidenceAudio | null, durationMs: number): EvidenceAudio | null {
  if (!audio || audio.method !== 'manual' || !integer(audio.startMs) || !integer(audio.endMs) || audio.endMs <= audio.startMs || audio.endMs > durationMs) return null;
  return {startMs:Math.max(0,audio.startMs-3000),endMs:Math.min(durationMs,audio.endMs+3000),method:'manual'};
}
export function validateEvidenceUnits(units: EvidenceUnit[], source: EvidenceSource, students: Student[], indicatorIds: string[], durationMs: number, allowed = ['observer_description','unknown']): EvidenceUnit[] {
  if (!Array.isArray(units) || units.length > 100 || !integer(source.version,2) || !id(source.materialId) || !hash(source.sha256)) throw Error('证据来源版本无效，请刷新核对。');
  const seen = new Set<string>();
  for (const unit of units) {
    if (!unit || !id(unit.id) || seen.has(unit.id) || !strings(unit.subjectIds) || !strings(unit.indicatorIds)
      || unit.subjectIds.some(value => !students.some(s => s.id === value)) || unit.indicatorIds.some(value => !indicatorIds.includes(value))
      || !allowed.includes(unit.sourceType) || !['candidate','human_modified','rejected'].includes(unit.status)
      || !Array.isArray(unit.source_refs) || !unit.source_refs.length || unit.source_refs.length > 8 || !unit.source_refs.every(ref => sourceRefValid(source,ref))) throw Error('请核对每条证据的来源、学生与指标。');
    if (unit.sourceType === 'interviewer_question' && (unit.subjectIds.length || unit.indicatorIds.length)) throw Error('访谈提问不能作为学生表现证据，请清空学生与指标关联。');
    const ranges = [...unit.source_refs].sort((a,b) => a.start - b.start);
    if (ranges.some((ref,index) => index > 0 && ranges[index-1]!.end > ref.start)) throw Error('同一条证据的引用不能重叠。');
    if (unit.audio && (unit.audio.method !== 'manual' || !integer(unit.audio.startMs) || !integer(unit.audio.endMs) || unit.audio.endMs <= unit.audio.startMs || unit.audio.endMs > durationMs)) throw Error('证据原音范围无法核对。');
    seen.add(unit.id);
  }
  return cloneEvidence(units);
}
export function parseEvidenceBundle(value: unknown, materialId: string): EvidenceState {
  const bad = () => { throw new ApiError('证据回执的来源或版本无法核对，请读取当前状态。',0,'INVALID_EVIDENCE_RECEIPT',true); };
  const source = (v: unknown): v is EvidenceSource => object(v) && v.materialId === materialId && integer(v.version,2) && typeof v.text === 'string' && hash(v.sha256);
  const unit = (v: unknown, s: EvidenceSource) => object(v) && id(v.id) && strings(v.subjectIds) && strings(v.indicatorIds) && typeof v.sourceType === 'string'
    && ['candidate','human_modified','rejected'].includes(String(v.status)) && Array.isArray(v.source_refs) && v.source_refs.length > 0 && v.source_refs.length <= 8
    && v.source_refs.every(r => object(r) && sourceRefValid(s,r as unknown as EvidenceRef))
    && (v.audio === null || object(v.audio) && v.audio.method === 'manual' && integer(v.audio.startMs) && integer(v.audio.endMs) && v.audio.endMs > v.audio.startMs);
  const batch = (v: unknown): v is EvidenceBatch => object(v) && id(v.id) && integer(v.revision,1) && source(v.source) && typeof v.origin === 'string' && typeof v.actorId === 'string'
    && typeof v.createdAt === 'string' && Array.isArray(v.units) && v.units.every(u => unit(u,v.source as unknown as EvidenceSource)) && new Set(v.units.map(u => (u as EvidenceUnit).id)).size === v.units.length;
  if (!object(value) || value.protocol !== 'kdl.evidence.v1' || value.materialId !== materialId || !integer(value.revision)
    || !Object.hasOwn(evidenceStatus,String(value.status)) || typeof value.available !== 'boolean' || !(value.current === null || batch(value.current))
    || !Array.isArray(value.history) || !value.history.every(batch) || !Array.isArray(value.jobs) || !value.jobs.every(j => object(j) && id(j.id) && j.materialId === materialId
      && integer(j.sourceVersion,2) && hash(j.sourceHash) && typeof j.status === 'string')) return bad();
  const result = value as unknown as EvidenceState;
  if (result.current && !result.history.some(b => b.id === result.current!.id) || result.history.some(b => b.revision > result.revision)) return bad();
  return cloneEvidence(result);
}
export const evidenceFingerprint = (units: EvidenceUnit[]) => JSON.stringify(units);
