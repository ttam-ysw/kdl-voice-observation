import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openSharedMaterialStore } from '../backend/m028-shared-store.mjs';
import { openEvidenceStore } from '../backend/m028-evidence-store.mjs';
import { openInterviewStore } from '../backend/m028-interview-store.mjs';
import { openClassroomGuidanceStore } from '../backend/m028-guidance-store.mjs';
import { openExistingAnalysisBudget } from '../backend/m028-existing-budget.mjs';
import { createDeepSeekAdvisor, ADVICE_PROMPT_VERSION } from '../backend/m028-deepseek-advisor.mjs';
import { createSharedDeepSeekClassifier, SHARED_PROMPT_VERSION, SHARED_RULE_HASH } from '../backend/m028-deepseek-classifier.mjs';
import { makeSourceRef, validateSourceRef } from '../fusion/online-evidence.mjs';

// All stores and provider adapters are real. Only the transport is substituted;
// this suite cannot reach a cloud endpoint or use a real credential/allowance.
const syntheticKey = 'SYNTHETIC_DERIVED_CONTRACT_KEY_0123456789';
const hash = value => createHash('sha256').update(value).digest('hex');
const original = '😀虚构甲主动与同伴合作完成练习。';
const modelFields = ['provider', 'requestedModel', 'actualModel', 'promptVersion', 'ruleHash', 'requestHash', 'usage'];

