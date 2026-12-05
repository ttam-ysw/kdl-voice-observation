<script setup lang="ts">
import { KdlButton, KdlChoice, KdlNativeSelect, KdlTextarea } from '../ui/index.ts';

import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import LocalTaskDialog from './LocalTaskDialog.vue';
import type { LocalPanelSelection, LocalGuidanceInput, OpportunityState } from '../local-panels.ts';
import type { LocalSnapshot } from '../local-contracts.ts';
import { guidanceCatalog } from '../../../fusion/guidance-catalog.mjs';
import { coverageLabels } from '../../../fusion/evidence-coverage.mjs';
import { opportunityFor, opportunityLabels } from '../../../fusion/observation-guidance.mjs';
import { recordNumber } from '../../../fusion/record-grammar.mjs';
import { runtimeKey } from '../runtime.ts';
import { transitionPage, type PageTransition } from '../ui/motion/page-transition.ts';
const props=defineProps<{selection:LocalPanelSelection}>(), emit=defineEmits<{close:[]}>(), runtime=inject(runtimeKey)!;
const state=shallowRef<LocalSnapshot>(props.selection.controller.snapshot()), dialog=ref<InstanceType<typeof LocalTaskDialog>>(), body=ref<HTMLElement>();
const subject=ref(state.value.subjects[0]?.id||''), filter=ref('all'), cellKey=ref(''), editing=ref(false), saving=ref(false), fault=ref('');
const focusDraft=ref([...state.value.guidanceState.focus]), opportunityStatus=ref<OpportunityState>('UNKNOWN'), opportunityReason=ref(''), sufficiencyReason=ref('');
let alive=true, off:(()=>void)|null=null, detail:{destroy():void}|null=null, overviewScroll=0;
let pageMotion:PageTransition|undefined;
const writable=computed(()=>state.value.role==='teacher'&&state.value.guidanceAvailable), cell=computed(()=>state.value.coverage.cells.find(c=>c.key===cellKey.value));
const selected=computed(()=>state.value.coverage.cells.filter(c=>c.subjectId===subject.value));
const cells=computed(()=>selected.value.filter(c=>filter.value==='all'||filter.value==='focus'&&state.value.guidanceState.focus.includes(c.code)||filter.value==='pending'&&(c.uncertain||c.needsReview)||c.state===filter.value&&!(c.state==='NO_RELATED_RECORD'&&c.uncertain)));
const phaseHistory=computed(()=>state.value.guidanceState.history.filter(h=>['phase','pause'].includes(h.type)).slice().reverse());
function drafts(){focusDraft.value=[...state.value.guidanceState.focus];const c=cell.value;if(c){const current=opportunityFor(state.value.guidanceState,c.subjectId,c.code);opportunityStatus.value=current.status;opportunityReason.value=current.reason;} }
function receive(next:LocalSnapshot){if(!alive||saving.value||editing.value)return;state.value=next;drafts();void nextTick(()=>dialog.value?.layout());}
async function navigate(key:string,animate=true){if(key&&!cellKey.value)overviewScroll=body.value?.scrollTop??0;const changed=key!==cellKey.value,update=async()=>{editing.value=false;fault.value='';state.value=props.selection.controller.snapshot();cellKey.value=key;drafts();sufficiencyReason.value='';await nextTick();if(body.value)body.value.scrollTop=key?0:overviewScroll;dialog.value?.layout();};if(animate&&changed){pageMotion?.cancel();const own=pageMotion=transitionPage(body.value,update,key?1:-1);await own.finished;if(pageMotion===own)pageMotion=undefined;}else await update();}
function changeFilter(){overviewScroll=0;void navigate('',false);}
async function save(command:LocalGuidanceInput){
  if(!alive||saving.value||!writable.value)return;saving.value=true;fault.value='';
  try{await props.selection.controller.updateGuidance({...command,expectedRevision:state.value.guidanceState.revision});if(alive){editing.value=false;state.value=props.selection.controller.snapshot();drafts();sufficiencyReason.value='';}}
  catch(e){if(alive){fault.value=e instanceof Error?e.message:'保存未完成，输入仍保留。';state.value={...state.value,guidanceState:props.selection.controller.snapshot().guidanceState};}}
  finally{if(alive){saving.value=false;await nextTick();dialog.value?.layout();}}
}
function saveFocus(){return save({type:'focus',codes:[...focusDraft.value]});}
function saveOpportunity(){const c=cell.value;if(c)return save({type:'opportunity',subjectId:c.subjectId,code:c.code,status:opportunityStatus.value,reason:opportunityReason.value,checkedRestrictions:[...c.restrictedBasis]});}
function sufficient(){const c=cell.value;if(c)return save({type:'sufficient',subjectId:c.subjectId,code:c.code,basis:[...c.basis],reason:sufficiencyReason.value});}
function clearSufficient(){const c=cell.value;if(c)return save({type:'clearSufficient',subjectId:c.subjectId,code:c.code});}
function openRecord(id:string,event:MouseEvent){if(!props.selection.controller.snapshot().records.some(r=>r.id===id)){receive(props.selection.controller.snapshot());return;}const button=event.currentTarget as HTMLElement, scroll=body.value?.scrollTop??0;detail?.destroy();detail=runtime.readLocal(props.selection.controller,id,button,dialog.value?.node??props.selection.host,()=>receive(props.selection.controller.snapshot()),()=>{detail=null;void nextTick(()=>{if(!alive)return;if(body.value)body.value.scrollTop=scroll;button.isConnected&&button.focus({preventScroll:true});});});}
function evidenceLabel(item:{confirmed:boolean;use:string;accepted:boolean}){return item.confirmed?'可评价 · 已确认':item.use==='context_only'?'仅保留情境关联':item.accepted?'已确认关联 · 暂不能评价':'候选关联 · 待复核';}
onMounted(()=>{off=props.selection.controller.subscribe(receive);});onBeforeUnmount(()=>{pageMotion?.cancel();alive=false;off?.();detail?.destroy();});
</script>
<template><LocalTaskDialog ref="dialog" :host="selection.host" :trigger="selection.trigger" title="观察回顾" test-id="coverage-dialog" close-test-id="coverage-close" bounded :classes="['fusion-bounded-review','fusion-coverage-dialog']" @close="emit('close')">
  <p v-if="fault" class="coverage-error" role="alert" data-testid="coverage-error">{{ fault }}</p>
  <div ref="body" class="fusion-review-body fusion-coverage-body" data-pilot-surface="local-review" :inert="saving" @input="editing=true" @toggle.capture="dialog?.layout()">
    <p v-if="!state.guidanceAvailable" class="fusion-caption">{{ state.guidanceError || '本机设置暂不可用，可以查看已有证据并继续原有记录。' }}</p><p v-if="!state.coverage.syncCurrent" class="fusion-caption">同步尚未完成，以下为当前已保存状态。</p>
    <template v-if="cell">
      <KdlButton class="coverage-back" data-testid="coverage-back" data-motion="press" @click="navigate('')">返回指标列表</KdlButton>
      <h3>{{ cell.subjectName }} · {{ cell.code }} {{ cell.name }}</h3><strong class="coverage-state" :data-coverage-state="cell.state">{{ cell.label }}</strong><p class="fusion-caption">相关原始记录 {{ cell.relatedCount }} 条 · 仅情境 {{ cell.contextCount }} 条</p><p class="fusion-caption">待确认可评价判断 {{ cell.candidateCount }} 项 · 已确认可评价判断 {{ cell.confirmedCount }} 项</p>
      <p v-if="!cell.supported" class="fusion-caption">本课规则尚未检查此指标，不能据此认定没有相关观察。</p><p v-if="cell.uncertain" class="fusion-caption">部分记录或同步状态尚待确认，覆盖可能继续更新。</p><p v-if="cell.staleSufficiency" class="coverage-warning" data-testid="coverage-stale">原充分依据已变化，充分标记已失效。请重新核对当前证据。</p>
      <div class="coverage-sources"><KdlButton v-for="item in cell.evidence" :key="item.id" class="coverage-row" :data-testid="'coverage-source-'+item.id" data-motion="press" @click="openRecord(item.recordId,$event)"><strong>{{ recordNumber(item.sequence) }} · {{ evidenceLabel(item) }}</strong><span>{{ item.quote }}</span><small>查看原文与复核 →</small></KdlButton></div><p v-if="!cell.evidence.length" class="fusion-caption">当前没有可显示的相关来源。</p>
      <details class="coverage-disclosure"><summary>观察机会 · {{ opportunityLabels[opportunityFor(state.guidanceState,cell.subjectId,cell.code).status] }}</summary><p class="fusion-caption">{{ guidanceCatalog.indicators.find(i=>i.id===cell!.code)?.reminderNote }}</p><p v-if="cell.restrictedBasis.length" class="fusion-caption">已有记录提示外因可能限制评价。请核对目前条件；未重新确认机会前，不催促补录。</p><p class="fusion-caption">“当前有机会”表示已核对该指标适用于本课，并且此对象现在有相应事件或活动可观察。</p><label class="coverage-field">此对象在当前阶段的机会<KdlNativeSelect v-model="opportunityStatus" data-testid="opportunity-status" @change="editing=true"><option v-for="(label,id) in opportunityLabels" :key="id" :value="id">{{ label }}</option></KdlNativeSelect></label><label class="coverage-field">适用条件与机会依据 / 暂不观察的原因<KdlTextarea v-model="opportunityReason" rows="2" maxlength="500" data-testid="opportunity-reason" /></label><KdlButton  data-testid="save-opportunity" data-motion="press" :disabled="!writable||!state.guidanceState.phase||state.ended||saving" @click="saveOpportunity">保存机会状态</KdlButton><p v-if="!state.guidanceState.phase" class="fusion-caption">请在录音页选择当前活动。</p></details>
      <details class="coverage-disclosure"><summary>本课证据充分判定</summary><p class="fusion-caption">范围：本课堂、此对象、此指标。条数不会自动决定充分，也不代表学生达标。</p><p v-if="cell.sufficiency" class="fusion-caption">此前确认理由：{{ cell.sufficiency.reason }}</p><label class="coverage-field">为何当前证据已足够支持本课判断<KdlTextarea v-model="sufficiencyReason" rows="2" maxlength="500" data-testid="sufficiency-reason" /></label><KdlButton  data-testid="confirm-sufficient" data-motion="press" :disabled="!writable||!cell.canConfirm||saving" @click="sufficient">确认本课证据充分</KdlButton><p v-if="!cell.canConfirm" class="fusion-caption">先在来源记录中确认可评价判断，并同步最新状态。情境关联不作为充分依据。</p><KdlButton v-if="cell.sufficiency"  data-testid="clear-sufficient" data-motion="press" :disabled="!writable||saving" @click="clearSufficient">取消充分标记</KdlButton></details>
    </template>
    <template v-else>
      <div class="coverage-selectors"><label class="coverage-field">观察对象<KdlNativeSelect v-model="subject" data-testid="coverage-subject" @change="changeFilter"><option v-for="s in state.subjects" :key="s.id" :value="s.id">{{ s.name }}</option></KdlNativeSelect></label><label class="coverage-field">查看范围<KdlNativeSelect v-model="filter" data-testid="coverage-filter" @change="changeFilter"><option value="all">全部指标</option><option value="focus">本课关注</option><option value="pending">待确认 / 待复核</option><option v-for="(label,key) in coverageLabels" :key="key" :value="key">{{ label }}</option></KdlNativeSelect></label></div>
      <div class="coverage-counts"><span v-for="(label,key) in coverageLabels" :key="key">{{ label }} {{ selected.filter(c=>c.state===key&&!(key==='NO_RELATED_RECORD'&&c.uncertain)).length }}</span></div><p class="fusion-caption">每项可追溯原文。相关记录、可评价证据和充分判定分别计算。</p>
      <KdlButton v-for="item in cells" :key="item.key" class="coverage-row" :data-testid="'coverage-cell-'+item.code" :data-coverage-state="item.state" data-motion="press" @click="navigate(item.key)"><strong>{{ item.code }} · {{ item.name }}</strong><span>{{ item.label }}</span><small>相关 {{ item.relatedCount }} 条 · 可评价 {{ item.confirmedCount }} 项{{ item.needsReview?' · 待复核':'' }}{{ item.staleSufficiency?' · 充分已失效':'' }}</small></KdlButton><p v-if="!cells.length" class="fusion-caption">此范围暂无指标。</p>
      <details class="coverage-disclosure"><summary>本课关注 · {{ state.guidanceState.focus.length?state.guidanceState.focus.length+'项':'全部指标' }}</summary><p class="fusion-caption">未选择时查看全部；关注项只影响提醒和筛选，已有证据一直保留。</p><div class="coverage-focus-options"><label v-for="indicator in guidanceCatalog.indicators" :key="indicator.id"><KdlChoice v-model="focusDraft" type="checkbox" :value="indicator.id" :data-testid="'guidance-focus-'+indicator.id" @change="editing=true" />{{ indicator.id }} {{ indicator.name }}</label></div><KdlButton  data-testid="guidance-focus-save" data-motion="press" :disabled="!writable||saving" @click="saveFocus">保存关注项</KdlButton></details>
      <details class="coverage-disclosure"><summary>阶段历史</summary><p v-for="(h,i) in phaseHistory" :key="i" class="fusion-caption">{{ new Date(h.at).toLocaleTimeString('zh-CN',{hour12:false}) }} · 第{{ h.round }}轮 · {{ guidanceCatalog.phases.find(p=>p.id===h.phase)?.name||'未选阶段' }}{{ h.type==='pause'?(h.detail.paused?' · 暂停提醒':' · 恢复提醒'):'' }}</p></details>
    </template><p class="fusion-caption">阶段、机会和充分标记保存在当前设备的本课中。</p>
  </div>
</LocalTaskDialog></template>
