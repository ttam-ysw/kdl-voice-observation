import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { preparePilot } from '../scripts/start-m014-pilot.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { config, metadata, request, listen, close } from './m013/helpers.mjs';

function batch() {
  const start=Date.now()-2000, directory=mkdtempSync(join(tmpdir(),'m014-unused-only-'));
  const path=preparePilot({confirmed:true,configuration:{ready:true},directory,now:start});
  const original=openM014Authorization(path,{now:()=>start});
  return {start,directory,path,original};
}
test('one explicit unused recovery retains the original expiry and markers, and normal restart still fails',()=>{
  const b=batch(),manifest=readFileSync(b.path,'utf8'),marker=readFileSync(join(b.directory,'started.json'),'utf8');let time=b.start+10000;
  assert.throws(()=>openM014Authorization(b.path),{code:'EEXIST'});
  const recovered=openM014Authorization(b.path,{resumeUnused:true,now:()=>time});
  assert.equal(recovered.remaining(),3);assert.equal(recovered.sessionCreatedAfter,b.start);
  assert.equal(readFileSync(b.path,'utf8'),manifest);assert.equal(readFileSync(join(b.directory,'started.json'),'utf8'),marker);
  assert.throws(()=>openM014Authorization(b.path,{resumeUnused:true}),{code:'EEXIST'});
  time=b.start+3600001;assert.equal(recovered.remaining(),0);
});
test('one existing reservation, including an unknown/failed dispatch, permanently prevents unused recovery',()=>{
  const b=batch();b.original.allow(randomUUID(),metadata('fixture',Buffer.alloc(128)));
  assert.throws(()=>openM014Authorization(b.path,{resumeUnused:true}),/AUTHORIZATION_HAS_DISPATCHES/);
  assert.equal(readdirSync(join(b.directory,'dispatch')).length,1);
});
test('expired, malformed or inconsistent initial markers cannot be revived',()=>{
  const b=batch();assert.throws(()=>openM014Authorization(b.path,{resumeUnused:true,now:()=>b.start+3600001}),/AUTHORIZATION_INVALID/);
  writeFileSync(join(b.directory,'started.json'),JSON.stringify({id:randomUUID(),startedAt:new Date(b.start-1000).toISOString()}));
  assert.throws(()=>openM014Authorization(b.path,{resumeUnused:true}),/AUTHORIZATION_INVALID/);
});
test('recovered allowance remains capped by three exclusive dispatch files across old and new instances',()=>{
  const b=batch(),recovered=openM014Authorization(b.path,{resumeUnused:true});
  for(let n=0;n<3;n++)recovered.allow(randomUUID(),metadata('fixture',Buffer.alloc(128)));
  assert.equal(recovered.remaining(),0);assert.equal(readdirSync(join(b.directory,'dispatch')).length,3);
  assert.throws(()=>recovered.allow(randomUUID(),metadata('fixture',Buffer.alloc(128))),{code:'ASR_DISABLED'});
  assert.throws(()=>b.original.allow(randomUUID(),metadata('fixture',Buffer.alloc(128))),{code:'EEXIST'});
});
test('only the original authorization time window can reconnect after unused recovery; older sessions stay excluded',async()=>{
  const b=batch(),authorization=openM014Authorization(b.path,{resumeUnused:true});
  const runtime=createM014Server({configuration:config(),authorization,assets:new Map(),manifest:{sha256:'fixture'},dependencies:{transcribe:async()=>assert.fail('No cloud or synthetic upload during connection checks')}});
  const port=await listen(runtime.server),headers={origin:`http://127.0.0.1:${port}`,'sec-fetch-site':'same-origin','x-kdl-request':'1'};
  const connect=createdAt=>request(port,'/api/m014/connect',{auth:false,method:'POST',headers,body:{sessionId:'fictional-session',createdAt:new Date(createdAt).toISOString()}});
  try{assert.equal((await connect(b.start-1)).status,401);const result=await connect(b.start+500);assert.equal(result.status,200);assert.equal(result.data.ready,true);assert.equal(authorization.remaining(),3);assert.equal(readdirSync(join(b.directory,'dispatch')).length,0);}
  finally{await close(runtime.server);}
});
