import { ref, watch } from 'vue';
import { defineStore } from 'pinia';
import { ApiError, object, stale } from '../contracts.ts';
import { useClassroomStore } from './classroom.ts';
import { useMaterialsStore } from './materials.ts';
import { allowsInterviewRetry, baseInterviewOutline, canonicalInterview, derivedState, fullInterview, interviewPacket, interviewProfile } from '../interview-types.ts';
import type { BaseInterviewOutline, FullInterview, InterviewPacket, VoiceprintProfile } from '../interview-types.ts';
import { commandJournal } from '../services/command-journal.ts';
import type { CommandJournal, CommandEntry } from '../services/command-journal-types.ts';
import { commandActive, commandCurrent, commandObject, dispatchCommand } from '../services/persisted-commands.ts';
import { interviewSpeechResponse } from '../services/interview-iflytek.ts';
type Payload = Record<string, unknown> & { classId: string };
type Intent = { body: { schema: 'kdl.interview.v1'; operationId: string; action: string; payload: Payload }; confirmed: boolean; uncertain: boolean; binding?: string; beforeIds?: string[] };
const same = (a: unknown,b: unknown) => canonicalInterview(a) === canonicalInterview(b);
const uncertain = (e: unknown) => e instanceof ApiError ? e.uncertain : !(object(e) && typeof e.status === 'number' && e.status > 0 && e.status < 500);
const path = (classId: string,id?: string) => '/api/online/interviews?' + new URLSearchParams({ classId, ...(id ? { interviewId:id } : {}) });
const intentKey = (action: string,p: Payload) => canonicalInterview([p.classId,action,p.interviewId ?? '',p.turnId ?? '',p.profileId ?? '']);
export const useInterviewStore = defineStore('interview-tools', () => {
  const classId = ref(''), records = ref<FullInterview[]>([]), profiles = ref<VoiceprintProfile[]>([]), outline = ref<BaseInterviewOutline|null>(null), capabilities = ref<Record<string,boolean>>({}), loading = ref(false), busy = ref(false), error = ref(''), notice = ref(''), pendingCount = ref(0);
  const classes = useClassroomStore(), materials = useMaterialsStore(), pending = new Map<string,Intent>();
  let journal: CommandJournal = commandJournal;
  function configureJournal(commands: CommandJournal) { journal = commands; }
  let generation = 0, readTicket = 0, pendingTicket = 0;
  function clear(account = false) { generation++; readTicket++; classId.value = ''; records.value = []; profiles.value = []; outline.value = null; capabilities.value = {}; loading.value = busy.value = false; error.value = notice.value = ''; if (account) pending.clear(); pendingCount.value = pending.size; }
  function clearClass(id: string) { for (const [key,intent] of pending) if(intent.body.payload.classId===id)pending.delete(key);pendingTicket++;pendingCount.value=pending.size;if(classId.value===id)clear(); }
  watch([() => classes.member?.id,() => classes.member?.role],(next,old) => { if (next[0] !== old[0] || next[1] !== old[1]) clear(true); },{flush:'sync'});
  watch(() => materials.snapshot?.classroom.id,next => { if (classId.value && next !== classId.value) clear(); },{flush:'sync'});
  function enter(id: string) { if (classId.value !== id) { clear(); classId.value = id; } void restorePending().catch(()=>{}); }
  const current = (id: string,own: number,owner: string|undefined) => classId.value === id && generation === own && classes.member?.id === owner && materials.snapshot?.classroom.id === id;
  async function request(id: string,route: string,options: Parameters<typeof materials.detailRequest>[2] = {}) { const own = generation, owner = classes.member?.id; if (!current(id,own,owner)) throw stale(); const value=await materials.detailRequest(id,route,{...options,isCurrent:()=>current(id,own,owner) && (options?.isCurrent?.() ?? true)});if(!current(id,own,owner))throw stale();return value; }
  function replace(value: FullInterview) { const index = records.value.findIndex(row => row.id === value.id); if (index < 0) records.value.push(value); else records.value[index] = value; if (materials.snapshot?.classroom.id === value.classId) materials.snapshot.interviews = records.value; }
  function apply(packet: InterviewPacket) { records.value = packet.interviews; profiles.value = packet.profiles; outline.value = packet.outline; capabilities.value = packet.capabilities; if (materials.snapshot?.classroom.id === classId.value) materials.snapshot.interviews = records.value; settleDerived(); }
  function settleDerived() { for (const [key,intent] of pending) { const action = intent.body.action; if (action !== 'classify' && action !== 'followup') continue; const p = intent.body.payload, row = records.value.find(r => r.id === p.interviewId && r.classId === p.classId); if (!row) continue; const state = derivedState(row,action,typeof p.turnId === 'string' ? p.turnId : undefined),job=state.jobs.at(-1); if (state.binding === intent.binding && job && !intent.beforeIds?.includes(job.id) && !['unknown','outcome_unknown'].includes(job.status)) pending.delete(key);pendingTicket++; } pendingCount.value = pending.size; }
  async function refresh(id = classId.value) { enter(id); const own = ++readTicket; loading.value = true; error.value = ''; try { const packet = interviewPacket(await request(id,path(id)),id); if (own !== readTicket) throw stale(); apply(packet); return packet; } catch(e) { if (own === readTicket && !(e instanceof Error && e.name === 'AbortError')) error.value = e instanceof Error ? e.message : '访谈未读到，请刷新核对。'; throw e; } finally { if (own === readTicket) loading.value = false; } }
  async function detail(id: string) { const value = await request(classId.value,path(classId.value,id)); if (!object(value) || value.schema !== 'kdl.interview.v1') throw new ApiError('访谈详情来源无法核对。'); const row = fullInterview(value.interview,classId.value,id); replace(row); settleDerived(); return row; }
  function canWrite(row: FullInterview) { return classes.member?.id === row.authorId || classes.member?.role === 'admin'; }
  function isPending(action: string,p: Payload) { pendingCount.value; return pending.has(intentKey(action,p)); }
  function pendingPayload(action:string,p:Payload):Payload|null { if(p.classId!==classId.value)return null;const intent=pending.get(intentKey(action,p));return intent?JSON.parse(JSON.stringify(intent.body.payload)) as Payload:null; }
  function pendingConfirmed(action:string,p:Payload){return pending.get(intentKey(action,p))?.confirmed===true;}
  function preparedProfileId(identity:unknown):string|undefined { for(const intent of pending.values()){const p=intent.body.payload;if(intent.body.action==='voiceprint'&&p.classId===classId.value&&p.operation==='prepare'&&same(p.identity,identity)&&typeof p.profileId==='string')return p.profileId;}return undefined; }
  function fromEntry(entry: CommandEntry): Intent { const body=commandObject(entry); if(body.schema!=='kdl.interview.v1'||typeof body.action!=='string'||body.operationId!==entry.operationId||!object(body.payload)||body.payload.classId!==entry.classId)throw new ApiError('原访谈请求无法核对，原内容已保留。',0,'COMMAND_JOURNAL_INVALID',true); const baseline=object(entry.baseline)?entry.baseline:{};return {body:body as unknown as Intent['body'],confirmed:entry.status==='confirmed',uncertain:entry.status!=='prepared',...(typeof baseline.binding==='string'?{binding:baseline.binding}:{}),...(Array.isArray(baseline.beforeIds)?{beforeIds:baseline.beforeIds as string[]}: {})}; }
  async function restorePending(){const actor=classes.member?.id,id=classId.value,own=generation,ticket=++pendingTicket;if(!actor||!id)return;const rows=await journal.list(actor,'interview');if(own!==generation||ticket!==pendingTicket||actor!==classes.member?.id||id!==classId.value)return;for(const row of rows)if(commandActive(row)&&row.classId===id){const intent=fromEntry(row);pending.set(intentKey(intent.body.action,intent.body.payload),intent);}pendingCount.value=pending.size;}
  function deliveryOwner(p:Payload,actorId:string,role:string){return{actorId,role,family:'interview',resource:JSON.stringify([p.classId,p.interviewId??p.profileId??'base-outline']),...(typeof p.interviewId==='string'?{syncScope:JSON.stringify(['interviews',p.classId,actorId,p.interviewId])}: {})};}
  function versionState(intent: Intent, row: FullInterview|VoiceprintProfile|BaseInterviewOutline): 'same'|'saved'|'conflict' {
    const p = intent.body.payload, action = intent.body.action;
    if (action === 'voiceprint') { const profile = row as VoiceprintProfile, expected = Number(p.expectedVersion); if (profile.version === expected) return 'same'; return profile.version > expected && profile.history.some(h => h.operation === p.operation) && (p.identity === undefined || same(profile.identity,p.identity)) ? 'saved' : 'conflict'; }
    if (action === 'saveBaseOutline') { const value = row as BaseInterviewOutline; return value.version === p.expectedVersion ? 'same' : value.version > Number(p.expectedVersion) && same(value.questions,p.questions) ? 'saved' : 'conflict'; }
    const value = row as FullInterview, turn = value.turns.find(t => t.id === p.turnId);
    if (action === 'reviseTurn') return !turn ? 'conflict' : turn.version === p.expectedVersion ? 'same' : turn.version > Number(p.expectedVersion) && turn.effectiveText === p.text ? 'saved' : 'conflict';
    if (action === 'saveEvidence') return !turn ? 'conflict' : turn.evidence.revision === p.expectedEvidenceRevision && turn.version === p.expectedVersion && turn.identityVersion === p.expectedIdentityVersion ? 'same' : turn.evidence.revision > Number(p.expectedEvidenceRevision) && same(turn.evidence.current?.units,p.units) && turn.evidence.current?.source.version === p.expectedVersion && turn.evidence.current?.identityVersion === p.expectedIdentityVersion ? 'saved' : 'conflict';
    if (action === 'bindSpeaker') { const ids = p.turnIds as string[], versions = p.expectedIdentityVersions as Record<string,number>, turns=ids.map(id=>value.turns.find(t=>t.id===id)); if (turns.every(t=>t && t.identityVersion === versions[t.id])) return 'same'; return turns.every(t=>t && t.identityVersion > Number(versions[t.id]) && same(t.identity,p.identity)) ? 'saved' : 'conflict'; }
    if (action === 'saveOutline') return value.outlineRevision === p.expectedRevision ? 'same' : value.outlineRevision > Number(p.expectedRevision) && same(value.outline,p.questions) ? 'saved' : 'conflict';
    if (action === 'reviewSpeech') {
      const review=value.speechReview;
      if((review?.revision??0)===p.expectedRevision)return 'same';
      return review && review.revision===Number(p.expectedRevision)+1 && review.heard===p.heard && review.chunkId===p.chunkId && review.sha256===p.sha256 ? 'saved' : 'conflict';
    }
    if (action === 'deferSpeaker') return value.deferredSpeakerLabels.includes(String(p.speakerLabel)) ? 'saved' : 'same';
    return 'conflict';
  }
  async function readIntent(intent: Intent) { const p = intent.body.payload; if (intent.body.action === 'voiceprint' || intent.body.action === 'saveBaseOutline') { await refresh(p.classId); return intent.body.action === 'voiceprint' ? profiles.value.find(v=>v.id===p.profileId) ?? null : outline.value; } return detail(String(p.interviewId)); }
  function receipt(intent: Intent,value: unknown) { if (!object(value) || value.schema !== 'kdl.interview.v1') throw new ApiError('保存回执尚待核对。',0,'INVALID_INTERVIEW_RECEIPT',true); const p = intent.body.payload; if (intent.body.action === 'voiceprint') { const profile=interviewProfile(value.profile); if (profile.id !== p.profileId) throw new ApiError('声纹档案回执来源不一致。',0,'INVALID_PROFILE_RECEIPT',true); return profile; } if (intent.body.action === 'saveBaseOutline') return baseInterviewOutline(value.outline); return fullInterview(value.interview,p.classId,String(p.interviewId)); }
  async function perform(action: string,input: Payload, active: () => boolean = () => true): Promise<boolean> {
    if (busy.value) return false; const p=JSON.parse(JSON.stringify(input)) as Payload,key=intentKey(action,p),own=generation,actor=classes.member?.id,role=classes.member?.role;
    if(!actor||!role||p.classId!==classId.value)return false;
    pendingTicket++;const valid=()=>current(p.classId,own,actor)&&classes.member?.role===role&&active();
    busy.value=true;error.value=notice.value='';
    let intent=pending.get(key),done=false;
    try {
      if(!['reviseTurn','bindSpeaker','saveEvidence','saveOutline','saveBaseOutline','reviewSpeech','deferSpeaker','voiceprint'].includes(action))throw new ApiError('这项采集操作由原录音服务负责，未重复发送。',0,'COMMAND_OWNER_REQUIRED');
      return await journal.withOwner(deliveryOwner(p,actor,role),valid,async session=>{
      let entry=await session.find(key)??(await session.list()).find(row=>row.status==='confirmed'&&fromEntry(row).body.action===action&&same(fromEntry(row).body.payload,p))??null;commandCurrent(valid);
      if(entry){intent=fromEntry(entry);pending.set(key,intent);pendingTicket++;pendingCount.value=pending.size;}
      if (intent) {
        const latest=await readIntent(intent), state=latest ? versionState(intent,latest) : intent.body.action === 'voiceprint' && intent.body.payload.expectedVersion === 0 ? 'same' : 'conflict';
        commandCurrent(valid);
        if (state === 'saved') { if(entry&&entry.status!=='confirmed')await session.confirm(entry,latest);done=true;intent.confirmed=true;await refresh(p.classId);pending.delete(key);pendingTicket++;pendingCount.value=pending.size; const identical=same(intent.body.payload,p);notice.value=identical?'上次修改已核对，未重复提交。':'上次修改已核对，当前输入保留；再次保存提交本次修改。';return identical; }
        if (intent.confirmed) throw new ApiError('修改已经确认，当前读取尚未更新；不会重复提交，请稍后刷新。',0,'SAVED_NEEDS_REFRESH');
        if (state === 'conflict') throw new ApiError('资料已有其他修改，当前输入与原请求仍保留，请先核对版本。',409,'ONLINE_INTERVIEW_CONFLICT');
        if (!same(intent.body.payload,p)) throw new ApiError('上次结果仍待核对，原请求已保留。请先核对原修改，再提交新的内容。');
      }
      if(!entry){const operationId=crypto.randomUUID();entry=await session.prepare({slot:key,operationId,path:'/api/online/interviews',method:'POST',policy:'replay',classId:p.classId,...(typeof p.interviewId==='string'?{targetId:p.interviewId}:typeof p.profileId==='string'?{targetId:p.profileId}:{}),body:{schema:'kdl.interview.v1',operationId,action,payload:p}});intent=fromEntry(entry);pending.set(key,intent);pendingTicket++;pendingCount.value=pending.size;if(entry.operationId!==operationId)throw new ApiError('发现原访谈请求仍待核对，未提交新内容。',0,'WRITE_PENDING',true);}
      const original=intent!;
      await dispatchCommand(session,entry,(path,options)=>request(p.classId,path,options),valid,value=>{const saved=receipt(original,value);if (versionState(original,saved) !== 'saved') throw new ApiError('保存版本回执尚待核对，请保留输入。',0,'INVALID_INTERVIEW_RECEIPT',true);return value;});
      original.confirmed=done=true;await refresh(p.classId);pending.delete(key);pendingTicket++;pendingCount.value=pending.size;notice.value='修改已保存，原音、首次文字和历史仍保留。';return true;
      });
    } catch(e) { if (intent && !done && !intent.confirmed && !uncertain(e) && !intent.uncertain) { pending.delete(key);pendingTicket++; } else if(intent)intent.uncertain=true; pendingCount.value=pending.size;if(own===generation && !(e instanceof Error && e.name==='AbortError'))error.value=done?'修改已确认，资料刷新未完成；请刷新核对，不会重复提交。':e instanceof Error?e.message:'保存尚未确认。';return false; }
    finally { if(own===generation)busy.value=false; }
  }
  async function retry(action:'followup'|'classify',id:string,turnId?:string) {
    if(busy.value)return;const p:Payload={classId:classId.value,interviewId:id,...(turnId?{turnId}:{}),retry:true},key=intentKey(action,p),own=generation,actor=classes.member?.id,role=classes.member?.role;if(!actor||!role)return;pendingTicket++;const valid=()=>current(p.classId,own,actor)&&classes.member?.role===role;busy.value=true;error.value=notice.value='';let intent:Intent|undefined;
    try { await journal.withOwner(deliveryOwner(p,actor,role),valid,async session=>{
      let entry=await session.find(key);const row=await detail(id);commandCurrent(valid);
      if(entry&&entry.status!=='prepared'){intent=fromEntry(entry);pending.set(key,intent);pendingTicket++;pendingCount.value=pending.size;const received=derivedState(row,action,turnId),job=received.jobs.find(j=>j.binding===intent!.binding&&!intent!.beforeIds?.includes(j.id));if(job&&!['unknown','outcome_unknown'].includes(job.status)){await session.confirm(entry,row);pending.delete(key);pendingTicket++;pendingCount.value=pending.size;}notice.value='只核对上次处理状态，没有重新提交。';return;}
      if(!canWrite(row)||!allowsInterviewRetry(row,action,turnId))throw new ApiError('只有当前来源允许的失败任务可以手动重试。');
      const state=derivedState(row,action,turnId),failed=state.jobs.at(-1);
      if((await session.list()).some(item=>item.status==='confirmed'&&item.slot===key&&object(item.baseline)&&item.baseline.binding===state.binding&&item.baseline.beforeJobId===failed?.id)){notice.value='本次失败任务的重试已受理，未重复提交。';return;}
      if(!entry){const operationId=crypto.randomUUID();entry=await session.prepare({slot:key,operationId,path:'/api/online/interviews',method:'POST',policy:'query-only',classId:p.classId,targetId:id,baseline:{binding:state.binding,beforeIds:state.jobs.map(j=>j.id),beforeJobId:failed?.id},body:{schema:'kdl.interview.v1',operationId,action,payload:p}});if(entry.operationId!==operationId)throw new ApiError('发现原处理请求仍待核对，未提交新处理。',0,'WRITE_PENDING',true);}
      intent=fromEntry(entry);if(intent.binding!==state.binding||!same(intent.body.payload,p))throw new ApiError('原处理来源已变化，只能核对原请求。',0,'WRITE_PENDING',true);pending.set(key,intent);pendingTicket++;pendingCount.value=pending.size;
      const original=intent;
      const result=await dispatchCommand(session,entry,(path,options)=>request(p.classId,path,options),valid,value=>{const received=receipt(original,value) as FullInterview,state=derivedState(received,action,turnId),job=state.jobs.at(-1);if(state.binding!==original.binding||!job||original.beforeIds?.includes(job.id)||['unknown','outcome_unknown'].includes(job.status))throw new ApiError('处理受理状态尚待核对，只刷新，不重新提交。',0,'DERIVED_RECEIPT_UNKNOWN',true);return received;});
      original.confirmed=true;replace(result);await refresh();notice.value='已提交一次处理，请刷新查看结果。'; });
    }catch(e){if(intent&&!intent.confirmed&&!uncertain(e)){pending.delete(key);pendingTicket++;}else if(intent)intent.uncertain=true;pendingCount.value=pending.size;if(own===generation&&!(e instanceof Error&&e.name==='AbortError'))error.value=e instanceof Error?e.message:'处理状态待核对。';}finally{if(own===generation)busy.value=false;}
  }
  async function audio(interviewId:string,chunkId:string){const value=await request(classId.value,'/api/online/interviews/audio?'+new URLSearchParams({classId:classId.value,interviewId,chunkId}),{binary:true});if(!(value instanceof Uint8Array))throw new ApiError('原音读取结果无法核对。');return value;}
  function settledSpeech(operation:unknown,entry:CommandEntry){
    if(!object(operation)||operation.id!==entry.operationId)return false;
    if(operation.state==='completed')return true;
    const resolution=operation.resolution;
    return operation.state==='unknown' && object(entry.body) && entry.body.action==='remove'
      && object(resolution) && resolution.originalOperationId===entry.operationId && resolution.reason==='target_absent'
      && typeof resolution.operationId==='string' && typeof resolution.at==='string' && Number.isFinite(Date.parse(resolution.at));
  }
  async function speech(action:'register'|'recognize'|'remove'|'recover',interviewId:string,payload:Record<string,unknown>={}) {
    if(busy.value)return false;const id=classId.value,actor=classes.member?.id,role=classes.member?.role,own=generation;
    if(!actor||!role||!id)return false;
    const usable=profiles.value.filter(p=>p.state==='registered'&&p.providerRegistered);
    if(action==='recognize' && usable.length && usable.every(p=>p.registrationReadyAfter && Date.parse(p.registrationReadyAfter)>Date.now())){error.value='';notice.value='声纹已登记，仍在等待服务生效；可继续访谈或手动确认姓名。';return false;}
    const valid=()=>current(id,own,actor)&&classes.member?.role===role;
    busy.value=true;error.value=notice.value='';
    try {
      return await journal.withOwner({actorId:actor,role,family:'interview-speech',resource:JSON.stringify([id,interviewId]),syncScope:JSON.stringify(['interviews',id,actor,interviewId])},valid,async owner=>{
        const profileVersion=typeof payload.profileId==='string'?profiles.value.find(row=>row.id===payload.profileId)?.version:null;
        const turns=records.value.find(row=>row.id===interviewId)?.turns.filter(row=>Array.isArray(payload.turnIds)&&payload.turnIds.includes(row.id)).map(row=>[row.id,row.version,row.identityVersion,row.source.sha256]);
        const binding=action==='recognize'?[turns,profiles.value.map(row=>[row.id,row.version,row.state,!row.registrationReadyAfter||Date.parse(row.registrationReadyAfter)<=Date.now()])]:profileVersion;
        const slot=canonicalInterview([action,interviewId,payload,binding]);
        const all=await owner.list();
        if(action==='recover') {
          const original=all.filter(row=>object(row.body)&&row.body.profileId===payload.profileId).at(-1);
          if(!original){await refresh(id);notice.value='已刷新档案；本机没有原请求记录，请回原设备核对处理结果。';return false;}
          const result=interviewSpeechResponse(await request(id,'/api/online/interviews/speech',{method:'POST',body:{schema:'kdl.interview.speech.v1',action:'recover',classId:id,interviewId,operationId:original.operationId,profileId:payload.profileId}}));
          commandCurrent(valid);if(result.interview)replace(fullInterview(result.interview,id,interviewId));
          if(settledSpeech(result.operation,original))await owner.confirm(original,result);
          await refresh(id);notice.value=typeof result.notice==='string'?result.notice:'已核对原状态，未重新登记或识别。';return true;
        }
        const pending=all.find(row=>row.status!=='confirmed'&&row.status!=='rejected'&&object(row.body)&&row.body.action===action&&row.body.interviewId===interviewId&&canonicalInterview(Object.fromEntries(Object.entries(row.body).filter(([key])=>!['schema','action','classId','interviewId','operationId'].includes(key))))===canonicalInterview(payload));
        let entry=pending??await owner.find(slot)??all.find(row=>row.slot===slot&&row.status==='confirmed')??null;
        if(entry) {
          const result=interviewSpeechResponse(await request(id,'/api/online/interviews/speech',{method:'POST',body:{schema:'kdl.interview.speech.v1',action:'recover',classId:id,interviewId,operationId:entry.operationId,...(typeof payload.profileId==='string'?{profileId:payload.profileId}:{})}}));
          commandCurrent(valid);if(result.interview)replace(fullInterview(result.interview,id,interviewId));
          if(settledSpeech(result.operation,entry))await owner.confirm(entry,result);
          await refresh(id);notice.value=typeof result.notice==='string'?result.notice:'已核对原处理，未重复提交。';return entry.status==='confirmed'||settledSpeech(result.operation,entry);
        }
        const operationId=crypto.randomUUID();
        entry=await owner.prepare({slot,operationId,path:'/api/online/interviews/speech',method:'POST',policy:'query-only',classId:id,targetId:interviewId,
          body:{schema:'kdl.interview.speech.v1',action,classId:id,interviewId,operationId,...structuredClone(payload)}});
        const result=await dispatchCommand(owner,entry,(path,options)=>request(id,path,options),valid,value=>{
          const response=interviewSpeechResponse(value);
          if(!object(response.operation)||response.operation.state!=='completed')throw new ApiError('处理结果尚待核对，请保留原请求。',0,'INTERVIEW_SPEECH_UNKNOWN',true);
          return response;
        });
        if(result.interview)replace(fullInterview(result.interview,id,interviewId));
        await refresh(id);notice.value=typeof result.notice==='string'?result.notice:action==='register'?'声纹处理已保存。':action==='recognize'?'识别结果已更新。':'声纹删除结果已保存。';return true;
      });
    }catch(e){if(valid())error.value=e instanceof Error?e.message:'声纹处理尚待核对。';return false;}
    finally{if(own===generation)busy.value=false;}
  }
  return {classId,records,profiles,outline,capabilities,loading,busy,error,notice,pendingCount,configureJournal,restorePending,enter,clear,clearClass,refresh,detail,canWrite,isPending,pendingPayload,pendingConfirmed,preparedProfileId,perform,retry,audio,speech};
});
