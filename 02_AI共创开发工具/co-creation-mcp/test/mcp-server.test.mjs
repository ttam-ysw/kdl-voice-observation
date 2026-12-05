import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

import { SERVER_INSTRUCTIONS, TOOL_NAMES } from "../src/mcp-tools.mjs";
import { seedLegacyDraft } from "./legacy-fixture.mjs";

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serverPath = path.join(pluginRoot, "src", "server.mjs");

test("STDIO server initializes focused tools and preserves old draft gates", async (t) => {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "co-creation-mcp-project-"));
  const keyDirectory = path.join(projectRoot, "test-only-keys");
  t.after(async () => rm(projectRoot, { recursive: true, force: true }));

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      serverPath,
      "--project-root",
      projectRoot,
      "--project-id",
      "integration-test",
      "--approval-key-dir",
      keyDirectory,
    ],
    cwd: pluginRoot,
    stderr: "pipe",
  });
  const client = new Client(
    { name: "co-creation-mcp-test-client", version: "0.1.0" },
    { capabilities: {} },
  );
  t.after(async () => client.close());

  await client.connect(transport);
  assert.equal(client.getInstructions(), SERVER_INSTRUCTIONS);
  assert.ok(SERVER_INSTRUCTIONS.length <= 100);
  assert.match(SERVER_INSTRUCTIONS, /先调用 get_workflow_state/);
  assert.match(SERVER_INSTRUCTIONS, /模型不得代替/);

  const listed = await client.listTools();
  const names = listed.tools.map((tool) => tool.name).sort();
  assert.deepEqual(names, [...TOOL_NAMES].sort());
  assert.equal(names.some((name) => /accept_goal|user_acceptance|record_user_decision/.test(name)), false);
  const feedbackTool = listed.tools.find((tool) => tool.name === "apply_feedback_route");
  assert.ok(feedbackTool.inputSchema.required.includes("intentChangeBasis"));
  assert.match(feedbackTool.description, /修Bug.*不得调用/);

  const stateResult = await client.callTool({
    name: "get_workflow_state",
    arguments: { projectId: "integration-test", includeEvents: false },
  });
  assert.equal(stateResult.isError, undefined);
  assert.equal(stateResult.structuredContent.ok, true);
  assert.equal(stateResult.structuredContent.revision, 0);
  assert.equal(stateResult.structuredContent.data.project.id, "integration-test");
  assert.equal(stateResult.structuredContent.data.workflow.currentGoal, null);
  assert.equal(stateResult.structuredContent.data.workflow.eventHistory.total, 0);
  assert.equal("state" in stateResult.structuredContent.data, false);
  assert.match(stateResult.content[0].text, /项目：integration-test/);
  assert.doesNotMatch(stateResult.content[0].text, /\{\s*"ok"/);

  const goal = {
    id: "M003",
    title: "冻结第一版范围",
    scope: ["仅确认当前需求"],
    outOfScope: ["不接入后端"],
    acceptanceCriteria: ["范围可检查"],
    uiAssessment: {
      level: 0,
      rationale: "不修改可运行界面",
      affectedSurfaces: [],
    },
    verificationRequirements: [],
  };
  await seedLegacyDraft(projectRoot, "integration-test", goal);
  const defined = await client.callTool({
    name: "define_goal",
    arguments: { projectId: "integration-test", expectedRevision: 0, goal },
  });
  assert.equal(defined.structuredContent.revision, 1);
  assert.equal(defined.structuredContent.data.summaryType, "mutation_receipt");
  assert.equal(defined.structuredContent.data.workflow.currentGoal.id, "M003");
  assert.equal(defined.structuredContent.data.workflow.eventHistory.included, 0);
  assert.equal("state" in defined.structuredContent.data, false);
  assert.ok(JSON.stringify(defined).length < 15_000);

  const implementationFixMisuse = await client.callTool({
    name: "apply_feedback_route",
    arguments: {
      projectId: "integration-test",
      goalId: "M003",
      expectedRevision: 1,
      classification: "WITHIN_SCOPE_REVISION",
      feedbackSummary: "修复既有验收条件要求的实现缺陷",
      aiRationale: "普通实现修正不应写反馈路由",
      userMessageRef: "turn-fix",
    },
  });
  assert.equal(implementationFixMisuse.isError, true);
  const stateAfterMisuse = await client.callTool({ name: "get_workflow_state", arguments: {} });
  assert.equal(stateAfterMisuse.structuredContent.revision, 1);
  assert.equal(stateAfterMisuse.structuredContent.data.workflow.currentGoal.iteration, 1);

  assert.equal(defined.structuredContent.data.workflow.currentGoal.scope, undefined);
  const fullState = await client.callTool({
    name: "get_workflow_state",
    arguments: { projectId: "integration-test", goalId: "M003", detail: "full" },
  });
  const fullGoal = fullState.structuredContent.data.workflow.currentGoal;
  assert.equal(fullState.structuredContent.revision, 1, "detail reads must not write workflow state");
  assert.deepEqual(fullGoal.scope, goal.scope);
  assert.deepEqual(fullGoal.outOfScope, goal.outOfScope);
  assert.deepEqual(fullGoal.acceptanceCriteria.map((item) => item.text), goal.acceptanceCriteria);
  assert.equal(fullGoal.goalHash, defined.structuredContent.data.workflow.currentGoal.goalHash);
  assert.match(fullState.content[0].text, /structuredContent\.data\.workflow\.currentGoal/);
  assert.ok(!fullState.content[0].text.includes(goal.outOfScope[0]), "text does not duplicate structured requirements");
  assert.ok(fullState.content[0].text.length < 500);

  const stale = await client.callTool({
    name: "define_goal",
    arguments: { projectId: "integration-test", expectedRevision: 0, goal },
  });
  assert.equal(stale.isError, true);
  assert.equal(stale.structuredContent.revision, 1);
  assert.equal(stale.structuredContent.blockers[0].code, "REVISION_CONFLICT");

  assert.equal(defined.structuredContent.nextActions[0], "ASK_USER_FOR_GATE_PAGE");
  const noRequest = await client.callTool({
    name: "request_gate",
    arguments: { projectId: "integration-test", goalId: "M003", expectedRevision: 1, gateType: "GOAL_CONFIRMATION", reason: "No explicit user page request" },
  });
  assert.equal(noRequest.isError, true);
  const unchanged = await client.callTool({ name: "get_workflow_state", arguments: {} });
  assert.equal(unchanged.structuredContent.revision, 1);
  assert.equal(unchanged.structuredContent.data.workflow.pendingGate, null);

  const gate = await client.callTool({
    name: "request_gate",
    arguments: { projectId: "integration-test", goalId: "M003", expectedRevision: 1, gateType: "GOAL_CONFIRMATION", reason: "Verify complete user-facing requirements", pageRequest: { explicit: true, userMessage: "给我验收界面" } },
  });
  assert.equal(gate.structuredContent.data.detail, "summary");
  assert.equal(gate.structuredContent.data.workflow.currentGoal.scope, undefined);
  const pending = gate.structuredContent.data.workflow.pendingGate;
  const html = await (await fetch(pending.url)).text();
  for (const text of [...goal.scope, ...goal.outOfScope, ...goal.acceptanceCriteria]) {
    assert.ok(html.includes(text), "human confirmation retains full requirements");
  }
  const summaryState = await client.callTool({ name: "get_workflow_state", arguments: {} });
  assert.equal(summaryState.structuredContent.data.workflow.currentGoal.scope, undefined);
  assert.equal(summaryState.structuredContent.blockers[0].code, "PENDING_HUMAN_GATE");
});

