import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openInterviewStore } from '../backend/core/interview-store.mjs';
import { interviewPcmWav, readInterviewPcmWav, reconcileInterviewVoiceprintRemoval } from '../backend/core/interview-speech.mjs';
import { createIflytekIsvAdapter } from '../backend/core/iflytek-isv.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const failure = code => error => error.code === 'ONLINE_INTERVIEW_' + code;
const wav = ms => Buffer.from(interviewPcmWav(Buffer.alloc(ms * 32, 1)));
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
function provider() {
  const calls = [], callbacks = new Map(), features = new Map();
  const result = {
    authorization: { id: 'fictional-authorized', approvalRef: 'fictional-only', expiresAt: '2027-01-01T00:00:00Z' },
    limits: { audioMs: 120000, voiceprintRequests: 20 }, matchThreshold: 0.8, matchMargin: 0.1, allowStitchedSamples: false, registrationWaitMs: 0,
    realtime: { available: true, async openStream(input) {
      calls.push(['open', input.connectionId, input.offsetMs, input.featureIds]); callbacks.set(input.connectionId, input.onEvent);
      return { async sendPcm(pcm) { calls.push(['send', pcm.length]); if (result.send) await result.send(input, pcm); },
        async finish() { calls.push(['finish']); if (result.finish) await result.finish(input); }, close() { calls.push(['close']); } };
    } },
    isv: { available: true,
      async createGroup(input) { calls.push(['group', input]); return { groupId: input.groupId, sid: 'fictional' }; },
      async register(input) { calls.push(['register', input]); if (result.register) await result.register(input); features.set(input.featureId, input); return { featureId: input.featureId, sid: 'fictional' }; },
      async search(input) { calls.push(['search', input]); if (result.search) return result.search(input); return { scores: [...features.keys()].map(featureId => ({ featureId, score: 0.95 })), sid: 'fictional' }; },
      async remove(input) { calls.push(['remove', input]); if (result.remove) await result.remove(input); features.delete(input.featureId); return { featureId: input.featureId, sid: 'fictional' }; },
    }, calls, callbacks, features,
  }; return result;
}
function fixture(t, p = provider()) {
  const directory = mkdtempSync(join(tmpdir(), 'kdl-speech-fictional-'));
  for (const actor of ['admin', 'alice', 'bob']) changeMember(directory, 'create', actor);
  let time=Date.parse('2026-10-24T01:00:00Z');
  const advance = ms => {time+=ms;}, now = () => time, members = openMembers(directory);
  const online = openOnlineClassroomStore({ directory, members, now }); online.initializeAdmin('admin');
  const command = (actor, command, payload) => online.execute(actor, { operationId: randomUUID(), expectedRevision: online.workspace(actor).revision, command, payload }).result;
  const roster = command('admin', 'saveRoster', { schoolName: '虚构学校', className: '虚构班', students: [{ name: '虚构甲', number: 1 }, { name: '虚构乙', number: 2 }] });
  const classroom = command('admin', 'createClass', { title: '虚构访谈', rosterId: roster.id, studentIds: roster.students.map(item => item.id), plannedStartAt: '2026-10-24T02:00:00Z', plannedEndAt: '2026-10-24T03:00:00Z', indicatorIds: ['U001'], visibility: 'public' });
  for (const actor of ['alice', 'bob']) command(actor, 'joinClass', { classId: classroom.id });
  command('alice', 'claimStudents', { classId: classroom.id, studentIds: classroom.students.map(item => item.id) });
  command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'local-a' });
  command('alice', 'beginCapture', { classId: classroom.id, deviceId: 'phone-a', captureId: 'capture-a', studentIds: classroom.students.map(item => item.id) });
  const stores = [], open = () => { const result = openInterviewStore({ directory, onlineClassrooms: online, speechProvider: p ?? undefined, now, executionRole: 'enqueue-only' }); stores.push(result); return result; };
  const store = open(); t.after(() => { for (const entry of stores) entry.close(); online.close(); });
  const exec = (action, payload = {}) => store.execute('alice', { schema: 'kdl.interview.v1', operationId: randomUUID(), action, payload: {
    classId: classroom.id, ...(action === 'voiceprint' ? {} : { interviewId: 'interview-a' }), ...payload } });
  exec('create', { deviceId: 'phone-a', localSessionId: 'local-a', captureId: 'capture-a', segmentId: 'segment-a', startedAt: new Date(now()).toISOString() });
  const request = (action, extra = {}) => ({ schema: 'kdl.interview.speech.v1', action, classId: classroom.id, interviewId: 'interview-a', operationId: randomUUID(), ...extra });
  const speech = (action, extra = {}) => store.speech('alice', request(action, extra));
  const original = (duration = 15000) => {
    const bytes = wav(duration); exec('registerChunk', { chunk: { id: 'chunk-a', interviewId: 'interview-a', segmentId: 'segment-a', sequence: 1, segmentSequence: 1,
      startMs: 0, endMs: duration, capturedAt: new Date(now()).toISOString(), mimeType: 'audio/wav', byteLength: bytes.length, sha256: sha(bytes), durationMethod: 'capture_clock' } });
    store.putAudio('alice', classroom.id, 'interview-a', 'chunk-a', bytes, 'audio/wav'); return bytes;
  };
  const append = (sequence = 1, startMs = 0, endMs = 3000) => { const bytes = wav(endMs - startMs); return request('append', { streamId: 'stream-a', sequence, startMs, endMs, sha256: sha(bytes), audioBase64: bytes.toString('base64'), chunkIds: ['chunk-a'] }); };
  const start = () => speech('start', { streamId: 'stream-a', segmentId: 'segment-a', offsetMs: 0 });
  const turn = (turnId = 'turn-a', startMs = 0, endMs = 12000) => exec('addManualTurn', { turnId, text: '虚构发言', speakerLabel: 'speaker-a', chunkIds: ['chunk-a'], audio: { startMs, endMs, method: 'manual' } });
  const identity = { kind: 'student', id: classroom.students[0].id };
  const prepared = () => { original(); turn(); exec('bindSpeaker', { turnIds: ['turn-a'], identity, expectedIdentityVersions: { 'turn-a': 0 } });
    return exec('voiceprint', { operation: 'prepare', profileId: 'profile-a', expectedVersion: 0, identity }).profile; };
  const db = () => new DatabaseSync(store.path);
  return { p, advance, now, directory, classroom, online, command, store, open, request, speech, exec, original, append, start, turn, identity, prepared, db };
}
const event = (text = '虚构实时发言', extra = {}) => ({ type: 'transcript', final: true, revision: false, segmentId: '0', raw: { fixture: 'raw-preserved' },
  turns: [{ text, speakerKey: 'stream-a:role:1', startMs: 0, endMs: 3000 }], ...extra });

