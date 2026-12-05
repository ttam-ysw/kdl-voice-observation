<script setup lang="ts">
import { KdlBackButton, KdlButton, KdlChoice } from '../ui/index.ts';

import { computed,onBeforeUnmount,onMounted,ref,shallowRef,watch } from 'vue';
import type {LocalController} from '../local-contracts.ts';
import {localExportController,validateLocalExport} from '../local-export.ts';
import type {LocalExportKind,LocalExportSnapshot} from '../local-export.ts';
const props=defineProps<{controller:LocalController;isCurrent?:()=>boolean}>(),emit=defineEmits<{close:[];busy:[value:boolean]}>();
const service=localExportController(props.controller),state=shallowRef<LocalExportSnapshot>(validateLocalExport(service.snapshot())),busy=ref(false),fault=ref(''),confirming=ref(false),acknowledged=ref(false);
const cards: {id:LocalExportKind;title:string}[]=[{id:'ledger',title:'账本'},{id:'audio',title:'原音'},{id:'confirm',title:'文件确认'},{id:'cleanup',title:'本机原音'}];
const boundary=computed(()=>state.value.exports.cleanup.phase==='done'?'观察库原音已清理；账本、索引、历史、恢复分块与访谈原音分别保留。':'原音仍保留，七天只提醒，不会自动删除。');
let alive=true,off:(()=>void)|undefined;
const current=()=>alive&&props.isCurrent?.()!==false;
watch(busy,value=>emit('busy',value),{flush:'sync'});
async function action(id:LocalExportKind,confirmed=false){
 if(!current()||busy.value||state.value.exports[id].disabled)return;fault.value='';
 if(id==='cleanup'&&state.value.exports.cleanup.phase==='ready'&&!confirmed){if(!service.prepareCleanup()){state.value=validateLocalExport(service.snapshot());return;}acknowledged.value=false;confirming.value=true;return;}
 if(id==='cleanup'&&state.value.exports.cleanup.phase==='ready'&&(!confirmed||!acknowledged.value))return;
 busy.value=true;try{const result=await service.exportAction(id);if(result&&typeof result==='object'&&'error'in result&&result.error)throw Error(String(result.error));if(current()){state.value=validateLocalExport(service.snapshot());confirming.value=false;}}
 catch(error){if(current())fault.value=error instanceof Error?error.message:'导出未完成，原资料仍保留。';}finally{if(alive)busy.value=false;}
}
onMounted(()=>{off=service.subscribe(next=>{if(current()){state.value=validateLocalExport(next);if(next.exports.cleanup.phase!=='ready')confirming.value=false;}});});
onBeforeUnmount(()=>{alive=false;off?.();});
</script>
<template><section class="m021-workspace pilot-local-exports" data-pilot-surface="local-exports" data-testid="pilot-local-exports">
 <header class="online-material-header"><KdlBackButton  label="返回工作台" data-testid="export-back-workbench" :disabled="busy" @click="emit('close')"></KdlBackButton><div><h2>导出本次观察</h2><p class="online-caption">{{state.context.observer}} · {{state.context.target}}</p></div></header>
 <p v-if="fault" class="online-error" role="alert">{{fault}}</p>
 <div v-if="!confirming" class="pilot-scroll m021-export-list" data-testid="export-page"><article v-for="card in cards" :key="card.id" class="m021-export-card" :data-export-kind="card.id" :data-phase="state.exports[card.id].phase" :data-testid="'export-card-'+card.id"><h3>{{card.title}}</h3><p class="m021-export-status" role="status">{{state.exports[card.id].status}}</p><p class="m021-export-detail">{{state.exports[card.id].detail}}</p><KdlButton  :tone="card.id==='cleanup'?'red':card.id==='ledger'?'green':'blue'" :priority="card.id==='ledger'?'primary':'secondary'" :data-testid="'export-'+card.id" :disabled="busy||state.exports[card.id].disabled||!state.ended" @click="action(card.id)">{{state.exports[card.id].label}}</KdlButton></article></div>
 <form v-else class="pilot-form pilot-export-confirm" @submit.prevent="action('cleanup',true)"><h3>确认清理本节课本机原音？</h3><p>只清理本节课观察库中的原音及原音ZIP副本，保留账本、索引与历史；短观察恢复分块和访谈原音分别保留。本机清理无法撤销。</p><label class="online-choice"><KdlChoice v-model="acknowledged" type="checkbox" data-testid="cleanup-acknowledge" />我已保存完整导出文件，确认清理本节课原音。</label><footer class="online-actions"><KdlButton  type="button" data-testid="cleanup-cancel" :disabled="busy" @click="confirming=false">取消清理</KdlButton><KdlButton tone="red" type="submit"  data-testid="cleanup-confirm" :disabled="busy||!acknowledged">确认清理本机原音</KdlButton></footer></form>
 <p class="online-caption" role="status">{{boundary}}</p>
</section></template>
