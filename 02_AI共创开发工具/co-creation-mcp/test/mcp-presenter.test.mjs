import assert from "node:assert/strict";
import test from "node:test";

import {
  readableWorkflowSummary,
  summarizeWorkflowResult,
  workflowContextHash,
} from "../src/mcp-presenter.mjs";

test("context cache ignores receipt revisions but invalidates changed requirements and design", () => {
  const raw = oversizedRawResult();
  const state = raw.state;
  const full = summarizeWorkflowResult({ ...raw, event: undefined }, { detail: "full" });
  const knownContextHash = full.contextHash;
  state.revision++;
  const brief = summarizeWorkflowResult({ ...raw, event: undefined }, { detail: "full", knownContextHash });
  assert.equal(brief.contextUnchanged, true);
  assert.equal(brief.detail, "summary");
  assert.equal(brief.workflow.currentGoal.scope, undefined);
  state.currentGoal.outOfScope.push("New boundary");
  assert.notEqual(workflowContextHash(state), knownContextHash);
  const changed = summarizeWorkflowResult({ ...raw, event: undefined }, { detail: "full", knownContextHash });
  assert.equal(changed.detail, "full");
  const baseline = changed.contextHash;
  state.project.currentUiBaselineRef = { ref: "new.md", sha256: "new" };
  assert.notEqual(workflowContextHash(state), baseline);
});

function oversizedRawResult() {
  const repeatedEvidence = Array.from({ length: 100 }, (_, index) => ({
    ref: `evidence/file-${index}.png`,
    absolutePath: `D:/very/long/private/path/evidence/file-${index}.png`,
    sha256: "a".repeat(64),
  }));
  const currentGoal = {
    id: "M100",
    title: "验证精简门禁输出",
    objective: "完整状态保存在本地，模型只读取完成下一步所需的摘要。",
    stage: "IMPLEMENTING",
    iteration: 2,
    scope: ["精简输出"],
    outOfScope: ["不删除审计记录"],
    acceptanceCriteria: [{ id: "AC1", text: "输出不包含完整事件正文" }],
    uiImpactLevel: 0,
    uiAssessment: { level: 0, rationale: "无界面变化", affectedSurfaces: [] },
    uiContext: null,
    frontendDemos: [],
    currentDemoId: null,
    verification: { requirements: [], attempts: [] },
    humanDecisions: [{
      id: "decision-1",
      gateType: "GOAL_CONFIRMATION",
      decision: "ACCEPT",
      decidedAt: "2026-09-06T00:00:00.000Z",
      basisHash: "b".repeat(64),
      basis: { repeatedEvidence },
      signature: "secret-signature",
    }],
    acceptance: null,
    baselinePromotion: null,
    createdAt: "2026-09-06T00:00:00.000Z",
    updatedAt: "2026-09-06T00:00:00.000Z",
  };
  const state = {
    schemaVersion: 1,
    revision: 101,
    project: { id: "compact-test", root: "D:/private/project", currentUiBaselineRef: null },
    currentGoal,
    goalHistory: [],
    candidateGoals: [],
    pendingGate: null,
    events: Array.from({ length: 100 }, (_, index) => ({
      eventId: `event-${index}`,
      eventType: "VERIFICATION_RECORDED",
      goalId: "M100",
      actor: "ai",
      timestamp: "2026-09-06T00:00:00.000Z",
      revision: index + 1,
      payload: { repeatedEvidence },
      eventHash: "c".repeat(64),
    })),
    derived: { blockers: [], nextActions: [{ action: "REQUEST_GATE", gateType: "GOAL_ACCEPTANCE" }] },
    blockers: [],
    nextActions: [{ action: "REQUEST_GATE", gateType: "GOAL_ACCEPTANCE" }],
  };
  return {
    state,
    event: state.events.at(-1),
    payload: state.events.at(-1).payload,
    revision: state.revision,
    blockers: [],
    nextActions: state.nextActions,
  };
}

