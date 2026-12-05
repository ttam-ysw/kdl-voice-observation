import { randomBytes, randomUUID, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Member } from '../../contracts/collection-contracts.ts';
import type { TeacherAccount, TeacherAccountList, TeacherAccountReceipt, TeacherAccountResolution } from '../../contracts/teacher-account-contracts.ts';

const PROTOCOL = 'kdl.accounts.v1' as const;
const identifier = /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/;
const usernamePattern = /^[a-z0-9][a-z0-9_.-]{2,31}$/;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const exact = (value: unknown, keys: readonly string[]): value is Record<string, unknown> => record(value) && Object.keys(value).sort().join(',') === [...keys].sort().join(',');
const messages: Record<string, string> = {
  ONLINE_ACCOUNT_INVALID: '请检查姓名、账号和密码。账号为3至32位字母、数字或._-，密码为8至128个字符。',
  ONLINE_ACCOUNT_EXISTS: '这个账号已被使用，请换一个账号。',
  ONLINE_ACCOUNT_AUTH_FAILED: '账号或密码不正确。',
  ONLINE_ACCOUNT_LIMIT: '账号或保存记录已达到上限，请联系管理员。',
  ONLINE_FORBIDDEN: '当前账号没有这项操作权限。',
  ONLINE_NOT_FOUND: '该账号不存在，或当前账号不可查看。',
  ONLINE_CONFLICT: '该操作已经提交了不同的内容，请保留原请求并核对。',
  ONLINE_BUSY: '正在处理其他请求，请稍后再试。',
};
function fail(code: string): never { throw Object.assign(Error(messages[code] ?? '账号操作失败。'), { code, status: code === 'ONLINE_FORBIDDEN' ? 403 : code === 'ONLINE_ACCOUNT_AUTH_FAILED' ? 401 : code === 'ONLINE_NOT_FOUND' ? 404 : code === 'ONLINE_BUSY' ? 429 : ['ONLINE_CONFLICT', 'ONLINE_ACCOUNT_EXISTS'].includes(code) ? 409 : 400 }); }
function need(value: unknown, code = 'ONLINE_ACCOUNT_INVALID'): asserts value { if (!value) fail(code); }
interface Credential { member_id: string; username: string; display_name: string; source: 'legacy' | 'password'; salt: string; password_hash: string; credential_version: number; disabled: number; created_at: number; updated_at: number }
interface ReceiptRow { actor: string; operation_id: string; command: string; request_metadata: string; salt: string; password_hash: string; response_json: string; member_id: string; created_at: number }
export interface TeacherAccountContext {
  actor: Member; members: Member[];
  createProfile(memberId: string, displayName: string): void;
  audit(command: string, payload: Record<string, unknown>): void;
}
export interface TeacherAccountsPort {
  list(actor: string): TeacherAccountList;
  execute(actor: string, input: unknown, assertAdmitted?: () => void): Promise<TeacherAccountReceipt>;
  resolve(actor: string, operationId: string): TeacherAccountResolution;
  login(input: unknown): Promise<{ token: string; memberId: string }>;
  logout(token: unknown): void;
  authenticateSession(token: unknown): string | null;
  legacyAllowed(memberId: string): boolean;
  directory(): { id: string; displayName: string }[];
  active(memberId: string): boolean;
}
interface Options {
  database: DatabaseSync; now: () => number;
  legacyMembers(): { id: string }[];
  context(actor: string): TeacherAccountContext;
  transact<T>(actor: string | null, action: (context: TeacherAccountContext | null) => T): T;
}
/** Credentials and receipts commit in the existing classroom database transaction.
 * No password, session token, or fast password fingerprint is persisted. */
