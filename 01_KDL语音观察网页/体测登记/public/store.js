let db;
export function openStore() {
  return new Promise((resolve,reject)=>{const r=indexedDB.open('kdl-fitness-v1',1);r.onupgradeneeded=()=>{for(const name of ['meta','events','captures'])r.result.createObjectStore(name,{keyPath:'id'});};r.onsuccess=()=>{db=r.result;resolve();};r.onerror=()=>reject(Error('本机保存不可用，请检查浏览器存储权限。'));});
}
export function get(name,id) { return new Promise((resolve,reject)=>{const tx=db.transaction(name),r=tx.objectStore(name).get(id);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);}); }
export function all(name) { return new Promise((resolve,reject)=>{const tx=db.transaction(name),r=tx.objectStore(name).getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);}); }
export function put(name,value) { return new Promise((resolve,reject)=>{const tx=db.transaction(name,'readwrite');tx.objectStore(name).put(value);tx.oncomplete=()=>resolve(value);tx.onerror=tx.onabort=()=>reject(Error('本机保存失败，请保留页面并重试。'));}); }
export function adoptGeneration(generation){return new Promise((resolve,reject)=>{const tx=db.transaction(['meta','events','captures'],'readwrite'),meta=tx.objectStore('meta'),r=meta.get('generation');let changed=false;r.onsuccess=()=>{changed=(r.result?.value||'legacy')!==generation;if(changed){tx.objectStore('events').clear();tx.objectStore('captures').clear();}meta.put({id:'generation',value:generation});};tx.oncomplete=()=>resolve(changed);tx.onerror=tx.onabort=()=>reject(Error('本机数据重置未完成，请重新打开页面。'));});}
export function updateCapture(id,change){return new Promise((resolve,reject)=>{const tx=db.transaction('captures','readwrite'),store=tx.objectStore('captures'),r=store.get(id);let value;r.onsuccess=()=>{try{if(!r.result)throw Error('CAPTURE_MISSING');value=change(r.result);store.put(value);}catch{tx.abort();}};tx.oncomplete=()=>resolve(value);tx.onerror=tx.onabort=()=>reject(Error('录音状态保存失败，请保留页面并重试。'));});}
export async function saveCapture(value) { await put('captures',value);const saved=await get('captures',value.id);if(!saved || !(saved.blob instanceof Blob) || saved.blob.size!==value.blob.size)throw Error('录音保存未完成，请重试。');return saved; }
export function confirmCapture(input){return new Promise((resolve,reject)=>{
  const tx=db.transaction(['captures','events'],'readwrite'),captures=tx.objectStore('captures'),events=tx.objectStore('events');let saved;
  const request=captures.get(input.captureId);request.onsuccess=()=>{
    const c=request.result;if(!c){tx.abort();return;}
    const id=c.confirmedEventId||c.pendingEventId||input.id,existing=events.get(id);
    existing.onsuccess=()=>{saved=existing.result||{...input,id,...(c.dataset?{dataset:c.dataset}:{}),sessionId:c.lessonId||null,at:c.confirmedAt||input.at,type:'score',status:'normal',source:'voice',_synced:false};events.put(saved);captures.put({...c,pendingEventId:id,confirmedEventId:id,confirmedAt:saved.at});};
  };
  tx.oncomplete=()=>resolve(saved);tx.onerror=tx.onabort=()=>reject(Error('成绩保存未完成，请保留页面并重试。'));
});}
