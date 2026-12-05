<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {KdlActionBar,KdlButton,KdlDialog,KdlEmptyState,KdlField,KdlNativeSelect,KdlNotice,KdlProgress,KdlScrollRegion,KdlTaskTabs} from '../../ui/index.ts';
import {useTgmdCollaborationStore} from '../../stores/tgmd-collaboration.ts';
import type {TgmdCollaborationAssessment,TgmdHandoff} from '../../../../contracts/tgmd-collaboration-contracts.ts';
import type {TgmdAssessmentStudent} from '../../../../contracts/tgmd-contracts.ts';
import {scoringComplete,scoringStatus,progressSummary} from '../../tgmd/analysis.ts';
import {summarizeStudent} from '../../tgmd/domain.ts';
import TeacherInviteList from '../TeacherInviteList.vue';
import type {TeacherInvitationRow} from '../teacher-invitations.ts';
import TeacherActionList from '../TeacherActionList.vue';
import type {TeacherActionRow,TeacherActionState} from '../teacher-actions.ts';

const props=defineProps<{assessment:TgmdCollaborationAssessment}>();
const emit=defineEmits<{score:[student:TgmdAssessmentStudent];attendance:[studentId:string,value:unknown];report:[studentId?:string];profile:[studentId:string,event:Event]}>();
const store=useTgmdCollaborationStore(),tab=ref('mine'),busy=ref(false),error=ref(''),expandedStudentId=ref('');
type StudentFilter='all'|'unassigned'|'scoring'|'completed';
const filter=ref<StudentFilter>('all');
const filterItems=computed(()=>[{id:'all',label:'全部'},{id:'unassigned',label:'待领取'},{id:'scoring',label:props.assessment.status==='completed'?'未完成':'评分中'},{id:'completed',label:'已完成'}] as const);
const memberId=computed(()=>store.accountId),organizer=computed(()=>props.assessment.ownerId===memberId.value);
const available=computed(()=>store.writable&&!store.pending.length&&!busy.value&&!store.saving&&!store.unsavedInput);
const mine=computed(()=>props.assessment.students.filter(row=>props.assessment.assignments[row.id]?.memberId===memberId.value));
const summary=computed(()=>progressSummary(props.assessment));
const category=(row:TgmdAssessmentStudent):Exclude<StudentFilter,'all'>|'other'=>row.attendance!=='present'?'other':!props.assessment.assignments[row.id]?.memberId?'unassigned':scoringComplete(row)?'completed':'scoring';
const counts=computed(()=>props.assessment.students.reduce((result,row)=>{result[category(row)]++;return result;},{unassigned:0,scoring:0,completed:0,other:0}));
const shown=computed(()=>tab.value==='mine'?mine.value:props.assessment.students.filter(row=>filter.value==='all'||category(row)===filter.value));
const pendingInvitations=computed(()=>store.workspace.invitations.filter(row=>row.assessmentId===props.assessment.id&&row.status==='pending'));
const incoming=computed(()=>props.assessment.handoffs.filter(row=>row.status==='pending'&&row.toMemberId===memberId.value));
const pendingHandoff=(id:string)=>props.assessment.handoffs.find(row=>row.studentId===id&&row.status==='pending');
const teacherName=(id?:string)=>store.workspace.directory.find(row=>row.id===id)?.displayName??props.assessment.members.find(row=>row.id===id)?.displayName??'待领取';
const studentName=(id:string)=>{const row=props.assessment.students.find(person=>person.id===id);return row?row.number+' '+row.name:'原学生';};
const progress=scoringStatus;
const editable=(row:TgmdAssessmentStudent)=>props.assessment.status==='ongoing'&&props.assessment.assignments[row.id]?.memberId===memberId.value&&!pendingHandoff(row.id);
const profileEditable=(id:string)=>(organizer.value||props.assessment.assignments[id]?.memberId===memberId.value)&&!pendingHandoff(id);
const filled=(row:TgmdAssessmentStudent)=>summarizeStudent(row).total.filled;
const numberTone=(row:TgmdAssessmentStudent)=>['green','blue','red'][Math.max(0,props.assessment.students.findIndex(person=>person.id===row.id))%3];
function toggleMore(id:string){expandedStudentId.value=expandedStudentId.value===id?'':id;}
function showUnassigned(){filter.value='unassigned';tab.value='all';expandedStudentId.value='';}
async function run(work:()=>Promise<void>){if(busy.value)return;busy.value=true;error.value='';try{await work();}catch(cause){error.value=cause instanceof Error?cause.message:'操作尚未完成，请先核对。';}finally{busy.value=false;}}
async function claim(row:TgmdAssessmentStudent){await run(()=>store.act('claimStudent',{assessmentId:props.assessment.id,studentId:row.id,expectedAssignmentEpoch:props.assessment.assignments[row.id]?.epoch??0}));}
async function respond(row:TgmdHandoff,action:'accept'|'decline'|'cancel'){await run(()=>store.act('respondHandoff',{assessmentId:props.assessment.id,handoffId:row.id,action}));}

