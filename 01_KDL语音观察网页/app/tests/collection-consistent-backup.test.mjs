import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, readdir, lstat, symlink, link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openWriterMaintenance, joinCollectionWriters, withFrozenRead } from '../backend/core/writer-maintenance.mjs';
import { createConsistentCollectionBackup, verifyConsistentCollectionBackup, restoreConsistentCollectionBackup, verifyRestoredConsistentCollectionBackup } from '../backend/core/collection-consistent-backup.mjs';
import { assertCollectionRecoveryNotIsolated, collectionRecoveryHoldName } from '../backend/core/recovery-isolation.mjs';
import { canonicalAsrAck, asrAckInputSignature } from '../backend/core/asr-first-text-ack.mjs';
import { generationKey } from '../backend/core/asr-contract.mjs';
import { metadata } from './m013/helpers.mjs';
import { createTgmdStore, decodeTgmdStoredJson } from '../backend/core/tgmd-store.mjs';
import { TGMD_RULE_VERSION } from '../contracts/tgmd-contracts.js';
import {createInterviewStream} from '../backend/core/interview-stream.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const audio = Buffer.from([0, 255, 128, 1, 2, 3, 254, 0, 88, 99, 12, 13, 14, 15, 16, 17, 18]);
const originalText = '虚构首文\r\n保留精确字节，不向供应商提交。';
const manifestName = 'collection-consistent-backup.json';
const dbNames = ['online-classrooms.sqlite', 'shared-materials.sqlite', 'online-interviews.sqlite', 'online-evidence.sqlite', 'classroom-guidance.sqlite', '.collection-asr-jobs.sqlite'];
function dbAt(directory, name, sql) { const db = new DatabaseSync(join(directory, name)); db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; PRAGMA synchronous=FULL; ' + sql); return db; }
async function absent(path) { await assert.rejects(lstat(path), error => error.code === 'ENOENT'); }
async function fixture(t, { success = true, ack = true, budget = true, keepOpen = false } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'kdl-consistent-backup-fictional-')), state = join(home, 'state'); await mkdir(state);
  const databases = [];
  const online = dbAt(state, dbNames[0], 'CREATE TABLE online_state(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL,data TEXT NOT NULL)'); databases.push(online);
  online.prepare('INSERT INTO online_state VALUES(1,7,?)').run(JSON.stringify({ schema: 'kdl.online.store.v1', classes: [{ id: 'class-1' }], roles: [], rosters: [], invitations: [], receipts: [{ operationId: 'kept-operation' }], audit: [] }));
  const shared = dbAt(state, dbNames[1], 'CREATE TABLE shared_materials(capture_id TEXT PRIMARY KEY,class_id TEXT NOT NULL,author_id TEXT NOT NULL,source_key TEXT NOT NULL UNIQUE,metadata TEXT NOT NULL,audio BLOB,source_signature TEXT NOT NULL); CREATE TABLE shared_revision_receipts(capture_id TEXT NOT NULL,actor TEXT NOT NULL,operation_id TEXT NOT NULL,signature TEXT NOT NULL,PRIMARY KEY(capture_id,actor,operation_id))'); databases.push(shared);
  const fields = metadata(randomUUID(), audio), ticket = randomUUID(), result = { text: originalText, providerRequestId: 'fictional-only', usageDurationSeconds: 1.2 };
  const source = { localSessionId: fields.sessionId, draftId: fields.draftId, attemptId: fields.sourceAttemptId, finalizeId: 'final-1', sequence: 1, capturedAt: '2026-10-17T00:00:00.000Z', durationMs: fields.durationMs, audio: { byteLength: audio.length, sha256: sha(audio), mimeType: fields.mimeType } };
  const first = { text: originalText, textSource: 'asr', clientCreatedAt: '2026-10-17T00:00:00.000Z' };
  const material = { id: 'material-1', classId: 'class-1', authorId: 'alice', source, firstTranscript: first, audioReady: true, version: 9, effectiveText: '修订展示文本', revisions: [{ operationId: 'revision-1' }] };
  shared.prepare('INSERT INTO shared_materials VALUES(?,?,?,?,?,?,?)').run(material.id, material.classId, material.authorId, 'original-source', JSON.stringify(material), audio, sha('source-signature'));
  shared.prepare('INSERT INTO shared_revision_receipts VALUES(?,?,?,?)').run(material.id, 'alice', 'revision-1', sha('revision-signature'));
  const interview = dbAt(state, dbNames[2], 'CREATE TABLE interviews(id TEXT PRIMARY KEY,class_id TEXT NOT NULL,author_id TEXT NOT NULL,data TEXT NOT NULL); CREATE TABLE interview_chunks(interview_id TEXT NOT NULL,id TEXT NOT NULL,sequence INTEGER NOT NULL,metadata TEXT NOT NULL,audio BLOB,PRIMARY KEY(interview_id,id),UNIQUE(interview_id,sequence)); CREATE TABLE interview_receipts(actor TEXT NOT NULL,operation_id TEXT NOT NULL,signature TEXT NOT NULL,response TEXT NOT NULL,PRIMARY KEY(actor,operation_id)); CREATE TABLE interview_voiceprints(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE interview_outline(id INTEGER PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE interview_provider_events(interview_id TEXT NOT NULL,event_id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(interview_id,event_id)); CREATE TABLE interview_classification_jobs(id TEXT PRIMARY KEY,interview_id TEXT NOT NULL,turn_id TEXT NOT NULL,binding TEXT NOT NULL,status TEXT NOT NULL,data TEXT NOT NULL); CREATE TABLE interview_followup_jobs(id TEXT PRIMARY KEY,interview_id TEXT NOT NULL,binding TEXT NOT NULL,status TEXT NOT NULL,data TEXT NOT NULL)'); databases.push(interview);
  interview.prepare('INSERT INTO interviews VALUES(?,?,?,?)').run('interview-1', 'class-1', 'alice', JSON.stringify({ id: 'interview-1', classId: 'class-1', authorId: 'alice', firstFinal: { text: originalText } }));
  interview.prepare('INSERT INTO interview_chunks VALUES(?,?,?,?,?)').run('interview-1', 'chunk-1', 1, JSON.stringify({ sha256: sha(audio), byteLength: audio.length }), audio);
  interview.prepare('INSERT INTO interview_followup_jobs VALUES(?,?,?,?,?)').run('followup-1', 'interview-1', '{}', 'unknown', '{}');
  const evidence = dbAt(state, dbNames[3], 'CREATE TABLE evidence_heads(material_id TEXT PRIMARY KEY,revision INTEGER NOT NULL,current_batch_id TEXT); CREATE TABLE evidence_batches(id TEXT PRIMARY KEY,material_id TEXT NOT NULL,revision INTEGER NOT NULL,payload TEXT NOT NULL,UNIQUE(material_id,revision)); CREATE TABLE evidence_receipts(material_id TEXT NOT NULL,actor_id TEXT NOT NULL,operation_id TEXT NOT NULL,signature TEXT NOT NULL,PRIMARY KEY(material_id,actor_id,operation_id)); CREATE TABLE evidence_jobs(id TEXT PRIMARY KEY,material_id TEXT NOT NULL,actor_id TEXT NOT NULL,status TEXT NOT NULL,payload TEXT NOT NULL)'); databases.push(evidence);
  evidence.prepare('INSERT INTO evidence_batches VALUES(?,?,?,?)').run('batch-1', material.id, 1, '{"raw":"kept"}'); evidence.prepare('INSERT INTO evidence_heads VALUES(?,?,?)').run(material.id, 1, 'batch-1'); evidence.prepare('INSERT INTO evidence_jobs VALUES(?,?,?,?,?)').run('job-1', material.id, 'alice', 'unknown', '{"outcome":"unknown"}');
  const guidance = dbAt(state, dbNames[4], 'CREATE TABLE guidance_states(class_id TEXT NOT NULL,actor_id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(class_id,actor_id)); CREATE TABLE guidance_jobs(id TEXT PRIMARY KEY,class_id TEXT NOT NULL,actor_id TEXT NOT NULL,binding TEXT NOT NULL,status TEXT NOT NULL,data TEXT NOT NULL); CREATE TABLE guidance_receipts(class_id TEXT NOT NULL,actor_id TEXT NOT NULL,operation_id TEXT NOT NULL,signature TEXT NOT NULL,PRIMARY KEY(class_id,actor_id,operation_id))'); databases.push(guidance);
  guidance.prepare('INSERT INTO guidance_states VALUES(?,?,?)').run('class-1', 'alice', '{"humanDecision":"kept"}');
  const asr = dbAt(state, dbNames[5], 'PRAGMA user_version=1; CREATE TABLE asr_jobs(ticket TEXT PRIMARY KEY,client_key TEXT NOT NULL UNIQUE,generation_key TEXT NOT NULL UNIQUE,payload TEXT NOT NULL)'); databases.push(asr);
  const job = { ticket, metadata: fields, fingerprint: sha(JSON.stringify(fields)), owner: 'alice', clientKey: JSON.stringify(['alice', fields.asrJobId]), generationKey: JSON.stringify(['alice', generationKey(fields)]), state: 'succeeded', outcome: 'responded', createdAt: 1, updatedAt: 2, expiresAt: 3, result };
  if (success) asr.prepare('INSERT INTO asr_jobs VALUES(?,?,?,?)').run(ticket, job.clientKey, job.generationKey, JSON.stringify(job));
  const inventory = { stateDirectory: state };
  if (ack) {
    inventory.ackDatabasePath = join(state, '.collection-asr-first-text-acks.sqlite');
    const acknowledgments = dbAt(state, '.collection-asr-first-text-acks.sqlite', 'CREATE TABLE asr_first_text_acks(owner TEXT NOT NULL,operation_id TEXT NOT NULL,ticket TEXT NOT NULL UNIQUE,signature TEXT NOT NULL,receipt TEXT NOT NULL,PRIMARY KEY(owner,operation_id))'); databases.push(acknowledgments);
    if (success) {
      const receipt = { schema: 'kdl.asr.first-text-ack.v1', scope: 'server-material-saved', browserLocalSaved: false, operationId: 'ack-1', owner: 'alice', ticket, materialId: material.id, classId: material.classId, metadataSha256: job.fingerprint, resultSha256: sha(canonicalAsrAck(result)), textSha256: sha(originalText), sourceSha256: sha(audio), sourceBytes: audio.length, mimeType: fields.mimeType, materialSourceSha256: sha(canonicalAsrAck(source)), firstTranscriptSha256: sha(canonicalAsrAck(first)), materialVersion: 2, acknowledgedAt: '2026-10-17T00:00:00.000Z' };
      acknowledgments.prepare('INSERT INTO asr_first_text_acks VALUES(?,?,?,?,?)').run('alice', 'ack-1', ticket, asrAckInputSignature({ operationId: 'ack-1', ticket, metadata: fields, materialId: material.id }), JSON.stringify(receipt));
    }
  }
  if (budget) {
    inventory.budgetPath = join(state, 'original-budget.sqlite');
    const ledger = dbAt(state, 'original-budget.sqlite', 'CREATE TABLE fusion_live_calls(approval_ref TEXT,event_id TEXT,provider TEXT,request_hash TEXT,reserved_usd REAL,status TEXT,result TEXT,created_at TEXT,PRIMARY KEY(approval_ref,event_id,provider)); CREATE TABLE m028_budget_reservations(id TEXT PRIMARY KEY,payload TEXT)'); databases.push(ledger);
    ledger.prepare('INSERT INTO fusion_live_calls VALUES(?,?,?,?,?,?,?,?)').run('fictional-original-approval', 'original-paid-event', 'fictional-provider', sha('input'), 0.125, 'unknown', '{"outcome":"unknown"}', '2026-10-17T00:00:00.000Z');
    inventory.authorizationPath = join(state, 'original-budget-authorization.json'); inventory.activationPath = join(state, 'original-budget-activation.json');
    const authorizationBytes = JSON.stringify({ schema: 'kdl.fusion.live-authorization.v1', authorized: true, dataClass: 'fictional', approvalRef: 'fictional-original-approval', maxCalls: 10, maxUsd: 1, notBefore: 1, expiresAt: 1000 });
    await writeFile(inventory.authorizationPath, authorizationBytes); await writeFile(inventory.activationPath, JSON.stringify({ schema: 'kdl.m028.analysis-activation.v2', authorized: true, approvalRef: 'fictional-original-approval', authorizationSha256: sha(authorizationBytes), databasePath: inventory.budgetPath, notBefore: 1, expiresAt: 1000, provider: 'deepseek', model: 'deepseek-flash', scope: 'online-analysis', tasks: ['shared_evidence_classification', 'classroom_guidance', 'interview_followup'] }));
  }
  await writeFile(join(state, 'team-members.json'), JSON.stringify({ version: 1, members: [{ id: 'alice', hash: sha('fictional-token-not-a-real-token'), revoked: true }] }));
  const authorizationBatch = randomUUID();
  await writeFile(join(state, 'authorization.json'), JSON.stringify({ version: 'kdl.m024.authorization.v1', authorized: true, batchId: authorizationBatch, scope: 'kdl-team-classroom-trial', issuedAt: '2020-01-01T00:00:00.000Z', expiresAt: '2020-01-02T00:00:00.000Z', maxCalls: 100, maxDurationMs: 25000 }));
  await mkdir(join(state, 'dispatch')); await writeFile(join(state, 'dispatch/1.json'), JSON.stringify({ batchId: authorizationBatch, ticket, sourceSha256: sha(audio), durationMs: fields.durationMs, reservedAt: '2020-01-01T01:00:00.000Z' }));
  await writeFile(join(state, 'collection-worker-control.json'), '{"state":"stopped","pid":1}');
  const readPins = [];
  if (keepOpen) {
    for (const db of databases) {
      const pin = new DatabaseSync(db.location(), { readOnly: true }); pin.exec('BEGIN'); pin.prepare('SELECT count(*) AS count FROM sqlite_schema').get(); readPins.push(pin);
    }
  }
  let writersClosed = false;
  function closeWriters() { if (writersClosed) return; for (const db of databases) db.close(); writersClosed = true; }
  if (!keepOpen) closeWriters();
  const maintenance = openWriterMaintenance({ inventory, dataNamespace: 'fictional-data', origin: 'https://fictional.invalid' });
  const participant = joinCollectionWriters(state, 'fictional-backup-writer'); assert.ok(participant);
  participant.bind({ freezeAdmission() {}, async settle() { closeWriters(); } });
  let proof;
  async function freeze() { proof = await maintenance.freeze({ operationId: 'backup-operation', timeoutMs: 2000 }); return proof; }
  t.after(() => { closeWriters(); participant.stopped(); maintenance.close(); for (const pin of readPins) { pin.exec('ROLLBACK'); pin.close(); } });
  return { home, state, inventory, databases, maintenance, participant, freeze, ticket, fields, job, material, target: join(home, 'backup'), async backup() { return createConsistentCollectionBackup({ proof: await freeze(), targetDirectory: join(home, 'backup') }); } };
}
function mutate(path, work) { const db = new DatabaseSync(path); try { work(db); } finally { db.close(); } }

