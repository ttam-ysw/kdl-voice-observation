import { createStoredZip } from '../../../data/zip-archive.mjs';
import { validateInterviewSession, validateInterviewChunk, interviewHash } from '../../../fusion/interview-session.mjs';
import type { InterviewSession, InterviewChunk, InterviewPendingChunk } from './interview-types.ts';
import type { ZipMember } from './export-types.ts';
import { interviewLiveJournal } from './interview-transcription.ts';
import { interviewSpeechJournal } from './interview-iflytek.ts';

export interface LocalInterviewExportOptions {
  session: InterviewSession; chunks: (InterviewChunk | InterviewPendingChunk)[]; includeAudio: boolean;
  pending?: boolean; nativeAudioOnly?: boolean; now?: string; isCurrent?: () => boolean;
}
const extension = (mime: string) => /wav/.test(mime) ? 'wav' : /mp4|m4a/.test(mime) ? 'm4a' : /ogg/.test(mime) ? 'ogg' : 'webm';
/** Freezes metadata before any asynchronous byte reads. Concurrent later chunks
 * remain in the recorder/store; only this snapshot's confirmed prefix is used. */
export async function exportLocalInterview({ session, chunks, includeAudio, pending = false, nativeAudioOnly = false, now = new Date().toISOString(), isCurrent = () => true }: LocalInterviewExportOptions) {
  const valid = () => { if (!isCurrent()) throw Object.assign(Error('访谈来源已变化，未导出旧资料。'), { name: 'AbortError' }); };
  valid(); if (!Number.isFinite(Date.parse(now))) throw Error('访谈导出时间无效。');
  const frozen = structuredClone(validateInterviewSession(session));
  const rows = chunks.filter(chunk => pending || chunk.sequence <= frozen.chunkCount).map(chunk => structuredClone(chunk));
  if (includeAudio && rows.reduce((sum, chunk) => sum + chunk.blob.size, 0) > 128 * 1024 * 1024) throw Error('原音较大，请分别导出各段，或仅导出文字与索引。');
  const segmentIds = new Set(frozen.segments.map(segment => segment.id)), sequences = new Set<number>(), ids = new Set<string>();
  const files: ZipMember[] = [], indexChunks = [], integrityIssues: { chunkId: string; reason: string }[] = [];
  const omittedAudio: { id: string; kind: string; reason: string }[] = [];
  function omittedPcm(audio: Blob, sha256: string | undefined, id: string, kind: string) {
    const reason = 'not_verified_during_readonly_pcm_recovery'; omittedAudio.push({ id, kind, reason });
    return { kind, mimeType: audio.type, byteLength: audio.size, sha256, path: null, availability: 'not_exported', reason };
  }
  for (const chunk of rows) {
    valid();
    if (chunk.interviewId !== frozen.id || !segmentIds.has(chunk.segmentId) || !Number.isSafeInteger(chunk.sequence) || chunk.sequence <= 0
      || !Number.isSafeInteger(chunk.segmentSequence) || chunk.segmentSequence <= 0 || sequences.has(chunk.sequence) || ids.has(chunk.id)
      || !(chunk.blob instanceof Blob) || chunk.blob.size !== chunk.byteLength) throw Error('访谈导出分块来源无法核对。');
    sequences.add(chunk.sequence); ids.add(chunk.id);
    if (!pending) validateInterviewChunk(chunk);
    const hash = await interviewHash(chunk.blob); valid();
    if (!pending && hash !== chunk.sha256) throw Error('访谈原音完整性未通过，未生成资料包。');
    if (pending && chunk.sha256 && hash !== chunk.sha256) integrityIssues.push({ chunkId: chunk.id, reason: 'retained_metadata_hash_mismatch' });
    const { blob, ...metadata } = chunk; indexChunks.push(pending ? { ...metadata, verifiedExportSha256: hash } : metadata);
    if (includeAudio) files.push({ name: chunk.id + '.' + extension(chunk.mimeType), bytes: new Uint8Array(await blob.arrayBuffer()) });
  }
  const missingSequenceRanges: { start: number; end: number }[] = []; let expected = 1;
  if (!pending) {
    for (const sequence of [...sequences].sort((a, b) => a - b)) { if (sequence > expected) missingSequenceRanges.push({ start: expected, end: sequence - 1 }); expected = sequence + 1; }
    if (expected <= frozen.chunkCount) missingSequenceRanges.push({ start: expected, end: frozen.chunkCount });
  }
  // WAV derivatives have their own explicit index and filename prefix. They are never
  // mixed with the original encoder chunks or silently JSON-encoded as {}.
  let exportSession: Record<string, unknown> = frozen;
  if (frozen.liveTranscription !== undefined) {
    const journal = interviewLiveJournal(frozen), tasks = [];
    if (!nativeAudioOnly && includeAudio && rows.reduce((sum, row) => sum + row.blob.size, 0) + journal.tasks.reduce((sum, row) => sum + (row.audio?.size??0), 0) > 128 * 1024 * 1024) throw Error('原音与转写音频较大，请仅导出文字与索引并另存私有备份。');
    for (const task of journal.tasks) {
      const { audio, ...metadata } = task; valid();
      if(!audio){tasks.push({...metadata,audio:{kind:'canonical-pcm-range',...task.audioRange,sha256:task.sha256}});continue;}
      if (nativeAudioOnly) { tasks.push({ ...metadata, audio: omittedPcm(audio, task.sha256, task.id, 'transcription-pcm-source') }); continue; }
      if (await interviewHash(audio) !== task.sha256) throw Error('转写音频完整性未通过，未生成资料包。');
      const path = 'transcription-pcm-' + task.id + '.wav';
      if (includeAudio) files.push({ name: path, bytes: new Uint8Array(await audio.arrayBuffer()) });
      tasks.push({ ...metadata, audio: { kind: 'transcription-pcm-source', mimeType: audio.type, byteLength: audio.size, sha256: task.sha256, path: includeAudio ? path : null } });
    }
    exportSession = { ...frozen, liveTranscription: { schema: journal.schema, tasks } };
  }
  if (frozen.iflytekSpeech !== undefined) {
    const journal = interviewSpeechJournal(frozen), pieces = [];
    if (!nativeAudioOnly && includeAudio && rows.reduce((sum,row) => sum + row.blob.size,0) + journal.pieces.reduce((sum,row) => sum + row.audio.size + (row.sourceAudio?.size ?? 0),0) > 128 * 1024 * 1024) throw Error('原音与转写音频较大，请仅导出文字与索引并另存私有备份。');
    for (const piece of journal.pieces) {
      const { audio, sourceAudio, ...metadata } = piece; valid();
      if (nativeAudioOnly) {
        pieces.push({ ...metadata, ...(sourceAudio ? { sourceAudio: omittedPcm(sourceAudio, piece.sourceSha256, piece.id, 'iflytek-original-pcm-source') } : {}),
          audio: omittedPcm(audio, piece.sha256, piece.id, 'transcription-pcm-source') }); continue;
      }
      if (await interviewHash(audio) !== piece.sha256) throw Error('实时转写音频完整性未通过，未生成资料包。');
      const path = 'iflytek-pcm-' + piece.id + '.wav';
      if (includeAudio) files.push({ name: path, bytes: new Uint8Array(await audio.arrayBuffer()) });
      let originalPcm;
      if (sourceAudio) {
        if (await interviewHash(sourceAudio) !== piece.sourceSha256) throw Error('实时转写源音频完整性未通过。');
        const sourcePath = 'iflytek-pcm-original-' + piece.id + '.wav';
        if (includeAudio) files.push({ name: sourcePath, bytes: new Uint8Array(await sourceAudio.arrayBuffer()) });
        originalPcm = { mimeType: sourceAudio.type, byteLength: sourceAudio.size, sha256: piece.sourceSha256, path: includeAudio ? sourcePath : null };
      }
      pieces.push({ ...metadata, ...(originalPcm ? { sourceAudio: originalPcm } : {}), audio: { kind: 'transcription-pcm-source', mimeType: audio.type, byteLength: audio.size, sha256: piece.sha256, path: includeAudio ? path : null } });
    }
    exportSession = { ...exportSession, iflytekSpeech: { ...journal, pieces } };
  }
  const index = { schema: 'kdl.interview.export.v1', exportedAt: now, completeness: 'partial_or_unknown',
    note: nativeAudioOnly ? '旧访谈转写音频无法读取，本包只核验并按选择导出原音。转写音频未核验、未导出，原元数据与逐项遗漏原因保留；本包不是完整访谈备份。' : pending ? '同一编码段的原始块，单块可能无法播放。按segmentId、segmentSequence与已保存块组合。' : frozen.liveTranscription || frozen.iflytekSpeech ? '当前本机已有材料；分段转写与原音分别保存，说话人和逐句时间未自动确认。' : '当前本机已有材料；转写服务未启用，不代表全部内容已整理。',
    session: exportSession, chunks: indexChunks, snapshotRevision: frozen.revision, pendingOnly: pending, includeAudio,
    missingSequenceCount: pending ? null : missingSequenceRanges.reduce((sum, range) => sum + range.end - range.start + 1, 0), missingSequenceRanges, integrityIssues,
    ...(nativeAudioOnly ? { nativeAudioOnly: true, omittedAudio } : {}) };
  files.unshift({ name: pending ? '未保存原音清单.json' : '访谈资料.json', bytes: new TextEncoder().encode(JSON.stringify(index, null, 2)) });
  valid(); const bytes = new Uint8Array(createStoredZip(files, { timestamp: now })); valid();
  return { bytes, filename: (pending ? '待保存原音-' : '') + frozen.id + '-' + Date.parse(now) + '.zip', index };
}