function fixture(t, { failAdvice = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'kdl-derived-contract-'));
  const clock = { value: Date.parse('2026-10-13T02:00:00Z') }, now = () => clock.value;
  const databasePath = join(directory, 'synthetic-existing-allowance.sqlite');
  const authorizationPath = join(directory, 'synthetic-authorization.json'), activationPath = join(directory, 'synthetic-activation.json');
  const approvalRef = 'fictional-derived-contract';
  const authorization = JSON.stringify({ schema: 'kdl.fusion.live-authorization.v1', authorized: true, dataClass: 'fictional',
    approvalRef, maxCalls: 80, maxUsd: 5, notBefore: (now() - 20000) / 1000, expiresAt: (now() - 10000) / 1000 });
  writeFileSync(authorizationPath, authorization);
  writeFileSync(activationPath, JSON.stringify({ schema: 'kdl.m028.analysis-activation.v2', authorized: true, approvalRef,
    authorizationSha256: hash(authorization), databasePath, notBefore: now() - 1000, expiresAt: now() + 3600000,
    provider: 'deepseek', model: 'deepseek-flash', scope: 'online-analysis',
    tasks: ['shared_evidence_classification', 'classroom_guidance', 'interview_followup'] }));
  const db = new DatabaseSync(databasePath);
  db.exec(`CREATE TABLE fusion_live_calls(approval_ref TEXT NOT NULL,event_id TEXT NOT NULL,provider TEXT NOT NULL,
    request_hash TEXT NOT NULL,reserved_usd REAL NOT NULL,status TEXT NOT NULL,result BLOB,created_at INTEGER NOT NULL,
    PRIMARY KEY(approval_ref,event_id,provider));`); db.close();
  const budget = openExistingAnalysisBudget({ databasePath, authorizationPath, activationPath, expectedApprovalRef: approvalRef, now });
  const requests = [];
  const transport = async (url, options) => {
    assert.equal(url, 'https://api.deepseek.com/chat/completions'); assert.equal(options.redirect, 'error');
    const body = JSON.parse(options.body), input = JSON.parse(body.messages[1].content);
    assert.equal(body.model, 'deepseek-flash'); assert.equal(body.stream, false);
    assert.equal(body.messages.some(message => message.content.includes(syntheticKey)), false);
    requests.push({ task: input.task, input, requestHash: hash(options.body) });
    if (failAdvice && input.task !== 'classify_evidence_only') throw Error('synthetic transport interruption');
    let result;
    if (input.task === 'classify_evidence_only') {
      result = { units: [{ quote: input.source.text, start: 0, end: [...input.source.text].length,
        subjectIds: [input.students[0].id], indicatorIds: ['U001'], sourceType: 'observer_description' }] };
    } else if (input.task === 'classroom_guidance') {
      const candidate = input.candidates[0];
      result = { question: '下一次自然出现练习机会时，你看到了什么？', subjectIds: candidate.subjectIds,
        indicatorIds: candidate.indicatorIds, condition: candidate.condition, source_refs: input.context.source_refs.slice(0, 1) };
    } else {
      assert.equal(input.task, 'interview_followup');
      const source = input.turns.at(-1).source;
      result = { question: '刚才那次合作具体是怎样进行的？', subjectIds: input.scope.subjectIds.slice(0, 1),
        indicatorIds: input.scope.indicatorIds.slice(0, 1), condition: '愿意继续交流时',
        source_refs: [makeSourceRef(source, 0, [...source.text].length)] };
    }
    return new Response(JSON.stringify({ model: 'deepseek-flash', usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 },
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] }));
  };
  const classifier = createSharedDeepSeekClassifier({ apiKey: syntheticKey, model: 'deepseek-flash', budget, fetcher: transport });
  const advisor = createDeepSeekAdvisor({ apiKey: syntheticKey, model: 'deepseek-flash', budget, fetcher: transport });
  for (const member of ['admin', 'alice', 'bob']) changeMember(directory, 'create', member);
  const members = openMembers(directory), online = openOnlineClassroomStore({ directory, members, now }); online.initializeAdmin('admin');
  const command = (actor, command, payload) => online.execute(actor, { operationId: randomUUID(),
    expectedRevision: online.workspace(actor).revision, command, payload }).result;
  const roster = command('admin', 'saveRoster', { schoolName: '虚构学校', className: '虚构合同测试班',
    students: [{ name: '虚构甲', number: 1 }, { name: '虚构乙', number: 2 }] });
  const classroom = command('admin', 'createClass', { title: '虚构来源合同课', rosterId: roster.id,
    studentIds: roster.students.map(student => student.id), plannedStartAt: new Date(now()).toISOString(),
    plannedEndAt: new Date(now() + 3600000).toISOString(), indicatorIds: ['U001', 'U002', 'U003'], visibility: 'public' });
  for (const actor of ['alice', 'bob']) command(actor, 'joinClass', { classId: classroom.id });
  command('alice', 'claimStudents', { classId: classroom.id, studentIds: classroom.students.map(student => student.id) });
  command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'local-a' });
  const report = recording => command('alice', 'reportPresence', { classId: classroom.id, deviceId: 'phone-a',
    stage: 'P2', recording, pendingUploads: 0, pendingProcessing: 0 });
  report(false);
  const materials = openSharedMaterialStore({ directory, onlineClassrooms: online, now });
  const evidence = openEvidenceStore({ directory, onlineClassrooms: online, onlineMaterials: materials, classifier, now });
  const interviewStores = [], guidanceStores = [];
  const openInterviews = () => { const store = openInterviewStore({ directory, onlineClassrooms: online, classifier, advisor, now }); interviewStores.push(store); return store; };
  let interviews = openInterviews();
  const openGuidance = () => { const store = openClassroomGuidanceStore({ directory, onlineClassrooms: online, onlineMaterials: materials,
    onlineEvidence: evidence, onlineInterviews: interviews, advisor, now }); guidanceStores.push(store); return store; };
  let guidance = openGuidance();
  const interview = (action, payload = {}) => interviews.execute('alice', { schema: 'kdl.interview.v1', operationId: randomUUID(), action,
    payload: { classId: classroom.id, interviewId: 'interview-a', ...payload } });
  const audio = Buffer.from('fictional media content for derived contracts');
  const ready = async () => {
    command('alice', 'beginCapture', { classId: classroom.id, deviceId: 'phone-a', captureId: 'capture-a', studentIds: classroom.students.map(student => student.id) });
    interview('create', { deviceId: 'phone-a', localSessionId: 'local-a', captureId: 'capture-a', segmentId: 'segment-a', startedAt: new Date(now()).toISOString() });
    interview('registerChunk', { chunk: { id: 'chunk-a', interviewId: 'interview-a', segmentId: 'segment-a', sequence: 1, segmentSequence: 1,
      startMs: 0, endMs: 15000, capturedAt: new Date(now()).toISOString(), mimeType: 'audio/webm;codecs=opus',
      byteLength: audio.length, sha256: hash(audio), durationMethod: 'capture_clock' } });
    interviews.putAudio('alice', classroom.id, 'interview-a', 'chunk-a', audio, 'audio/webm;codecs=opus');
    interview('addManualTurn', { turnId: 'turn-a', text: original, speakerLabel: 'observer-a', chunkIds: ['chunk-a'], audio: null });
    await interviews.idle();
  };
  const endCapture = () => {
    interview('setState', { state: 'completed', at: new Date(now()).toISOString(), lastSequence: 1 });
    command('alice', 'finishCapture', { classId: classroom.id, deviceId: 'phone-a', captureId: 'capture-a' }); report(false);
  };
  const refresh = (action = 'refresh') => guidance.execute('alice', { schema: 'kdl.guidance.v1', classId: classroom.id, operationId: randomUUID(), action });
  const reopen = () => { guidance.close(); interviews.close(); interviews = openInterviews(); guidance = openGuidance(); };
  t.after(async () => {
    await Promise.allSettled([guidance.idle(), interviews.idle(), evidence.idle()]);
    guidanceStores.forEach(store => store.close()); interviewStores.forEach(store => store.close()); evidence.close(); materials.close(); online.close(); budget.close();
  });
  return { directory, clock, now, databasePath, online, classroom, requests, budget, report, ready, endCapture, refresh, interview, reopen, audio,
    get interviews() { return interviews; }, get guidance() { return guidance; } };
}

