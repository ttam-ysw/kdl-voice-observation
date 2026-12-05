// Runtime validation is still required: TypeScript cannot validate server JSON.
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export interface Member { id: string; displayName: string; role: 'admin' | 'observer' }
export interface Student { id: string; name: string; number: string | number }
export interface Roster { id: string; schoolName: string; className: string; version: number; students: Student[] }
export interface Invitation { id: string; classId: string; classTitle: string; fromMemberId: string; toMemberId: string; status: string }
export interface ClassInfo { id: string; title: string; status: 'open' | 'closing' | 'closed'; visibility: 'public' | 'private'; plannedStartAt: string; plannedEndAt: string }
export interface Summary extends ClassInfo { studentCount: number; memberCount: number; joined: boolean; canJoin: boolean }
export interface ClassMember { memberId: string; stage: string; observation: { state: 'joined' | 'observing' | 'paused' | 'completed'; startedAt?: string | null }; reportedState?: { reportedAt: string; recording?: boolean | null; pendingUploads?: number | null; pendingProcessing?: number | null } | null }
export interface Assignment { studentId: string; memberId: string }
export interface Handoff { id: string; studentIds: string[]; fromMemberId: string; toMemberId: string; status: string }
export interface Classroom extends ClassInfo { students: Student[]; members: ClassMember[]; assignments: Assignment[]; handoffs: Handoff[]; indicatorIds: string[]; rosterVersion?: number; captureLeases: { memberId: string; active: boolean }[] }
export interface Workspace { protocol: 'kdl.online.v1'; revision: number; member: Member; members: Member[]; classes: Summary[]; rosters: Roster[]; invitations: Invitation[]; indicators: { id: string; name: string; label: string }[] }
export interface Material { id: string; classId: string; authorId: string; studentIds: string[]; version: number; effectiveText?: string | null; firstTranscript?: { text: string; textSource: string } | null; revisions?: { actor: string; at: string; text: string; version?: number }[]; audioReady: boolean; source: { sequence: number; capturedAt: string; draftId?: string; audio: { sha256: string; byteLength: number; mimeType: string } } }
export interface EvidenceBundle { materialId: string; status: string; [key: string]: unknown }
export interface InterviewTurn { id?: string; effectiveText: string; version?: number; firstFinal?: { text: string } | null; manualOriginal?: { text: string; actor?: string; at?: string } | null; history?: { action?: string; type?: string; actor: string; at: string; version?: number; text?: string }[]; identity?: { kind: string; id?: string } | null }
export interface Interview extends Pick<import('../../contracts/collection-contracts.ts').Interview,'countStatus'|'speechReview'> { id: string; classId: string; authorId: string; createdAt: string; state: string; turns: InterviewTurn[]; segments: { studentIds: string[] }[]; completeAudio?: boolean; missingSequenceCount?: number; missingSequenceRanges?: {start:number;end:number}[]; pendingAudioChunkIds?: string[] }
export interface MaterialListState { classStatus: 'open' | 'closing' | 'closed'; asOf: string; incomplete: boolean; missingAudio: number; missingTranscript: number; unknownMemberIds: string[]; unfinishedMemberIds: string[]; members: {memberId:string;observationState:string;reportedAt:string|null;recording:boolean|null;pendingUploads:number|null;pendingProcessing:number|null}[] }
export interface MaterialsSnapshot { classroom: Classroom; materials: Material[]; bundles: EvidenceBundle[]; interviews: Interview[]; serviceNotice: string; state: MaterialListState | null }
export interface SharingState { known: boolean; pendingCount?: number | null; syncedCount?: number; waitingTranscriptCount?: number; error?: string }
export class ApiError extends Error {
  readonly automaticRetry = false;
  status: number; code: string; uncertain: boolean; outcome: string;
  constructor(message: string, status = 0, code = '', uncertain = false, outcome = '') { super(message); this.status = status; this.code = code; this.uncertain = uncertain; this.outcome = outcome; }
}
export const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(i => typeof i === 'string');
const list = (v: unknown): v is Record<string, unknown>[] => Array.isArray(v) && v.every(object);
const nonnegative = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;
const positive = (v: unknown): v is number => nonnegative(v) && v > 0;
const optional = (v: unknown, check: (item: unknown) => boolean) => v === undefined || check(v);
const identified = (v: unknown): v is Record<string, unknown> & { id: string } => object(v) && typeof v.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(v.id);
const student = (v: unknown) => identified(v) && typeof v.name === 'string' && ['string', 'number'].includes(typeof v.number);
const member = (v: unknown) => identified(v) && typeof v.displayName === 'string' && ['admin', 'observer'].includes(String(v.role));
const summary = (v: unknown) => identified(v) && typeof v.title === 'string' && ['open', 'closing', 'closed'].includes(String(v.status)) && ['public', 'private'].includes(String(v.visibility)) && typeof v.plannedStartAt === 'string' && typeof v.plannedEndAt === 'string';
export function revision(v: unknown): asserts v is Record<string, unknown> & { revision: number } {
  if (!object(v) || !nonnegative(v.revision)) throw new ApiError('服务返回的版本无效，请刷新核对。', 0, 'INVALID_REVISION', true);
}
export function workspace(v: unknown): Workspace {
  revision(v);
  if (v.protocol !== 'kdl.online.v1' || !member(v.member) || !list(v.members) || !v.members.every(member) || !list(v.classes) || !v.classes.every(summary)
    || !list(v.rosters) || !v.rosters.every(r => identified(r) && typeof r.schoolName === 'string' && typeof r.className === 'string' && list(r.students) && r.students.every(student))
    || !list(v.invitations) || !list(v.indicators) || !v.indicators.every(i => identified(i) && typeof i.name === 'string')) throw new ApiError('课堂列表格式无法识别，请刷新后重试。');
  return v as unknown as Workspace;
}
export function classroom(v: unknown, id: string): Classroom {
  if (!summary(v) || !object(v) || v.id !== id || !list(v.students) || !v.students.every(student)
    || !list(v.members) || !v.members.every(m => typeof m.memberId === 'string' && object(m.observation) && ['joined', 'observing', 'paused', 'completed'].includes(String(m.observation.state)))
    || !list(v.assignments) || !v.assignments.every(a => typeof a.studentId === 'string' && typeof a.memberId === 'string')
    || !list(v.handoffs) || !v.handoffs.every(h => identified(h) && strings(h.studentIds) && typeof h.fromMemberId === 'string' && typeof h.toMemberId === 'string')
    || !strings(v.indicatorIds) || !list(v.captureLeases)) throw new ApiError('课堂来源或名单格式不一致，请刷新核对。');
  const c = v as unknown as Classroom;
  const studentIds = new Set(c.students.map(s => s.id)), memberIds = new Set(c.members.map(m => m.memberId));
  if (studentIds.size !== c.students.length || memberIds.size !== c.members.length || new Set(c.assignments.map(a => a.studentId)).size !== c.assignments.length
    || c.assignments.some(a => !studentIds.has(a.studentId) || !memberIds.has(a.memberId))
    || c.handoffs.some(h => h.studentIds.some(id => !studentIds.has(id)) || !memberIds.has(h.fromMemberId) || !memberIds.has(h.toMemberId))) throw new ApiError('课堂分工来源不一致，请刷新核对。');
  return c;
}
export function materials(v: unknown, id: string): Material[] {
  if (!object(v) || v.protocol !== 'kdl.shared.v1' || v.classId !== id || !list(v.materials) || !v.materials.every(m => identified(m) && m.classId === id && typeof m.authorId === 'string' && strings(m.studentIds)
    && typeof m.audioReady === 'boolean' && positive(m.version) && object(m.source) && positive(m.source.sequence) && object(m.source.audio) && typeof m.source.capturedAt === 'string'
    && typeof m.source.audio.sha256 === 'string' && /^[a-f0-9]{64}$/.test(m.source.audio.sha256) && positive(m.source.audio.byteLength) && typeof m.source.audio.mimeType === 'string'
    && (m.effectiveText == null || typeof m.effectiveText === 'string')
    && (m.firstTranscript == null || object(m.firstTranscript) && typeof m.firstTranscript.text === 'string' && ['asr','manual'].includes(String(m.firstTranscript.textSource)))
    && optional(m.revisions, value => list(value) && value.every(row => typeof row.actor === 'string' && typeof row.at === 'string' && typeof row.text === 'string')))) throw new ApiError('资料来源与本课不一致，未显示该结果。');
  return v.materials as unknown as Material[];
}
export function materialList(v: unknown, id: string): { materials: Material[]; state: MaterialListState | null } {
  const sources = materials(v, id);
  const state = object(v) ? v.state : undefined;
  if (state == null) return { materials: sources, state: null };
  if (!object(state) || !['open','closing','closed'].includes(String(state.classStatus)) || typeof state.asOf !== 'string' || typeof state.incomplete !== 'boolean'
    || !nonnegative(state.missingAudio) || !nonnegative(state.missingTranscript) || !strings(state.unknownMemberIds) || !strings(state.unfinishedMemberIds)
    || !list(state.members) || !state.members.every(m => typeof m.memberId === 'string' && ['joined','observing','paused','completed'].includes(String(m.observationState))
      && (m.reportedAt === null || typeof m.reportedAt === 'string') && (m.recording === null || typeof m.recording === 'boolean')
      && (m.pendingUploads === null || nonnegative(m.pendingUploads)) && (m.pendingProcessing === null || nonnegative(m.pendingProcessing)))) throw new ApiError('资料完整性状态无法核对，请刷新。');
  return { materials: sources, state: state as unknown as MaterialListState };
}
export function interviews(v: unknown, id: string): Interview[] {
  if (!object(v) || v.schema !== 'kdl.interview.v1' || !list(v.interviews) || !v.interviews.every(i => identified(i) && i.classId === id && typeof i.authorId === 'string'
    && typeof i.createdAt === 'string' && ['recording','paused','interrupted','completed'].includes(String(i.state))
    && list(i.segments) && i.segments.every(s => strings(s.studentIds)) && list(i.turns) && i.turns.every(t => identified(t) && typeof t.effectiveText === 'string'
      && optional(t.version, positive) && (t.firstFinal == null || object(t.firstFinal) && typeof t.firstFinal.text === 'string')
      && (t.manualOriginal == null || object(t.manualOriginal) && typeof t.manualOriginal.text === 'string')
      && optional(t.identity, value => value === null || object(value) && (value.kind === 'unrelated' || ['member','student'].includes(String(value.kind)) && typeof value.id === 'string'))
      && optional(t.history, value => list(value) && value.every(h => typeof h.actor === 'string' && typeof h.at === 'string')))
    && optional(i.completeAudio, value => typeof value === 'boolean') && optional(i.missingSequenceCount, nonnegative)
    && optional(i.pendingAudioChunkIds, strings) && optional(i.missingSequenceRanges, value => list(value) && value.every(range => positive(range.start) && positive(range.end) && range.end >= range.start))
    && (i.completeAudio !== true || i.state === 'completed' && !(Number(i.missingSequenceCount) > 0) && !(Array.isArray(i.pendingAudioChunkIds) && i.pendingAudioChunkIds.length) && !(Array.isArray(i.missingSequenceRanges) && i.missingSequenceRanges.length)))) throw new ApiError('访谈来源或原音完整性格式无法核对。');
  return v.interviews as unknown as Interview[];
}
export function bundles(v: unknown, id: string, sources: Material[]): EvidenceBundle[] {
  if (!object(v) || v.protocol !== 'kdl.evidence.v1' || v.classId !== id || !list(v.bundles) || !v.bundles.every(b => typeof b.materialId === 'string' && sources.some(s => s.id === b.materialId) && typeof b.status === 'string')) throw new ApiError('证据来源与原始材料不一致。');
  return v.bundles as EvidenceBundle[];
}
export const stale = () => Object.assign(new Error('此读取已失效。'), { name: 'AbortError', staleView: true });
export const stateNames: Record<string, string> = { open: '开放中', closing: '收尾中', closed: '已结束', joined: '未开始', observing: '观察中', paused: '暂时退出', completed: '已完成' };
