import { readFileSync, writeFileSync, renameSync, lstatSync } from 'node:fs';
import { randomBytes, createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fail } from './asr/contract.mjs';
import { beginCollectionWrite } from './core/writer-maintenance.mjs';

/** @param {string} value */
const digest = value => createHash('sha256').update(value).digest('hex');
const memberId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
/** @param {string} directory @param {{now?: () => number, maxMembers?: number}} options */
export function openMembers(directory, { now = () => Date.now(), maxMembers = 1000 } = {}) {
  const path = resolve(directory, 'team-members.json');
  function read() {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) throw Error('DEPLOYMENT_MEMBERS_INVALID');
    // Local JSON retains its existing partial format checks below. This stored
    // shape is not a new deep validation or a conversion of historical data.
    const value = /** @type {import('./types/persistent-state.ts').MemberFile} */ (JSON.parse(readFileSync(path, 'utf8')));
    if (value.version !== 1 || !Array.isArray(value.members) || value.members.length > maxMembers
      || new Set(value.members.map(m => m.id)).size !== value.members.length
      || new Set(value.members.map(m => m.hash)).size !== value.members.length
      || value.members.some(m => !memberId.test(m.id) || !/^[a-f0-9]{64}$/.test(m.hash) || typeof m.revoked !== 'boolean'))
      throw Error('DEPLOYMENT_MEMBERS_INVALID');
    return value;
  }
  /** @type {Map<unknown, import('./types/persistent-state.ts').RateBucket>} */
  const buckets = new Map();
  /** @type {import('./core/teacher-accounts.mjs').TeacherAccountsPort | undefined} */
  let accounts;
  /** @type {Set<import('./core/teacher-accounts.mjs').TeacherAccountsPort>} */
  const accountBindings = new Set();
  const legacyList = () => read().members.filter(member => !member.revoked).map(member => ({ id: member.id }));
  // Standalone stop/recovery checks do not construct the business Store. Read
  // an already-existing database only; never create a DB, table, or side effect.
  /** @template T @param {(database: DatabaseSync) => T} action @returns {T | undefined} */
  function readAccountSql(action) {
    const databasePath = resolve(directory, 'online-classrooms.sqlite');
    try { const stat = lstatSync(databasePath); if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw Error('DEPLOYMENT_MEMBERS_INVALID'); }
    catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return; throw error; }
    const database = new DatabaseSync(databasePath, { readOnly: true });
    try {
      database.exec('PRAGMA query_only=ON');
      const tables = database.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name IN ('teacher_accounts','teacher_account_sessions','teacher_account_operations')").all();
      if (!tables.length) return;
      if (tables.length !== 3) throw Error('DEPLOYMENT_MEMBERS_INVALID');
      return action(database);
    } finally { database.close(); }
  }
  const unboundDirectory = () => readAccountSql(database => database.prepare('SELECT member_id,display_name,source,disabled FROM teacher_accounts').all()
    .filter(row => row.disabled === 0 && (row.source === 'password' || row.source === 'legacy' && legacyList().some(member => member.id === row.member_id)))
    .map(row => ({ id: String(row.member_id) }))) ?? [];
  /** @param {string} id */
  const legacyAllowed = id => accounts ? accounts.legacyAllowed(id)
    : !readAccountSql(database => database.prepare('SELECT member_id FROM teacher_accounts WHERE member_id=?').get(id));
  /** @param {unknown} token */
  function authenticateSqlSession(token) {
    if (accounts) return accounts.authenticateSession(token);
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    return readAccountSql(database => {
      const row = database.prepare(`SELECT a.member_id,a.source FROM teacher_account_sessions s
        JOIN teacher_accounts a ON a.member_id=s.member_id WHERE s.token_hash=? AND s.expires_at>?
        AND a.disabled=0 AND a.credential_version=s.credential_version`).get(digest(token), now());
      return row && (row.source === 'password' || row.source === 'legacy' && legacyList().some(member => member.id === row.member_id)) ? String(row.member_id) : null;
    }) ?? null;
  }
  /** Old entry links must never be exchangeable SQL session tokens. @param {unknown} token */
  function authenticateLegacy(token) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) fail('UNAUTHORIZED');
    const hash = digest(token), member = read().members.find(m => m.hash === hash && !m.revoked);
    if (!member || !legacyAllowed(member.id)) fail('UNAUTHORIZED');
    return member.id;
  }
  return {
    check() { return read().members.length; },
    // Public account directory only; credential hashes never leave this module.
    list() { return [...new Map([...legacyList(), ...(accounts?.directory() ?? unboundDirectory())].map(member => [member.id, { id: member.id }])).values()]; },
    legacyList,
    /** @param {import('./core/teacher-accounts.mjs').TeacherAccountsPort} value */
    bindAccounts(value) { accountBindings.add(value); accounts = value;
      return () => { accountBindings.delete(value); accounts = [...accountBindings].at(-1); }; },
    /** @param {unknown} id */
    active(id) { if (typeof id !== 'string' || !(accounts ? accounts.active(id) : unboundDirectory().some(member => member.id === id)) && !read().members.some(m => m.id === id && !m.revoked)) fail('UNAUTHORIZED'); },
    /** @param {unknown} token */
    authenticate(token) {
      return authenticateSqlSession(token) ?? authenticateLegacy(token);
    },
    authenticateLegacy,
    /** @param {unknown} id */
    rate(id) {
      const time = now(), bucket = buckets.get(id) ?? { time, available: 60 };
      bucket.available = Math.min(60, bucket.available + Math.max(0, time - bucket.time) / 100); bucket.time = time;
      buckets.set(id, bucket);
      if (bucket.available < 1) fail('BUSY'); bucket.available--;
    },
  };
}

// Offline administrator operation; never exposed as an HTTP route. Callers must
// serialize administration; token is returned once, only its hash is persisted.
/** @param {string} directory @param {string} action @param {string} id */
export function changeMember(directory, action, id) {
  if (!memberId.test(id) || !['create', 'revoke'].includes(action)) throw Error('DEPLOYMENT_MEMBER_ARGUMENT_INVALID');
  const releaseWrite = beginCollectionWrite(directory);
  try {
  const path = resolve(directory, 'team-members.json');
  /** @type {import('./types/persistent-state.ts').MemberFile} */
  let value;
  try { openMembers(directory).check(); value = /** @type {import('./types/persistent-state.ts').MemberFile} */ (JSON.parse(readFileSync(path, 'utf8'))); }
  catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT' || action !== 'create') throw error; value = { version: 1, members: [] }; }
  const member = value.members.find(m => m.id === id);
  let token;
  if (action === 'create') {
    if (member || value.members.length >= 1000) throw Error('DEPLOYMENT_MEMBER_EXISTS_OR_LIMIT');
    token = randomBytes(32).toString('base64url'); value.members.push({ id, hash: digest(token), revoked: false });
  } else { if (!member) throw Error('DEPLOYMENT_MEMBER_UNKNOWN'); member.revoked = true; }
  const temporary = path + '.' + randomBytes(8).toString('hex');
  writeFileSync(temporary, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 }); renameSync(temporary, path);
  return { id, token };
  } finally { releaseWrite(); }
}
