<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,ref} from 'vue';
import {KdlActionBar,KdlButton,KdlDialog,KdlField,KdlInput,KdlNativeSelect,KdlNotice,KdlScrollRegion} from '../../ui/index.ts';
import type {TgmdRoster,TgmdStudent} from '../../../../contracts/tgmd-contracts.ts';
import {useTgmdStore} from '../../stores/tgmd.ts';

const props=defineProps<{roster:TgmdRoster;student:TgmdStudent;adding:boolean;trigger?:HTMLElement}>();
const emit=defineEmits<{closed:[];saved:[student:TgmdStudent]}>();
const clone=<T>(value:T):T=>JSON.parse(JSON.stringify(value)) as T;
const store=useTgmdStore(),initial=clone(props.student),draft=ref(clone(initial));
const rosterId=props.roster.id,adding=props.adding;
const dialog=ref<InstanceType<typeof KdlDialog>>(),busy=ref(false),error=ref(''),discard=ref(false);
const dirty=computed(()=>JSON.stringify(draft.value)!==JSON.stringify(initial));
const available=computed(()=>store.writable&&!busy.value&&!store.saving);
function beforeClose(){if(busy.value)return false;if(dirty.value&&!discard.value){error.value='修改尚未保存，请保存或取消。';return false;}return true;}
async function cancel(){discard.value=true;await dialog.value?.close('back');}
async function save(){
  if(!available.value)return;
  busy.value=true;error.value='';
  try{
    const saved=await store.saveRosterStudent(rosterId,draft.value,adding?undefined:initial);
    discard.value=true;busy.value=false;
    emit('saved',saved.students.find(row=>row.id===initial.id)!);
    await dialog.value?.close('submit');
  }catch(cause){error.value=cause instanceof Error?cause.message:'保存未完成，请重试。';}finally{busy.value=false;}
}
function beforeUnload(event:BeforeUnloadEvent){if(busy.value||dirty.value&&!discard.value){event.preventDefault();event.returnValue='';}}
onMounted(()=>globalThis.addEventListener('beforeunload',beforeUnload));
onBeforeUnmount(()=>globalThis.removeEventListener('beforeunload',beforeUnload));
</script>
<template>
  <KdlDialog ref="dialog" :title="adding?'添加学生':'编辑学生'" :trigger="trigger" variant="anchored" :before-close="beforeClose" @closed="emit('closed')">
    <form class="tgmd-person-editor" data-testid="tgmd-person-editor" @submit.prevent="save">
      <header><h2>{{adding?'添加学生':'编辑学生'}}</h2><p>{{roster.className}}</p></header>
      <KdlScrollRegion label="本班学生资料" class="tgmd-person-fields">
        <KdlField label="姓名" required><KdlInput v-model="draft.name" required maxlength="80" :disabled="busy" data-testid="tgmd-person-name"/></KdlField>
        <KdlField label="班内编号" required><KdlInput v-model="draft.number" required maxlength="24" :disabled="busy" data-testid="tgmd-person-number"/></KdlField>
        <KdlField label="性别"><KdlNativeSelect v-model="draft.sex" :disabled="busy" data-testid="tgmd-person-sex"><option value="unknown">未填写</option><option value="male">男</option><option value="female">女</option></KdlNativeSelect></KdlField>
        <KdlField label="出生日期"><KdlInput v-model="draft.birthDate" type="date" :disabled="busy" data-testid="tgmd-person-birth-date"/></KdlField>
        <p class="tgmd-person-hint">{{adding?'性别和生日可稍后补充，用于常模换算。':'修改同步到进行中的测评，已完成测评保持原样。'}}</p>
        <KdlNotice v-if="error" state="error" role="alert" data-testid="tgmd-person-error">{{error}}</KdlNotice>
      </KdlScrollRegion>
      <KdlActionBar label="保存学生资料" layout="two-column" class="tgmd-person-actions"><KdlButton :disabled="busy" data-testid="tgmd-person-cancel" @click="cancel">取消</KdlButton><KdlButton type="submit" tone="green" priority="primary" :busy="busy" :disabled="!available" data-testid="tgmd-person-save">{{adding?'添加到本班':'保存修改'}}</KdlButton></KdlActionBar>
    </form>
  </KdlDialog>
</template>
<style scoped>
.tgmd-person-editor{display:flex;flex-direction:column;min-height:0;min-width:0;max-height:100%;overflow:hidden}.tgmd-person-editor header{flex:none;padding:18px 20px 12px}.tgmd-person-editor h2{font-size:18px;line-height:1.5;margin:0}.tgmd-person-editor header p{margin:6px 0 0;font-size:14px;line-height:1.5;color:var(--kdl-ui-muted);overflow-wrap:anywhere}.tgmd-person-fields{display:grid;gap:16px;padding:4px 20px 20px;min-height:0}.tgmd-person-fields :deep(input),.tgmd-person-fields :deep(select){min-height:44px;min-width:0;width:100%;box-sizing:border-box;font-size:16px}.tgmd-person-hint{margin:0;color:var(--kdl-ui-muted);font-size:12px;line-height:1.6}.tgmd-person-editor .tgmd-person-actions{padding:12px 20px max(16px,env(safe-area-inset-bottom));border-top:1px solid var(--kdl-ui-line);flex:none}@media(max-width:350px){.tgmd-person-editor header,.tgmd-person-fields,.tgmd-person-editor .tgmd-person-actions{padding-inline:16px}}
</style>