const dialog=ref<InstanceType<typeof KdlDialog>>(),dialogMode=ref<''|'invite'|'assign'|'handoff'|'finish'>(''),trigger=ref<HTMLElement>(),selectedStudent=ref('');
const invitingTeacherId=ref(''),actingTeacherId=ref('');
const confirmedAssessment=computed(()=>store.confirmedWorkspace.assessments.find(row=>row.id===props.assessment.id));
const teacherRows=computed<TeacherActionRow[]>(()=>{
  const item=confirmedAssessment.value,studentId=selectedStudent.value,mode=dialogMode.value;
  if(!item||!studentId||mode!=='assign'&&mode!=='handoff')return [];
  const assignment=item.assignments[studentId],handoff=item.handoffs.find(row=>row.studentId===studentId&&row.status==='pending');
  const operation=store.pending.find(row=>(row.body.command==='assignStudent'||row.body.command==='sendHandoff')&&row.body.payload.assessmentId===item.id&&row.body.payload.studentId===studentId);
  const body=operation?.body,target=body&&(body.command==='assignStudent'||body.command==='sendHandoff')?body.payload.toMemberId:undefined;
  const canAct=item.status==='ongoing'&&!handoff&&(mode==='assign'?organizer.value&&!assignment?.memberId:assignment?.memberId===memberId.value);
  return item.members.map(teacher=>{
    const active=store.workspace.directory.find(row=>row.id===teacher.id);
    const state:TeacherActionState=busy.value&&actingTeacherId.value===teacher.id?'sending':target===teacher.id?'uncertain':assignment?.memberId===teacher.id?'current':handoff?.toMemberId===teacher.id?'pending':!canAct||!active?'unavailable':'available';
    const actionLabel=state==='current'?(mode==='assign'?'已分配':'当前负责'):state==='pending'?'待接收':state==='uncertain'?'待核对':state==='sending'?(mode==='assign'?'分配中…':'发送中…'):state==='unavailable'?'不可选':mode==='assign'?'分配':'交接';
    return {id:teacher.id,displayName:active?.displayName??teacher.displayName,state,actionLabel,tone:mode==='assign'?'blue':'green',detail:teacher.id===item.ownerId?'组织者':undefined};
  });
});
async function chooseTeacher(id:string){
  const mode=dialogMode.value,item=confirmedAssessment.value,studentId=selectedStudent.value;
  if(!available.value||!item||!studentId||teacherRows.value.find(row=>row.id===id)?.state!=='available')return;
  const assignment=item.assignments[studentId];
  if(item.status!=='ongoing'||item.handoffs.some(row=>row.studentId===studentId&&row.status==='pending'))return;
  if(mode==='assign'&&(!organizer.value||assignment?.memberId)||mode==='handoff'&&assignment?.memberId!==memberId.value)return;
  if(mode!=='assign'&&mode!=='handoff')return;
  actingTeacherId.value=id;
  try{await run(()=>mode==='assign'?store.act('assignStudent',{assessmentId:item.id,studentId,toMemberId:id,expectedAssignmentEpoch:assignment?.epoch??0}):store.act('sendHandoff',{assessmentId:item.id,studentId,toMemberId:id,expectedVersion:item.studentVersions[studentId]??0,assignmentEpoch:assignment?.epoch??0}));}
  finally{actingTeacherId.value='';}
}
const inviteRows=computed<TeacherInvitationRow[]>(()=>{
  const confirmed=store.confirmedWorkspace,assessment=confirmed.assessments.find(row=>row.id===props.assessment.id);
  return store.workspace.directory.map(teacher=>{
    const pending=store.pending.find(row=>row.body.command==='invite'&&row.body.payload.assessmentId===props.assessment.id&&row.body.payload.toMemberId===teacher.id);
    const joined=assessment?.members.some(member=>member.id===teacher.id);
    const invited=confirmed.invitations.some(row=>row.assessmentId===props.assessment.id&&row.toMemberId===teacher.id&&row.status==='pending');
    const state=busy.value&&invitingTeacherId.value===teacher.id?'sending':pending?'uncertain':joined?'joined':invited?'pending':'available';
    return {...teacher,state,detail:teacher.id===props.assessment.ownerId?'组织者':undefined};
  });
});
async function inviteTeacher(id:string){
  if(!available.value||!organizer.value||props.assessment.status!=='ongoing'||inviteRows.value.find(row=>row.id===id)?.state!=='available')return;
  invitingTeacherId.value=id;
  try{await run(()=>store.act('invite',{assessmentId:props.assessment.id,toMemberId:id}));}
  finally{invitingTeacherId.value='';}
}
const dialogTitle=computed(()=>({invite:'邀请老师',assign:'分配给老师',handoff:'交接给老师',finish:props.assessment.status==='completed'?'重新开放测评':'完成整场测评'}[dialogMode.value||'invite']));
function open(mode:'invite'|'assign'|'handoff'|'finish',event:MouseEvent,studentId=''){dialogMode.value=mode;trigger.value=event.currentTarget as HTMLElement;selectedStudent.value=studentId;error.value='';}
async function submit(){await run(async()=>{
  const item=props.assessment;
  if(dialogMode.value==='finish')await store.act('setStatus',{assessmentId:item.id,status:item.status==='completed'?'ongoing':'completed',expectedVersion:item.version});
  await dialog.value?.close('submit');
});}
watch(()=>props.assessment.id,()=>{tab.value='mine';filter.value='all';expandedStudentId.value='';dialogMode.value='';error.value='';});
watch([tab,filter],()=>{expandedStudentId.value='';});
</script>

