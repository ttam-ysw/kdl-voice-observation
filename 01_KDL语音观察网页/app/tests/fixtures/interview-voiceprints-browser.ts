import { createApp, h, ref, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { ApiClient } from '../../frontend-pilot/src/api.ts';
import { useClassroomStore } from '../../frontend-pilot/src/stores/classroom.ts';
import { useMaterialsStore } from '../../frontend-pilot/src/stores/materials.ts';
import { useInterviewStore } from '../../frontend-pilot/src/stores/interviews.ts';
import InterviewVoiceprints from '../../frontend-pilot/src/components/InterviewVoiceprints.vue';
import KdlDialogHost from '../../frontend-pilot/src/ui/components/KdlDialogHost.vue';
import '../../frontend-pilot/src/ui/tokens.css';
import '../../frontend-pilot/src/pilot.css';

const config = await (await fetch('/fixture-config.json')).json(), pinia = createPinia(); setActivePinia(pinia);
const classes = useClassroomStore(), materials = useMaterialsStore(), interviews = useInterviewStore();
classes.workspace = config.workspace; classes.details[config.classroom.id] = config.classroom;
materials.snapshot = config.materials;
const api = new ApiClient(); api.csrf = 'fictional-ui-csrf'; materials.configure(api);
await interviews.refresh(config.classroom.id);
const key = ref(0);
const fixture = {
  async scenario(name: string) { await fetch('/fixture-scenario', { method: 'POST', body: JSON.stringify({ name }) }); await interviews.refresh(); key.value++; await nextTick(); },
  async recover(){await interviews.speech('recover',config.interviewId,{profileId:interviews.profiles[0]?.id});},
  snapshot() { return { profile: interviews.profiles[0], error: interviews.error, notice: interviews.notice, busy: interviews.busy }; },
};
createApp({ render: () => h('main', { class: 'pilot-app', style: 'width:100%;height:100dvh;box-sizing:border-box;padding:12px;display:flex;flex-direction:column;min-width:0' }, [
  h(InterviewVoiceprints, { key: key.value, classroom: config.classroom, member: config.workspace.member, interviewId: config.interviewId }),
  h('p', { 'data-testid': 'fixture-error', role: 'status', style: 'flex:none;overflow-wrap:anywhere;font-size:12px' }, interviews.error || interviews.notice),
  h(KdlDialogHost),
]) }).use(pinia).mount('#app');
Object.assign(window, { interviewVoiceprintFixture: fixture });
