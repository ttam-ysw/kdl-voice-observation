import type {
  OnlineDispatchResponse,
  OnlineRequestContext,
  OnlineStorePort,
} from '../types/collection-api.ts';

// Transport and application code depend on ports, never SQLite or a worker.
const classroomPath = /^\/api\/online\/classes\/([A-Za-z0-9][A-Za-z0-9_-]{0,159})$/;
const selectionPath = /^\/api\/online\/classes\/([A-Za-z0-9][A-Za-z0-9_-]{0,159})\/selection-sync\/(snapshot|events)(?:\?generation=([A-Za-z0-9_-]{1,100})&after=(0|[1-9][0-9]{0,15}))?$/;
const accountOperationPath = /^\/api\/online\/accounts\/operations\/([A-Za-z0-9][A-Za-z0-9_-]{0,159})$/;
export type OnlineRoute = 'session' | 'workspace' | 'class' | 'command' | 'reconcile' | 'selectionSnapshot' | 'selectionEvents' | 'accounts' | 'accountCommand' | 'accountOperation';
export function selectionRoute(target: string, method: string) {
  const match = method === 'GET' ? selectionPath.exec(target) : null;
  if (!match || match[2] === 'snapshot' && match[3] || match[2] === 'events' && !match[3]) return null;
  const after = Number(match[4] ?? 0); if (!Number.isSafeInteger(after)) return null;
  return { kind: match[2] as 'snapshot' | 'events', classId: match[1]!, generation: match[3] ?? '', after };
}

export function parseOnlineJson(bytes: Uint8Array): unknown {
  try {
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const value: unknown = JSON.parse(raw);
    // Field names may repeat across students, but not within one object.
    const tokens = raw.match(/"(?:\\.|[^"\\])*"|[{}\[\]:,]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/g) ?? [];
    const stack: Array<Set<string> | null> = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!;
      if (token === '{' || token === '[') {
        stack.push(token === '{' ? new Set() : null);
        if (stack.length > 32) throw Error();
      } else if (token === '}' || token === ']') stack.pop();
      else if (token.startsWith('"') && tokens[i + 1] === ':') {
        // The lexer selected a JSON string token before this narrow assertion.
        const key = JSON.parse(token) as string;
        const keys = stack.at(-1);
        if (!keys || keys.has(key) || ['__proto__', 'prototype', 'constructor'].includes(key)) throw Error();
        keys.add(key);
      }
    }
    return value;
  } catch {
    throw Object.assign(new Error('请求内容不是有效的课堂资料。'), { code: 'ONLINE_INVALID', status: 400 });
  }
}

export function onlineRoute(target: string, method: string): OnlineRoute | null {
  if (method === 'GET' && target === '/api/online/accounts') return 'accounts';
  if (method === 'POST' && target === '/api/online/accounts/commands') return 'accountCommand';
  if (method === 'GET' && accountOperationPath.test(target)) return 'accountOperation';
  const selection = selectionRoute(target, method);
  if (selection) return selection.kind === 'snapshot' ? 'selectionSnapshot' : 'selectionEvents';
  if (method === 'GET' && target === '/api/online/session') return 'session';
  if (method === 'GET' && target === '/api/online/workspace') return 'workspace';
  if (method === 'GET' && classroomPath.test(target)) return 'class';
  if (method === 'POST' && target === '/api/online/commands') return 'command';
  if (method === 'POST' && target === '/api/online/commands/reconcile') return 'reconcile';
  return null;
}

export function dispatchOnlineRequest(
  store: OnlineStorePort,
  { target, method, actor, input, csrfToken, assertAdmitted }: OnlineRequestContext,
): OnlineDispatchResponse | Promise<OnlineDispatchResponse> {
  const route = onlineRoute(target, method);
  if (route === 'accounts' || route === 'accountCommand' || route === 'accountOperation') {
    if (!store.accounts) throw Object.assign(Error('账号管理服务尚未配置。'), { code: 'ONLINE_UNAVAILABLE', status: 503 });
    if (route === 'accounts') return store.accounts.list(actor);
    if (route === 'accountCommand') return store.accounts.execute(actor, input, assertAdmitted);
    return store.accounts.resolve(actor, accountOperationPath.exec(target)![1]!);
  }
  if (route === 'selectionSnapshot') {
    const selection = selectionRoute(target, method)!;
    if (!store.selectionSnapshot) throw Object.assign(Error('选卡实时同步尚未配置。'), { code: 'ONLINE_UNAVAILABLE', status: 503 });
    return store.selectionSnapshot(actor, selection.classId);
  }
  if (route === 'session') return { protocol: 'kdl.online.v1', member: store.profile(actor), csrfToken };
  if (route === 'workspace') return store.workspace(actor);
  if (route === 'class') {
    const match = classroomPath.exec(target);
    if (!match) throw Error('ONLINE_ROUTE_NOT_FOUND');
    return store.classDetails(actor, match[1]!);
  }
  if (route === 'command') return store.execute(actor, input);
  if (route === 'reconcile') {
    if (!store.reconcile) throw Object.assign(Error('服务尚不支持旧请求核对，请保留原记录。'), { code: 'ONLINE_UNAVAILABLE', status: 503 });
    return store.reconcile(actor, input);
  }
  throw Error('ONLINE_ROUTE_NOT_FOUND');
}

export interface OnlineErrorResponse {
  status: number;
  body: { ok: false; error: { code: string; message: unknown; automaticRetry: false } };
}

export function onlineErrorResponse(error: unknown): OnlineErrorResponse | null {
  if (!error || typeof error !== 'object') return null;
  const item = error as { code?: unknown; status?: unknown; message?: unknown };
  if (typeof item.code !== 'string' || !/^ONLINE_[A-Z_]+$/.test(item.code)
    || typeof item.status !== 'number' || !Number.isInteger(item.status)) return null;
  return { status: item.status, body: { ok: false,
    error: { code: item.code, message: item.message, automaticRetry: false } } };
}
