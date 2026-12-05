import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

import { createRuntime } from "../src/server.mjs";
import { prepareDecisionRecord } from "../src/decision-records.mjs";
import { summarizeWorkflowResult } from "../src/mcp-presenter.mjs";
import { readWorkflowRecords, effectiveReadIndex } from "../src/workflow-reads.mjs";
import { sha256 } from "../src/contracts.mjs";

const projectId = "read-context-test";
const activeId = "T_ACTIVE";
const timestamp = "2026-10-10T00:00:00.000Z";

function memoryState() {
  const currentGoal = { id: activeId, title: "Synthetic current goal", gatePolicyVersion: 4,
    uiImpactLevel: 0, stage: "IMPLEMENTING", scope: ["Current scope"], outOfScope: ["Current exclusion"],
    acceptanceCriteria: [], humanDecisions: [], progressLog: [], definitionHistory: [] };
  const records = [];
  for (const [id, scope] of [["project-boundary", { type: "PROJECT" }],
    ["current-boundary", { type: "GOAL", goalId: activeId }], ["old-boundary", { type: "GOAL", goalId: "T_OLD" }]]) {
    records.push(prepareDecisionRecord({ id, summary: id, userMessage: `TEST ONLY: ${id}`,
      source: { type: "USER_MESSAGE", ref: `synthetic:${id}` }, scope },
    { projectId, records, goalIds: [activeId, "T_OLD"], recordedAt: timestamp }));
  }
  return { revision: 5, project: { id: projectId, root: "D:/synthetic-read-only-fixture", decisionRecords: records },
    currentGoal, goalHistory: [{ ...structuredClone(currentGoal), id: "T_OLD", scope: ["Old scope"] }], events: [] };
}

test("in-memory oversized records reassemble exactly, verify the digest and reject changed continuation data", () => {
  const state = memoryState();
  const originalText = "  保留原话与换行\r\n🙂".repeat(650);
  state.project.decisionRecords[0].userMessage = originalText;
  const before = structuredClone(state);
  const first = readWorkflowRecords(state, { view: "effective", maxChars: 1000, limit: 1 }).recordsPage;
  assert.equal(first.items[0].record, undefined);
  assert.ok(first.items[0].recordRef);
  assert.equal(first.complete, false);
  let request = first.items[0].recordRef.readRequest.arguments;
  let content = "";
  let chunks = 0;
  let continuation;
  do {
    const result = readWorkflowRecords(state, request).recordContent;
    assert.equal(result.offset, content.length);
    assert.ok(result.content.length <= 1000);
    assert.equal(result.sha256, first.items[0].recordRef.sha256);
    content += result.content;
    continuation ??= result.nextRead?.arguments;
    request = result.nextRead?.arguments;
    assert.equal(result.complete, !request);
    assert.ok(++chunks < 100, "fragment reads must make forward progress");
  } while (request);
  assert.ok(chunks > 1);
  assert.equal(sha256(content), first.items[0].recordRef.sha256);
  assert.equal(content.length, first.items[0].recordRef.charLength);
  assert.equal(JSON.parse(content).userMessage, originalText);
  assert.deepEqual(state, before);
  state.project.decisionRecords[0].userMessage += "changed";
  assert.throws(() => readWorkflowRecords(state, continuation), { code: "READ_RECORD_CHANGED" });
});

test("in-memory pagination binds identity and scope, includes every record once, and leaves input unchanged", () => {
  const state = memoryState();
  const before = structuredClone(state);
  const first = readWorkflowRecords(state, { view: "decisions", limit: 1 }).recordsPage;
  assert.equal(first.total, 2);
  assert.equal(first.items[0].id, "project-boundary");
  assert.ok(first.nextCursor);
  const last = readWorkflowRecords(state, first.nextRead.arguments).recordsPage;
  assert.deepEqual(last.items.map(item => item.id), ["current-boundary"]);
  assert.equal(last.complete, true);
  for (const changed of [
    { ...state, revision: state.revision + 1 },
    { ...state, project: { ...state.project, id: "another-project", decisionRecords: [] } },
    { ...state, project: { ...state.project, root: "D:/another-synthetic-project" } },
  ]) assert.throws(() => readWorkflowRecords(changed, { view: "decisions", cursor: first.nextCursor }), { code: "INVALID_READ_CURSOR" });
  for (const options of [{ view: "effective" }, { view: "decisions", goalId: "T_OLD" }, { view: "decisions", scope: "project" }]) {
    assert.throws(() => readWorkflowRecords(state, { ...options, cursor: first.nextCursor }), { code: "INVALID_READ_CURSOR" });
  }
  assert.equal(readWorkflowRecords(state, { view: "decisions", scope: "project" }).recordsPage.total, 3);
  assert.deepEqual(state, before);
});