test('speech PCM, unresolved cloud operations and used allowance survive cold restore; orphaned PCM is rejected', async t => {
  for (const corrupt of [false, true]) {
    const f = await fixture(t);
    mutate(join(f.state, 'online-interviews.sqlite'), db => {
      db.exec(`CREATE TABLE interview_speech_streams(id TEXT PRIMARY KEY,interview_id TEXT,data TEXT);
        CREATE TABLE interview_speech_operations(actor TEXT,operation_id TEXT,signature TEXT,data TEXT);
        CREATE TABLE interview_speech_frames(stream_id TEXT,sequence INTEGER,data TEXT,audio BLOB);
        CREATE TABLE interview_speech_events(stream_id TEXT,event_id TEXT,data TEXT);
        CREATE TABLE interview_speech_features(profile_id TEXT PRIMARY KEY,data TEXT);
        CREATE TABLE interview_speech_usage(id INTEGER PRIMARY KEY,data TEXT);
        CREATE TABLE interview_speech_groups(id TEXT PRIMARY KEY,data TEXT);
        CREATE TABLE IF NOT EXISTS interview_voiceprints(id TEXT PRIMARY KEY,data TEXT);`);
      const stream = { id: 'speech-one', interviewId: 'interview-1', classId: 'class-1', actor: 'alice', nextSequence: 2, state: 'unknown' };
      db.prepare('INSERT INTO interview_speech_streams VALUES(?,?,?)').run(stream.id, stream.interviewId, JSON.stringify(stream));
      const frame = { streamId: stream.id, interviewId: stream.interviewId, sequence: 1, startMs: 0, endMs: 1000, chunkIds: ['chunk-1'], sha256: sha(audio) };
      db.prepare('INSERT INTO interview_speech_frames VALUES(?,?,?,?)').run(corrupt ? 'missing-stream' : stream.id, 1, JSON.stringify(frame), audio);
      db.prepare('INSERT INTO interview_speech_operations VALUES(?,?,?,?)').run('alice', 'cloud-once', sha('fixed-operation'), JSON.stringify({
        id: 'cloud-once', actor: 'alice', interviewId: stream.interviewId, streamId: stream.id, state: 'unknown', action: 'append' }));
      db.prepare('INSERT INTO interview_speech_events VALUES(?,?,?)').run(stream.id, 'saved-event', JSON.stringify({ text: '虚构首文', final: true }));
      db.prepare('INSERT INTO interview_voiceprints VALUES(?,?)').run('profile-one', JSON.stringify({ id: 'profile-one', state: 'delete_pending' }));
      db.prepare('INSERT INTO interview_speech_features VALUES(?,?)').run('profile-one', JSON.stringify({ profileId: 'profile-one', featureId: 'fictional-private-feature', groupId: 'fixture_group', state: 'delete_pending' }));
      db.prepare('INSERT INTO interview_speech_usage VALUES(1,?)').run(JSON.stringify({ audioMs: 1000, voiceprintRequests: 2, authorizations: { original: { approvalRef: 'fictional' } } }));
      db.prepare('INSERT INTO interview_speech_groups VALUES(?,?)').run('fixture_group', JSON.stringify({ state: 'unknown' }));
    });
    if (corrupt) { await assert.rejects(f.backup(), error => error.code === 'COLLECTION_BACKUP_SPEECH_INVALID'); continue; }
    const saved = await f.backup(), targetDirectory = join(f.home, 'speech-cold-restore');
    await restoreConsistentCollectionBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256, targetDirectory });
    const restored = new DatabaseSync(join(targetDirectory, 'state/online-interviews.sqlite'), { readOnly: true });
    try {
      assert.deepEqual(Buffer.from(restored.prepare('SELECT audio FROM interview_speech_frames').get().audio), audio);
      assert.equal(JSON.parse(restored.prepare('SELECT data FROM interview_speech_operations').get().data).state, 'unknown');
      assert.equal(JSON.parse(restored.prepare('SELECT data FROM interview_speech_features').get().data).state, 'delete_pending');
      assert.deepEqual(JSON.parse(restored.prepare('SELECT data FROM interview_speech_usage').get().data), { audioMs: 1000, voiceprintRequests: 2, authorizations: { original: { approvalRef: 'fictional' } } });
      await assert.rejects(async () => assertCollectionRecoveryNotIsolated(join(targetDirectory, 'state')), error => /RECOVERY/.test(error.code));
    } finally { restored.close(); }
  }
});

