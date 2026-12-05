<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import ObservationContext from './ObservationContext.vue';
import ObservationTodos from './ObservationTodos.vue';
import type { ObservationPlayer } from './ObservationPlayers.vue';
import { createObservationTodoModel } from '../services/observation-todos.ts';
import TaskDialog from './TaskDialog.vue';
import { KdlButton, KdlNotice } from '../ui/index.ts';
import type { LocalController, LocalCueCommand, LocalCueTask, LocalSnapshot } from '../local-contracts.ts';
const props=defineProps<{controller:LocalController;snapshot:LocalSnapshot;cards:readonly ObservationPlayer[];locked:boolean}>();
const emit=defineEmits<{lock:[value:boolean];interview:[trigger:HTMLElement];review:[id:string,trigger:HTMLElement]}>();
const saving=ref(false),fault=ref(''),phaseMenu=ref(false),shown=shallowRef<LocalCueTask|null>(null),trigger=ref<HTMLElement>();
const todoModel=createObservationTodoModel(), todos=computed(()=>todoModel.local(props.snapshot));
watch(()=>saving.value||phaseMenu.value||!!trigger.value, active=>emit('lock',active), {flush:'sync'});
const writable=computed(()=>props.snapshot.role==='teacher'&&props.snapshot.guidanceAvailable&&!props.snapshot.ended),paused=computed(()=>props.snapshot.guidanceState?.paused===true);
watch(()=>[props.snapshot,props.locked,saving.value],()=>{if(props.locked||saving.value)return;const candidates=props.snapshot.guidance?.candidates??[];shown.value=candidates.find(t=>t.key===shown.value?.key)??props.snapshot.guidance?.tasks?.[0]??null;},{immediate:true});
async function save(command:Omit<LocalCueCommand,'expectedRevision'>){if(!writable.value||props.locked||saving.value)return;saving.value=true;fault.value='';try{await props.controller.updateGuidance({...command,expectedRevision:props.controller.snapshot().guidanceState.revision} as LocalCueCommand);if(['phase','skip','dismiss'].includes(command.type))shown.value=null;}catch(e){fault.value=e instanceof Error?e.message:'提醒未更新，请重试。';}finally{saving.value=false;}}
</script>
<template><section class="workspace-context" data-testid="observation-cue" aria-label="课堂信息与待办">
  <ObservationContext :title="snapshot.classTitle" :cards="cards" :phase="snapshot.guidanceState?.phase || 'P0'" :ended="snapshot.ended"
    :disabled="locked || !snapshot.guidanceState" :phase-disabled="!writable" :busy="saving" :error="fault || snapshot.guidanceError" test-prefix="guidance"
    @phase="save({type:'phase',phase:$event} as LocalCueCommand)" @interview="emit('interview',$event)" @guidance="trigger=$event" @lock="phaseMenu=$event" />
  <ObservationTodos v-if="!snapshot.ended" :key="snapshot.guidanceState?.phase ?? 'P0'" :rows="todos" :disabled="locked || phaseMenu || !!trigger || saving" @review="(id,source)=>emit('review',id,source)" @guidance="trigger=$event" />
  <TaskDialog v-if="trigger"  title="观察提醒" :trigger="trigger" :before-close="()=>!saving" @close="trigger=undefined">
    <KdlNotice v-if="fault" state="error">{{ fault }}</KdlNotice>
    <div v-if="shown&&!paused" data-testid="guidance-current"><strong data-testid="guidance-subject-name">留意 {{ /^\d+$/.test(shown.subjectName)?shown.subjectName+'号':shown.subjectName }}</strong><p data-testid="guidance-copy">{{ shown.action }}</p></div>
    <KdlButton v-if="shown&&!paused" data-testid="guidance-skip" :disabled="!writable||locked||saving" @click="save({type:'skip',subjectId:shown.subjectId,taskId:shown.id} as LocalCueCommand)">换一条</KdlButton>
    <KdlButton v-if="shown&&!paused" data-testid="guidance-dismiss" :disabled="!writable||locked||saving" @click="save({type:'dismiss',subjectId:shown.subjectId,taskId:shown.id} as LocalCueCommand)">这条建议本阶段不适用</KdlButton>
    <KdlButton :data-testid="paused?'guidance-resume':'guidance-pause'" :disabled="!writable||locked||saving" @click="save({type:'pause',paused:!paused} as LocalCueCommand)">{{ paused?'恢复提醒':'暂停提醒' }}</KdlButton>
    <KdlButton data-testid="guidance-restore" :disabled="!writable||locked||saving" @click="save({type:'restoreSuggestions'} as LocalCueCommand)">恢复本阶段排除的建议</KdlButton>
  </TaskDialog>
</section></template>
