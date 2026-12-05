import test from 'node:test';
import assert from 'node:assert/strict';
import { createObservationService } from '../data/observation-service.mjs';
import { checkSnapshot } from '../data/contract.mjs';
import { createTranscriptionCoordinator } from '../transcription/coordinator.mjs';

const uuid = () => crypto.randomUUID();
export function memoryData(schemaVersion = '1.3') {
  let row = null; const blobs = new Map();
  return createObservationService({
    listSessionIds: async () => row ? [row.sessionId] : [],
    read: async () => ({ envelope: structuredClone(row), blobs: structuredClone(blobs) }),
    async commit(_id, expected, next, additions = []) {
      if ((row?.version ?? 0) !== expected) return false;
      checkSnapshot(next.snapshot, row?.snapshot);
      for (const a of additions) { assert.equal(blobs.has(a.key), false); blobs.set(a.key, structuredClone(a)); }
      row = structuredClone(next); return true;
    },
  }, { schemaVersion });
}
function memoryTasks() {
  let row;
  return { read: async sid => structuredClone(row ?? { sessionId: sid, revision: 0, tasks: [] }),
    async write(value, expected) { if ((row?.revision ?? 0) !== expected) return false; row = structuredClone(value); return true; } };
}
function fakeClient() {
  const instanceId = uuid(), grantId = uuid(), jobs = new Map(); let uploads = 0, queries = 0;
  return {
    jobs, get uploads() { return uploads; }, get queries() { return queries; },
    connect: async sessionId => ({ ready: true, instanceId, grantId, sessionId }),
    async reserve(m) { const job = { ...m, ticket: uuid(), state: 'reserved', outcome: 'not_sent' }; jobs.set(job.ticket, job); return structuredClone(job); },
    async upload(ticket) { uploads++; const j = jobs.get(ticket); j.state = 'processing'; return structuredClone(j); },
    async query(ticket) { queries++; const j = jobs.get(ticket); j.state = 'succeeded'; j.result = { text: `虚构原句 ${j.retryNumber}。` }; return structuredClone(j); },
    async cancel(ticket) { const j = jobs.get(ticket); if (j) j.state = 'cancelled'; return structuredClone(j); },
  };
}
async function setup(client = fakeClient(), schemaVersion = '1.3') {
  const data = memoryData(schemaVersion), tasks = memoryTasks(), sessionId = uuid();
  await data.create(sessionId, { observer: '测试', observationTarget: '虚构1' }, uuid());
  await data.execute(sessionId, { type: 'start', operationId: uuid() });
  const engine = createTranscriptionCoordinator({ data, tasks, client, sessionId, pollMs: 1, pollLimit: 4 }); await engine.start();
  return { data, tasks, client, sessionId, engine,
    execute: c => data.execute(sessionId, { operationId: uuid(), ...c }),
  };
}
async function capture(ctx, { durationMs = 1000, endReason = 'released', verify = true } = {}) {
  const value = await ctx.execute({ type: 'beginCapture' }), ref = value.result;
  await ctx.engine.observe(value.snapshot);
  await ctx.execute({ type: 'stageCapturedAudio', ...ref, bytes: new Uint8Array(128).fill(7),
    metadata: { mimeType: 'audio/webm;codecs=opus', fileExtension: 'webm', durationMs, endReason, audioIntegrity: 'complete' } });
  await ctx.engine.observe(await ctx.data.read(ctx.sessionId));
  if (verify) { await ctx.execute({ type: 'verifyAudio', ...ref }); await ctx.engine.observe(await ctx.data.read(ctx.sessionId)); }
  return ref;
}
const settle = async ctx => { for (let i=0;i<5;i++) { await ctx.engine.idle(); await new Promise(r => setTimeout(r, 2)); } return ctx.data.read(ctx.sessionId); };

