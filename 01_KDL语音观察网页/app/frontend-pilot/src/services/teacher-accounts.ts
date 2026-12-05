import { ApiClient } from '../api.ts';
import { ApiError, object, stale } from '../contracts.ts';
import type { TeacherAccount, TeacherAccountCommand as AccountCommand, TeacherAccountResolution } from '../../../contracts/teacher-account-contracts.ts';

export type { TeacherAccount, TeacherAccountResolution } from '../../../contracts/teacher-account-contracts.ts';
export type TeacherAccountCommand = AccountCommand['command'];
export interface TeacherAccountInput { displayName?: string; memberId?: string; username: string; password: string }
/** Recovery deliberately contains no form fields, password, hash or credential. */
export interface TeacherAccountPending { version: 1; actorId: string; operationId: string; command: TeacherAccountCommand; memberId?: string }
interface MarkerStorage { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }
interface Options { actorId: string; isCurrent(): boolean; api?: ApiClient; storage?: MarkerStorage; operationId?(): string; exclusive?<T>(task: () => Promise<T>): Promise<T> }
const identified = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value);
const invalid = () => new ApiError('账号回执无法核对，请核对原请求。', 0, 'INVALID_ACCOUNT_RESPONSE', true);
function account(value: unknown): TeacherAccount {
  if (!object(value) || !identified(value.id) || typeof value.displayName !== 'string' || !value.displayName.trim() || value.displayName.length > 80
    || !['admin', 'observer'].includes(String(value.role)) || value.username !== null && (typeof value.username !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{2,31}$/.test(value.username))) throw invalid();
  // Project only public fields even if a malformed server response includes secrets.
  return { id: value.id, displayName: value.displayName, role: value.role as TeacherAccount['role'], username: value.username as string | null };
}
export function createTeacherAccounts(options: Options) {
  const api = options.api ?? new ApiClient(), key = 'kdl.accounts.pending.v1.' + options.actorId;
  const storage = options.storage ?? globalThis.localStorage;
  let busy = false, retryOperation = '', active = true;
  const current = () => active && options.isCurrent();
  const ensureCurrent = () => { if (!current()) throw stale(); };
  function pending(): TeacherAccountPending | null {
    let value: unknown;
    try { const raw = storage.getItem(key); if (raw === null) return null; value = JSON.parse(raw); }
    catch { throw new ApiError('原账号请求记录暂时无法读取，请恢复浏览器存储后核对。'); }
    if (!object(value) || value.version !== 1 || value.actorId !== options.actorId || !identified(value.operationId)
      || !['createTeacher', 'setCredentials'].includes(String(value.command)) || value.command === 'setCredentials' && !identified(value.memberId)
      || value.command === 'createTeacher' && value.memberId !== undefined) throw new ApiError('原账号请求记录无法核对，请保留记录后联系管理员。');
    return { version: 1, actorId: options.actorId, operationId: value.operationId, command: value.command as TeacherAccountCommand,
      ...(value.command === 'setCredentials' ? { memberId: value.memberId as string } : {}) };
  }
  function remember(marker: TeacherAccountPending) {
    const encoded = JSON.stringify(marker);
    try { storage.setItem(key, encoded); if (storage.getItem(key) !== encoded) throw Error('not retained'); }
    catch { throw new ApiError('浏览器未保存请求编号，尚未提交。请允许本机存储后重试。'); }
  }
  function forget(operationId: string) {
    // A separate tab must never have its newer request marker removed here.
    if (pending()?.operationId !== operationId) return;
    try { storage.removeItem(key); } catch { /* A retained terminal marker can be safely read back on the next visit. */ }
    retryOperation = '';
  }
  async function session() {
    ensureCurrent();
    const value = await api.request('/api/online/session', { isCurrent: current });
    ensureCurrent();
    if (!object(value) || !object(value.member) || value.member.id !== options.actorId || value.member.role !== 'admin'
      || typeof value.csrfToken !== 'string' || !value.csrfToken) throw new ApiError('登录账号或管理权限已变化，请重新进入。', 401, 'UNAUTHORIZED');
    api.csrf = value.csrfToken;
  }
  async function locked<T>(task: () => Promise<T>): Promise<T> {
    if (busy) throw new ApiError('账号正在处理中，请等待当前操作完成。');
    busy = true;
    try {
      ensureCurrent();
      if (options.exclusive) return await options.exclusive(task);
      if (!globalThis.navigator?.locks) throw new ApiError('当前浏览器无法安全协调账号保存，请使用更新的浏览器。');
      return await navigator.locks.request('kdl.accounts.' + options.actorId, { mode: 'exclusive' }, task);
    } finally { busy = false; }
  }
  function receipt(value: unknown, marker: TeacherAccountPending, posted = false): TeacherAccountResolution {
    if (!object(value) || value.protocol !== 'kdl.accounts.v1' || value.operationId !== marker.operationId) throw invalid();
    if (!posted && value.outcome === 'not_found') return { protocol: 'kdl.accounts.v1', operationId: marker.operationId, outcome: 'not_found' };
    if (value.outcome !== 'confirmed' && !(posted && value.outcome === undefined)) throw invalid();
    const checked = account(value.account);
    if (marker.command === 'setCredentials' && checked.id !== marker.memberId) throw invalid();
    return { protocol: 'kdl.accounts.v1', operationId: marker.operationId, outcome: 'confirmed', account: checked };
  }
  return {
    pending,
    async list(): Promise<TeacherAccount[]> {
      await session();
      const value = await api.request('/api/online/accounts', { isCurrent: current });
      ensureCurrent();
      if (!object(value) || !Array.isArray(value.accounts)) throw invalid();
      const accounts = value.accounts.map(account);
      if (new Set(accounts.map(row => row.id)).size !== accounts.length) throw invalid();
      return accounts;
    },
    async reconcile(): Promise<TeacherAccountResolution | null> {
      return locked(async () => {
        const marker = pending(); if (!marker) return null;
        await session();
        const result = receipt(await api.request('/api/online/accounts/operations/' + encodeURIComponent(marker.operationId), { isCurrent: current }), marker);
        ensureCurrent();
        if (result.outcome === 'confirmed') forget(marker.operationId); else retryOperation = marker.operationId;
        return result;
      });
    },
    async submit(command: TeacherAccountCommand, input: TeacherAccountInput): Promise<TeacherAccount> {
      return locked(async () => {
        if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{2,31}$/.test(input.username.trim()) || input.password.length < 8 || input.password.length > 128
          || command === 'createTeacher' && (!input.displayName?.trim() || input.displayName.trim().length > 80)
          || command === 'setCredentials' && !identified(input.memberId)) throw new ApiError('请填写姓名、3–32位账号和8–128位密码。', 400, 'ONLINE_INVALID');
        let marker = pending();
        if (marker && (marker.operationId !== retryOperation || marker.command !== command || marker.memberId !== input.memberId)) throw new ApiError('上次账号请求尚未核对，请先核对原请求。', 0, 'ACCOUNT_PENDING', true);
        await session();
        marker ??= { version: 1, actorId: options.actorId, operationId: options.operationId?.() ?? 'account_' + crypto.randomUUID(), command,
          ...(command === 'setCredentials' ? { memberId: input.memberId! } : {}) };
        remember(marker); retryOperation = '';
        const payload = command === 'createTeacher' ? { displayName: input.displayName!.trim(), username: input.username.trim(), password: input.password }
          : { memberId: input.memberId!, username: input.username.trim(), password: input.password };
        const result = receipt(await api.request('/api/online/accounts/commands', { body: { operationId: marker.operationId, command, payload }, isCurrent: current }), marker, true);
        ensureCurrent();
        if (result.outcome !== 'confirmed') throw invalid();
        forget(marker.operationId); return result.account;
      });
    },
    dispose() { active = false; api.csrf = ''; retryOperation = ''; },
  };
}
export type TeacherAccounts = ReturnType<typeof createTeacherAccounts>;
