import { createAudioRecorder } from './media-recorder.mjs';

/** A foreground microphone session owns the master stream; each recording uses a clone. */
export function createPreparedMicrophone({onState=()=>{}}={}) {
  const encoder=createAudioRecorder();let master=null,pending=null,wanted=false,disposed=false,blocked=false;
  const live=()=>!!master?.getAudioTracks().some(t=>t.readyState==='live'&&t.enabled&&!t.muted);
  function publish(){onState(live()?'ready':'unavailable');}
  function release(){master?.getTracks().forEach(t=>t.stop());master=null;publish();}
  async function prepare(){
    wanted=true;blocked=false;if(live()){publish();return;}if(pending)return pending;
    pending=(async()=>{
      onState('preparing');if(!isSecureContext||!navigator.mediaDevices?.getUserMedia||!globalThis.MediaRecorder)throw Error('此浏览器不能录音，请在支持麦克风的微信版本或系统浏览器打开。');
      const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
      if(disposed){stream.getTracks().forEach(t=>t.stop());throw Error('页面已关闭。');}
      if(!stream.getAudioTracks().some(t=>t.readyState==='live')){stream.getTracks().forEach(t=>t.stop());throw Error('没有取得可用麦克风，请重新准备。');}
      master?.getTracks().forEach(t=>t.stop());master=stream;
      for(const track of stream.getAudioTracks()){track.addEventListener('ended',publish);track.addEventListener('mute',publish);track.addEventListener('unmute',publish);}
      const probe=encoder.start(stream.clone(),{waitForStart:true});await probe.ready;await new Promise(r=>setTimeout(r,900));const sample=await probe.stop('released');
      if(!sample.playable||!live())throw Error('麦克风自检未完成，请重新准备。');publish();
    })().catch(e=>{blocked=e.name==='NotAllowedError'||e.name==='NotFoundError'||e.name==='SecurityError';release();onState('unavailable',e.name==='NotAllowedError'?'请允许微信浏览器使用麦克风，再点准备。':e.message);throw e;}).finally(()=>pending=null);
    return pending;
  }
  async function recover(){if(disposed||document.hidden||!wanted||blocked)return;if(live()){publish();return;}try{await prepare();}catch{}}
  const timer=setInterval(()=>{if(!document.hidden&&wanted&&!live()&&!pending)void recover();},3000);
  const visibility=()=>{if(!document.hidden)void recover();else if(!live())publish();};
  window.addEventListener('focus',recover);window.addEventListener('pageshow',recover);document.addEventListener('visibilitychange',visibility);
  return {prepare,live,start(options={}){if(!live())throw Error('麦克风暂不可用，正在恢复，请稍后重试准备。');return encoder.start(master.clone(),{waitForStart:true,...options});},recover,
    destroy(){disposed=true;wanted=false;clearInterval(timer);release();window.removeEventListener('focus',recover);window.removeEventListener('pageshow',recover);document.removeEventListener('visibilitychange',visibility);}};
}