export function createTeacherAccounts({ database, now, legacyMembers, context, transact }: Options): TeacherAccountsPort {
  database.exec(`CREATE TABLE IF NOT EXISTS teacher_accounts (
    member_id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, source TEXT NOT NULL,
    salt TEXT NOT NULL, password_hash TEXT NOT NULL, credential_version INTEGER NOT NULL, disabled INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS teacher_account_sessions (
    token_hash TEXT PRIMARY KEY, member_id TEXT NOT NULL, credential_version INTEGER NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS teacher_account_operations (
    actor TEXT NOT NULL, operation_id TEXT NOT NULL, command TEXT NOT NULL, request_metadata TEXT NOT NULL,
    salt TEXT NOT NULL, password_hash TEXT NOT NULL, response_json TEXT NOT NULL, member_id TEXT NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY(actor,operation_id));`);
  const credential = (memberId: string) => database.prepare('SELECT * FROM teacher_accounts WHERE member_id=?').get(memberId) as unknown as Credential | undefined;
  const byUsername = (username: string) => database.prepare('SELECT * FROM teacher_accounts WHERE username=?').get(username) as unknown as Credential | undefined;
  const receipt = (actor: string, operationId: string) => database.prepare('SELECT * FROM teacher_account_operations WHERE actor=? AND operation_id=?').get(actor, operationId) as unknown as ReceiptRow | undefined;
  const legacyHas = (memberId: string) => legacyMembers().some(member => member.id === memberId);
  const enabled = (row: Credential | undefined): row is Credential => !!row && row.disabled === 0 && (row.source === 'password' || legacyHas(row.member_id));
  const admin = (value: TeacherAccountContext | null): TeacherAccountContext => { need(value?.actor.role === 'admin', 'ONLINE_FORBIDDEN'); return value; };
  const publicAccount = (member: Member): TeacherAccount => ({ ...member, username: credential(member.id)?.username ?? null });
  let deriving = 0;
  async function derive(password: string, salt: string): Promise<string> {
    if (deriving >= 2) fail('ONLINE_BUSY'); deriving++;
    try { return await new Promise<string>((resolve, reject) => scrypt(password, Buffer.from(salt, 'hex'), 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, bytes) => { if (error) reject(error); else { resolve(bytes.toString('hex')); bytes.fill(0); } })); }
    finally { deriving--; }
  }
  const equal = (left: string, right: string) => /^[a-f0-9]{64}$/.test(left) && /^[a-f0-9]{64}$/.test(right) && timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
  function loginFields(input: unknown): { username: string; password: string } {
    need(exact(input, ['username', 'password']) && typeof input.username === 'string' && typeof input.password === 'string');
    const username = input.username.trim().toLowerCase(), password = input.password;
    need(usernamePattern.test(username) && password.length >= 8 && password.length <= 128 && !/[\x00-\x1f\x7f]/.test(password));
    return { username, password };
  }
  return {
    directory() { return (database.prepare('SELECT * FROM teacher_accounts').all() as unknown as Credential[]).filter(enabled).map(row => ({ id: row.member_id, displayName: row.display_name })); },
    active(memberId) { return enabled(credential(memberId)); },
    legacyAllowed(memberId) { return !credential(memberId); },
    authenticateSession(token) {
      if (typeof token !== 'string' || !tokenPattern.test(token)) return null;
      const session = database.prepare('SELECT member_id,credential_version,expires_at FROM teacher_account_sessions WHERE token_hash=?').get(hash(token)) as { member_id: string; credential_version: number; expires_at: number } | undefined;
      if (!session || session.expires_at <= now()) return null;
      const current = credential(session.member_id);
      return enabled(current) && current.credential_version === session.credential_version ? current.member_id : null;
    },
    list(actor) { const value = admin(context(actor)); return { protocol: PROTOCOL, accounts: value.members.map(publicAccount) }; },
    resolve(actor, operationId) {
      admin(context(actor)); need(identifier.test(operationId)); const saved = receipt(actor, operationId);
      if (!saved) return { protocol: PROTOCOL, operationId, outcome: 'not_found' };
      return { ...(JSON.parse(saved.response_json) as TeacherAccountReceipt), outcome: 'confirmed' };
    },
    async execute(actor, input, assertAdmitted) {
      assertAdmitted?.();
      admin(context(actor));
      need(exact(input, ['operationId', 'command', 'payload']) && typeof input.operationId === 'string' && identifier.test(input.operationId));
      const operationId = input.operationId, command = input.command, payload = input.payload;
      need(command === 'createTeacher' || command === 'setCredentials');
      need(exact(payload, command === 'createTeacher' ? ['displayName', 'username', 'password'] : ['memberId', 'username', 'password']));
      const { username, password } = loginFields({ username: payload.username, password: payload.password });
      if (command === 'createTeacher') need(typeof payload.displayName === 'string' && payload.displayName.trim().length > 0 && payload.displayName.trim().length <= 80 && !/[\x00-\x1f\x7f]/.test(payload.displayName));
      else need(typeof payload.memberId === 'string' && identifier.test(payload.memberId));
      const metadata = JSON.stringify(command === 'createTeacher' ? { command, displayName: (payload.displayName as string).trim(), username } : { command, memberId: payload.memberId, username });
      // A competing process may commit this operation while scrypt is running.
      // Re-read and verify its original slow hash before returning that receipt.
      for (let attempt = 0; attempt < 3; attempt++) {
        const saved = receipt(actor, operationId); if (saved) need(saved.request_metadata === metadata, 'ONLINE_CONFLICT');
        const salt = saved?.salt ?? randomBytes(16).toString('hex'), verifier = await derive(password, salt);
        if (saved) need(equal(verifier, saved.password_hash), 'ONLINE_CONFLICT');
        const outcome = transact(actor, value => {
          assertAdmitted?.();
          const ctx = admin(value), committed = receipt(actor, operationId);
          if (committed) {
            need(committed.request_metadata === metadata, 'ONLINE_CONFLICT');
            if (committed.salt !== salt) return null;
            need(equal(verifier, committed.password_hash), 'ONLINE_CONFLICT');
            return JSON.parse(committed.response_json) as TeacherAccountReceipt;
          }
          need(!saved, 'ONLINE_CONFLICT');
          need(Number(database.prepare('SELECT count(*) AS count FROM teacher_account_operations').get()?.count) < 20000, 'ONLINE_ACCOUNT_LIMIT');
          const taken = byUsername(username), memberId = command === 'createTeacher' ? 'teacher-' + randomUUID() : payload.memberId as string;
          need(!taken || taken.member_id === memberId, 'ONLINE_ACCOUNT_EXISTS');
          let member: Member;
          if (command === 'createTeacher') {
            need(ctx.members.length < 1000, 'ONLINE_ACCOUNT_LIMIT');
            need(!ctx.members.some(item => item.id === memberId) && !credential(memberId), 'ONLINE_CONFLICT');
            const displayName = (payload.displayName as string).trim(), at = now();
            database.prepare('INSERT INTO teacher_accounts(member_id,username,display_name,source,salt,password_hash,credential_version,disabled,created_at,updated_at) VALUES(?,?,?,?,?,?,1,0,?,?)').run(memberId, username, displayName, 'password', salt, verifier, at, at);
            ctx.createProfile(memberId, displayName); member = { id: memberId, displayName, role: 'observer' };
          } else {
            const target = ctx.members.find(item => item.id === memberId); need(target, 'ONLINE_NOT_FOUND'); member = target;
            const previous = credential(memberId), at = now();
            need(!previous || previous.credential_version < Number.MAX_SAFE_INTEGER, 'ONLINE_ACCOUNT_LIMIT');
            if (previous) database.prepare('UPDATE teacher_accounts SET username=?,salt=?,password_hash=?,credential_version=credential_version+1,updated_at=? WHERE member_id=?').run(username, salt, verifier, at, memberId);
            else database.prepare('INSERT INTO teacher_accounts(member_id,username,display_name,source,salt,password_hash,credential_version,disabled,created_at,updated_at) VALUES(?,?,?,?,?,?,1,0,?,?)').run(memberId, username, member.displayName, 'legacy', salt, verifier, at, at);
            database.prepare('DELETE FROM teacher_account_sessions WHERE member_id=?').run(memberId);
          }
          const response: TeacherAccountReceipt = { protocol: PROTOCOL, operationId, account: { ...member, username } };
          database.prepare('INSERT INTO teacher_account_operations(actor,operation_id,command,request_metadata,salt,password_hash,response_json,member_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(actor, operationId, command, metadata, salt, verifier, JSON.stringify(response), memberId, now());
          ctx.audit(command, { memberId, username }); return response;
        });
        if (outcome) return outcome;
      }
      return fail('ONLINE_BUSY');
    },
    async login(input) {
      let values: { username: string; password: string };
      try { values = loginFields(input); } catch { return fail('ONLINE_ACCOUNT_AUTH_FAILED'); }
      const row = byUsername(values.username), salt = row?.salt ?? '00000000000000000000000000000000';
      const verifier = await derive(values.password, salt);
      need(enabled(row) && equal(verifier, row.password_hash), 'ONLINE_ACCOUNT_AUTH_FAILED');
      return transact(null, () => {
        const current = credential(row.member_id);
        need(enabled(current) && current.credential_version === row.credential_version && current.username === values.username, 'ONLINE_ACCOUNT_AUTH_FAILED');
        const at = now(); database.prepare('DELETE FROM teacher_account_sessions WHERE expires_at<=?').run(at);
        need(Number(database.prepare('SELECT count(*) AS count FROM teacher_account_sessions').get()?.count) < 20000, 'ONLINE_ACCOUNT_LIMIT');
        // Keep the newest 20 sessions per member; no clear token is stored.
        database.prepare('DELETE FROM teacher_account_sessions WHERE member_id=? AND token_hash NOT IN (SELECT token_hash FROM teacher_account_sessions WHERE member_id=? ORDER BY created_at DESC,token_hash LIMIT 19)').run(current.member_id, current.member_id);
        const token = randomBytes(32).toString('base64url');
        database.prepare('INSERT INTO teacher_account_sessions(token_hash,member_id,credential_version,expires_at,created_at) VALUES(?,?,?,?,?)').run(hash(token), current.member_id, current.credential_version, at + 7 * 86400000, at);
        return { token, memberId: current.member_id };
      });
    },
    logout(token) { if (typeof token === 'string' && tokenPattern.test(token)) transact(null, () => { database.prepare('DELETE FROM teacher_account_sessions WHERE token_hash=?').run(hash(token)); }); },
  };
}
