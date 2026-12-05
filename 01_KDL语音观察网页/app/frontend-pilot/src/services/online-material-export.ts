import { object, stale } from '../contracts.ts';
import type { Classroom, Material, EvidenceBundle } from '../contracts.ts';
import type { EvidenceBatch } from '../evidence.ts';
interface ExportEvidenceBatch extends EvidenceBatch {sourceValid?:boolean}
interface ExportEvidenceBundle extends EvidenceBundle {current?:ExportEvidenceBatch|null;history?:ExportEvidenceBatch[]}
interface AudioFile {materialId:string;file:string;sha256:string;byteLength:number;mediaRange:string;alignmentStatus:string}
export interface OnlineMaterialExportOptions {classroom:Classroom;materials:(Material&{source:Material['source']&{durationMs?:number}})[];fetchAudio(material:Material):Promise<Uint8Array|ArrayBuffer>;includeAudio?:boolean;timestamp?:string;exportId?:string;maxAudioBytes?:number;evidenceBundles?:EvidenceBundle[];isCurrent?():boolean}
function exportEvidenceBundle(value:EvidenceBundle):ExportEvidenceBundle {
 const copy=structuredClone(value);
 const batch=(v:unknown)=>object(v)&&typeof v.id==='string'&&Array.isArray(v.units);
 if(copy.history!==undefined&&(!Array.isArray(copy.history)||!copy.history.every(batch))||copy.current!==undefined&&copy.current!==null&&!batch(copy.current))throw Error('分类历史格式无法核对。');
 // Source hashes and all unit fields are checked below by the shared validator;
 // invalid historical sources remain visible as stale, never current evidence.
 return copy as ExportEvidenceBundle;
}
import { createStoredZip, inspectStoredZip } from '../../../data/zip-archive.mjs';
import { digest } from '../../../data/value.mjs';
import { evidenceAvailability, validateUnits, playbackRange } from '../../../fusion/online-evidence.mjs';
import { guidanceCatalog } from '../../../fusion/guidance-catalog.mjs';

const encode = (value:string) => new TextEncoder().encode(value);
const extension = (mime:string) => /mp4|m4a/.test(mime) ? 'm4a' : /ogg/.test(mime) ? 'ogg' : /wav/.test(mime) ? 'wav' : 'webm';

export function materialAvailability(classroom:Classroom, materials:Material[], now = Date.now(), evidenceBundles?:EvidenceBundle[]) {
  const members = classroom.members.map(member => {
    const state = member.reportedState;
    const fresh = state && now - Date.parse(state.reportedAt) >= 0 && now - Date.parse(state.reportedAt) <= 60000;
    return { memberId: member.memberId, observationState: member.observation.state,
      unfinished: ['observing', 'paused'].includes(member.observation.state),
      pendingUploads: fresh && Number.isInteger(state.pendingUploads) ? state.pendingUploads : null,
      pendingProcessing: fresh && Number.isInteger(state.pendingProcessing) ? state.pendingProcessing : null,
      reportedAt: state?.reportedAt ?? null, reportScope: 'last_reported_device' };
  });
  return { scope: 'server_snapshot', memberReports: members,
    materialCount: materials.length, missingAudioCount: materials.filter(item => !item.audioReady).length,
    waitingTranscriptCount: materials.filter(item => !item.firstTranscript).length,
    unfinishedObservers: members.filter(item => item.unfinished).length,
    unknownObservers: members.filter(item => item.pendingUploads === null).length,
    knownPendingUploads: members.reduce((sum, item) => sum + (item.pendingUploads ?? 0), 0),
    classificationStatus: evidenceBundles === undefined ? 'not_connected' : 'available_snapshot',
    ...(evidenceBundles === undefined ? {} : { classification: evidenceAvailability(materials, evidenceBundles) }), completeness: 'partial_or_unknown' };
}

export function materialAvailabilityText(state:ReturnType<typeof materialAvailability>) {
  return `当前已共享 ${state.materialCount} 份原始采集，${state.missingAudioCount} 份原音待上传，${state.waitingTranscriptCount} 份尚无首次文字（含重录前原音）；`
    + `${state.knownPendingUploads} 份已知待同步，${state.unfinishedObservers} 位观察员尚未完成，${state.unknownObservers} 位同步状态未知。`
    + '设备回报只说明该设备当前状态，不能保证其他设备已全部上传。'
    + (state.classification ? `分类：${state.classification.complete} 份已有当前结果，${state.classification.pending} 份待处理，${state.classification.failed} 份失败，${state.classification.stale} 份需更新，${state.classification.unknown} 份状态未知，${state.classification.unavailable} 份模型未启用。` : '指标分类状态尚未取得。');
}

