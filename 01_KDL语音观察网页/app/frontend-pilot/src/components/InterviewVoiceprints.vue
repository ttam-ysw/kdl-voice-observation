<script setup lang="ts">
import { KdlBackButton, KdlButton, KdlChoice, KdlField, KdlNativeSelect } from '../ui/index.ts';

import { computed,ref,watch,onMounted,onUnmounted } from 'vue';
import InterviewAudio from './InterviewAudio.vue';
import type { Classroom,Member } from '../contracts.ts';
import { identityValue,parseIdentity } from '../interview-types.ts';
import type { VoiceprintProfile, InterviewTurn } from '../interview-types.ts';
import { useInterviewStore } from '../stores/interviews.ts';
import { useClassroomStore } from '../stores/classroom.ts';
const props=defineProps<{classroom:Classroom;member:Member;interviewId?:string}>(),emit=defineEmits<{back:[]}>(),store=useInterviewStore(),classes=useClassroomStore();
const section=ref('profiles'),page=ref(0),face=ref('state'),identity=ref(''),corrections=ref<Record<string,string>>({}),confirm=ref(''),prepared=new Map<string,string>();
const clock=ref(Date.now());let timer:ReturnType<typeof setInterval>|undefined;
onMounted(()=>{timer=setInterval(()=>{clock.value=Date.now();},1000);});
onUnmounted(()=>clearInterval(timer));
const waitingSeconds=computed(()=>profile.value?.state==='registered' && profile.value.registrationReadyAfter
  ? Math.max(0,Math.ceil((Date.parse(profile.value.registrationReadyAfter)-clock.value)/1000)) : 0);
const profile=computed(()=>store.profiles[Math.min(page.value,Math.max(0,store.profiles.length-1))]),choices=computed(()=>[{value:'member:'+props.member.id,label:'观察员自己：'+classes.memberName(props.member.id)},...props.classroom.members.filter(m=>m.memberId!==props.member.id).map(m=>({value:'member:'+m.memberId,label:'同课观察员：'+classes.memberName(m.memberId)})),...props.classroom.students.map(s=>({value:'student:'+s.id,label:s.number+'号 '+s.name}))]);
function name(p:VoiceprintProfile){const value=p.identity;return value.kind==='unrelated'?'无关人员':value.kind==='student'?props.classroom.students.find(s=>s.id===value.id)?.name??value.id:classes.memberName(value.id);}
const sampleInterviewId=ref(props.interviewId??''),sampleIds=ref<string[]>([]),cleanSample=ref(false);
const sampleInterview=computed(()=>store.records.find(row=>row.id===sampleInterviewId.value)), sampleTurns=computed(()=>sampleInterview.value?.turns.filter(turn=>turn.audio&&turn.identity&&profile.value&&identityValue(turn.identity)===identityValue(profile.value.identity))??[]);
const selectedTurns=computed(()=>sampleTurns.value.filter(turn=>sampleIds.value.includes(turn.id)));
const heard=ref<string[]>([]), checked=ref<string[]>([]);
function binding(t:InterviewTurn){
  const chunks=t.chunkIds.map(id=>({id,sha256:sampleInterview.value?.chunks.find(c=>c.id===id && c.audioReady)?.sha256}));
  return {identityVersion:t.identityVersion,audio:t.audio ? {...t.audio} : null,chunks};
}
function sampleKey(t:InterviewTurn){return JSON.stringify([sampleInterviewId.value,profile.value?.id,t.id,binding(t)]);}
function ambiguous(t:InterviewTurn){
  const q=t.quality;
  return !!q && q.effectiveVoiceMs>0 && q.clear!==false && q.overlap!==true && q.stable!==false
    && !(q.clear===true && q.overlap===false && q.stable===true);
}
function blocked(t:InterviewTurn){
  return t.quality?.clear===false || t.quality?.overlap===true || t.quality?.stable===false
    || !!sampleInterview.value?.turns.some(other=>other.id!==t.id && other.audio && t.audio
      && other.audio.startMs<t.audio.endMs && other.audio.endMs>t.audio.startMs);
}
function heardTurn(t:InterviewTurn){const key=sampleKey(t);if(!heard.value.includes(key))heard.value.push(key);}
const unready=computed(()=>selectedTurns.value.some(t=>blocked(t) || ambiguous(t) && !checked.value.includes(sampleKey(t))
  || selectedTurns.value.length>1 && !(t.quality && t.quality.effectiveVoiceMs>0)));
const gaps=computed(()=>{
  const turns=selectedTurns.value.slice().sort((a,b)=>a.audio!.startMs-b.audio!.startMs);
  return turns.some((t,i)=>i>0 && turns[i-1]!.audio!.endMs!==t.audio!.startMs);
});
const sampleSeconds=computed(()=>selectedTurns.value.reduce((total,turn)=>total+(selectedTurns.value.length>1 || turn.quality ?
  (turn.quality?.effectiveVoiceMs??0) : turn.audio!.endMs-turn.audio!.startMs)/1000,0));
