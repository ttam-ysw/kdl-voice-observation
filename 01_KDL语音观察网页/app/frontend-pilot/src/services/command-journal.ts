import { registerRepositoryWriter, assertOriginWriteAdmission } from './origin-write-fence.ts';
import type { RepositoryWriteGuard } from './origin-write-fence.ts';
import type { CommandEntry, CommandJournal, CommandJournalOptions, CommandJournalSession, CommandOwner, CommandPreparation, CommandStatus } from './command-journal-types.ts';
export type * from './command-journal-types.ts';

export const commandJournalDatabaseName = 'kdl-command-journal-v1';
const terminal = (status: CommandStatus) => status === 'confirmed' || status === 'rejected';
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
function fail(code: string, message = '操作日志尚未可靠保存，请保留当前输入并核对本机存储。'): never { throw Object.assign(Error(message), { code, uncertain: true, automaticRetry: false }); }
function need(value: unknown, code: string): asserts value { if (!value) fail(code); }
const credential = /^(?:authorization|cookie|set-cookie|csrf(?:token)?|x-csrf-token|pageNonce|x-kdl-page|credentials|accessToken|refreshToken|apiKey|password|secret|token)$/i;
function jsonValue(value: unknown, depth = 0, seen = new Set<object>()): unknown {
  need(depth <= 40, 'COMMAND_JOURNAL_DEPTH');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') { need(Number.isFinite(value), 'COMMAND_JOURNAL_NON_JSON'); return value; }
  need(typeof value === 'object' && value !== null && !seen.has(value), 'COMMAND_JOURNAL_NON_JSON');
  seen.add(value);
  try {
    if (Array.isArray(value)) { need(Object.keys(value).length === value.length, 'COMMAND_JOURNAL_NON_JSON'); return value.map(v => jsonValue(v, depth + 1, seen)); }
    need(Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null, 'COMMAND_JOURNAL_NON_JSON');
    return Object.fromEntries(Object.entries(value).map(([key, item]) => {
      need(!credential.test(key) && !['__proto__', 'prototype', 'constructor'].includes(key), 'COMMAND_JOURNAL_CREDENTIAL_OR_KEY');
      return [key, jsonValue(item, depth + 1, seen)];
    }));
  } finally { seen.delete(value); }
}
export function canonicalCommand(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalCommand).join(',') + ']';
  if (object(value)) return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonicalCommand(value[k])).join(',') + '}';
  return JSON.stringify(value) ?? 'undefined';
}
const identity = (value: CommandEntry | (CommandPreparation & CommandOwner)) => ({ actorId: value.actorId, role: value.role, family: value.family, resource: value.resource,
  slot: value.slot, operationId: value.operationId, path: value.path, method: value.method, body: value.body, policy: value.policy,
  ...(value.classId === undefined ? {} : { classId: value.classId }), ...(value.targetId === undefined ? {} : { targetId: value.targetId }),
  ...(value.baseline === undefined ? {} : { baseline: value.baseline }) });
