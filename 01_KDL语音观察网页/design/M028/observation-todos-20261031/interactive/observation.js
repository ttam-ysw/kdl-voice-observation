const clipLengths={'record-1':5.9,'record-2':4.8,'record-3':6.3,'sample-0':6.9,'sample-1':5.3,'sample-2':5.2};
const demoAudio=new Audio();
let playingRow=null;
function audioClock(seconds){return '0:'+String(Math.round(seconds)).padStart(2,'0')}
function stopDemoAudio(){
  demoAudio.pause();
  if(!playingRow)return;
  const play=playingRow.querySelector('.mock-play');
  play.innerHTML=originalPlayIcon;
  play.setAttribute('aria-pressed','false');
  playingRow.querySelector('.mock-track').style.removeProperty('--progress');
  playingRow=null;
}
const originalPlayIcon=$('card').content.querySelector('.mock-play').innerHTML;
const openDemoInterview=KdlDemoCards.mountInterview($('interview-host'),students);
let selectedSample=0,lastSplash=null,releasePaint=null;
function currentSample(){
  if(assigned.includes(samples[selectedSample].student))return samples[selectedSample];
  const otherSample=samples.find(s=>assigned.includes(s.student));
  return otherSample||{student:assigned[0],skill:'support',text:initial[1].text,label:'同伴配合',clip:'record-2'};
}
function saveSample(sample){
  if(releasePaint)releasePaint();
  const key=sample.clip||'sample-'+samples.indexOf(sample);
  logs.unshift({id:Math.max(...logs.map(r=>r.id))+1,time:'刚刚',clip:key,text:sample.text,student:sample.student,
    skill:sample.skill,confirmed:true,status:'对象与内容已核对'});
  $('scroll').scrollTop=0;
  renderMain();
  if(lastSplash)releasePaint=KdlDemoCards.paintRecord($('records').firstElementChild,lastSplash);
  lastSplash=null;
}
function guideToRecorder(){
  selectedSample=0;
  $('rec-guide').hidden=false;
  nativeRecorder.focus();
}
const nativeRecorder=KdlDemoCards.mountRecorder($('recorder-host'),{
  begin(){stopDemoAudio();$('rec-guide').hidden=true;lastSplash=null},
  finish(elapsed,outcome){
    if(outcome==='review')recordSheet(outcome);
    else saveSample(currentSample());
  },
  cancel(){lastSplash=null},
  phase(name,splash){
    if(name==='saving')lastSplash=splash;
    for(const id of ['interview','exit','phase','menu'])$(id).disabled=['starting','recording','saving','cancelled'].includes(name);
  },
  announce:say,
});
function chooseScenario(){
  const options=samples.map((s,i)=>assigned.includes(s.student)?'<option value="'+i+'">'+s.label+'</option>':'').join('');
  if(!options){toast('本次选卡使用同伴配合示例。');return}
  sheet('演示录音内容','<p class="hint">下次按住说话时，用这段合成示例代替麦克风输入。</p><label class="field">示例情境<select id="scenario">'+options+'</select></label><button id="apply-scenario" class="primary">使用这段示例</button>');
  if(assigned.includes(samples[selectedSample].student))$('scenario').value=String(selectedSample);
  $('apply-scenario').onclick=()=>{selectedSample=Number($('scenario').value);closeSheet()};
}
function playRecord(record,row){
  const wasPlaying=playingRow===row;
  stopDemoAudio();
  if(wasPlaying)return;
  const key=record.clip||'record-'+record.id;
  playingRow=row;
  const play=row.querySelector('.mock-play');
  play.innerHTML='<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14m8-14v14"/></svg>';
  play.setAttribute('aria-pressed','true');
  demoAudio.src='media/'+key+'.wav';
  demoAudio.play().catch(()=>{if(playingRow===row){stopDemoAudio();toast('音频暂时无法播放，请重试。')}});
}
demoAudio.addEventListener('timeupdate',()=>{
  if(playingRow&&demoAudio.duration)playingRow.querySelector('.mock-track').style.setProperty('--progress',100*demoAudio.currentTime/demoAudio.duration+'%');
});
demoAudio.addEventListener('ended',stopDemoAudio);
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopDemoAudio()});
window.addEventListener('pagehide',stopDemoAudio);
