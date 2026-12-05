import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,readFileSync,writeFileSync,readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { preparePilot } from '../scripts/start-m014-pilot.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { metadata } from './m013/helpers.mjs';

function batch(count=2){const start=Date.now()-2000,directory=mkdtempSync(join(tmpdir(),'m014-remaining-fixture-'));
  const path=preparePilot({confirmed:true,configuration:{ready:true},directory,now:start}),old=openM014Authorization(path,{now:()=>start});const tickets=[];
  for(let i=0;i<count;i++){const ticket=randomUUID(),meta=metadata('fixture',Buffer.alloc(128));old.allow(ticket,meta);tickets.push({ticket,meta});}
  return {start,directory,path,old,tickets};
}
test('remaining recovery retains both failed/unknown dispatches and admits only one additional slot',()=>{
  const b=batch(),before=[b.path,join(b.directory,'started.json'),join(b.directory,'dispatch/1.json'),join(b.directory,'dispatch/2.json')].map(p=>[p,readFileSync(p,'utf8')]);
  const auth=openM014Authorization(b.path,{resumeRemaining:true});assert.equal(auth.remaining(),1);assert.equal(auth.sessionCreatedAfter,b.start);
  for(const [path,content]of before)assert.equal(readFileSync(path,'utf8'),content);
  auth.allow(randomUUID(),metadata('new-instance',Buffer.alloc(128)));assert.equal(auth.remaining(),0);assert.equal(readdirSync(join(b.directory,'dispatch')).length,3);
  assert.throws(()=>auth.allow(randomUUID(),metadata('new-instance',Buffer.alloc(128))),{code:'ASR_DISABLED'});
  assert.throws(()=>b.old.allow(randomUUID(),metadata('old-instance',Buffer.alloc(128))),{code:'EEXIST'});
});
test('old consumed tickets cannot be replayed or refunded after restart',()=>{
  const b=batch(),auth=openM014Authorization(b.path,{resumeRemaining:true});for(const {ticket,meta}of b.tickets)assert.throws(()=>auth.allow(ticket,meta),{code:'IDENTITY_CONFLICT'});assert.equal(auth.remaining(),1);
});
test('recovery is once-only and neither extends expiry nor revives expired/exhausted authorization',()=>{
  const b=batch();let now=b.start+5000;const auth=openM014Authorization(b.path,{resumeRemaining:true,now:()=>now});assert.equal(auth.remaining(),1);
  assert.throws(()=>openM014Authorization(b.path,{resumeRemaining:true}),{code:'EEXIST'});now=b.start+3600001;assert.equal(auth.remaining(),0);assert.throws(()=>auth.allow(randomUUID(),metadata('fixture',Buffer.alloc(128))),{code:'ASR_DISABLED'});
  assert.throws(()=>openM014Authorization(b.path,{resumeRemaining:true,now:()=>now}),/AUTHORIZATION_INVALID/);
  const full=batch(3);assert.throws(()=>openM014Authorization(full.path,{resumeRemaining:true}),/AUTHORIZATION_INVALID/);
});
test('empty, malformed, duplicated and foreign dispatch marks fail closed without creating a recovery marker',()=>{
  const empty=batch(0);assert.throws(()=>openM014Authorization(empty.path,{resumeRemaining:true}),/AUTHORIZATION_INVALID/);
  for(const mutate of [b=>writeFileSync(join(b.directory,'dispatch/2.json'),readFileSync(join(b.directory,'dispatch/1.json'))),b=>writeFileSync(join(b.directory,'dispatch/2.json'),'{}'),b=>writeFileSync(join(b.directory,'dispatch/other.json'),'{}')]){
    const b=batch();mutate(b);assert.throws(()=>openM014Authorization(b.path,{resumeRemaining:true}),/AUTHORIZATION_INVALID/);assert.ok(!readdirSync(b.directory).includes('resumed-remaining.json'));
  }
});
test('after offline debugging, one new connection window can use only the already authorized third slot',()=>{
  const b=batch(),manifest=readFileSync(b.path,'utf8');let now=b.start+3600001;
  const auth=openM014Authorization(b.path,{continueLastSlot:true,now:()=>now});assert.equal(auth.remaining(),1);assert.equal(Date.parse(auth.expiresAt),now+900000);
  assert.equal(readFileSync(b.path,'utf8'),manifest);assert.equal(b.old.remaining(),1); // Its fixed test clock has not advanced; it still cannot beat wx.
  assert.throws(()=>openM014Authorization(b.path,{continueLastSlot:true,now:()=>now}),{code:'EEXIST'});
  auth.allow(randomUUID(),metadata('new-instance',Buffer.alloc(128)));assert.equal(auth.remaining(),0);assert.equal(readdirSync(join(b.directory,'dispatch')).length,3);
  assert.throws(()=>b.old.allow(randomUUID(),metadata('old-instance',Buffer.alloc(128))),{code:'EEXIST'});
  assert.throws(()=>auth.allow(randomUUID(),metadata('new-instance',Buffer.alloc(128))),{code:'ASR_DISABLED'});
});
test('last-slot continuation expires in fifteen minutes and cannot repeat or reopen a stale/empty/full batch',()=>{
  const b=batch();let now=b.start+3600001;const auth=openM014Authorization(b.path,{continueLastSlot:true,now:()=>now});now+=900001;
  assert.equal(auth.remaining(),0);assert.throws(()=>auth.allow(randomUUID(),metadata('fixture',Buffer.alloc(128))),{code:'ASR_DISABLED'});
  assert.throws(()=>openM014Authorization(b.path,{continueLastSlot:true,now:()=>now}),{code:'EEXIST'});
  for(const count of [0,1,3]){const item=batch(count);assert.throws(()=>openM014Authorization(item.path,{continueLastSlot:true,now:()=>item.start+3600001}),/AUTHORIZATION_INVALID/);}
  assert.throws(()=>openM014Authorization(batch().path,{continueLastSlot:true}),/AUTHORIZATION_INVALID/);
  assert.throws(()=>openM014Authorization(b.path,{continueLastSlot:true,now:()=>b.start+7200001}),/AUTHORIZATION_INVALID/);
});