test('registration waits 120 seconds across replay and reopen; waiting never spends recognition quota', async t => {
  const p=provider(); delete p.registrationWaitMs; const f=fixture(t,p); f.prepared();
  const request=f.request('register',{profileId:'profile-a',turnIds:['turn-a'],confirmedClean:true});
  const registered=await f.store.speech('alice',request), until=f.now()+120000;
  assert.equal(Date.parse(registered.profiles[0].registrationReadyAfter),until); f.turn('turn-b',12000,15000);
  f.advance(119999); const skipped=await f.speech('recognize',{turnIds:['turn-b']});
  assert.equal(skipped.recognition.reason,'waiting'); assert.equal(p.calls.filter(c=>c[0]==='search').length,0);
  assert.equal(Date.parse((await f.store.speech('alice',request)).profiles[0].registrationReadyAfter),until);
  f.store.close(); const reopened=f.open(); f.advance(1);
  assert.equal(Date.parse(reopened.list('alice',f.classroom.id).profiles[0].registrationReadyAfter),until);
  const matched=await reopened.speech('alice',f.request('recognize',{turnIds:['turn-b']}));
  assert.equal(matched.recognition.matched,true); assert.equal(p.calls.filter(c=>c[0]==='search').length,1);
  const db=f.db();t.after(()=>db.close());assert.equal(JSON.parse(db.prepare('SELECT data FROM interview_speech_usage').get().data).voiceprintRequests,3);
});

test('disabling or correcting a source during initial wait cannot later activate it', async t=>{
  for(const action of ['disable','source']){
    const p=provider();delete p.registrationWaitMs;const f=fixture(t,p);f.prepared();
    const r=await f.speech('register',{profileId:'profile-a',turnIds:['turn-a'],confirmedClean:true});f.turn('turn-b',12000,15000);
    if(action==='disable')f.exec('voiceprint',{profileId:'profile-a',expectedVersion:r.profiles[0].version,operation:'disable'});
    else f.exec('bindSpeaker',{turnIds:['turn-a'],identity:{kind:'unrelated'},expectedIdentityVersions:{'turn-a':1}});
    f.advance(120000);await f.speech('recognize',{turnIds:['turn-b']});assert.equal(p.calls.filter(c=>c[0]==='search').length,0);
  }
});

test('deletion works during readiness wait; old profiles without timestamp keep compatibility', async t=>{
  const p=provider();delete p.registrationWaitMs;const f=fixture(t,p);f.prepared();
  await f.speech('register',{profileId:'profile-a',turnIds:['turn-a'],confirmedClean:true});f.turn('turn-b',12000,15000);
  const db=f.db();t.after(()=>db.close());const row=JSON.parse(db.prepare('SELECT data FROM interview_speech_features').get().data);delete row.readyAfter;
  db.prepare('UPDATE interview_speech_features SET data=?').run(JSON.stringify(row));
  assert.equal((await f.speech('recognize',{turnIds:['turn-b']})).recognition.matched,true);
  assert.equal((await f.speech('remove',{profileId:'profile-a'})).profiles[0].state,'deleted');
});

async function cleanupFixture(t,retain=false){
  const f=fixture(t);f.prepared();await f.speech('register',{profileId:'profile-a',turnIds:['turn-a'],confirmedClean:true});
  f.p.remove=async()=>{throw Error('fictional uncertain deletion');};
  const request=f.request('remove',{profileId:'profile-a',...(retain?{retainProfile:true}:{})});await f.store.speech('alice',request);
  const db=f.db();t.after(()=>db.close());const raw=table=>String(db.prepare('SELECT data FROM '+table+' LIMIT 1').get().data);
  const feature=JSON.parse(raw('interview_speech_features'));
  const proof=offset=>({operation:randomUUID(),action:'searchScoreFea',originalRemoval:request.operationId,groupId:feature.groupId,featureId:feature.featureId,
    sent:true,http:500,code:23007,sid:'fictional-'+offset,requestBodyHash:'a'.repeat(64),audioHash:'b'.repeat(64),
    startedAt:new Date(f.now()+offset).toISOString(),responseAt:new Date(f.now()+offset).toISOString(),
    message:`failed to search score of specify feature detail: failed to search score of specify feature detail: The groupId:${feature.groupId} does not have the specify featureId: ${feature.featureId}`});
  const report={steps:[proof(1),proof(120002)]};f.advance(121000);
  const options=()=>{const evidenceJson=JSON.stringify(report);return {db,now:f.now(),apply:true,actor:'alice',profileId:'profile-a',originalOperationId:request.operationId,
    expectedProfileHash:sha(raw('interview_voiceprints')),expectedFeatureHash:sha(raw('interview_speech_features')),evidenceJson,evidenceSha256:sha(evidenceJson)};};
  return {f,db,raw,report,options,request};
}

