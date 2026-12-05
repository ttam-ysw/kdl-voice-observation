// Fictional browser fixture. It mounts the production Vue workspace and uses the
// production ApiClient/Pinia request path; the test owns the loopback responses.
import { createApp } from 'vue';
import { createPinia,setActivePinia } from 'pinia';
import InterviewWorkspace from '../../frontend-pilot/src/components/InterviewWorkspace.vue';
import { useClassroomStore } from '../../frontend-pilot/src/stores/classroom.ts';
import { useMaterialsStore } from '../../frontend-pilot/src/stores/materials.ts';
import { ApiClient } from '../../frontend-pilot/src/api.ts';
const classroom={id:'class-a',title:'虚构访谈课堂',status:'closed',visibility:'public',plannedStartAt:'2026-10-15T00:00:00Z',plannedEndAt:'2026-10-15T01:00:00Z',students:[{id:'student-a',number:1,name:'虚构小甲'},{id:'student-b',number:2,name:'虚构小乙'}],members:[{memberId:'author',observation:{state:'completed'}},{memberId:'reader',observation:{state:'completed'}},{memberId:'admin',observation:{state:'completed'}}],assignments:[],handoffs:[],indicatorIds:['U001'],captureLeases:[]};
let app:ReturnType<typeof createApp>|null=null;
function openAs(id:string,role:'observer'|'admin'='observer'){app?.unmount();const pinia=createPinia();setActivePinia(pinia);const member={id,role,displayName:id},classes=useClassroomStore(),materials=useMaterialsStore(),api=new ApiClient();api.csrf='fictional-csrf';materials.configure(api);classes.workspace={protocol:'kdl.online.v1',revision:1,member,members:[member,{id:'author',role:'observer',displayName:'虚构原作者'}],classes:[{...classroom,joined:true,canJoin:false,studentCount:2,memberCount:3}],rosters:[],invitations:[],indicators:[]};materials.snapshot={classroom,materials:[],interviews:[],bundles:[],state:null,serviceNotice:''};app=createApp(InterviewWorkspace,{classroom,member});app.use(pinia).mount('#app');}
Object.assign(window,{openAs});openAs('author');