test("STDIO saved v3 UI1 completes internal checks across restart with only two test human decisions", async (t) => {
  // All decisions and data in this test belong to an isolated fictitious project.
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "co-creation-policy-v2-"));
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  await writeFile(path.join(projectRoot, "proposal.md"), "Fictitious local UI design");
  await writeFile(path.join(projectRoot, "review.md"), "Test-only design and UI evidence");
  await writeFile(path.join(projectRoot, "demo.html"), "<!doctype html><title>Fictitious Demo</title>");
  let client;
  async function connect() {
    const transport = new StdioClientTransport({ command: process.execPath,
      args: [serverPath, "--project-root", projectRoot, "--project-id", "policy-test",
        "--approval-key-dir", path.join(projectRoot, "test-only-keys")], cwd: pluginRoot, stderr: "pipe" });
    client = new Client({ name: "policy-test", version: "1" }, { capabilities: {} });
    await client.connect(transport);
  }
  await seedLegacyDraft(projectRoot, "policy-test", { id: "T_POLICY", title: "Saved synthetic UI1", scope: ["Test"], acceptanceCriteria: ["Test"], uiAssessment: { level: 1, rationale: "Test" } });
  await connect();
  t.after(() => client.close());
  async function state(detail = "full") {
    const result = await client.callTool({ name: "get_workflow_state", arguments: { detail } });
    return result.structuredContent.data.workflow;
  }
  async function call(name, args = {}) {
    const current = await state();
    return client.callTool({ name, arguments: { projectId: "policy-test",
      goalId: current.currentGoal?.id, expectedRevision: current.revision, ...args } });
  }
  async function requestTestGate(gateType) {
    const result = await call("request_gate", { gateType, reason: "Isolated automated test",
      pageRequest: { explicit: true, userMessage: "TEST ONLY: generate the fictitious test gate" } });
    assert.equal(result.isError, undefined);
    return result.structuredContent.data.workflow.pendingGate.url;
  }
  async function submitTestDecision(url) {
    const response = await fetch(url, { method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ decision: "ACCEPT" }) });
    assert.equal(response.status, 200);
  }
  const defined = await call("define_goal", { goal: { id: "T_POLICY", title: "Fictitious policy test",
    scope: ["Small change on an existing surface"], outOfScope: ["No real classroom or product decisions"],
    acceptanceCriteria: ["All required tests pass"], uiAssessment: { level: 1, rationale: "Reuse UI" },
    verificationRequirements: ["PERSISTENCE"] } });
  assert.equal(defined.structuredContent.data.workflow.currentGoal.gatePolicy.version, 3);
  const goalUrl = await requestTestGate("GOAL_CONFIRMATION");
  const goalHtml = await (await fetch(goalUrl)).text();
  assert.match(goalHtml, /目标确认后自动采用 AI 自主设计/);
  assert.match(goalHtml, /你只需确认目标和最终验收/);
  await submitTestDecision(goalUrl);
  const beforeRestart = await readFile(path.join(projectRoot, ".co-creation", "workflow.json"));
  await client.close();
  await connect();
  const resumed = await state("summary");
  assert.equal(resumed.currentGoal.gatePolicy.designReview, "INTERNAL");
  assert.equal(resumed.currentGoal.ui.designSource, "AI_AUTONOMOUS");
  assert.deepEqual(await readFile(path.join(projectRoot, ".co-creation", "workflow.json")), beforeRestart);
  for (const gateType of ["DESIGN_SOURCE", "DESIGN_APPROVAL", "UI_DEMO_ACCEPTANCE"]) {
    const denied = await call("request_gate", { gateType, reason: "Must not issue an internal human gate",
      pageRequest: { explicit: true, userMessage: "TEST ONLY" } });
    assert.equal(denied.isError, true);
    assert.equal(denied.structuredContent.data.blockers[0].code, "INTERNAL_UI_GATE");
  }
  assert.deepEqual(await readFile(path.join(projectRoot, ".co-creation", "workflow.json")), beforeRestart);
  assert.equal((await call("update_ui_context", { designProposalRef: "proposal.md" })).isError, undefined);
  async function verify(type, result = "PASSED") {
    const checked = await call("record_verification", { verification: { type, result, source: "AUTOMATED",
      environment: { kind: "DESKTOP_BROWSER", details: "Fictitious test fixture only, no real product claim" }, evidenceRefs: ["review.md"] } });
    assert.equal(checked.isError, undefined);
  }
  await verify("DESIGN_REVIEW");
  const registered = await call("register_frontend_demo", { demo: { id: "test-demo", entryRef: "demo.html",
    launchInstruction: "Open the isolated fixture", sourceRefs: ["demo.html"], sourceRevision: "test-only",
    backendMode: "NONE", dataMode: "MOCK", realApiCalls: false, containsSecrets: false,
    usesRealClassroomData: false, requestsMicrophone: false, externalNetworkRequests: false,
    usesSharedFrontendCode: true, coveredStates: ["Test"], targetViewports: ["390x844"] } });
  assert.equal(registered.isError, undefined);
  const current = await state();
  const verifications = current.currentGoal.verification.requirements
    .filter((item) => item.type !== "DESIGN_REVIEW" && item.type !== "PERSISTENCE")
    .map((item) => ({ type: item.type, result: "PASSED", source: "AUTOMATED",
      environment: { kind: "DESKTOP_BROWSER", details: "Isolated fake test" }, evidenceRefs: ["review.md"] }));
  const batch = await client.callTool({ name: "record_verification", arguments: {
    projectId: "policy-test", goalId: current.currentGoal.id, expectedRevision: current.revision, verifications } });
  assert.equal(batch.isError, undefined);
  assert.equal(batch.structuredContent.revision, current.revision + 1);
  const fullContext = await client.callTool({ name: "get_workflow_state", arguments: { detail: "full" } });
  const cachedContext = await client.callTool({ name: "get_workflow_state", arguments: {
    detail: "full", knownContextHash: fullContext.structuredContent.data.contextHash } });
  assert.equal(cachedContext.structuredContent.data.contextUnchanged, true);
  assert.equal(cachedContext.structuredContent.data.workflow.currentGoal.scope, undefined);
  const beforeInvalid = await readFile(path.join(projectRoot, ".co-creation", "workflow.json"));
  const invalid = await call("record_verification", { verifications: [verifications[0], {
    type: "PERSISTENCE", result: "PASSED", source: "AUTOMATED", evidenceRefs: ["review.md"],
    environment: { kind: "DESKTOP_BROWSER", details: "Simulation must stay simulation", simulated: true } }] });
  assert.equal(invalid.isError, true);
  assert.deepEqual(await readFile(path.join(projectRoot, ".co-creation", "workflow.json")), beforeInvalid);
  const blocked = await call("request_gate", { gateType: "GOAL_ACCEPTANCE", reason: "Missing functional evidence",
    pageRequest: { explicit: true, userMessage: "TEST ONLY" } });
  assert.equal(blocked.isError, true);
  await verify("PERSISTENCE");
  assert.equal((await state()).nextActions[0].gateType, "GOAL_ACCEPTANCE");
  const finalUrl = await requestTestGate("GOAL_ACCEPTANCE");
  const finalHtml = await (await fetch(finalUrl)).text();
  assert.match(finalHtml, /设计方案内部检查/);
  assert.equal((await state()).currentGoal.accepted, false);
  await submitTestDecision(finalUrl);
  const final = await state();
  assert.equal(final.currentGoal.accepted, true);
  assert.equal(final.currentGoal.demo.accepted, false);
  assert.equal(final.currentGoal.ui.designApproved, false);
  const audit = await call("get_decision_index", { view: "human_decisions" });
  assert.deepEqual(audit.structuredContent.data.recordsPage.items.map(item => item.record.gateType), ["GOAL_CONFIRMATION", "GOAL_ACCEPTANCE"]);
});
