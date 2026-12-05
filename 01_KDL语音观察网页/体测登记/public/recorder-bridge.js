import { createM021Recorder } from './ui-vendor/mobile-v1/_source/m021-recorder.js';
import { createM021PaintCard } from './ui-vendor/mobile-v1/_source/m021-paint-card.js';
import { createPreparedMicrophone } from './microphone.js';

export function createFitnessRecorder({host,stage,context,onCapture,onState=()=>{},onNotice=()=>{}}){
  let control,session=null,captureContext=null;const paints=new Map();
  const microphone=createPreparedMicrophone({onState(state,message){
    control?.setAvailability(state==='ready');onState(state,message,'microphone');
  }});
  const adapter={
    prepare:()=>microphone.prepare(),
    async begin(){captureContext=context();session=microphone.start({onInterrupt(reason){if(reason!=='max_duration_reached')void control.interrupt();}});await session.ready;return {startedAt:session.monotonicStartedAt};},
    async cancel(){const active=session;session=null;if(active)await active.stop('user_cancelled');onNotice('已取消本条录音。');},
    async interrupt(){const active=session;session=null;if(active)await active.stop('page_hidden');},
    async finish(_attempt,elapsed,outcome,reason){
      const active=session;session=null;if(!active)throw Error('录音尚未开始。');
      const splash=control.snapshotPaint(),result=await active.stop(reason==='release'?'released':reason==='max-duration'?'max_duration_reached':'page_hidden');
      const id=crypto.randomUUID(),item={id,sequence:stage.childElementCount+1,paintPhase:'saving',reason:''};
      const card=createM021PaintCard(item,splash);stage.append(card.root);paints.set(id,card);
      try{await onCapture({id,result,context:captureContext,elapsed,outcome,startedAt:active.startedAt});card.update({...item,paintPhase:'transcribing'});}
      catch(e){card.update({...item,paintPhase:'review',reason:e.message||'待核对'});onNotice(e.message||'本次保存未完成。',true);throw e;}
    }
  };
  control=createM021Recorder({adapter,paint:true,onNotice,onState(phase){control.button.classList.toggle('recording',phase==='recording');onState(phase,undefined,'recorder');}});
  control.button.id='record';control.button.querySelector('.m021-record-label').lastElementChild.id='record-label';host.append(control.element);
  return {control,microphone,prepare:()=>control.prepare(),complete(id){const card=paints.get(id);if(!card)return;const target=document.createElement('div');target.className='voice-result-card';target.textContent='识别完成 · 已保存';stage.append(target);card.completeInto(target);card.root.remove();setTimeout(()=>{card.destroy();paints.delete(id);target.remove();},1800);},
    setBusy(value){control.setLocked(value,{preparationLocked:false});control.button.setAttribute('aria-busy',String(value));if(value)control.button.querySelector('#record-label').textContent='正在识别…';},
    interrupt:()=>control.interrupt(),destroy(){control.destroy();microphone.destroy();for(const card of paints.values())card.destroy();paints.clear();}};
}
