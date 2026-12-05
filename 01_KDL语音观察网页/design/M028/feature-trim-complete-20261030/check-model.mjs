import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {data,ui,current,own,isAdmin,writable,canCollect,seed,join,canJoin,finishPersonal,clone} from '../../../app/frontend-pilot/demos/feature-trim-complete-20261030/demo-state.ts';
const checks=[];
function check(name,fn){fn();checks.push({name,pass:true});}
check('Initial data contains only fictional classrooms and isolated copies',()=>{assert.equal(data.lessons.length,3);const fresh=seed();fresh.lessons[0].students[0].name='changed';assert.equal(fresh.rosters[0].students[0].name,'林一诺');});
check('Joining is separate from starting observation',()=>{ui.actor='m1';ui.classId='sample';assert.equal(own.value.state,'ready');assert.equal(canCollect.value,false);});
check('Public join succeeds once without duplicate membership',()=>{data.people.push({id:'test',name:'虚构测试老师',role:'observer',account:'demo_test'});ui.actor='test';assert.equal(canJoin(current.value),true);assert.equal(join(),true);assert.equal(join(),false);assert.equal(current.value.members.filter(m=>m.id==='test').length,1);});
check('An invited-only classroom does not admit an uninvited observer',()=>{ui.actor='not-invited';current.value.visibility='invited';assert.equal(canJoin(current.value),false);current.value.invitations.push({id:'invite',memberId:'not-invited',status:'pending'});assert.equal(canJoin(current.value),true);});
check('Closing a classroom blocks joining and never started collection',()=>{ui.actor='m1';current.value.status='closed';assert.equal(canJoin(current.value),false);assert.equal(writable.value,false);assert.equal(canCollect.value,false);});
check('An already started observer can still finish collection after admin closure',()=>{own.value.started=true;own.value.state='observing';assert.equal(writable.value,true);assert.equal(canCollect.value,true);});
check('Pause stops collection while retaining allocation and records',()=>{const before=clone(current.value.records);own.value.state='paused';assert.equal(canCollect.value,false);assert.equal(writable.value,true);assert.deepEqual(current.value.records,before);assert.equal(current.value.assignments.s1,'m1');});
check('Confirming completion makes collection read only and preserves records',()=>{const before=clone(current.value.records);finishPersonal();assert.equal(own.value.state,'completed');assert.equal(writable.value,false);assert.equal(canCollect.value,false);assert.deepEqual(current.value.records,before);});
check('Local completion ends only the local classroom',()=>{ui.classId='local';const other=clone(data.lessons.find(c=>c.id==='sample'));own.value.started=true;own.value.state='observing';finishPersonal();assert.equal(current.value.status,'closed');assert.deepEqual(data.lessons.find(c=>c.id==='sample'),other);});
check('Role switch resolves from the same fictional people and classroom state',()=>{ui.actor='m0';assert.equal(isAdmin.value,true);ui.actor='m2';assert.equal(isAdmin.value,false);ui.classId='sample';assert.equal(current.value.members.find(m=>m.id==='m1').state,'completed');});
await writeFile(new URL('./evidence/model-checks.json',import.meta.url),JSON.stringify({checks,count:checks.length,scope:'Demo data model only; not browser, server, device or real collaboration acceptance'},null,2));
console.log(JSON.stringify({passed:checks.length,failed:0}));