const sampleAudioSeconds=computed(()=>selectedTurns.value.reduce((n,t)=>n+(t.audio!.endMs-t.audio!.startMs)/1000,0));
const measuredSamples=computed(()=>selectedTurns.value.length>0 && selectedTurns.value.every(t=>t.quality));
// Truncate at display precision so a value below ten never displays as ten.
const secondsLabel=(seconds:number)=>(Math.floor(seconds*100)/100).toFixed(2);
function suggestSample(){
  const clean=sampleTurns.value.filter(t=>t.quality?.clear===true && t.quality.stable===true && t.quality.overlap===false
    && t.history.some(h=>h.action==='bindSpeaker' && h.identityVersion===t.identityVersion-1))
    .sort((a,b)=>a.audio!.startMs-b.audio!.startMs);
  const continuous=clean.find(t=>t.quality!.effectiveVoiceMs>=10000 && t.audio!.endMs-t.audio!.startMs<=60000);
  cleanSample.value=false;
  if(continuous){sampleIds.value=[continuous.id];return;}
  let end=-1, total=0,duration=0;const ids:string[]=[];
  for(const t of clean){
    const length=t.audio!.endMs-t.audio!.startMs;
    if(t.audio!.startMs<end || duration+length>60000)continue;
    ids.push(t.id);total+=t.quality!.effectiveVoiceMs;duration+=length;end=t.audio!.endMs;
    if(total>=10000)break;
  }
  sampleIds.value=ids;
}
watch([sampleInterviewId,()=>profile.value?.id],()=>{sampleIds.value=[];cleanSample.value=false;heard.value=[];checked.value=[];});
async function registerSample(){if(!profile.value||!sampleInterview.value||!cleanSample.value||unready.value)return;
  const reviewedSamples=Object.fromEntries(selectedTurns.value.filter(t=>ambiguous(t)).map(t=>[t.id,binding(t)]));
  if(await store.speech('register',sampleInterview.value.id,{profileId:profile.value.id,turnIds:[...sampleIds.value],confirmedClean:true,...(Object.keys(reviewedSamples).length?{reviewedSamples}:{})}))face.value='state';}