export async function verifyMaterialAudio(material:Material, input:Uint8Array|ArrayBuffer) {
  const bytes = new Uint8Array(input instanceof Uint8Array ? input : new Uint8Array(input));
  const expected = { ...material.source.audio };
  if (bytes.byteLength !== expected.byteLength || (await digest(new Uint8Array(bytes))).value !== expected.sha256)
    throw Error('原音完整性核对未通过，请刷新或重新同步；本次不会使用这些字节。');
  return bytes;
}

/** A new immutable export snapshot; it never changes the original local ledger. */
export async function exportOnlineMaterials({ classroom, materials, fetchAudio, includeAudio = false,
  timestamp = new Date().toISOString(), exportId = crypto.randomUUID(), maxAudioBytes = 128 * 1024 * 1024, evidenceBundles, isCurrent = () => true }:OnlineMaterialExportOptions) {
  const ensureCurrent=()=>{if(!isCurrent())throw stale();};
  ensureCurrent();
  ({classroom,materials,evidenceBundles}=structuredClone({classroom,materials,evidenceBundles}));
  if(materials.some(m=>m.classId!==classroom.id)||new Set(materials.map(m=>m.id)).size!==materials.length)throw Error('资料来源与当前课堂不一致。');
  const evidence:ExportEvidenceBundle[] = [], evidenceWarnings:{materialId:string;batchId:string;reason:string}[] = [];
  for (const bundle of evidenceBundles || []) {
    const material = materials.find(item => item.id === bundle.materialId);
    if (!material || evidence.some(item => item.materialId === bundle.materialId)) throw Error('分类资料与本课原始材料不一致。');
    const copy = exportEvidenceBundle(bundle);
    for (const batch of [...(copy.history || []), ...(copy.current ? [copy.current] : [])]) {
      const source = batch.source;
      const expected = source?.version === 2 ? material.firstTranscript?.text : material.revisions?.[source?.version - 3]?.text;
      try {
        if (source?.materialId !== material.id || expected === undefined || source.text !== expected
          || (await digest(encode(source.text))).value !== source.sha256) throw Error('引用文本版本无法核对');
        validateUnits(batch.units, { source, students: classroom.students, indicatorIds: guidanceCatalog.indicators.map(item => item.id),
          origin: batch.origin, durationMs: material.source.durationMs ?? 0 });
        batch.sourceValid = true;
      } catch {
        batch.sourceValid = false; batch.stale = true;
        evidenceWarnings.push({ materialId: material.id, batchId: batch.id, reason: '引用来源待核对，不作当前有效关联' });
      }
    }
    if (copy.current && (!copy.current.sourceValid || copy.current.source.version !== material.version)) {
      copy.current = null; copy.status = 'stale';
    }
    evidence.push(copy);
  }
  const availability = materialAvailability(classroom, materials, Date.parse(timestamp), evidenceBundles === undefined ? undefined : evidence);
  const snapshot = { schema: 'kdl.online.material-export.v1', exportId, exportedAt: timestamp,
    classId: classroom.id, title: classroom.title, classStatus: classroom.status,
    students: structuredClone(classroom.students), indicatorPlan: [...classroom.indicatorIds],
    availability, scopeNotice: '仅包含导出时服务器已提供的材料；材料可能未齐全。未同步、未处理和未知状态不等于没有观察。',
    classificationNotice: '分类关联与人工修订分别标明；未处理或归属待定不表示没有相关记录。采集时负责学生不等于证据对象；关联不代表证据充分或学生评价。',
    materials: structuredClone(materials), evidenceBundles: evidence, evidenceWarnings, audioFiles: [] as AudioFile[], omittedAudio: [] as {id:string;reason:string}[] };
  const entries:{name:string;bytes:Uint8Array}[] = []; let totalBytes = 0;
  if (includeAudio) for (const material of materials) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(material.id)) throw Error('资料标识无效，无法导出。');
    if (!material.audioReady) { snapshot.omittedAudio.push({ id: material.id, reason: '原音尚未上传' }); continue; }
    if (totalBytes + material.source.audio.byteLength > maxAudioBytes) {
      snapshot.omittedAudio.push({ id: material.id, reason: '超过本次资料包容量，原音仍在服务器保留' }); continue;
    }
    try {
      ensureCurrent();
      const bytes = await verifyMaterialAudio(material, await fetchAudio(structuredClone(material)));
      ensureCurrent();
      const name = `audio_${material.id}.${extension(material.source.audio.mimeType)}`;
      entries.push({ name, bytes }); totalBytes += bytes.byteLength;
      snapshot.audioFiles.push({ materialId: material.id, file: name, sha256: material.source.audio.sha256, byteLength: bytes.byteLength,
        mediaRange: 'whole_original', alignmentStatus: 'not_aligned' });
    } catch (error) {
      ensureCurrent();
      if (object(error) && (error.staleView === true || error.name === 'AbortError')) throw error;
      if (object(error) && [401, 403, 404].includes(Number(error.status))) throw error;
      snapshot.omittedAudio.push({ id: material.id, reason: error instanceof Error ? error.message : '本次读取原音失败' });
    }
  }
  const lines = [classroom.title, `导出时间：${timestamp}`, `导出编号：${exportId}`, '材料未齐全或完整性尚待确认',
    snapshot.scopeNotice, materialAvailabilityText(availability), snapshot.classificationNotice,
    includeAudio ? `本资料包含 ${snapshot.audioFiles.length} 份原音；另有 ${snapshot.omittedAudio.length} 份未取得，详见来源索引。` : '本次为文字导出，不包含音频文件。', ''];
  for (const material of materials) {
    lines.push(`来源 ${material.id} · 采集者 ${material.authorId} · ${material.source.capturedAt}`,
      `采集时负责范围：${material.studentIds.map(id => classroom.students.find(student => student.id === id)?.name ?? id).join('、')}（非证据归属判断）`,
      `首次文字：${material.firstTranscript?.text ?? '尚无'}`,
      `当前文字（版本${material.version}）：${material.effectiveText ?? material.firstTranscript?.text ?? '尚无'}`, '');
    const bundle = evidence.find(item => item.materialId === material.id);
    if (!bundle) { lines.push('分类状态：未取得', ''); continue; }
    lines.push(`分类状态：${bundle.status}；旧版本及作业状态见来源索引。`);
    for (const unit of bundle.current?.units || []) {
      const labels = unit.indicatorIds.map(id => `${id} ${guidanceCatalog.indicators.find(item => item.id === id)?.name ?? ''}`).join('、');
      lines.push(`证据 ${unit.id} · ${unit.status === 'candidate' ? '模型关联' : unit.status === 'rejected' ? '已拒绝关联' : '人工修订'}`,
        `被描述学生：${unit.subjectIds.map(id => classroom.students.find(item => item.id === id)?.name ?? id).join('、') || '待定'}；指标：${labels || '待定'}`);
      for (const ref of unit.source_refs) lines.push(`文字版本${ref.raw_revision} · Unicode码点 [${ref.start}, ${ref.end})：${ref.quote}`);
      const range = playbackRange(unit, material.source.durationMs ?? 0);
      lines.push(range ? `人工核对音频范围 ${unit.audio!.startMs}–${unit.audio!.endMs}ms；回听上下文 ${range.startMs}–${range.endMs}ms，不扩大证据范围。`
        : '片段音频时间待定位；可取得时回听整条原音。', '');
    }
  }
  entries.unshift({ name: 'materials.txt', bytes: encode(lines.join('\n')) }, { name: 'source-index.json', bytes: encode(JSON.stringify(snapshot, null, 2)) });
  ensureCurrent();
  const bytes = createStoredZip(entries, { timestamp });
  const actual=inspectStoredZip(bytes);
  if(actual.length!==entries.length||actual.some((a,i)=>a.name!==entries[i]!.name||a.bytes.length!==entries[i]!.bytes.length||a.bytes.some((b,j)=>b!==entries[i]!.bytes[j])))throw Error('资料包成员校验失败。');
  ensureCurrent();
  return { bytes, snapshot, filename: `KDL-${includeAudio ? '原音资料包' : '文字资料'}-${timestamp.replace(/[:.]/g, '-')}-${exportId.slice(0, 8)}.zip` };
}
