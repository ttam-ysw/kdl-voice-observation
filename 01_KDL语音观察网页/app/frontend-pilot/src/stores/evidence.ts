import { ref, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import type { RequestOptions } from '../api.ts';
import { ApiError, stale } from '../contracts.ts';
import type { Material, Member } from '../contracts.ts';
import { cloneEvidence, evidenceFingerprint, evidenceSource, parseEvidenceBundle } from '../evidence.ts';
import type { EvidenceState, EvidenceUnit } from '../evidence.ts';
import { commandJournal } from '../services/command-journal.ts';
import type { CommandJournal, CommandEntry } from '../services/command-journal-types.ts';
import { commandActive, commandCurrent, commandObject, commandUncertain, dispatchCommand } from '../services/persisted-commands.ts';
export type EvidenceRequest = (path: string, options?: RequestOptions) => Promise<unknown>;
interface SaveIntent { body: {operationId:string;expectedSourceVersion:number;expectedRevision:number;units:EvidenceUnit[]}; unknown:boolean }
interface ClassificationIntent { body:{operationId:string;expectedSourceVersion:number;expectedRevision:number;retry?:boolean}; hash:string; beforeIds:string[]; beforeJobId?:string }
export const useEvidenceStore = defineStore('evidence', () => {
  const bundles = shallowRef<Record<string,EvidenceState>>({}), busy = ref(false), error = ref(''), notice = ref('');
  const pendingSaves = shallowRef<Record<string,SaveIntent>>({}), pendingClassifications = shallowRef<Record<string,ClassificationIntent>>({});
  const deniedClasses = new Set<string>();
  let owner: Member | null = null, classId = '', generation = 0, request: EvidenceRequest = async () => { throw Error('证据连接尚未准备。'); };
  let journal: CommandJournal = commandJournal, pendingTicket = 0;
  function configureJournal(commands: CommandJournal) { journal = commands; }
  const key = (id:string) => JSON.stringify([owner?.id,classId,id]);
  function configure(member: Member, id: string, transport: EvidenceRequest, commands?: CommandJournal) {
    if (commands) journal = commands;
    if (owner?.id !== member.id) { pendingSaves.value = {}; pendingClassifications.value = {}; deniedClasses.clear(); }
    if (owner?.id !== member.id || owner?.role !== member.role || classId !== id) { generation++; bundles.value = {}; busy.value = false; error.value = notice.value = ''; }
    owner = {...member}; classId = id; request = transport; deniedClasses.delete(id);
    void restorePending().catch(() => {});
  }
  function deactivate() { generation++; busy.value = false; error.value = notice.value = ''; }
  function clear() { deactivate(); owner = null; classId = ''; bundles.value = {}; pendingSaves.value = {}; pendingClassifications.value = {}; deniedClasses.clear(); }
  function clearClass(id:string) {
    deniedClasses.add(id);
    pendingSaves.value = Object.fromEntries(Object.entries(pendingSaves.value).filter(([intentKey])=>JSON.parse(intentKey)[1]!==id));
    pendingClassifications.value = Object.fromEntries(Object.entries(pendingClassifications.value).filter(([intentKey])=>JSON.parse(intentKey)[1]!==id));
    if(classId===id){deactivate();classId='';bundles.value={};}
  }
  function receive(values: unknown[]) { const next: Record<string,EvidenceState> = {}; for (const value of values) { if (value && typeof value === 'object' && 'materialId' in value && typeof value.materialId === 'string') next[value.materialId] = parseEvidenceBundle(value,value.materialId); } bundles.value = next; }
  const base = (material:Material) => '/api/online/materials/' + encodeURIComponent(material.id);
  const canWrite = (material:Material) => material.classId === classId && !deniedClasses.has(classId) && !!owner && (owner.id === material.authorId || owner.role === 'admin');
  function guard(material:Material) { if (!canWrite(material)) throw new ApiError('只有原采集者或已加入本课的管理员可以修订。',403,'ONLINE_EVIDENCE_FORBIDDEN'); }
  function put(value:EvidenceState) { bundles.value = {...bundles.value,[value.materialId]:value}; }
  async function read(material:Material) { if(material.classId!==classId||deniedClasses.has(material.classId))throw stale();const ticket = generation, value = parseEvidenceBundle(await request(base(material) + '/evidence'),material.id); if (ticket !== generation||deniedClasses.has(material.classId)) throw stale(); put(value); return value; }
  function latest(material:Material,bundle:EvidenceState|undefined) { return bundle?.jobs.filter(j => j.sourceVersion === material.version).at(-1); }
  function checking(material:Material) { const bundle = bundles.value[material.id]; return !!pendingClassifications.value[key(material.id)] || bundle?.status === 'unknown' || ['unknown','outcome_unknown'].includes(latest(material,bundle)?.status ?? ''); }
  function allowsRetry(material:Material,bundle:EvidenceState) { const job = latest(material,bundle); return bundle.status === 'failed' && bundle.available && bundle.retryAllowed !== false && job?.status === 'failed' && job.retryAllowed !== false; }
  function savePending(material:Material) { return !!pendingSaves.value[key(material.id)]; }
  function pendingSave(material:Material) { return pendingSaves.value[key(material.id)]; }
  function savedIntent(entry: CommandEntry): SaveIntent { const body = commandObject(entry); if (!Array.isArray(body.units) || typeof body.expectedRevision !== 'number' || typeof body.expectedSourceVersion !== 'number' || body.operationId !== entry.operationId) throw new ApiError('原证据请求无法核对，已保留原请求。', 0, 'COMMAND_JOURNAL_INVALID', true); return { body: cloneEvidence(body) as unknown as SaveIntent['body'], unknown: entry.status !== 'prepared' }; }
  function classifiedIntent(entry: CommandEntry): ClassificationIntent { const body = commandObject(entry), baseline = entry.baseline; if (body.operationId !== entry.operationId || !baseline || typeof baseline !== 'object' || !('hash' in baseline) || typeof baseline.hash !== 'string' || !('beforeIds' in baseline) || !Array.isArray(baseline.beforeIds)) throw new ApiError('原分类请求无法核对，已保留原请求。', 0, 'COMMAND_JOURNAL_INVALID', true); return { body: cloneEvidence(body) as unknown as ClassificationIntent['body'], hash: baseline.hash, beforeIds: baseline.beforeIds as string[], ...('beforeJobId' in baseline && typeof baseline.beforeJobId === 'string' ? { beforeJobId: baseline.beforeJobId } : {}) }; }
  async function restorePending() { const actor = owner?.id, id = classId, ticket = generation, readTicket = ++pendingTicket; if (!actor || !id || deniedClasses.has(id)) return; const rows = await journal.list(actor, 'evidence'); if (ticket !== generation || readTicket !== pendingTicket || actor !== owner?.id || id !== classId) return;
    const saves = {...pendingSaves.value}, classifications = {...pendingClassifications.value};
    for (const entry of rows) if (commandActive(entry) && entry.classId === id && entry.targetId) { const entryKey = key(entry.targetId); if (entry.slot === 'save') saves[entryKey] = savedIntent(entry); if (entry.slot === 'classify') classifications[entryKey] = classifiedIntent(entry); }
    pendingSaves.value = saves; pendingClassifications.value = classifications;
  }
  async function save(material:Material, expectedRevision:number, units:EvidenceUnit[]): Promise<boolean> {
    if (busy.value) return false; guard(material); const ticket = generation, intentKey = key(material.id), actorId = owner!.id, role = owner!.role;
    const current = () => ticket === generation && actorId === owner?.id && role === owner?.role && classId === material.classId && !deniedClasses.has(classId);
    pendingTicket++;let intent: SaveIntent | undefined; busy.value = true; error.value = notice.value = '';
    try {
      return await journal.withOwner({actorId,role,family:'evidence',resource:material.id},current,async session => {
      let entry = await session.find('save'); commandCurrent(current);
      if (entry) { intent = savedIntent(entry); pendingSaves.value = {...pendingSaves.value,[intentKey]:intent};
        const current = await read(material);
        const matching = current.history.some(batch => batch.revision > intent!.body.expectedRevision && batch.source.version === intent!.body.expectedSourceVersion
          && batch.origin === 'human' && batch.actorId === owner?.id && evidenceFingerprint(batch.units) === evidenceFingerprint(intent!.body.units));
        if (matching) { await session.confirm(entry,current); deleteSave(intentKey); notice.value = '上次证据修订已核对保存，当前新输入仍保留。'; return true; }
        if (current.revision !== intent.body.expectedRevision || material.version !== intent.body.expectedSourceVersion) throw new ApiError('来源或证据已有其他更新，输入与原请求仍保留；请返回核对当前版本。',409,'ONLINE_EVIDENCE_CONFLICT');
        if (evidenceFingerprint(intent.body.units) !== evidenceFingerprint(units)) throw new ApiError('上次保存结果未确认，新输入仍保留。请先核对原请求。',0,'WRITE_PENDING',true);
      }
      if (!entry) { const operationId = crypto.randomUUID(); entry = await session.prepare({slot:'save',operationId,path:base(material)+'/evidence-revisions',method:'POST',policy:'replay',classId:material.classId,targetId:material.id,body:cloneEvidence({operationId,expectedSourceVersion:material.version,expectedRevision,units})}); intent = savedIntent(entry); pendingSaves.value = {...pendingSaves.value,[intentKey]:intent}; if(entry.operationId!==operationId)throw new ApiError('发现原证据请求仍待核对，未提交新内容。',0,'WRITE_PENDING',true); }
      const original = intent!;
      const received = await dispatchCommand(session,entry,(path,options)=>request(path,options),current,value=>{
      const received = parseEvidenceBundle(value,material.id);
      if (received.revision <= original.body.expectedRevision || !received.history.some(batch => batch.revision > original.body.expectedRevision
        && batch.source.version === original.body.expectedSourceVersion && batch.origin === 'human' && batch.actorId === actorId
        && evidenceFingerprint(batch.units) === evidenceFingerprint(original.body.units))) throw new ApiError('证据保存回执待核对，请保留输入并读取当前状态。',0,'INVALID_EVIDENCE_RECEIPT',true);
      return received; });
      put(received); deleteSave(intentKey); notice.value = '证据修订已保存，原文、原音与历史保留。'; return true;
      });
    } catch (e) {
      if (intent && current()) { if (commandUncertain(e)) pendingSaves.value = {...pendingSaves.value,[intentKey]:{...intent,unknown:true}}; }
      if (ticket === generation) error.value = e instanceof Error ? e.message : '证据保存未完成，输入保留。'; throw e;
    } finally { if (ticket === generation) busy.value = false; }
  }
  function deleteSave(intentKey:string) { pendingTicket++; const next = {...pendingSaves.value}; delete next[intentKey]; pendingSaves.value = next; }
  function deleteClassification(intentKey:string) { pendingTicket++; const next = {...pendingClassifications.value}; delete next[intentKey]; pendingClassifications.value = next; }
  async function classify(material:Material): Promise<void> {
    if (busy.value) return; guard(material); const ticket = generation, intentKey = key(material.id), actorId=owner!.id,role=owner!.role;
    pendingTicket++;const current=()=>ticket===generation&&actorId===owner?.id&&role===owner?.role&&classId===material.classId&&!deniedClasses.has(classId);
    busy.value = true; error.value = notice.value = '';
    try {
      await journal.withOwner({actorId,role,family:'evidence',resource:material.id},current,async session=>{
      let entry=await session.find('classify'); commandCurrent(current);
      let intent=entry?classifiedIntent(entry):undefined,bundle=bundles.value[material.id];
      if (entry && entry.status!=='prepared' || !entry && checking(material)) {
        bundle = await read(material);
        if (intent) { const job = bundle.jobs.find(j => j.sourceVersion === intent!.body.expectedSourceVersion && j.sourceHash === intent!.hash && !intent!.beforeIds.includes(j.id)
          && (!intent!.beforeJobId || j.retryOf === intent!.beforeJobId)); if (job && !['unknown','outcome_unknown'].includes(job.status)) { if(entry)await session.confirm(entry,bundle); deleteClassification(intentKey); } else pendingClassifications.value={...pendingClassifications.value,[intentKey]:intent}; }
        notice.value = pendingClassifications.value[intentKey] || bundle.status === 'unknown' ? '上次分类结果仍待核对，本次只读取状态。' : '已读取分类当前状态，本次未新发起处理。'; return;
      }
      if (!bundle || !bundle.available || !material.firstTranscript || !material.audioReady || !['idle','stale','failed'].includes(bundle.status)) throw Error('当前材料不能发起分类，请先刷新核对。');
      const source = await evidenceSource(material); if (ticket !== generation) throw stale();
      const retry = bundle.status === 'failed', job = latest(material,bundle);
      if (retry && (!allowsRetry(material,bundle) || job?.sourceHash !== source.sha256)) throw Error('当前失败任务不允许重试，请先核对来源。');
      if ((await session.list()).some(row=>row.slot==='classify'&&row.status==='confirmed'&&row.baseline&&typeof row.baseline==='object'&&'hash' in row.baseline&&row.baseline.hash===source.sha256&&'beforeJobId' in row.baseline&&row.baseline.beforeJobId===job?.id)) { notice.value='这次失败任务的重试已受理，请刷新核对；未重复提交。';return; }
      if(!entry){const operationId=crypto.randomUUID();entry=await session.prepare({slot:'classify',operationId,path:base(material)+'/classification',method:'POST',policy:'query-only',classId:material.classId,targetId:material.id,baseline:{hash:source.sha256,beforeIds:bundle.jobs.map(j=>j.id),...(job?{beforeJobId:job.id}:{})},body:{operationId,expectedSourceVersion:material.version,expectedRevision:bundle.revision,...(retry?{retry:true}:{})}});intent=classifiedIntent(entry);if(entry.operationId!==operationId)throw new ApiError('发现原分类请求仍待核对，未发起新处理。',0,'WRITE_PENDING',true);}
      if(intent!.hash!==source.sha256||intent!.body.expectedSourceVersion!==material.version||intent!.body.expectedRevision!==bundle.revision)throw new ApiError('原分类来源已变化，请先核对原请求。',0,'WRITE_PENDING',true);
      const original=intent!;pendingClassifications.value = {...pendingClassifications.value,[intentKey]:original};
      const received=await dispatchCommand(session,entry,(path,options)=>request(path,options),current,value=>{
      const received = parseEvidenceBundle(value,material.id);
      const receipt = latest(material,received);
      if (!receipt || receipt.sourceHash !== source.sha256 || original.beforeIds.includes(receipt.id) || original.beforeJobId && receipt.retryOf !== original.beforeJobId || ['unknown','outcome_unknown'].includes(receipt.status)) throw new ApiError('分类受理结果尚待核对，暂不重新提交。',0,'INVALID_EVIDENCE_RECEIPT',true);
      return received;});
      put(received);deleteClassification(intentKey); notice.value = '分类已受理，完成结果仍需核对。';
      });
    } catch(e) { if (ticket === generation) error.value = e instanceof Error ? e.message : '分类状态未取得。'; throw e; }
    finally { if (ticket === generation) busy.value = false; }
  }
  return {bundles,busy,error,notice,pendingSaves,pendingClassifications,configure,configureJournal,restorePending,deactivate,clear,clearClass,receive,read,save,classify,checking,allowsRetry,savePending,pendingSave,canWrite};
});
