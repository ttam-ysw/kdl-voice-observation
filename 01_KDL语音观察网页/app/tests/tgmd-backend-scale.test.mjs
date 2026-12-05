import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync,statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { openMembers,changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/core/online-classroom-store.mjs';

test('40 fictional students x 100 binary entries retain history and receipts within a bounded SQLite footprint',t=>{
  const directory=mkdtempSync(join(tmpdir(),'kdl-tgmd-scale-fictional-'));changeMember(directory,'create','teacher');
  const store=openOnlineClassroomStore({directory,members:openMembers(directory)});t.after(()=>{try{store.close();}catch{}});
  let workspace=store.tgmd.workspace('teacher');
  const send=(command,payload)=>{
    const envelope={operationId:randomUUID(),expectedRevision:workspace.revision,command,payload};
    const response=store.tgmd.execute('teacher',envelope);workspace=response.workspace;return {envelope,response};
  };
  const roster={id:'tgmd-roster-'+randomUUID(),ownerId:'teacher',version:0,schoolName:'虚构学校',className:'虚构规模班',archived:false,
    students:Array.from({length:40},(_,index)=>({id:'tgmd-student-'+randomUUID(),name:'虚构学生'+index,number:String(index+1).padStart(3,'0'),sex:index%2?'female':'male',birthDate:'2017-01-01'}))};
  send('saveRoster',{roster});
  const saved=workspace.rosters[0],at=new Date().toISOString();
  send('saveAssessment',{assessment:{id:'tgmd-assessment-'+randomUUID(),ownerId:'teacher',version:0,name:'虚构完整规模测试',date:'2026-10-19',rosterId:saved.id,rosterVersion:saved.version,
    students:saved.students.map(item=>({...item,scores:Array(100).fill(null),attendance:'present',note:'',cursor:{skill:0,trial:0}})),status:'ongoing',archived:false,ruleVersion:'tgmd3-cn-record-20261019',createdAt:at,updatedAt:at}});
  const started=performance.now();let rawHistoryBytes=0,rawReceiptBytes=0,wireBytes=0,firstRequest;
  for(let student=0;student<40;student++)for(let index=0;index<100;index++) {
    const assessment=structuredClone(workspace.assessments[0]);assessment.students[student].scores[index]=(student+index)%2;
    const {envelope,response}=send('saveAssessment',{assessment});firstRequest??=envelope;
    rawHistoryBytes+=Buffer.byteLength(JSON.stringify(response.workspace.assessments[0]));rawReceiptBytes+=Buffer.byteLength(JSON.stringify(response));
    wireBytes+=Buffer.byteLength(JSON.stringify(envelope))+Buffer.byteLength(JSON.stringify(response));
  }
  const elapsedMs=Math.round(performance.now()-started);
  assert.equal(workspace.assessments[0].students.flatMap(item=>item.scores).filter(item=>item!==null).length,4000);
  assert.equal(store.tgmd.reconcile('teacher',firstRequest).workspace.assessments[0].version,2);
  const db=new DatabaseSync(store.path,{readOnly:true});let stats;
  try {
    const total=table=>db.prepare(`SELECT count(*) AS records,sum(length(${table==='tgmd_history'?'snapshot':'response'})) AS bytes FROM ${table}`).get();
    stats={history:total('tgmd_history'),receipts:total('tgmd_receipts')};
  } finally{db.close();}
  assert.equal(stats.history.records,4002);assert.equal(stats.receipts.records,4002);
  assert.ok(stats.history.bytes+stats.receipts.bytes<(rawHistoryBytes+rawReceiptBytes)/8,'versioned compression and receipt references prevent workspace-sized receipt duplication');
  store.close();const databaseBytes=statSync(join(directory,'online-classrooms.sqlite')).size;
  assert.ok(databaseBytes<64*1024*1024,'complete 4000-score session must remain below 64 MiB with full edit history');
  t.diagnostic(JSON.stringify({commands:4000,elapsedMs,databaseBytes,storedHistoryBytes:stats.history.bytes,storedReceiptBytes:stats.receipts.bytes,uncompressedHistoryBytes:rawHistoryBytes,uncompressedReceiptBytes:rawReceiptBytes,wireBytes}));
});