test('canonical PCM, sparse receipts, unknown submissions and sealed targets survive cold backup without cloud replay',async t=>{
  for(const corrupt of [false,true]){
    const f=await fixture(t);let expected;
    mutate(join(f.state,'online-interviews.sqlite'),db=>{
      const binding={actor:'alice',classId:'class-1',interviewId:'stream-backup'},segmentId='stream-segment';
      db.prepare('INSERT INTO interviews VALUES(?,?,?,?)').run(binding.interviewId,binding.classId,binding.actor,JSON.stringify({id:binding.interviewId,classId:binding.classId,authorId:binding.actor,turns:[]}));
      const stream=createInterviewStream({db,transact(work){db.exec('BEGIN IMMEDIATE');try{const result=work();db.exec('COMMIT');return result;}catch(error){db.exec('ROLLBACK');throw error;}},now:()=>Date.now(),authorizeStream(){},authorizeAudio(){}});
      const pcm=new Int16Array(111);pcm[0]=-12345;pcm[110]=23456;expected=Buffer.from(pcm.buffer);
      const meta={interviewId:binding.interviewId,segmentId,id:'stream-block',sequence:1,segmentSequence:1,startSample:0,sampleCount:111,capturedAt:new Date().toISOString(),sha256:sha(expected),format:'pcm16-stream-v1',pcm:pcm.buffer};
      stream.append(binding,meta);stream.seal(binding,{segmentId,lastSequence:1,endSample:111,firstSequence:1,startSample:0,reason:'stop',endedAt:new Date().toISOString()});stream.close();
      db.prepare('INSERT INTO interview_stream_epochs VALUES(?,?,?,?)').run('epoch-backup',binding.interviewId,'unknown',JSON.stringify({...binding,id:'epoch-backup',state:'unknown',startSample:0,endSample:111}));
      db.prepare('INSERT INTO interview_stream_submissions VALUES(?,?,?,?)').run(binding.interviewId,1,'epoch-backup','unknown');db.prepare('INSERT INTO interview_stream_attempts VALUES(?,?,?,?)').run('epoch-backup',binding.interviewId,1,'unknown');
      if(corrupt)db.prepare('UPDATE interview_stream_receipts SET data=?').run(JSON.stringify({...meta,sha256:'0'.repeat(64),pcm:undefined}));
    });
    if(corrupt){await assert.rejects(f.backup(),error=>error.code==='COLLECTION_BACKUP_STREAM_INVALID');continue;}
    const saved=await f.backup(),targetDirectory=join(f.home,'canonical-cold-restore');await restoreConsistentCollectionBackup({directory:saved.directory,expectedManifestSha256:saved.manifestSha256,targetDirectory});
    const restored=new DatabaseSync(join(targetDirectory,'state/online-interviews.sqlite'),{readOnly:true});
    try{assert.deepEqual(Buffer.from(restored.prepare('SELECT pcm FROM interview_stream_blocks').get().pcm),expected);assert.equal(restored.prepare('SELECT state FROM interview_stream_submissions').get().state,'unknown');assert.equal(restored.prepare('SELECT count(*) n FROM interview_stream_targets').get().n,1);assert.equal(restored.prepare('SELECT count(*) n FROM interview_stream_attempts').get().n,1);}finally{restored.close();}
    await assert.rejects(async()=>assertCollectionRecoveryNotIsolated(join(targetDirectory,'state')),error=>/RECOVERY/.test(error.code));
  }
});

