import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openM027ServiceAuthorization } from '../backend/m027-service-authorization.mjs';
function setup(t) {
  const root=mkdtempSync(join(tmpdir(),'kdl-m027-auth-test-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const file=join(root,'authorization.json');const start=Date.now();
  writeFileSync(file,JSON.stringify({schema:'kdl.m027.asr-authorization.v1',authorized:true,dataClass:'fictional',maxCalls:2,notBefore:new Date(start).toISOString(),expiresAt:new Date(start+60000).toISOString()}));
  return {file,start};
}
test('A restart consumes durable reservations and cannot replay prior tickets',t=>{
  const {file}=setup(t);let a=openM027ServiceAuthorization(file);const metadata={hash:'synthetic-audio'};
  a.allow('ticket-1',metadata);a.allow('ticket-1',metadata);assert.equal(a.remaining(),1);
  a=openM027ServiceAuthorization(file);assert.equal(a.remaining(),1);assert.throws(()=>a.allow('ticket-1',metadata),{code:'IDENTITY_CONFLICT'});
  a.allow('ticket-2',metadata);assert.equal(a.remaining(),0);assert.throws(()=>a.allow('ticket-3',metadata),{code:'ASR_DISABLED'});
});
test('Missing or expired authorization never dispatches',t=>{
  const {file,start}=setup(t);assert.throws(()=>openM027ServiceAuthorization().allow('t',{}),{code:'ASR_DISABLED'});
  const a=openM027ServiceAuthorization(file,()=>start+60001);assert.equal(a.remaining(),0);assert.throws(()=>a.allow('t',{}),{code:'ASR_DISABLED'});
});
test('A reused ticket cannot point at different audio metadata',t=>{
  const {file}=setup(t);const a=openM027ServiceAuthorization(file);a.allow('same',{hash:'a'});
  assert.throws(()=>a.allow('same',{hash:'b'}),{code:'IDENTITY_CONFLICT'});assert.equal(a.remaining(),1);
});

test('Explicit unlimited upgrade retains old receipts, exceeds 200 and survives restart',t=>{
  const {file}=setup(t), folder=join(file,'..','asr-dispatch');
  let a=openM027ServiceAuthorization(file);
  a.allow('old-1',{hash:'one'});a.allow('old-2',{hash:'two'});
  const original=readFileSync(join(folder,'1.json'));
  const spec=JSON.parse(readFileSync(file,'utf8'));
  writeFileSync(file,JSON.stringify({...spec,unlimited:true,maxCalls:null}));
  a=openM027ServiceAuthorization(file);
  assert.equal(a.unlimited,true);assert.equal(a.remaining(),Infinity);
  assert.throws(()=>a.allow('old-1',{hash:'one'}),{code:'IDENTITY_CONFLICT'});
  for(let i=0;i<205;i++)a.allow('new-'+i,{hash:'synthetic-'+i});
  assert.equal(readdirSync(folder).length,207);
  assert.deepEqual(readFileSync(join(folder,'1.json')),original);
  a=openM027ServiceAuthorization(file);
  assert.equal(a.remaining(),Infinity);
  assert.throws(()=>a.allow('new-204',{hash:'synthetic-204'}),{code:'IDENTITY_CONFLICT'});
  a.allow('after-restart',{hash:'synthetic-next'});
  assert.equal(readdirSync(folder).length,208);
});

test('Unlimited calls retain expiry and same-ticket identity checks',t=>{
  const {file,start}=setup(t), spec=JSON.parse(readFileSync(file,'utf8'));
  writeFileSync(file,JSON.stringify({...spec,unlimited:true,maxCalls:null}));
  let now=start;const a=openM027ServiceAuthorization(file,()=>now);
  a.allow('one',{hash:'a'});a.allow('one',{hash:'a'});
  assert.throws(()=>a.allow('one',{hash:'b'}),{code:'IDENTITY_CONFLICT'});
  now=start+60001;assert.equal(a.remaining(),0);
  assert.throws(()=>a.allow('two',{hash:'b'}),{code:'ASR_DISABLED'});
});

test('Ambiguous unlimited fields and unauthorised scope are rejected',t=>{
  const {file}=setup(t), spec=JSON.parse(readFileSync(file,'utf8'));
  for(const change of [{maxCalls:null},{unlimited:true},{unlimited:'true',maxCalls:null},
    {unlimited:false,maxCalls:null},{unlimited:true,maxCalls:null,authorized:false},
    {unlimited:true,maxCalls:null,dataClass:'real'}]){
    writeFileSync(file,JSON.stringify({...spec,...change}));
    assert.throws(()=>openM027ServiceAuthorization(file),/AUTHORIZATION_INVALID/);
  }
});
