import { reactive, watch } from 'vue';
import type { TgmdAssessment, TgmdAssessmentStudent, TgmdRoster } from '../../../contracts/tgmd-contracts.ts';
import { applyTgmdRosterChanges, TGMD_RULE_VERSION, validTgmdStudentProfile } from '../../../contracts/tgmd-contracts.ts';
import { newAssessmentStudent, validDate } from '../../src/tgmd/domain.ts';
import { data, ui, personName } from './demo-state.ts';

export type DemoTgmdAssessment = TgmdAssessment & {
  mode: 'personal' | 'team';
  members: {id:string;displayName:string;role:'organizer'|'scorer';joinedAt:string}[];
  assignments: Record<string,{memberId:string;epoch:number}>;
  /** Local demo edit counter. Initial or pre-counter snapshots start at zero; this is not a server version. */
  studentVersions: Record<string,number>;
  studentAuthors: Record<string,string[]>;
  invitations: {id:string;to:string;status:'pending'|'accepted'|'declined'|'cancelled'}[];
  handoffs: {id:string;studentId:string;from:string;to:string;status:'pending'|'accepted'|'declined'|'cancelled'}[];
};
export type TgmdDemoPage = 'list'|'create'|'rosters'|'roster'|'assessment'|'manage'|'score'|'report';
type Draft = {id:string;owner:string;name:string;date:string;rosterId:string;mode:'personal'|'team';students:string[]};
export type TgmdDemoLocation={page:TgmdDemoPage;assessmentId:string;studentId:string;rosterId:string;filter:string;tab:string;reportOrigin:'score'|'assessment'|'manage';rosterOrigin:'list'|'create'|'manage'};
type State = {version:1;rosters:TgmdRoster[];assessments:DemoTgmdAssessment[];draft:Draft|null;drafts:Record<string,Draft>;view:TgmdDemoLocation&{history?:TgmdDemoLocation[]}};
export const tgmdStorageKey='kdl-design:feature-trim-navigation-20261030-e7b3:tgmd:v1';
export const copy=<T>(value:T):T=>JSON.parse(JSON.stringify(value)) as T;
export const newId=()=>crypto.randomUUID();
export const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
function seed():State {
  const names=['林晓晴','周亦辰','陈星禾','许安然','赵沐阳','宋知遥'];
  const roster:TgmdRoster={id:'tg-r1',ownerId:'m1',version:1,schoolName:'青禾小学（虚构）',className:'二年级2班',archived:false,students:names.map((name,i)=>({id:'tg-s'+(i+1),name,number:String(i+1).padStart(3,'0'),sex:i%2?'male':'female',birthDate:`2019-0${i+1}-15`}))};
  const make=(id:string,name:string,status:'ongoing'|'completed'):DemoTgmdAssessment=>({id,name,status,mode:'team',date:'2026-10-30',ownerId:'m1',version:1,rosterId:roster.id,rosterVersion:1,schoolName:roster.schoolName,className:roster.className,teacherName:'周老师',ruleVersion:TGMD_RULE_VERSION,archived:false,createdAt:'2026-10-30T08:00:00Z',updatedAt:'2026-10-30T08:00:00Z',students:roster.students.map(newAssessmentStudent),members:[{id:'m1',displayName:'周老师',role:'organizer',joinedAt:'2026-10-30'},{id:'m2',displayName:'陈老师',role:'scorer',joinedAt:'2026-10-30'}],assignments:Object.fromEntries(roster.students.map((s,i)=>[s.id,{memberId:i===2?'':i===1?'m2':'m1',epoch:1}])),studentVersions:{},studentAuthors:{},invitations:[],handoffs:[]});
  const live=make('tg-autumn','秋季动作发展测评','ongoing');
  live.students[0]!.scores=Array.from({length:100},(_,i)=>[2,3,35,78].includes(i)?null:i%7===0?0:1);
  live.students[1]!.scores=Array.from({length:100},(_,i)=>i%6===0?0:1);
  live.students[3]!.attendance='absent';live.studentAuthors={'tg-s1':['m1'],'tg-s2':['m2']};
  const done=make('tg-spring','春季测评 · 已完成样例','completed');done.date='2026-05-20';done.students.forEach(s=>{s.scores=Array.from({length:100},(_,i)=>i%5===0?0:1);done.assignments[s.id]={memberId:'m1',epoch:1};done.studentAuthors[s.id]=['m1'];});
  const admin=make('tg-admin','我的个人测评 · 演示','ongoing');admin.ownerId='m0';admin.mode='personal';admin.teacherName='演示管理员';admin.members=[{id:'m0',displayName:'演示管理员',role:'organizer',joinedAt:'2026-10-30'}];admin.students=admin.students.slice(0,3);admin.assignments=Object.fromEntries(admin.students.map(s=>[s.id,{memberId:'m0',epoch:1}]));admin.students[0]!.scores=copy(live.students[0]!.scores);admin.studentAuthors={'tg-s1':['m0']};
  return completeVersions({version:1,rosters:[roster],assessments:[live,done,admin],draft:null,drafts:{},view:{page:'list',assessmentId:'',studentId:'',rosterId:roster.id,filter:'ongoing',tab:'mine',reportOrigin:'assessment',rosterOrigin:'list'}});
}
function completeVersions(value:State){value.drafts??={};for(const a of value.assessments){a.studentVersions??={};for(const s of a.students)if(!Number.isInteger(a.studentVersions[s.id]))a.studentVersions[s.id]=0;}return value;}
function read():State {try{const v=JSON.parse(localStorage.getItem(tgmdStorageKey)||'null') as State;if(v?.version===1&&Array.isArray(v.assessments)&&Array.isArray(v.rosters)&&v.view)return completeVersions(v);}catch{}return seed();}
export const tgmd=reactive<State>(typeof localStorage==='undefined'?seed():read());
export const tgmdSave=reactive({error:false});
watch(()=>ui.actor,()=>{if(tgmd.draft)tgmd.drafts[tgmd.draft.owner]=copy(tgmd.draft);tgmd.draft=tgmd.drafts[ui.actor]?copy(tgmd.drafts[ui.actor]!):null;},{flush:'sync'});
let applying=false;
watch(tgmd,()=>{if(applying)return;try{localStorage.setItem(tgmdStorageKey,JSON.stringify(tgmd));tgmdSave.error=false;}catch{tgmdSave.error=true;}},{deep:true,flush:'sync'});
if(typeof window!=='undefined')window.addEventListener('storage',e=>{if(e.key!==tgmdStorageKey||!e.newValue)return;try{const v=JSON.parse(e.newValue) as State;if(v.version!==1||!Array.isArray(v.assessments)||!v.view)return;applying=true;Object.assign(tgmd,completeVersions(v));}catch{tgmdSave.error=true;}finally{applying=false;}});
export function resetTgmdDemo(){Object.assign(tgmd,seed());}
export const canAccess=(a:DemoTgmdAssessment)=>a.ownerId===ui.actor||a.mode==='team'&&a.members.some(m=>m.id===ui.actor);
export const isOrganizer=(a:DemoTgmdAssessment)=>a.ownerId===ui.actor;
export const canWrite=()=>!['readonly','saving','unknown'].includes(ui.scenario)&&data.people.some(p=>p.id===ui.actor);
export const handoffFor=(a:DemoTgmdAssessment,id:string)=>a.handoffs.find(h=>h.studentId===id&&h.status==='pending');
export const canEdit=(a:DemoTgmdAssessment,s:TgmdAssessmentStudent)=>canWrite()&&canAccess(a)&&a.status==='ongoing'&&a.assignments[s.id]?.memberId===ui.actor&&!handoffFor(a,s.id);
const requireThat=(condition:unknown,message:string)=>{if(!condition)throw Error(message);};
function available(a:DemoTgmdAssessment){requireThat(canWrite(),'当前为只读模式。');requireThat(canAccess(a),'请先接受邀请，加入本场测评。');}
export function touch(a:DemoTgmdAssessment){a.version++;a.updatedAt=new Date().toISOString();}
export function startDraft(){requireThat(canWrite(),'当前为只读模式。');if(!tgmd.draft||tgmd.draft.owner!==ui.actor){const r=tgmd.rosters.find(r=>!r.archived);tgmd.draft={id:newId(),owner:ui.actor,name:'',date:today(),mode:'team',rosterId:r?.id??'',students:r?.students.map(s=>s.id)??[]};}}
export function validateAssessmentDraft(){
  const d=tgmd.draft;requireThat(canWrite()&&d?.owner===ui.actor,'请使用创建本场的老师身份。');if(!d)throw Error('请先填写测评信息。');
  const r=tgmd.rosters.find(r=>r.id===d.rosterId&&!r.archived);requireThat(r,'请选择有效班级。');requireThat(d.name.trim(),'请填写测评名称。');requireThat(validDate(d.date),'请填写完整的测评日期。');
  const students=r!.students.filter(s=>d.students.includes(s.id));requireThat(students.length,'请至少选择一位学生。');requireThat(students.every(s=>!s.birthDate||s.birthDate<=d.date),'测评日期不能早于学生出生日期。');
  return {d,r:r!,students};
}
export function createAssessment(){
  const {d,r,students}=validateAssessmentDraft();
  const at=new Date().toISOString(),a:DemoTgmdAssessment={id:d.id,ownerId:ui.actor,name:d.name.trim(),date:d.date,mode:d.mode,status:'ongoing',version:1,rosterId:r!.id,rosterVersion:r!.version,students:students.map(s=>newAssessmentStudent(copy(s))),schoolName:r!.schoolName,className:r!.className,teacherName:personName(ui.actor),ruleVersion:TGMD_RULE_VERSION,archived:false,createdAt:at,updatedAt:at,members:[{id:ui.actor,displayName:personName(ui.actor),role:'organizer',joinedAt:at}],assignments:Object.fromEntries(students.map(s=>[s.id,{memberId:d.mode==='personal'?ui.actor:'',epoch:0}])),studentVersions:{},studentAuthors:{},invitations:[],handoffs:[]};
  a.studentVersions=Object.fromEntries(a.students.map(s=>[s.id,0]));tgmd.assessments.push(a);delete tgmd.drafts[ui.actor];tgmd.draft=null;return a;
}
export function saveRoster(next:TgmdRoster){
  requireThat(canWrite(),'当前为只读模式。');requireThat(next.ownerId===ui.actor||data.people.find(p=>p.id===ui.actor)?.role==='admin','只有班级建立者或管理员可以编辑名单。');
  requireThat(next.className.trim()&&next.schoolName.trim(),'请填写学校与班级。');requireThat(next.students.length&&next.students.length<=500,'每班需有1至500位学生。');
  requireThat(next.students.every(s=>s.name.trim()&&s.number.trim()&&validTgmdStudentProfile({sex:s.sex,birthDate:s.birthDate})),'请核对学生姓名、编号和出生日期。');requireThat(new Set(next.students.map(s=>s.number.trim())).size===next.students.length,'同班编号不能重复。');
  const original=tgmd.rosters.find(r=>r.id===next.id),assessments=copy(tgmd.assessments);
  for(const a of assessments){if(a.rosterId!==next.id||a.status!=='ongoing')continue;const result=applyTgmdRosterChanges({...a,ownerId:next.ownerId},original,next);if(result.issue)throw Error(result.issue==='birthDate'?'生日晚于进行中测评日期，请核对。':'编号与进行中测评的另一位学生重复。');if(result.studentIds.length)touch(a);}
  next.version=(original?.version??0)+1;next.className=next.className.trim();next.schoolName=next.schoolName.trim();next.students.forEach(s=>{s.name=s.name.trim();s.number=s.number.trim();});
  if(original)tgmd.rosters.splice(tgmd.rosters.indexOf(original),1,copy(next));else tgmd.rosters.push(copy(next));tgmd.assessments=assessments;
}
export function invite(a:DemoTgmdAssessment,to:string){available(a);requireThat(isOrganizer(a)&&a.mode==='team'&&a.status==='ongoing','只有进行中协作测评的组织者可以邀请。');requireThat(data.people.some(p=>p.id===to),'该老师不存在。');requireThat(!a.members.some(m=>m.id===to)&&!a.invitations.some(i=>i.to===to&&i.status==='pending'),'老师已加入或正在等待接受。');a.invitations.push({id:newId(),to,status:'pending'});touch(a);}
export function respondInvite(a:DemoTgmdAssessment,id:string,action:'accepted'|'declined'|'cancelled'){
  requireThat(canWrite()&&a.status==='ongoing','本场已结束或当前为只读模式。');const i=a.invitations.find(i=>i.id===id);requireThat(i?.status==='pending','邀请已处理。');requireThat(action==='cancelled'?isOrganizer(a):i?.to===ui.actor,'只有邀请接收者可以接受或拒绝。');i!.status=action;
  if(action==='accepted'&&!a.members.some(m=>m.id===ui.actor))a.members.push({id:ui.actor,displayName:personName(ui.actor),role:'scorer',joinedAt:new Date().toISOString()});touch(a);
}
export function assign(a:DemoTgmdAssessment,id:string,to=ui.actor){available(a);requireThat(a.status==='ongoing'&&!a.assignments[id]?.memberId&&!handoffFor(a,id),'学生已分配或本场已结束。');requireThat(to===ui.actor||isOrganizer(a),'只有组织者可以分配给其他老师。');requireThat(a.students.some(s=>s.id===id)&&a.members.some(m=>m.id===to),'请选择本场学生和已加入的老师。');a.assignments[id]={memberId:to,epoch:(a.assignments[id]?.epoch??0)+1};touch(a);}
export function sendHandoff(a:DemoTgmdAssessment,id:string,to:string){available(a);const s=a.students.find(s=>s.id===id);requireThat(s&&canEdit(a,s),'只有当前负责老师可以交接。');requireThat(to!==ui.actor&&a.members.some(m=>m.id===to),'请选择其他已加入老师。');a.handoffs.push({id:newId(),studentId:id,from:ui.actor,to,status:'pending'});a.assignments[id]!.epoch++;touch(a);}
export function respondHandoff(a:DemoTgmdAssessment,id:string,action:'accepted'|'declined'|'cancelled'){
  available(a);const h=a.handoffs.find(h=>h.id===id);requireThat(h?.status==='pending'&&a.status==='ongoing','交接已处理或本场已结束。');requireThat(action==='cancelled'?h?.from===ui.actor:h?.to===ui.actor,'请切换到交接接收老师处理。');if(action==='accepted')a.assignments[h!.studentId]!.memberId=h!.to;h!.status=action;a.assignments[h!.studentId]!.epoch++;touch(a);
}
export function setStatus(a:DemoTgmdAssessment){available(a);requireThat(isOrganizer(a),'只有本场组织者可以完成或重新开放。');requireThat(!a.handoffs.some(h=>h.status==='pending'),'请先处理或取消待交接学生。');a.status=a.status==='completed'?'ongoing':'completed';if(a.status==='completed')a.invitations.forEach(i=>{if(i.status==='pending')i.status='cancelled';});Object.values(a.assignments).forEach(v=>v.epoch++);touch(a);}
export function archive(a:DemoTgmdAssessment){available(a);requireThat(isOrganizer(a),'只有组织者可以归档或恢复。');requireThat(!a.handoffs.some(h=>h.status==='pending'),'请先处理待交接。');a.archived=!a.archived;touch(a);}
export function editStudent(a:DemoTgmdAssessment,id:string,patch:Partial<Pick<TgmdAssessmentStudent,'scores'|'missing'|'note'|'attendance'|'cursor'>>){
  available(a);const s=a.students.find(s=>s.id===id);requireThat(s&&canEdit(a,s),'当前不能修改这位学生，请核对负责人及本场状态。');if(patch.scores||patch.missing)requireThat(s!.attendance==='present','缺席或无法完成的学生不能继续评分。');Object.assign(s!,copy(patch));a.studentVersions[id]=(a.studentVersions[id]??0)+1;if(patch.scores||patch.missing){const authors=a.studentAuthors[id]??=[];if(!authors.includes(ui.actor))authors.push(ui.actor);}touch(a);
}

