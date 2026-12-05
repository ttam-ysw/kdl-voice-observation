import { withCollectionWrite } from './writer-maintenance.mjs';
import { createSelectionJournal } from './selection-journal.mjs';
import { createTgmdStore } from './tgmd-store.mjs';
import { createTeacherAccounts } from './teacher-accounts.mjs';
import type { TeacherAccountsPort, TeacherAccountContext } from './teacher-accounts.mjs';
// Authoritative framework-independent classroom metadata and business rules.
// The legacy .mjs entry re-exports the compiled module; SQL and stored formats stay unchanged.
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, chmodSync } from 'node:fs';
import { isAbsolute, join, parse, relative, resolve } from 'node:path';
import { guidanceCatalog } from '../../fusion/guidance-catalog.mjs';
import type { OnlineErrorCode, OnlineStoreOptions, OnlineClassroomStore, OnlineState, StoredClassroom, StateRead, SqliteStateRow, TransactionResult, Fields } from '../types/online-store.ts';
import type { Member, PhaseId, ClassMember, ClassSummary, Classroom, Invitation, Handoff, CaptureLease, CommandPayloads, ReportedState, CommandResponse, CommandResolution } from '../../contracts/collection-contracts.ts';

export const ONLINE_PROTOCOL = 'kdl.online.v1';
const SCHEMA = 'kdl.online.store.v1';
const messages: Record<OnlineErrorCode, string> = {
  ONLINE_INVALID: '填写的信息不完整或格式不正确。',
  ONLINE_FORBIDDEN: '当前账号没有这项操作权限。',
  ONLINE_NOT_FOUND: '该课堂或资料不存在，或当前账号不可查看。',
  ONLINE_CONFLICT: '资料或分工已更新，请刷新后再操作。',
  ONLINE_CLOSED: '课堂已进入收尾，不能新加入或新开观察。',
  ONLINE_PLAN_FROZEN: '已到计划开始时间，计分时间和指标不能修改。',
  ONLINE_LAST_ADMIN: '系统至少需要保留一位有效管理员。',
  ONLINE_BUSY: '正在保存其他操作，请稍后重试。',
  ONLINE_RECORDING: '请先结束涉及这些学生的录音，再接受交接。',
  ONLINE_UNAVAILABLE: '在线课堂管理服务尚未配置。',
};
export class OnlineClassroomError extends Error {
  declare readonly code: OnlineErrorCode;
  declare readonly status: number;
  constructor(code: OnlineErrorCode) {
    super(messages[code] ?? '在线课堂操作失败。'); this.code = code;
    this.status = code === 'ONLINE_FORBIDDEN' ? 403 : code === 'ONLINE_NOT_FOUND' ? 404
      : ['ONLINE_CONFLICT', 'ONLINE_CLOSED', 'ONLINE_PLAN_FROZEN', 'ONLINE_LAST_ADMIN', 'ONLINE_RECORDING'].includes(code) ? 409
        : code === 'ONLINE_BUSY' ? 429 : code === 'ONLINE_UNAVAILABLE' ? 503 : 400;
  }
}
function requireValue(value: unknown, code: OnlineErrorCode = 'ONLINE_INVALID'): asserts value { if (!value) throw new OnlineClassroomError(code); }
const clone = <T,>(value: T): T => structuredClone(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value);
const text = (value: unknown, maximum = 120): value is string => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= maximum && !/[\x00-\x1f]/.test(value);
const array = (value: unknown): value is unknown[] => Array.isArray(value);
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const integer = (value: unknown): value is number => Number.isInteger(value);
const safeInteger = (value: unknown): value is number => Number.isSafeInteger(value);
const optionalCounter = (value: unknown): value is number | undefined => value === undefined || integer(value) && value >= 0 && value <= 100000;
const oneOf = <T extends string>(value: unknown, values: readonly T[]): value is T => (values as readonly unknown[]).includes(value);
const present = <T,>(value: T | undefined): value is T => Boolean(value);
const ids = (value: unknown, maximum = 500): value is string[] => array(value) && value.length > 0 && value.length <= maximum
  && value.every(id) && new Set(value).size === value.length;
