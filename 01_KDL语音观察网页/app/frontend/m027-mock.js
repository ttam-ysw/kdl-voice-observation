/** UI fixtures only. No network, microphone, storage or production adapter. */
export const scenes = [['normal','完整体验'],['empty','从第一条开始'],['pending','分析等待'],['error','分析失败'],['context','伤病与情境事实'],['unclear','对象待确认'],['long','较多记录']];
const technical = () => ({ id:'U007', title:'持球进攻技术的运用', evidence:'determinable', direction:'support', use:'usable', external:'未记录限制归因的外部因素', quote:'带球突破后将球传给队友', reason:'有明确的突破与传球技术行为。', accepted:false });
const tactical = () => ({ id:'U011', title:'比赛阅读能力', evidence:'determinable', direction:'support', use:'usable', external:'未记录限制归因的外部因素', quote:'随后跑向空当接应', reason:'传球后的空当选择和接应体现比赛中的判断。', accepted:false });
const persistence = () => ({ id:'U031', title:'比赛中坚持不懈', evidence:'determinable', direction:'not_evaluable', use:'context_only', external:'脚踝疼痛与教师休息指令限制归因', quote:'脚踝疼，教师让他到场边休息', reason:'明确涉及比赛中断，但不能据此判断学生是否坚持。', accepted:false });
const celebration = () => ({ id:'U037', title:'回应比赛结果', evidence:'determinable', direction:'reverse', use:'usable', external:'未记录限制归因的外部因素', quote:'表情平淡，没有庆祝', reason:'按当前指标规则默认反向；教师可结合记录调整。', accepted:false });
function fixture(n, type='multi') {
  const context = type === 'context', result = type === 'result';
  return { id:`r${n}`, sequence:n, at:`10:${String(20+n).padStart(2,'0')}`, subject:'蓝07', rawText:context ? '比赛中，蓝07说脚踝疼，教师让他到场边休息。' : result ? '比赛获胜后，蓝07表情平淡，没有庆祝。' : '蓝07带球突破后将球传给队友，随后跑向空当接应。', editedText:null, revision:0, revoked:false, status:'ready', history:[], judgments:context ? [persistence()] : result ? [celebration()] : [technical(),tactical()] };
}
export function createFusionMock(scene='normal', config={}) {
  let ended=false; const classTitle=config.title||'足球 · 小场比赛', subjects=config.subjects?.length?config.subjects:['蓝07'], observer=config.observer||'林老师';
  let records=[], counter=0, alive=true, generation=0, mode=scene, playback=null;
  const listeners=new Set(), timers=new Set();
  const snapshot=()=>structuredClone({ classId:'fictional-class-027', classTitle, subject:subjects.join('、'), observer, ended, records });
  const emit=()=>{ if(alive) for(const f of listeners) f(snapshot()); };
  function later(fn,ms) { const g=generation, t=setTimeout(()=>{timers.delete(t);if(alive&&g===generation)fn();},ms);timers.add(t); }
  function reset(next='normal') {
    generation++; for(const t of timers) clearTimeout(t); timers.clear(); mode=next;
    records=next==='empty'?[]:next==='context'?[fixture(1,'context')]:[fixture(1),fixture(2,'context')];
    if(next==='long') records=Array.from({length:16},(_,i)=>fixture(i+1,i%3===1?'context':i%3===2?'result':'multi'));
    if(next==='pending'||next==='error') { records=[fixture(1)];records[0].status=next==='pending'?'analyzing':'failed';records[0].judgments=[]; }
    if(next==='unclear') { records=[fixture(1)];records[0].subject=null;records[0].rawText='他带球突破后将球传给队友，随后跑向空当接应。';records[0].status='needs_subject';records[0].judgments=[]; }
    for(const r of records){if(r.subject){r.subject=subjects[0];r.rawText=r.rawText.replaceAll('蓝07',subjects[0]);}}
    counter=records.length;ended=false;emit();
  }
  function analyze(r) {
    const rev=r.revision;r.status='analyzing';emit();
    later(()=>{if(r.revoked||r.revision!==rev)return;
      if(mode==='error'){r.status='failed';r.judgments=[];}
      else {r.status='ready';r.judgments=r.editedText ? [] : r.sequence%3===0?[celebration()]:r.rawText.includes('脚踝')?[persistence()]:[technical(),tactical()]; if(r.editedText)r.status='needs_review';}
      emit();
    },mode==='pending'?8000:1400);
  }
  const find=id=>records.find(r=>r.id===id);
  const api={end(){if(ended||records.some(r=>['saving','transcribing'].includes(r.status)))return false;ended=true;emit();return true;},snapshot,subscribe(fn){listeners.add(fn);fn(snapshot());return()=>listeners.delete(fn);},reset,
    retry(id){const r=find(id);if(!r||r.revoked||r.status==='analyzing')return;mode='normal';analyze(r);},
    review(id,revision,choices){const r=find(id);if(!r||r.revoked||r.revision!==revision||r.status!=='ready'||!r.subject)return false;
      r.judgments.forEach(j=>{const d=choices[j.id];if(d&&['support','reverse','neutral','not_evaluable'].includes(d)&&j.use!=='context_only')j.direction=d;j.accepted=true;if(j.use!=='context_only')j.use=j.direction==='not_evaluable'?'unresolved':'usable';});
      r.history.push('教师已确认当前关联与所选判断（模拟）');emit();return true;},
    revoke(id){const r=find(id);if(!r)return;r.revoked=true;r.revision++;r.history.push('已撤销，原文保留（模拟）');emit();},
    restore(id){const r=find(id);if(!r)return;r.revoked=false;r.revision++;r.judgments.forEach(j=>j.accepted=false);r.history.push('已恢复，重新核对关联（模拟）');if(['analyzing','transcribing'].includes(r.status))analyze(r);else emit();},
    edit(id,text){const r=find(id);if(!r||!text.trim()||r.revoked)return false;r.history.push(`修订前：${r.editedText??r.rawText}`);r.editedText=text.trim();r.revision++;r.judgments=[];r.status='needs_review';emit();return true;},
    capture:{async prepare(){},async begin(){if(ended)throw Error('课堂已结束');return {startedAt:performance.now()};},async cancel(){},async interrupt(){},async finish(_id,_ms,outcome){
      if(ended)return;const r=fixture(++counter,counter%3===0?'result':counter%3===2?'context':'multi');r.subject=subjects[0];r.rawText=r.rawText.replaceAll('蓝07',subjects[0]);r.status='saving';r.judgments=[];records.push(r);emit();
      await new Promise(resolve=>setTimeout(resolve,350));if(!alive)return;
      r.status='transcribing';emit();later(()=>{if(!r.revoked){if(outcome==='review'){r.status='needs_review';emit();}else analyze(r);}},2100);
    }},
    destroy(){alive=false;generation++;for(const t of timers)clearTimeout(t);listeners.clear();}
  };
  const observationSnapshot=()=>({context:{observer,target:subjects.join('、')},records:records.filter(r=>!['saving','transcribing'].includes(r.status)).map(r=>({...r,at:`2026-09-21T${r.at}:00+08:00`,version:r.revision,durationMs:4100,source:'asr',hasAudio:true,history:r.history.map(text=>({at:'2026-09-21T10:30:00+08:00',text}))})),pending:records.filter(r=>['saving','transcribing'].includes(r.status)).map(r=>({id:r.id,sequence:r.sequence,at:`2026-09-21T${r.at}:00+08:00`,durationMs:4100,hasAudio:r.status!=='saving',paintPhase:r.status==='saving'?'saving':'transcribing',reason:r.status==='saving'?'正在保存':'正在转写',canManual:false,canRetry:false,canRerecord:false})),busy:false,ended:false,recordingBlocked:ended,microphonePrepared:true,message:'',playback,exports:Object.fromEntries(['ledger','audio','confirm','cleanup'].map(k=>[k,{phase:'locked',status:'演示',detail:'未启用',label:'演示',disabled:true}]))});
  api.observation={snapshot:observationSnapshot,subscribe(fn){const update=()=>fn(observationSnapshot());listeners.add(update);update();return()=>listeners.delete(update);},capture:api.capture,
    edit(id,version,text){if(find(id)?.revision!==version)return {error:'记录已变化，请重试'};return api.edit(id,text);},
    revise(id,version,restore){if(find(id)?.revision!==version)return {error:'记录已变化，请重试'};restore?api.restore(id):api.revoke(id);return true;},
    play(id){playback={id,playing:!(playback?.id===id&&playback.playing),progress:0};emit();if(playback.playing)later(()=>{if(playback?.id===id){playback={id,playing:false,progress:1};emit();}},1400);}
  };reset(scene);return api;
}
