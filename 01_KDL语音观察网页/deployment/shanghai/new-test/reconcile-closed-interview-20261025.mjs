// Exact previously confirmed closed source only. No raw SQL writes or ASR calls.
import assert from 'node:assert/strict';
import https from 'node:https';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
const [flag, directory] = process.argv.slice(2);
assert.equal(flag, '--confirmed-closed');
assert(directory.startsWith('/root/kdl-preview-updates/closed-legacy-') && !directory.includes('..'));
const input = JSON.parse(await readFile(join(directory,'source.private.json'),'utf8'));
assert.equal(input.authorization, 'User confirmed the 2026-10-24 17:57 page closed; finish test readiness, preserve unknown tail');
const original = JSON.parse(input.raw), origin = 'https://preview.kdl-observe.cn', client = {};
assert.equal(original.state,'recording'); assert.equal(original.createdAt,'2026-10-24T09:57:14.115Z');
const hash = data => createHash('sha256').update(data).digest('hex');
const database = (name,fn) => { const db=new DatabaseSync('/var/lib/kdl-preview/data/'+name,{readOnly:true});try{return fn(db);}finally{db.close();} };
const readCurrent = () => database('online-interviews.sqlite',db=>db.prepare('SELECT data FROM interviews WHERE id=?').get(original.id).data);
assert.equal(readCurrent(),input.raw);
const others = database('online-interviews.sqlite',db=>db.prepare('SELECT id,data FROM interviews WHERE id<>?').all(original.id).map(r=>[r.id,hash(r.data)]));
const beforeUsage = database('online-interviews.sqlite',db=>db.prepare('SELECT data FROM interview_speech_usage WHERE id=1').get().data);
let intent;
try { intent=JSON.parse(await readFile(join(directory,'intent.private.json'),'utf8')); }
catch(error) { if(error.code!=='ENOENT')throw error; intent={at:new Date().toISOString(),interruptId:randomUUID(),finishId:randomUUID()};await writeFile(join(directory,'intent.private.json'),JSON.stringify(intent),{flag:'wx',mode:0o600}); }
function request(path,body) { return new Promise((resolve,reject)=>{
  const bytes=body===undefined?undefined:Buffer.from(JSON.stringify(body));
  const req=https.request(origin+path,{method:bytes?'POST':'GET',agent:false,headers:{Origin:origin,Referer:origin+'/app/','Sec-Fetch-Site':'same-origin','X-KDL-Request':'1',
    ...(client.cookie?{Cookie:client.cookie}:{}),...(client.csrf?{'X-CSRF-Token':client.csrf}:{}),...(bytes?{'Content-Type':'application/json','Content-Length':bytes.length}:{})}},res=>{
    const chunks=[];res.on('data',b=>chunks.push(b));res.on('error',reject);res.on('end',()=>{let data;try{data=JSON.parse(Buffer.concat(chunks));}catch{return reject(Error('INVALID_RESPONSE'));}
      const cookie=res.headers['set-cookie']?.map(v=>v.split(';')[0]).join('; ');if(cookie)client.cookie=cookie;
      if(res.statusCode!==200)return reject(Error('HTTP_'+res.statusCode+'_'+(data.code??data.error?.code??'')));resolve(data);});
  });req.setTimeout(20000,()=>req.destroy(Error('HTTP_TIMEOUT')));req.on('error',reject);req.end(bytes);
}); }
const accounts=JSON.parse(await readFile('/etc/kdl-preview/accounts.private.json','utf8')).accounts;
await request('/api/auth/login',accounts.android);
const current=await request('/api/online/session');assert.equal(current.member.id,original.authorId);client.csrf=current.csrfToken;
assert.equal(readCurrent(),input.raw,'Original source changed; do not interrupt a new recording.');
const leasePayload={classId:original.classId,deviceId:original.deviceId,captureId:original.segments.at(-1).captureId};
const state = database('online-classrooms.sqlite',db=>JSON.parse(db.prepare('SELECT data FROM online_state WHERE id=1').get().data));
const leases=state.classes.flatMap(c=>c.captureLeases.filter(l=>l.active).map(l=>({classId:c.id,...l})));
assert.equal(leases.length,1);assert.equal(leases[0].captureId,leasePayload.captureId);assert.equal(leases[0].memberId,original.authorId);assert.equal(leases[0].deviceId,original.deviceId);
const response=await request('/api/online/interviews',{schema:'kdl.interview.v1',operationId:intent.interruptId,action:'setState',payload:{classId:original.classId,interviewId:original.id,state:'interrupted',at:intent.at}});
assert.equal(response.interview.state,'interrupted');
const workspace=await request('/api/online/workspace');
const finished=await request('/api/online/commands',{operationId:intent.finishId,expectedRevision:workspace.revision,command:'finishCapture',payload:leasePayload});
assert.equal(finished.result.active,false);
const after=JSON.parse(readCurrent());assert.equal(after.state,'interrupted');
assert.equal(after.completedAt,original.completedAt);assert.equal(after.lastSequence,original.lastSequence);assert.deepEqual(after.turns,original.turns);
assert.equal(after.history.length,original.history.length+1);
for(const key of Object.keys(original).filter(k=>!['state','updatedAt','revision','history','segments'].includes(k)))assert.deepEqual(after[key],original[key],key);
assert.deepEqual(after.segments.map(s=>({...s,endedAt:null})),original.segments.map(s=>({...s,endedAt:null})));
assert.equal(database('online-interviews.sqlite',db=>db.prepare('SELECT data FROM interview_speech_usage WHERE id=1').get().data),beforeUsage);
assert(database('online-interviews.sqlite',db=>others.every(([id,digest])=>hash(db.prepare('SELECT data FROM interviews WHERE id=?').get(id).data)===digest)));
const report={ok:true,interviewState:'interrupted',originalCaptureActive:false,unknownTailPreserved:true,firstTextAndIdentityPreserved:true,otherInterviewsUnchanged:true,usageUnchanged:true,cloudCalls:0};
await writeFile(join(directory,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
console.log(JSON.stringify(report));