// Checks keys only. Each command still validates every consumed field below.
const fields = <A extends string, R extends A = never>(value: unknown, allowed: readonly A[], required: readonly R[] = []): value is Fields<A, R> => Boolean(value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every(key => (allowed as readonly string[]).includes(key)) && required.every(key => Object.hasOwn(value, key)));
const date = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
const indicatorIds: Set<string> = new Set(guidanceCatalog.indicators.map(item => item.id));
const phaseIds: Set<string> = new Set(guidanceCatalog.phases.map(item => item.id));
const phase = (value: unknown): value is PhaseId => typeof value === 'string' && phaseIds.has(value);
const indicators = (value: unknown): value is string[] => ids(value, indicatorIds.size) && value.every(value => indicatorIds.has(value));
const identifier = (prefix: string): string => `${prefix}-${randomUUID()}`;
const nowIso = (now: () => number): string => new Date(now()).toISOString();
// Canonical command signatures start with '{'. A fenced signature can never
// match one, including in older runtimes: late packets fail before success hooks.
const retiredPresenceSignature = (signature: string) => 'retired-presence-v1:' + signature;
function commandEnvelope(request: unknown) {
  requireValue(fields(request, ['operationId', 'expectedRevision', 'command', 'payload'], ['operationId', 'expectedRevision', 'command', 'payload'])
    && id(request.operationId) && safeInteger(request.expectedRevision) && request.expectedRevision >= 0
    && text(request.command, 60) && record(request.payload));
  return { operationId: request.operationId, expectedRevision: request.expectedRevision, command: request.command, payload: request.payload };
}
function presencePayload(p: Record<string, unknown>): CommandPayloads['reportPresence'] {
  requireValue(fields(p, ['classId', 'deviceId', 'stage', 'recording', 'pendingUploads', 'pendingProcessing'], ['classId', 'deviceId'])
    && id(p.classId) && id(p.deviceId) && (p.stage === undefined || phase(p.stage))
    && (p.recording === undefined || typeof p.recording === 'boolean')
    && optionalCounter(p.pendingUploads) && optionalCounter(p.pendingProcessing));
  return p as CommandPayloads['reportPresence'];
}
const canonical = (value: unknown): string => JSON.stringify(value,
  (_key: string, item: unknown): unknown => {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const object = item as Record<string, unknown>;
      return Object.fromEntries(Object.keys(object).sort().map(key => [key, object[key]]));
    }
    return item;
  });