<template>
  <div class="tgmd-collaboration-panel" data-testid="tgmd-collaboration-panel">
    <p v-if="assessment.className!==assessment.name" class="collab-context">{{assessment.className}}</p>
    <KdlTaskTabs v-model="tab" :items="[{id:'mine',label:'我的学生',testId:'tgmd-collab-mine-tab'},{id:'all',label:'全场进度',testId:'tgmd-collab-all-tab'},{id:'teachers',label:'参与老师',testId:'tgmd-collab-teachers-tab'}]" label="协作测评内容" class="collab-tabs"/>
    <KdlNotice v-if="error" state="error" class="collab-notice">{{error}}</KdlNotice>
    <KdlNotice v-if="assessment.status==='completed'" state="readonly" class="collab-notice">本场已完成，可查看与导出报告。组织者重新开放后可继续补测。</KdlNotice>
    <KdlScrollRegion :label="tab==='teachers'?'参与老师':'协作学生名单'" class="collab-scroll">
      <template v-if="tab!=='teachers'">
        <article v-for="handoff in incoming" :key="handoff.id" class="collab-card collab-incoming" :data-testid="'tgmd-incoming-handoff-'+handoff.id"><strong>待接收：{{studentName(handoff.studentId)}}</strong><p>{{teacherName(handoff.fromMemberId)}} 发来交接，接受后接着原评分继续。</p><KdlActionBar label="接收学生" layout="two-column"><KdlButton :disabled="!available" :data-testid="'tgmd-decline-handoff-'+handoff.id" @click="respond(handoff,'decline')">退回</KdlButton><KdlButton tone="green" :disabled="!available||assessment.status!=='ongoing'" :data-testid="'tgmd-accept-handoff-'+handoff.id" @click="respond(handoff,'accept')">接受交接</KdlButton></KdlActionBar></article>
        <template v-if="tab==='all'">
          <div class="collab-stats" aria-label="到场学生测评进度"><div><b data-testid="tgmd-stat-unassigned">{{counts.unassigned}}</b><span>待领取</span></div><div><b data-testid="tgmd-stat-scoring">{{counts.scoring}}</b><span>{{assessment.status==='completed'?'未完成':'评分中'}}</span></div><div><b data-testid="tgmd-stat-completed">{{counts.completed}}</b><span>已完成</span></div></div>
          <div class="collab-filters" role="group" aria-label="筛选学生"><KdlButton v-for="item in filterItems" :key="item.id" size="sm" :tone="filter===item.id?'blue':'neutral'" :aria-pressed="filter===item.id" :data-testid="'tgmd-filter-'+item.id" @click="filter=item.id">{{item.label}}</KdlButton></div>
          <p v-if="counts.other" class="collab-other">缺席 {{summary.absent}} 人 · 无法完成 {{summary.unable}} 人，可在“全部”中查看。</p>
        </template>
        <KdlEmptyState v-if="!shown.length" :title="tab==='mine'?'还没有分配给你的学生':filter==='all'?'名单暂时为空':'暂无'+(filterItems.find(item=>item.id===filter)?.label??'')+'学生'" :detail="tab==='mine'?'领取学生，或等待同事安排。':filter==='all'?'请核对本场测评。':'切换“全部”可查看完整名单。'"/>
        <article v-for="person in shown" :key="person.id" :class="tab==='mine'?'collab-card collab-student-card':'collab-student-row'" :data-testid="'tgmd-collab-student-'+person.id">
          <div class="collab-student-heading">
            <span class="collab-number" :data-tone="numberTone(person)">{{person.number}}</span>
            <div class="collab-student-identity"><strong>{{person.name}}</strong><p v-if="tab==='all'">{{teacherName(assessment.assignments[person.id]?.memberId)}}{{assessment.assignments[person.id]?.memberId===memberId?'（我）':''}} · {{filled(person)}} / 100 格</p></div>
            <template v-if="tab==='all'">
              <KdlButton v-if="!assessment.assignments[person.id]?.memberId&&organizer" size="sm" tone="blue" :disabled="!available||assessment.status!=='ongoing'" :data-testid="'tgmd-assign-'+person.id" @click="open('assign',$event,person.id)">分配</KdlButton>
              <KdlButton v-else-if="!assessment.assignments[person.id]?.memberId" size="sm" tone="blue" :disabled="!available||assessment.status!=='ongoing'" :data-testid="'tgmd-claim-'+person.id" @click="claim(person)">领取</KdlButton>
              <KdlButton v-else-if="editable(person)&&person.attendance==='present'" size="sm" tone="green" priority="quiet" :aria-label="person.name+'，'+(scoringComplete(person)?'修改评分':'继续评分')" :disabled="!store.writable||busy" :data-testid="'tgmd-collab-score-'+person.id" @click="emit('score',person)">{{scoringComplete(person)?'完成':'进行中'}}</KdlButton>
              <KdlButton v-else size="sm" tone="green" priority="quiet" :aria-label="person.name+'，查看报告'" :data-testid="'tgmd-collab-report-'+person.id" @click="emit('report',person.id)">{{pendingHandoff(person.id)?'交接中':scoringComplete(person)?'完成':person.attendance!=='present'?progress(person):assessment.status==='completed'?'未完成':'进行中'}}</KdlButton>
            </template>
            <KdlButton v-if="tab==='all'||editable(person)||profileEditable(person.id)" size="sm" priority="quiet" class="collab-more-toggle" :aria-label="person.name+'，更多操作'" :aria-expanded="expandedStudentId===person.id" :data-testid="'tgmd-collab-more-'+person.id" @click="toggleMore(person.id)">⋯</KdlButton>
          </div>
          <template v-if="pendingHandoff(person.id)"><p class="collab-pending">交给 {{teacherName(pendingHandoff(person.id)!.toMemberId)}}，待接收期间暂停编辑。</p><KdlButton v-if="pendingHandoff(person.id)!.fromMemberId===memberId" size="sm" :disabled="!available" :data-testid="'tgmd-cancel-handoff-'+person.id" @click="respond(pendingHandoff(person.id)!,'cancel')">取消交接</KdlButton></template>
          <template v-if="tab==='mine'">
            <p class="collab-score-meta">{{person.attendance==='present'?'已评 '+filled(person)+' / 100 格':progress(person)}}</p>
            <KdlProgress :value="filled(person)" :max="100" :tone="filled(person)===100?'green':'blue'" :label="person.name+'评分进度'" class="collab-student-progress"/>
            <KdlActionBar label="学生测评操作" layout="two-column" class="collab-card-actions"><KdlButton tone="blue" priority="primary" :disabled="!editable(person)||!store.writable||busy||person.attendance!=='present'" :data-testid="'tgmd-collab-score-'+person.id" @click="emit('score',person)">{{assessment.status==='completed'?'评分已结束':filled(person)?'继续评分':'开始评分'}}</KdlButton><KdlButton :data-testid="'tgmd-collab-report-'+person.id" @click="emit('report',person.id)">报告</KdlButton></KdlActionBar>
          </template>
          <div v-if="expandedStudentId===person.id" class="collab-expanded" :data-testid="'tgmd-collab-expanded-'+person.id">
            <KdlField v-if="editable(person)" label="本次参加状态"><KdlNativeSelect :modelValue="person.attendance" :disabled="!store.writable||busy" :data-testid="'tgmd-collab-attendance-'+person.id" @update:modelValue="emit('attendance',person.id,$event)"><option value="present">参加测评</option><option value="absent">缺席</option><option value="unable">无法完成</option></KdlNativeSelect></KdlField>
            <KdlActionBar label="更多学生操作" layout="two-column" class="collab-extra-actions"><KdlButton v-if="profileEditable(person.id)" size="sm" tone="blue" :disabled="!available" :data-testid="'tgmd-profile-'+person.id" @click="emit('profile',person.id,$event)">补填资料</KdlButton><KdlButton v-if="editable(person)" size="sm" :disabled="!available||assessment.members.length<2" :data-testid="'tgmd-send-handoff-'+person.id" @click="open('handoff',$event,person.id)">交给同事</KdlButton><KdlButton v-if="!assessment.assignments[person.id]?.memberId&&organizer" size="sm" :disabled="!available||assessment.status!=='ongoing'" :data-testid="'tgmd-claim-'+person.id" @click="claim(person)">我来领取</KdlButton><KdlButton v-if="tab==='all'" size="sm" :data-testid="'tgmd-collab-extra-report-'+person.id" @click="emit('report',person.id)">查看报告</KdlButton></KdlActionBar>
          </div>
        </article>
      </template>
      <template v-else>
        <article v-for="member in assessment.members" :key="member.id" class="collab-member" :data-testid="'tgmd-collab-member-'+member.id"><div class="collab-heading"><strong>{{teacherName(member.id)}}{{member.id===memberId?'（我）':''}}</strong><span>{{member.role==='organizer'?'本场组织者':'评分老师'}}</span></div></article>
        <article v-for="invitation in pendingInvitations" :key="invitation.id" class="collab-card"><strong>{{store.workspace.directory.find(row=>row.id===invitation.toMemberId)?.displayName??'受邀老师'}}</strong><p>等待接受邀请，尚未加入本场。</p></article>
        <details class="collab-management" data-testid="tgmd-collab-management"><summary>测评信息{{organizer?'与管理':''}}</summary><p>{{assessment.className}} · {{assessment.date}}</p><KdlButton v-if="organizer" :disabled="!available" data-testid="tgmd-collab-status" @click="open('finish',$event)">{{assessment.status==='completed'?'重新开放测评':'完成整场测评'}}</KdlButton></details>
      </template>
    </KdlScrollRegion>
    <KdlActionBar label="协作测评操作" :layout="tab==='teachers'&&!organizer?'flow':'two-column'" class="collab-footer"><KdlButton v-if="tab==='mine'" tone="blue" @click="showUnassigned">领取学生</KdlButton><KdlButton v-else-if="tab==='all'&&organizer" tone="blue" @click="tab='teachers'">安排老师</KdlButton><KdlButton v-else-if="tab==='all'" tone="blue" @click="showUnassigned">领取学生</KdlButton><KdlButton v-else-if="organizer" tone="blue" :disabled="!available||assessment.status!=='ongoing'" data-testid="tgmd-invite-teacher" @click="open('invite',$event)">邀请老师</KdlButton><KdlButton data-testid="tgmd-collab-report" @click="emit('report')">本场报告</KdlButton></KdlActionBar>
  </div>
  <KdlDialog v-if="dialogMode" ref="dialog" :title="dialogTitle" :trigger="trigger" variant="anchored" :before-close="reason=>reason==='submit'||!busy" @closed="dialogMode=''">
    <div class="collab-dialog collab-dialog--teachers">
      <h2 class="collab-invite-title">{{dialogTitle}}</h2>
      <KdlScrollRegion label="协作操作详情" class="collab-scroll">
        <TeacherInviteList v-if="dialogMode==='invite'" :teachers="inviteRows" :disabled="!available||!organizer||assessment.status!=='ongoing'" @invite="inviteTeacher" />
        <template v-else-if="dialogMode==='finish'"><p>已完成 {{summary.complete}} 人，部分完成 {{summary.partial}} 人，未测 {{summary.unstarted}} 人。</p><KdlNotice state="normal">{{assessment.status==='completed'?'重新开放后，原负责老师可继续补测，已有成绩保持。':'完成后所有老师暂停评分；原成绩和缺项保持，需要补测可重新开放。'}} 尚未同步到服务器的成绩不会自动算作已汇总。</KdlNotice></template>
        <template v-else><p v-if="selectedStudent" class="collab-selected-student">{{studentName(selectedStudent)}}</p><p v-if="dialogMode==='handoff'" class="collab-handoff-hint">对方接受后生效；等待期间暂停评分，可取消。</p><TeacherActionList :teachers="teacherRows" :disabled="!available" :mode="dialogMode" :label="dialogTitle" test-id="tgmd-teacher-action-list" row-test-id-prefix="tgmd-teacher-action-row-" action-test-id-prefix="tgmd-teacher-action-" @action="chooseTeacher" /></template>
        <KdlNotice v-if="error" state="error">{{error}}</KdlNotice>
      </KdlScrollRegion>
      <KdlActionBar v-if="dialogMode!=='finish'" label="完成老师操作" layout="flow" class="collab-footer"><KdlButton :disabled="busy" :data-testid="dialogMode==='invite'?'tgmd-invite-done':'tgmd-teacher-action-done'" @click="dialog?.close('back')">完成</KdlButton></KdlActionBar>
      <KdlActionBar v-else label="确认协作操作" layout="two-column" class="collab-footer"><KdlButton :disabled="busy" @click="dialog?.close('back')">取消</KdlButton><KdlButton tone="green" priority="primary" :busy="busy" :disabled="!available" data-testid="tgmd-collab-confirm" @click="submit">确认</KdlButton></KdlActionBar>
    </div>
  </KdlDialog>
