<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,ref} from 'vue';
import {KdlActionBar,KdlButton,KdlDialog,KdlField,KdlInput,KdlNativeSelect,KdlNotice,KdlScrollRegion} from '../../ui/index.ts';
import {validTgmdStudentProfile,type TgmdAssessment,type TgmdSex} from '../../../../contracts/tgmd-contracts.ts';
import type {TgmdCollaborationAssessment} from '../../../../contracts/tgmd-collaboration-contracts.ts';
import {useTgmdStore} from '../../stores/tgmd.ts';
import {useTgmdCollaborationStore} from '../../stores/tgmd-collaboration.ts';

const props=defineProps<{assessment:TgmdAssessment;studentId:string;collaborative:boolean;trigger?:HTMLElement}>();
const emit=defineEmits<{closed:[]}>();
const personal=useTgmdStore(),collaboration=useTgmdCollaborationStore();
const initial=props.assessment.students.find(row=>row.id===props.studentId)!;
const assessmentId=props.assessment.id,studentId=props.studentId;
const shared=props.assessment as TgmdCollaborationAssessment;
const expectedVersion=props.collaborative?shared.studentVersions[studentId]!:props.assessment.version;
const assignmentEpoch=props.collaborative?shared.assignments[studentId]!.epoch:0;
const expectedRosterProfileVersion=props.collaborative?shared.rosterProfileVersions?.[studentId]??0:0;
const sex=ref<TgmdSex>(initial.sex),birthDate=ref(initial.birthDate),busy=ref(false),error=ref(''),discard=ref(false);
const dialog=ref<InstanceType<typeof KdlDialog>>();
const store=computed(()=>props.collaborative?collaboration:personal);
const dirty=computed(()=>sex.value!==initial.sex||birthDate.value!==initial.birthDate);
const canSave=computed(()=>dirty.value||sex.value!=='unknown'||!!birthDate.value);
const available=computed(()=>store.value.writable&&!store.value.pending.length&&!store.value.unsavedInput&&!store.value.saving&&!busy.value);
function beforeClose(){if(busy.value)return false;if(dirty.value&&!discard.value){error.value='资料尚未保存，请保存或取消。';return false;}return true;}
async function cancel(){discard.value=true;await dialog.value?.close('back');}
async function save(){
  if(!available.value||!canSave.value)return;
  const profile={sex:sex.value,birthDate:birthDate.value};
  if(!validTgmdStudentProfile(profile,props.assessment.date)){error.value='出生日期无效，或晚于测评日期。';return;}
  busy.value=true;error.value='';
  try{
    const payload={assessmentId,studentId,expectedVersion,profile,syncRoster:true as const};
    if(props.collaborative){await collaboration.act('saveStudentProfile',{...payload,assignmentEpoch,expectedRosterProfileVersion});await personal.refresh();}
    else await personal.saveStudentProfile(payload);
    discard.value=true;busy.value=false;await dialog.value?.close('submit');
  }catch(cause){error.value=cause instanceof Error?cause.message:'资料尚未保存，请重试。';}finally{busy.value=false;}
}
function beforeUnload(event:BeforeUnloadEvent){if(busy.value||dirty.value&&!discard.value){event.preventDefault();event.returnValue='';}}
onMounted(()=>globalThis.addEventListener('beforeunload',beforeUnload));
onBeforeUnmount(()=>globalThis.removeEventListener('beforeunload',beforeUnload));
</script>
<template>
  <KdlDialog ref="dialog" title="本次测评资料" :trigger="trigger" variant="anchored" :before-close="beforeClose" @closed="emit('closed')">
    <form class="tgmd-profile-form" data-testid="tgmd-profile-editor" @submit.prevent="save">
      <header><h2>本次测评资料</h2><p>{{initial.number}} · {{initial.name}}</p></header>
      <KdlScrollRegion label="学生资料补填" class="tgmd-profile-fields">
        <KdlField label="性别"><KdlNativeSelect v-model="sex" :disabled="busy" data-testid="tgmd-profile-sex"><option value="unknown">未填写</option><option value="male">男</option><option value="female">女</option></KdlNativeSelect></KdlField>
        <KdlField label="出生日期"><KdlInput v-model="birthDate" type="date" :max="assessment.date" :disabled="busy" data-testid="tgmd-profile-birth-date"/></KdlField>
        <KdlNotice v-if="error" state="error" role="alert" data-testid="tgmd-profile-error">{{error}}</KdlNotice>
        <KdlNotice v-if="store.pending.length" state="pending">{{store.syncLabel}}</KdlNotice>
      </KdlScrollRegion>
      <KdlActionBar label="保存本次测评资料并同步班级名单" layout="two-column" class="tgmd-profile-actions"><KdlButton :disabled="busy" data-testid="tgmd-profile-cancel" @click="cancel">取消</KdlButton><KdlButton type="submit" tone="green" priority="primary" :busy="busy" :disabled="!available||!canSave" data-testid="tgmd-profile-save">保存并同步</KdlButton></KdlActionBar>
    </form>
  </KdlDialog>
</template>
<style scoped>
.tgmd-profile-form{display:flex;flex-direction:column;min-height:0;min-width:0;max-height:100%;overflow:hidden}.tgmd-profile-form header{flex:none;padding:20px 20px 12px}.tgmd-profile-form h2{font-size:18px;line-height:1.5;margin:0}.tgmd-profile-form header p{margin:8px 0 0;font-size:15px;line-height:1.5;overflow-wrap:anywhere}.tgmd-profile-fields{display:grid;gap:18px;padding:4px 20px 20px;min-height:0}.tgmd-profile-fields :deep(input),.tgmd-profile-fields :deep(select){min-height:44px;min-width:0;width:100%;box-sizing:border-box;font-size:16px}.tgmd-profile-form .tgmd-profile-actions{padding:12px 20px max(16px,env(safe-area-inset-bottom));border-top:1px solid var(--kdl-ui-line);flex:none}@media(max-width:350px){.tgmd-profile-form header{padding-inline:16px}.tgmd-profile-fields{padding-inline:16px}.tgmd-profile-form .tgmd-profile-actions{padding-inline:16px}}
</style>
