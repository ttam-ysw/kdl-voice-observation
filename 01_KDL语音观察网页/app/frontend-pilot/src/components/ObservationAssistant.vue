<script setup lang="ts">
import { ref, watch } from 'vue';
import { phaseNames } from '../../../fusion/guidance-prompts.mjs';
import { KdlButton, KdlStatus } from '../ui/index.ts';
import KdlPopover from '../ui/components/KdlPopover.vue';
import KdlAssistantFigure from './KdlAssistantFigure.vue';
const props = withDefaults(defineProps<{ phase?: string; message: string; disabled?: boolean; phaseDisabled?: boolean; busy?: boolean; error?: string; testPrefix: string }>(), { phase: 'P0' });
const emit = defineEmits<{ phase:[id:string]; interview:[trigger:HTMLElement]; guidance:[trigger:HTMLElement] }>();
const trigger=ref<HTMLElement>(), panel=ref<'actions'|'phase'>('actions'), popover=ref<InstanceType<typeof KdlPopover>>();
const requestedPhase=ref<string>();
function open(event:MouseEvent){if(props.disabled)return;panel.value='actions';trigger.value=event.currentTarget as HTMLElement;}
async function interview(event:MouseEvent){if(props.disabled||props.busy)return;const source=trigger.value??event.currentTarget as HTMLElement;if(await popover.value?.close()===false)return;emit('interview',source);}
function changePhase(id:string){if(props.disabled||props.busy||props.phaseDisabled)return;requestedPhase.value=id;emit('phase',id);}
watch(()=>[props.phase,props.busy] as const,([phase,busy])=>{if(!busy&&panel.value==='phase'&&requestedPhase.value===phase){requestedPhase.value=undefined;void popover.value?.close();}});
watch(()=>props.disabled,disabled=>{if(disabled&&!props.busy)void popover.value?.close();});
</script>
<template><section class="observation-assistant" :data-testid="testPrefix+'-assistant'" aria-label="KDL观察助手">
  <KdlButton class="assistant-launch" priority="quiet" :disabled="disabled" :data-testid="testPrefix+'-assistant-open'" aria-label="打开课堂助手，切换阶段与进入访谈" @click="open"><KdlAssistantFigure :phase="phase"/></KdlButton>
  <KdlButton class="assistant-cue" priority="secondary" :disabled="disabled" :data-testid="testPrefix+'-assistant-cue-open'" aria-label="查看完整观察提示" @click="emit('guidance',$event.currentTarget as HTMLElement)"><strong>{{ phaseNames[phase as keyof typeof phaseNames] || '课堂观察' }}<span class="assistant-cue-more" aria-hidden="true">›</span></strong><p v-if="message !== error">{{ message }}</p><KdlStatus v-if="error" state="error">{{ error }}</KdlStatus></KdlButton>
  <KdlPopover v-if="trigger" ref="popover" title="KDL课堂助手" :trigger="trigger" :max-width="240" keep-trigger-visible :before-close="()=>!busy" @close="trigger=undefined">
    <div v-if="panel==='actions'" class="assistant-actions"><KdlButton tone="blue" :disabled="phaseDisabled" :data-testid="testPrefix+'-assistant-phase'" @click="panel='phase'">切换课堂状态</KdlButton><KdlButton tone="green" :data-testid="testPrefix+'-assistant-interview'" @click="interview">进入访谈</KdlButton></div>
    <div v-else class="assistant-phases" aria-label="课堂状态"><KdlButton v-for="(name,id) in phaseNames" :key="id" :tone="phase===id?'green':'neutral'" :aria-pressed="phase===id" :disabled="busy||phaseDisabled||disabled" :data-phase="id" @click="changePhase(id)">{{ name }}</KdlButton></div>
  </KdlPopover>
</section></template>
<style scoped>
.observation-assistant{display:flex;align-items:center;gap:8px;flex:none;min-width:0;min-height:82px;padding:0 10px;overflow:visible}
.observation-assistant .assistant-launch{flex:0 0 76px;padding:0;min-width:76px;min-height:82px;width:76px;height:82px;border:0;box-shadow:none;background:transparent}
.assistant-launch :deep(.kdl-assistant-figure){width:76px;height:82px}
.observation-assistant .assistant-cue{display:block;flex:1;min-width:0;min-height:76px;padding:9px 12px;border:1px solid #dce8df;border-radius:16px 16px 16px 4px;background:#fff;font-size:12px;font-weight:400;line-height:1.5;text-align:left;white-space:normal}
.assistant-cue strong{display:block;color:#248641}.assistant-cue-more{float:right;color:#155eef;font-size:16px;line-height:18px}.assistant-cue p{margin:4px 0 0;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.assistant-actions,.assistant-phases{display:grid;flex:none;align-content:start;grid-auto-rows:44px;gap:8px;height:auto}.assistant-phases{grid-template-columns:1fr 1fr}.assistant-actions>.kdl-button,.assistant-phases>.kdl-button{height:44px;min-height:44px;padding:7px 10px;font-size:14px}
@media(max-width:350px){.observation-assistant{gap:6px}.observation-assistant .assistant-launch{flex-basis:64px;min-width:64px;width:64px}.assistant-launch :deep(.kdl-assistant-figure){width:64px;height:76px}.observation-assistant .assistant-cue{padding:8px 10px}}
</style>