test('TGMD scores, stable identities, revisions and original receipts survive the same frozen classroom backup and isolated restore', async t => {
  const f = await fixture(t);
  const db = new DatabaseSync(join(f.state, 'online-classrooms.sqlite'));
  const context = () => ({actor:{id:'alice',role:'observer',displayName:'虚构测评教师'},rosters:[]});
  const tgmd = createTgmdStore({database:db,context,now:()=>Date.parse('2026-10-19T00:00:00Z'),transact(actor,work){
    db.exec('BEGIN IMMEDIATE'); try { const value=work(context(actor));db.exec('COMMIT');return value; } catch(error){db.exec('ROLLBACK');throw error;}
  }});
  const student={id:'tgmd-student-backup',name:'虚构学生',number:'001',sex:'unknown',birthDate:''};
  const roster={id:'tgmd-roster-backup',ownerId:'alice',version:0,schoolName:'虚构学校',className:'虚构测评班',students:[student],archived:false};
  tgmd.execute('alice',{operationId:'tgmd-backup-roster',expectedRevision:0,command:'saveRoster',payload:{roster}});
  const assessment={id:'tgmd-assessment-backup',ownerId:'alice',version:0,name:'无收费恢复测评',date:'2026-10-19',rosterId:roster.id,rosterVersion:1,
    students:[{...student,scores:Array.from({length:100},(_,i)=>i===99?null:i%2),attendance:'present',note:'保留缺项与首个编号',cursor:{skill:12,trial:1}}],
    status:'ongoing',archived:false,ruleVersion:TGMD_RULE_VERSION,createdAt:'2026-10-19T00:00:00Z',updatedAt:'2026-10-19T00:00:00Z'};
  const original={operationId:'tgmd-backup-original',expectedRevision:1,command:'saveAssessment',payload:{assessment}};
  const receipt=tgmd.execute('alice',original), before=tgmd.workspace('alice');db.close();
  const saved=await f.backup(),targetDirectory=join(f.home,'tgmd-cold-restore');
  await restoreConsistentCollectionBackup({directory:saved.directory,expectedManifestSha256:saved.manifestSha256,targetDirectory});
  const restoredDb=new DatabaseSync(join(targetDirectory,'state/online-classrooms.sqlite'),{readOnly:true});
  try {
    const restored=createTgmdStore({database:restoredDb,context,now:()=>0,transact(){throw Error('RESTORE_READ_ONLY');}});
    assert.deepEqual(restored.workspace('alice'),before);
    assert.deepEqual(restored.reconcile('alice',original),{ok:true,protocol:'kdl.tgmd.v1',status:'confirmed',operationId:original.operationId,workspace:receipt.workspace});
    assert.equal(restored.workspace('alice').assessments[0].students[0].scores[99],null);
    assert.equal(restoredDb.prepare('SELECT count(*) AS n FROM tgmd_student_identities').get().n,1);
    assert.equal(JSON.parse(restoredDb.prepare('SELECT data FROM online_state').get().data).receipts[0].operationId,'kept-operation');
  } finally {restoredDb.close();}
  assert.equal(saved.manifest.files['state/online-classrooms.sqlite'].database.tables.tgmd_history,2);
  assert.equal(saved.manifest.files['state/online-classrooms.sqlite'].database.tables.tgmd_receipts,2);
});

test('TGMD collaboration scores, authored history, original receipts and pending handoffs survive frozen backup and isolated readonly restore', async t => {
  const f=await fixture(t),livePath=join(f.state,'online-classrooms.sqlite');
  const db=new DatabaseSync(livePath),now=()=>Date.parse('2026-10-20T00:00:00Z');
  const context=actor=>({actor:{id:actor,role:'observer',displayName:actor==='alice'?'虚构教师甲':'虚构教师乙'},rosters:[],
    directory:[{id:'alice',displayName:'虚构教师甲'},{id:'bob',displayName:'虚构教师乙'}]});
  const tgmd=createTgmdStore({database:db,context,now,transact(actor,work){
    db.exec('BEGIN IMMEDIATE');try{const value=work(context(actor));db.exec('COMMIT');return value;}catch(error){db.exec('ROLLBACK');throw error;}
  }});
  const student={id:'tgmd-student-collab-backup',name:'虚构协作学生',number:'001',sex:'unknown',birthDate:''};
  const roster={id:'tgmd-roster-collab-backup',ownerId:'alice',version:0,schoolName:'虚构学校',className:'虚构协作班',students:[student],archived:false};
  let original,before,originalReceipt,authoredHistory;
  const names=['tgmd_collab_meta','tgmd_collab_assessments','tgmd_collab_invitations','tgmd_collab_receipts','tgmd_collab_history'];
  const counts={};
  try {
    tgmd.execute('alice',{operationId:'tgmd-collab-backup-roster',expectedRevision:0,command:'saveRoster',payload:{roster}});
    const command=(operationId,command,payload)=>({operationId,command,payload});
    const assessmentId='tgmd-assessment-collab-backup';
    tgmd.executeCollaboration('alice',command('tgmd-collab-backup-create','createAssessment',{assessmentId,rosterId:roster.id,studentIds:[student.id],name:'虚构协作恢复测评',date:'2026-10-20'}));
    tgmd.executeCollaboration('alice',command('tgmd-collab-backup-invite','invite',{assessmentId,toMemberId:'bob'}));
    const invitation=tgmd.collaborationWorkspace('bob').invitations[0];
    tgmd.executeCollaboration('bob',command('tgmd-collab-backup-accept','respondInvitation',{invitationId:invitation.id,action:'accept'}));
    tgmd.executeCollaboration('alice',command('tgmd-collab-backup-claim','claimStudent',{assessmentId,studentId:student.id,expectedAssignmentEpoch:0}));
    original=command('tgmd-collab-backup-score','saveStudent',{assessmentId,studentId:student.id,expectedVersion:0,assignmentEpoch:1,
      student:{scores:Array.from({length:100},(_,index)=>index===0?1:null),attendance:'present',note:'虚构教师甲已完成首项',cursor:{skill:0,trial:0}}});
    tgmd.executeCollaboration('alice',original);
    tgmd.executeCollaboration('alice',command('tgmd-collab-backup-send','sendHandoff',{assessmentId,studentId:student.id,toMemberId:'bob',expectedVersion:1,assignmentEpoch:1}));
    before=tgmd.collaborationWorkspace('alice');
    assert.equal(before.assessments[0].handoffs[0].status,'pending');assert.equal(before.assessments[0].assignments[student.id].memberId,'alice');
    originalReceipt=db.prepare('SELECT * FROM tgmd_collab_receipts WHERE actor_id=? AND operation_id=?').get('alice',original.operationId);
    authoredHistory=db.prepare('SELECT * FROM tgmd_collab_history WHERE assessment_id=? ORDER BY version').all(assessmentId);
    for(const name of names)counts[name]=db.prepare('SELECT count(*) AS n FROM '+name).get().n;
  } finally {db.close();}
  const saved=await f.backup(),targetDirectory=join(f.home,'tgmd-collaboration-cold-restore');
  const sourceManifestPath=join(f.home,'tgmd-collaboration-source-manifest.json');await writeFile(sourceManifestPath,await readFile(join(saved.directory,manifestName)));
  async function liveHashes(){
    const hashes={};
    async function walk(directory,prefix=''){
      const entries=await readdir(directory,{withFileTypes:true});entries.sort((a,b)=>a.name.localeCompare(b.name));
      for(const entry of entries){const path=join(directory,entry.name),key=prefix+entry.name;
        if(entry.isDirectory())await walk(path,key+'/');else{assert.ok(entry.isFile(),'fictional live inventory contains only regular files');hashes[key]=sha(await readFile(path));}}
    }
    await walk(f.state);return hashes;
  }
  const liveBefore=await liveHashes();
  const restored=await restoreConsistentCollectionBackup({directory:saved.directory,expectedManifestSha256:saved.manifestSha256,targetDirectory});
  assert.equal(restored.automaticallyStarted,false);assert.equal(restored.authorityRestored,false);
  await verifyRestoredConsistentCollectionBackup({directory:targetDirectory,sourceManifestPath,expectedManifestSha256:saved.manifestSha256});
  assert.throws(()=>assertCollectionRecoveryNotIsolated(restored.stateDirectory),{code:'COLLECTION_RECOVERY_ISOLATED'});
  const restoredDb=new DatabaseSync(join(restored.stateDirectory,'online-classrooms.sqlite'),{readOnly:true});
  try {
    const restoredNames=restoredDb.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name LIKE 'tgmd_collab_%' ORDER BY name").all().map(row=>row.name);
    assert.deepEqual(restoredNames,[...names].sort());
    for(const name of names){assert.equal(restoredDb.prepare('SELECT count(*) AS n FROM '+name).get().n,counts[name]);assert.equal(saved.manifest.files['state/online-classrooms.sqlite'].database.tables[name],counts[name]);}
    const a=decodeTgmdStoredJson(restoredDb.prepare('SELECT data FROM tgmd_collab_assessments WHERE id=?').get(before.assessments[0].id).data);
    assert.deepEqual(a,before.assessments[0]);assert.equal(a.students[0].number,'001');assert.equal(a.students[0].scores[0],1);assert.ok(a.students[0].scores.slice(1).every(score=>score===null));
    assert.equal(a.studentVersions[student.id],1);assert.deepEqual(a.studentAuthors[student.id],['alice']);assert.equal(a.assignments[student.id].epoch,2);
    assert.equal(a.assignments[student.id].memberId,'alice');assert.equal(a.handoffs[0].toMemberId,'bob');assert.equal(a.handoffs[0].status,'pending');
    assert.deepEqual(restoredDb.prepare('SELECT * FROM tgmd_collab_receipts WHERE actor_id=? AND operation_id=?').get('alice',original.operationId),originalReceipt);
    assert.deepEqual(restoredDb.prepare('SELECT * FROM tgmd_collab_history WHERE assessment_id=? ORDER BY version').all(a.id),authoredHistory);
    const scoreHistory=authoredHistory.find(row=>row.operation_id===original.operationId);assert.equal(scoreHistory.actor_id,'alice');assert.equal(scoreHistory.command,'saveStudent');
    assert.equal(decodeTgmdStoredJson(scoreHistory.snapshot).students[0].scores[0],1);
    const readonlyStore=createTgmdStore({database:restoredDb,context,now:()=>0,transact(){throw Error('RESTORE_READ_ONLY');}});
    const confirmed=readonlyStore.reconcileCollaboration('alice',original);assert.equal(confirmed.status,'confirmed');assert.deepEqual(confirmed.workspace,before);
    assert.equal(JSON.parse(restoredDb.prepare('SELECT data FROM online_state').get().data).receipts[0].operationId,'kept-operation');
  } finally {restoredDb.close();}
  assert.deepEqual(await liveHashes(),liveBefore,'isolated restore and readonly inspection never rewrite any live source file');
});

