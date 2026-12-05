import { reactive, computed, watch } from 'vue';

export type Student = { id:string; name:string; number:number; tone:string };
export type Person = { id:string; name:string; role:'admin'|'observer'; account:string };
export type Participation = { id:string; state:'ready'|'observing'|'paused'|'completed'; started:boolean; phase:number };
export type RecordItem = { id:string; studentId:string; author:string; text:string; firstText:string; at:string; indicator:string; direction:string; revisions:string[] };
export type Lesson = { id:string; title:string; kind:'online'|'local'; visibility:'public'|'invited'; status:'open'|'closed'; owner:string; start:string; end:string; rosterId:string; students:Student[]; selected:string[]; indicators:string[]; members:Participation[]; assignments:Record<string,string>; absent:string[]; invitations:{id:string; memberId:string; status:'pending'|'accepted'|'declined'|'withdrawn'}[]; handoffs:{id:string; studentId:string; from:string; to:string; status:'pending'|'accepted'|'declined'|'cancelled'}[]; records:RecordItem[]; log:string[] };
type DemoData = { version:1; people:Person[]; rosters:{id:string; school:string; name:string; students:Student[]}[]; candidates:Student[]; lessons:Lesson[]; interviews:Record<string,unknown> };
export const storageKey='kdl-design:feature-trim-navigation-20261030-e7b3:v1';
export const uid=()=>crypto.randomUUID();
export const clone=<T>(value:T):T=>JSON.parse(JSON.stringify(value)) as T;
const names=['林一诺','陈子安','许思齐','沈知夏','陆星然','苏沐晴','顾子墨','温予安','唐乐言','江以宁'];
const students=names.map((name,i)=>({id:'s'+(i+1),name,number:i+1,tone:['green','blue','red'][i%3]!}));
export function seed():DemoData {
  const common={visibility:'public' as const,status:'open' as const,owner:'m0',start:'2026-10-30T14:00',end:'2026-10-30T14:40',rosterId:'r1',students:clone(students),selected:[],indicators:['合作交流','规则意识','运动技能'],absent:[],invitations:[],handoffs:[],records:[],log:[]};
  return {version:1,people:[{id:'m0',name:'演示管理员',role:'admin',account:'demo_admin'},{id:'m1',name:'周老师',role:'observer',account:'demo_zhou'},{id:'m2',name:'陈老师',role:'observer',account:'demo_chen'}],rosters:[{id:'r1',school:'星河小学（虚构）',name:'四年级2班',students:clone(students)}],candidates:clone(students),interviews:{},lessons:[
    {...clone(common),id:'sample',title:'足球 · 小组配合',kind:'online',members:['m0','m1','m2'].map(id=>({id,state:'ready',started:false,phase:0})),assignments:{s1:'m1',s2:'m1',s3:'m2'},records:[{id:'rec-sample',studentId:'s1',author:'m1',text:'林一诺接球后主动传给队友，并提醒同伴保持间距。',firstText:'林一诺接球后主动传给队友，并提醒同伴保持间距。',at:'14:08',indicator:'合作交流',direction:'正向',revisions:[]}]},
    {...clone(common),id:'local',title:'我的本地观察',kind:'local',owner:'m1',members:[{id:'m1',state:'ready',started:false,phase:0}],assignments:{}},
    {...clone(common),id:'history',title:'跳绳 · 合作练习',kind:'online',status:'closed',start:'2026-10-29T14:00',end:'2026-10-29T14:40',members:[{id:'m1',state:'completed',started:true,phase:3},{id:'m0',state:'completed',started:true,phase:3}],assignments:{s1:'m1'},records:[{id:'rec-history',studentId:'s1',author:'m1',text:'同伴跳绳失误后，林一诺鼓励同伴重新尝试。',firstText:'同伴跳绳失误后，林一诺鼓励同伴重新尝试。',at:'14:22',indicator:'合作交流',direction:'正向',revisions:[]}]}
  ]};
}
function read():DemoData { try {const value=JSON.parse(localStorage.getItem(storageKey)||'null');if(value?.version===1&&Array.isArray(value.lessons)&&Array.isArray(value.people)&&Array.isArray(value.rosters)&&Array.isArray(value.candidates)&&value.interviews)return value;}catch{}return seed(); }
export const data=reactive<DemoData>(typeof localStorage==='undefined'?seed():read());
export const ui=reactive({actor:'m1',classId:'sample',area:'classroom',scenario:'normal',simplified:true,persistenceError:false});
export const actor=computed(()=>data.people.find(p=>p.id===ui.actor)??{id:'',name:'未选择老师',role:'observer' as const,account:''});
export const current=computed(()=>data.lessons.find(c=>c.id===ui.classId)??data.lessons[0]!);
export const own=computed(()=>current.value.members.find(p=>p.id===ui.actor));
export const isAdmin=computed(()=>actor.value.role==='admin');
export const personName=(id:string)=>data.people.find(p=>p.id===id)?.name??'未分配';
export const studentName=(id:string,c=current.value)=>c.students.find(s=>s.id===id)?.name??'未选择';
export const stageNames=['热身准备','技能学练','比赛运用','放松访谈'];
export const stateNames={ready:'准备中',observing:'观察中',paused:'已暂退',completed:'已完成'};
export const writable=computed(()=>!!own.value&&own.value.state!=='completed'&&ui.scenario!=='readonly'&&(current.value.status==='open'||own.value.started));
export const canCollect=computed(()=>writable.value&&own.value?.state==='observing');
let applying=false;
watch(data,()=>{if(applying)return;try{localStorage.setItem(storageKey,JSON.stringify(data));ui.persistenceError=false;}catch{ui.persistenceError=true;}},{deep:true,flush:'sync'});
if(typeof window!=='undefined')window.addEventListener('storage',event=>{if(event.key!==storageKey||!event.newValue)return;try{const v=JSON.parse(event.newValue) as DemoData;if(v.version!==1||!Array.isArray(v.lessons))return;applying=true;Object.assign(data,v);}catch{ui.persistenceError=true;}finally{applying=false;}});
export function log(text:string,c=current.value){c.log.unshift(new Date().toLocaleTimeString('zh-CN',{hour12:false})+' · '+personName(ui.actor)+' · '+text);}
export function reset(){Object.assign(data,seed());if(!data.people.some(p=>p.id===ui.actor))ui.actor='m1';ui.classId='sample';ui.scenario='normal';ui.area='classroom';}
export function join(c=current.value,id=ui.actor){if(c.status!=='open'||c.members.some(m=>m.id===id))return false;c.members.push({id,state:'ready',started:false,phase:0});log('加入课堂',c);return true;}
export function canJoin(c:Lesson){return c.status==='open'&&(c.kind==='local'?c.owner===ui.actor:c.visibility==='public'||isAdmin.value||c.invitations.some(i=>i.memberId===ui.actor&&i.status==='pending'));}
export function finishPersonal(c=current.value){const m=c.members.find(p=>p.id===ui.actor);if(!m||!m.started)return;if(c.kind==='local')c.status='closed';m.state='completed';log('确认完成自己的观察',c);}
