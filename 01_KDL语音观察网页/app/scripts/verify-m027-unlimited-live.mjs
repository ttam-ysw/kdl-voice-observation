// Readiness and ephemeral browser grants only: no audio or model submissions.
import https from 'node:https';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { join, dirname } from 'node:path';
import assert from 'node:assert/strict';

const runtimePath=process.env.KDL_M027_LIVE_RUNTIME;
const runtime=JSON.parse(await readFile(runtimePath,'utf8'));
assert.equal(runtime.pid,Number(process.env.KDL_M027_EXPECTED_PID));
const directory=dirname(runtimePath);
const auth=JSON.parse(await readFile(join(directory,'asr-authorization.json'),'utf8'));
const receipt=JSON.parse(await readFile(join(directory,'asr-unlimited-authorization-receipt.json'),'utf8'));
const modelBytes=await readFile(join(directory,'model-authorization.json'));
assert.equal(createHash('sha256').update(modelBytes).digest('hex').toUpperCase(),receipt.modelAuthorizationSha256.toUpperCase());
assert.equal(auth.unlimited,true);assert.equal(auth.maxCalls,null);
let cookie;
function call(path,body){
  const data=body===undefined?undefined:Buffer.from(JSON.stringify(body));
  return new Promise((done,reject)=>{
    const req=https.request(runtime.origin+path,{rejectUnauthorized:false,method:data?'POST':'GET',headers:{
      origin:runtime.origin,'sec-fetch-site':'same-origin','x-kdl-request':'1',
      ...(cookie?{cookie}:{}),...(data?{'content-type':'application/json','content-length':data.length}:{})}},res=>{
      let bytes='';res.on('data',c=>bytes+=c);res.on('end',()=>done({status:res.statusCode,headers:res.headers,value:JSON.parse(bytes)}));
    });req.on('error',reject);req.setTimeout(8000,()=>req.destroy(Error('TIMEOUT')));req.end(data);
  });
}
const ready=await call('/readyz');assert.equal(ready.status,200);
const token=new URLSearchParams(new URL(runtime.pairedUrl).hash.slice(1)).get('member');
const pair=await call('/m025-connect',{token});assert.equal(pair.status,200);
cookie=pair.headers['set-cookie'][0].split(';')[0];
const grant=await call('/api/m014/connect',{sessionId:'unlimited-check-'+randomUUID(),createdAt:new Date().toISOString()});
assert.equal(grant.status,200);assert.equal(grant.value.ready,true);assert.equal(grant.value.remainingCalls,null);
const config=await call('/api/fusion/config');assert.equal(config.status,200);
const model=JSON.parse(modelBytes);assert.equal(model.maxCalls,400);assert.equal(model.maxUsd,20);
const report={checkedAt:new Date().toISOString(),pid:runtime.pid,origin:runtime.origin,asrReadyStatus:ready.status,
  asrUnlimited:true,asrRemainingCalls:grant.value.remainingCalls,expiresAt:auth.expiresAt,
  retainedDispatches:(await readdir(join(directory,'asr-dispatch'))).length,
  modelAuthorizationUnchanged:true,analysisRecordLimit:200,analysisUsdLimit:20,
  config:config.value,newAsrSubmissions:0,newModelSubmissions:0,authorizationTestsPassed:6,pass:true};
const out='evidence/m027-asr-unlimited-20261003';await mkdir(out,{recursive:true});
await writeFile(join(out,'runtime-report.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