test('evidence reconciliation is separate, durable and idempotent; original unknown receipt and quota stay byte-identical',async t=>{
  const {f,db,raw,options,request}=await cleanupFixture(t), input=options();
  const original=String(db.prepare('SELECT data FROM interview_speech_operations WHERE operation_id=?').get(request.operationId).data),usage=raw('interview_speech_usage'),calls=f.p.calls.length;
  assert.equal(reconcileInterviewVoiceprintRemoval({...input,apply:false}).applied,false);assert.equal(raw('interview_voiceprints'),JSON.stringify(f.store.list('alice',f.classroom.id).profiles[0]));
  const applied=reconcileInterviewVoiceprintRemoval(input);assert.equal(applied.applied,true);
  const profile=JSON.parse(raw('interview_voiceprints'));assert.equal(profile.state,'deleted');assert.equal(profile.cloudState,'deleted');assert.equal(profile.history.at(-1).operation,'reconcileRemoval');
  assert.equal(profile.cleanupReview.reason,'target_absent');assert.equal(profile.cleanupReview.originalOperationId,request.operationId);
  assert.equal(reconcileInterviewVoiceprintRemoval(input).replay,true);f.store.close();const reopened=f.open();
  const recovered=await reopened.speech('alice',f.request('recover',{operationId:request.operationId}));
  assert.equal(recovered.operation.state,'unknown');assert.equal(recovered.operation.resolution.reason,'target_absent');
  assert.equal(String(db.prepare('SELECT data FROM interview_speech_operations WHERE operation_id=?').get(request.operationId).data),original);
  assert.equal(raw('interview_speech_usage'),usage);assert.equal(f.p.calls.length,calls);
  assert.ok(!JSON.stringify(recovered).includes(JSON.parse(raw('interview_speech_features')).featureId));
  await assert.rejects(reopened.speech('alice',{...f.request('recover',{operationId:request.operationId}),evidenceJson:input.evidenceJson}),failure('INVALID'));
  await assert.rejects(reopened.speech('bob',f.request('recover',{operationId:request.operationId})),failure('FORBIDDEN'));
});

test('recollection choice is retained and can register a fresh feature after reconciliation',async t=>{
  const {f,raw,options}=await cleanupFixture(t,true);reconcileInterviewVoiceprintRemoval(options());
  assert.equal(JSON.parse(raw('interview_voiceprints')).state,'awaiting_recollection');
  const r=await f.speech('register',{profileId:'profile-a',turnIds:['turn-a'],confirmedClean:true});assert.equal(r.profiles[0].state,'registered');assert.equal(r.profiles[0].cleanupReview,undefined);
});

test('missing, stale, truncated, mismatched or duplicated evidence cannot clear pending deletion',async t=>{
  const mutations=[r=>{r.steps.pop();},r=>{r.steps[1].sid=r.steps[0].sid;},r=>{r.steps[1].startedAt=r.steps[0].startedAt;},
    r=>{r.steps[0].featureId='another';},r=>{r.steps[0].groupId='another';},r=>{r.steps[0].message+=' error';},
    r=>{r.steps[0].code=23009;},r=>{r.steps[0].action='queryFeatureList';},r=>{r.steps[0].originalRemoval='another';},r=>{r.steps[1].requestBodyHash='c'.repeat(64);}];
  for(const mutate of mutations){const c=await cleanupFixture(t);mutate(c.report);const before=c.raw('interview_voiceprints');
    assert.throws(()=>reconcileInterviewVoiceprintRemoval(c.options()));assert.equal(c.raw('interview_voiceprints'),before);}
  const c=await cleanupFixture(t);const input=c.options(),before=c.raw('interview_voiceprints');
  assert.throws(()=>reconcileInterviewVoiceprintRemoval({...input,evidenceSha256:'0'.repeat(64)}));
  assert.throws(()=>reconcileInterviewVoiceprintRemoval({...input,expectedProfileHash:'0'.repeat(64)}));
  assert.throws(()=>reconcileInterviewVoiceprintRemoval({...input,profileId:'other-profile'}));
  assert.equal(c.raw('interview_voiceprints'),before);
  const changed=JSON.parse(before);changed.version++;c.db.prepare('UPDATE interview_voiceprints SET data=?').run(JSON.stringify(changed));
  assert.throws(()=>reconcileInterviewVoiceprintRemoval(c.options()));
});

test('a failed reconciliation audit insert rolls back both profile and feature changes',async t=>{
  const c=await cleanupFixture(t),profile=c.raw('interview_voiceprints'),feature=c.raw('interview_speech_features');
  c.db.exec("CREATE TRIGGER deny_audit BEFORE INSERT ON interview_speech_operations WHEN json_extract(NEW.data,'$.action')='reconcileRemoval' BEGIN SELECT RAISE(ABORT,'fixture audit failure'); END");
  assert.throws(()=>reconcileInterviewVoiceprintRemoval(c.options()));assert.equal(c.raw('interview_voiceprints'),profile);assert.equal(c.raw('interview_speech_features'),feature);
});

test('maintenance CLI checks without writing, backs up before apply, and repeats without cloud calls',async t=>{
  const c=await cleanupFixture(t),input=c.options(),file=join(c.f.directory,'review-input.json'),evidencePath=join(c.f.directory,'proof.json'),backupPath=join(c.f.directory,'before.sqlite');
  writeFileSync(evidencePath,input.evidenceJson);writeFileSync(file,JSON.stringify({...input,db:undefined,evidenceJson:undefined,directory:c.f.directory,evidencePath,backupPath}));
  const cli=fileURLToPath(new URL('../scripts/reconcile-interview-voiceprint.mjs',import.meta.url));
  const run=mode=>{const r=spawnSync(process.execPath,[cli,'--input',file,mode],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);};
  const before=c.raw('interview_voiceprints'),usage=c.raw('interview_speech_usage');
  assert.equal(run('--check').applied,false);assert.equal(existsSync(backupPath),false);assert.equal(c.raw('interview_voiceprints'),before);
  assert.equal(run('--apply').applied,true);assert.equal(existsSync(backupPath),true);
  const backup=new DatabaseSync(backupPath,{readOnly:true});assert.equal(String(backup.prepare('SELECT data FROM interview_voiceprints').get().data),before);backup.close();
  assert.equal(run('--apply').replay,true);assert.equal(c.raw('interview_speech_usage'),usage);
});

