import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {resolve} from 'node:path';
import {browserDependencies} from './m028/online-browser-fixture.mjs';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openMembers,changeMember} from '../backend/m025-members.mjs';
import {openOnlineClassroomStore} from '../backend/core/online-classroom-store.mjs';

test('single roster edits merge latest classmates, reject stale identity and synchronize ongoing profiles offline',{timeout:60000},async t=>{
  const bundle=await build({entryPoints:[resolve('tests/fixtures/tgmd-browser-store-entry.ts')],bundle:true,format:'esm',platform:'browser',write:false,define:{'process.env.NODE_ENV':'"test"',__VUE_OPTIONS_API__:'true',__VUE_PROD_DEVTOOLS__:'false',__VUE_PROD_HYDRATION_MISMATCH_DETAILS__:'false'}});
  const server=createServer((req,res)=>{if(req.url?.startsWith('/api/')){res.writeHead(503);res.end();}else if(req.url==='/entry.js'){res.writeHead(200,{'content-type':'text/javascript'});res.end(bundle.outputFiles[0].text);}else{res.writeHead(200,{'content-type':'text/html'});res.end('<title>Fictional roster edit check</title>');}});
  await new Promise(done=>server.listen(0,'127.0.0.1',done));t.after(()=>new Promise(done=>{server.close(done);server.closeAllConnections();}));
  const {chromium,executablePath}=browserDependencies(),browser=await chromium.launch({executablePath,headless:true,args:['--no-proxy-server']});t.after(()=>browser.close());
  const page=await browser.newPage(),origin='http://127.0.0.1:'+server.address().port;await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());await page.goto(origin);
  const result=await page.evaluate(async()=>{
    const {createPinia,setActivePinia,useTgmdStore}=await import('/entry.js');setActivePinia(createPinia());const store=useTgmdStore(),actor='fictional-roster-owner';await store.open(actor);
    const clone=value=>JSON.parse(JSON.stringify(value)),now='2026-10-24T00:00:00.000Z';
    const people=[{id:'tgmd-student-roster-a',number:'001',name:'同名虚构',sex:'unknown',birthDate:'',dominantHand:'右'},{id:'tgmd-student-roster-b',number:'002',name:'同名虚构',sex:'unknown',birthDate:''}];
    const r={id:'tgmd-roster-edit',ownerId:actor,version:0,schoolName:'虚构学校',className:'虚构班',students:people,archived:false};await store.saveRoster(r);
    const a={id:'tgmd-assessment-history',ownerId:actor,version:0,name:'历史快照',date:'2026-10-24',rosterId:r.id,rosterVersion:1,students:people.map(p=>({...p,scores:Array(100).fill(null),attendance:'present',note:'历史备注',cursor:{skill:0,trial:0}})),status:'ongoing',archived:false,ruleVersion:'tgmd3-cn-record-20261019',createdAt:now,updatedAt:now};await store.saveAssessment(a);
    await store.saveAssessment({...a,id:'tgmd-assessment-completed-history',status:'completed'});
    const before=clone(store.workspace.assessments[0]),completed=clone(store.workspace.assessments[1]),initial=clone(store.workspace.rosters[0].students);
    await Promise.all([store.saveRosterStudent(r.id,{...initial[0],sex:'female'},initial[0]),store.saveRosterStudent(r.id,{...initial[1],birthDate:'2018-05-06'},initial[1])]);
    const merged=clone(store.workspace.rosters[0]);
    const first=clone(merged.students[0]);await store.saveRoster({...merged,schoolName:'更新后的学校'});await store.saveRosterStudent(r.id,{...first,number:'0001'},first);
    const beforeStale=JSON.stringify(store.workspace);let stale=false;try{await store.saveRosterStudent(r.id,{...initial[0],name:'过期编辑'},initial[0]);}catch{stale=true;}const staleUnchanged=JSON.stringify(store.workspace)===beforeStale;
    const current=clone(store.workspace.rosters[0].students[0]);let duplicate=false;try{await store.saveRosterStudent(r.id,{...current,number:'002'},current);}catch{duplicate=true;}
    let invalidDate=false;try{await store.saveRosterStudent(r.id,{...current,birthDate:'2018-02-30'},current);}catch{invalidDate=true;}
    const newPerson={id:'tgmd-student-roster-c',number:'003',name:'同名虚构',sex:'unknown',birthDate:''};await store.saveRosterStudent(r.id,newPerson);
    const saved=clone(store.workspace);await store.close();await store.open(actor);const restored=clone(store.workspace),pending=clone(store.pending);await store.close();
    return{merged,initial,stale,staleUnchanged,duplicate,invalidDate,before,completed,saved,restored,pending};
  });
  assert.equal(result.merged.students[0].sex,'female');assert.equal(result.merged.students[1].birthDate,'2018-05-06');assert.equal(result.merged.students[0].dominantHand,'右');
  assert.ok(result.stale&&result.staleUnchanged&&result.duplicate&&result.invalidDate);
  assert.equal(result.saved.rosters[0].schoolName,'更新后的学校');assert.equal(result.saved.rosters[0].students[0].number,'0001');assert.equal(result.saved.rosters[0].students.length,3);assert.equal(new Set(result.saved.rosters[0].students.map(row=>row.id)).size,3);
  const updated=result.saved.assessments[0];assert.deepEqual(updated.students,[{...result.before.students[0],sex:'female',number:'0001'},{...result.before.students[1],birthDate:'2018-05-06'}]);assert.equal(updated.version,result.before.version+3);
  assert.deepEqual(result.saved.assessments[1],result.completed);assert.deepEqual(result.restored,result.saved);assert.ok(result.pending.length>0);assert.ok(result.pending.every(row=>['saveRoster','saveAssessment'].includes(row.body.command)));
  assert.ok(result.pending.filter(row=>row.body.command==='saveRoster').every(row=>row.body.payload.syncOngoing===true));
  // Replay exactly the saved offline journal against real SQLite, including
  // multiple roster edits interleaved with assessment creation.
  const directory=mkdtempSync(join(tmpdir(),'kdl-tgmd-roster-recovery-fictional-')),actor='fictional-roster-owner';changeMember(directory,'create',actor);
  const remote=openOnlineClassroomStore({directory,members:openMembers(directory)});t.after(()=>remote.close());
  const receipts=result.pending.map(row=>{const response=remote.tgmd.execute(actor,row.body);assert.deepEqual(remote.tgmd.execute(actor,row.body),response);assert.equal(remote.tgmd.reconcile(actor,row.body).status,'confirmed');return {id:row.id,workspace:response.workspace};});
  const serverState=remote.tgmd.workspace(actor);assert.deepEqual(serverState.rosters,result.saved.rosters);
  for(const a of serverState.assessments){const local=result.saved.assessments.find(row=>row.id===a.id);assert.equal(a.version,local.version);assert.deepEqual(a.students,local.students);assert.equal(a.status,local.status);}
  const acknowledged=await page.evaluate(async({actor,receipts})=>{
    const {openTgmdRepository,validateTgmdBackup}=await import('/entry.js'),repo=await openTgmdRepository();
    const before=await repo.read(actor);await validateTgmdBackup({workspace:[{key:actor,value:before.state}],outbox:before.pending.map(row=>({key:row.id,value:row})),conflicts:[]});
    for(const row of receipts)await repo.acknowledge(actor,row.id,row.workspace);const result=await repo.read(actor);repo.close();return result;
  },{actor,receipts});
  assert.equal(acknowledged.pending.length,0);assert.deepEqual(acknowledged.state.workspace,serverState);
});