test('正常原音必须回读核验后才发送，首次文本逐字入账并继续播放', async () => {
  const c = await setup(); const ref = await capture(c, { verify: false }); assert.equal(c.client.uploads, 0);
  await c.execute({ type: 'verifyAudio', ...ref }); await c.engine.observe(await c.data.read(c.sessionId));
  const s = await settle(c); assert.equal(s.records[0].rawText, '虚构原句 0。'); assert.equal(s.records[0].sourceAttemptId, ref.attemptId);
  assert.equal((await c.data.readAttemptAudio(c.sessionId, ref.draftId, ref.attemptId)).bytes.length, 128);
  assert.equal((await c.data.readCaptures(c.sessionId)).captures[0].draftId, ref.draftId); c.engine.destroy();
});
for (const durationMs of [300, 25000]) test(`异常时长 ${durationMs} 不自动上传`, async () => {
  const c=await setup(); await capture(c, { durationMs, endReason: durationMs===25000?'max_duration_reached':'released' });
  const s=await settle(c); assert.equal(c.client.uploads,0); assert.equal(s.records.length,0); c.engine.destroy();
});
test('已存在的正常片段不会因页面加载而上传', async () => {
  const c=await setup(); c.engine.destroy(); const ref=(await c.execute({type:'beginCapture'})).result;
  await c.execute({ type:'stageCapturedAudio',...ref, bytes:new Uint8Array(128),metadata:{mimeType:'audio/webm',fileExtension:'webm',durationMs:1200,endReason:'released',audioIntegrity:'complete'} });
  await c.execute({type:'verifyAudio',...ref}); const e=createTranscriptionCoordinator({...c,pollMs:1}); await e.start(); await e.idle();
  assert.equal(c.client.uploads,0); e.destroy();
});
test('后片先返回仍按采集顺序入账，旧回调不能覆盖首次原文', async () => {
  const client=fakeClient(); let releaseFirst; const first=new Promise(r=>releaseFirst=r); let firstTicket;
  client.query=async ticket=>{ const j=client.jobs.get(ticket); firstTicket ||= ticket; if(ticket===firstTicket) await first;
    return {...j,state:'succeeded',result:{text:ticket===firstTicket?'第一句。':'第二句。'}}; };
  const c=await setup(client), a=await capture(c); await new Promise(r=>setTimeout(r,5)); await capture(c);
  await new Promise(r=>setTimeout(r,20)); let s=await c.data.read(c.sessionId); assert.equal(s.records.length,0); assert.equal(s.session.pendingCaptures[1].rawText,'第二句。');
  releaseFirst(); s=await settle(c); assert.deepEqual(s.records.map(r=>r.rawText),['第一句。','第二句。']);
  await assert.rejects(c.execute({type:'asrResult',...a,expectedAsrGeneration:0,text:'迟到替换'})); assert.equal((await c.data.read(c.sessionId)).records[0].rawText,'第一句。'); c.engine.destroy();
});
test('上传响应丢失，重开只查询原票据，不重复发送音频', async () => {
  const client=fakeClient(), upload=client.upload; client.upload=async(...args)=>{await upload(...args);throw new Error('lost');};
  const c=await setup(client); await capture(c); await settle(c); assert.equal(c.engine.view.tasks[0].state,'unknown'); c.engine.destroy();
  const e=createTranscriptionCoordinator({...c,pollMs:1}); await e.start(); await e.idle();
  assert.equal(client.uploads,1); assert.equal((await c.data.read(c.sessionId)).records.length,1); e.destroy();
});
test('后端重启保留未知状态，不创建新的收费工作', async () => {
  const client=fakeClient(); client.upload=async()=>{throw new Error('lost');}; const c=await setup(client); await capture(c); await settle(c); c.engine.destroy();
  const fresh=fakeClient(),e=createTranscriptionCoordinator({...c,client:fresh}); await e.start(); await e.idle();
  assert.equal(fresh.uploads,0); assert.equal(fresh.jobs.size,0); assert.equal(e.view.tasks[0].state,'expired'); e.destroy();
});
test('明确失败后显式重试保留历史和新代数', async () => {
  const client=fakeClient(); client.query=async ticket=>{const j=client.jobs.get(ticket);return j.retryNumber?{...j,state:'succeeded',result:{text:'重试原文。'}}:{...j,state:'failed',outcome:'responded',error:{code:'UPSTREAM_ERROR'}};};
  const c=await setup(client),ref=await capture(c); await settle(c); assert.equal(c.engine.view.tasks[0].state,'failed');
  await c.engine.retry(ref.draftId); const s=await settle(c); assert.equal(s.records[0].rawText,'重试原文。');
  assert.ok(s.records[0].errorHistory.length>=2); assert.equal(client.uploads,2); c.engine.destroy();
});
test('识别失败后重录保留旧原音及尝试，晚到结果不能归档', async () => {
  const client=fakeClient(); client.query=async ticket=>({...client.jobs.get(ticket),state:'failed',outcome:'responded',error:{code:'UPSTREAM_ERROR'}});
  const c=await setup(client),old=await capture(c);await settle(c);await c.engine.stopOld(old.draftId);
  const result=await c.execute({type:'rerecord',...old}); assert.notEqual(result.result.attemptId,old.attemptId);
  assert.equal((await c.data.readAttemptAudio(c.sessionId,old.draftId,old.attemptId)).bytes.length,128);
  await assert.rejects(c.execute({type:'asrResult',...old,expectedAsrGeneration:0,text:'迟到'}));c.engine.destroy();
});
test('无原音手打须确认并永久标记，禁止结束未处理课堂', async () => {
  const c=await setup(),ref=(await c.execute({type:'beginCapture'})).result;
  await c.execute({type:'captureUnavailable',...ref,endReason:'start_failed'});await assert.rejects(c.execute({type:'end'}));
  await assert.rejects(c.engine.manual(ref.draftId,'手写原文',false));await c.engine.manual(ref.draftId,'手写原文',true);
  const s=await c.data.read(c.sessionId);assert.equal(s.records[0].audioId,null);assert.ok(s.records[0].reviewReasons.includes('audio_evidence_missing'));
  await c.execute({type:'end'});c.engine.destroy();
});
test('格式缺口明确阻止手打正常录音，不伪造过短或缺音证据', async () => {
  const client=fakeClient();client.query=async ticket=>({...client.jobs.get(ticket),state:'failed',outcome:'responded',error:{code:'UPSTREAM_ERROR'}});
  const c=await setup(client),ref=await capture(c);await settle(c);const before=await c.data.read(c.sessionId);
  await assert.rejects(c.engine.manual(ref.draftId,'待手打',true),{code:'MANUAL_VERSION_REQUIRED'});
  assert.deepEqual(await c.data.read(c.sessionId),before);c.engine.destroy();
});
test('错片响应不能写入账本', async () => {
  const client=fakeClient(),query=client.query;client.query=async ticket=>({...await query(ticket),sourceAttemptId:'wrong'});
  const c=await setup(client);await capture(c);const s=await settle(c);assert.equal(s.records.length,0);assert.equal(c.engine.view.tasks[0].state,'unknown');c.engine.destroy();
});