test('disabled capability is read-only and does not create the private speech schema', async t => {
  const f = fixture(t, null), db = f.db(); t.after(() => db.close());
  assert.equal((await f.speech('status')).available, false);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'interview_speech_%'").all().length, 0);
  await assert.rejects(f.start(), failure('NOT_READY'));
});
test('start is local; first PCM is saved and charged once before the cloud call', async t => {
  const f = fixture(t); f.original(); const started = await f.start();
  assert.equal(started.stream.state, 'prepared'); assert.equal(f.p.calls.length, 0);
  const request = f.append(); const sent = await f.store.speech('alice', request);
  assert.equal(sent.stream.nextSequence, 2); assert.equal(sent.operation.state, 'completed');
  assert.equal((await f.store.speech('alice', request)).stream.nextSequence, 2);
  assert.equal(f.p.calls.filter(call => call[0] === 'open').length, 1); assert.equal(f.p.calls.filter(call => call[0] === 'send').length, 1);
  assert.deepEqual(f.p.calls[0][3], []);
  const db = f.db(); t.after(() => db.close());
  assert.equal(JSON.parse(db.prepare('SELECT data FROM interview_speech_usage').get().data).audioMs, 3000);
  assert.equal(db.prepare('SELECT count(*) AS n FROM interview_speech_frames').get().n, 1);
  await assert.rejects(f.store.speech('alice', { ...request, endMs: 3001 }), failure('CONFLICT'));
});
test('missing original, sequence/hash conflicts and another observer cannot submit PCM', async t => {
  const f = fixture(t); await f.start(); await assert.rejects(f.store.speech('alice', f.append()), failure('NOT_READY'));
  f.original(); await assert.rejects(f.store.speech('bob', f.append()), failure('FORBIDDEN'));
  await assert.rejects(f.store.speech('alice', { ...f.append(), sha256: '0'.repeat(64) }), failure('CONFLICT'));
  await assert.rejects(f.store.speech('alice', f.append(2)), failure('INVALID'));
  assert.equal(f.p.calls.length, 0);
});
test('first capture offset follows the actual tap clock and later frames stay contiguous', async t => {
  const f = fixture(t); f.original(); await f.start(); await f.store.speech('alice', f.append(1, 250, 3250));
  assert.equal(f.p.calls.find(call => call[0] === 'open')[2], 250);
  await assert.rejects(f.store.speech('alice', f.append(2, 3500, 6500)), failure('INVALID'));
});
test('cloud uncertainty is durable, recover/replay/reopening never resends it', async t => {
  const f = fixture(t); f.original(); await f.start(); f.p.send = async () => { throw Error('fixture lost acknowledgement'); };
  const request = f.append(), result = await f.store.speech('alice', request); assert.equal(result.operation.state, 'unknown');
  assert.equal(result.stream.state, 'unknown'); f.store.close(); const reopened = f.open();
  assert.equal((await reopened.speech('alice', request)).operation.state, 'unknown');
  assert.equal((await reopened.speech('alice', f.request('recover', { operationId: request.operationId, streamId: 'stream-a' }))).operation.state, 'unknown');
  assert.equal(f.p.calls.filter(call => call[0] === 'send').length, 1);
});
test('a second store cannot take a running stream; close marks its outstanding request unknown', async t => {
  const f = fixture(t); f.original(); await f.start(); const gate = deferred(); f.p.send = async () => gate.promise;
  const request = f.append(), first = f.store.speech('alice', request); await new Promise(resolve => setImmediate(resolve));
  const second = f.open(); assert.equal((await second.speech('alice', request)).operation.state, 'running');
  await assert.rejects(second.speech('alice', f.append(2, 3000, 6000)), failure('NOT_READY'));
  f.store.close(); gate.resolve(); await assert.rejects(first, failure('NOT_READY'));
  assert.equal((await second.speech('alice', f.request('recover', { operationId: request.operationId }))).operation.state, 'unknown');
  assert.equal(f.p.calls.filter(call => call[0] === 'send').length, 1);
});
test('finals persist first text and unknown quality; revisions respect manual edits and keep raw private', async t => {
  const f = fixture(t); f.original(); await f.start(); await f.store.speech('alice', f.append());
  const emit = f.p.callbacks.get('stream-a'); await emit(event());
  let turn = (await f.speech('status')).interview.turns[0]; assert.equal(turn.quality, null); assert.equal(turn.firstFinal.text, '虚构实时发言');
  await emit(event('供应商第二版', { revision: true })); turn = (await f.speech('status')).interview.turns[0]; assert.equal(turn.effectiveText, '供应商第二版');
  f.exec('reviseTurn', { turnId: turn.id, expectedVersion: turn.version, text: '教师修订' });
  await emit(event('供应商第三版', { revision: true })); const status = await f.speech('status'); turn = status.interview.turns[0];
  assert.equal(turn.effectiveText, '教师修订'); assert.equal(turn.firstFinal.text, '虚构实时发言'); assert.equal(status.interview.pendingSpeakers[0].promptReady, false);
  assert.equal(JSON.stringify(status).includes('raw-preserved'), false);
  const db = f.db(); t.after(() => db.close()); assert.ok(db.prepare('SELECT data FROM interview_speech_events').get().data.includes('raw-preserved'));
});
test('register only uses confirmed identities and saved >=10 second source; feature IDs stay private', async t => {
  const f = fixture(t); f.prepared();
  await assert.rejects(f.speech('register', { profileId: 'profile-a', turnIds: ['turn-a'] }), failure('INVALID'));
  const request = f.request('register', { profileId: 'profile-a', turnIds: ['turn-a'], confirmedClean: true });
  const result = await f.store.speech('alice', request); assert.equal(result.profiles[0].state, 'registered'); assert.equal(result.profiles[0].providerRegistered, true);
  const register = f.p.calls.find(call => call[0] === 'register')[1]; assert.equal(readInterviewPcmWav(register.wav).length, 12000 * 32);
  assert.equal(register.featureId.length, 32); assert.equal(JSON.stringify(result).includes(register.featureId), false);
  await f.store.speech('alice', request); assert.equal(f.p.calls.filter(call => call[0] === 'register').length, 1);
});
test('automatic ISV recognition is isolated from final persistence and never trusts role number as identity', async t => {
  const f = fixture(t); f.prepared(); await f.speech('register', { profileId: 'profile-a', turnIds: ['turn-a'], confirmedClean: true });
  await f.start(); await f.store.speech('alice', f.append()); const emit = f.p.callbacks.get('stream-a'); await emit(event()); await f.store.idle();
  const result = await f.speech('status'), turn = result.interview.turns.find(turn => turn.firstFinal?.provider === 'iflytek');
  assert.deepEqual(turn.identity, f.identity); assert.equal(turn.history.at(-1).source, 'iflytek-isv');
  const featureId = f.p.calls.find(call => call[0] === 'register')[1].featureId; assert.equal(JSON.stringify(result).includes(featureId), false);
});
test('foreign or weak matches stay unknown; late match does not replace teacher identity', async t => {
  const f = fixture(t); f.prepared(); await f.speech('register', { profileId: 'profile-a', turnIds: ['turn-a'], confirmedClean: true }); f.turn('turn-b', 12000, 15000);
  f.p.search = async () => ({ scores: [{ featureId: 'foreign', score: 0.99 }, { featureId: [...f.p.features.keys()][0], score: 0.9 }] });
  const foreign = await f.speech('recognize', { turnIds: ['turn-b'] }); assert.equal(foreign.recognition.matched, false);
  const gate = deferred(); f.p.search = async () => { await gate.promise; return { scores: [{ featureId: [...f.p.features.keys()][0], score: 0.95 }] }; };
  const pending = f.speech('recognize', { turnIds: ['turn-b'] }); await new Promise(resolve => setImmediate(resolve));
  f.exec('bindSpeaker', { turnIds: ['turn-b'], identity: { kind: 'unrelated' }, expectedIdentityVersions: { 'turn-b': 0 } }); gate.resolve();
  assert.equal((await pending).recognition.matched, false); assert.equal((await f.speech('status')).interview.turns[1].identity.kind, 'unrelated');
});
test('registration response cannot reactivate a disabled profile and unknown deletion disables locally', async t => {
  const f = fixture(t); f.prepared(); const gate = deferred(); f.p.register = async () => gate.promise;
  const pending = f.speech('register', { profileId: 'profile-a', turnIds: ['turn-a'], confirmedClean: true }); await new Promise(resolve => setImmediate(resolve));
  const profile = f.store.list('alice', f.classroom.id).profiles[0]; f.exec('voiceprint', { profileId: 'profile-a', expectedVersion: profile.version, operation: 'disable' }); gate.resolve();
  assert.equal((await pending).profiles[0].state, 'registration_unknown');
  f.p.remove = async () => { throw Error('fixture cloud deletion unknown'); };
  const request = f.request('remove', { profileId: 'profile-a' }); const removed = await f.store.speech('alice', request);
  assert.equal(removed.operation.state, 'unknown'); assert.equal(removed.profiles[0].state, 'delete_pending'); assert.equal(removed.profiles[0].providerRegistered, false);
  await f.store.speech('alice', request); assert.equal(f.p.calls.filter(call => call[0] === 'remove').length, 1);
});
test('live-shaped deletion acknowledgement persists once and recovers without a new cloud request', async t => {
  const f = fixture(t); f.prepared();
  await f.speech('register', { profileId: 'profile-a', turnIds: ['turn-a'], confirmedClean: true });
  let requests = 0;
  const isv = createIflytekIsvAdapter({ enabled: true, appId: 'fictional-app', apiKey: 'fictional-key', apiSecret: 'fictional-secret',
    fetcher: async (_url, options) => {
      requests++; const p = JSON.parse(options.body).parameter.s1aa729d0;
      assert.equal(p.func, 'deleteFeature');
      return new Response(JSON.stringify({ header: { code: 0, message: 'success', sid: 'fictional-delete' },
        payload: { deleteFeatureRes: { status: '3', text: Buffer.from(JSON.stringify({ featureId: p.featureId })).toString('base64') } } }));
    } });
  f.p.remove = input => isv.remove(input);
  const request = f.request('remove', { profileId: 'profile-a', retainProfile: true });
  const removed = await f.store.speech('alice', request);
  assert.equal(removed.operation.state, 'completed'); assert.equal(removed.profiles[0].cloudState, 'deleted');
  assert.equal(removed.profiles[0].providerRegistered, false); assert.equal(removed.profiles[0].state, 'awaiting_recollection');
  const db = f.db(); t.after(() => db.close());
  const used = () => JSON.parse(db.prepare('SELECT data FROM interview_speech_usage').get().data).voiceprintRequests;
  assert.equal(used(), 3);
  await f.store.speech('alice', request); f.store.close(); const reopened = f.open();
  const recovered = await reopened.speech('alice', f.request('recover', { operationId: request.operationId }));
  assert.equal(recovered.operation.state, 'completed'); assert.equal(recovered.profiles[0].cloudState, 'deleted');
  assert.equal(used(), 3); assert.equal(requests, 1);
});