function cloudPending(p:VoiceprintProfile){return ['pending','unknown','delete_pending'].includes(p.cloudState??'')||['registration_unknown','delete_pending','unknown'].includes(p.state)||p.state==='awaiting_provider'&&!!p.references?.length;}
function cloudKnown(p:VoiceprintProfile){return p.providerRegistered||!!p.references?.length||!!p.cloudState&&p.cloudState!=='deleted'||cloudPending(p);}
async function reconcile(p:VoiceprintProfile){const source=sampleInterviewId.value||props.interviewId||store.records[0]?.id;if(source)await store.speech('recover',source,{profileId:p.id});}
const labels:Record<string,string>={awaiting_provider:'待登记',registration_unknown:'登记结果待核对',delete_pending:'删除结果待核对',registered:'已登记',active:'已登记',unknown:'登记结果待核对',failed:'登记失败',awaiting_recollection:'已停用，待重新采集',disabled:'已停用',deleted:'已删除档案'};
async function prepare(){const person=parseIdentity(identity.value);if(!person||person.kind==='unrelated'){store.error='请选择具体观察员或学生。';return;}if(!prepared.has(identity.value))prepared.set(identity.value,store.preparedProfileId(person)??crypto.randomUUID());if(await store.perform('voiceprint',{classId:props.classroom.id,profileId:prepared.get(identity.value),expectedVersion:0,operation:'prepare',identity:person})){prepared.delete(identity.value);section.value='profiles';}}
async function change(operation:string,p:VoiceprintProfile){if(cloudPending(p)&&!['delete','recollect'].includes(operation)){await reconcile(p);return;}if(p.state==='delete_pending'){await reconcile(p);return;}if(operation==='delete'&&confirm.value!==p.id){confirm.value=p.id;return;}if(['delete','recollect'].includes(operation)&&cloudKnown(p)){const source=props.interviewId??store.records[0]?.id;if(!source){store.error='请先打开可访问的访谈后核对声纹。';return;}await store.speech('remove',source,{profileId:p.id,...(operation==='recollect'?{retainProfile:true}:{})});confirm.value='';return;}const person=operation==='identity'?parseIdentity(corrections.value[p.id]??identityValue(p.identity)):undefined;if(operation==='identity'&&(!person||person.kind==='unrelated')){store.error='请选择具体人员。';return;}await store.perform('voiceprint',{classId:props.classroom.id,profileId:p.id,expectedVersion:p.version,operation,...(person?{identity:person}:{})});confirm.value='';}
</script>
<template><section data-pilot-surface="interview-voiceprints" class="pilot-interview-page" data-testid="pilot-interview-voiceprints"><header><KdlBackButton  label="返回访谈列表" data-testid="online-interview-back" @click="emit('back')"></KdlBackButton><h3>团队声纹档案</h3></header><nav class="online-task-tabs"><KdlButton tone="blue"  :aria-pressed="section==='profiles'" @click="section='profiles'">已有档案</KdlButton><KdlButton  :aria-pressed="section==='new'" @click="section='new'">新增档案</KdlButton></nav><div v-if="section==='new'" class="pilot-scroll"><p v-if="!store.capabilities.voiceprintRegistration" class="online-caption">声纹服务未启用，可先保存待登记档案。</p><KdlField >准备登记的团队成员<KdlNativeSelect v-model="identity" data-testid="online-voiceprint-new-identity"><option value="">请选择具体人员</option><option v-for="c in choices" :key="c.value" :value="c.value">{{c.label}}</option></KdlNativeSelect></KdlField><KdlButton tone="red"  :disabled="store.busy||!identity" data-testid="online-voiceprint-prepare" @click="prepare">保存待登记档案</KdlButton></div><template v-else-if="profile"><h4>{{name(profile)}} · 档案版本{{profile.version}}</h4><nav class="online-task-tabs"><KdlButton v-for="item in [['state','状态'],['sample','登记样本'],['actions','启停'],['identity','身份'],['history','历史']]" :key="item[0]"  :aria-pressed="face===item[0]" @click="face=item[0]!">{{item[1]}}</KdlButton></nav><div class="pilot-scroll"><template v-if="face==='state'"><p class="online-caption">{{waitingSeconds>0?'已登记，等待生效':labels[profile.state]||'登记状态待核对'}} · {{cloudPending(profile)?'云端结果待核对':profile.cleanupReview?'已核对云端不存在':profile.providerRegistered?'云端已登记':'尚未在云端登记'}}</p><p v-if="profile.state==='registered' && profile.registrationReadyAfter" class="online-caption" data-testid="voiceprint-readiness">{{waitingSeconds>0?'初始等待还剩 '+waitingSeconds+' 秒。可继续访谈或手动确认姓名。':'初始等待已结束，可尝试识别；仍以服务返回结果为准。'}}</p><p v-if="profile.cleanupReview" class="online-caption" data-testid="voiceprint-cleanup-review">{{new Date(profile.cleanupReview.at).toLocaleString('zh-CN')}} 核对：云端已明确报告该声纹不存在。原删除回执仍保留为未知。</p><KdlButton v-if="cloudPending(profile)" :disabled="store.busy" @click="reconcile(profile)">核对原请求</KdlButton><KdlButton tone="red" v-if="profile.state!=='deleted'"  :disabled="store.busy" :data-testid="'online-voiceprint-delete-'+profile.id" @click="change('delete',profile)">{{confirm===profile.id?'确认删除档案（保留原始访谈）':'删除声纹档案'}}</KdlButton></template><template v-else-if="face==='sample'"><KdlField>样本访谈<KdlNativeSelect v-model="sampleInterviewId" :disabled="store.busy" data-testid="voiceprint-sample-interview"><option value="">选择已保存访谈</option><option v-for="item in store.records" :key="item.id" :value="item.id">{{new Date(item.createdAt).toLocaleString('zh-CN')}} · {{item.turns.length}}段</option></KdlNativeSelect></KdlField><template v-if="sampleInterview"><article v-for="turn in sampleTurns" :key="sampleKey(turn)" class="voiceprint-sample"><label><KdlChoice v-model="sampleIds" type="checkbox" :value="turn.id" :disabled="store.busy||blocked(turn)||ambiguous(turn)&&!checked.includes(sampleKey(turn))"/>{{turn.effectiveText}}</label><InterviewAudio :interview="sampleInterview" :range="turn.audio" :exact="ambiguous(turn)" :source-ids="ambiguous(turn)?turn.chunkIds:undefined" @fully-played="heardTurn(turn)"/>
<p v-if="blocked(turn)" class="online-caption">这段声音有冲突或质量不足，请另选一句。</p>
<template v-else-if="ambiguous(turn)"><p class="online-caption">这句有人声。请完整回听，听到别人插话就跳过。</p>
<label><KdlChoice v-model="checked" type="checkbox" :value="sampleKey(turn)" :disabled="store.busy||!heard.includes(sampleKey(turn))"/>我确认这句只有{{name(profile)}}清晰讲话</label></template></article><p v-if="!sampleTurns.length">先确认本人的发言身份和原音范围。</p></template><KdlButton v-if="sampleInterview" size="sm" @click="suggestSample">选取合格的本人样本</KdlButton>
<p v-if="gaps && !store.capabilities.stitchedRegistration">当前未启用间隔片段拼接登记，可先保留本场姓名和原音。</p><p data-testid="voiceprint-sample-duration"><template v-if="measuredSamples">已选录音 {{secondsLabel(sampleAudioSeconds)}} 秒；估算有效人声 {{secondsLabel(sampleSeconds)}} 秒（至少10秒有效人声）</template><template v-else>已选样本 {{secondsLabel(sampleSeconds)}} 秒（至少10秒）</template></p><label class="voiceprint-clean"><KdlChoice v-model="cleanSample" type="checkbox" :disabled="store.busy" data-testid="voiceprint-confirm-clean"/>已回听，确认是本人清晰、无重叠的单人发言</label><KdlButton tone="red" :disabled="store.busy||unready||gaps&&!store.capabilities.stitchedRegistration||!cleanSample||!sampleIds.length||sampleSeconds<10||!['awaiting_provider','awaiting_recollection'].includes(profile.state)||cloudPending(profile)" data-testid="voiceprint-register-sample" @click="registerSample">登记所选声纹</KdlButton></template><template v-else-if="face==='actions'"><KdlButton v-if="cloudPending(profile)" :disabled="store.busy" @click="reconcile(profile)">核对原请求</KdlButton><p v-if="profile.state==='deleted'" class="online-caption">此档案已删除，原始访谈仍保留；已删除档案无法启用。</p><template v-else-if="!cloudPending(profile)"><KdlButton v-if="profile.state!=='disabled'"  :disabled="store.busy" :data-testid="'online-voiceprint-disable-'+profile.id" @click="change('disable',profile)">停用</KdlButton><KdlButton v-if="['disabled','awaiting_recollection'].includes(profile.state)"  :disabled="store.busy" :data-testid="'online-voiceprint-enable-'+profile.id" @click="change('enable',profile)">重新启用待登记档案</KdlButton><KdlButton tone="blue"  :disabled="store.busy" :data-testid="'online-voiceprint-recollect-'+profile.id" @click="change('recollect',profile)">停用并重新采集</KdlButton></template></template><template v-else-if="face==='identity'"><p v-if="profile.state==='deleted'" class="online-caption">此档案已删除，无法修改。</p><template v-else-if="!cloudPending(profile)"><KdlField >修正登记身份<KdlNativeSelect :value="corrections[profile.id]??identityValue(profile.identity)" :data-testid="'online-voiceprint-identity-'+profile.id" @change="corrections[profile.id]=($event.target as HTMLSelectElement).value"><option v-for="c in choices" :key="c.value" :value="c.value">{{c.label}}</option></KdlNativeSelect></KdlField><KdlButton tone="red"  :disabled="store.busy" :data-testid="'online-voiceprint-correct-'+profile.id" @click="change('identity',profile)">保存档案身份修正</KdlButton><p class="online-caption">只更新团队档案，历史访谈仍保留当时归属。</p></template></template><template v-else><article v-for="(history,index) in profile.history" :key="index"><p class="online-caption">{{history.operation==='reconcileRemoval'?'系统核对':classes.memberName(history.actor)}} · {{new Date(history.at).toLocaleString('zh-CN')}} · {{({prepare:'准备登记',identity:'修正身份',disable:'停用',enable:'重新启用',recollect:'停用并重新采集',delete:'删除档案',reconcileRemoval:'核对云端声纹不存在'} as Record<string,string>)[history.operation]||history.operation}}</p></article><p v-if="!profile.history.length" class="online-caption">暂无操作记录。</p></template></div><footer class="online-actions"><KdlButton  :disabled="page===0" @click="page--;face='state';confirm=''">上一份</KdlButton><span>{{page+1}} / {{store.profiles.length}}</span><KdlButton  :disabled="page+1>=store.profiles.length" @click="page++;face='state';confirm=''">下一份</KdlButton></footer></template><p v-else class="online-caption">暂无团队声纹档案，可在新增档案中保存待登记信息。</p></section></template>
<style scoped>.pilot-interview-page{display:flex;flex:1;min-height:0;flex-direction:column;gap:8px;overflow:hidden}header{display:flex;align-items:center;gap:8px}h3,h4{margin:0;font-size:15px}footer{display:flex;align-items:center;gap:8px}footer button{flex:1}.online-task-tabs,header,h4,footer{flex:none}.voiceprint-sample{padding:12px 0;border-bottom:1px solid #e4e9e6}.voiceprint-sample label,.voiceprint-clean{display:flex;align-items:flex-start;gap:8px;line-height:1.6}.voiceprint-clean{margin:12px 0}</style>
