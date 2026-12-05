<script setup lang="ts">
import {computed,ref} from 'vue';
import {KdlActionBar,KdlButton,KdlChoice,KdlDialog,KdlEmptyState,KdlField,KdlInput,KdlScrollRegion,KdlTaskTabs} from '../../ui/index.ts';
import type {TgmdRoster} from '../../../../contracts/tgmd-contracts.ts';
const props=defineProps<{roster:TgmdRoster;selected:string[];trigger?:HTMLElement}>();
const emit=defineEmits<{closed:[];confirm:[ids:string[]]}>();
const dialog=ref<InstanceType<typeof KdlDialog>>(),query=ref(''),filter=ref<'all'|'selected'>('all');
const picked=ref(new Set(props.selected));
const selectedCount=computed(()=>props.roster.students.filter(row=>picked.value.has(row.id)).length);
const visible=computed(()=>{const term=query.value.trim().toLocaleLowerCase();return props.roster.students.filter(row=>(filter.value==='all'||picked.value.has(row.id))&&(!term||(row.number+' '+row.name).toLocaleLowerCase().includes(term)));});
const allVisibleSelected=computed(()=>visible.value.length>0&&visible.value.every(row=>picked.value.has(row.id)));
function select(id:string,checked:boolean){const next=new Set(picked.value);if(checked)next.add(id);else next.delete(id);picked.value=next;}
function selectVisible(){const ids=visible.value.map(row=>row.id),checked=!allVisibleSelected.value,next=new Set(picked.value);for(const id of ids){if(checked)next.add(id);else next.delete(id);}picked.value=next;}
async function confirm(){emit('confirm',props.roster.students.filter(row=>picked.value.has(row.id)).map(row=>row.id));await dialog.value?.close('submit');}
</script>
<template>
  <KdlDialog ref="dialog" title="选择参加学生" :trigger="trigger" variant="anchored" @closed="emit('closed')">
    <section class="tgmd-selector" data-testid="tgmd-student-selector">
      <header><h2>选择参加学生</h2><p>{{roster.className}} · {{roster.students.length}} 人</p></header>
      <div class="tgmd-selector-tools">
        <KdlField label="查找学生"><KdlInput v-model="query" type="search" placeholder="姓名或班内编号" data-testid="tgmd-select-search"/></KdlField>
        <KdlTaskTabs v-model="filter" label="查看参加学生" :items="[{id:'all',label:'全部',testId:'tgmd-select-all'},{id:'selected',label:'已选 '+selectedCount+' 人',testId:'tgmd-select-picked'}]"/>
        <div class="tgmd-selector-count"><span>{{query?'搜索结果':'当前列表'}} {{visible.length}} 人</span><KdlButton size="sm" priority="quiet" tone="blue" :disabled="!visible.length" data-testid="tgmd-select-visible" @click="selectVisible">{{allVisibleSelected?'取消当前选择':'全选当前结果'}}</KdlButton></div>
      </div>
      <KdlScrollRegion label="选择学生名单" class="tgmd-selector-list">
        <KdlEmptyState v-if="!visible.length" :title="query?'没有匹配的学生':filter==='selected'?'还没有选择学生':'班级暂无学生'" :detail="query?'换个姓名或编号试试。':filter==='selected'?'切换到全部，勾选参加本次测评的学生。':''"/>
        <label v-for="person in visible" :key="person.id" class="tgmd-student-choice" :data-student-id="person.id"><KdlChoice :modelValue="picked.has(person.id)" @update:modelValue="select(person.id,$event)"/><span class="tgmd-select-number">{{person.number}}</span><strong>{{person.name}}</strong></label>
      </KdlScrollRegion>
      <KdlActionBar label="确认参加名单" layout="two-column" class="tgmd-selector-actions"><KdlButton data-testid="tgmd-select-cancel" @click="dialog?.close('back')">取消</KdlButton><KdlButton tone="green" priority="primary" data-testid="tgmd-select-confirm" @click="confirm">确定 · {{selectedCount}} 人</KdlButton></KdlActionBar>
    </section>
  </KdlDialog>
</template>
<style scoped>
.tgmd-selector{display:flex;flex-direction:column;min-width:0;min-height:0;height:680px;max-height:100%;overflow:hidden}.tgmd-selector header{padding:18px 18px 10px;flex:none}.tgmd-selector h2{margin:0;font-size:18px;line-height:1.5}.tgmd-selector header p{margin:6px 0 0;font-size:13px;line-height:1.5;color:var(--kdl-ui-muted);overflow-wrap:anywhere}.tgmd-selector-tools{padding:0 18px;flex:none}.tgmd-selector-tools :deep(input){min-height:44px;font-size:16px}.tgmd-selector-tools :deep([data-kdl-ui=tabs]){margin-top:12px}.tgmd-selector-count{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--kdl-ui-muted)}.tgmd-selector-count :deep(button){min-height:44px;font-size:12px}.tgmd-selector-list{flex:1;min-height:0;padding:0 18px 14px}.tgmd-student-choice{display:flex;align-items:center;gap:12px;min-height:58px;padding:8px 2px;box-sizing:border-box;border-bottom:1px solid var(--kdl-ui-line);cursor:pointer}.tgmd-select-number{flex:none;max-width:30%;color:var(--kdl-ui-blue);font-size:14px;overflow-wrap:anywhere}.tgmd-student-choice strong{min-width:0;font-size:16px;line-height:1.5;overflow-wrap:anywhere}.tgmd-selector .tgmd-selector-actions{flex:none;padding:12px 18px max(16px,env(safe-area-inset-bottom));border-top:1px solid var(--kdl-ui-line)}@media(max-width:350px){.tgmd-selector header,.tgmd-selector-tools,.tgmd-selector-list,.tgmd-selector .tgmd-selector-actions{padding-inline:16px}}
</style>