test('quota survives reopening and altered authorization cannot reset consumed usage', async t => {
  const p = provider(); p.limits.audioMs = 3000; const f = fixture(t, p); f.original(); await f.start(); await f.store.speech('alice', f.append());
  await assert.rejects(f.store.speech('alice', f.append(2, 3000, 6000)), failure('BUDGET_EXHAUSTED'));
  await f.speech('finish', { streamId: 'stream-a' }); f.store.close(); const reopened = f.open();
  await reopened.speech('alice', f.request('start', { streamId: 'stream-b', segmentId: 'segment-a', offsetMs: 0 }));
  await assert.rejects(reopened.speech('alice', { ...f.append(), streamId: 'stream-b' }), failure('BUDGET_EXHAUSTED'));
  p.limits.audioMs = 9000; await assert.rejects(reopened.speech('alice', { ...f.append(), streamId: 'stream-b' }), failure('CONFLICT'));
});
test('lost capture lease rejects new PCM but original stream can still finish', async t => {
  const f = fixture(t); f.original(); await f.start(); await f.store.speech('alice', f.append());
  f.command('alice', 'finishCapture', { classId: f.classroom.id, deviceId: 'phone-a', captureId: 'capture-a' });
  await assert.rejects(f.store.speech('alice', f.append(2, 3000, 6000)), failure('FORBIDDEN'));
  assert.equal((await f.speech('finish', { streamId: 'stream-a' })).stream.state, 'completed');
});
test('revocation while socket opens prevents PCM upload and an expired admission still permits finish', async t => {
  const f = fixture(t); f.original(); await f.start(); const gate = deferred(), original = f.p.realtime.openStream;
  f.p.realtime.openStream = async input => { await gate.promise; return original(input); };
  const sent = f.store.speech('alice', f.append()); await new Promise(resolve => setImmediate(resolve));
  f.command('alice', 'finishCapture', { classId: f.classroom.id, deviceId: 'phone-a', captureId: 'capture-a' }); gate.resolve();
  assert.equal((await sent).operation.errorCode, 'ONLINE_INTERVIEW_FORBIDDEN'); assert.equal(f.p.calls.some(call => call[0] === 'send'), false);
  const other = fixture(t); other.original(); await other.start(); await other.store.speech('alice', other.append());
  other.p.authorization.expiresAt = '2026-01-01T00:00:00Z'; other.store.execution.stopClaiming();
  assert.equal((await other.speech('finish', { streamId: 'stream-a' })).stream.state, 'completed');
});
test('registration rechecks source identity before upload and before activation', async t => {
  const f = fixture(t); f.prepared(); const gate = deferred(); f.p.isv.createGroup = async () => { await gate.promise; return { groupId: 'kdl_interview_team', sid: 'fixture' }; };
  const pending = f.speech('register', { profileId: 'profile-a', turnIds: ['turn-a'], confirmedClean: true }); await new Promise(resolve => setImmediate(resolve));
  f.exec('bindSpeaker', { turnIds: ['turn-a'], identity: { kind: 'unrelated' }, expectedIdentityVersions: { 'turn-a': 1 } }); gate.resolve();
  assert.equal((await pending).operation.state, 'unknown'); assert.equal(f.p.calls.some(call => call[0] === 'register'), false);
  const other = fixture(t); other.prepared(); const upload = deferred(); other.p.register = async () => upload.promise;
  const registering = other.speech('register', { profileId: 'profile-a', turnIds: ['turn-a'], confirmedClean: true }); await new Promise(resolve => setImmediate(resolve));
  other.exec('bindSpeaker', { turnIds: ['turn-a'], identity: { kind: 'student', id: other.classroom.students[1].id }, expectedIdentityVersions: { 'turn-a': 1 } }); upload.resolve();
  const result = await registering; assert.equal(result.profiles[0].providerRegistered, false); assert.equal(result.profiles[0].state, 'awaiting_recollection');
});
test('a correction to the registration reference disables future matching without cloud search', async t => {
  const f = fixture(t); f.prepared(); await f.speech('register', { profileId: 'profile-a', turnIds: ['turn-a'], confirmedClean: true }); f.turn('turn-b', 12000, 15000);
  f.exec('bindSpeaker', { turnIds: ['turn-a'], identity: { kind: 'unrelated' }, expectedIdentityVersions: { 'turn-a': 1 } });
  const result = await f.speech('recognize', { turnIds: ['turn-b'] });
  assert.equal(result.operation.state, 'failed'); assert.equal(result.profiles[0].state, 'awaiting_recollection'); assert.equal(f.p.calls.some(call => call[0] === 'search'), false);
});
test('a single eligible profile still compares the runner-up in the full cloud group', async t => {
  const f = fixture(t); f.original(30000); f.turn('turn-a', 0, 12000); f.turn('turn-b', 12000, 24000); f.turn('turn-c', 24000, 27000);
  for (const [suffix, student] of [['a', f.classroom.students[0]], ['b', f.classroom.students[1]]]) {
    const identity = { kind: 'student', id: student.id };
    f.exec('bindSpeaker', { turnIds: ['turn-' + suffix], identity, expectedIdentityVersions: { ['turn-' + suffix]: 0 } });
    f.exec('voiceprint', { profileId: 'profile-' + suffix, operation: 'prepare', expectedVersion: 0, identity });
    await f.speech('register', { profileId: 'profile-' + suffix, turnIds: ['turn-' + suffix], confirmedClean: true });
  }
  const profile = f.store.list('alice', f.classroom.id).profiles.find(item => item.id === 'profile-b');
  f.exec('voiceprint', { profileId: 'profile-b', operation: 'disable', expectedVersion: profile.version });
  const registered = f.p.calls.filter(call => call[0] === 'register').map(call => call[1].featureId);
  f.p.search = async input => { assert.equal(input.topK, 2); return { scores: [{ featureId: registered[0], score: 0.9 }, { featureId: registered[1], score: 0.89 }] }; };
  const result = await f.speech('recognize', { turnIds: ['turn-c'] }); assert.equal(result.recognition.matched, false); assert.equal(result.recognition.reason, 'ambiguous');
});
test('a late cloud deletion preserves subsequent teacher profile edits', async t => {
  const f = fixture(t); f.prepared(); await f.speech('register', { profileId: 'profile-a', turnIds: ['turn-a'], confirmedClean: true });
  const gate = deferred(); f.p.remove = async () => gate.promise;
  const removing = f.speech('remove', { profileId: 'profile-a' }); await new Promise(resolve => setImmediate(resolve));
  let profile = f.store.list('alice', f.classroom.id).profiles[0];
  profile = f.exec('voiceprint', { profileId: profile.id, operation: 'identity', expectedVersion: profile.version, identity: { kind: 'student', id: f.classroom.students[1].id } }).profile;
  gate.resolve(); const result = await removing; assert.equal(result.profiles[0].state, 'awaiting_recollection'); assert.equal(result.profiles[0].version, profile.version); assert.equal(result.profiles[0].identity.id, f.classroom.students[1].id);
});
test('safe provider error codes survive unknown receipts without leaking credentials or messages', async t => {
  const f = fixture(t); f.original(); await f.start(); f.p.send = async () => { throw Object.assign(Error('signed-secret-url'), { code: 'IFLYTEK_PROVIDER_ERROR', providerCode: '10110', outcomeUnknown: true }); };
  const result = await f.store.speech('alice', f.append()); assert.equal(result.operation.errorCode, 'IFLYTEK_PROVIDER_ERROR'); assert.equal(result.operation.providerCode, '10110');
  assert.equal(JSON.stringify(result).includes('signed-secret-url'), false);
});
test('legacy maintenance cannot hide uncertain registration or bypass cloud deletion', async t => {
  const f = fixture(t); f.prepared(); f.p.register = async () => { throw Error('unknown registration'); };
  await f.speech('register', { profileId: 'profile-a', turnIds: ['turn-a'], confirmedClean: true });
  let profile = f.store.list('alice', f.classroom.id).profiles[0];
  assert.throws(() => f.exec('voiceprint', { profileId: profile.id, expectedVersion: profile.version, operation: 'delete' }), failure('CLOUD_DELETE_REQUIRED'));
  profile = f.exec('voiceprint', { profileId: profile.id, expectedVersion: profile.version, operation: 'disable' }).profile;
  assert.equal(profile.state, 'registration_unknown'); assert.equal(profile.cloudState, 'unknown');
  assert.throws(() => f.exec('voiceprint', { profileId: profile.id, expectedVersion: profile.version, operation: 'enable' }), failure('CLOUD_OUTCOME_UNKNOWN'));
  profile = f.exec('voiceprint', { profileId: profile.id, expectedVersion: profile.version, operation: 'recollect' }).profile;
  assert.equal(profile.state, 'registration_unknown'); assert.equal(profile.cloudState, 'unknown');
});
test('known registered profiles can disable and reenable without cloud calls, then recollect through controlled deletion', async t => {
  const f = fixture(t); f.prepared(); await f.speech('register', { profileId: 'profile-a', turnIds: ['turn-a'], confirmedClean: true });
  let profile = f.store.list('alice', f.classroom.id).profiles[0], count = f.p.calls.length;
  profile = f.exec('voiceprint', { profileId: profile.id, expectedVersion: profile.version, operation: 'disable' }).profile; assert.equal(profile.state, 'disabled');
  profile = f.exec('voiceprint', { profileId: profile.id, expectedVersion: profile.version, operation: 'enable' }).profile; assert.equal(profile.state, 'registered'); assert.equal(f.p.calls.length, count);
  f.turn('turn-b', 12000, 15000); assert.equal((await f.speech('recognize', { turnIds: ['turn-b'] })).recognition.matched, true);
  const removed = await f.speech('remove', { profileId: profile.id, retainProfile: true }); assert.equal(removed.profiles[0].state, 'awaiting_recollection'); assert.equal(removed.profiles[0].cloudState, 'deleted');
  const again = await f.speech('register', { profileId: profile.id, turnIds: ['turn-a'], confirmedClean: true }); assert.equal(again.profiles[0].state, 'registered');
  assert.equal(f.p.calls.filter(call => call[0] === 'register').length, 2);
});
test('late identity match cannot attach to a newly revised text version', async t => {
  const f = fixture(t); f.prepared(); await f.speech('register', { profileId: 'profile-a', turnIds: ['turn-a'], confirmedClean: true }); f.turn('turn-b', 12000, 15000);
  const gate = deferred(); f.p.search = async () => { await gate.promise; return { scores: [{ featureId: [...f.p.features.keys()][0], score: 0.95 }] }; };
  const matching = f.speech('recognize', { turnIds: ['turn-b'] }); await new Promise(resolve => setImmediate(resolve));
  const turn = f.store.interview('alice', f.classroom.id, 'interview-a').turns.find(turn => turn.id === 'turn-b'); f.exec('reviseTurn', { turnId: turn.id, expectedVersion: turn.version, text: '教师新修订' }); gate.resolve();
  const result = await matching; assert.equal(result.recognition.matched, false); assert.equal(result.interview.turns.find(turn => turn.id === 'turn-b').identity, null);
});
test('a live prepared stream cannot be stolen and a closed prepared owner leaves an explicit not-sent terminal', async t => {
  const f = fixture(t); f.original(); await f.start(); const second = f.open();
  await assert.rejects(second.speech('alice', f.append()), failure('BUSY'));
  await assert.rejects(second.speech('alice', f.request('finish', { streamId: 'stream-a' })), failure('BUSY'));
  assert.equal(f.p.calls.length, 0); f.store.close(); const reopened = f.open();
  const status = await reopened.speech('alice', f.request('status')); assert.equal(status.stream.state, 'failed'); assert.equal(status.stream.errorCode, 'SPEECH_NOT_SENT');
  const next = await reopened.speech('alice', f.request('start', { streamId: 'stream-b', segmentId: 'segment-a', offsetMs: 0 })); assert.equal(next.stream.state, 'prepared'); assert.equal(f.p.calls.length, 0);
});