test('selection journal auxiliary tables are sealed and restored in the same original classroom database', async t => {
  const f = await fixture(t);
  const generation = 'fictional-selection-generation';
  const patch = { protocol: 'kdl.online.selection-sync.v1', classId: 'class-1', streamGeneration: generation, cursor: 1,
    selectionRevision: 1, baseSelectionRevision: 0, workspaceRevision: 7, changes: { assignments: { upsert: [{ studentId: 'student-1', memberId: 'alice', version: 1, assignedAt: '2026-10-18T00:00:00Z' }], remove: [] } } };
  mutate(join(f.state, 'online-classrooms.sqlite'), db => {
    db.exec('CREATE TABLE online_selection_heads(class_id TEXT PRIMARY KEY,generation TEXT NOT NULL,cursor INTEGER NOT NULL,revision INTEGER NOT NULL,view TEXT NOT NULL); CREATE TABLE online_selection_events(class_id TEXT NOT NULL,cursor INTEGER NOT NULL,generation TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(class_id,cursor))');
    db.prepare('INSERT INTO online_selection_heads VALUES(?,?,?,?,?)').run('class-1', generation, 1, 1, '{"fictional":"view"}');
    db.prepare('INSERT INTO online_selection_events VALUES(?,?,?,?)').run('class-1', 1, generation, JSON.stringify(patch));
  });
  const saved = await f.backup(), targetDirectory = join(f.home, 'selection-cold-restore');
  const sourceManifestPath = join(f.home, 'selection-source-manifest.json'); await writeFile(sourceManifestPath, await readFile(join(saved.directory, manifestName)));
  await restoreConsistentCollectionBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256, targetDirectory });
  await verifyRestoredConsistentCollectionBackup({ directory: targetDirectory, sourceManifestPath, expectedManifestSha256: saved.manifestSha256 });
  const firstReceipt=JSON.parse(await readFile(join(targetDirectory,'restore-receipt.json'),'utf8'));
  assert.match(firstReceipt.selectionStreamGeneration,/^[a-f0-9-]{36}$/);
  const secondTarget=join(f.home,'selection-second-cold-restore');
  await restoreConsistentCollectionBackup({directory:saved.directory,expectedManifestSha256:saved.manifestSha256,targetDirectory:secondTarget});
  const secondReceipt=JSON.parse(await readFile(join(secondTarget,'restore-receipt.json'),'utf8'));
  assert.notEqual(secondReceipt.selectionStreamGeneration,firstReceipt.selectionStreamGeneration,'each real restore creates a fresh persistent stream identity');
  const restored = new DatabaseSync(join(targetDirectory, 'state/online-classrooms.sqlite'), { readOnly: true });
  try {
    assert.equal(restored.prepare('SELECT generation FROM online_selection_heads').get().generation, generation);
    assert.deepEqual(JSON.parse(restored.prepare('SELECT data FROM online_selection_events').get().data), patch);
    assert.equal(JSON.parse(restored.prepare('SELECT data FROM online_state').get().data).receipts[0].operationId, 'kept-operation');
  } finally { restored.close(); }
  assert.equal(saved.manifest.files['state/online-classrooms.sqlite'].database.tables.online_selection_heads, 1);
  assert.equal(saved.manifest.files['state/online-classrooms.sqlite'].database.tables.online_selection_events, 1);
});

