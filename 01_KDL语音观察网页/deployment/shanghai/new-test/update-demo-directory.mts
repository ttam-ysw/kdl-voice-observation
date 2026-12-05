import https from 'node:https';
import { readFile, writeFile, rename, lstat } from 'node:fs/promises';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { resolve, dirname, relative, isAbsolute, sep, parse } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import type { Workspace, ClassroomResponse, Roster, Classroom, Member } from '../../../app/contracts/collection-contracts.ts';
import type { TeacherAccountList } from '../../../app/contracts/teacher-account-contracts.ts';
import type { TgmdWorkspace, TgmdRoster } from '../../../app/contracts/tgmd-contracts.ts';

const ADMIN = 'shanghai-preview-admin';
const roles = ['admin', 'android', 'iphone'] as const;
type Role = typeof roles[number];
type Kind = 'online' | 'account' | 'tgmd' | 'collaboration';
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
interface Config { schema: 'kdl.preview-demo-update.config.v1'; origin: string; expectedAdminId: typeof ADMIN; bootstrapPath: string; credentialsPath: string; journalPath: string; localTest?: boolean; caPath?: string }
interface Bootstrap { schema: 'kdl.shanghai-preview.initialization.v1'; origin: string; completed: true; classId: string; accounts: Record<Role, string> }
interface Credentials { schema: 'kdl.shanghai-preview.accounts.v1'; origin: string; accounts: Record<Role, { username: string; password: string }> }
interface Step { kind: Kind; actor: Role; input: { operationId: string; [key: string]: Json }; signature: string; dispatched: boolean; confirmed: boolean; response?: Json; rejectionStatus?: number }
interface Journal {
  schema: 'kdl.preview-demo-update.journal.v1'; origin: string; startedAt: string; sourceClassId: string; accounts: Record<Role, string>;
  sourceIdentity: { rosterId: string; students: { id: string; number: string }[] }; newClassId?: string; newTgmdAssessmentId: string; newTgmdRosterId: string;
  tgmdRosterSeed: { snapshot: TgmdRoster | null; binding: string | null };
  newAccounts: { zenglingbo: { username: string; displayName: string; password: string }; zhouchen: { username: string; displayName: string; password: string } };
  steps: Record<string, Step>; completed: boolean; finalReport?: Json;
}
interface Session { cookie: string; csrf: string; member: Member }
interface Reply { status: number; body: unknown; cookie?: string }
const names: Record<Role, string> = { admin: '杨尚吴', android: '李宏俊', iphone: '包于' };
export const demoStudentNames = ['林沐辰', '陈若溪', '周知远', '王书禾', '赵星澄', '徐嘉言', '沈可昕', '何明轩', '顾思齐', '苏予安'] as const;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
function need(value: unknown, code: string): asserts value { if (!value) throw Error(code); }
const inside = (base: string, path: string) => { const name = relative(resolve(base), resolve(path)); return !!name && name !== '..' && !name.startsWith('..' + sep) && !isAbsolute(name); };
const canonical = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) => record(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const signature = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex');
async function noLinks(path: string, missing = false) {
  const absolute = resolve(path), root = parse(absolute).root; let current = root;
  for (const part of relative(root, absolute).split(sep)) { if (!part) continue; current = resolve(current, part);
    try { need(!(await lstat(current)).isSymbolicLink(), 'DEMO_PATH_LINK_REJECTED'); }
    catch (error) { if (missing && current === absolute && (error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  }
}
async function readJson(path: string, privateFile = true): Promise<unknown> {
  await noLinks(path); const info = await lstat(path);
  need(info.isFile() && info.nlink === 1 && info.size <= 4 * 1024 * 1024, 'DEMO_PRIVATE_FILE_INVALID');
  need(!privateFile || process.platform === 'win32' || (info.mode & 0o077) === 0, 'DEMO_PRIVATE_FILE_PERMISSIONS_INVALID');
  return JSON.parse(await readFile(path, 'utf8')) as unknown;
}
async function save(path: string, value: unknown) {
  await noLinks(path, true); const temporary = path + '.' + randomBytes(8).toString('hex') + '.tmp';
  await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); await rename(temporary, path);
}
function configOf(value: unknown): Config {
  const required = ['schema', 'origin', 'expectedAdminId', 'bootstrapPath', 'credentialsPath', 'journalPath'];
  need(record(value) && required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => [...required, 'localTest', 'caPath'].includes(key)), 'DEMO_CONFIG_INVALID');
  need(value.schema === 'kdl.preview-demo-update.config.v1' && value.expectedAdminId === ADMIN && typeof value.origin === 'string', 'DEMO_PREVIEW_IDENTITY_REQUIRED');
  const url = new URL(value.origin);
  need(url.origin === value.origin && url.protocol === 'https:' && !url.username && !url.password, 'DEMO_ORIGIN_INVALID');
  need(value.origin === 'https://preview.kdl-observe.cn' || value.localTest === true && ['127.0.0.1', 'localhost'].includes(url.hostname), 'DEMO_PREVIEW_ORIGIN_REQUIRED');
  need(value.localTest === undefined || value.localTest === true, 'DEMO_CONFIG_INVALID');
  for (const key of ['bootstrapPath', 'credentialsPath', 'journalPath']) need(typeof value[key] === 'string' && isAbsolute(value[key]) && !/[\0\r\n]/.test(value[key]), 'DEMO_PRIVATE_PATH_REQUIRED');
  need(value.caPath === undefined || value.localTest === true && typeof value.caPath === 'string' && isAbsolute(value.caPath), 'DEMO_PRIVATE_PATH_REQUIRED');
  const journal = value.journalPath as string;
  need(inside(tmpdir(), journal) || process.platform === 'linux' && inside('/var/lib/kdl-preview', journal), 'DEMO_PRIVATE_JOURNAL_ROOT_REQUIRED');
  need(journal !== value.bootstrapPath && journal !== value.credentialsPath, 'DEMO_PRIVATE_PATH_COLLISION');
  return value as unknown as Config;
}

export async function updateDemoDirectory(configPath: string, test?: { afterMutationResponse?: (step: string) => void }) {
  const config = configOf(await readJson(resolve(configPath)));
  const rawBootstrap = await readJson(config.bootstrapPath), rawCredentials = await readJson(config.credentialsPath);
  need(record(rawBootstrap) && rawBootstrap.schema === 'kdl.shanghai-preview.initialization.v1' && rawBootstrap.origin === config.origin && rawBootstrap.completed === true
    && typeof rawBootstrap.classId === 'string' && record(rawBootstrap.accounts) && rawBootstrap.accounts.admin === ADMIN && roles.every(role => typeof (rawBootstrap.accounts as Record<string, unknown>)[role] === 'string'), 'DEMO_BOOTSTRAP_INVALID');
  const bootstrap = rawBootstrap as unknown as Bootstrap;
  need(record(rawCredentials) && rawCredentials.schema === 'kdl.shanghai-preview.accounts.v1' && rawCredentials.origin === config.origin && record(rawCredentials.accounts)
    && roles.every(role => { const account = (rawCredentials.accounts as Record<string, unknown>)[role]; return record(account) && account.username === 'preview-' + role && typeof account.password === 'string' && account.password.length >= 8; }), 'DEMO_CREDENTIALS_INVALID');
  const credentials = rawCredentials as unknown as Credentials;
  const ca = config.caPath ? await readFile(config.caPath) : undefined;
  const send = (path: string, { method = 'GET', body, session }: { method?: 'GET' | 'POST'; body?: unknown; session?: Session } = {}): Promise<Reply> => new Promise((done, reject) => {
    need(path.startsWith('/api/') && !/[\r\n?#]/.test(path), 'DEMO_API_PATH_INVALID');
    const bytes = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const request = https.request(config.origin + path, { method, agent: false, ...(ca ? { ca } : {}), headers: {
      origin: config.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1',
      ...(session ? { cookie: session.cookie, 'x-csrf-token': session.csrf } : {}), ...(bytes ? { 'content-type': 'application/json', 'content-length': bytes.length } : {}),
    } }, response => {
      const chunks: Buffer[] = []; let size = 0;
      response.on('data', (chunk: Buffer) => { size += chunk.length; if (size > 8 * 1024 * 1024) response.destroy(Error('DEMO_RESPONSE_LIMIT')); else chunks.push(chunk); });
      response.on('error', () => reject(Error('DEMO_TRANSPORT_UNKNOWN')));
      response.on('end', () => { try { done({ status: response.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown, cookie: response.headers['set-cookie']?.[0]?.split(';')[0] }); } catch { reject(Error('DEMO_RESPONSE_INVALID')); } });
    });
    request.on('error', () => reject(Error('DEMO_TRANSPORT_UNKNOWN'))); request.setTimeout(15000, () => request.destroy()); request.end(bytes);
  });
  const sessions = {} as Record<Role, Session>;
  // Authenticate all three existing identities before any update; never reset a password.
  for (const role of roles) {
    const logged = await send('/api/auth/login', { method: 'POST', body: credentials.accounts[role] });
    need(logged.status === 200 && typeof logged.cookie === 'string', 'DEMO_ORIGINAL_LOGIN_FAILED');
    const provisional = { cookie: logged.cookie, csrf: '', member: {} as Member };
    const response = await send('/api/online/session', { session: provisional });
    need(response.status === 200 && record(response.body) && record(response.body.member) && response.body.member.id === bootstrap.accounts[role]
      && response.body.member.role === (role === 'admin' ? 'admin' : 'observer') && typeof response.body.csrfToken === 'string', 'DEMO_ORIGINAL_IDENTITY_MISMATCH');
    sessions[role] = { cookie: logged.cookie, csrf: response.body.csrfToken, member: response.body.member as unknown as Member };
  }
  const get = async <T,>(path: string, role: Role = 'admin'): Promise<T> => { const response = await send(path, { session: sessions[role] }); need(response.status === 200 && record(response.body), 'DEMO_READ_FAILED'); return response.body as T; };
  const originalDetail = await get<ClassroomResponse>('/api/online/classes/' + bootstrap.classId);
  const original = originalDetail.classroom;
  need(original && original.id === bootstrap.classId && original.createdBy === ADMIN && original.schoolName === '虚构测试学校' && original.className === '上海双手机测试班'
    && original.students.length === 10 && original.students.every(student => /^测试学生\d{2}$/.test(student.name))
    && new Set(original.students.map(student => Number(student.number))).size === 10 && original.students.every(student => Number(student.number) >= 1 && Number(student.number) <= 10), 'DEMO_SOURCE_CLASS_NOT_FICTIONAL_SEED');
  const identity = { rosterId: original.rosterId, students: original.students.map(student => ({ id: student.id, number: student.number })) };
  // A prior import of this precise seed roster is a legitimate editable roster.
  // Retain its IDs, demographics, and original import reference; assessment snapshots are separate.
  const tgmdBefore = await get<TgmdWorkspace>('/api/tgmd/workspace');
  const candidates = tgmdBefore.rosters.filter(roster => roster.sourceRosterId === identity.rosterId || roster.schoolName === original.schoolName && roster.className === original.className);
  const validateTgmdSeed = (roster: TgmdRoster) => {
    need(roster.ownerId === ADMIN && roster.sourceRosterId === identity.rosterId && Number.isSafeInteger(roster.sourceRosterVersion) && Number(roster.sourceRosterVersion) > 0
      && roster.schoolName === original.schoolName && roster.className === original.className && !roster.archived && roster.students.length === 10
      && roster.students.every(student => identity.students.some(known => known.id === student.id && known.number === student.number)
        && (student.name === '测试学生' + String(Number(student.number)).padStart(2, '0') || student.name === demoStudentNames[Number(student.number) - 1])), 'DEMO_EXISTING_TGMD_ROSTER_CHANGED');
  };
  need(candidates.length <= 1, 'DEMO_MULTIPLE_TGMD_SOURCE_ROSTERS');
  for (const candidate of candidates) validateTgmdSeed(candidate);
  const rosterBinding = (roster: TgmdRoster) => signature({ ...roster, version: 0, students: roster.students.map(student => ({ ...student, name: '' })) });
  await noLinks(dirname(config.journalPath));
  const journalParent = await lstat(dirname(config.journalPath));
  need(process.platform === 'win32' || (journalParent.mode & 0o077) === 0, 'DEMO_PRIVATE_JOURNAL_PERMISSIONS_INVALID');
  let journal: Journal;
  try {
    const value = await readJson(config.journalPath);
    need(record(value) && value.schema === 'kdl.preview-demo-update.journal.v1' && value.origin === config.origin && value.sourceClassId === bootstrap.classId
      && canonical(value.sourceIdentity) === canonical(identity) && canonical(value.accounts) === canonical(bootstrap.accounts)
      && record(value.steps) && record(value.newAccounts) && record(value.tgmdRosterSeed), 'DEMO_JOURNAL_BINDING_MISMATCH');
    journal = value as unknown as Journal;
    for (const step of Object.values(journal.steps)) need(step.signature === signature(step.input), 'DEMO_JOURNAL_PAYLOAD_MISMATCH');
    const previous = journal.tgmdRosterSeed.snapshot;
    if (previous) need(candidates.length === 1 && candidates[0]!.id === journal.newTgmdRosterId && previous.id === journal.newTgmdRosterId
      && rosterBinding(previous) === journal.tgmdRosterSeed.binding && rosterBinding(candidates[0]!) === journal.tgmdRosterSeed.binding, 'DEMO_TGMD_SEED_BINDING_CHANGED');
    else need(candidates.length === 0 || candidates.length === 1 && candidates[0]!.id === journal.newTgmdRosterId, 'DEMO_TGMD_SEED_BINDING_CHANGED');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    journal = { schema: 'kdl.preview-demo-update.journal.v1', origin: config.origin, startedAt: new Date().toISOString(), sourceClassId: bootstrap.classId,
      sourceIdentity: identity, accounts: bootstrap.accounts, newTgmdAssessmentId: 'tgmd-assessment-' + randomUUID(), newTgmdRosterId: candidates[0]?.id ?? 'tgmd-roster-' + randomUUID(),
      tgmdRosterSeed: { snapshot: candidates[0] ? structuredClone(candidates[0]) : null, binding: candidates[0] ? rosterBinding(candidates[0]) : null },
      newAccounts: { zenglingbo: { username: 'preview-zenglingbo', displayName: '曾灵博', password: randomBytes(18).toString('base64url') },
        zhouchen: { username: 'preview-zhouchen', displayName: '周陈', password: randomBytes(18).toString('base64url') } }, steps: {}, completed: false };
    await save(config.journalPath, journal);
  }
  const pathFor: Record<Kind, string> = { online: '/api/online/commands', account: '/api/online/accounts/commands', tgmd: '/api/tgmd/commands', collaboration: '/api/tgmd/collaboration/commands' };
  const run = async <T,>(key: string, kind: Kind, actor: Role, create: () => Promise<Record<string, Json>>): Promise<T> => {
    let step = journal.steps[key];
    if (!step) {
      const input = { ...await create(), operationId: randomUUID() };
      step = { kind, actor, input, signature: signature(input), dispatched: false, confirmed: false }; journal.steps[key] = step; await save(config.journalPath, journal);
    }
    need(step.kind === kind && step.actor === actor && step.signature === signature(step.input), 'DEMO_STEP_BINDING_MISMATCH');
    if (step.confirmed) return step.response as T;
    if (step.dispatched) {
      const response = kind === 'account'
        ? await send('/api/online/accounts/operations/' + step.input.operationId, { session: sessions[actor] })
        : await send(pathFor[kind] + '/reconcile', { method: 'POST', session: sessions[actor], body: step.input });
      need(response.status === 200 && record(response.body), 'DEMO_RECONCILIATION_FAILED');
      const confirmed = kind === 'account' || kind === 'online' ? response.body.outcome === 'confirmed' : response.body.status === 'confirmed';
      need(confirmed, 'DEMO_OLD_REQUEST_STILL_UNKNOWN');
      const result = kind === 'online' ? response.body.response : response.body;
      step.response = result as Json; step.confirmed = true; await save(config.journalPath, journal); return result as T;
    }
    step.dispatched = true; await save(config.journalPath, journal);
    const response = await send(pathFor[kind], { method: 'POST', body: step.input, session: sessions[actor] });
    if (response.status !== 200) { step.rejectionStatus = response.status; await save(config.journalPath, journal); throw Error('DEMO_COMMAND_REJECTED'); }
    // Tests may simulate losing the successful receipt. The next invocation must reconcile first.
    if (config.localTest === true) test?.afterMutationResponse?.(key);
    need(record(response.body), 'DEMO_COMMAND_RESPONSE_INVALID');
    step.response = response.body as Json; step.confirmed = true; await save(config.journalPath, journal); return response.body as T;
  };
  const online = <T,>(key: string, command: string, payload: Record<string, Json>, actor: Role = 'admin') => run<{ result: T }>(key, 'online', actor, async () => ({ expectedRevision: (await get<Workspace>('/api/online/workspace', actor)).revision, command, payload }));
  for (const role of roles) await online<Member>('rename-' + role, 'setRole', { memberId: bootstrap.accounts[role], role: role === 'admin' ? 'admin' : 'observer', displayName: names[role] });
  for (const key of ['zenglingbo', 'zhouchen'] as const) {
    const account = journal.newAccounts[key], existing = (await get<TeacherAccountList>('/api/online/accounts')).accounts.find(item => item.username === account.username);
    need(!existing || !!journal.steps['create-' + key], 'DEMO_NEW_ACCOUNT_ALREADY_EXISTS_UNOWNED');
    await run('create-' + key, 'account', 'admin', async () => ({ command: 'createTeacher', payload: { ...account } }));
  }
  const workspace = await get<Workspace>('/api/online/workspace'), sourceRoster = workspace.rosters.find(roster => roster.id === identity.rosterId);
  need(sourceRoster && sourceRoster.schoolName === original.schoolName && sourceRoster.className === original.className && sourceRoster.students.length === 10
    && sourceRoster.students.every(student => identity.students.some(known => known.id === student.id && known.number === student.number)
      && (student.name === '测试学生' + String(Number(student.number)).padStart(2, '0') || student.name === demoStudentNames[Number(student.number) - 1])), 'DEMO_SOURCE_ROSTER_CHANGED');
  const renamed = await online<Roster>('rename-seed-roster', 'saveRoster', { rosterId: sourceRoster.id, schoolName: sourceRoster.schoolName, className: sourceRoster.className,
    students: sourceRoster.students.map(student => ({ ...student, name: demoStudentNames[Number(student.number) - 1]! })) });
  const roster = renamed.result;
  const began = Date.parse(journal.startedAt);
  const created = await online<Classroom>('create-demo-class', 'createClass', { title: '演示观察课堂', rosterId: roster.id, studentIds: roster.students.map(student => student.id),
    plannedStartAt: new Date(began - 60000).toISOString(), plannedEndAt: new Date(began + 7 * 86400000).toISOString(), indicatorIds: original.indicatorIds, visibility: 'public' });
  journal.newClassId = created.result.id; await save(config.journalPath, journal);
  for (const role of roles) await online('join-demo-' + role, 'joinClass', { classId: created.result.id }, role);
  for (const [role, start] of [['android', 0], ['iphone', 5]] as const) await online('assign-demo-' + role, 'claimStudents', { classId: created.result.id,
    memberId: bootstrap.accounts[role], studentIds: roster.students.slice(start, start + 5).map(student => student.id) });
  const tgmd = await run<{ workspace: TgmdWorkspace }>('create-demo-tgmd-roster', 'tgmd', 'admin', async () => {
    const previous = journal.tgmdRosterSeed.snapshot;
    const tgmdRoster: TgmdRoster = previous ? { ...structuredClone(previous), students: previous.students.map(student => ({ ...student, name: demoStudentNames[Number(student.number) - 1]! })) } : {
      id: journal.newTgmdRosterId, ownerId: ADMIN, version: 0, schoolName: roster.schoolName, className: roster.className, archived: false,
      students: roster.students.map(student => ({ ...student, sex: 'unknown', birthDate: '' })), sourceRosterId: roster.id, sourceRosterVersion: roster.version,
    };
    return { expectedRevision: (await get<TgmdWorkspace>('/api/tgmd/workspace')).revision, command: 'saveRoster', payload: { roster: tgmdRoster } as unknown as Json };
  });
  const savedTgmdRoster = tgmd.workspace.rosters.find(item => item.id === journal.newTgmdRosterId);
  need(savedTgmdRoster, 'DEMO_TGMD_ROSTER_RESPONSE_INVALID');
  await run('create-demo-tgmd-assessment', 'collaboration', 'admin', async () => ({ command: 'createAssessment', payload: {
    assessmentId: journal.newTgmdAssessmentId, rosterId: savedTgmdRoster.id, studentIds: savedTgmdRoster.students.map(student => student.id), name: '演示TGMD测评', date: journal.startedAt.slice(0, 10),
  } }));
  const finalAccounts = await get<TeacherAccountList>('/api/online/accounts'), finalClass = await get<ClassroomResponse>('/api/online/classes/' + created.result.id);
  need(roles.every(role => finalAccounts.accounts.some(account => account.id === bootstrap.accounts[role] && account.username === 'preview-' + role && account.displayName === names[role])), 'DEMO_FINAL_ACCOUNT_MISMATCH');
  need(finalClass.classroom.students.length === 10 && finalClass.classroom.students.every(student => student.name === demoStudentNames[Number(student.number) - 1]), 'DEMO_FINAL_CLASS_MISMATCH');
  journal.completed = true; journal.finalReport = { origin: config.origin, oldClassId: bootstrap.classId, newClassId: created.result.id, tgmdAssessmentId: journal.newTgmdAssessmentId,
    originalAccountIdsPreserved: true, originalPasswordsUnchanged: true, existingAssessmentSnapshotsPreserved: true, sourceStudentIdsPreserved: true,
    originalDisplayNames: { ...names }, newAccounts: ['preview-zenglingbo', 'preview-zhouchen'], reusedSeedTgmdRoster: journal.tgmdRosterSeed.snapshot !== null,
    tgmdOriginalSourceVersionPreserved: journal.tgmdRosterSeed.snapshot !== null, realProviderCalls: 0 };
  await save(config.journalPath, journal);
  return journal.finalReport;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { const args = process.argv.slice(2); need(args.length === 1 && args[0]!.startsWith('--config=') && args[0]!.length > 9, 'DEMO_ARGUMENT_INVALID');
    const report = await updateDemoDirectory(args[0]!.slice(9)); console.log(JSON.stringify({ status: 'PREVIEW_DEMO_DIRECTORY_UPDATED', report }));
  } catch (error) { console.error(JSON.stringify({ status: 'PREVIEW_DEMO_DIRECTORY_NOT_COMPLETED', code: error instanceof Error && /^DEMO_[A-Z0-9_]+$/.test(error.message) ? error.message : 'DEMO_UPDATE_FAILED' })); process.exitCode = 1; }
}
