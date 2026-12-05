import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiClient } from '../frontend-pilot/src/api.ts';
import { createTeacherAccounts } from '../frontend-pilot/src/services/teacher-accounts.ts';
const actor={id:'admin-a',displayName:'虚构管理员',role:'admin'}, account={id:'teacher-a',displayName:'虚构老师',role:'observer',username:'fictional.teacher'};
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
const input={displayName:account.displayName,username:account.username,password:'Fictional-password-2026'};
function memory(){const values=new Map(),writes=[];return{values,writes,getItem:key=>values.get(key)??null,setItem(key,value){writes.push(value);values.set(key,value);},removeItem:key=>values.delete(key)};}
function setup(handle,options={}){
 const storage=options.storage??memory(),calls=[];let current=true;
 const api=new ApiClient(async(path,init)=>{calls.push({path,init});if(path==='/api/online/session')return options.session?options.session():json({protocol:'kdl.online.v1',member:actor,csrfToken:'fictional-csrf'});return handle(path,init);});
 const service=createTeacherAccounts({actorId:actor.id,isCurrent:()=>current,api,storage,operationId:()=> 'account-original-op',exclusive:async run=>run()});
 return{service,calls,storage,expire(){current=false;}};
}
test('account list uses existing session actor, same-origin transport and public field projection',async()=>{
 const {service,calls}=setup(()=>json({protocol:'kdl.accounts.v1',accounts:[{...account,password:'must not escape'}]}));
 assert.deepEqual(await service.list(),[account]);assert.equal(calls.length,2);for(const call of calls){assert.equal(call.init.credentials,'same-origin');assert.equal(call.init.cache,'no-store');}
});
test('a password command saves only non-secret recovery identity before dispatch and never enters a generic journal',async()=>{
 let fixture;fixture=setup((path,init)=>{assert.equal(path,'/api/online/accounts/commands');const marker=JSON.parse([...fixture.storage.values.values()][0]);assert.deepEqual(marker,{version:1,actorId:actor.id,operationId:'account-original-op',command:'createTeacher'});const body=JSON.parse(init.body);assert.equal(body.payload.password,input.password);assert.equal(init.headers['x-csrf-token'],'fictional-csrf');return json({protocol:'kdl.accounts.v1',operationId:body.operationId,account});});
 assert.deepEqual(await fixture.service.submit('createTeacher',input),account);assert.equal(fixture.service.pending(),null);assert.equal(fixture.storage.writes.length,1);assert(!fixture.storage.writes[0].includes(input.password));assert(!fixture.storage.writes[0].includes(account.username));assert(!fixture.storage.writes[0].includes(account.displayName));
});
test('lost reply retains original operation, makes no automatic retry and survives a fresh client without the password',async()=>{
 const storage=memory(),first=setup(()=>{throw Error('reply lost');},{storage});
 await assert.rejects(first.service.submit('createTeacher',input),error=>error.uncertain);assert.equal(first.calls.filter(call=>call.init.method==='POST').length,1);assert.equal(first.service.pending().operationId,'account-original-op');
 await assert.rejects(first.service.submit('createTeacher',input),{code:'ACCOUNT_PENDING'});assert.equal(first.calls.length,2);
 const next=setup(path=>{assert.equal(path,'/api/online/accounts/operations/account-original-op');return json({protocol:'kdl.accounts.v1',operationId:'account-original-op',outcome:'confirmed',account});},{storage});
 assert.equal((await next.service.reconcile()).account.id,account.id);assert.equal(next.calls.filter(call=>call.init.method==='POST').length,0);assert.equal(next.service.pending(),null);
});
test('not_found unlocks only an explicit same-operation submission, never a replacement ID',async()=>{
 const storage=memory(),first=setup(()=>{throw Error('reply lost');},{storage});await assert.rejects(first.service.submit('createTeacher',input));
 const next=setup((path,init)=>path.includes('/operations/')?json({protocol:'kdl.accounts.v1',operationId:'account-original-op',outcome:'not_found'}):json({protocol:'kdl.accounts.v1',operationId:JSON.parse(init.body).operationId,account}),{storage});
 assert.equal((await next.service.reconcile()).outcome,'not_found');assert.equal(next.service.pending().operationId,'account-original-op');assert(!next.calls.some(call=>call.init.method==='POST'));
 assert.deepEqual(await next.service.submit('createTeacher',input),account);assert.equal(JSON.parse(next.calls.at(-1).init.body).operationId,'account-original-op');
});
test('pending reset cannot be silently replaced by creating a different teacher',async()=>{
 const storage=memory(),first=setup(()=>{throw Error('reply lost');},{storage});await assert.rejects(first.service.submit('setCredentials',{memberId:account.id,username:account.username,password:input.password}));
 const next=setup(()=>json({protocol:'kdl.accounts.v1',operationId:'account-original-op',outcome:'not_found'}),{storage});await next.service.reconcile();
 await assert.rejects(next.service.submit('createTeacher',input),{code:'ACCOUNT_PENDING'});assert.equal(next.calls.length,2);
});
test('storage failures prevent sending credentials and unsafe session changes prevent all account access',async()=>{
 const storage=memory();storage.setItem=()=>{throw Error('storage blocked');};const blocked=setup(()=>{throw Error('must not send');},{storage});await assert.rejects(blocked.service.submit('createTeacher',input),/尚未提交/);assert.equal(blocked.calls.length,1);
 for(const member of [{...actor,id:'different-admin'},{...actor,role:'observer'}]){const fixture=setup(()=>{throw Error('must not send');},{session:()=>json({protocol:'kdl.online.v1',member,csrfToken:'fictional-csrf'})});await assert.rejects(fixture.service.submit('createTeacher',input),{status:401});assert.equal(fixture.calls.length,1);assert.equal(fixture.storage.values.size,0);}
});
test('corrupt or foreign recovery records cannot be overwritten by a new password command',async()=>{
 for(const marker of ['{broken',JSON.stringify({version:1,actorId:'different-admin',operationId:'account-original-op',command:'createTeacher'})]){const storage=memory();storage.setItem('kdl.accounts.pending.v1.'+actor.id,marker);const fixture=setup(()=>{throw Error('must not send');},{storage});await assert.rejects(fixture.service.submit('createTeacher',input));assert.equal(fixture.calls.length,0);assert.equal([...storage.values.values()][0],marker);}
});
test('wrong-operation, wrong-target and malformed outcome receipts preserve the marker',async()=>{
 for(const receipt of [{protocol:'kdl.accounts.v1',operationId:'wrong-op',account},{protocol:'kdl.accounts.v1',operationId:'account-original-op',account:{...account,id:'different-target'}},{protocol:'kdl.accounts.v1',operationId:'account-original-op',outcome:'not_found'}]){
  const fixture=setup(()=>json(receipt));await assert.rejects(fixture.service.submit('setCredentials',{memberId:account.id,username:account.username,password:input.password}),{code:'INVALID_ACCOUNT_RESPONSE'});assert.equal(fixture.service.pending().operationId,'account-original-op');
 }
});
test('malformed public projection is rejected without exposing secret fields',async()=>{
 for(const accounts of [[account,account],[{...account,username:'bad space'}],[{...account,role:'owner'}]]){const fixture=setup(()=>json({protocol:'kdl.accounts.v1',accounts}));await assert.rejects(fixture.service.list(),{code:'INVALID_ACCOUNT_RESPONSE'});}
});
test('scope loss before or during a request never yields a successful credential result',async()=>{
 const blocked=setup(()=>{throw Error('must not send');});blocked.expire();await assert.rejects(blocked.service.submit('createTeacher',input),{name:'AbortError'});assert.equal(blocked.calls.length,0);
 let resolve;const fixture=setup(()=>new Promise(done=>{resolve=done;}));const work=fixture.service.submit('createTeacher',input);while(!resolve)await new Promise(done=>setImmediate(done));fixture.expire();resolve(json({protocol:'kdl.accounts.v1',operationId:'account-original-op',account}));await assert.rejects(work,{name:'AbortError'});assert.equal(fixture.service.pending().operationId,'account-original-op');
});
test('simultaneous save taps issue one credential POST',async()=>{
 let resolve;const fixture=setup(()=>new Promise(done=>{resolve=done;}));const work=fixture.service.submit('createTeacher',input);await assert.rejects(fixture.service.submit('createTeacher',input),/正在处理中/);while(!resolve)await new Promise(done=>setImmediate(done));resolve(json({protocol:'kdl.accounts.v1',operationId:'account-original-op',account}));await work;assert.equal(fixture.calls.filter(call=>call.init.method==='POST').length,1);
});
test('one tab cannot erase another tab newer pending command marker',async()=>{
 let resolve;const fixture=setup(()=>new Promise(done=>{resolve=done;}));const work=fixture.service.submit('createTeacher',input);while(!resolve)await new Promise(done=>setImmediate(done));const other={version:1,actorId:actor.id,operationId:'account-other-op',command:'createTeacher'};fixture.storage.setItem('kdl.accounts.pending.v1.'+actor.id,JSON.stringify(other));resolve(json({protocol:'kdl.accounts.v1',operationId:'account-original-op',account}));await work;assert.equal(fixture.service.pending().operationId,'account-other-op');
});