test('one live frozen cohort snapshots all SQLite databases including committed WAL, raw sources, first text, old receipts and unknown budget without copying authority', async t => {
  const f = await fixture(t, { keepOpen: true }); assert.ok((await lstat(join(f.state, 'shared-materials.sqlite-wal'))).size > 0);
  const sourceFiles = Object.fromEntries(await Promise.all(['authorization.json', 'team-members.json', 'dispatch/1.json', 'original-budget-authorization.json'].map(async name => [name, await readFile(join(f.state, name))])));
  const saved = await f.backup(), verified = await verifyConsistentCollectionBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256 });
  assert.equal(verified.manifest.scope, 'owned-managed-cohort'); assert.equal(verified.manifest.wholeSystemConsistency, false); assert.equal(verified.manifest.browserSnapshotIncluded, false);
  assert.deepEqual(verified.manifest.crossReferences, { classes: 1, materials: 1, interviews: 1, asrJobs: 1, succeededAsrJobs: 1, firstTextAcknowledgments: 1 });
  assert.equal(verified.manifest.coverage.budget, 'included');
  const shared = new DatabaseSync(join(saved.directory, 'state/shared-materials.sqlite'), { readOnly: true }); try { const row = shared.prepare('SELECT * FROM shared_materials').get(); assert.deepEqual(Buffer.from(row.audio), audio); const value = JSON.parse(row.metadata); assert.equal(value.firstTranscript.text, originalText); assert.equal(value.effectiveText, '修订展示文本'); assert.equal(value.version, 9); } finally { shared.close(); }
  const budget = new DatabaseSync(join(saved.directory, 'budget/ledger.sqlite'), { readOnly: true }); try { assert.deepEqual({ ...budget.prepare('SELECT status,reserved_usd FROM fusion_live_calls').get() }, { status: 'unknown', reserved_usd: 0.125 }); } finally { budget.close(); }
  for (const [name, bytes] of Object.entries(sourceFiles)) assert.deepEqual(await readFile(join(f.state, name)), bytes);
  const payload = Object.keys(saved.manifest.files); assert.ok(!payload.some(name => /-wal$|-shm$|owner|write-control|write-gate|worker-control/.test(name)));
  for (const name of dbNames) { const db = new DatabaseSync(join(saved.directory, 'state', name), { readOnly: true }); try { assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'delete'); } finally { db.close(); } }
});

test('forged, serialized and caller-closed proofs are rejected before target creation', async t => {
  const f = await fixture(t), proof = await f.freeze();
  for (const invalid of [undefined, { closed: true }, JSON.parse(JSON.stringify(proof))]) { const target = join(f.home, randomUUID()); await assert.rejects(createConsistentCollectionBackup({ proof: invalid, targetDirectory: target }), error => error.code === 'MAINTENANCE_PROOF_INVALID'); await absent(target); }
});

test('release cannot revoke the live gate while an asynchronous frozen reader is active', async t => {
  const f = await fixture(t), proof = await f.freeze(); let unblock;
  const pending = withFrozenRead(proof, async lease => { lease.assertCurrent(); await new Promise(done => { unblock = done; }); lease.assertCurrent(); });
  assert.throws(() => f.maintenance.release(proof), error => error.code === 'MAINTENANCE_BACKUP_IN_PROGRESS'); unblock(); await pending;
  f.maintenance.release(proof); await assert.rejects(createConsistentCollectionBackup({ proof, targetDirectory: f.target }), error => error.code === 'MAINTENANCE_LIVE_PROOF_LOST'); await absent(f.target);
});

test('unacknowledged successful ASR blocks sealing and reports only original tickets, keeping the cohort frozen', async t => {
  const f = await fixture(t, { ack: false }); await assert.rejects(f.backup(), error => error.code === 'BACKUP_FIRST_TEXT_UNACKNOWLEDGED' && error.pendingCount === 1 && error.pendingTickets[0] === f.ticket && !error.message.includes(originalText));
  await absent(join(f.target, manifestName)); assert.equal(f.maintenance.status().phase, 'frozen');
});

test('unconfigured ACK and budget are explicitly not-configured only when there is no succeeded result', async t => {
  const f = await fixture(t, { success: false, ack: false, budget: false }), saved = await f.backup();
  assert.deepEqual(saved.manifest.coverage, { budget: 'not-configured', firstTextAcknowledgments: 'not-configured' }); assert.equal(saved.manifest.crossReferences.succeededAsrJobs, 0);
});

test('configured missing ACK database is rejected and not fabricated', async t => {
  const f = await fixture(t, { success: false, ack: false });
  // A new independently configured maintenance binding is required, not a mutable caller inventory.
  f.participant.stopped(); f.maintenance.close();
  const other = join(f.home, 'other-state'); await mkdir(other);
  const maintenance = openWriterMaintenance({ inventory: { stateDirectory: other, ackDatabasePath: join(other, '.collection-asr-first-text-acks.sqlite') }, dataNamespace: 'missing-ack', origin: 'https://fictional.invalid' });
  const participant = joinCollectionWriters(other, 'fictional'); participant.bind({ freezeAdmission() {}, async settle() {} });
  t.after(() => { participant.stopped(); maintenance.close(); }); const proof = await maintenance.freeze({ operationId: 'missing-ack', timeoutMs: 2000 });
  await assert.rejects(createConsistentCollectionBackup({ proof, targetDirectory: f.target }), error => error.code === 'ENOENT'); await absent(f.target);
});

test('a queued or processing ASR row is never treated as a quiet durable result', async t => {
  const f = await fixture(t); mutate(join(f.state, '.collection-asr-jobs.sqlite'), db => { const value = { ...f.job, state: 'processing', outcome: 'unknown' }; delete value.result; db.prepare('UPDATE asr_jobs SET payload=?').run(JSON.stringify(value)); });
  await assert.rejects(f.backup(), error => error.code === 'COLLECTION_BACKUP_ASR_UNSETTLED'); await absent(join(f.target, manifestName));
});

test('changed original first text and corrupt raw BLOB fail their cross references before sealing', async t => {
  const f = await fixture(t); mutate(join(f.state, 'shared-materials.sqlite'), db => db.prepare('UPDATE shared_materials SET audio=?').run(Buffer.from('corrupted-fictional-original')));
  await assert.rejects(f.backup(), error => error.code === 'COLLECTION_BACKUP_AUDIO_INVALID'); await absent(join(f.target, manifestName));
});

test('a valid ACK hash cannot hide a different original ASR text', async t => {
  const f = await fixture(t); mutate(join(f.state, '.collection-asr-jobs.sqlite'), db => { const value = { ...f.job, result: { ...f.job.result, text: 'another fictional response' } }; db.prepare('UPDATE asr_jobs SET payload=?').run(JSON.stringify(value)); });
  await assert.rejects(f.backup(), error => error.code === 'COLLECTION_BACKUP_ACK_INVALID'); await absent(join(f.target, manifestName));
});

test('orphaned evidence or unknown state media prevents a partial success manifest', async t => {
  const f = await fixture(t); mutate(join(f.state, 'online-evidence.sqlite'), db => db.prepare('UPDATE evidence_heads SET current_batch_id=?').run('missing-batch'));
  await assert.rejects(f.backup(), error => error.code === 'COLLECTION_BACKUP_CROSS_REFERENCE_INVALID'); await absent(join(f.target, manifestName));
  const g = await fixture(t); await writeFile(join(g.state, 'unknown-original-audio.webm'), audio); await assert.rejects(g.backup(), error => error.code === 'COLLECTION_BACKUP_UNSUPPORTED_SOURCE'); await absent(g.target);
});

test('existing targets and overlapping targets are never overwritten', async t => {
  const f = await fixture(t), proof = await f.freeze(); await mkdir(f.target); const sentinel = join(f.target, 'newer-data'); await writeFile(sentinel, 'keep');
  await assert.rejects(createConsistentCollectionBackup({ proof, targetDirectory: f.target }), error => error.code === 'EEXIST'); assert.equal(await readFile(sentinel, 'utf8'), 'keep');
  await assert.rejects(createConsistentCollectionBackup({ proof, targetDirectory: join(f.state, 'nested') }), error => error.code === 'COLLECTION_BACKUP_PATH_OVERLAP');
});