const idOf = (actorId: string, operationId: string) => JSON.stringify([actorId, operationId]);
const slotOf = (actorId: string, family: string, resource: string, slot: string) => JSON.stringify([actorId, family, resource, slot]);
function text(value: unknown): asserts value is string { need(typeof value === 'string' && value.length > 0 && value.length <= 4096, 'COMMAND_JOURNAL_IDENTITY'); }
function checkPath(path: unknown): asserts path is string {
  text(path); need(path.startsWith('/api/') && !/[\\#\u0000-\u0020]/.test(path), 'COMMAND_JOURNAL_PATH');
  const pathname = path.split('?')[0]!; need(!pathname.includes('//'), 'COMMAND_JOURNAL_PATH');
  for (const part of pathname.split('/')) {
    let decoded = part;
    for (let i = 0; i < 8; i++) {
      need(decoded !== '.' && decoded !== '..' && !/[\/\\\u0000-\u0020\u007f]/.test(decoded), 'COMMAND_JOURNAL_PATH');
      let next: string; try { next = decodeURIComponent(decoded); } catch { fail('COMMAND_JOURNAL_PATH'); }
      if (next === decoded) break; decoded = next; need(i < 7, 'COMMAND_JOURNAL_PATH');
    }
  }
  const url = new URL(path, 'https://kdl.invalid');
  need(url.origin === 'https://kdl.invalid' && ![...url.searchParams.keys()].some(key => credential.test(key)), 'COMMAND_JOURNAL_PATH');
}
async function hash(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalCommand(value));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
}
/** Used by backup verification as well as every journal read. */
export async function validateCommandEntry(input: unknown): Promise<CommandEntry> {
  need(object(input), 'COMMAND_JOURNAL_CORRUPT');
  const fields = ['id', 'actorId', 'role', 'family', 'resource', 'slot', 'operationId', 'createdAt', 'updatedAt', 'fingerprint'] as const;
  for (const field of fields) text(input[field]);
  checkPath(input.path);
  need(['POST', 'PUT', 'DELETE'].includes(String(input.method)) && ['replay', 'query-only', 'ephemeral'].includes(String(input.policy))
    && ['prepared', 'attempted', 'unknown', 'confirmed', 'rejected'].includes(String(input.status))
    && Number.isSafeInteger(input.revision) && Number(input.revision) >= 0
    && typeof input.createdAt === 'string' && typeof input.updatedAt === 'string'
    && Number.isFinite(Date.parse(input.createdAt)) && Number.isFinite(Date.parse(input.updatedAt)), 'COMMAND_JOURNAL_CORRUPT');
  if (input.classId !== undefined) text(input.classId); if (input.targetId !== undefined) text(input.targetId);
  jsonValue(input.body); if (input.baseline !== undefined) jsonValue(input.baseline); if (input.proof !== undefined) jsonValue(input.proof);
  const entry = input as unknown as CommandEntry;
  need(entry.id === idOf(entry.actorId, entry.operationId) && entry.fingerprint === await hash(identity(entry)), 'COMMAND_JOURNAL_FINGERPRINT');
  need(terminal(entry.status) ? entry.slotKey === undefined : entry.slotKey === slotOf(entry.actorId, entry.family, entry.resource, entry.slot), 'COMMAND_JOURNAL_SLOT');
  return structuredClone(entry);
}
const requested = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error ?? Error('COMMAND_JOURNAL_READ_FAILED')); });
const completed = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error ?? Object.assign(Error('命令日志事务未保存，本次未新增请求。'), { code: 'COMMAND_JOURNAL_ABORTED', uncertain: true })); tx.onerror = () => {}; });
const writeGuards = new WeakMap<IDBDatabase, RepositoryWriteGuard>();
const closeOwned = (db: IDBDatabase) => { const guard = writeGuards.get(db); if (guard) guard.close(db); else db.close(); };
const ownedTransaction = (db: IDBDatabase, names: string | string[], mode: IDBTransactionMode, options?: IDBTransactionOptions) => { const guard = writeGuards.get(db); if (!guard) throw Error('COMMAND_WRITER_MISSING'); return guard.transaction(db, names, mode, options); };
async function open(options: CommandJournalOptions): Promise<IDBDatabase> {
  const factory = options.factory ?? globalThis.indexedDB; need(factory, 'COMMAND_JOURNAL_UNAVAILABLE');
  const name = options.name ?? commandJournalDatabaseName;
  need(name.startsWith('kdl-command-journal-') || name.startsWith('kdl-fictional-restore-'), 'COMMAND_JOURNAL_DATABASE_SCOPE');
  const guard = await registerRepositoryWriter(name);
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(name, 1); let failed = false;
    request.onupgradeneeded = () => { const table = request.result.createObjectStore('commands', { keyPath: 'id' }); table.createIndex('actorId', 'actorId'); table.createIndex('slotKey', 'slotKey', { unique: true }); };
    request.onblocked = () => { failed = true; reject(Object.assign(Error('操作日志正被其他页面占用，请关闭旧页面后重试。'), { code: 'COMMAND_JOURNAL_BLOCKED' })); };
    request.onerror = () => reject(request.error ?? Error('COMMAND_JOURNAL_OPEN_FAILED'));
    request.onsuccess = () => { const db = request.result; writeGuards.set(db, guard); if (failed) { closeOwned(db); return; } db.onversionchange = () => closeOwned(db);
      if (db.version !== 1 || db.objectStoreNames.length !== 1 || !db.objectStoreNames.contains('commands')) { closeOwned(db); reject(Error('COMMAND_JOURNAL_SCHEMA')); return; }
      const tx = ownedTransaction(db, 'commands', 'readonly'), table = tx.objectStore('commands');
      if (table.keyPath !== 'id' || table.autoIncrement || table.indexNames.length !== 2 || !table.indexNames.contains('actorId') || !table.indexNames.contains('slotKey')
        || table.index('actorId').keyPath !== 'actorId' || table.index('actorId').unique || table.index('slotKey').keyPath !== 'slotKey' || !table.index('slotKey').unique) { closeOwned(db); reject(Error('COMMAND_JOURNAL_SCHEMA')); return; }
      resolve(db);
    };
  }).catch(error => { guard.close(); throw error; });
}
async function read(db: IDBDatabase, key: string, index?: 'slotKey'): Promise<CommandEntry | null> {
  const tx = ownedTransaction(db, 'commands', 'readonly'), done = completed(tx); done.catch(() => {});
  const table = tx.objectStore('commands');
  const row: unknown = await requested((index ? table.index(index) : table).get(key)); await done;
  return row === undefined ? null : validateCommandEntry(row);
}
async function list(db: IDBDatabase, actorId: string): Promise<CommandEntry[]> {
  const tx = ownedTransaction(db, 'commands', 'readonly'), done = completed(tx); done.catch(() => {});
  const rows: unknown[] = await requested(tx.objectStore('commands').index('actorId').getAll(actorId)); await done;
  return Promise.all(rows.map(validateCommandEntry));
}
async function write(db: IDBDatabase, entry: CommandEntry, expected: CommandEntry | null): Promise<CommandEntry> {
  await validateCommandEntry(entry);
  const tx = ownedTransaction(db, 'commands', 'readwrite', { durability: 'strict' }), done = completed(tx); done.catch(() => {}); const table = tx.objectStore('commands');
  let failure: unknown;
  const req = table.get(entry.id);
  req.onsuccess = () => {
    try { need(canonicalCommand(req.result ?? null) === canonicalCommand(expected), 'COMMAND_JOURNAL_CONFLICT'); table.put(entry); }
    catch (error) { failure = error; tx.abort(); }
  };
  try { await done; } catch (error) { throw failure ?? error; }
  const saved = await read(db, entry.id); need(saved && canonicalCommand(saved) === canonicalCommand(entry), 'COMMAND_JOURNAL_READBACK'); return saved;
}
const tails = new Map<string, Promise<unknown>>();
export function createCommandJournal(options: CommandJournalOptions = {}): CommandJournal {
  const active = new Set<Promise<unknown>>();
  const track = <T>(promise: Promise<T>) => { active.add(promise); void promise.finally(() => active.delete(promise)).catch(() => {}); return promise; };
  return {
    list(actorId, family) { text(actorId); return track((async () => { const db = await open(options); try { return (await list(db, actorId)).filter(row => family === undefined || row.family === family); } finally { closeOwned(db); } })()); },
    withOwner<T>(input: CommandOwner, isCurrent: () => boolean, run: (session: CommandJournalSession) => Promise<T>): Promise<T> {
      assertOriginWriteAdmission();
      const owner = Object.freeze(structuredClone(input)); for (const v of [owner.actorId, owner.role, owner.family, owner.resource]) text(v);
      const scope = owner.syncScope ?? JSON.stringify([owner.actorId, owner.family, owner.resource]);
      const name = (owner.syncScope === undefined ? 'kdl-command-v1:' : 'kdl-sync-v1:') + scope;
      const guard = () => { if (!isCurrent()) fail('COMMAND_SCOPE_CHANGED', '账号、角色或课堂已经变化，请重新进入核对原操作。'); };
      const prior = tails.get(name) ?? Promise.resolve();
      const task = prior.catch(() => {}).then(async () => {
        guard(); const locks = options.locks === undefined ? globalThis.navigator?.locks : options.locks;
        need(locks?.request, 'COMMAND_LOCKS_UNAVAILABLE');
        return locks.request(name, { mode: 'exclusive', ifAvailable: true }, async lock => {
          need(lock, 'COMMAND_OWNED'); guard(); const db = await open(options); let alive = true;
          const current = () => { need(alive, 'COMMAND_OWNER_RELEASED'); guard(); };
          const ownEntry = (row: CommandEntry) => { need(row.actorId === owner.actorId && row.role === owner.role && row.family === owner.family && row.resource === owner.resource, 'COMMAND_OWNER_MISMATCH'); };
          const update = async (entry: CommandEntry, status: CommandStatus, proof?: unknown) => {
            current(); ownEntry(entry); const latest = await read(db, entry.id); current(); need(latest, 'COMMAND_JOURNAL_MISSING'); ownEntry(latest);
            need(latest.revision === entry.revision && latest.fingerprint === entry.fingerprint, 'COMMAND_JOURNAL_CONFLICT');
            need(!terminal(latest.status) || latest.status === status, 'COMMAND_JOURNAL_TERMINAL');
            if (status === 'attempted' && latest.policy !== 'replay' && latest.status !== 'prepared') fail('COMMAND_QUERY_ONLY', '上次结果未确认，本次只能读取核对，不能重新提交。');
            if (latest.status === status && (proof === undefined || canonicalCommand(latest.proof) === canonicalCommand(proof))) return latest;
            const next: CommandEntry = { ...latest, status, revision: latest.revision + 1, updatedAt: new Date().toISOString(), ...(proof === undefined ? {} : { proof: jsonValue(proof) }) };
            if (terminal(status)) delete next.slotKey;
            const saved = await write(db, next, latest); current(); return saved;
          };
          const session: CommandJournalSession = {
            owner,
            async list() { current(); const rows = (await list(db, owner.actorId)).filter(r => r.family === owner.family && r.resource === owner.resource); current(); return rows; },
            async find(slot) {
              current(); text(slot);
              const row = await read(db, slotOf(owner.actorId, owner.family, owner.resource, slot), 'slotKey');
              current(); if (row) ownEntry(row); return row;
            },
            async findOperation(operationId) {
              current(); text(operationId);
              const row = await read(db, idOf(owner.actorId, operationId)); current();
              if (!row || row.family !== owner.family || row.resource !== owner.resource) return null;
              ownEntry(row); return row;
            },
            async prepare(preparation) {
              current(); const request = structuredClone(preparation); for (const v of [request.slot, request.operationId]) text(v); checkPath(request.path);
              const value = { ...identity({ ...owner, ...request }), body: jsonValue(request.body), ...(request.baseline === undefined ? {} : { baseline: jsonValue(request.baseline) }) };
              const now = new Date().toISOString(), entry: CommandEntry = { ...value, id: idOf(owner.actorId, request.operationId), status: 'prepared', revision: 0, createdAt: now, updatedAt: now, slotKey: slotOf(owner.actorId, owner.family, owner.resource, request.slot), fingerprint: await hash(value) };
              await validateCommandEntry(entry); current();
              const previous = await read(db, entry.id); current();
              if (previous) { need(previous.fingerprint === entry.fingerprint, 'COMMAND_OPERATION_REUSED'); ownEntry(previous); return previous; }
              const occupied = await read(db, entry.slotKey!, 'slotKey'); current();
              if (occupied) { ownEntry(occupied); return occupied; }
              // The unique index protects against a second connection, even if
              // the caller did not use this module's native ownership helper.
              const saved = await write(db, entry, null); current(); return saved;
            },
            attempted: entry => update(entry, 'attempted'), unknown: (entry, proof) => update(entry, 'unknown', proof),
            confirm: (entry, proof) => update(entry, 'confirmed', proof), reject: (entry, proof) => update(entry, 'rejected', proof),
          };
          try { current(); return await run(session); } finally { alive = false; closeOwned(db); }
        });
      });
      tails.set(name, task); void task.finally(() => { if (tails.get(name) === task) tails.delete(name); }).catch(() => {});
      return track(task);
    },
    async idle() { while (active.size) await Promise.allSettled([...active]); },
  };
}
/** Shared by active Nuxt services; importing does not open storage or dispatch. */
export const commandJournal = createCommandJournal();
