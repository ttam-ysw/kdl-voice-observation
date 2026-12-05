import { createApp, h, ref } from 'vue';
import StudentDeck from '../../../app/frontend-pilot/src/components/StudentDeck.vue';
import { studentCardTone } from '../../../app/frontend-pilot/src/cards/palette.ts';
import LocalInterview from '../../../app/frontend-pilot/src/components/LocalInterview.vue';
import ObservationRecorder from '../../../app/frontend-pilot/src/components/ObservationRecorder.vue';
import { mountRecordPigment } from '../../../app/frontend-pilot/src/services/observation-paint.ts';
import '../../../app/frontend/m021.css';
import '../../../app/frontend-pilot/src/ui/tokens.css';
import { setDemoStudent } from './interview-fixture.js';

export function paintRecord(element,splash){
  const paint=mountRecordPigment(element,splash,()=>{});
  const timer=setTimeout(()=>paint.complete(),850);
  return ()=>{clearTimeout(timer);paint.destroy()};
}

export function mountRecorder(host,{begin,finish,cancel,phase,announce}){
  const locked=ref(false),view=ref(null);
  const adapter={adoptPrepared:()=>true,prepare:async()=>{},begin:async()=>{begin();return {startedAt:performance.now()}},
    finish:async(_attempt,elapsed,outcome,reason)=>finish(elapsed,outcome,reason),cancel:async()=>cancel(),interrupt:()=>{}};
  createApp({setup:()=>()=>h(ObservationRecorder,{ref:view,adapter,available:true,locked:locked.value,preparationLocked:locked.value,
    onPhase:phase,onAnnounce:announce,onNotice:text=>{if(text)announce(text)}})}).mount(host);
  return {lock:value=>{locked.value=value},focus:()=>view.value.button?.focus({preventScroll:true})};
}

export function mountInterview(element,students) {
  const view=ref(null);
  const snapshot={classTitle:'传接球与同伴配合',subjects:students,ended:false,guidanceState:{phase:'P2',focus:[]}};
  const controller={snapshot:()=>snapshot,subscribe:()=>()=>{}};
  setDemoStudent(students[0].id);
  createApp({setup:()=>()=>h(LocalInterview,{ref:view,controller,classId:'fictional-passing',owner:'示例观察员',hiddenEntry:true})}).mount(element);
  return trigger=>view.value.openFrom(trigger);
}

export function mount(host, students, chosen, onChange) {
  const selected = ref(new Set(chosen));
  const app = createApp({
    setup() {
      return () => h(StudentDeck, {
        label: '观察对象',
        cards: students.map((student, index) => ({
          ...student, number: index + 1, tone: studentCardTone(index),
          selected: selected.value.has(student.id),
        })),
        onSelect(card) {
          const next = new Set(selected.value);
          if (next.has(card.id)) next.delete(card.id);
          else next.add(card.id);
          selected.value = next;
          onChange([...next]);
        },
      });
    },
  });
  app.mount(host);
  return () => app.unmount();
}
