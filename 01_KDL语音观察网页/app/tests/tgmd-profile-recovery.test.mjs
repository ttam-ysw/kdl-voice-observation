import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {resolve} from 'node:path';
import {browserDependencies} from './m028/online-browser-fixture.mjs';

test('profile commands survive real IndexedDB restart and backup without touching scores or confirmed shared data',{timeout:60000},async t=>{
 const bundle=await build({stdin:{contents:"export {openTgmdRepository,validateTgmdBackup} from './frontend-pilot/src/services/tgmd-repository.ts';export {openTgmdCollaborationRepository} from './frontend-pilot/src/services/tgmd-collaboration-repository.ts';",resolveDir:resolve('.'),sourcefile:'profile-recovery.ts'},bundle:true,format:'esm',platform:'browser',write:false});
 const server=createServer((req,res)=>{if(req.url==='/entry.js'){res.writeHead(200,{'content-type':'text/javascript'});res.end(bundle.outputFiles[0].text);}else{res.writeHead(200,{'content-type':'text/html'});res.end('<!doctype html><title>Fictional TGMD profile recovery</title>');}});
 await new Promise(done=>server.listen(0,'127.0.0.1',done));t.after(()=>new Promise(done=>{server.close(done);server.closeAllConnections();}));
 const {chromium,executablePath}=browserDependencies(),browser=await chromium.launch({executablePath,headless:true,args:['--no-proxy-server']});t.after(()=>browser.close());
 const page=await browser.newPage(),origin='http://127.0.0.1:'+server.address().port;await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());await page.goto(origin);
 const result=await page.evaluate(async()=>{
  const {openTgmdRepository,openTgmdCollaborationRepository,validateTgmdBackup}=await import('/entry.js');
  const clone=value=>structuredClone(value),actor='fictional-profile-teacher',now='2026-10-22T00:00:00.000Z';
  const person={id:'tgmd-student-profile',name:'虚构学生',number:'001',sex:'unknown',birthDate:'',scores:Array.from({length:100},(_,i)=>i===1?null:i%2),missing:{'1':'missed-observation'},attendance:'present',note:'原备注',cursor:{skill:4,trial:1}};
  const a={id:'tgmd-assessment-profile',ownerId:actor,version:1,name:'虚构资料补填',date:'2026-10-22',rosterId:'tgmd-roster-profile',rosterVersion:1,students:[person],status:'completed',archived:false,ruleVersion:'tgmd3-cn-record-20261019',createdAt:now,updatedAt:now};
  const w={protocol:'kdl.tgmd.v1',revision:2,rosters:[{id:a.rosterId,ownerId:actor,version:1,schoolName:'虚构学校',className:'虚构班',archived:false,students:[{id:person.id,name:person.name,number:person.number,sex:person.sex,birthDate:person.birthDate}]}],assessments:[a]},profile={sex:'female',birthDate:'2018-03-01'};
  const body={operationId:'profile-original-request',expectedRevision:2,command:'saveStudentProfile',payload:{assessmentId:a.id,studentId:person.id,expectedVersion:1,profile,syncRoster:true}};
  const name='fictional-profile-personal';let repo=await openTgmdRepository({name});await repo.receive(actor,w);
  const next=clone(w);Object.assign(next.rosters[0].students[0],profile);next.rosters[0].version++;Object.assign(next.assessments[0].students[0],profile);next.assessments[0].version++;next.revision++;
  await repo.save(actor,2,next,body);await repo.mark(actor,actor+':'+body.operationId,'uncertain');repo.close();repo=await openTgmdRepository({name});
  const restored=await repo.read(actor),asRows=s=>({workspace:[{key:s.state.accountId,value:s.state}],outbox:s.pending.map(row=>({key:row.id,value:row})),conflicts:s.conflicts.map(row=>({key:row.id,value:row}))});
  await validateTgmdBackup(asRows(restored));let badRejected=false;const bad=asRows(clone(restored));bad.outbox[0].value.body.payload.profile.scores=[];try{await validateTgmdBackup(bad);}catch{badRejected=true;}
  await repo.acknowledge(actor,restored.pending[0].id,next);const confirmed=await repo.read(actor);repo.close();
  const shared={...clone(a),members:[{id:actor,displayName:'虚构老师',role:'organizer',joinedAt:now}],assignments:{[person.id]:{memberId:actor,epoch:2}},studentVersions:{[person.id]:1},rosterProfileVersions:{[person.id]:3},studentAuthors:{[person.id]:[actor]},handoffs:[]};
  const cw={protocol:'kdl.tgmd.collaboration.v1',revision:2,memberId:actor,assessments:[shared],invitations:[],directory:[{id:actor,displayName:'虚构老师'}]},cb={operationId:'shared-profile-original',command:'saveStudentProfile',payload:{...body.payload,assignmentEpoch:2,expectedRosterProfileVersion:3}};
  const sharedName='fictional-profile-shared';let cr=await openTgmdCollaborationRepository({name:sharedName});await cr.receive(actor,cw);await cr.save(actor,cb);let cs=await cr.read(actor);await cr.mark(actor,cs.pending[0].id,'uncertain');cr.close();cr=await openTgmdCollaborationRepository({name:sharedName});cs=await cr.read(actor);await validateTgmdBackup(asRows(cs));
  for(const field of ['command','assessment']){const invalid=asRows(clone(cs));
    if(field==='command')invalid.outbox[0].value.body.payload.expectedRosterProfileVersion=-1;
    else invalid.workspace[0].value.confirmedWorkspace.assessments[0].rosterProfileVersions[person.id]=-1;
    let rejected=false;try{await validateTgmdBackup(invalid);}catch{rejected=true;}if(!rejected)throw Error('Invalid roster profile version accepted: '+field);
  }
  const changed=clone(cw);changed.revision++;changed.assessments[0].version++;changed.assessments[0].studentVersions[person.id]++;Object.assign(changed.assessments[0].students[0],profile);
  await cr.acknowledge(actor,cs.pending[0].id,changed);const ack=await cr.read(actor);cr.close();
  return {personalOriginal:restored.pending[0].body,personalStatus:restored.pending[0].status,personalData:restored.state.workspace.assessments[0].students[0],personalRoster:restored.state.workspace.rosters[0],confirmedPending:confirmed.pending.length,badRejected,sharedOriginal:cs.pending[0].body,sharedStatus:cs.pending[0].status,sharedBefore:cs.state.workspace.assessments[0].students[0],sharedAfter:ack.state.confirmedWorkspace.assessments[0].students[0],sharedPending:ack.pending.length,original:person,body,cb};
 });
 assert.deepEqual(result.personalOriginal,result.body);assert.equal(result.personalOriginal.payload.syncRoster,true);assert.equal(result.personalRoster.version,2);assert.equal(result.personalRoster.students[0].birthDate,'2018-03-01');assert.equal(result.personalStatus,'uncertain');assert.equal(result.confirmedPending,0);assert.equal(result.badRejected,true);
 assert.deepEqual(result.personalData,{...result.original,sex:'female',birthDate:'2018-03-01'});
 assert.deepEqual(result.sharedOriginal,result.cb);assert.equal(result.sharedStatus,'uncertain');assert.deepEqual(result.sharedBefore,result.original);assert.equal(result.sharedPending,0);
 assert.deepEqual(result.sharedAfter,{...result.original,sex:'female',birthDate:'2018-03-01'});
});