test('three qualified short answers produce one ordered copy with source hashes; correction retires only its profile',async t=>{
  const p=provider();p.allowStitchedSamples=true;
  const f=fixture(t,p), original=f.original(20000),turnIds=['a','b','c'],sourceMs=[0,6000,12000];
  for(const [index,id] of turnIds.entries()){
    f.store.appendProviderEvent('alice',f.classroom.id,'interview-a',{id:'event-'+id,provider:'iflytek',kind:'final',raw:{fixture:true},
      turn:{id,text:'虚构回答',speakerLabel:'role:1',chunkIds:['chunk-a'],audio:{startMs:sourceMs[index],endMs:sourceMs[index]+4000,method:'asr'},quality:{clear:true,overlap:false,stable:true,effectiveVoiceMs:3600}}});
  }
  const identity={kind:'student',id:f.classroom.students[0].id};
  f.exec('bindSpeaker',{turnIds,identity,expectedIdentityVersions:{a:0,b:0,c:0}});
  f.exec('voiceprint',{operation:'prepare',profileId:'profile-short',expectedVersion:0,identity});
  await f.speech('register',{profileId:'profile-short',turnIds:['c','a','b'],confirmedClean:true});
  const profile=f.store.list('alice',f.classroom.id).profiles.find(x=>x.id==='profile-short');
  assert.deepEqual(profile.references.map(x=>[x.turnId,x.sampleStartMs,x.sampleEndMs,x.chunks[0].sha256]),turnIds.map((id,i)=>[id,i*4000,(i+1)*4000,sha(original)]));
  const pcm=readInterviewPcmWav(original);
  assert.deepEqual(Buffer.from(readInterviewPcmWav(p.calls.find(c=>c[0]==='register')[1].wav)),Buffer.concat(sourceMs.map(ms=>pcm.subarray(ms*32,(ms+4000)*32))));
  f.exec('bindSpeaker',{turnIds:['b'],identity:null,expectedIdentityVersions:{b:1}});
  assert.equal(f.store.list('alice',f.classroom.id).profiles[0].state,'awaiting_recollection');
  const turns=f.store.interview('alice',f.classroom.id,'interview-a').turns;
  assert.deepEqual(turns.map(t=>t.identity?.id??null),[identity.id,null,identity.id]);
});

