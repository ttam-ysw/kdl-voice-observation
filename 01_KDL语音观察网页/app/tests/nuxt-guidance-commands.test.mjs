import test from 'node:test';
import assert from 'node:assert/strict';
import { createGuidanceCommands } from '../frontend-pilot/src/services/guidance-commands.ts';
import { createMemoryCommandJournal } from './fixtures/command-journal.mjs';
const clone=value=>structuredClone(value);
function fixture(){
  const journal=createMemoryCommandJournal(),calls=[];let member={id:'actor',role:'observer',displayName:'虚构观察员'},binding='binding-a',job={id:'failed-1',binding,status:'failed',retryAllowed:true};
  let drop=false,replaceOnRead=false,posted=0;
  const packet=()=>({schema:'kdl.guidance.v1',classId:'class-a',memberId:'actor',context:{binding},state:{status:job?.status??'system',retryAllowed:job?.retryAllowed??false},job:clone(job)});
  const fetcher=async(path,init)=>{calls.push({path,method:init.method,headers:new Headers(init.headers),body:init.body});
    if(init.method==='GET'){if(replaceOnRead)member={...member,role:'admin'};return Response.json(packet());}
    posted++;job={id:'job-'+posted,binding,status:'failed',retryAllowed:true};if(drop)throw Error('response lost after commit');return Response.json(packet());};
  const create=()=>createGuidanceCommands({classId:'class-a',getMember:()=>member,getCsrfToken:()=> 'runtime-csrf-only',fetcher,journal});
  return {journal,calls,create,packet,get posts(){return posted;},set drop(v){drop=v;},set job(v){job=v;},set binding(v){binding=v;},set replaceOnRead(v){replaceOnRead=v;}};
}
const control={isCurrent:()=>true};
test('guidance lost paid receipt reconstructs with same identity and reads without a second submission',async()=>{
  const f=fixture();f.drop=true;await assert.rejects(f.create().request('retry',control));assert.equal(f.posts,1);
  const before=[...f.journal.state.rows.values()][0];assert.equal(before.status,'unknown');
  const second=f.create();await second.request('retry',control);assert.equal(f.posts,1);assert.equal(second.hasPending(),false);
  const after=f.journal.state.rows.get(before.id);assert.equal(after.operationId,before.operationId);assert.deepEqual(after.body,before.body);assert.equal(after.status,'confirmed');
  assert.ok(!JSON.stringify([...f.journal.state.rows.values()]).includes('runtime-csrf-only'));
});
test('guidance confirmed retry tombstone fences an old failed snapshot in a second instance',async()=>{
  const f=fixture();await f.create().request('retry',control);assert.equal(f.posts,1);
  f.job={id:'failed-1',binding:'binding-a',status:'failed',retryAllowed:true};await f.create().request('retry',control);assert.equal(f.posts,1);
});
test('changed guidance binding cannot prove an uncertain original request failed or authorize another payment',async()=>{
  const f=fixture();f.drop=true;await assert.rejects(f.create().request('retry',control));f.binding='binding-b';f.job={id:'different-context-job',binding:'binding-b',status:'failed',retryAllowed:true};
  const next=f.create();await next.request('next',control);assert.equal(f.posts,1);assert.equal(next.hasPending(),true);assert.equal([...f.journal.state.rows.values()][0].status,'unknown');
});
test('guidance only explicitly failed retryAllowed current jobs may be retried',async()=>{
  const f=fixture();f.job={id:'still-running',binding:'binding-a',status:'running',retryAllowed:false};await assert.rejects(f.create().request('retry',control));assert.equal(f.posts,0);
  f.job={id:'new-failure',binding:'binding-a',status:'failed',retryAllowed:true};await f.create().request('retry',control);assert.equal(f.posts,1);
});
test('guidance prepare failure and role change before dispatch both prevent POST',async()=>{
  const f=fixture();f.journal.state.failPrepare=true;await assert.rejects(f.create().request('retry',control));assert.equal(f.posts,0);
  f.journal.state.failPrepare=false;f.replaceOnRead=true;await assert.rejects(f.create().request('retry',control));assert.equal(f.posts,0);
});
test('guidance stale page abort does not permanently invalidate a new stage for the same account',async()=>{
  const f=fixture(),commands=f.create();await assert.rejects(commands.request(null,{isCurrent:()=>false}));await commands.request(null,control);assert.equal(f.posts,0);
});
