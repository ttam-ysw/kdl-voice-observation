import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createM014Server } from '../backend/m014-server.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { sha256 } from '../backend/asr/contract.mjs';
import { request, listen, close, metadata, KEY, TOKEN } from './m013/helpers.mjs';

function authorization(maxCalls=2) {
  const directory=mkdtempSync(join(tmpdir(),'m014-fictitious-authorization-')),path=join(directory,'authorization.json');
  writeFileSync(path,JSON.stringify({version:'kdl.m014.authorization.v1',authorized:true,scope:'new-fictional-session-only',maxCalls,maxDurationMs:25000,maxCostCny:.1,totalBudgetCny:20,expiresAt:new Date(Date.now()+600000).toISOString()}));
  return {directory,path,authorization:openM014Authorization(path)};
}
async function runtime({enabled=true,quota=authorization().authorization}={}) {
  const config={...asrConfiguration(),...(enabled?{ready:true,enabled:true,code:null,apiKey:KEY,clientToken:TOKEN}:{})};
  let calls=0;
  const r=createM014Server({port:4174,configuration:config,authorization:quota,manifest:{sha256:'test'},assets:new Map([['/local-transcription.html',{bytes:Buffer.from('<h1>Test only</h1>'),type:'text/html'}]]),
    dependencies:{validateAudio:async bytes=>({bytes:Buffer.from(bytes),evidence:{}}),transcribe:async()=>{calls++;return {text:'虚构文本'};}}});
  const port=await listen(r.server),origin=`http://127.0.0.1:${port}`;
  const headers={'origin':origin,'sec-fetch-site':'same-origin','x-kdl-request':'1'};
  const connect=extra=>request(port,'/api/m014/connect',{auth:false,method:'POST',body:{sessionId:'fictional-session',createdAt:new Date().toISOString()},headers:{...headers,...extra}});
  const connected=await connect(),access=connected.data;
  const authenticated={...headers,cookie:connected.headers['set-cookie']?.[0].split(';')[0], 'x-kdl-page':access?.pageNonce};
  return {...r,port,origin,headers,connect,connected,access,authenticated,get calls(){return calls;}};
}
test('gateway default is disabled; no credential or microphone access is needed just to open it',async()=>{
  const r=await runtime({enabled:false});try{assert.equal(r.access.ready,false);assert.equal(r.access.code,'ASR_DISABLED');assert.equal(r.calls,0);assert.equal((await request(r.port,'/',{auth:false})).status,200);}finally{await close(r.server);}
});
test('same-origin non-simple bootstrap issues only a one-hour HttpOnly scoped capability',async()=>{
  const r=await runtime();try{assert.equal(r.connected.status,200);assert.ok(r.access.ready);assert.match(r.connected.headers['set-cookie'][0],/HttpOnly; SameSite=Strict; Max-Age=3600/);
    assert.ok(!r.connected.text.includes(KEY)&&!r.connected.text.includes(TOKEN));
    const old=await request(r.port,'/api/m014/connect',{auth:false,method:'POST',body:{sessionId:'older-session',createdAt:'2000-01-01T00:00:00Z'},headers:r.headers});assert.equal(old.status,401);
  }finally{await close(r.server);}
});
test('cross-site, missing provenance, missing custom header and forged Host cannot authorize calls',async()=>{
  const r=await runtime();try{for(const headers of [{origin:'https://attacker.invalid'},{'sec-fetch-site':'cross-site'},{'x-kdl-request':'0'},{host:'attacker.invalid'}]){const value=await r.connect(headers);assert.equal(value.status,403);}
    assert.equal(r.calls,0);
  }finally{await close(r.server);}
});
test('cookie alone, API token alone, wrong page nonce and another session identity are rejected',async()=>{
  const r=await runtime(),bytes=Buffer.alloc(128),m=metadata(r.manager.instanceId,bytes);
  try{for(const headers of [{...r.headers},{...r.authenticated,'x-kdl-page':'incorrect'},{...r.authenticated,cookie:'kdl_m014=wrong'}]){
      assert.equal((await request(r.port,'/api/v1/asr/jobs',{method:'POST',body:m,headers})).status,401);
    }
    assert.equal((await request(r.port,'/api/v1/asr/jobs',{method:'POST',body:{...m,sessionId:'another-session'},headers:r.authenticated})).status,401);assert.equal(r.calls,0);
  }finally{await close(r.server);}
});
test('same ticket audio is submitted once; query checks identities and never echoes service credentials',async()=>{
  const r=await runtime(),bytes=Buffer.alloc(128),m=metadata(r.manager.instanceId,bytes);
  try{const reserved=await request(r.port,'/api/v1/asr/jobs',{method:'POST',body:m,headers:r.authenticated});assert.equal(reserved.status,201);
    const path=`/api/v1/asr/jobs/${reserved.data.job.ticket}`;
    for(let i=0;i<2;i++)assert.equal((await request(r.port,path+'/audio',{method:'PUT',body:bytes,headers:r.authenticated})).status,202);
    const result=await request(r.port,path,{headers:r.authenticated});assert.equal(result.data.job.result.text,'虚构文本');assert.equal(result.data.job.sourceSha256,sha256(bytes));assert.equal(r.calls,1);
    assert.ok(!result.text.includes(KEY)&&!result.text.includes(TOKEN));
  }finally{await close(r.server);}
});
test('paid dispatch slots persist before forwarding; failure cannot refund or reset them',async()=>{
  const quota=authorization(1),r=await runtime({quota:quota.authorization}),bytes=Buffer.alloc(128),m=metadata(r.manager.instanceId,bytes);
  try{const reserved=await request(r.port,'/api/v1/asr/jobs',{method:'POST',body:m,headers:r.authenticated});const path=`/api/v1/asr/jobs/${reserved.data.job.ticket}/audio`;
    assert.equal((await request(r.port,path,{method:'PUT',body:bytes,headers:r.authenticated})).status,202);
    assert.equal(readdirSync(join(quota.directory,'dispatch')).length,1);assert.equal(quota.authorization.remaining(),0);
    const next=metadata(r.manager.instanceId,bytes);assert.equal((await request(r.port,'/api/v1/asr/jobs',{method:'POST',body:next,headers:r.authenticated})).status,503);
    assert.throws(()=>openM014Authorization(quota.path),{code:'EEXIST'});assert.equal(r.calls,1);
    assert.ok(!readFileSync(join(quota.directory,'dispatch','1.json'),'utf8').includes(KEY));
  }finally{await close(r.server);}
});
test('invalid/expired authorization cannot enable a live channel',()=>{
  assert.equal(openM014Authorization().enabled,false);assert.throws(()=>openM014Authorization('relative.json'));
  const directory=mkdtempSync(join(tmpdir(),'m014-invalid-authorization-')),path=join(directory,'authorization.json');writeFileSync(path,JSON.stringify({authorized:false}));assert.throws(()=>openM014Authorization(path),/AUTHORIZATION_INVALID/);
});
test('private files, query tokens, settings and cross-frame access are unavailable',async()=>{
  const r=await runtime();try{for(const path of ['/config/asr.mjs','/.env','/backend/m014-server.mjs','/?token=anything'])assert.notEqual((await request(r.port,path,{auth:false})).status,200);
    const page=await request(r.port,'/',{auth:false});assert.equal(page.headers['x-frame-options'],'DENY');assert.equal(page.headers['cache-control'],'no-store');assert.equal(r.calls,0);
  }finally{await close(r.server);}
});
test('lost-cookie recovery verifies full ticket identity and cannot grant a new upload',async()=>{
  const r=await runtime(),bytes=Buffer.alloc(128),m=metadata(r.manager.instanceId,bytes);
  try{
    const reserved=await request(r.port,'/api/v1/asr/jobs',{method:'POST',body:m,headers:r.authenticated}),ticket=reserved.data.job.ticket;
    await request(r.port,`/api/v1/asr/jobs/${ticket}/audio`,{method:'PUT',body:bytes,headers:r.authenticated});
    const recovered=await request(r.port,'/api/m014/recover',{auth:false,method:'POST',body:{ticket,metadata:m},headers:r.headers});
    assert.equal(recovered.status,200);assert.equal(recovered.data.job.result.text,'虚构文本');assert.equal(recovered.headers['set-cookie'],undefined);
    const forged=await request(r.port,'/api/m014/recover',{auth:false,method:'POST',body:{ticket,metadata:{...m,sourceSha256:'0'.repeat(64)}},headers:r.headers});assert.equal(forged.status,401);
    assert.equal((await request(r.port,'/api/v1/asr/jobs',{auth:false,method:'POST',body:m,headers:r.headers})).status,401);
    assert.equal(r.calls,1);
  }finally{await close(r.server);}
});