for(const effectiveVoiceMs of [0,6080,9999,10000]){
  test('measured single-speaker sample enforces effective speech rather than fourteen-second audio: '+effectiveVoiceMs,async t=>{
    const f=fixture(t);f.original(14000);
    f.store.appendProviderEvent('alice',f.classroom.id,'interview-a',{id:'duration-final',provider:'iflytek',kind:'final',raw:{fixture:true},
      turn:{id:'duration-turn',text:'虚构回答',speakerLabel:'role:1',chunkIds:['chunk-a'],audio:{startMs:0,endMs:14000,method:'asr'},quality:{clear:true,overlap:false,stable:true,effectiveVoiceMs}}});
    f.exec('bindSpeaker',{turnIds:['duration-turn'],identity:f.identity,expectedIdentityVersions:{'duration-turn':0}});
    f.exec('voiceprint',{operation:'prepare',profileId:'duration-profile',expectedVersion:0,identity:f.identity});
    const request={profileId:'duration-profile',turnIds:['duration-turn'],confirmedClean:true};
    if(effectiveVoiceMs<10000){await assert.rejects(f.speech('register',request),failure('NOT_READY'));assert.equal(f.p.calls.length,0);}
    else {await f.speech('register',request);assert.equal(f.p.calls.filter(c=>c[0]==='register').length,1);}
  });
}

