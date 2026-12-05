import { computed, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import { ApiClient } from '../api.ts';
import { ApiError, classroom as validateClass, workspace as validateWorkspace, object, revision, stale } from '../contracts.ts';
import type { Classroom, Workspace } from '../contracts.ts';
import { commandJournal } from '../services/command-journal.ts';
import type { CommandJournal, CommandEntry } from '../services/command-journal-types.ts';
import { commandObject, dispatchCommand, commandCurrent, commandDispatchFailure } from '../services/persisted-commands.ts';
import { reconcileClassroomCommand } from '../services/classroom-command-recovery.ts';
import { validateSelectionSnapshot, applySelectionPatch as applySelectionDelta, selectionClock } from '../services/selection-state.ts';
import type { SelectionSnapshot, SelectionSyncStatus } from '../../../contracts/selection-sync-contracts.ts';

export const useClassroomStore = defineStore('classrooms', () => {
  const workspace = ref<Workspace | null>(null), details = ref<Record<string, Classroom>>({});
  const selectedId = ref(''), loading = ref(false), error = ref(''), writing = ref(false);
  const selected = computed(() => details.value[selectedId.value] ?? null);
  const selectionSnapshots = ref<Record<string, SelectionSnapshot>>({});
  const selectionStates = ref<Record<string, { status: SelectionSyncStatus; notice: string; updatedAt: number }>>({});
  const selectionSync = computed(() => selectionStates.value[selectedId.value] ?? { status: 'idle' as const, notice: '正在核对学生分工', updatedAt: 0 });
  const member = computed(() => workspace.value?.member ?? null);
  const isAdmin = computed(() => member.value?.role === 'admin');
  const messageClasses = computed(() => Object.values(details.value).filter(classroom =>
    workspace.value?.classes.some(summary => summary.id === classroom.id && summary.joined)
    && classroom.members.some(item => item.memberId === member.value?.id)));
  const pendingMessageCount = computed(() => {
    const id = member.value?.id;
    if (!id) return 0;
    const invitations = workspace.value?.invitations.filter(item => item.status === 'pending' && item.toMemberId === id).length ?? 0;
    return messageClasses.value.reduce((count, classroom) => count
      + classroom.handoffs.filter(item => item.status === 'pending' && item.toMemberId === id).length
      + Number(classroom.status !== 'open' && classroom.members.find(item => item.memberId === id)?.observation.state !== 'completed'), invitations);
  });
  let client = new ApiClient(), epoch = 0, selection = 0, workspaceTicket = 0, refreshTicket = 0, loadingTicket = 0, writingTicket = 0, serverRevision = -1;
  const detailTickets = new Map<string, number>(), detailRevisions = new Map<string, number>();
  const detailRequests = new Map<string, AbortController>();
  const messageLoads = new Map<string, Promise<Classroom>>();
  let workspaceRequest: AbortController | null = null, refreshRequest: AbortController | null = null;
  let journal: CommandJournal = commandJournal;
  let queue: Promise<unknown> = Promise.resolve();
  watch([() => member.value?.id, () => member.value?.role], (next, previous) => {
    if (previous[0] && (next[0] !== previous[0] || next[1] !== previous[1])) { epoch++; writingTicket++; writing.value = false; queue = Promise.resolve(); }
  }, { flush: 'sync' });
  function configure(api: ApiClient, commands?: CommandJournal) { client = api; if (commands) journal = commands; }
  function configureJournal(commands: CommandJournal) { journal = commands; }
  function clear() { epoch++; selection++; workspaceTicket++; refreshTicket++; loadingTicket++; writingTicket++; workspaceRequest?.abort(); refreshRequest?.abort(); detailRequests.forEach(request => request.abort()); detailRequests.clear(); messageLoads.clear(); workspaceRequest = refreshRequest = null; serverRevision = -1; workspace.value = null; details.value = {}; selectionSnapshots.value = {}; selectionStates.value = {}; selectedId.value = ''; loading.value = false; writing.value = false; error.value = ''; detailTickets.clear(); detailRevisions.clear(); client.csrf = ''; queue = Promise.resolve(); }
  function invalidateClass(id: string) { delete details.value[id]; delete selectionSnapshots.value[id]; selectionStates.value[id] = { status: 'denied', notice: '本课访问权限已变化，请返回课堂列表核对。', updatedAt: Date.now() }; detailTickets.set(id, (detailTickets.get(id) ?? 0) + 1); detailRequests.get(id)?.abort(); detailRequests.delete(id); }
  async function readWorkspace() {
    const ticket = ++workspaceTicket, started = epoch, request = new AbortController();
    workspaceRequest?.abort(); workspaceRequest = request;
    const isCurrent = () => started === epoch && ticket === workspaceTicket;
    try {
      const next = validateWorkspace(await client.request('/api/online/workspace', { signal: request.signal, isCurrent }));
      if (!isCurrent()) throw stale();
      if (member.value && next.member.id !== member.value.id) { clear(); throw new ApiError('登录账号已变化，请重新进入。', 401); }
      // An earlier read must not overwrite a later command/detail revision.
      if (next.revision < serverRevision) return workspace.value;
      serverRevision = next.revision; workspace.value = next;
      for (const id of new Set([...Object.keys(details.value), ...detailTickets.keys()])) if (!next.classes.some(c => c.id === id && (c.joined || next.member.role === 'admin'))) invalidateClass(id);
      if (selectedId.value && !next.classes.some(c => c.id === selectedId.value)) { selectedId.value = ''; selection++; }
      return next;
    } catch (e) { if (isCurrent() && e instanceof ApiError && e.status === 401) clear(); throw e; }
    finally { if (workspaceRequest === request) workspaceRequest = null; }
  }
  async function getClass(id: string): Promise<Classroom> {
    const shared = messageLoads.get(id);
    // Foreground navigation can take ownership of an existing notification
    // read once. Later explicit reads still supersede that foreground owner.
    if (shared) { messageLoads.delete(id); return shared; }
    const ticket = (detailTickets.get(id) ?? 0) + 1; detailTickets.set(id, ticket); const started = epoch, request = new AbortController();
    const startedSelection = selectionSnapshots.value[id];
    detailRequests.get(id)?.abort(); detailRequests.set(id, request);
    const isCurrent = () => started === epoch && detailTickets.get(id) === ticket;
    try {
      const response = await client.request('/api/online/classes/' + encodeURIComponent(id), { signal: request.signal, isCurrent }); revision(response);
      const value = validateClass(response.classroom, id);
      if (!isCurrent() || response.revision < Math.max(serverRevision, detailRevisions.get(id) ?? -1)) throw stale();
      const latestSelection = selectionSnapshots.value[id];
      if (startedSelection !== latestSelection && latestSelection && response.revision <= latestSelection.workspaceRevision && details.value[id]) {
        // A first snapshot may beat the complete detail. Preserve the applied
        // selection fields while admitting original roster/lease/invitation
        // fields that the deliberately narrow selection view does not carry.
        const { classroom: info, profiles: _profiles, ...collections } = latestSelection.view;
        const merged = validateClass({ ...value, ...info, ...collections }, id);
        details.value[id] = merged; return merged;
      }
      detailRevisions.set(id, response.revision); serverRevision = Math.max(serverRevision, response.revision);
      details.value[id] = value; return value;
    } catch (e) {
      if (isCurrent() && e instanceof ApiError && [401, 403, 404].includes(e.status)) { if (e.status === 401) clear(); else invalidateClass(id); }
      throw e;
    } finally { if (detailRequests.get(id) === request) detailRequests.delete(id); }
  }
  async function selectClass(id: string) {
    const ticket = ++selection, loadingOwner = ++loadingTicket; selectedId.value = id; error.value = ''; loading.value = true;
    try {
      const summary = workspace.value?.classes.find(c => c.id === id);
      if (summary && (summary.joined || isAdmin.value)) await getClass(id);
      else invalidateClass(id);
    } catch (e) { if (ticket === selection && !(e instanceof Error && e.name === 'AbortError')) error.value = e instanceof Error ? e.message : '读取未完成。'; }
    finally { if (ticket === selection && loadingOwner === loadingTicket) loading.value = false; }
  }
  async function refreshMessages({ includeSelected = true }: { includeSelected?: boolean } = {}) {
    const started = epoch, owner = member.value?.id;
    if (!owner) return;
    // This read never changes the selected classroom or aborts its foreground
    // request. Permission/account invalidation is still enforced by getClass.
    for (const summary of workspace.value?.classes ?? []) {
      if (started !== epoch || member.value?.id !== owner) return;
      if (!summary.joined || detailRequests.has(summary.id)) continue;
      if (!includeSelected && summary.id === selectedId.value && details.value[summary.id]) continue;
      const loading = getClass(summary.id); messageLoads.set(summary.id, loading);
      try { await loading; }
      catch (cause) {
        if (started !== epoch) return;
        if (cause instanceof ApiError && cause.status === 401) return;
        // Keep the last known notification for transient/offline read failure.
      }
      finally { if (messageLoads.get(summary.id) === loading) messageLoads.delete(summary.id); }
    }
  }
  function back() { selection++; loadingTicket++; selectedId.value = ''; loading.value = false; error.value = ''; }
  async function refresh() {
    const started = epoch, ticket = ++refreshTicket, loadingOwner = ++loadingTicket, request = new AbortController(); refreshRequest?.abort(); refreshRequest = request; error.value = ''; loading.value = true;
    const isCurrent = () => started === epoch && ticket === refreshTicket;
    try {
      const session = await client.request('/api/online/session', { signal: request.signal, isCurrent });
      if (!isCurrent()) throw stale();
      if (!object(session) || typeof session.csrfToken !== 'string' || !session.csrfToken) throw new ApiError('登录回执无效。');
      client.csrf = session.csrfToken;
      await readWorkspace();
      const id = selectedId.value;
      if (id && (workspace.value?.classes.find(c => c.id === id)?.joined || isAdmin.value)) await getClass(id);
    } catch (e) { if (isCurrent() && !(e instanceof Error && e.name === 'AbortError')) { if (e instanceof ApiError && e.status === 401) clear(); else error.value = e instanceof Error ? e.message : '读取未完成。'; } }
    finally { if (isCurrent() && loadingOwner === loadingTicket) loading.value = false; if (refreshRequest === request) refreshRequest = null; }
  }
  function publishSelection(value: SelectionSnapshot) {
    const id = value.classId;
    if (value.workspaceRevision < (detailRevisions.get(id) ?? -1)) throw stale();
    const { classroom: info, profiles, ...collections } = value.view;
    const current = details.value[id];
    const next = validateClass({ ...current, ...info, ...collections, captureLeases: current?.captureLeases ?? [] }, id);
    // One assignment publishes the whole committed operation, never half of a
    // multi-student claim. Local dialog drafts are not stored or replaced here.
    details.value[id] = next; selectionSnapshots.value[id] = value;
    detailRevisions.set(id, value.workspaceRevision); serverRevision = Math.max(serverRevision, value.workspaceRevision);
    if (workspace.value) {
      const names = new Map(profiles.map(profile => [profile.id, profile]));
      workspace.value.members = workspace.value.members.map(profile => { const updated = names.get(profile.id); names.delete(profile.id); return updated ?? profile; });
      workspace.value.members.push(...names.values());
      const ownProfile = profiles.find(profile => profile.id === workspace.value!.member.id);
      if (ownProfile) workspace.value.member = ownProfile;
      const summary = workspace.value.classes.find(row => row.id === id);
      if (summary) Object.assign(summary, info, { studentCount: next.students.length, memberCount: next.members.length });
    }
  }
  function applySelectionSnapshot(value: unknown, id: string) { const checked = validateSelectionSnapshot(value, id); publishSelection(checked); return checked; }
  function applySelectionPatch(value: unknown, id: string) {
    const previous = selectionSnapshots.value[id], clock = selectionClock(value, id);
    if (!previous) throw new ApiError('请先核对学生分工快照。', 0, 'SELECTION_SNAPSHOT_REQUIRED');
    if (clock.streamGeneration === previous.streamGeneration && clock.cursor <= previous.cursor) return previous;
    const next = applySelectionDelta(previous, value); publishSelection(next); return next;
  }
  function setSelectionStatus(id: string, status: SelectionSyncStatus, notice: string) {
    selectionStates.value[id] = { status, notice, updatedAt: ['live','polling'].includes(status) ? Date.now() : selectionStates.value[id]?.updatedAt ?? 0 };
  }
  function selectionScope() { return { epoch, actorId: member.value?.id ?? '', role: member.value?.role ?? '', classId: selectedId.value }; }
  function readSelectionSnapshot(id: string, signal?: AbortSignal) { return client.request('/api/online/classes/' + encodeURIComponent(id) + '/selection-sync/snapshot', { signal }); }
  function fetchSelectionStream(path: string, signal: AbortSignal) { return client.fetcher(path, { method: 'GET', signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers: { 'x-kdl-request': '1', Accept: 'text/event-stream' } }); }
  function captureClass(id: string) {
    const classroom = details.value[id];
    return classroom && serverRevision >= 0 && detailRevisions.get(id) === serverRevision
      ? { classroom, revision: serverRevision } : null;
  }
  async function execute(command: string, payload: unknown, options: { operationId?: string; captureRevision?: number } = {}) {
    if (!client.csrf || serverRevision < 0) throw new ApiError('请先刷新课堂后再操作。');
    const started = epoch, actor = member.value?.id, role = member.value?.role, api = client, token = api.csrf;
    if (!actor || !role) throw stale();
    const current = () => started === epoch && client === api && api.csrf === token && member.value?.id === actor && member.value?.role === role;
    const key = commandSlot(command, payload);
    return journal.withOwner({ actorId: actor, role, family: 'classroom', resource: 'workspace' }, current, async session => {
      let previous = await session.find(key);
      if (!previous && options.operationId) {
        const original = await session.findOperation(options.operationId);
        if (original && (command === 'reportPresence' || original.status !== 'rejected')) previous = original;
      }
      commandCurrent(current);
      if (previous && command === 'reportPresence') {
        if (options.operationId && options.operationId !== previous.operationId) throw new ApiError('请先核对原操作编号。', 409, 'OPERATION_ID_REUSED');
        const settled = await reconcileClassroomCommand(session, previous, (path, request) => api.request(path, request), current);
        if (!['confirmed', 'rejected'].includes(settled.status)) throw new ApiError('正在核对上次状态，请保留页面，连接恢复后会继续同步。', 0, 'COMMAND_QUERY_ONLY', true);
        if (options.operationId) {
          if (settled.status === 'rejected') throw new ApiError('旧状态请求已封存，请读取当前课堂。', 409, 'COMMAND_RETIRED');
          // An explicit original ID can only read that exact original payload.
          previous = settled;
        } else previous = null;
      }
      const original = previous && commandObject(previous);
      if (original && (original.command !== command || canonical(original.payload) !== canonical(payload))) throw new ApiError('该操作编号已有另一份待核对请求，请先保留原操作并刷新核对。', 409, 'OPERATION_ID_REUSED');
      const ephemeral = ['reportPresence', 'beginCapture'].includes(command) || command === 'observationAction' && object(payload) && payload.action === 'start';
      if (previous && ephemeral && command !== 'reportPresence' && previous.status !== 'prepared') throw new ApiError('旧采集准入只能核对，不能用历史回执重新开始。', 0, 'COMMAND_QUERY_ONLY', true);
      const expectedRevision = command === 'beginCapture' ? options.captureRevision ?? serverRevision : serverRevision;
      const input = original ?? { operationId: options.operationId ?? crypto.randomUUID(), expectedRevision, command, payload };
      const entry = previous ?? await session.prepare({ slot: key, operationId: String(input.operationId), path: '/api/online/commands', method: 'POST', body: input,
        policy: ephemeral ? 'ephemeral' : 'replay', ...(object(payload) && typeof payload.classId === 'string' ? { classId: payload.classId } : {}) });
      const stored = commandObject(entry);
      if (stored.command !== command || canonical(stored.payload) !== canonical(payload)) throw new ApiError('原操作仍待核对，未替换请求内容。', 409, 'OPERATION_ID_REUSED');
      if (!previous && entry.operationId !== input.operationId) throw new ApiError('发现已有原请求，请先核对原操作。', 0, 'WRITE_PENDING', true);
      let received = false;
      try {
        const validate = (value: unknown) => {
          revision(value);
          if (!Object.hasOwn(value, 'result')) throw new ApiError('服务未确认操作结果，请保留本次操作并刷新核对。', 0, 'INVALID_COMMAND_RECEIPT', true);
          return value;
        };
        const result = entry.status === 'confirmed' ? validate(entry.proof) : await dispatchCommand(session, entry, (path, request) => api.request(path, request), current, validate);
        received = true;
        const historicalReceipt = result.revision < serverRevision;
        serverRevision = Math.max(serverRevision, result.revision);
        if (previous || historicalReceipt) { await readWorkspace(); if (object(payload) && typeof payload.classId === 'string') await getClass(payload.classId); }
        commandCurrent(current); return result.result;
      } catch (e) {
        if (!current()) throw commandDispatchFailure(e instanceof ApiError && !e.uncertain ? e : stale(), object(e) && typeof e.dispatched === 'boolean' ? e.dispatched : received, object(e) && typeof e.uncertain === 'boolean' ? e.uncertain : received);
        if (e instanceof ApiError && e.code === 'ONLINE_CONFLICT') {
          let refreshed = true;
          try { await readWorkspace(); if (selectedId.value) await getClass(selectedId.value); }
          catch { refreshed = false; }
          throw commandDispatchFailure(new ApiError(refreshed ? '课堂刚刚有更新，已刷新。请核对后再操作。' : '原操作已明确因版本冲突被拒绝；随后刷新未完成，请保留输入并重新读取课堂。', 409, e.code), object(e) && typeof e.dispatched === 'boolean' ? e.dispatched : received, received || e.uncertain);
        }
        throw object(e) && typeof e.dispatched === 'boolean' ? e : commandDispatchFailure(e, received);
      }
    });
  }
  async function pendingCommands() { const actor=member.value?.id,role=member.value?.role,started=epoch;if(!actor)return[];const rows=await journal.list(actor,'classroom');if(started!==epoch||actor!==member.value?.id||role!==member.value?.role)throw stale();return rows.filter(entry=>entry.status!=='confirmed'&&entry.status!=='rejected'); }
  async function recoverCommand(entry: CommandEntry) {
    if (entry.actorId !== member.value?.id || entry.family !== 'classroom') throw stale();
    if (entry.policy !== 'replay') throw new ApiError('这项旧采集或在线状态只能核对，不能重新开始。', 0, 'COMMAND_QUERY_ONLY', true);
    const body = commandObject(entry); if (typeof body.command !== 'string') throw stale();
    const resolved = await readCommand(entry);
    if (resolved.status === 'confirmed') { const proof = resolved.proof; revision(proof); return proof.result; }
    return command(body.command, body.payload, { operationId: entry.operationId });
  }
  async function readCommand(entry: CommandEntry) {
    const actor = member.value?.id, role = member.value?.role, started = epoch, api = client, token = client.csrf;
    if (!actor || !role || !token || entry.actorId !== actor || entry.family !== 'classroom') throw stale();
    const current = () => started === epoch && member.value?.id === actor && member.value?.role === role && client === api && api.csrf === token;
    const resolved = await journal.withOwner({ actorId: actor, role, family: 'classroom', resource: 'workspace' }, current, async session => {
      const latest = (await session.list()).find(row => row.id === entry.id);
      if (!latest) throw stale();
      return reconcileClassroomCommand(session, latest, (path, request) => api.request(path, request), current);
    });
    await readWorkspace(); if (started !== epoch || actor !== member.value?.id) throw stale();
    if (entry.classId) await getClass(entry.classId);
    if (started !== epoch || actor !== member.value?.id) throw stale();
    return resolved;
  }
  // Serialize writes without retrying a command or a paid request automatically.
  function command(name: string, payload: unknown, options?: { operationId?: string; captureRevision?: number }) {
    const started = epoch;
    let copied: unknown;
    try { copied = JSON.parse(JSON.stringify(payload)); if (!object(copied)) throw Error(); }
    catch { return Promise.reject(new ApiError('操作内容无法保存，请核对输入后重试。')); }
    const operationId = options?.operationId, captureRevision = options?.captureRevision;
    const run = queue.catch(() => {}).then(() => { if (started !== epoch) throw commandDispatchFailure(stale(), false); return execute(name, copied, { operationId, captureRevision }); }).catch(error => { throw object(error) && typeof error.dispatched === 'boolean' ? error : commandDispatchFailure(error, false); });
    queue = run; return run;
  }
  async function act(name: string, payload: unknown) {
    if (writing.value) throw new ApiError('正在保存，请稍候。');
    const started = epoch, ticket = ++writingTicket; writing.value = true; error.value = '';
    try { const result = await command(name, payload); if (started !== epoch) throw stale(); await readWorkspace(); if (started !== epoch) throw stale(); if (selectedId.value) await getClass(selectedId.value); return result; }
    catch (e) { if (started === epoch && ticket === writingTicket && !(e instanceof Error && e.name === 'AbortError')) error.value = e instanceof Error ? e.message : '保存未完成。'; throw e; }
    finally { if (started === epoch && ticket === writingTicket) writing.value = false; }
  }
  const memberName = (id: string) => workspace.value?.members.find(m => m.id === id)?.displayName ?? id;
  return { workspace, details, selectedId, selected, member, isAdmin, messageClasses, pendingMessageCount, loading, writing, error, configure, configureJournal, pendingCommands, recoverCommand, readCommand, clear, invalidateClass, refresh, readWorkspace, getClass, refreshMessages, selectClass, back, command, act, memberName,
    captureClass, selectionSnapshots, selectionStates, selectionSync, selectionScope, readSelectionSnapshot, fetchSelectionStream, applySelectionSnapshot, applySelectionPatch, setSelectionStatus };
});

function canonical(value: unknown): string { if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'; if (object(value)) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}'; return JSON.stringify(value); }
function commandSlot(command: string, payload: unknown) {
  const p = object(payload) ? payload : {};
  const target = command === 'setRole' ? [p.memberId] : command === 'saveRoster' ? [p.rosterId ?? 'new']
    : command === 'createClass' ? ['new'] : ['respondInvitation','withdrawInvitation'].includes(command) ? [p.invitationId]
    : command === 'invite' ? [p.classId,p.memberId] : command === 'respondHandoff' ? [p.classId,p.handoffId]
    : command === 'observationAction' ? [p.classId,p.action] : ['beginCapture','finishCapture'].includes(command) ? [p.classId,p.deviceId,p.captureId]
    : command === 'reportPresence' ? [p.classId,p.deviceId] : command === 'claimStudents' ? [p.classId,p.memberId ?? 'self'] : [p.classId ?? 'workspace'];
  return canonical([command,...target.map(value => value ?? '')]);
}
