import { fullInterview, allowsInterviewRetry } from '../interview-types.ts';
import type { FullInterview, InterviewBatch } from '../interview-types.ts';
import type { InterviewSession, InterviewStore, InterviewTurn } from './interview-types.ts';
import { interviewDerivedTurn } from '../../../fusion/interview-document.mjs';

/** The page is shared. Only online admission, synchronization and permissions
 * differ; none of these hooks creates a second recorder or command journal. */
export interface InterviewCaptureStrategy {
  scope: string; classId: string; observerId: string;
  students: readonly { id: string; name: string; number?: string | number }[];
  members: readonly { id: string; name: string }[];
  ownedStudentIds?: readonly string[];
  indicatorIds: readonly string[];
  canRecord(): boolean;
  getPhase?(): string | null | undefined;
  isCurrent?(): boolean;
  getOutline?(): Promise<unknown>;
  beforeRecord?(session: InterviewSession, segmentId: string, store: InterviewStore): Promise<unknown>;
  afterRecovery?(session: InterviewSession, store: InterviewStore): Promise<unknown>;
  afterRecord?(session: InterviewSession, store: InterviewStore): Promise<unknown>;
  afterEdit?(session: InterviewSession, store: InterviewStore): Promise<unknown>;
  getDerived?(session: InterviewSession, store: InterviewStore): Promise<unknown>;
  retryClassification?(session: InterviewSession, turnId: string, store: InterviewStore): Promise<unknown>;
  retryFollowup?(session: InterviewSession, store: InterviewStore): Promise<unknown>;
  speechRequest?(body: Record<string, unknown>): Promise<unknown>;
  streamRequest?(kind: 'ticket' | 'state' | 'retry', body: Record<string, unknown>): Promise<unknown>;
  syncAudio?(session: InterviewSession, store: InterviewStore, boundary?: { throughSequence: number }): Promise<unknown>;
}
export type InterviewDerivedProjection = { status: string; evidence: (InterviewBatch & { sourceVersion: number }) | null; history: unknown[] };

export function interviewCaptureDerived(value: unknown, session: InterviewSession): FullInterview | null {
  if (value == null) return null;
  if (typeof value !== 'object' || !('interview' in value) || value.interview == null) return null;
  const remote = fullInterview(value.interview, session.classId, session.id);
  if (remote.authorId !== session.observerId) throw Error('访谈处理结果不属于原观察员。');
  return remote;
}
export function interviewCaptureTurn(local: InterviewTurn | undefined, remote: FullInterview | null): InterviewDerivedProjection | null {
  const shared = remote?.turns.find(turn => turn.id === local?.id);
  if (!local || !shared || local.identityVersion !== shared.identityVersion) return null;
  return interviewDerivedTurn(local, shared);
}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
/** A single silent question. Delayed derived content is displayed only when
 * its exact local sources, identities, evidence and outline still match. */
export function interviewCaptureFollowup(session: InterviewSession | null, remote: FullInterview | null) {
  const state = remote?.followup, current = state?.current;
  const refs = current?.source_refs;
  const dependencies = Array.isArray(current?.contextTurns) ? current.contextTurns : refs;
  const matches = !!session && !!remote && !!current && Array.isArray(refs) && Array.isArray(dependencies)
    && JSON.stringify(session.document.outline) === JSON.stringify(remote.outline)
    && dependencies.every(item => {
      if (!object(item)) return false;
      const id = item.turnId ?? item.record_id, local = session.document.turns.find(turn => turn.id === id);
      const shared = remote.turns.find(turn => turn.id === id);
      return !!interviewCaptureTurn(local, remote) && (!local?.evidence || local.evidence.stale
        || JSON.stringify(local.evidence.units) === JSON.stringify(shared?.evidence.current?.units));
    }) && refs.every(ref => {
      if (!object(ref)) return false;
      const local = session.document.turns.find(turn => turn.id === ref.record_id);
      return !!local && !!interviewCaptureTurn(local, remote) && local.source.version === ref.raw_revision && local.source.sha256 === ref.text_sha256;
    });
  return {
    question: matches ? current.question : '当时具体发生了什么，你又是怎么做的？',
    status: state?.status ?? 'unavailable',
    label: state?.status === 'failed' ? '本次更新失败 · 仍有效的旧追问保留'
      : ['unknown', 'outcome_unknown'].includes(state?.status ?? '') ? '上次结果待核对 · 不会重复请求'
      : ['queued', 'running'].includes(state?.status ?? '') ? '正在更新 · 可继续访谈'
      : matches ? '根据已保存原话 · 自行决定是否提问' : '基础提示 · 自行决定是否提问',
    canRetry: !!remote && allowsInterviewRetry(remote, 'followup'),
  };
}