test('actual directory junctions and hard-linked source files are rejected without touching their targets', async t => {
  const f = await fixture(t), redirected = join(f.home, 'redirected'); await mkdir(redirected); await writeFile(join(redirected, 'sentinel'), 'keep');
  const alias = join(f.home, 'alias'); await symlink(redirected, alias, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(createConsistentCollectionBackup({ proof: await f.freeze(), targetDirectory: join(alias, 'backup') })); await absent(join(redirected, 'backup')); assert.equal(await readFile(join(redirected, 'sentinel'), 'utf8'), 'keep');
  const g = await fixture(t); await link(join(g.state, 'team-members.json'), join(g.home, 'members-hardlink'));
  await assert.rejects(g.backup(), error => error.code === 'COLLECTION_BACKUP_INVALID'); await absent(g.target);
});

test('a corrupted database is rejected before a sealed snapshot is created', async t => {
  const f = await fixture(t); await writeFile(join(f.state, 'online-evidence.sqlite'), Buffer.from('not a database'));
  await assert.rejects(f.backup()); await absent(join(f.target, manifestName));
});

test('external manifest pin, exact file set, empty directories and traversal names are verified before restore', async t => {
  const f = await fixture(t), saved = await f.backup();
  await assert.rejects(verifyConsistentCollectionBackup({ directory: saved.directory, expectedManifestSha256: '0'.repeat(64) }), error => error.code === 'COLLECTION_BACKUP_PIN_MISMATCH');
  await mkdir(join(saved.directory, 'extra-empty')); await assert.rejects(verifyConsistentCollectionBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256 }), error => error.code === 'COLLECTION_BACKUP_EXTRA_FILE');
  const g = await fixture(t), second = await g.backup(); const value = JSON.parse(await readFile(join(second.directory, manifestName), 'utf8'));
  value.files['../never-read.json'] = { role: 'injected', size: 1, sha256: '0'.repeat(64) }; await writeFile(join(second.directory, manifestName), JSON.stringify(value));
  const target = join(g.home, 'restore'); await assert.rejects(restoreConsistentCollectionBackup({ directory: second.directory, expectedManifestSha256: sha(JSON.stringify(value)), targetDirectory: target }), error => error.code === 'COLLECTION_BACKUP_INVALID'); await absent(target);
});

test('fresh restore preserves byte hashes and original authorization bindings, creates no live authority, and leaves newer current data unchanged', async t => {
  const f = await fixture(t), saved = await f.backup(); const target = join(f.home, 'isolated-restore');
  // The isolated test models later current data. Restore must never open it for writing.
  mutate(join(f.state, 'shared-materials.sqlite'), db => { const value = { ...f.material, effectiveText: 'newer-current-data', version: 10 }; db.prepare('UPDATE shared_materials SET metadata=?').run(JSON.stringify(value)); });
  const newer = await readFile(join(f.state, 'shared-materials.sqlite'));
  const restored = await restoreConsistentCollectionBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256, targetDirectory: target });
  assert.equal(restored.automaticallyStarted, false); assert.equal(restored.authorityRestored, false); assert.deepEqual(await readFile(join(f.state, 'shared-materials.sqlite')), newer);
  for (const [name, entry] of Object.entries(saved.manifest.files)) assert.equal(sha(await readFile(join(target, name))), entry.sha256);
  const originalBinding = JSON.parse(await readFile(join(target, 'budget/activation.json'), 'utf8')); assert.equal(originalBinding.databasePath, f.inventory.budgetPath);
  assert.ok(!(await readdir(restored.stateDirectory)).some(name => /owner|write-control|write-gate|worker-control/.test(name)));
  await assert.rejects(restoreConsistentCollectionBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256, targetDirectory: target }), error => error.code === 'EEXIST');
  await assert.rejects(restoreConsistentCollectionBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256, targetDirectory: f.state }), error => error.code === 'COLLECTION_BACKUP_PATH_OVERLAP');
});

test('unknown participants and unproven external budget owners never yield a backup proof', async t => {
  const home = await mkdtemp(join(tmpdir(), 'kdl-consistent-backup-blocked-')), state = join(home, 'state'); await mkdir(state);
  const maintenance = openWriterMaintenance({ inventory: { stateDirectory: state }, dataNamespace: 'empty-roster', origin: 'https://fictional.invalid' }); t.after(() => maintenance.close());
  await assert.rejects(maintenance.freeze({ operationId: 'no-roster', timeoutMs: 0 }), error => error.code === 'MAINTENANCE_ROSTER_UNPROVEN');
  const other = join(home, 'other'); await mkdir(other); const external = openWriterMaintenance({ inventory: { stateDirectory: other, budgetPath: join(home, 'outside-budget.sqlite') }, dataNamespace: 'external-budget', origin: 'https://fictional.invalid' }); t.after(() => external.close());
  await assert.rejects(external.freeze({ operationId: 'external', timeoutMs: 0 }), error => error.code === 'UNVERIFIED_EXTERNAL_BUDGET_WRITERS');
  await assert.rejects(maintenance.freeze({ operationId: 'all-system', scope: 'all-writers', timeoutMs: 0 }), error => error.code === 'UNVERIFIED_LEGACY_OR_OFFLINE_WRITERS');
});

test('unknown approval fields are refused instead of copying credential-shaped configuration as budget authorization', async t => {
  const f = await fixture(t); const value = JSON.parse(await readFile(f.inventory.authorizationPath, 'utf8')); value.keyFile = 'fictional-never-read-key-file';
  await writeFile(f.inventory.authorizationPath, JSON.stringify(value));
  await assert.rejects(f.backup(), error => error.code === 'COLLECTION_BACKUP_BUDGET_AUTHORIZATION_INVALID'); await absent(join(f.target, manifestName));
});

test('an activation copied from another ledger cannot authorize the snapshot ledger and its original binding is never rewritten', async t => {
  const f = await fixture(t); const value = JSON.parse(await readFile(f.inventory.activationPath, 'utf8')); value.databasePath = join(f.home, 'different-ledger.sqlite');
  const original = JSON.stringify(value); await writeFile(f.inventory.activationPath, original);
  await assert.rejects(f.backup(), error => error.code === 'COLLECTION_BACKUP_BUDGET_ACTIVATION_INVALID'); await absent(join(f.target, manifestName)); assert.equal(await readFile(f.inventory.activationPath, 'utf8'), original);
});

test('an immutable ASR dispatch mark must bind to its original authorization batch, including historical expired batches', async t => {
  const f = await fixture(t), path = join(f.state, 'dispatch/1.json'), value = JSON.parse(await readFile(path, 'utf8')); value.batchId = randomUUID(); await writeFile(path, JSON.stringify(value));
  await assert.rejects(f.backup(), error => error.code === 'COLLECTION_BACKUP_DISPATCH_INVALID'); await absent(join(f.target, manifestName));
});

test('manifest coverage cannot hide a configured budget, reclassify a database as JSON, or manufacture whole-system consistency', async t => {
  const f = await fixture(t), saved = await f.backup(), original = JSON.parse(await readFile(join(saved.directory, manifestName), 'utf8'));
  for (const change of [value => { value.coverage.budget = 'not-configured'; }, value => { delete value.files['state/shared-materials.sqlite'].database; }, value => { value.wholeSystemConsistency = true; }]) {
    const value = structuredClone(original); change(value); const encoded = JSON.stringify(value); await writeFile(join(saved.directory, manifestName), encoded);
    const destination = join(f.home, randomUUID()); await assert.rejects(restoreConsistentCollectionBackup({ directory: saved.directory, expectedManifestSha256: sha(encoded), targetDirectory: destination }), error => error.code === 'COLLECTION_BACKUP_INVALID'); await absent(destination);
  }
});