test("in-memory selected and empty-goal views never mix another goal's requirements", () => {
  const state = memoryState();
  assert.deepEqual(effectiveReadIndex(state).effective.map(item => item.id), ["project-boundary", "current-boundary"]);
  const old = readWorkflowRecords(state, { view: "context", goalId: "T_OLD" }).recordsPage;
  assert.equal(old.items[0].record.id, "T_OLD");
  assert.deepEqual(old.items[0].record.scope, ["Old scope"]);
  const noGoal = { ...state, currentGoal: null };
  assert.deepEqual(effectiveReadIndex(noGoal).effective.map(item => item.id), ["project-boundary"]);
  assert.deepEqual(readWorkflowRecords(noGoal, { view: "decisions" }).recordsPage.items.map(item => item.id), ["project-boundary"]);
  assert.equal(readWorkflowRecords(noGoal, { view: "context" }).recordsPage.total, 0);
  assert.throws(() => readWorkflowRecords(state, { view: "context", scope: "project" }), { code: "INVALID_READ_SCOPE" });
  assert.throws(() => readWorkflowRecords(state, { view: "decisions", scope: "project", goalId: "T_OLD" }), { code: "AMBIGUOUS_READ_SCOPE" });
});

test("in-memory invalid budgets and fragment offsets fail explicitly without silent truncation", () => {
  const state = memoryState();
  for (const limit of [0, 101, 1.5]) assert.throws(() => readWorkflowRecords(state, { limit }), { code: "INVALID_READ_LIMIT" });
  for (const maxChars of [999, 64001, 1000.5]) assert.throws(() => readWorkflowRecords(state, { maxChars }), { code: "INVALID_READ_BUDGET" });
  for (const offset of [-1, 99999, 0.5]) assert.throws(() => readWorkflowRecords(state, { recordId: "project-boundary", offset }), { code: "INVALID_READ_OFFSET" });
  assert.throws(() => readWorkflowRecords(state, { offset: 0 }), { code: "READ_RECORD_REQUIRED" });
  assert.throws(() => readWorkflowRecords(state, { recordId: "old-boundary" }), { code: "READ_RECORD_NOT_FOUND" });
  assert.throws(() => readWorkflowRecords(state, { cursor: "not-a-cursor" }), { code: "INVALID_READ_CURSOR" });
});

test("in-memory oversized references distinguish records with the same local ID in different goals", () => {
  const state = memoryState();
  for (const goal of [state.currentGoal, state.goalHistory[0]]) goal.humanDecisions = [{ id: "gate-local-1",
    signature: `synthetic-${goal.id}`, basis: { text: goal.id.repeat(1000) } }];
  assert.throws(() => readWorkflowRecords(state, { view: "human_decisions", scope: "project", recordId: "gate-local-1" }),
    { code: "AMBIGUOUS_READ_RECORD" });
  let request = { view: "human_decisions", scope: "project", maxChars: 1000 };
  const found = [];
  do {
    const page = readWorkflowRecords(state, request).recordsPage;
    for (const entry of page.items) {
      assert.ok(entry.recordRef);
      const precise = entry.recordRef.readRequest.arguments;
      assert.equal(precise.goalId, entry.goalId);
      assert.equal(precise.scope, "current");
      const record = readWorkflowRecords(state, precise).recordContent;
      assert.equal(record.goalId, entry.goalId);
      assert.equal(record.sha256, entry.recordRef.sha256);
      found.push(entry.goalId);
    }
    request = page.nextRead?.arguments;
  } while (request);
  assert.deepEqual(found, ["T_OLD", activeId]);
});

