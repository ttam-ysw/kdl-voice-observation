import type { RequestContext } from '../types/collection-api.ts';
import type { GuidanceRoute, GuidanceStorePort, GuidanceView } from '../types/guidance-store.ts';

export const GUIDANCE_SCHEMA = 'kdl.guidance.v1';
export const GUIDANCE_BODY_BYTES = 16384;
const identifier = /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/;
const messages: Record<string, [number, string]> = {
  INVALID: [400, '课堂提醒请求格式不正确。'], FORBIDDEN: [403, '请先加入本课。'],
  CONFLICT: [409, '这次提醒操作已有不同内容，请刷新后重试。'], UNAVAILABLE: [503, '课堂提醒服务尚未接通既有授权与额度。'],
  OUTCOME_UNKNOWN: [409, '上次提醒请求的结果与计费尚未核对，不能重复发送。'], RETRY_REQUIRED: [409, '上次提醒请求未完成，请明确点击重试。'],
  BUSY: [429, '课堂提醒正在保存，请稍后重试。'],
};
export class GuidanceError extends Error {
  declare readonly code: string;
  declare readonly status: number;
  constructor(code: string) {
    const [status, message] = messages[code] || messages.INVALID!; super(message); this.code = 'ONLINE_GUIDANCE_' + code; this.status = status;
  }
}

export type GuidanceApiStorePort = Pick<GuidanceStorePort, 'get' | 'execute'>;

export function guidanceRoute(target: unknown, method: unknown): GuidanceRoute | null {
  if (method === 'POST' && target === '/api/online/guidance') return { kind: 'command' };
  if (method !== 'GET' || typeof target !== 'string') return null;
  const match = /^\/api\/online\/guidance\?classId=([^&?]+)$/.exec(target);
  return match && identifier.test(match[1]!) ? { kind: 'read', classId: match[1]! } : null;
}

export function dispatchGuidanceRequest(store: GuidanceApiStorePort,
  { target, method, actor, input }: RequestContext): GuidanceView {
  const route = guidanceRoute(target, method); if (!route) throw new GuidanceError('INVALID');
  return route.kind === 'read' ? store.get(actor, route.classId) : store.execute(actor, input);
}