test('1.4 正常录音识别失败后手打，不篡改结束原因、原音或采集时长', async () => {
  const client=fakeClient();client.query=async ticket=>({...client.jobs.get(ticket),state:'failed',outcome:'responded',error:{code:'UPSTREAM_ERROR'}});
  const c=await setup(client,'1.4'),ref=await capture(c);await settle(c);await c.engine.manual(ref.draftId,'确认手打原文。',false);
  const s=await c.data.read(c.sessionId),r=s.records[0];assert.equal(s.schemaVersion,'1.4');assert.equal(r.manualEntryReason,'asr_unavailable');
  assert.equal(r.rawText,'确认手打原文。');assert.equal(r.endReason,'released');assert.equal(r.audioEvidenceStatus,'present_local');assert.equal(s.audioAssets[0].durationMs,1000);
  await assert.rejects(c.execute({type:'asrResult',...ref,expectedAsrGeneration:0,text:'迟到识别'}));
  await assert.rejects(c.engine.manual(ref.draftId,'重复确认',false));assert.equal((await c.data.read(c.sessionId)).records.length,1);
  const bad=structuredClone(s);bad.records[0].manualEntryReason='audio_too_short';assert.throws(()=>checkSnapshot(bad));c.engine.destroy();
});
test('1.4 上限后确认手打保留25秒复核，不向ASR发送', async () => {
  const c=await setup(fakeClient(),'1.4'),ref=await capture(c,{durationMs:25000,endReason:'max_duration_reached'});await settle(c);
  await c.engine.manual(ref.draftId,'上限后的首次手打。',false);const s=await c.data.read(c.sessionId),r=s.records[0];
  assert.equal(r.manualEntryReason,'max_duration_reached');assert.equal(r.endReason,'max_duration_reached');assert.ok(r.reviewReasons.includes('max_duration_reached'));assert.equal(c.client.uploads,0);
  const bad=structuredClone(s);bad.audioAssets[0].durationMs=1000;assert.throws(()=>checkSnapshot(bad));c.engine.destroy();
});
test('1.4 不可播放原音须单独确认，真实字节仍在且永久标记证据不足', async () => {
  const c=await setup(fakeClient(),'1.4'),ref=(await c.execute({type:'beginCapture'})).result;
  await c.execute({type:'stageCapturedAudio',...ref,bytes:new Uint8Array(128).fill(3),metadata:{mimeType:'audio/webm',fileExtension:'webm',durationMs:1200,endReason:'released',audioIntegrity:'unplayable'}});
  await c.execute({type:'verifyAudio',...ref});await assert.rejects(c.engine.manual(ref.draftId,'无法播放后的手打。',false));
  await c.engine.manual(ref.draftId,'无法播放后的手打。',true);const s=await c.data.read(c.sessionId),r=s.records[0];
  assert.equal(r.manualEntryReason,'audio_unplayable');assert.equal(r.audioEvidenceStatus,'present_unplayable');assert.equal(r.audioIntegrity,'unplayable');assert.ok(r.audioId);
  assert.ok(r.reviewReasons.includes('audio_evidence_missing'));assert.equal((await c.data.readAttemptAudio(c.sessionId,ref.draftId,ref.attemptId)).bytes[0],3);assert.equal(c.client.uploads,0);
  const bad=structuredClone(s);bad.records[0].audioEvidenceStatus='present_local';assert.throws(()=>checkSnapshot(bad));c.engine.destroy();
});
test('1.4 后序手打等待前序，不阻止既有异常前台的证据保存', async () => {
  const client=fakeClient();client.query=async ticket=>({...client.jobs.get(ticket),state:'failed',outcome:'responded',error:{code:'UPSTREAM_ERROR'}});
  const c=await setup(client,'1.4'),first=await capture(c);await settle(c);const second=await capture(c);await settle(c);
  await c.engine.manual(second.draftId,'第二条手打。',false);let s=await c.data.read(c.sessionId);assert.equal(s.records.length,0);assert.equal(s.session.pendingCaptures[1].textSource,'manual');
  await c.engine.manual(first.draftId,'第一条手打。',false);s=await c.data.read(c.sessionId);assert.deepEqual(s.records.map(r=>r.rawText),['第一条手打。','第二条手打。']);c.engine.destroy();
});
test('1.3 已有课堂不被隐式升级或写入新原因', async () => {
  const c=await setup();const before=await c.data.read(c.sessionId);const changed=structuredClone(before);changed.schemaVersion='1.4';assert.throws(()=>checkSnapshot(changed,before),{code:'EXISTING_SCHEMA_VERSION_CHANGED'});c.engine.destroy();
});