test("model-facing summary omits full state, event payloads, signatures, and absolute paths", () => {
  const raw = oversizedRawResult();
  const rawSize = JSON.stringify(raw).length;
  const summary = summarizeWorkflowResult(raw);
  const serialized = JSON.stringify(summary);

  assert.equal(summary.workflow.revision, 101);
  assert.equal(summary.workflow.currentGoal.id, "M100");
  assert.equal(summary.workflow.eventHistory.included, 0);
  assert.equal("state" in summary, false);
  assert.doesNotMatch(serialized, /secret-signature|very\/long\/private|repeatedEvidence/);
  assert.ok(serialized.length < rawSize * 0.05);
});

test("explicit event reads expose only the latest 20 event headers", () => {
  const raw = oversizedRawResult();
  delete raw.event;
  delete raw.payload;
  raw.eventCount = raw.state.events.length;

  const summary = summarizeWorkflowResult(raw);
  assert.equal(summary.workflow.eventHistory.total, 100);
  assert.equal(summary.workflow.eventHistory.included, 20);
  assert.equal(summary.workflow.eventHistory.recent[0].eventId, "event-80");
  assert.equal("payload" in summary.workflow.eventHistory.recent[0], false);
});

test("human-readable result is short Chinese text rather than JSON", () => {
  const summary = summarizeWorkflowResult(oversizedRawResult());
  const text = readableWorkflowSummary(summary);
  assert.match(text, /共创状态：revision 101/);
  assert.match(text, /当前目标：M100/);
  assert.doesNotMatch(text, /^\s*\{/);
  assert.ok(text.length < 500);
});

test("brief reads and all write receipts omit requirements while explicit details preserve them", () => {
  const raw = oversizedRawResult();
  const before = JSON.stringify(raw);
  const full = summarizeWorkflowResult({ ...raw, event: undefined }, { detail: "full" });
  const briefRead = summarizeWorkflowResult({ ...raw, event: undefined });
  const write = summarizeWorkflowResult(raw, { detail: "full" });
  for (const result of [briefRead, write]) {
    assert.equal(result.detail, "summary");
    assert.equal(result.workflow.currentGoal.scope, undefined);
    assert.equal(result.workflow.currentGoal.objective, undefined);
    assert.equal(result.workflow.currentGoal.acceptanceCriteria, undefined);
    assert.equal(result.workflow.goalHistory, undefined);
    assert.deepEqual(result.detailsRequest.arguments, { projectRoot: "D:/private/project", projectId: "compact-test", goalId: "M100", detail: "working" });
    assert.match(readableWorkflowSummary(result), /contextHash.*上下文丢失/);
  }
  for (const field of ["id", "title", "objective", "scope", "outOfScope", "acceptanceCriteria"]) {
    assert.deepEqual(full.workflow.currentGoal[field], raw.state.currentGoal[field]);
  }
  assert.equal(full.workflow.currentGoal.goalHash, write.workflow.currentGoal.goalHash);
  const fullText = readableWorkflowSummary(full);
  assert.match(fullText, /structuredContent\.data\.workflow\.currentGoal/);
  assert.doesNotMatch(fullText, new RegExp(raw.state.currentGoal.objective));
  assert.doesNotMatch(fullText, new RegExp(raw.state.currentGoal.acceptanceCriteria[0].text));
  assert.ok(fullText.length < 500);
  assert.equal(JSON.stringify(raw), before, "presentation must not mutate state or audit history");
});

test("goal fingerprint detects requirement changes but remains stable across verification receipts", () => {
  const raw = oversizedRawResult();
  const fingerprint = (value) => summarizeWorkflowResult(value).workflow.currentGoal.goalHash;
  const original = fingerprint(raw);
  for (const change of [
    (goal) => { goal.objective += " changed"; },
    (goal) => { goal.scope.push("new scope"); },
    (goal) => { goal.outOfScope.push("new exclusion"); },
    (goal) => { goal.acceptanceCriteria[0].text += " changed"; },
    (goal) => { goal.uiAssessment.level = 3; },
    (goal) => { goal.verification.requirements.push({ type: "PERSISTENCE", required: true }); },
  ]) {
    const changed = structuredClone(raw);
    change(changed.state.currentGoal);
    assert.notEqual(fingerprint(changed), original);
  }
  raw.state.revision++;
  raw.state.currentGoal.updatedAt = "later";
  raw.state.currentGoal.verification.attempts.push({ type: "CUSTOM", iteration: 2, result: "PASSED" });
  assert.equal(fingerprint(raw), original);
});

test("long scope no longer grows default receipts and details retain feedback and design references", () => {
  const raw = oversizedRawResult();
  raw.state.currentGoal.objective = "需求全文".repeat(1000);
  raw.state.currentGoal.scope = [raw.state.currentGoal.objective];
  raw.state.currentGoal.feedbackHistory = [{ summary: "用户要求失败后保留输入", classification: "WITHIN_SCOPE_REVISION" }];
  raw.state.currentGoal.uiContext = { designProposalArtifacts: [{ ref: "design/accepted.md" }] };
  const brief = summarizeWorkflowResult(raw);
  const full = summarizeWorkflowResult({ ...raw, event: undefined }, { detail: "full" });
  assert.ok(JSON.stringify(brief).length < 2000);
  assert.deepEqual(full.workflow.currentGoal.scope, raw.state.currentGoal.scope);
  assert.deepEqual(full.workflow.currentGoal.latestFeedback, raw.state.currentGoal.feedbackHistory.at(-1));
  assert.deepEqual(full.workflow.currentGoal.feedbackHistory, raw.state.currentGoal.feedbackHistory);
  assert.deepEqual(full.workflow.currentGoal.ui.designProposalRefs, ["design/accepted.md"]);
});

test("an implementing stage keeps planning authorization and checkpoint limits visible", () => {
  const raw = oversizedRawResult();
  delete raw.event;
  raw.state.currentGoal.gatePolicyVersion = 4;
  raw.state.currentGoal.authorization = { userMessage: "只讨论本轮方案，先不要实现" };
  raw.state.currentGoal.progressLog = [{ id: "P1", action: "PLAN", summary: "需求讨论",
    nextSteps: ["与用户讨论剩余取舍"] }];
  raw.state.nextActions = [{ action: "CONTINUE_IMPLEMENTATION" }];
  const before = structuredClone(raw);
  const result = summarizeWorkflowResult(raw, { detail: "working" });
  assert.equal(result.workflow.currentGoal.stage, "IMPLEMENTING");
  assert.deepEqual(result.workflow.currentGoal.authorization, before.state.currentGoal.authorization);
  assert.deepEqual(result.workflow.currentGoal.latestProgress.nextSteps, ["与用户讨论剩余取舍"]);
  assert.match(result.workflow.currentGoal.stageLabel, /以授权为准/);
  assert.match(result.workflow.nextActions[0].label, /用户指令.*已授权范围/);
  assert.match(result.workflow.actionBoundary, /不构成授权/);
  assert.match(result.workflow.checkpoint.guidance, /仅为最新检查点/);
  assert.equal(result.workflow.checkpoint.historyRequest.arguments.view, "progress");
  assert.deepEqual(raw, before, "guidance cannot migrate the policy or change authorization");
});

test("changed launch details invalidate a cached working context even when the Demo id stays the same", () => {
  const raw = oversizedRawResult();
  raw.state.currentGoal.currentDemoId = "demo-current";
  raw.state.currentGoal.frontendDemos = [{ id: "demo-current", entryRef: "demo.html", launchInstruction: "Open locally" }];
  const hash = workflowContextHash(raw.state);
  raw.state.currentGoal.frontendDemos[0].launchInstruction = "Start the local preview before opening";
  assert.notEqual(workflowContextHash(raw.state), hash);
});

test("reading a saved goal never invents an active goal and reports the complete response size", () => {
  const raw = oversizedRawResult();
  delete raw.event;
  delete raw.state.events;
  raw.selectedGoalId = raw.state.currentGoal.id;
  raw.activeGoalId = null;
  const context = summarizeWorkflowResult(raw, { detail: "working" });
  assert.equal(context.selectedGoalId, "M100");
  assert.equal(context.activeGoalId, null);
  assert.equal(context.contextBudget.returnedChars, JSON.stringify(context).length);
});