test('an isolated backend restore is independently verified against a saved original manifest without its source package', async t => {
  const f = await fixture(t), saved = await f.backup(), targetDirectory = join(f.home, 'independent-cold-restore');
  const sourceManifestPath = join(f.home, 'saved-original-manifest.json'); await writeFile(sourceManifestPath, await readFile(join(saved.directory, manifestName)));
  const restored = await restoreConsistentCollectionBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256, targetDirectory });
  assert.throws(() => assertCollectionRecoveryNotIsolated(restored.stateDirectory), { code: 'COLLECTION_RECOVERY_ISOLATED' });
  assert.throws(() => openWriterMaintenance({ inventory: { stateDirectory: restored.stateDirectory }, dataNamespace: 'fictional-data', origin: 'https://fictional.invalid' }), { code: 'COLLECTION_RECOVERY_ISOLATED' });
  await writeFile(join(saved.directory, manifestName), 'original package unavailable to this independent check');
  const checked = await verifyRestoredConsistentCollectionBackup({ directory: targetDirectory, sourceManifestPath, expectedManifestSha256: saved.manifestSha256 });
  assert.deepEqual(checked.crossReferences, saved.manifest.crossReferences); assert.equal(checked.authorityRestored, false);
  for (const [name, entry] of Object.entries(saved.manifest.files)) assert.equal(sha(await readFile(join(targetDirectory, name))), entry.sha256);
  const restoredLedger = new DatabaseSync(join(targetDirectory, 'budget/ledger.sqlite'), { readOnly: true });
  try { const row = restoredLedger.prepare('SELECT * FROM fusion_live_calls').get(); assert.equal(row.event_id, 'original-paid-event'); assert.equal(row.status, 'unknown'); assert.equal(row.reserved_usd, 0.125); } finally { restoredLedger.close(); }
});

test('independent cold-restore verification refuses substituted pins, extra target files, altered holds and fake activation receipts', async t => {
  const f = await fixture(t), saved = await f.backup(), sourceManifestPath = join(f.home, 'source-manifest.json');
  await writeFile(sourceManifestPath, await readFile(join(saved.directory, manifestName)));
  for (const mutation of ['extra-file', 'hold', 'receipt', 'payload']) {
    const directory = join(f.home, 'cold-' + mutation); await restoreConsistentCollectionBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256, targetDirectory: directory });
    if (mutation === 'extra-file') await writeFile(join(directory, 'unlisted-current-data'), 'must not be silently ignored');
    if (mutation === 'hold') await writeFile(join(directory, collectionRecoveryHoldName), '{"authorityRestored":true}');
    if (mutation === 'receipt') { const path = join(directory, 'restore-receipt.json'), value = JSON.parse(await readFile(path, 'utf8')); value.authorityRestored = true; await writeFile(path, JSON.stringify(value)); }
    if (mutation === 'payload') mutate(join(directory, 'budget/ledger.sqlite'), db => { db.exec("UPDATE fusion_live_calls SET status='responded'"); });
    await assert.rejects(verifyRestoredConsistentCollectionBackup({ directory, sourceManifestPath, expectedManifestSha256: saved.manifestSha256 }));
    assert.throws(() => assertCollectionRecoveryNotIsolated(join(directory, 'state')), { code: 'COLLECTION_RECOVERY_ISOLATED' });
  }
  await assert.rejects(verifyRestoredConsistentCollectionBackup({ directory: join(f.home, 'cold-extra-file'), sourceManifestPath, expectedManifestSha256: '0'.repeat(64) }), { code: 'COLLECTION_BACKUP_PIN_MISMATCH' });
});

async function injectedPublicCall(options) {
  const module = new URL('../backend/core/collection-consistent-backup.mjs', import.meta.url).href;
  const wrapper = `import fs from 'node:fs/promises';import {DatabaseSync} from 'node:sqlite';export * from 'node:fs/promises';let seen=0,copied=0;export async function readFile(path,...args){const value=await fs.readFile(path,...args);if(${JSON.stringify(options.mode)}==='verify-race'&&String(path)===${JSON.stringify(options.watch)}&&++seen===2){const db=new DatabaseSync(${JSON.stringify(options.payload)});try{const row=db.prepare('SELECT metadata FROM shared_materials').get(),value=JSON.parse(row.metadata);value.effectiveText='fictional post-hash replacement retaining source references';db.prepare('UPDATE shared_materials SET metadata=?').run(JSON.stringify(value));globalThis.fictionalFaultInjected=true;}finally{db.close();}}return value;}export async function copyFile(...args){if(${JSON.stringify(options.mode)}==='restore-interrupt'&&++copied===2){globalThis.fictionalFaultInjected=true;throw Error('FICTIONAL_RESTORE_INTERRUPTED');}return fs.copyFile(...args);}`;
  const wrapperUrl = 'data:text/javascript;base64,' + Buffer.from(wrapper).toString('base64');
  const code = `import {registerHooks} from 'node:module';registerHooks({resolve(name,context,next){if(name==='node:fs/promises'&&context.parentURL===${JSON.stringify(module)})return {url:${JSON.stringify(wrapperUrl)},shortCircuit:true};return next(name,context);}});const api=await import(${JSON.stringify(module)});try{await api.${options.mode === 'verify-race' ? 'verifyConsistentCollectionBackup' : 'restoreConsistentCollectionBackup'}(${JSON.stringify(options.request)});console.log(JSON.stringify({passed:true,injected:globalThis.fictionalFaultInjected===true}));}catch(error){console.log(JSON.stringify({passed:false,injected:globalThis.fictionalFaultInjected===true,code:error.code??error.message}));}`;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { env: { NODE_NO_WARNINGS: '1' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = ''; const timer = setTimeout(() => { child.kill(); reject(Error('FICTIONAL_RESTORE_FAULT_TIMEOUT')); }, 15000);
    child.stdout.on('data', value => { stdout += value; }); child.stderr.on('data', value => { stderr += value; });
    child.once('error', error => { clearTimeout(timer); reject(error); }); child.once('close', code => { clearTimeout(timer); try { assert.equal(code, 0, stderr); resolve(JSON.parse(stdout)); } catch (error) { reject(error); } });
  });
}

test('a payload changed after its initial hash cannot pass public verification merely by retaining valid cross references', async t => {
  const f = await fixture(t), saved = await f.backup(), original = await readFile(join(f.state, 'shared-materials.sqlite'));
  const result = await injectedPublicCall({ mode: 'verify-race', watch: join(saved.directory, 'state/team-members.json'), payload: join(saved.directory, 'state/shared-materials.sqlite'), request: { directory: saved.directory, expectedManifestSha256: saved.manifestSha256 } });
  assert.deepEqual(result, { passed: false, injected: true, code: 'COLLECTION_BACKUP_CHANGED' });
  assert.deepEqual(await readFile(join(f.state, 'shared-materials.sqlite')), original);
});

test('an actual interrupted restore leaves its first durable hold and cannot be admitted as a live runtime', async t => {
  const f = await fixture(t), saved = await f.backup(), targetDirectory = join(f.home, 'interrupted-cold-restore'), original = await readFile(join(f.state, 'shared-materials.sqlite'));
  const result = await injectedPublicCall({ mode: 'restore-interrupt', request: { directory: saved.directory, expectedManifestSha256: saved.manifestSha256, targetDirectory } });
  assert.deepEqual(result, { passed: false, injected: true, code: 'FICTIONAL_RESTORE_INTERRUPTED' });
  assert.ok((await lstat(join(targetDirectory, collectionRecoveryHoldName))).isFile()); await absent(join(targetDirectory, 'restore-receipt.json'));
  assert.throws(() => openWriterMaintenance({ inventory: { stateDirectory: join(targetDirectory, 'state') }, dataNamespace: 'fictional-data', origin: 'https://fictional.invalid' }), { code: 'COLLECTION_RECOVERY_ISOLATED' });
  assert.deepEqual(await readFile(join(f.state, 'shared-materials.sqlite')), original);
  await verifyConsistentCollectionBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256 });
});
