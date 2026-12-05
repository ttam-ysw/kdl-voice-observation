import { createHttpTransport, HttpTransportError } from './services/http-transport.ts';
import type { HttpTransport } from './services/http-transport.ts';
import { ApiError, object, stale } from './contracts.ts';
export interface RequestOptions { body?: unknown; method?: string; binary?: boolean; signal?: AbortSignal; isCurrent?(): boolean }
function responseProtocol(path: string): { field: 'schema' | 'protocol'; value: string } {
  const route = path.split('?')[0]!;
  if (route === '/api/online/accounts' || route.startsWith('/api/online/accounts/')) return { field: 'protocol', value: 'kdl.accounts.v1' };
  if (route === '/api/online/commands/reconcile') return { field: 'protocol', value: 'kdl.online.command-resolution.v1' };
  if (/\/selection-sync\/snapshot$/.test(route)) return { field: 'protocol', value: 'kdl.online.selection-sync.v1' };
  if (route === '/api/online/guidance') return { field: 'schema', value: 'kdl.guidance.v1' };
  if (route === '/api/online/interviews/speech') return { field: 'schema', value: 'kdl.interview.speech.v1' };
  if (route === '/api/online/interviews' || route.startsWith('/api/online/interviews/')) return { field: 'schema', value: 'kdl.interview.v1' };
  if (/\/(?:evidence|evidence-revisions|classification)$/.test(route)) return { field: 'protocol', value: 'kdl.evidence.v1' };
  if (/\/(?:materials|sources)(?:\/|$)/.test(route)) return { field: 'protocol', value: 'kdl.shared.v1' };
  return { field: 'protocol', value: 'kdl.online.v1' };
}
const messages: Record<string, string> = {
  ONLINE_ACCOUNT_EXISTS: '这个账号已被使用，请换一个。', ONLINE_INVALID: '填写内容不符合要求，请核对。',
  ONLINE_FORBIDDEN: '当前账号没有管理权限。', ONLINE_AUTH_FAILED: '账号或密码不正确。',
  ONLINE_BUSY: '账号正在处理中，请稍后核对。',
  ONLINE_ACCOUNT_INVALID: '请填写有效的姓名、账号和密码。', ONLINE_ACCOUNT_AUTH_FAILED: '账号或密码不正确。',
  ONLINE_ACCOUNT_LIMIT: '账号数量已达上限，请联系管理员。',
  UNAUTHORIZED: '登录已失效，请重新进入。', ONLINE_CONFLICT: '课堂版本已变化，请刷新核对。',
  ONLINE_RECORDING: '仍有录音尚未结束，请先完成保存。', ONLINE_CLOSED: '课堂已进入收尾，请核对当前状态。',
  ONLINE_MATERIAL_CONFLICT: '资料版本或来源已变化，请刷新核对。', ONLINE_INTERVIEW_CONFLICT: '访谈版本或来源已变化，请刷新核对。',
  ONLINE_EVIDENCE_UNAVAILABLE: '分类服务尚未启用，原始材料仍可查看。',
};
export class ApiClient {
  csrf = ''; onDenied: (status: number, path: string) => void = () => {};
  fetcher: typeof fetch; private transport: HttpTransport;
  constructor(fetcher: typeof fetch = globalThis.fetch.bind(globalThis), transport?: HttpTransport) { this.fetcher = fetcher; this.transport = transport ?? createHttpTransport({ fetcher: (path, init) => this.fetcher(path, init) }); }
  async request(path: string, { body, method = body === undefined ? 'GET' : 'POST', binary = false, signal, isCurrent }: RequestOptions = {}): Promise<unknown> {
    method = method.toUpperCase();
    const csrf = this.csrf, writing = method !== 'GET' && method !== 'HEAD';
    const current = () => (isCurrent?.() ?? true) && csrf === this.csrf;
    const ensureCurrent = () => { if (!current() || !writing && signal?.aborted) throw stale(); };
    let response;
    try { response = await this.transport.request({ path, method, json: body, response: binary ? 'bytes' : 'json',
      signal, isCurrent: current, ...(writing ? { csrfToken: () => csrf } : {}), timeoutMs: binary ? 30000 : 15000 }); }
    catch (error) {
      ensureCurrent();
      if (!(error instanceof HttpTransportError)) throw error;
      if (error.name === 'AbortError') { const cause = stale(); Object.assign(cause, { uncertain: error.uncertain, dispatched: error.dispatched }); throw cause; }
      if ([401, 403, 404].includes(error.status)) this.onDenied(error.status, path);
      if (binary && error.status === 416) throw new ApiError('原音范围无效，请重新读取原音。', 416, 'RANGE_NOT_SATISFIABLE');
      if (error.code === 'INVALID_BINARY') throw new ApiError('原音接口返回了JSON，未将其当作录音。', error.status, 'INVALID_BINARY');
      if (error.kind === 'request') throw new ApiError('请求内容无法编码，请核对后再操作。', 0, error.code);
      if (error.kind === 'response') throw new ApiError('服务响应无法核对，请刷新当前状态。', error.status, error.status >= 400 ? 'HTTP_' + error.status : 'INVALID_RESPONSE', error.uncertain || error.status >= 500);
      throw new ApiError('连接未完成；本机原音保留，请核对当前状态。', error.status, 'NETWORK_UNCERTAIN', true);
    }
    ensureCurrent();
    if (!response.ok && [401, 403, 404].includes(response.status)) this.onDenied(response.status, path);
    if (binary && response.status === 416) throw new ApiError('原音范围无效，请重新读取原音。', 416, 'RANGE_NOT_SATISFIABLE');
    if (response.ok && binary) return response.value;
    const value = response.value;
    if (!response.ok) {
      const error = object(value) && object(value.error) ? value.error : {};
      const code = typeof error.code === 'string' ? error.code : 'HTTP_' + response.status;
      const outcome = typeof error.outcome === 'string' ? error.outcome : '';
      const uncertain = response.status >= 500 || ['unknown', 'outcome_unknown', 'result_unknown'].includes(outcome) || /(?:OUTCOME|RESULT)_UNKNOWN/.test(code);
      throw new ApiError(typeof error.message === 'string' ? error.message : messages[code] ?? '操作未完成，请按当前状态核对。', response.status, code, uncertain, outcome);
    }
    const protocol = responseProtocol(path);
    if (!object(value) || value[protocol.field] !== protocol.value) throw new ApiError('服务返回了无法识别的结果。', 0, 'INVALID_PROTOCOL', writing);
    if (protocol.value === 'kdl.guidance.v1' && (typeof value.classId !== 'string' || typeof value.memberId !== 'string' || !object(value.state))) throw new ApiError('课堂提醒来源无法核对。', 0, 'INVALID_RESPONSE', writing);
    return value;
  }
}