// Independent online-classroom metadata; never stores ASR tokens or audio.
function openOnlineClassroomStoreOwned({ directory, members, now = Date.now }: OnlineStoreOptions = {}): OnlineClassroomStore {
  requireValue(Number(process.versions.node.split('.')[0]) >= 24 && isAbsolute(directory ?? '')
    && typeof members?.active === 'function' && typeof members?.list === 'function');
  const memberDirectory = members;
  // isAbsolute above rejects an omitted directory before this assertion.
  const location = resolve(directory as string), root = parse(location).root;
  let ancestor = root;
  for (const part of relative(root, location).split(/[\\/]/).filter(Boolean)) {
    ancestor = join(ancestor, part);
    try { const info = lstatSync(ancestor); requireValue(info.isDirectory() && !info.isSymbolicLink()); }
    catch (error) { if ((error as {code?: unknown}).code !== 'ENOENT') throw error; }
  }
  mkdirSync(location, { recursive: true, mode: 0o700 });
  const path = join(location, 'online-classrooms.sqlite');
  for (const candidate of [path, path + '-wal', path + '-shm', path + '-journal']) {
    try { const info = lstatSync(candidate); requireValue(info.isFile() && !info.isSymbolicLink()); }
    catch (error) { if ((error as {code?: unknown}).code !== 'ENOENT') throw error; }
  }
  const database = new DatabaseSync(path);
  if (process.platform !== 'win32') chmodSync(path, 0o600);
  database.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000;');
  database.exec('CREATE TABLE IF NOT EXISTS online_state (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, data TEXT NOT NULL)');
  database.prepare('INSERT OR IGNORE INTO online_state(id,revision,data) VALUES (1,0,?)').run(JSON.stringify({
    schema: SCHEMA, roles: [], rosters: [], classes: [], invitations: [], receipts: [], audit: [],
  }));
  const selectionJournal = createSelectionJournal(database);
  const readStatement = database.prepare('SELECT revision,data FROM online_state WHERE id=1');
  const writeStatement = database.prepare('UPDATE online_state SET revision=?,data=? WHERE id=1 AND revision=?');
  function read(): StateRead {
    // The fixed SELECT reads INTEGER revision and TEXT data from the single
    // initialized row. No generic SQLite result is exposed as application state.
    const row = readStatement.get() as unknown as SqliteStateRow;
    // Existing persistence validation checks only schema. This assertion models
    // the existing write format; it is not a full validator for external files.
    const parsed: unknown = JSON.parse(row.data);
    const state = parsed as OnlineState;
    requireValue(state.schema === SCHEMA, 'ONLINE_UNAVAILABLE');
    return { revision: row.revision, state };
  }
  // PCM authorization runs several times per 200 ms block. Re-parsing the
  // complete classroom/receipt history for every check blocks audio pacing on
  // a resource-limited host. This cache is read-only and separate from the
  // mutable transaction state. data_version covers other SQLite connections;
  // total_changes covers this connection, including presence-only writes that
  // intentionally do not bump the public workspace revision.
  const dataVersion = database.prepare('PRAGMA data_version');
  const ownChanges = database.prepare('SELECT total_changes() AS changes');
  let captureRead: { external: number; local: number; value: StateRead } | undefined;
  function readCaptureContext(): StateRead {
    const external = Number(dataVersion.get()!.data_version), local = Number(ownChanges.get()!.changes);
    if (!captureRead || captureRead.external !== external || captureRead.local !== local)
      captureRead = { external, local, value: read() };
    return captureRead.value;
  }
  let accounts: TeacherAccountsPort | undefined;
  const legacyMembers = () => memberDirectory.legacyList?.() ?? memberDirectory.list();
  const directoryMembers = () => [...new Map([...legacyMembers(), ...accounts?.directory() ?? []].map(member => [member.id, member])).values()];
  const activeMember = (actor: string) => { if (!accounts?.active(actor)) memberDirectory.active(actor); };
  function profile(state: OnlineState, actor: string): Member {
    activeMember(actor);
    const role = state.roles.find(item => item.memberId === actor);
    return { id: actor, displayName: role?.displayName ?? accounts?.directory().find(item => item.id === actor)?.displayName ?? actor, role: role?.role ?? 'observer' };
  }
  const isAdmin = (state: OnlineState, actor: string) => profile(state, actor).role === 'admin';
  const administrator = (state: OnlineState, actor: string) => requireValue(isAdmin(state, actor), 'ONLINE_FORBIDDEN');
  const findClass = (state: OnlineState, classId: string) => {
    const classroom = state.classes.find(item => item.id === classId);
    requireValue(classroom, 'ONLINE_NOT_FOUND'); return classroom;
  };
  const classMember = (classroom: StoredClassroom, actor: string) => classroom.members.find(item => item.memberId === actor);
  const joined = (classroom: StoredClassroom, actor: string) => {
    const member = classMember(classroom, actor); requireValue(member, 'ONLINE_FORBIDDEN'); return member;
  };
  const openClass = (classroom: StoredClassroom) => requireValue(classroom.status === 'open', 'ONLINE_CLOSED');
  const unfinished = (member: ClassMember) => ['observing', 'paused'].includes(member.observation.state);
  const refreshClosed = (classroom: StoredClassroom) => {
    if (classroom.status === 'closing' && !classroom.members.some(unfinished)) classroom.status = 'closed';
  };
  const audit = (state: OnlineState, actor: string, command: string, payload: unknown, at: string) => state.audit.push({ id: identifier('audit'), actor, command, payload: clone(payload), at });
  function transact<T>(fn: (read: StateRead) => TransactionResult<T>): T {
 return withCollectionWrite(location, () => {
    let started = false;
    try {
      database.exec('BEGIN IMMEDIATE'); started = true;
      const value = read(), previous = clone(value.state), result = fn(value);
      if (result.changed) {
        const changed = writeStatement.run(value.revision + (result.bumpRevision === false ? 0 : 1), JSON.stringify(value.state), value.revision);
        requireValue(changed.changes === 1, 'ONLINE_CONFLICT');
        selectionJournal.record(previous, value.state, value.revision + (result.bumpRevision === false ? 0 : 1));
      }
      database.exec('COMMIT'); started = false;
      if (result.changed) selectionJournal.notify();
      return result.value;
    } catch (error) {
      if (started) database.exec('ROLLBACK');
      const native = error as {code?: unknown, message: string};
      if (native.code === 'ERR_SQLITE_ERROR' && /locked|busy/i.test(native.message)) throw new OnlineClassroomError('ONLINE_BUSY');
      throw error;
    }
  
 });
}
  function visibleClass(state: OnlineState, actor: string, classroom: StoredClassroom) {
    return isAdmin(state, actor) || classroom.visibility === 'public' || classMember(classroom, actor)
      || state.invitations.some(item => item.classId === classroom.id && item.toMemberId === actor && item.status === 'pending');
  }
  function classSummary(state: OnlineState, actor: string, classroom: StoredClassroom): ClassSummary {
    const member = classMember(classroom, actor);
    return { id: classroom.id, title: classroom.title, visibility: classroom.visibility, status: classroom.status,
      plannedStartAt: classroom.plannedStartAt, plannedEndAt: classroom.plannedEndAt, indicatorIds: clone(classroom.indicatorIds),
      createdBy: classroom.createdBy, createdAt: classroom.createdAt, closeRequestedAt: classroom.closeRequestedAt,
      studentCount: classroom.students.length, memberCount: classroom.members.length, joined: Boolean(member),
      myObservationState: member?.observation.state ?? null,
      canJoin: !member && classroom.status === 'open' && (classroom.visibility === 'public' || isAdmin(state, actor)) };
  }
  function detail(state: OnlineState, actor: string, classroom: StoredClassroom): Classroom & { invitations: Invitation[] } {
    requireValue(isAdmin(state, actor) || classMember(classroom, actor), 'ONLINE_NOT_FOUND');
    return { ...clone(classroom), invitations: isAdmin(state, actor)
      ? clone(state.invitations.filter(item => item.classId === classroom.id)) : [] };
  }
  const addMember = (classroom: StoredClassroom, actor: string, at: string) => {
    openClass(classroom); activeMember(actor);
    if (!classMember(classroom, actor)) classroom.members.push({ memberId: actor, joinedAt: at, stage: 'P0',
      observation: { state: 'joined', startedAt: null, completedAt: null, intervals: [], localSessionId: null }, reportedState: null });
    return classroom;
  };
  function assign(classroom: StoredClassroom, studentIds: string[], memberId: string, at: string) {
    const member = joined(classroom, memberId); activeMember(memberId);
    requireValue(member.observation.state !== 'completed', 'ONLINE_CLOSED');
    requireValue(studentIds.every(studentId => classroom.students.some(item => item.id === studentId)));
    requireValue(studentIds.every(studentId => !classroom.assignments.some(item => item.studentId === studentId)), 'ONLINE_CONFLICT');
    for (const studentId of studentIds) {
      const assignment = { studentId, memberId, version: 1, assignedAt: at };
      classroom.assignments.push(assignment); classroom.assignmentHistory.push({ ...assignment, action: 'assigned' });
    }
  }
  function executeCommand(state: OnlineState, actor: string, command: string, payload: Record<string, unknown>, at: string): CommandResponse['result'] {
    const p = payload;
    if (command === 'setRole') {
      administrator(state, actor);
      requireValue(fields(p, ['memberId', 'role', 'displayName'], ['memberId', 'role']) && id(p.memberId)
        && oneOf(p.role, ['admin', 'observer']) && (p.displayName === undefined || text(p.displayName, 80)));
      activeMember(p.memberId);
      if (isAdmin(state, p.memberId) && p.role === 'observer') {
        const active = new Set(directoryMembers().map(item => item.id));
        requireValue(state.roles.some(item => item.memberId !== p.memberId && item.role === 'admin' && active.has(item.memberId)), 'ONLINE_LAST_ADMIN');
      }
      let target = state.roles.find(item => item.memberId === p.memberId);
      if (!target) { target = { memberId: p.memberId, displayName: p.memberId }; state.roles.push(target); }
      target.role = p.role; if (p.displayName !== undefined) target.displayName = p.displayName.trim();
      return profile(state, p.memberId);
    }
    if (command === 'saveRoster') {
      administrator(state, actor);
      requireValue(fields(p, ['rosterId', 'schoolName', 'className', 'students'], ['schoolName', 'className', 'students'])
        && text(p.schoolName) && text(p.className) && array(p.students) && p.students.length > 0 && p.students.length <= 500
        && (p.rosterId === undefined || id(p.rosterId)));
      const existing = p.rosterId ? state.rosters.find(item => item.id === p.rosterId) : null;
      requireValue(!p.rosterId || existing, 'ONLINE_NOT_FOUND');
      const { schoolName, className } = p;
      requireValue(!state.rosters.some(item => item.id !== p.rosterId && item.schoolName === schoolName.trim()
        && item.className === className.trim()), 'ONLINE_CONFLICT');
      const students = p.students.map(student => {
        requireValue(fields(student, ['id', 'name', 'number'], ['name', 'number']) && text(student.name, 80)
          && (typeof student.number === 'string' || integer(student.number)) && /^\d{1,4}$/.test(String(student.number))
          && (student.id === undefined || id(student.id) && existing?.students.some(item => item.id === student.id)));
        return { id: student.id ?? identifier('student'), name: student.name.trim(), number: String(Number(student.number)) };
      });
      requireValue(new Set(students.map(item => item.id)).size === students.length && new Set(students.map(item => item.number)).size === students.length);
      const roster = { id: existing?.id ?? identifier('roster'), version: (existing?.version ?? 0) + 1,
        schoolName: p.schoolName.trim(), className: p.className.trim(), students, updatedAt: at, updatedBy: actor };
      if (existing) state.rosters[state.rosters.indexOf(existing)] = roster; else state.rosters.push(roster);
      return clone(roster);
    }
    if (command === 'createClass') {
      administrator(state, actor);
      requireValue(fields(p, ['title', 'rosterId', 'studentIds', 'plannedStartAt', 'plannedEndAt', 'indicatorIds', 'visibility'],
        ['title', 'rosterId', 'studentIds', 'plannedStartAt', 'plannedEndAt', 'indicatorIds', 'visibility'])
        && text(p.title) && id(p.rosterId) && ids(p.studentIds) && date(p.plannedStartAt) && date(p.plannedEndAt)
        && Date.parse(p.plannedEndAt) > Date.parse(p.plannedStartAt) && indicators(p.indicatorIds) && oneOf(p.visibility, ['public', 'private']));
      const roster = state.rosters.find(item => item.id === p.rosterId); requireValue(roster, 'ONLINE_NOT_FOUND');
      const studentIds = p.studentIds;
      requireValue(studentIds.every(studentId => roster.students.some(item => item.id === studentId)));
      const classroom: StoredClassroom = { id: identifier('class'), title: p.title.trim(), rosterId: roster.id, rosterVersion: roster.version,
        schoolName: roster.schoolName, className: roster.className, students: clone(roster.students.filter(item => studentIds.includes(item.id))),
        plannedStartAt: new Date(p.plannedStartAt).toISOString(), plannedEndAt: new Date(p.plannedEndAt).toISOString(),
        indicatorIds: clone(p.indicatorIds), visibility: p.visibility, status: 'open', createdBy: actor, createdAt: at,
        closeRequestedAt: null, closeRequestedBy: null, members: [], assignments: [], assignmentHistory: [], handoffs: [], captureLeases: [] };
      state.classes.push(classroom); return clone(classroom);
    }
    if (command === 'updateClass') {
      administrator(state, actor);
      requireValue(fields(p, ['classId', 'title', 'visibility', 'plannedStartAt', 'plannedEndAt', 'indicatorIds'], ['classId']) && id(p.classId));
      const classroom = findClass(state, p.classId); openClass(classroom);
      if (['plannedStartAt', 'plannedEndAt', 'indicatorIds'].some(key => Object.hasOwn(p, key))) {
        requireValue(now() < Date.parse(classroom.plannedStartAt), 'ONLINE_PLAN_FROZEN');
        const start = p.plannedStartAt ?? classroom.plannedStartAt, end = p.plannedEndAt ?? classroom.plannedEndAt;
        requireValue(date(start) && date(end) && Date.parse(end) > Date.parse(start) && (p.indicatorIds === undefined || indicators(p.indicatorIds)));
        classroom.plannedStartAt = new Date(start).toISOString(); classroom.plannedEndAt = new Date(end).toISOString();
        if (p.indicatorIds !== undefined) classroom.indicatorIds = clone(p.indicatorIds);
      }
      if (p.title !== undefined) { requireValue(text(p.title)); classroom.title = p.title.trim(); }
      if (p.visibility !== undefined) { requireValue(oneOf(p.visibility, ['public', 'private'])); classroom.visibility = p.visibility; }
      return clone(classroom);
    }
    if (command === 'invite') {
      administrator(state, actor);
      requireValue(fields(p, ['classId', 'memberId'], ['classId', 'memberId']) && id(p.classId) && id(p.memberId));
      const classroom = findClass(state, p.classId); openClass(classroom); activeMember(p.memberId);
      requireValue(!classMember(classroom, p.memberId), 'ONLINE_CONFLICT');
      requireValue(!state.invitations.some(item => item.classId === p.classId && item.toMemberId === p.memberId && item.status === 'pending'), 'ONLINE_CONFLICT');
      const invitation: Invitation = { id: identifier('invitation'), classId: p.classId, classTitle: classroom.title, fromMemberId: actor,
        toMemberId: p.memberId, status: 'pending', createdAt: at, respondedAt: null };
      state.invitations.push(invitation); return clone(invitation);
    }
    if (['respondInvitation', 'withdrawInvitation'].includes(command)) {
      requireValue(fields(p, command === 'respondInvitation' ? ['invitationId', 'action'] : ['invitationId'], ['invitationId']) && id(p.invitationId));
      const invitation = state.invitations.find(item => item.id === p.invitationId); requireValue(invitation, 'ONLINE_NOT_FOUND');
      if (command === 'withdrawInvitation') administrator(state, actor);
      else requireValue(invitation.toMemberId === actor, 'ONLINE_FORBIDDEN');
      requireValue(invitation.status === 'pending', 'ONLINE_CONFLICT');
      if (command === 'withdrawInvitation') invitation.status = 'withdrawn';
      else {
        requireValue(oneOf(p.action, ['accept', 'decline']));
        if (p.action === 'accept') addMember(findClass(state, invitation.classId), actor, at);
        invitation.status = p.action === 'accept' ? 'accepted' : 'declined';
      }
      invitation.respondedAt = at; return clone(invitation);
    }
    requireValue(id(p.classId));
    const classroom = findClass(state, p.classId);
    if (command === 'joinClass') {
      requireValue(fields(p, ['classId'], ['classId']));
      requireValue(isAdmin(state, actor) || classroom.visibility === 'public' || classMember(classroom, actor), 'ONLINE_NOT_FOUND');
      if (!classMember(classroom, actor)) addMember(classroom, actor, at);
      return detail(state, actor, classroom);
    }
    if (command === 'closeClass') {
      administrator(state, actor);
      requireValue(fields(p, ['classId', 'confirmation'], ['classId', 'confirmation']) && p.confirmation === 'END_CLASS');
      openClass(classroom); classroom.status = 'closing'; classroom.closeRequestedAt = at; classroom.closeRequestedBy = actor;
      refreshClosed(classroom); return clone(classroom);
    }
    if (command === 'claimStudents') {
      requireValue(fields(p, ['classId', 'studentIds', 'memberId'], ['classId', 'studentIds']) && ids(p.studentIds));
      openClass(classroom); const target = p.memberId ?? actor;
      requireValue(id(target));
      if (target !== actor) administrator(state, actor); else joined(classroom, actor);
      assign(classroom, p.studentIds, target, at); return detail(state, actor, classroom);
    }
    if (command === 'sendHandoff') {
      requireValue(fields(p, ['classId', 'studentIds', 'toMemberId', 'administratorConfirmedStopped'], ['classId', 'studentIds', 'toMemberId'])
        && ids(p.studentIds) && id(p.toMemberId) && (p.administratorConfirmedStopped === undefined || p.administratorConfirmedStopped === true));
      requireValue(classroom.status !== 'closed', 'ONLINE_CLOSED');
      const recipient = joined(classroom, p.toMemberId); activeMember(p.toMemberId);
      requireValue(classroom.status === 'open' || unfinished(recipient), 'ONLINE_CLOSED');
      const studentIds = p.studentIds;
      const assignments = studentIds.map(studentId => classroom.assignments.find(item => item.studentId === studentId));
      requireValue(assignments.every(present), 'ONLINE_CONFLICT');
      const fromMemberId = assignments[0].memberId;
      requireValue(assignments.every(item => item.memberId === fromMemberId) && fromMemberId !== p.toMemberId);
      if (actor !== fromMemberId) { administrator(state, actor); requireValue(p.administratorConfirmedStopped === true); }
      else joined(classroom, actor);
      requireValue(classroom.handoffs.every(item => item.status !== 'pending' || !item.studentIds.some(studentId => studentIds.includes(studentId))), 'ONLINE_CONFLICT');
      requireValue(recipient.observation.state !== 'completed', 'ONLINE_CLOSED');
      const handoff: Handoff = { id: identifier('handoff'), fromMemberId, toMemberId: p.toMemberId, studentIds: clone(p.studentIds),
        assignmentVersions: assignments.map(item => ({ studentId: item.studentId, version: item.version })), status: 'pending',
        sentBy: actor, administratorConfirmedStopped: actor !== fromMemberId && p.administratorConfirmedStopped === true, createdAt: at, respondedAt: null };
      classroom.handoffs.push(handoff); return clone(handoff);
    }
    if (command === 'respondHandoff') {
      requireValue(fields(p, ['classId', 'handoffId', 'action'], ['classId', 'handoffId', 'action']) && id(p.handoffId)
        && oneOf(p.action, ['accept', 'decline', 'cancel']));
      const handoff = classroom.handoffs.find(item => item.id === p.handoffId); requireValue(handoff, 'ONLINE_NOT_FOUND');
      requireValue(handoff.status === 'pending', 'ONLINE_CONFLICT');
      if (p.action === 'cancel') requireValue(actor === handoff.fromMemberId || isAdmin(state, actor), 'ONLINE_FORBIDDEN');
      else requireValue(actor === handoff.toMemberId, 'ONLINE_FORBIDDEN');
      if (p.action === 'accept') {
        requireValue(classroom.status !== 'closed', 'ONLINE_CLOSED'); const recipient = joined(classroom, actor);
        requireValue(classroom.status === 'open' || unfinished(recipient), 'ONLINE_CLOSED');
        if (!handoff.administratorConfirmedStopped) activeMember(handoff.fromMemberId);
        requireValue(recipient.observation.state !== 'completed', 'ONLINE_CLOSED');
        const assignments = handoff.assignmentVersions.map(expected => classroom.assignments.find(item => item.studentId === expected.studentId
          && item.memberId === handoff.fromMemberId && item.version === expected.version));
        requireValue(assignments.every(present), 'ONLINE_CONFLICT');
        if (!handoff.administratorConfirmedStopped) {
          requireValue(!classroom.captureLeases.some(item => item.memberId === handoff.fromMemberId && item.active
            && item.studentIds.some(studentId => handoff.studentIds.includes(studentId))), 'ONLINE_RECORDING');
          // Stored assignments originate only from joined members. Preserve the
          // existing direct lookup (including its behavior on malformed files).
          const sender = classMember(classroom, handoff.fromMemberId) as ClassMember;
          requireValue(sender.reportedState?.recording !== true, 'ONLINE_RECORDING');
        } else {
          for (const lease of classroom.captureLeases.filter(item => item.memberId === handoff.fromMemberId && item.active
            && item.studentIds.some(studentId => handoff.studentIds.includes(studentId)))) { lease.active = false; lease.invalidatedAt = at; }
        }
        for (const assignment of assignments) {
          assignment.memberId = actor; assignment.version++; assignment.assignedAt = at;
          classroom.assignmentHistory.push({ ...assignment, action: 'handoff', handoffId: handoff.id });
        }
      }
      handoff.status = ({ accept: 'accepted', decline: 'declined', cancel: 'cancelled' } as const)[p.action]; handoff.respondedAt = at;
      return clone(handoff);
    }
    const member = joined(classroom, actor);
    if (command === 'observationAction') {
      requireValue(fields(p, ['classId', 'action', 'localSessionId'], ['classId', 'action']) && oneOf(p.action, ['start', 'pause', 'complete'])
        && (p.localSessionId === undefined || id(p.localSessionId)));
      const observation = member.observation;
      if (p.action === 'start') {
        requireValue(observation.state !== 'completed', 'ONLINE_CLOSED');
        requireValue(classroom.status === 'open' || classroom.status === 'closing' && unfinished(member), 'ONLINE_CLOSED');
        if (p.localSessionId !== undefined) {
          requireValue(observation.localSessionId === null || observation.localSessionId === p.localSessionId, 'ONLINE_CONFLICT');
          observation.localSessionId = p.localSessionId;
        }
        if (observation.state !== 'observing') {
          observation.startedAt ??= at; observation.intervals.push({ startAt: at, endAt: null }); observation.state = 'observing';
        }
      } else {
        requireValue(unfinished(member), 'ONLINE_CONFLICT');
        requireValue(!classroom.captureLeases.some(item => item.memberId === actor && item.active), 'ONLINE_RECORDING');
        const interval = observation.intervals.at(-1); if (interval && interval.endAt === null) interval.endAt = at;
        observation.state = p.action === 'pause' ? 'paused' : 'completed';
        if (p.action === 'complete') observation.completedAt = at;
        refreshClosed(classroom);
      }
      return detail(state, actor, classroom);
    }
    if (command === 'reportPresence') {
      const presence = presencePayload(p);
      if (presence.stage !== undefined) member.stage = presence.stage;
      const reported: ReportedState & { classId?: string } = { ...(member.reportedState ?? {}), ...presence, reportedAt: at }; delete reported.classId;
      member.reportedState = reported;
      return clone(member);
    }
    if (command === 'beginCapture') {
      requireValue(fields(p, ['classId', 'deviceId', 'captureId', 'studentIds'], ['classId', 'deviceId', 'captureId', 'studentIds'])
        && id(p.deviceId) && id(p.captureId) && ids(p.studentIds));
      requireValue(member.observation.state === 'observing' && classroom.status !== 'closed', 'ONLINE_CLOSED');
      requireValue(p.studentIds.every(studentId => classroom.assignments.some(item => item.studentId === studentId && item.memberId === actor)), 'ONLINE_FORBIDDEN');
      const existing = classroom.captureLeases.find(item => item.captureId === p.captureId);
      if (existing) {
        requireValue(existing.active && existing.memberId === actor && existing.deviceId === p.deviceId
          && canonical(existing.studentIds) === canonical(p.studentIds), 'ONLINE_CONFLICT');
        return clone(existing);
      }
      requireValue(!classroom.captureLeases.some(item => item.active && item.memberId === actor), 'ONLINE_CONFLICT');
      requireValue(!classroom.captureLeases.some(item => item.captureId === p.captureId), 'ONLINE_CONFLICT');
      const lease: CaptureLease = { captureId: p.captureId, memberId: actor, deviceId: p.deviceId, studentIds: clone(p.studentIds), active: true, startedAt: at,
        stageAtCapture: member.stage };
      classroom.captureLeases.push(lease); return clone(lease);
    }
    if (command === 'finishCapture') {
      requireValue(fields(p, ['classId', 'deviceId', 'captureId'], ['classId', 'deviceId', 'captureId']) && id(p.deviceId) && id(p.captureId));
      const lease = classroom.captureLeases.find(item => item.captureId === p.captureId && item.memberId === actor && item.deviceId === p.deviceId);
      requireValue(lease, 'ONLINE_NOT_FOUND'); lease.active = false; lease.finishedAt ??= at; return clone(lease);
    }
    throw new OnlineClassroomError('ONLINE_INVALID');
  }
  const tgmdContext=(state:OnlineState,actor:string)=>({actor:profile(state,actor),rosters:state.rosters,
    directory:directoryMembers().map(item=>({id:item.id,displayName:profile(state,item.id).displayName}))});
  const accountContext = (state: OnlineState, actor: string, changed?: () => void): TeacherAccountContext => ({
    actor: profile(state, actor), members: directoryMembers().map(member => profile(state, member.id)),
    createProfile(memberId, displayName) { requireValue(!state.roles.some(role => role.memberId === memberId), 'ONLINE_CONFLICT'); state.roles.push({ memberId, displayName, role: 'observer' }); changed?.(); },
    audit(command, payload) { audit(state, actor, command, payload, nowIso(now)); changed?.(); },
  });
  accounts = createTeacherAccounts({ database, now, legacyMembers,
    context(actor) { return accountContext(read().state, actor); },
    transact(actor, operation) { return transact(({ state }) => {
      let changed = false; const value = operation(actor === null ? null : accountContext(state, actor, () => { changed = true; }));
      return { changed, value };
    }); },
  });
  const unbindAccounts = memberDirectory.bindAccounts?.(accounts);
  const tgmd = createTgmdStore({ database, now,
    context(actor) { const { state } = read(); return tgmdContext(state,actor); },
    transact(actor, operation) { return transact(({ state }) => ({ changed: false,
      value: operation(tgmdContext(state,actor)) })); },
  });
  return {
    path,
    accounts,
    tgmd,
    close() { unbindAccounts?.(); selectionJournal.close(); database.close(); },
    subscribeSelection(listener) { return selectionJournal.subscribe(listener); },
    selectionSnapshot(actor, classId) {
      requireValue(id(classId));
      database.exec('BEGIN');
      try { const value = read(); profile(value.state, actor); const classroom = findClass(value.state, classId);
        detail(value.state, actor, classroom);
        const result = selectionJournal.snapshot(value, classroom); database.exec('COMMIT'); return result;
      } catch (error) { database.exec('ROLLBACK'); throw error; }
    },
    selectionChanges(actor, classId, generation, cursor) {
      requireValue(id(classId) && typeof generation === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(generation)
        && Number.isSafeInteger(cursor) && cursor >= 0);
      database.exec('BEGIN');
      try { const value = read(); profile(value.state, actor); const classroom = findClass(value.state, classId);
        detail(value.state, actor, classroom);
        const result = selectionJournal.changes(value, classroom, generation, cursor); database.exec('COMMIT'); return result;
      } catch (error) { database.exec('ROLLBACK'); throw error; }
    },
    profile(actor) { const { state } = read(); return profile(state, actor); },
    initializeAdmin(memberId) {
      requireValue(id(memberId)); activeMember(memberId);
      return transact(({ state, revision }) => {
        const active = new Set(directoryMembers().map(item => item.id));
        requireValue(!state.roles.some(item => item.role === 'admin' && active.has(item.memberId)), 'ONLINE_CONFLICT');
        const existing = state.roles.find(item => item.memberId === memberId);
        if (existing) existing.role = 'admin'; else state.roles.push({ memberId, role: 'admin', displayName: memberId });
        audit(state, 'offline-initializer', 'initializeAdmin', { memberId }, nowIso(now));
        return { changed: true, value: { protocol: ONLINE_PROTOCOL, revision: revision + 1, member: profile(state, memberId) } };
      });
    },
    workspace(actor) {
      const { state, revision } = read(), member = profile(state, actor), admin = member.role === 'admin';
      return { protocol: ONLINE_PROTOCOL, revision, member,
        members: directoryMembers().map(item => profile(state, item.id)),
        classes: state.classes.filter(item => visibleClass(state, actor, item)).map(item => classSummary(state, actor, item)),
        invitations: clone(state.invitations.filter(item => admin || item.toMemberId === actor)), rosters: admin ? clone(state.rosters) : [],
        indicators: guidanceCatalog.indicators.map(({ id, name }) => ({ id, name, label: name })),
        phases: guidanceCatalog.phases.map(({ id, name }) => ({ id, name, label: name })),
        capabilities: { classroomManagement: true, sharedEvidence: false } };
    },
    classDetails(actor, classId) {
      requireValue(id(classId)); const { state, revision } = read(); profile(state, actor);
      return { protocol: ONLINE_PROTOCOL, revision, classroom: detail(state, actor, findClass(state, classId)) };
    },
    materialContext(actor, classId) {
      requireValue(id(classId)); const { state } = read(), account = profile(state, actor), classroom = findClass(state, classId);
      // Managing a classroom does not itself grant access to participant audio.
      requireValue(classMember(classroom, actor), 'ONLINE_NOT_FOUND');
      return { actor: account, status: classroom.status, members: clone(classroom.members), captureLeases: clone(classroom.captureLeases) };
    },
    captureContext(actor, classId) {
      requireValue(id(classId));
      const { state } = readCaptureContext(), account = profile(state, actor), classroom = findClass(state, classId);
      requireValue(classMember(classroom, actor), 'ONLINE_NOT_FOUND');
      // Identity/session status is still checked on each call. Copies prevent
      // callers from changing cached permissions or acquisition ownership.
      return { actor: account, status: classroom.status, members: clone(classroom.members),
        captureLeases: clone(classroom.captureLeases), classroom: detail(state, actor, classroom) };
    },
    reconcile(actor, request): CommandResolution {
      const { operationId, command, payload } = commandEnvelope(request);
      return transact<CommandResolution>(({ state, revision }) => {
        profile(state, actor);
        if (['setRole', 'saveRoster', 'createClass', 'updateClass', 'invite', 'withdrawInvitation', 'closeClass'].includes(command)) administrator(state, actor);
        if (payload.classId !== undefined) {
          requireValue(id(payload.classId));
          const classroom = findClass(state, payload.classId);
          requireValue(isAdmin(state, actor) || classMember(classroom, actor), 'ONLINE_FORBIDDEN');
        }
        const signature = canonical({ command, payload });
        const base = { protocol: 'kdl.online.command-resolution.v1' as const, actor, operationId, command, payload: clone(payload) };
        const receipt = state.receipts.find(item => item.actor === actor && item.operationId === operationId);
        if (receipt) {
          requireValue(receipt.signature === (receipt.retiredPresence ? retiredPresenceSignature(signature) : signature), 'ONLINE_CONFLICT');
          return { changed: false, value: receipt.retiredPresence
            ? { ...base, outcome: 'retired' } : { ...base, outcome: 'confirmed', response: clone(receipt.response) } };
        }
        if (command !== 'reportPresence') return { changed: false, value: { ...base, outcome: 'unknown' } };
        const presence = presencePayload(payload);
        joined(findClass(state, presence.classId), actor);
        // Same transaction/lock as execute: either the original committed, or
        // this durable fence wins. Never claim an absent receipt is a failure.
        state.receipts.push({ actor, operationId, signature: retiredPresenceSignature(signature), retiredPresence: true, at: nowIso(now) });
        return { changed: true, bumpRevision: false, value: { ...base, outcome: 'retired' } };
      });
    },
    execute(actor, request) {
      const { operationId, expectedRevision, command, payload } = commandEnvelope(request);
      return transact(({ state, revision }) => {
        profile(state, actor);
        const signature = canonical({ command, payload });
        const receipt = state.receipts.find(item => item.actor === actor && item.operationId === operationId);
        if (receipt) {
          requireValue(!receipt.retiredPresence && receipt.signature === signature, 'ONLINE_CONFLICT');
          // A replay must not reveal formerly privileged response data after demotion.
          if (['setRole', 'saveRoster', 'createClass', 'updateClass', 'invite', 'withdrawInvitation', 'closeClass'].includes(command)) administrator(state, actor);
          // A formerly successful capture admission is not a reusable grant.
          // Recovery must still own the live lease and the current assignment.
          if (command === 'beginCapture') executeCommand(state, actor, command, payload, nowIso(now));
          return { changed: false, value: clone(receipt.response) };
        }
        const presenceOnly = command === 'reportPresence';
        if (!presenceOnly) requireValue(revision === expectedRevision, 'ONLINE_CONFLICT');
        const at = nowIso(now), result = executeCommand(state, actor, command, payload, at);
        if (!presenceOnly || payload.stage !== undefined) audit(state, actor, command, payload, at);
        const response: CommandResponse = { protocol: ONLINE_PROTOCOL, revision: revision + (presenceOnly ? 0 : 1), result };
        state.receipts.push({ actor, operationId, signature, response: clone(response), at });
        return { changed: true, bumpRevision: !presenceOnly, value: response };
      });
    },
    auditLog(actor) { const { state } = read(); administrator(state, actor); return clone(state.audit); },
  };
}

export function openOnlineClassroomStore(options: NonNullable<Parameters<typeof openOnlineClassroomStoreOwned>[0]> = {}): ReturnType<typeof openOnlineClassroomStoreOwned> {
 return withCollectionWrite(options.directory ?? '', () => openOnlineClassroomStoreOwned(options));
}
