import { createStoredZip } from '../../../data/zip-archive.mjs';
import { canonical } from '../../../data/value.mjs';
import { interviewHash } from '../../../fusion/interview-session.mjs';
import { fullInterview } from '../interview-types.ts';
import type { FullInterview, InterviewChunk } from '../interview-types.ts';
import type { ZipMember } from './export-types.ts';

export interface SharedInterviewExportOptions {
  interview: FullInterview; includeAudio?: boolean; fetchAudio(chunk: InterviewChunk): Promise<Uint8Array>;
  now?: string; isCurrent?: () => boolean;
}
export interface SharedInterviewExportIndex {
  schema: 'kdl.interview.shared-export.v1'; exportedAt: string; includeAudio: boolean;
  completeness: 'known_audio_complete' | 'partial_or_unknown'; notice: string;
  issues: { chunkId?: string; segmentId?: string; reason: string }[]; interview: FullInterview;
}
const extension = (mime: string) => mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : mime.includes('mpeg') ? 'mp3' : mime.includes('wav') ? 'wav' : 'webm';
const statusOf = (error: unknown) => error && typeof error === 'object' && 'status' in error ? error.status : undefined;
const cancelled = (error: unknown) => !!error && typeof error === 'object' && 'name' in error && error.name === 'AbortError';
const stale = () => Object.assign(Error('当前访谈来源已变化，未导出旧资料。'), { name: 'AbortError', staleView: true });
/** One explicit fresh snapshot, with original chunks checked before inclusion.
 * This package is independent of formal local ledger/cleanup confirmation. */
export async function exportSharedInterview({ interview, includeAudio = false, fetchAudio,
  now = new Date().toISOString(), isCurrent = () => true }: SharedInterviewExportOptions) {
  const valid = () => { if (!isCurrent()) throw stale(); };
  valid();
  if (!Number.isFinite(Date.parse(now))) throw Error('导出时间无效。');
  const frozen = structuredClone(fullInterview(interview, interview.classId, interview.id));
  const segmentIds = new Set(frozen.segments.map(segment => segment.id));
  if (segmentIds.size !== frozen.segments.length || new Set(frozen.chunks.map(chunk => chunk.id)).size !== frozen.chunks.length
    || new Set(frozen.chunks.map(chunk => chunk.sequence)).size !== frozen.chunks.length || frozen.chunks.some(chunk => !segmentIds.has(chunk.segmentId))) throw Error('访谈原音段与分块来源无法核对。');
  const files: ZipMember[] = [], obtained = new Map<string, Uint8Array<ArrayBuffer>>(), issues: SharedInterviewExportIndex['issues'] = [];
  if (includeAudio) {
    const lastSequence: unknown = (frozen as unknown as Record<string, unknown>).lastSequence;
    const ordered = frozen.chunks.map(chunk => chunk.sequence).sort((left, right) => left - right);
    if (typeof lastSequence !== 'number' || !Number.isSafeInteger(lastSequence) || lastSequence < 1
      || ordered.length !== lastSequence || ordered.some((sequence, i) => sequence !== i + 1)) {
      issues.push({ reason: 'global_sequence_or_tail_unknown' });
    }
    for (const segment of frozen.segments) {
      const endedAt: unknown = (segment as unknown as Record<string, unknown>).endedAt;
      if (typeof endedAt !== 'string' || !Number.isFinite(Date.parse(endedAt))) {
        issues.push({ segmentId: segment.id, reason: 'segment_tail_unknown' });
      }
    }
  }
  let bytesIncluded = 0;
  if (includeAudio) for (const chunk of frozen.chunks) {
    valid();
    if (!chunk.audioReady) { issues.push({ chunkId: chunk.id, reason: 'audio_pending' }); continue; }
    if (bytesIncluded + chunk.byteLength > 64 * 1024 * 1024) { issues.push({ chunkId: chunk.id, reason: 'download_size_limit' }); continue; }
    try {
      const input = await fetchAudio(structuredClone(chunk)); valid();
      if (!(input instanceof Uint8Array)) throw Error('audio_bytes_invalid');
      const bytes = new Uint8Array(input), blob = new Blob([bytes], { type: chunk.mimeType });
      if (blob.size !== chunk.byteLength || await interviewHash(blob) !== chunk.sha256) throw Error('hash_mismatch');
      valid(); obtained.set(chunk.id, bytes); bytesIncluded += bytes.byteLength;
      files.push({ name: `原音分块-${chunk.sequence}.${extension(chunk.mimeType)}`, bytes });
    } catch (error) {
      valid();
      if (cancelled(error) || error && typeof error === 'object' && 'staleView' in error && error.staleView || [401, 403, 404].includes(Number(statusOf(error)))) throw error;
      issues.push({ chunkId: chunk.id, reason: 'audio_unavailable_or_invalid' });
    }
  }
  if (includeAudio) for (const [index, segment] of frozen.segments.entries()) {
    const chunks = frozen.chunks.filter(chunk => chunk.segmentId === segment.id).sort((left, right) => left.segmentSequence - right.segmentSequence);
    if (!chunks.length || !chunks.every((chunk, i) => chunk.segmentSequence === i + 1)) { issues.push({ segmentId: segment.id, reason: 'segment_sequence_missing' }); continue; }
    if (!chunks.every(chunk => obtained.has(chunk.id))) continue;
    const blob = new Blob(chunks.map(chunk => obtained.get(chunk.id)!));
    files.push({ name: `可回听原音-${index + 1}.${extension(chunks[0]!.mimeType)}`, bytes: new Uint8Array(await blob.arrayBuffer()) }); valid();
  }
  const index: SharedInterviewExportIndex = { schema: 'kdl.interview.shared-export.v1', exportedAt: now, includeAudio,
    completeness: includeAudio && frozen.completeAudio === true && !issues.length && obtained.size === frozen.chunks.length ? 'known_audio_complete' : 'partial_or_unknown',
    notice: '包含导出时已有资料；原音齐全不代表转写或证据充分。服务未接通时，人工原话与首次ASR转写分别标记。', issues, interview: frozen };
  const text = [`访谈 ${frozen.id}`, `导出时间 ${now}`, '仅包含当前已有资料。身份、文字、证据版本详见JSON索引。',
    ...frozen.turns.flatMap(turn => [`\n${turn.id} · 文字版本${turn.version} · ${turn.firstFinal ? '首次转写' : '人工原话'}`,
      turn.effectiveText, `发言人：${canonical(turn.identity)}`,
      ...(turn.evidence.current?.units || []).flatMap(unit => [`证据对象：${unit.subjectIds.join('、') || '待定'}；指标：${unit.indicatorIds.join('、') || '待定'}`,
        ...unit.source_refs.map(ref => `来源 ${ref.record_id} v${ref.raw_revision} [${ref.start},${ref.end})：${ref.quote}`)])])].join('\n');
  files.unshift({ name: '访谈索引.json', bytes: new TextEncoder().encode(JSON.stringify(index, null, 2)) }, { name: '访谈文字.txt', bytes: new TextEncoder().encode(text) });
  valid(); const bytes = new Uint8Array(createStoredZip(files, { timestamp: now })); valid();
  return { bytes, filename: `访谈-${frozen.id}-${now.replace(/[:.]/g, '-')}.zip`, index };
}