function checkModel(model, promptVersion, request) {
  assert.deepEqual(Object.keys(model).sort(), [...modelFields].sort());
  assert.equal(model.provider, 'deepseek'); assert.equal(model.requestedModel, 'deepseek-flash'); assert.equal(model.actualModel, 'deepseek-flash');
  assert.equal(model.promptVersion, promptVersion); assert.equal(model.ruleHash, SHARED_RULE_HASH); assert.equal(model.requestHash, request.requestHash);
  assert.deepEqual(model.usage, { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 });
}

test('real adapters preserve manual originals, exact references, conditions and metadata across both derived stores', async t => {
  const f = fixture(t); await f.ready();
  let saved = f.interviews.interview('alice', f.classroom.id, 'interview-a');
  const turn = saved.turns[0];
  assert.equal(turn.firstFinal, null); assert.equal(turn.manualOriginal.text, original); assert.equal(turn.effectiveText, original);
  assert.equal(turn.classificationStatus, 'completed'); assert.equal(turn.evidence.current.origin, 'model');
  assert.equal(saved.followup.status, 'completed'); assert.equal(saved.followup.current.source_refs[0].quote, original);
  assert.equal(validateSourceRef(turn.source, saved.followup.current.source_refs[0]), true);
  checkModel(turn.evidence.current.model, SHARED_PROMPT_VERSION, f.requests.find(request => request.task === 'classify_evidence_only'));
  checkModel(saved.followup.current.model, ADVICE_PROMPT_VERSION, f.requests.find(request => request.task === 'interview_followup'));
  const beforeGuidance = f.guidance.get('alice', f.classroom.id);
  assert.equal(beforeGuidance.context.recording, true); assert.equal(beforeGuidance.state.notificationKey, null);
  f.endCapture(); f.refresh(); await f.guidance.idle();
  let result = f.guidance.get('alice', f.classroom.id), sent = f.requests.find(request => request.task === 'classroom_guidance');
  assert.ok(sent); assert.equal(result.state.status, 'completed'); assert.equal(result.state.current.origin, 'model');
  assert.equal(result.state.current.condition, sent.input.candidates[0].condition);
  assert.deepEqual(result.state.current.source_refs, sent.input.context.source_refs.slice(0, 1));
  assert.equal(validateSourceRef(turn.source, result.state.current.source_refs[0]), true);
  assert.equal(result.context.coverage.find(row => row.subjectId === turn.evidence.current.units[0].subjectIds[0]).involved, 1);
  assert.equal(result.personalScoreChanged, false);
  checkModel(result.state.current.model, ADVICE_PROMPT_VERSION, sent);
  assert.equal(JSON.stringify([saved, result]).includes(syntheticKey), false);
  const calls = f.requests.length, currentId = result.state.current.id;
  f.report(true); result = f.guidance.get('alice', f.classroom.id);
  assert.equal(result.state.current.id, currentId); assert.equal(result.state.notificationKey, null);
  f.report(false); f.reopen(); f.refresh(); await Promise.all([f.guidance.idle(), f.interviews.idle()]);
  assert.equal(f.requests.length, calls); assert.equal(f.guidance.get('alice', f.classroom.id).state.current.id, currentId);
  saved = f.interviews.interview('bob', f.classroom.id, 'interview-a'); assert.equal(saved.turns[0].manualOriginal.text, original);
  assert.deepEqual(f.interviews.audio('bob', f.classroom.id, 'interview-a', 'chunk-a').bytes, f.audio);
  assert.equal(f.budget.status().usedAnalysisRecords, calls);
});