test("in-memory working budget exposes every deferred requirement and all continuation reads recover exact source content", () => {
  const state = memoryState();
  state.currentGoal.scope = ["长范围🙂\n".repeat(6000)];
  state.currentGoal.authorization = { userMessage: "TEST ONLY: retain this exact authorization." };
  state.currentGoal.feedbackHistory = [{ summary: "Keep the earlier correction to failure handling" }, { summary: "Current user correction" }];
  state.currentGoal.currentDemoId = "demo-current";
  state.currentGoal.frontendDemos = [{ id: "demo-current", iteration: 1, entryRef: "demo/index.html",
    launchInstruction: "Open the synthetic preview", sourceRefs: ["demo/index.html"],
    coveredStates: ["READY", "FAILED"], targetViewports: ["390x844"] }];
  state.currentGoal.uiContext = { designSource: "AI_AUTONOMOUS", designApproval: { signature: "SYNTHETIC_SIGNATURE", basis: { old: "historical body" } } };
  state.project.plan = { objective: "Long current plan ".repeat(4000), milestones: [{ id: activeId, title: "Current outcome" }, { id: "T_OLD", title: "Old outcome" }] };
  state.project.decisionRecords[0].userMessage = "Long original requirement\r\n🙂".repeat(4000);
  for (let index = 0; index < 105; index++) state.project.decisionRecords.push(prepareDecisionRecord({ id: `D_LONG_${index}`,
    summary: `Synthetic boundary ${index}`, userMessage: `TEST ONLY: preserve boundary ${index}`,
    source: { type: "USER_MESSAGE", ref: `synthetic:boundary-${index}` }, scope: { type: "PROJECT" } },
  { projectId, records: state.project.decisionRecords, goalIds: [activeId, "T_OLD"], recordedAt: timestamp }));
  const before = structuredClone(state);
  const working = summarizeWorkflowResult({ state }, { detail: "working", maxChars: 4000 });
  assert.equal(working.contextComplete, false);
  assert.equal(working.reusableContextHash, null, "partial requirements cannot be advertised as reusable context");
  assert.equal(working.workflow.currentGoal.requirementsDeferred, true);
  assert.ok(working.pendingReads.some(read => read.arguments.view === "context" && read.arguments.recordId === "goal"));
  assert.ok(working.pendingReads.some(read => read.arguments.view === "context" && read.arguments.recordId === "plan"));
  const queue = working.pendingReads.map(read => read.arguments);
  const records = new Map(working.recordIndex.effective.map(record => [record.id, record]));
  const contexts = new Map();
  const partials = new Map();
  let processed = 0;
  while (queue.length) {
    assert.ok(++processed < 500, "continuations must eventually complete");
    const request = queue.shift();
    const result = readWorkflowRecords(state, request);
    if (result.recordContent) {
      const record = result.recordContent;
      const key = `${request.view}:${record.goalId}:${record.id}`;
      const previous = partials.get(key) ?? "";
      assert.equal(record.offset, previous.length);
      const joined = previous + record.content;
      partials.set(key, joined);
      if (record.complete) {
        assert.equal(sha256(joined), record.sha256);
        assert.equal(joined.length, record.totalChars);
        const parsed = JSON.parse(joined);
        if (request.view === "context") contexts.set(record.id, parsed);
        else records.set(record.id, parsed);
      } else queue.push(record.nextRead.arguments);
    } else {
      for (const item of result.recordsPage.items) {
        if (item.record) records.set(item.id, item.record);
        else queue.push(item.recordRef.readRequest.arguments);
      }
      if (result.recordsPage.nextRead) queue.push(result.recordsPage.nextRead.arguments);
    }
  }
  assert.deepEqual(contexts.get("goal").scope, state.currentGoal.scope);
  assert.deepEqual(contexts.get("goal").outOfScope, state.currentGoal.outOfScope);
  assert.deepEqual(contexts.get("goal").authorization, state.currentGoal.authorization);
  assert.deepEqual(contexts.get("goal").latestFeedback, state.currentGoal.feedbackHistory.at(-1));
  assert.deepEqual(contexts.get("goal").feedbackHistory, state.currentGoal.feedbackHistory);
  assert.equal(contexts.get("goal").demo.entryRef, "demo/index.html");
  assert.equal(contexts.get("goal").demo.launchInstruction, "Open the synthetic preview");
  assert.deepEqual(contexts.get("goal").demo.coveredStates, ["READY", "FAILED"]);
  assert.doesNotMatch(JSON.stringify(contexts.get("goal")), /SYNTHETIC_SIGNATURE|historical body/);
  assert.equal(contexts.get("plan").objective, state.project.plan.objective);
  assert.deepEqual(contexts.get("plan").milestones, [state.project.plan.milestones[0]]);
  const expected = effectiveReadIndex(state).effective;
  assert.equal(records.size, expected.length);
  for (const record of expected) assert.deepEqual(records.get(record.id), record);
  assert.deepEqual(state, before, "budget handling only projects records; it cannot edit their sources");
});

