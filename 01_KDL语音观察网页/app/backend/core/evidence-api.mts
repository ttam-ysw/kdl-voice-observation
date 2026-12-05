import type { EvidenceList, EvidenceRequest, EvidenceRoute, EvidenceStore, StoredBundle } from '../types/evidence-store.ts';

export const EVIDENCE_PROTOCOL = 'kdl.evidence.v1';
export const EVIDENCE_BODY_BYTES = 1024 * 1024;
const id = '[A-Za-z0-9][A-Za-z0-9_-]{0,159}';
const materialPath = new RegExp(`^/api/online/materials/(${id})/(evidence|evidence-revisions|classification)$`);
const classroomPath = new RegExp(`^/api/online/classes/(${id})/evidence$`);
const errors: Record<string, readonly [number, string]> = {
  INVALID: [400, '证据片段或来源位置不正确，请核对原文。'], FORBIDDEN: [403, '只有采集者或已加入本课的管理员可以操作。'],
  CONFLICT: [409, '来源或证据版本已变化，请刷新后再操作。'], NOT_READY: [409, '请先保存并同步原音与首次文字。'],
  UNAVAILABLE: [503, '分类服务尚未接通既有授权与额度，暂不发起模型请求。'],
  BUSY: [429, '证据正在保存，请稍后重试。'], RETRY_REQUIRED: [409, '上次分类未完成，请明确点击重试；系统不会自动重复请求。'],
  OUTCOME_UNKNOWN: [409, '上次请求结果和计费尚未核对，暂不能重新发送。'],
};
export class EvidenceError extends Error {
  declare readonly code: string;
  declare readonly status: number;
  constructor(code: string) {
    const item = errors[code] ?? errors.INVALID!; super(item[1]); this.code = `ONLINE_EVIDENCE_${code}`; this.status = item[0];
  }
}

export type EvidenceApiStorePort = Pick<EvidenceStore, 'list' | 'read' | 'revise' | 'classify'>;
export type EvidenceDispatchResponse = StoredBundle | EvidenceList;

export function evidenceRoute(target: string | null | undefined, method: string | undefined): EvidenceRoute | null {
  const list = classroomPath.exec(target ?? '');
  if (list && method === 'GET') return { kind: 'list', classId: list[1]! };
  const match = materialPath.exec(target ?? ''); if (!match) return null;
  const kind = match[2] === 'evidence' && method === 'GET' ? 'read'
    : match[2] === 'evidence-revisions' && method === 'POST' ? 'revise'
      : match[2] === 'classification' && method === 'POST' ? 'classify' : null;
  return kind ? { kind, materialId: match[1]! } : null;
}

export function dispatchEvidenceRequest(store: EvidenceApiStorePort,
  { target, method, actor, input }: EvidenceRequest): EvidenceDispatchResponse {
  const route = evidenceRoute(target, method);
  if (!route) throw new EvidenceError('INVALID');
  if (route.kind === 'list') return store.list(actor, route.classId);
  if (route.kind === 'read') return store.read(actor, route.materialId);
  if (route.kind === 'revise') return store.revise(actor, route.materialId, input);
  return store.classify(actor, route.materialId, input);
}
