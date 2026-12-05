<script setup lang="ts">
import {computed,ref} from 'vue';
import type {TgmdAssessmentStudent,TgmdMissingReason} from '../../../../contracts/tgmd-contracts.ts';
import {KdlButton,KdlField,KdlNativeSelect} from '../../ui/index.ts';
import {TGMD_SKILLS} from '../../tgmd/domain.ts';
import {effectiveScores} from '../../tgmd/analysis.ts';
const props=defineProps<{student:TgmdAssessmentStudent;writable:boolean}>();
const emit=defineEmits<{change:[changes:{index:number;reason:TgmdMissingReason|''}[]]}>();
const open=ref(false),processed=computed(()=>effectiveScores(props.student));
const missing=computed(()=>TGMD_SKILLS.flatMap(skill=>skill.criteria.flatMap((_,criterion)=>[0,1].flatMap(trial=>{
 const index=skill.offset+criterion*2+trial;return props.student.scores[index]===null?[{index,label:`${skill.name} · 标准${criterion+1} · 第${trial+1}次`,other:props.student.scores[index^1]}]:[];
}))));
function change(index:number,value:unknown){if(value===''||value==='missed-observation'||value==='not-performed')emit('change',[{index,reason:value}]);}
function markSingleMisses(){emit('change',missing.value.filter(row=>(row.other===0||row.other===1)&&!props.student.missing?.[row.index]).map(row=>({index:row.index,reason:'missed-observation'})));}
</script>
<template>
 <details class="tgmd-missing" data-testid="tgmd-missing" @toggle="open=($event.target as HTMLDetailsElement).open">
  <summary>缺项处理<span v-if="missing.length"> · {{missing.length}}格空白，已填补{{processed.fills.length}}格</span></summary>
  <template v-if="open">
   <p>按论文129页：先查原记录或录像并在上方补录。确实漏记或未能判断且无法补录时，使用同一标准另一正式试次的分值；未实施、原因未定或两次均缺不填补。原始空白保留。</p>
   <KdlButton v-if="missing.some(row=>(row.other===0||row.other===1)&&!student.missing?.[row.index])" :disabled="!writable" data-testid="tgmd-mark-missed" @click="markSingleMisses">单次空白均为漏评，按另一试次填补</KdlButton>
   <KdlField v-for="row in missing" :key="row.index" :label="row.label" :help="student.missing?.[row.index]==='missed-observation'?(row.other===null?'另一试次也缺失，暂不能填补':'处理后为'+row.other+'分，来源：另一正式试次'):undefined">
    <KdlNativeSelect :modelValue="student.missing?.[row.index]??''" :disabled="!writable" :data-testid="'tgmd-missing-'+row.index" @update:modelValue="change(row.index,$event)"><option value="">未评／原因未定</option><option value="missed-observation">漏记／未能判断</option><option value="not-performed">未实施／未完成</option></KdlNativeSelect>
   </KdlField>
   <p v-if="!missing.length">原始100格均已填写。</p>
  </template>
 </details>
</template>
<style scoped>
.tgmd-missing{padding:14px 0;border-top:1px solid #dce3ea}.tgmd-missing summary{font-weight:650;cursor:pointer}.tgmd-missing p{font-size:13px;line-height:1.65;color:#617084}.tgmd-missing :deep(.kdl-field){margin-top:12px}.tgmd-missing span{font-size:12px;font-weight:400}
</style>