test('real advisor unknown transport outcomes persist and neither store repeats them after reopen or explicit retry', async t => {
  const f = fixture(t, { failAdvice: true }); await f.ready();
  let saved = f.interviews.interview('alice', f.classroom.id, 'interview-a');
  assert.equal(saved.turns[0].classificationStatus, 'completed'); assert.equal(saved.followup.status, 'unknown');
  assert.equal(saved.followup.jobs.at(-1).errorCode, 'ADVICE_RESPONSE_FAILED');
  f.endCapture(); f.refresh(); await f.guidance.idle();
  let result = f.guidance.get('alice', f.classroom.id);
  assert.equal(result.state.status, 'outcome_unknown'); assert.equal(result.state.retryAllowed, false);
  assert.equal(result.job.errorCode, 'ADVICE_RESPONSE_FAILED');
  const calls = f.requests.length; f.reopen(); f.refresh();
  f.interviews.schedule('alice', f.classroom.id, 'interview-a'); await Promise.all([f.interviews.idle(), f.guidance.idle()]);
  assert.equal(f.requests.length, calls);
  assert.throws(() => f.refresh('retry'), { code: 'ONLINE_GUIDANCE_OUTCOME_UNKNOWN' });
  assert.throws(() => f.interview('followup', { retry: true }), { code: 'ONLINE_INTERVIEW_CONFLICT' });
  saved = f.interviews.interview('alice', f.classroom.id, 'interview-a');
  assert.equal(saved.turns[0].manualOriginal.text, original); assert.equal(saved.followup.current, null);
  const db = new DatabaseSync(f.databasePath, { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT COUNT(*) AS total FROM fusion_live_calls WHERE status='outcome_unknown'").get().total, 2);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM fusion_live_calls').get().total, calls * 2);
  } finally { db.close(); }
});

test('human evidence survives later real classification and both advice adapters bind the revised source version', async t => {
  const f = fixture(t); await f.ready();
  const saved = f.interviews.interview('alice', f.classroom.id, 'interview-a'), turn = saved.turns[0];
  f.interview('saveEvidence', { turnId: turn.id, expectedVersion: turn.version, expectedIdentityVersion: turn.identityVersion,
    expectedEvidenceRevision: turn.evidence.revision, units: turn.evidence.current.units.map(unit => ({ ...unit, status: 'human_modified' })) });
  await f.interviews.idle();
  let current = f.interviews.interview('alice', f.classroom.id, 'interview-a');
  assert.equal(current.turns[0].evidence.current.origin, 'human');
  assert.equal(current.followup.current.contextTurns[0].evidenceOrigin, 'human');
  assert.equal(current.followup.current.contextTurns[0].evidenceRevision, current.turns[0].evidence.revision);
  const classificationCalls = f.requests.filter(request => request.task === 'classify_evidence_only').length;
  f.interviews.schedule('alice', f.classroom.id, 'interview-a'); await f.interviews.idle();
  assert.equal(f.requests.filter(request => request.task === 'classify_evidence_only').length, classificationCalls);
  assert.equal(f.interviews.interview('alice', f.classroom.id, 'interview-a').turns[0].evidence.current.origin, 'human');
  const revised = '😀经核对，虚构甲与同伴先商量后完成练习。';
  f.interview('reviseTurn', { turnId: turn.id, expectedVersion: 2, text: revised });
  current = f.interviews.interview('alice', f.classroom.id, 'interview-a');
  assert.equal(current.turns[0].evidence.current.stale, true); assert.equal(current.followup.current, null);
  await f.interviews.idle();
  current = f.interviews.interview('alice', f.classroom.id, 'interview-a');
  assert.equal(current.turns[0].manualOriginal.text, original); assert.equal(current.turns[0].effectiveText, revised);
  assert.equal(current.turns[0].evidence.current.source.version, 2); assert.equal(current.turns[0].evidence.current.origin, 'human');
  assert.equal(current.turns[0].evidence.current.stale, true);
  assert.equal(f.requests.filter(request => request.task === 'classify_evidence_only').length, classificationCalls);
  assert.equal(current.followup.current.source_refs[0].raw_revision, 3); assert.equal(current.followup.current.source_refs[0].quote, revised);
  // A human decision is never silently replaced after text changes. Revalidate
  // it explicitly against the new source before it contributes to coverage.
  const revisedTurn = current.turns[0];
  f.interview('saveEvidence', { turnId: turn.id, expectedVersion: 3, expectedIdentityVersion: revisedTurn.identityVersion,
    expectedEvidenceRevision: revisedTurn.evidence.revision, units: revisedTurn.evidence.current.units.map(unit => ({ ...unit,
      source_refs: [makeSourceRef(revisedTurn.source, 0, [...revised].length)] })) });
  await f.interviews.idle();
  assert.equal(f.interviews.interview('alice', f.classroom.id, 'interview-a').turns[0].evidence.history.some(batch => batch.origin === 'human' && batch.source.version === 2), true);
  f.endCapture(); f.refresh(); await f.guidance.idle();
  const guidance = f.guidance.get('alice', f.classroom.id);
  assert.equal(guidance.state.status, 'completed'); assert.equal(guidance.state.current.source_refs[0].raw_revision, 3);
  assert.equal(guidance.state.current.source_refs[0].quote, revised);
  assert.deepEqual(f.interviews.audio('bob', f.classroom.id, 'interview-a', 'chunk-a').bytes, f.audio);
});
