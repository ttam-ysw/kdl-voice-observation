const by=id=>document.getElementById(id),status=text=>{by('status').textContent=text;};
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
let choices=[],selected=null,objectUrl=null,busy=false;
function clearSelected(){selected?.bytes.fill(0);selected=null;by('original').pause();by('original').removeAttribute('src');by('original').load();if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=null;by('check').disabled=true;}
// Open an existing database only. In particular, never run the product's upgrade or recovery writers.
async function existingDatabase(){
  if(indexedDB.databases&&!(await indexedDB.databases()).some(d=>d.name==='kdl-observation-data-v1'))throw Error('这个地址没有已保存的录音，请使用原来的 Safari 普通页面。');
  return new Promise((done,reject)=>{const r=indexedDB.open('kdl-observation-data-v1');
    r.onupgradeneeded=()=>r.transaction.abort();r.onerror=()=>reject(Error('未找到原来的记录库。'));r.onblocked=()=>reject(Error('请关闭其他正在录音的页面。'));
    r.onsuccess=()=>{const db=r.result;if(!db.objectStoreNames.contains('sessions')||!db.objectStoreNames.contains('bytes')){db.close();reject(Error('记录库格式不能检查。'));}else done(db);};
  });
}
async function read(store,key){const db=await existingDatabase();try{return await new Promise((done,reject)=>{const tx=db.transaction(store,'readonly');let value;
  const req=key===undefined?tx.objectStore(store).getAll(undefined,100):tx.objectStore(store).get(key);req.onsuccess=()=>{value=req.result;};tx.oncomplete=()=>done(value);tx.onabort=()=>reject(Error('读取未完成。'));tx.onerror=()=>{};
});}finally{db.close();}}
async function act(fn){if(busy)return;busy=true;by('inspect').disabled=true;by('check').disabled=true;by('clips').disabled=true;try{await fn();}catch(error){status(error.message==='Failed to fetch'?'检查连接中断，请确认电脑的离线检查服务仍在运行。':error.message);}finally{busy=false;by('inspect').disabled=false;by('check').disabled=!selected;by('clips').disabled=false;}}
async function select(){
  clearSelected();by('result').hidden=true;const choice=choices[Number(by('clips').value)];if(!choice)return;
  const row=await read('bytes',choice.key),bytes=row?.bytes;
  if(!(bytes instanceof Uint8Array)||bytes.length<16||bytes.length>4194304||bytes.length!==choice.byteLength)throw Error('该录音的保存字节不完整，检查已停止。');
  const digest=await hash(bytes);
  if(digest!==choice.checksum||digest!==row.checksum?.value)throw Error('原音校验未通过，检查已停止。');
  selected={...choice,bytes,hash:digest};objectUrl=URL.createObjectURL(new Blob([bytes],{type:choice.mimeType}));by('original').src=objectUrl;
  by('details').textContent=`格式：${choice.mimeType} · ${(choice.durationMs/1000).toFixed(2)} 秒 · ${bytes.length} 字节。原音校验通过。`;
  status('已读取这条原音。可以先播放，再点击离线检查。');
}
by('inspect').onclick=()=>act(async()=>{
  clearSelected();choices=[];const envelopes=(await read('sessions')).sort((a,b)=>Date.parse(b.snapshot?.session?.startedAt??b.snapshot?.session?.updatedAt??0)-Date.parse(a.snapshot?.session?.startedAt??a.snapshot?.session?.updatedAt??0));
  for(const e of envelopes){const s=e.snapshot?.session;if(!s)continue;
    if(['recording','saving'].includes(s.activeCapture?.phase))throw Error('请先停止当前录音并等待保存。');
    const captures=new Map((e.localCaptureIndex??[]).map(d=>[d.draftId,d]));for(const d of [...(s.pendingCaptures??[]),...(s.activeCapture?[s.activeCapture]:[])])captures.set(d.draftId,d);
    for(const d of captures.values())for(const a of d.attempts??[])if(a.storageStatus==='saved'&&a.temporaryAudioKey&&a.durationMs>=800&&a.durationMs<=25000)choices.push({key:a.temporaryAudioKey,mimeType:a.mimeType,durationMs:a.durationMs,byteLength:a.byteLength,checksum:a.checksum?.value,
      order:d.captureOrder,attempt:a.attemptSequence});
    if(choices.length)break; // Only the most recent classroom with saved audio; no history is uploaded.
  }
  choices.sort((a,b)=>b.order-a.order||b.attempt-a.attempt);choices=choices.slice(0,30);
  by('clips').replaceChildren(...choices.map((c,i)=>new Option(`第 ${c.order} 条 · 第 ${c.attempt} 次 · ${(c.durationMs/1000).toFixed(1)} 秒`,String(i))));
  if(!choices.length)throw Error('当前课堂没有可检查的已保存短录音。');by('selection').hidden=false;await select();
});
by('clips').onchange=()=>act(select);
by('check').onclick=()=>act(async()=>{
  if(!selected)return;const audio=selected;by('original').pause();status('正在这台电脑上离线检查，通常需要几秒…');
  const response=await fetch('/m014-audio-check',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(25000),
    headers:{'content-type':audio.mimeType,'x-kdl-request':'1','x-kdl-audio-duration':String(audio.durationMs),'x-kdl-audio-sha256':audio.hash},body:audio.bytes});
  const result=await response.json();if(!response.ok)throw Error(`离线检查未完成：${result.error?.code??response.status}`);
  by('result').hidden=false;by('report').textContent=JSON.stringify(result,null,2);by('conclusion').textContent=result.code==='OK'?'这条原音通过了电脑端的离线校验。':'已取得拒绝位置，请把结果告知助手。';
  status('离线检查结束，结果已保存在电脑上。没有调用云端识别，原音未修改。');
});
const token=new URLSearchParams(location.hash.slice(1)).get('pair');history.replaceState(null,'',location.pathname);
by('inspect').disabled=true;
try{if(token){const r=await fetch('/m014-phone-connect',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'content-type':'application/json','x-kdl-request':'1'},body:JSON.stringify({token})});if(!r.ok)throw Error();}
  status('离线检查已准备好。请点击“读取已保存录音”。');by('inspect').disabled=false;
}catch{status('手机连接未完成，请使用助手给出的当前检查链接。');}
addEventListener('pagehide',clearSelected);
