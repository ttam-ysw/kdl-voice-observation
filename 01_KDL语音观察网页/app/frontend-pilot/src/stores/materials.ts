import { ref, watch } from 'vue';
import { defineStore } from 'pinia';
import { ApiClient } from '../api.ts';
import type { RequestOptions } from '../api.ts';
import { ApiError, bundles, materialList, materials as validateMaterials, interviews as validateInterviews, stale } from '../contracts.ts';
import type { MaterialsSnapshot, EvidenceBundle, Material } from '../contracts.ts';
import { useClassroomStore } from './classroom.ts';
import { commandJournal } from '../services/command-journal.ts';
import type { CommandJournal } from '../services/command-journal-types.ts';
import { commandActive, commandObject, dispatchCommand, commandCurrent } from '../services/persisted-commands.ts';
export const useMaterialsStore = defineStore('materials', () => {
  const snapshot = ref<MaterialsSnapshot | null>(null), loading = ref(false), error = ref(''), loadingClass = ref(''), classrooms = useClassroomStore();
  let client = new ApiClient(), generation = 0, request: AbortController | null = null;
  let journal: CommandJournal = commandJournal;
  function configure(api: ApiClient, commands?: CommandJournal) { client = api; if (commands) journal = commands; }
  function configureJournal(commands: CommandJournal) { journal = commands; }
  function clear() { generation++; request?.abort(); request = null; snapshot.value = null; loadingClass.value = ''; error.value = ''; loading.value = false; }
  watch([() => classrooms.member?.id, () => classrooms.member?.role], (owner, previous) => { if ((previous[0] !== owner[0] || previous[1] !== owner[1]) && (previous[0] || snapshot.value || loadingClass.value)) clear(); }, { flush: 'sync' });
  watch(() => {
    const id = loadingClass.value || snapshot.value?.classroom.id || '', workspace = classrooms.workspace;
    return { id, owner: workspace?.member.id, known: !!workspace, joined: !!workspace?.classes.find(c => c.id === id)?.joined };
  }, (next, previous) => {
    if (next.id && next.id === previous.id && next.owner === previous.owner && previous.known && previous.joined && next.known && !next.joined) clear();
  }, { flush: 'sync' });
  async function load(id: string): Promise<MaterialsSnapshot> {
    const ticket = ++generation; request?.abort(); request = new AbortController(); const signal = request.signal;
    if (snapshot.value?.classroom.id !== id) snapshot.value = null;
    loadingClass.value = id;
    const owner = classrooms.member?.id, isCurrent = () => ticket === generation && owner === classrooms.member?.id;
    loading.value = true; error.value = '';
    try {
      await classrooms.getClass(id);
      if (!isCurrent()) throw stale();
      const source = materialList(await client.request('/api/online/classes/' + encodeURIComponent(id) + '/materials', { signal, isCurrent }), id), sources = source.materials;
      let evidence: EvidenceBundle[] = [], serviceNotice = '';
      try { evidence = bundles(await client.request('/api/online/classes/' + encodeURIComponent(id) + '/evidence', { signal, isCurrent }), id, sources); }
      catch (e) { if (!(e instanceof ApiError && e.status === 503 && e.code === 'ONLINE_EVIDENCE_UNAVAILABLE')) throw e; serviceNotice = '分类服务尚未启用，原始材料仍可查看。'; }
      const interviews = validateInterviews(await client.request('/api/online/interviews?classId=' + encodeURIComponent(id), { signal, isCurrent }), id);
      if (!isCurrent() || !classrooms.details[id]) throw stale();
      const value = { classroom: classrooms.details[id]!, materials: sources, state: source.state, bundles: evidence, interviews, serviceNotice }; snapshot.value = value; return value;
    } catch (e) {
      if (!isCurrent()) throw stale();
      if (e instanceof Error && e.name === 'AbortError') throw e;
      if (e instanceof ApiError && [401, 403, 404].includes(e.status)) snapshot.value = null;
      error.value = e instanceof Error ? e.message : '资料读取未完成。'; throw e;
    } finally { if (ticket === generation) { loading.value = false; loadingClass.value = ''; request = null; } }
  }
  async function detailRequest(id: string, path: string, options: RequestOptions = {}) {
    const ticket = generation, owner = classrooms.member?.id;
    if (snapshot.value?.classroom.id !== id) throw stale();
    const isCurrent = () => ticket === generation && snapshot.value?.classroom.id === id && owner === classrooms.member?.id && (options.isCurrent?.() ?? true);
    try { const value = await client.request(path, { ...options, isCurrent }); if (!isCurrent()) throw stale(); return options.binary && value instanceof ArrayBuffer ? new Uint8Array(value) : value; }
    catch (e) { if (!isCurrent()) throw stale(); if (e instanceof ApiError && [401, 403, 404].includes(e.status)) clear(); throw e; }
  }
  async function pendingRevision(material: Material) {
    const actor = classrooms.member?.id, ticket = generation;
    if (!actor || snapshot.value?.classroom.id !== material.classId) throw stale();
    const row = (await journal.list(actor, 'material')).filter(entry => commandActive(entry) && entry.classId === material.classId && entry.targetId === material.id).at(-1);
    if (ticket !== generation || actor !== classrooms.member?.id) throw stale();
    if (!row) return null;
    const body = commandObject(row);
    if (typeof body.text !== 'string' || typeof body.expectedVersion !== 'number' || typeof body.operationId !== 'string') throw new ApiError('原修订请求无法核对，未发送新的内容。', 0, 'COMMAND_JOURNAL_INVALID', true);
    return { operationId: body.operationId, text: body.text, expectedVersion: body.expectedVersion };
  }
  async function reviseMaterial(material: Material, expectedVersion: number, text: string, active: () => boolean = () => true) {
    const actor = classrooms.member?.id, role = classrooms.member?.role, ticket = generation;
    if (!actor || !role || snapshot.value?.classroom.id !== material.classId || actor !== material.authorId && role !== 'admin') throw new ApiError('当前账号不能修订这份资料。', 403, 'ONLINE_MATERIAL_FORBIDDEN');
    const current = () => ticket === generation && actor === classrooms.member?.id && role === classrooms.member?.role && snapshot.value?.classroom.id === material.classId && active();
    const base = '/api/online/materials/' + encodeURIComponent(material.id);
    const validate = (value: unknown) => {
      const fresh = validateMaterials({ protocol: 'kdl.shared.v1', classId: material.classId, materials: [value && typeof value === 'object' && 'material' in value ? value.material : undefined] }, material.classId)[0]!;
      if (fresh.id !== material.id || fresh.authorId !== material.authorId || fresh.source.audio.sha256 !== material.source.audio.sha256) throw new ApiError('资料回执来源无法核对。', 0, 'INVALID_MATERIAL_RECEIPT', true);
      return fresh;
    };
    return journal.withOwner({ actorId: actor, role, family: 'material', resource: material.id }, current, async session => {
      const history = await session.list();
      let entry = await session.find('revise') ?? history.find(row => row.status === 'confirmed' && commandObject(row).expectedVersion === expectedVersion && commandObject(row).text === text) ?? null;
      commandCurrent(current);
      if (entry) {
        const body = commandObject(entry), fresh = validate(await detailRequest(material.classId, base, { isCurrent: current })); commandCurrent(current);
        if (typeof body.expectedVersion !== 'number' || typeof body.text !== 'string') throw stale();
        if (fresh.version > body.expectedVersion && fresh.effectiveText === body.text) {
          if (entry.status !== 'confirmed') await session.confirm(entry, fresh);
          return { material: fresh, matchesInput: body.text === text, recovered: true };
        }
        if (entry.status === 'confirmed') throw new ApiError('修订已经确认，当前读取尚待更新；不会重复提交。', 0, 'SAVED_NEEDS_REFRESH', true);
        if (fresh.version !== body.expectedVersion) throw new ApiError('资料已有其他修订，原请求与当前输入保留。', 409, 'ONLINE_MATERIAL_CONFLICT');
        if (body.text !== text) throw new ApiError('上次保存仍待核对，原请求与当前输入均保留。', 0, 'WRITE_PENDING', true);
      } else {
        const operationId = crypto.randomUUID();
        entry = await session.prepare({ slot: 'revise', operationId, path: base + '/revisions', method: 'POST', policy: 'replay', classId: material.classId, targetId: material.id,
          body: { operationId, expectedVersion, text } });
        if (entry.operationId !== operationId) throw new ApiError('发现原修订仍待核对，未提交当前新内容。', 0, 'WRITE_PENDING', true);
      }
      // prepare uses the same immutable operation in the body and envelope.
      const body = commandObject(entry);
      if (body.operationId !== entry.operationId) throw new ApiError('修订操作号无法核对，原请求保留。', 0, 'COMMAND_JOURNAL_INVALID', true);
      const fresh = await dispatchCommand(session, entry, (path, options) => detailRequest(material.classId, path, options), current, value => {
        const saved = validate(value);
        if (typeof body.expectedVersion !== 'number' || saved.version <= body.expectedVersion || saved.effectiveText !== body.text) throw new ApiError('修订版本回执尚未确认。', 0, 'INVALID_MATERIAL_RECEIPT', true);
        return saved;
      });
      return { material: fresh, matchesInput: body.text === text, recovered: false };
    });
  }
  return { snapshot, loading, error, configure, configureJournal, pendingRevision, reviseMaterial, clear, load, detailRequest };
});