</template>

<style scoped>
.collab-invite-title{flex:none;margin:0;padding:18px 16px 4px;font-size:18px;line-height:1.5}
.collab-dialog.collab-dialog--teachers .collab-scroll{display:block;padding:0 16px 10px;flex:1 1 auto}
.collab-selected-student{margin:4px 0 6px;font-size:14px;line-height:1.5}
.collab-handoff-hint{margin:4px 0 8px;font-size:12px;line-height:1.6;color:var(--kdl-ui-muted)}
.tgmd-collaboration-panel{display:flex;flex:1;min-width:0;min-height:0;flex-direction:column;overflow:hidden}.collab-context{padding:4px var(--kdl-ui-page-inset)}.collab-context p,.collab-card p{font-size:13px;line-height:1.65;color:var(--kdl-ui-muted);margin:5px 0}.collab-tabs{margin:4px var(--kdl-ui-page-inset) 8px}.collab-notice{margin:4px var(--kdl-ui-page-inset);flex:none}.collab-scroll{flex:1;min-height:0;min-width:0;padding:8px var(--kdl-ui-page-inset) 16px}.collab-card{background:var(--kdl-ui-surface,#fff);border:1px solid var(--kdl-ui-line);border-radius:16px;padding:16px;margin-bottom:12px;min-width:0}.collab-heading{display:flex;align-items:center;justify-content:space-between;gap:10px}.collab-heading strong{font-size:16px;overflow-wrap:anywhere;min-width:0}.collab-heading>span{flex:none;font-size:12px;color:var(--kdl-ui-green)}.collab-card-actions{padding:8px 0 0;gap:8px}.collab-pending{color:var(--kdl-ui-blue)!important}.collab-more summary{font-size:12px;color:var(--kdl-ui-muted);min-height:44px;display:flex;align-items:center;cursor:pointer}.collab-more summary:after{content:'⌄';margin-left:6px}.collab-footer{flex:none;border-top:1px solid var(--kdl-ui-line);background:var(--kdl-ui-canvas);padding:10px var(--kdl-ui-page-inset) max(10px,env(safe-area-inset-bottom));gap:10px}.collab-footer :deep([data-kdl-ui=button]){min-height:44px}.collab-dialog{display:flex;flex:1;min-height:0;max-height:100%;flex-direction:column;overflow:hidden}.collab-dialog .collab-scroll{display:grid;gap:16px}.collab-incoming{border-color:var(--kdl-ui-blue)}
.tgmd-collaboration-panel>.collab-footer,.collab-dialog>.collab-footer{padding:10px var(--kdl-ui-page-inset) max(12px,env(safe-area-inset-bottom));gap:10px}
.collab-context{flex:none;margin:0;padding:3px var(--kdl-ui-page-inset) 6px;font-size:12px;line-height:1.5;color:var(--kdl-ui-muted);overflow-wrap:anywhere}.collab-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:12px}.collab-stats>div{display:grid;gap:3px;padding:9px 6px;border:1px solid var(--kdl-ui-line);border-radius:12px;background:var(--kdl-ui-surface,#fff);text-align:center}.collab-stats b{font-size:21px;line-height:1.2;font-variant-numeric:tabular-nums}.collab-stats span{font-size:11px;color:var(--kdl-ui-muted)}.collab-filters{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px}.collab-filters :deep([data-kdl-ui=button]){flex:1;min-width:0;min-height:36px;padding:6px 8px;border-radius:999px;font-size:12px}.collab-other{margin:7px 0;font-size:11px;line-height:1.6;color:var(--kdl-ui-muted)}
.collab-student-card{padding:13px;margin-bottom:10px}.collab-student-heading{display:flex;align-items:center;gap:9px;min-width:0}.collab-number{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;flex:none;min-width:38px;max-width:64px;min-height:38px;padding:4px 6px;border:1px solid color-mix(in srgb,var(--kdl-ui-green) 25%,transparent);border-radius:11px;background:var(--kdl-ui-green-soft);color:var(--kdl-ui-green);font-size:14px;font-weight:700;overflow-wrap:anywhere}.collab-number[data-tone=blue]{color:var(--kdl-ui-blue);background:var(--kdl-ui-blue-soft);border-color:color-mix(in srgb,var(--kdl-ui-blue) 25%,transparent)}.collab-number[data-tone=red]{color:var(--kdl-ui-red);background:var(--kdl-ui-red-soft);border-color:color-mix(in srgb,var(--kdl-ui-red) 25%,transparent)}.collab-student-identity{flex:1;min-width:0}.collab-student-identity strong{font-size:16px;line-height:1.5;overflow-wrap:anywhere}.collab-student-identity p{margin:4px 0 0;font-size:11px;line-height:1.6;color:var(--kdl-ui-muted);overflow-wrap:anywhere}.collab-student-heading :deep([data-kdl-ui=button]){flex:none;min-height:40px;min-width:40px;padding-inline:8px;font-size:13px}.collab-student-heading :deep(.collab-more-toggle){min-width:36px;font-size:22px;padding-inline:4px}.collab-student-card>.collab-score-meta{font-size:12px;margin:10px 0 6px;line-height:1.5}.collab-student-progress{margin:0 0 12px}.collab-student-progress :deep(.kdl-progress__label),.collab-student-progress :deep(.kdl-progress__value){display:none}.collab-student-progress :deep(.kdl-progress__track){block-size:5px}.collab-student-card .collab-card-actions{padding:0;gap:9px;background:transparent}.collab-card-actions :deep([data-kdl-ui=button]){min-height:44px;font-size:14px}.collab-student-row{min-width:0;padding:12px 0;border-bottom:1px solid var(--kdl-ui-line)}.collab-student-row .collab-student-heading{gap:8px}.collab-student-row .collab-student-identity strong{font-size:14px}.collab-student-row>.collab-pending{font-size:12px;line-height:1.6;margin:8px 0}.collab-expanded{display:grid;gap:12px;margin-top:12px;padding-top:12px;border-top:1px solid var(--kdl-ui-line)}.collab-extra-actions{padding:0;gap:8px;background:transparent}.collab-extra-actions :deep([data-kdl-ui=button]){min-height:40px;font-size:13px}.collab-member{margin-bottom:10px;padding:14px;border:1px solid var(--kdl-ui-line);border-radius:15px;background:var(--kdl-ui-surface,#fff)}.collab-member .collab-heading strong{font-size:15px}.collab-member .collab-heading>span{font-size:11px}.collab-management{border-top:1px solid var(--kdl-ui-line);margin-top:12px;color:var(--kdl-ui-muted);font-size:12px}.collab-management>summary{display:flex;align-items:center;min-height:44px;cursor:pointer;list-style:none}.collab-management>summary::-webkit-details-marker{display:none}.collab-management>summary:after{content:'⌄';margin-left:auto}.collab-management p{line-height:1.6;overflow-wrap:anywhere}.collab-management :deep([data-kdl-ui=button]){margin:4px 0 10px}
@media(max-width:350px){.collab-student-row .collab-student-heading{gap:6px}.collab-student-heading :deep([data-kdl-ui=button]){min-width:36px;padding-inline:6px}.collab-student-heading :deep(.collab-more-toggle){min-width:30px;padding-inline:3px}.collab-filters{gap:5px}.collab-filters :deep([data-kdl-ui=button]){font-size:11px;padding-inline:5px}}
.collab-filters :deep([data-kdl-ui=button]),.collab-student-heading :deep([data-kdl-ui=button]),.collab-extra-actions :deep([data-kdl-ui=button]){min-height:44px}.collab-student-heading :deep(.collab-more-toggle){min-width:44px}
</style>