for(const hazard of ['uncertain','clipped','overlap']){
  test('listener confirmation is bound to the original, identity and quality: '+hazard,async t=>{
    const p=provider();p.allowStitchedSamples=true;
    const f=fixture(t,p), original=f.original(16000), turnIds=['short-a','short-b'], reviewedSamples={};
    for(const [i,id] of turnIds.entries()){
      const audio={startMs:i*8000,endMs:i*8000+6000,method:'asr'};
      const quality={clear:hazard==='clipped'?false:null,overlap:hazard==='overlap'?true:null,stable:null,effectiveVoiceMs:5200};
      f.store.appendProviderEvent('alice',f.classroom.id,'interview-a',{id:'evt-'+id,provider:'iflytek',kind:'final',raw:{fixture:true},
        turn:{id,text:'虚构短回答',speakerLabel:'role:1',chunkIds:['chunk-a'],audio,quality}});
      reviewedSamples[id]={identityVersion:1,audio,chunks:[{id:'chunk-a',sha256:sha(original)}]};
    }
    f.exec('bindSpeaker',{turnIds,identity:f.identity,expectedIdentityVersions:{'short-a':0,'short-b':0}});
    f.exec('voiceprint',{operation:'prepare',profileId:'review-profile',expectedVersion:0,identity:f.identity});
    const base={profileId:'review-profile',turnIds,confirmedClean:true};
    await assert.rejects(f.speech('register',base),failure('NOT_READY'));
    for(const change of [{identityVersion:0},{chunks:[{id:'chunk-a',sha256:'f'.repeat(64)}]},{audio:{startMs:32,endMs:6000,method:'asr'}}]){
      const stale={...reviewedSamples,'short-a':{...reviewedSamples['short-a'],...change}};
      await assert.rejects(f.speech('register',{...base,reviewedSamples:stale}),failure('NOT_READY'));
    }
    const req=f.request('register',{...base,reviewedSamples});
    await assert.rejects(f.store.speech('bob',req),failure('FORBIDDEN'));
    assert.equal(p.calls.length,0);
    if(hazard!=='uncertain'){
      await assert.rejects(f.store.speech('alice',req),failure('NOT_READY'));assert.equal(p.calls.length,0);return;
    }
    await f.store.speech('alice',req);await f.store.speech('alice',req);
    assert.equal(p.calls.filter(c=>c[0]==='register').length,1);
    const reopened=f.open().list('alice',f.classroom.id);
    for(const ref of reopened.profiles[0].references){
      assert.equal(ref.listenerReview.actor,'alice');assert.ok(Date.parse(ref.listenerReview.at));
      assert.equal(ref.identityVersion,1);assert.deepEqual(ref.chunks,reviewedSamples[ref.turnId].chunks);
    }
  });
}
