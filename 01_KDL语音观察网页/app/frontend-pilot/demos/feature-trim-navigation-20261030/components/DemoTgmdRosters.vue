<script setup lang="ts">
import {computed,ref} from 'vue';
import {KdlActionBar,KdlBackButton,KdlButton,KdlDialog,KdlField,KdlInput,KdlNativeSelect,KdlNotice,KdlScrollRegion,KdlTextarea,KdlTaskTabs} from '../../../src/ui/index.ts';
import type {TgmdRoster,TgmdStudent} from '../../../../contracts/tgmd-contracts.ts';
import {parseTgmdCsv,previewTgmdImport,readTgmdImport,suggestTgmdMapping,type TgmdImportWorkbook,type TgmdImportMapping} from '../../../src/tgmd/import.ts';
import {downloadTgmdBlob,tgmdRosterTemplate} from '../../../src/tgmd/export.ts';
import {data,ui} from '../demo-state.ts';
import {tgmd,copy,newId,canWrite,saveRoster} from '../tgmd-demo-state.ts';
const emit=defineEmits<{back:[];view:[id:string];choose:[id:string];notice:[message:string]}>();
const query=ref(''),filter=ref('all'),fault=ref(''),roster=computed(()=>tgmd.rosters.find(r=>r.id===tgmd.view.rosterId));
const canManage=(r:TgmdRoster)=>canWrite()&&(r.ownerId===ui.actor||data.people.find(p=>p.id===ui.actor)?.role==='admin');
const students=computed(()=>roster.value?.students.filter(s=>(filter.value!=='missing'||s.sex==='unknown'||!s.birthDate)&&(!query.value.trim()||(s.name+' '+s.number).includes(query.value.trim())))??[]);
const dialog=ref<InstanceType<typeof KdlDialog>>(),dialogMode=ref<''|'class'|'person'|'import'>(''),trigger=ref<HTMLElement>(),dialogError=ref(''),dirty=ref(false),discard=ref(false);
const school=ref(''),className=ref(''),person=ref<TgmdStudent>({id:'',name:'',number:'',sex:'unknown',birthDate:''}),adding=ref(false),editingClass=ref(false);
function open(mode:typeof dialogMode.value,event:Event){trigger.value=event.currentTarget as HTMLElement;dialogMode.value=mode;dialogError.value='';dirty.value=false;discard.value=false;}
function newPerson(r?:TgmdRoster):TgmdStudent{let n=1;while(r?.students.some(s=>Number(s.number)===n))n++;return{id:newId(),name:'',number:String(n).padStart(3,'0'),sex:'unknown',birthDate:''};}
function editClass(event:Event,existing=false){const r=existing?roster.value:undefined;school.value=r?.schoolName??'青禾小学（虚构）';className.value=r?.className??'';person.value=newPerson();editingClass.value=existing;open('class',event);}
function editPerson(event:Event,s?:TgmdStudent){person.value=copy(s??newPerson(roster.value));adding.value=!s;open('person',event);}
async function close(){discard.value=true;await dialog.value?.close('back');}
function beforeClose(reason:string){if(reason==='submit'||discard.value||!dirty.value)return true;dialogError.value='修改尚未保存。请保存，或点击“取消修改”放弃。';return false;}
async function attempt(fn:()=>void|Promise<void>){try{dialogError.value='';fault.value='';await fn();}catch(e){dialogError.value=e instanceof Error?e.message:String(e);fault.value=dialogError.value;}}
async function savePerson(){await attempt(async()=>{const r=roster.value;if(!r)return;const next=copy(r);if(adding.value)next.students.push(copy(person.value));else{const index=next.students.findIndex(s=>s.id===person.value.id);if(index<0)throw Error('该学生已改变，请重新打开。');next.students[index]=copy(person.value);}saveRoster(next);await dialog.value?.close('submit');emit('notice','学生资料已保存，进行中测评已同步；已完成测评保持原记录。');});}
async function saveClass(){await attempt(async()=>{const original=editingClass.value?roster.value:undefined;const r:TgmdRoster=original?{...copy(original),schoolName:school.value,className:className.value}:{id:newId(),ownerId:ui.actor,version:0,schoolName:school.value,className:className.value,archived:false,students:[copy(person.value)]};saveRoster(r);await dialog.value?.close('submit');emit('view',r.id);emit('notice','班级已保存。');});}
function back(){emit('back');}
function view(r:TgmdRoster){emit('view',r.id);}
const workbook=ref<TgmdImportWorkbook|null>(null),sheet=ref('0'),mapping=ref<TgmdImportMapping>({}),paste=ref(''),step=ref<'source'|'review'>('source');
const importRows=computed(()=>workbook.value?.sheets[Number(sheet.value)]?.rows??[]);
const preview=computed(()=>previewTgmdImport(importRows.value,mapping.value,{schoolName:school.value.trim(),className:className.value.trim(),dataStartRow:1,sexCodes:'labels',dateNumbers:'reject'}));
const fields=[{id:'name',label:'姓名'},{id:'number',label:'编号'},{id:'sex',label:'性别'},{id:'birthDate',label:'出生日期'},{id:'className',label:'班级'},{id:'schoolName',label:'学校'}] as const;
function startImport(event:Event){school.value=roster.value?.schoolName??'青禾小学（虚构）';className.value=tgmd.view.page==='roster'?roster.value?.className??'':'';workbook.value=null;step.value='source';paste.value='';sheet.value='0';mapping.value={};open('import',event);}
function chooseSheet(){mapping.value=suggestTgmdMapping(importRows.value[0]??[]);}
async function chooseFile(event:Event){const input=event.target as HTMLInputElement,file=input.files?.[0];if(!file)return;await attempt(async()=>{workbook.value=await readTgmdImport(file);sheet.value='0';chooseSheet();step.value='review';dirty.value=true;});input.value='';}
function parse(){void attempt(()=>{workbook.value={sheets:[{name:'粘贴名单',rows:parseTgmdCsv(paste.value)}],warnings:[]};sheet.value='0';chooseSheet();step.value='review';dirty.value=true;});}
function mapField(key:keyof TgmdImportMapping,value:unknown){const next={...mapping.value};if(value==='')delete next[key];else next[key]=Number(value);mapping.value=next;}
async function confirmImport(){await attempt(async()=>{
 if(!preview.value.valid)throw Error('请先修正名单预览中的问题。');
 const prepared=preview.value.classes.map(group=>{const old=tgmd.rosters.find(r=>r.schoolName===group.schoolName&&r.className===group.className);if(old&&!canManage(old))throw Error('只有该班建立者或管理员能导入这份名单。');const next:TgmdRoster=old?copy(old):{id:newId(),ownerId:ui.actor,version:0,schoolName:group.schoolName,className:group.className,students:[],archived:false};for(const student of group.students){const match=next.students.find(s=>s.number===student.number);if(match){if(match.name!==student.name)throw Error('编号 '+student.number+' 已属于 '+match.name+'。请先核对，避免把两位学生合并。');Object.assign(match,{...student,id:match.id,sex:student.sex==='unknown'?match.sex:student.sex,birthDate:student.birthDate||match.birthDate});}else next.students.push({...student,id:newId()});}return next;});
 // Validate every class on a temporary snapshot so an invalid later class cannot leave a partial import.
 const before=copy({rosters:tgmd.rosters,assessments:tgmd.assessments});try{for(const r of prepared)saveRoster(r);}catch(e){tgmd.rosters=before.rosters;tgmd.assessments=before.assessments;throw e;}
 await dialog.value?.close('submit');if(prepared.length===1)emit('view',prepared[0]!.id);emit('notice',`已保存 ${prepared.length} 个班级；同编号同名学生保留原 ID。`);
});}
function template(){const bytes=tgmdRosterTemplate();downloadTgmdBlob(new Blob([bytes.slice().buffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),'TGMD-虚构演示名单模板.xlsx');}
defineExpose({viewState:()=>({query:query.value,filter:filter.value}),restoreView:(s:{query:string;filter:string}|undefined)=>{query.value=s?.query??'';filter.value=s?.filter??'all';},canLeave:()=>{if(dialogMode.value&&dirty.value){dialogError.value='请先保存或取消名单修改。';return false;}return true;}});
</script>
<template>
 <section class="dt-rosters dt-page" data-testid="tgmd-rosters-page">
  <header class="dt-header"><KdlBackButton label="返回" data-testid="tgmd-roster-back" @click="back"/><div><h2 tabindex="-1">{{tgmd.view.page==='roster'?roster?.className:'班级与名单'}}</h2><p>{{tgmd.view.page==='roster'?roster?.schoolName:'保存班级，供每次测评选用'}}</p></div></header>
  <KdlNotice v-if="fault&&!dialogMode" state="error" class="dt-notice">{{fault}}</KdlNotice>
  <template v-if="tgmd.view.page==='rosters'">
   <KdlScrollRegion class="dt-scroll" label="班级名单列表"><article v-for="r in tgmd.rosters" :key="r.id" class="dt-card" :data-testid="'tgmd-roster-'+r.id"><div class="dt-card-heading"><h3>{{r.className}}</h3><span>{{r.students.length}} 人</span></div><p>{{r.schoolName}}</p><KdlActionBar label="班级操作" layout="two-column"><KdlButton tone="blue" :data-testid="'tgmd-roster-view-'+r.id" @click="view(r)">查看学生</KdlButton><KdlButton tone="green" :disabled="!canWrite()" @click="emit('choose',r.id)">用本班测评</KdlButton></KdlActionBar></article><p v-if="!tgmd.rosters.length" class="dt-empty">尚无班级，先创建或导入名单。</p></KdlScrollRegion>
   <KdlActionBar label="名单管理" layout="two-column" class="dt-footer"><KdlButton tone="blue" :disabled="!canWrite()" data-testid="tgmd-import" @click="startImport">导入名单</KdlButton><KdlButton tone="green" priority="primary" :disabled="!canWrite()" data-testid="tgmd-new-roster" @click="editClass($event)">新建班级</KdlButton></KdlActionBar>
  </template>
  <template v-else-if="roster">
   <div class="dt-tools"><KdlField label="查找学生"><KdlInput v-model="query" type="search" placeholder="姓名或编号" data-testid="tgmd-roster-search"/></KdlField><KdlTaskTabs v-model="filter" :items="[{id:'all',label:'全部学生'},{id:'missing',label:'待补资料'}]" label="学生范围"/></div>
   <KdlScrollRegion class="dt-scroll" label="本班学生"><p class="dt-muted">{{roster.students.length}} 人 · 修改资料会同步进行中测评，已完成场次保留原记录。</p><article v-for="s in students" :key="s.id" class="dt-person" :data-testid="'tgmd-roster-person-'+s.id"><span class="dt-number">{{s.number}}</span><div class="dt-person-name"><strong>{{s.name}}</strong><span>{{s.sex==='male'?'男':s.sex==='female'?'女':'待补性别'}} · {{s.birthDate||'待补生日'}}</span></div><KdlButton size="sm" priority="quiet" tone="blue" :disabled="!canManage(roster)" :data-testid="'tgmd-edit-person-'+s.id" @click="editPerson($event,s)">编辑</KdlButton></article><p v-if="!students.length" class="dt-empty">没有符合条件的学生</p><details class="dt-details"><summary>班级管理</summary><KdlActionBar label="班级设置" layout="two-column"><KdlButton :disabled="!canManage(roster)" @click="editClass($event,true)">编辑班级信息</KdlButton><KdlButton :disabled="!canManage(roster)" @click="startImport">导入更多学生</KdlButton></KdlActionBar></details></KdlScrollRegion>
   <KdlActionBar label="本班操作" layout="two-column" class="dt-footer"><KdlButton tone="blue" :disabled="!canManage(roster)" data-testid="tgmd-add-person" @click="editPerson($event)">添加学生</KdlButton><KdlButton tone="green" priority="primary" :disabled="!canWrite()" @click="emit('choose',roster.id)">用本班测评</KdlButton></KdlActionBar>
  </template>
  <KdlDialog v-if="dialogMode" ref="dialog" :title="dialogMode==='import'?'导入班级名单':dialogMode==='class'?'班级信息':adding?'添加学生':'编辑学生'" :trigger="trigger" :before-close="beforeClose" variant="anchored" @closed="dialogMode=''">
   <section class="dt-dialog" @input="dirty=true" @change="dirty=true">
    <header><h2>{{dialogMode==='import'?'导入班级名单':dialogMode==='class'?'班级信息':adding?'添加学生':'编辑学生'}}</h2></header>
    <KdlScrollRegion label="名单编辑" class="dt-dialog-scroll">
     <template v-if="dialogMode==='class'||dialogMode==='import'"><KdlField label="学校" required><KdlInput v-model="school" maxlength="80" data-testid="tgmd-roster-school"/></KdlField><KdlField label="班级" required><KdlInput v-model="className" maxlength="80" data-testid="tgmd-roster-class"/></KdlField></template>
     <template v-if="dialogMode==='person'||dialogMode==='class'&&!editingClass"><p v-if="dialogMode==='class'" class="dt-muted">先添加一位学生，保存后可继续添加或导入。</p><div class="dt-two-fields"><KdlField label="编号" required><KdlInput v-model="person.number" maxlength="40" data-testid="tgmd-person-number"/></KdlField><KdlField label="姓名" required><KdlInput v-model="person.name" maxlength="80" data-testid="tgmd-person-name"/></KdlField></div><KdlField label="性别"><KdlNativeSelect v-model="person.sex" data-testid="tgmd-person-sex"><option value="unknown">暂未填写</option><option value="male">男</option><option value="female">女</option></KdlNativeSelect></KdlField><KdlField label="出生日期"><KdlInput v-model="person.birthDate" type="date" data-testid="tgmd-person-birth"/></KdlField><p class="dt-muted">性别与完整生日用于常模分析，缺资料时仍可记录原始评分。</p></template>
     <template v-if="dialogMode==='import'">
      <template v-if="step==='source'"><p class="dt-muted">仅导入虚构演示名单。文件首行为列名，可含姓名、编号、性别、出生日期、学校和班级。</p><KdlField label="选择 Excel / CSV 文件"><input class="dt-file" type="file" accept=".xlsx,.csv,.tsv,.txt" data-testid="tgmd-import-file" @change="chooseFile"/></KdlField><KdlButton priority="quiet" tone="blue" @click="template">下载名单模板</KdlButton><KdlField label="或粘贴表格"><KdlTextarea v-model="paste" rows="5" placeholder="姓名,编号,性别,出生日期&#10;演示学生,001,女,2019-01-15" data-testid="tgmd-import-paste"/></KdlField><KdlButton tone="blue" :disabled="!paste.trim()" data-testid="tgmd-import-preview" @click="parse">下一步，核对名单</KdlButton></template>
      <template v-else><KdlButton priority="quiet" @click="step='source'">返回选择来源</KdlButton><KdlField v-if="workbook&&workbook.sheets.length>1" label="工作表"><KdlNativeSelect v-model="sheet" @update:modelValue="chooseSheet"><option v-for="(s,i) in workbook.sheets" :key="i" :value="String(i)">{{s.name}}</option></KdlNativeSelect></KdlField><details class="dt-details"><summary>核对列对应</summary><KdlField v-for="f in fields" :key="f.id" :label="f.label"><KdlNativeSelect :modelValue="mapping[f.id]===undefined?'':String(mapping[f.id])" @update:modelValue="mapField(f.id,$event)"><option value="">不导入此列</option><option v-for="(label,i) in importRows[0]??[]" :key="i" :value="String(i)">{{label||'第'+(i+1)+'列'}}</option></KdlNativeSelect></KdlField></details><KdlNotice v-for="(issue,i) in preview.issues" :key="i" :state="issue.severity==='error'?'error':'pending'">第 {{issue.row}} 行：{{issue.message}}</KdlNotice><article v-for="group in preview.classes" :key="group.schoolName+group.className" class="dt-card"><h3>{{group.schoolName}} · {{group.className}}</h3><p>{{group.students.length}} 位学生</p><p v-for="s in group.students.slice(0,12)" :key="s.id">{{s.number}} · {{s.name}} · {{s.birthDate||'待补生日'}}</p><p v-if="group.students.length>12">其余 {{group.students.length-12}} 人</p></article><p class="dt-muted">同班同编号同姓名将更新资料并保留学生 ID；新编号新增学生。已有学生与成绩不会被删除。</p></template>
     </template>
     <KdlNotice v-if="dialogError" state="error" role="alert">{{dialogError}}</KdlNotice>
    </KdlScrollRegion>
    <KdlActionBar label="保存名单" layout="two-column" class="dt-dialog-footer"><KdlButton data-testid="tgmd-roster-cancel" @click="close">{{dirty?'取消修改':'返回'}}</KdlButton><KdlButton v-if="dialogMode!=='import'" tone="green" priority="primary" data-testid="tgmd-roster-save" @click="dialogMode==='class'?saveClass():savePerson()">保存</KdlButton><KdlButton v-else-if="step==='review'" tone="green" priority="primary" :disabled="!preview.valid" data-testid="tgmd-import-confirm" @click="confirmImport">确认导入</KdlButton></KdlActionBar>
   </section>
  </KdlDialog>
 </section>
</template>
<style scoped src="./tgmd-demo.css"></style>