test("in-memory earlier active feedback remains required after a later correction and participates in cache invalidation", () => {
  const state = memoryState();
  state.currentGoal.feedbackHistory = [{ id: "feedback-1", summary: "Preserve input after a failed save" },
    { id: "feedback-2", summary: "Change the primary button color" }];
  const first = summarizeWorkflowResult({ state }, { detail: "working" });
  assert.equal(first.contextComplete, true);
  assert.deepEqual(first.workflow.currentGoal.feedbackHistory, state.currentGoal.feedbackHistory);
  assert.equal(first.workflow.currentGoal.latestFeedback.summary, "Change the primary button color");
  state.currentGoal.feedbackHistory[0].summary += " and preserve its original spacing";
  const changed = summarizeWorkflowResult({ state }, { detail: "working", knownContextHash: first.contextHash });
  assert.equal(changed.contextUnchanged, false);
  assert.notEqual(changed.contextHash, first.contextHash);
  const feedback = readWorkflowRecords(state, { view: "feedback" }).recordsPage;
  assert.deepEqual(feedback.items.map(item => item.record), state.currentGoal.feedbackHistory);
});

test("in-memory explicit project queries recover the complete roadmap and unexecuted candidate goals", () => {
  const state = memoryState();
  state.project.plan = { objective: "Complete synthetic roadmap", updatedAt: timestamp,
    milestones: [{ id: "T_OLD", title: "Prior outcome" }, { id: activeId, title: "Current outcome", dependsOn: ["T_OLD"] },
      { id: "T_FUTURE", title: "Future outcome", dependsOn: [activeId] }] };
  state.candidateGoals = [{ id: "candidate-future", title: "Future idea only", sourceGoalId: activeId,
    objective: "This is not execution authorization", sourceFeedbackId: "feedback-1", createdAt: timestamp }];
  const before = structuredClone(state);
  const plan = readWorkflowRecords(state, { view: "plan", scope: "project" }).recordsPage;
  assert.equal(plan.total, 1);
  assert.deepEqual(plan.items[0].record, state.project.plan);
  const candidates = readWorkflowRecords(state, { view: "candidates", scope: "project" }).recordsPage;
  assert.deepEqual(candidates.items.map(item => item.record), state.candidateGoals);
  assert.deepEqual(state, before);
});

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "co-creation-read-context-"));
  const runtime = await createRuntime({ projectRoot: root, projectId, approvalKeyDirectory: path.join(root, "test-only-keys") });
  t.after(async () => {
    await runtime.close();
    // This path is the fresh directory returned by mkdtemp, never a product root.
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  await runtime.service.defineGoal({ projectId, expectedRevision: 0,
    authorization: { userMessage: "TEST ONLY: design and implement the complete synthetic outcome." },
    goal: { id: activeId, title: "Synthetic current outcome", objective: "Preserve synthetic evidence while reading focused context",
      scope: ["Authorized synthetic feature"], outOfScope: ["No real data, no publishing"],
      acceptanceCriteria: ["Synthetic outcome has traceable evidence"], uiAssessment: { level: 0, rationale: "No product UI" } },
  });
  const historyOnly = "SYNTHETIC_HISTORY_ONLY".repeat(500);
  await runtime.store.transact({ expectedRevision: 1, eventType: "SYNTHETIC_READ_FIXTURE", actor: "test", goalId: activeId }, state => {
    const current = state.currentGoal;
    const signed = id => ({ id, gateType: "GOAL_ACCEPTANCE", decision: "ACCEPT", decidedAt: timestamp,
      basisHash: "a".repeat(64), signature: `SYNTHETIC_SIGNATURE_${id}`, basis: { source: historyOnly } });
    current.humanDecisions = [signed("gate-current")];
    current.progressLog = Array.from({ length: 60 }, (_, index) => ({ id: `progress-${index}`, summary: historyOnly,
      recordedAt: timestamp, action: "UPDATE", nextSteps: [] }));
    current.progressLog.push({ id: "progress-current", summary: "Review the current synthetic outcome", action: "UPDATE",
      recordedAt: timestamp, nextSteps: ["Check the authorized scope"] });
    current.definitionHistory = Array.from({ length: 12 }, (_, index) => ({ id: `definition-${index}`, scope: [historyOnly] }));
    current.feedbackHistory = [{ summary: "Preserve synthetic input after failure", classification: "WITHIN_SCOPE_REVISION" },
      { summary: "Keep the latest synthetic user correction", classification: "WITHIN_SCOPE_REVISION" }];
    state.goalHistory = Array.from({ length: 30 }, (_, index) => ({ ...structuredClone(current),
      id: `T_OLD_${index}`, title: `Synthetic historical outcome ${index}`, objective: `Historical objective ${index}`,
      gatePolicyVersion: index % 2 ? 3 : 4, stage: "ACCEPTED", scope: [`Historical scope ${index}`],
      humanDecisions: [signed(`gate-old-${index}`)], progressLog: [], definitionHistory: [],
      feedbackHistory: [{ summary: historyOnly, classification: "WITHIN_SCOPE_REVISION" }],
    }));
    const records = [];
    const add = (id, scope, extra = {}) => records.push(prepareDecisionRecord({ id,
      summary: `Synthetic ${id}`, userMessage: `  Literal synthetic user words: ${id}\nPreserve whitespace.  `,
      source: { type: "USER_MESSAGE", ref: `synthetic-chat:${id}` }, scope, ...extra }, {
      projectId, records, goalIds: [activeId, ...state.goalHistory.map(goal => goal.id)], recordedAt: timestamp,
    }));
    add("D_SHARED_OLD", { type: "PROJECT" });
    add("D_SHARED_CURRENT", { type: "PROJECT" }, { supersedes: ["D_SHARED_OLD"] });
    add("D_ACTIVE", { type: "GOAL", goalId: activeId });
    add("D_OTHER", { type: "GOAL", goalId: "T_OLD_0" });
    add("D_PROPOSAL", { type: "PROJECT" }, { kind: "AI_PROPOSAL", source: { type: "AI_PROPOSAL", ref: "synthetic-ai:D_PROPOSAL" } });
    state.project.decisionRecords = records;
    state.project.versionSnapshots = Array.from({ length: 30 }, (_, index) => ({ id: `snapshot-${index}`,
      goalId: `T_OLD_${index}`, label: historyOnly, fileCount: 1, manifestSha256: "b".repeat(64) }));
    return { syntheticAuditPayload: historyOnly };
  });
  const read = async (options = {}) => summarizeWorkflowResult(
    await runtime.service.getWorkflowState({ projectId, ...options }), options);
  const page = async (options = {}) => {
    const result = await runtime.service.getDecisionIndex({ projectId, validateLinks: false, ...options });
    return summarizeWorkflowResult(result);
  };
  const bytes = async () => ({ main: await readFile(runtime.store.stateFile), backup: await readFile(runtime.store.backupFile) });
  return { root, runtime, read, page, bytes };
}

test("daily reads retain current requirements and literal effective decisions without loading historical bodies", async t => {
  const f = await fixture(t);
  const persisted = await f.runtime.store.read();
  const before = await f.bytes();
  const summary = await f.read();
  const working = await f.read({ detail: "working" });
  const full = await f.read({ detail: "full" });
  assert.equal(summary.detail, "summary");
  assert.equal(working.detail, "working");
  assert.equal(full.detail, "full", "old detail callers keep their response discriminator");
  assert.equal(working.selectedGoalId, activeId);
  assert.equal(working.contextComplete, true);
  assert.equal(working.reusableContextHash, working.contextHash);
  assert.deepEqual(working.workflow.currentGoal.latestFeedback, persisted.currentGoal.feedbackHistory.at(-1));
  assert.deepEqual(working.workflow.currentGoal.feedbackHistory, persisted.currentGoal.feedbackHistory);
  assert.equal(working.workflow.currentGoal.feedbackHistory[0].summary, "Preserve synthetic input after failure");
  assert.deepEqual(full.workflow.currentGoal, working.workflow.currentGoal);
  for (const field of ["scope", "outOfScope", "acceptanceCriteria", "authorization"]) {
    assert.deepEqual(working.workflow.currentGoal[field], persisted.currentGoal[field]);
  }
  assert.deepEqual(working.recordIndex.effective.map(record => record.id), ["D_SHARED_CURRENT", "D_ACTIVE"]);
  for (const record of working.recordIndex.effective) {
    const original = persisted.project.decisionRecords.find(item => item.id === record.id);
    assert.equal(record.userMessage, original.userMessage);
    assert.deepEqual(record.source, original.source);
  }
  for (const result of [summary, working, full]) {
    const serialized = JSON.stringify(result);
    assert.doesNotMatch(serialized, /SYNTHETIC_HISTORY_ONLY|SYNTHETIC_SIGNATURE|syntheticAuditPayload/);
    assert.equal(result.workflow.goalHistory, undefined);
    assert.equal(result.versionIndex, undefined);
    assert.equal(result.workflow.currentGoal.progressLog, undefined);
    assert.equal(result.workflow.currentGoal.definitionHistory, undefined);
    if (result.detail === "summary") assert.equal(result.workflow.currentGoal.feedbackHistory, undefined);
    assert.ok(serialized.length < 24000, `daily read grew to ${serialized.length} characters`);
  }
  assert.equal(working.recordIndex.history, undefined);
  assert.equal(working.recordIndex.humanGateDecisions, undefined);
  assert.equal(summary.recordIndex, undefined);
  assert.deepEqual(await f.bytes(), before, "read projections cannot rewrite main or backup history");
  assert.deepEqual(await f.runtime.store.read(), persisted, "event hashes, signatures and old policies remain unchanged");
});

test("explicit historical goal context stays internally consistent and never changes the active goal", async t => {
  const f = await fixture(t);
  const before = await f.bytes();
  const selected = await f.read({ detail: "working", goalId: "T_OLD_0" });
  assert.equal(selected.selectedGoalId, "T_OLD_0");
  assert.equal(selected.workflow.currentGoal.id, "T_OLD_0");
  assert.deepEqual(selected.workflow.currentGoal.scope, ["Historical scope 0"]);
  assert.deepEqual(selected.recordIndex.effective.map(record => record.id), ["D_SHARED_CURRENT", "D_OTHER"]);
  assert.equal((await f.runtime.store.read()).currentGoal.id, activeId);
  await assert.rejects(f.runtime.service.getWorkflowState({ projectId, goalId: "T_UNKNOWN", detail: "working" }));
  assert.deepEqual(await f.bytes(), before);
});

test("history pages are scoped, exhaustive and preserve exact records and signed decision bodies", async t => {
  const f = await fixture(t);
  const before = await f.bytes();
  const collected = [];
  let cursor;
  let pages = 0;
  do {
    const result = await f.page({ view: "decisions", limit: 2, ...(cursor ? { cursor } : {}) });
    const page = result.recordsPage;
    assert.equal(page.scope, "current");
    assert.equal(page.goalId, activeId);
    assert.equal(page.total, 4);
    assert.ok(page.items.length <= 2);
    assert.equal(result.markdown, undefined, "JSON pages must not duplicate all records as Markdown");
    collected.push(...page.items.map(item => item.record));
    cursor = page.nextCursor;
    assert.equal(page.complete, !cursor);
    assert.ok(++pages <= 4, "pagination must make forward progress");
  } while (cursor);
  assert.deepEqual(collected.map(record => record.id), ["D_SHARED_OLD", "D_SHARED_CURRENT", "D_ACTIVE", "D_PROPOSAL"]);
  assert.equal(new Set(collected.map(record => record.id)).size, collected.length);
  assert.equal(collected[0].status, "SUPERSEDED");
  assert.deepEqual(collected[0].supersededBy, ["D_SHARED_CURRENT"]);
  assert.equal(collected.at(-1).kind, "AI_PROPOSAL");
  const all = (await f.page({ view: "decisions", scope: "project", limit: 100 })).recordsPage;
  assert.equal(all.total, 5);
  assert.ok(all.items.some(item => item.record.id === "D_OTHER"));
  const signedResult = await f.page({ view: "human_decisions", goalId: "T_OLD_0" });
  assert.equal(signedResult.selectedGoalId, "T_OLD_0");
  assert.equal(signedResult.activeGoalId, activeId);
  const signed = signedResult.recordsPage;
  assert.equal(signed.total, 1);
  assert.equal(signed.items[0].record.signature, "SYNTHETIC_SIGNATURE_gate-old-0");
  assert.ok(signed.items[0].record.basis.source.startsWith("SYNTHETIC_HISTORY_ONLY"));
  const audit = (await f.page({ view: "events", scope: "project" })).recordsPage;
  const original = await f.runtime.store.read();
  assert.deepEqual(audit.items.map(item => item.record), original.events);
  // The old internal API remains available for CLI export and forensic checks.
  const legacy = await f.runtime.service.getDecisionIndex({ projectId, validateLinks: false });
  assert.equal(legacy.decisionIndex.history.length, 5);
  assert.equal(legacy.decisionIndex.humanGateDecisions.length, 31);
  assert.match(legacy.markdown, /完整登记历史/);
  assert.deepEqual(await f.bytes(), before);
});

test("context cache ignores unrelated historical additions but invalidates effective replacements and selected goals", async t => {
  const f = await fixture(t);
  const working = await f.read({ detail: "working" });
  const cached = await f.read({ detail: "working", knownContextHash: working.contextHash });
  assert.equal(cached.contextUnchanged, true);
  assert.equal(cached.detail, "summary");
  const state = await f.runtime.store.read();
  await f.runtime.store.transact({ expectedRevision: state.revision, eventType: "SYNTHETIC_UNRELATED_HISTORY", actor: "test", goalId: "T_OLD_0" }, draft => {
    draft.goalHistory[0].humanDecisions.push({ id: "unrelated-old-gate", signature: "synthetic", basis: { value: "old" } });
    draft.project.decisionRecords.push(prepareDecisionRecord({ id: "D_UNRELATED_HISTORY", summary: "Historical-only requirement",
      userMessage: "TEST ONLY: old goal requirement", source: { type: "USER_MESSAGE", ref: "synthetic-chat:old" },
      scope: { type: "GOAL", goalId: "T_OLD_0" } }, { projectId,
      records: draft.project.decisionRecords, goalIds: [activeId, ...draft.goalHistory.map(goal => goal.id)], recordedAt: timestamp }));
    return { value: "synthetic history only" };
  });
  assert.equal((await f.read({ detail: "working" })).contextHash, working.contextHash);
  const beforeReplacement = await f.runtime.store.read();
  await f.runtime.service.recordDecision({ projectId, expectedRevision: beforeReplacement.revision,
    id: "D_ACTIVE_REPLACEMENT", summary: "Updated current requirement", userMessage: "TEST ONLY: authorized changed scope",
    source: { type: "USER_MESSAGE", ref: "synthetic-chat:replacement" }, scope: { type: "GOAL", goalId: activeId }, supersedes: ["D_ACTIVE"] });
  const changed = await f.read({ detail: "working", knownContextHash: working.contextHash });
  assert.equal(changed.contextUnchanged, false);
  assert.notEqual(changed.contextHash, working.contextHash);
  assert.deepEqual(changed.recordIndex.effective.map(record => record.id), ["D_SHARED_CURRENT", "D_ACTIVE_REPLACEMENT"]);
  const historical = await f.read({ detail: "working", goalId: "T_OLD_0", knownContextHash: changed.contextHash });
  assert.equal(historical.contextUnchanged, false);
  assert.notEqual(historical.contextHash, changed.contextHash);
});

test("history cursors cannot be replayed against another view, scope, goal or revision", async t => {
  const f = await fixture(t);
  const first = (await f.page({ view: "decisions", limit: 1 })).recordsPage;
  assert.ok(first.nextCursor);
  for (const options of [{ view: "effective" }, { view: "decisions", scope: "project" }, { view: "decisions", goalId: "T_OLD_0" }]) {
    await assert.rejects(f.runtime.service.getDecisionIndex({ projectId, validateLinks: false, ...options, cursor: first.nextCursor }));
  }
  const state = await f.runtime.store.read();
  await f.runtime.store.transact({ expectedRevision: state.revision, eventType: "SYNTHETIC_NEW_REVISION", actor: "test", goalId: null }, () => ({}));
  await assert.rejects(f.runtime.service.getDecisionIndex({ projectId, view: "decisions", cursor: first.nextCursor }));
});

test("explicit project link checks include historical goal records present in the requested scope", async t => {
  const f = await fixture(t);
  const state = await f.runtime.store.read();
  await f.runtime.store.transact({ expectedRevision: state.revision, eventType: "SYNTHETIC_MISSING_HISTORICAL_LINK", actor: "test", goalId: "T_OLD_0" }, draft => {
    draft.project.decisionRecords.find(record => record.id === "D_OTHER").artifactRefs = [{ ref: "missing-synthetic-history.md", sha256: "c".repeat(64) }];
    return {};
  });
  const before = await f.bytes();
  const result = await f.page({ view: "decisions", scope: "project", validateLinks: true });
  assert.equal(result.links.valid, false, "a missing old-goal artifact cannot be reported as valid by checking only the current goal");
  const historical = result.links.links.find(link => link.decisionId === "D_OTHER");
  assert.ok(historical);
  assert.equal(historical.valid, false);
  assert.equal(historical.code, "ARTIFACT_NOT_FOUND");
  assert.deepEqual(await f.bytes(), before);
});

test("a project without an active goal does not silently load all past goal decisions", async t => {
  const f = await fixture(t);
  const state = await f.runtime.store.read();
  await f.runtime.store.transact({ expectedRevision: state.revision, eventType: "SYNTHETIC_NO_CURRENT_GOAL", actor: "test", goalId: null }, draft => {
    draft.goalHistory.push(draft.currentGoal);
    draft.currentGoal = null;
    return {};
  });
  const before = await f.bytes();
  const context = await f.read({ detail: "working" });
  assert.equal(context.workflow.currentGoal, null);
  assert.equal(context.selectedGoalId, null);
  assert.deepEqual(context.recordIndex.effective.map(record => record.id), ["D_SHARED_CURRENT"]);
  const page = (await f.page({ view: "decisions" })).recordsPage;
  assert.equal(page.goalId, null);
  assert.deepEqual(page.items.map(item => item.record.id), ["D_SHARED_OLD", "D_SHARED_CURRENT", "D_PROPOSAL"]);
  assert.deepEqual(await f.bytes(), before);
});

test("actual STDIO advertises focused reads and exposes working context and paged historical records", async t => {
  const f = await fixture(t);
  await f.runtime.close();
  const before = await f.bytes();
  const pluginRoot = fileURLToPath(new URL("../", import.meta.url));
  const client = new Client({ name: "read-context-protocol-test", version: "1" });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath,
    args: [path.join(pluginRoot, "src/server.mjs"), "--project-root", f.root, "--project-id", projectId,
      "--approval-key-dir", path.join(f.root, "test-only-keys")], stderr: "pipe" }));
  const tools = (await client.listTools()).tools;
  assert.equal(tools.length, 14, "focused reading reuses the existing history tool");
  const stateTool = tools.find(tool => tool.name === "get_workflow_state");
  assert.ok(JSON.stringify(stateTool.inputSchema).includes("working"));
  const historyTool = tools.find(tool => tool.name === "get_decision_index");
  for (const parameter of ["view", "scope", "cursor", "recordId", "limit"]) assert.ok(historyTool.inputSchema.properties[parameter]);
  const call = async (name, args) => {
    const result = await client.callTool({ name, arguments: { projectRoot: f.root, projectId, ...args } });
    assert.notEqual(result.isError, true, JSON.stringify(result.structuredContent));
    return result.structuredContent.data;
  };
  const context = await call("get_workflow_state", { detail: "working" });
  assert.equal(context.selectedGoalId, activeId);
  assert.equal(context.contextComplete, true);
  assert.deepEqual(context.recordIndex.effective.map(record => record.id), ["D_SHARED_CURRENT", "D_ACTIVE"]);
  assert.doesNotMatch(JSON.stringify(context), /SYNTHETIC_SIGNATURE|SYNTHETIC_HISTORY_ONLY/);
  const page = (await call("get_decision_index", { view: "decisions", limit: 2 })).recordsPage;
  assert.equal(page.items.length, 2);
  assert.ok(page.nextCursor);
  const next = (await call("get_decision_index", { view: "decisions", limit: 2, cursor: page.nextCursor })).recordsPage;
  assert.equal(next.complete, true);
  assert.equal(next.items.length, 2);
  assert.deepEqual(await f.bytes(), before, "MCP reads preserve durable state and its backup exactly");
});
