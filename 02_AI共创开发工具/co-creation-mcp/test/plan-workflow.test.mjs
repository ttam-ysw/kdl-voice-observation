import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createRuntime } from "../src/server.mjs";
import { gatePolicyFor } from "../src/contracts.mjs";
import { summarizeWorkflowResult } from "../src/mcp-presenter.mjs";
import { renderWorkflowSummary } from "../scripts/render-workflow-summary.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";

async function fixture(t, level = 0) {
  const root = await mkdtemp(path.join(os.tmpdir(), "plan-workflow-"));
  let runtime = await createRuntime({ projectRoot: root, projectId: "plan-test", approvalKeyDirectory: path.join(root, "test-keys") });
  t.after(async () => { await runtime.close(); await rm(root, { recursive: true, force: true, maxRetries: 5 }); });
  await writeFile(path.join(root, "app.txt"), "Fictitious deliverable v1");
  await writeFile(path.join(root, "test.txt"), "Fictitious test evidence only");
  const input = { projectId: "plan-test", expectedRevision: 0, authorization: { userMessage: "TEST ONLY: build the complete synthetic feature" }, goal: {
    id: "T1", title: "Complete usable feature", scope: ["Design, implement, test and correct a synthetic feature"],
    outOfScope: ["No real data, no deployment"], acceptanceCriteria: ["The complete feature is verified"],
    uiAssessment: { level, rationale: "Synthetic test" }, verificationRequirements: [],
  } };
  const state = () => runtime.service.getWorkflowState({ projectId: "plan-test" });
  const call = async (method, args = {}) => runtime.service[method]({ projectId: "plan-test", goalId: "T1", expectedRevision: (await state()).revision, ...args });
  const define = () => runtime.service.defineGoal(input);
  const verify = async () => {
    const current = await state();
    return call("recordVerification", { verifications: current.currentGoal.verification.requirements.map(({ type }) => ({
      type, ...(type === "CUSTOM" ? { customType: "feature regression" } : {}), result: "PASSED", source: "AUTOMATED",
      environment: { kind: "DESKTOP_BROWSER", details: "Isolated synthetic fixture" }, evidenceRefs: ["test.txt"], dependencyRefs: ["app.txt"],
    })) });
  };
  const complete = () => call("recordProgress", { action: "COMPLETE", summary: "Synthetic feature verified", deliveryRefs: ["app.txt"] });
  const gate = () => call("requestGate", { gateType: "GOAL_ACCEPTANCE", reason: "Synthetic optional acceptance", pageRequest: { explicit: true, userMessage: "TEST ONLY: show final acceptance" } });
  return { root, input, state, call, define, verify, complete, gate, get runtime() { return runtime; }, async restart() {
    await runtime.close(); runtime = await createRuntime({ projectRoot: root, projectId: "plan-test", approvalKeyDirectory: path.join(root, "test-keys") });
  } };
}

for (const level of [0, 1, 2, 3]) test(`v4 UI${level}: zero fixed gates; technical delivery is not acceptance and next authorized goal can start`, async t => {
  const f = await fixture(t, level);
  const defined = await f.define();
  assert.equal(defined.state.currentGoal.stage, "IMPLEMENTING");
  assert.deepEqual(gatePolicyFor(defined.state.currentGoal).humanGates, []);
  assert.equal(defined.state.currentGoal.gatePolicyVersion, 4);
  assert.equal(defined.state.pendingGate, null);
  assert.equal(defined.state.blockers.length, 0);
  assert.ok(defined.state.derived.completionBlockers.length);
  await assert.rejects(f.complete(), { code: "VERIFICATION_INCOMPLETE" });
  await f.verify();
  const result = await f.complete();
  assert.equal(result.state.currentGoal.stage, "DELIVERED");
  assert.equal(result.state.currentGoal.acceptance, null);
  assert.deepEqual(result.state.currentGoal.humanDecisions, []);
  assert.equal(result.state.currentGoal.currentDemoId, null, "no artificial mock prerequisite");
  await f.call("defineGoal", { authorization: { userMessage: "TEST ONLY: implement the next complete feature" }, goal: { ...f.input.goal, id: "T2" } });
  const next = await f.state();
  assert.equal(next.goalHistory[0].stage, "DELIVERED");
  assert.equal(next.goalHistory[0].acceptance, null);
  assert.equal(next.currentGoal.id, "T2");
});

test("v4 missing authorization, failed batch, fake environment and stale revision cannot mutate", async t => {
  const f = await fixture(t);
  await assert.rejects(f.runtime.service.defineGoal({ ...f.input, authorization: undefined }), { code: "INVALID_ARGUMENT" });
  assert.equal((await f.state()).revision, 0);
  await f.define();
  const before = await readFile(f.runtime.store.stateFile);
  await assert.rejects(f.call("recordVerification", { verifications: [{ type: "CUSTOM", customType: "check", result: "PASSED", evidenceRefs: ["test.txt"] }] }), { code: "DEPENDENCY_EVIDENCE_REQUIRED" });
  await assert.rejects(f.call("recordVerification", { verification: { type: "IOS_REAL_DEVICE", result: "PASSED", environment: { kind: "BROWSER_EMULATION" }, evidenceRefs: ["test.txt"], dependencyRefs: ["app.txt"] } }), { code: "EVIDENCE_ENVIRONMENT_MISMATCH" });
  await assert.rejects(f.call("recordProgress", { expectedRevision: 0, summary: "stale write" }), { code: "REVISION_CONFLICT" });
  assert.deepEqual(await readFile(f.runtime.store.stateFile), before);
});

test("v4 optional acceptance never locks corrections; old page cannot accept revised files", async t => {
  const f = await fixture(t, 2); await f.define(); await f.verify(); await f.complete();
  await assert.rejects(f.call("requestGate", { gateType: "GOAL_ACCEPTANCE", reason: "No page authorization" }), { code: "USER_PAGE_REQUEST_REQUIRED" });
  const page = (await f.gate()).state.pendingGate;
  assert.equal((await f.state()).blockers.length, 0);
  await f.call("recordProgress", { action: "REVISE", summary: "User requests related layout adjustments" });
  const revised = await f.state();
  assert.equal(revised.currentGoal.id, "T1");
  assert.equal(revised.currentGoal.stage, "IMPLEMENTING");
  assert.equal(revised.pendingGate, null);
  assert.equal(revised.currentGoal.supersededGates[0].id, page.id);
  const stale = await fetch(page.url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "decision=ACCEPT" });
  assert.notEqual(stale.status, 200);
  await writeFile(path.join(f.root, "app.txt"), "Synthetic revised build");
  await assert.rejects(f.complete(), { code: "VERIFICATION_INCOMPLETE" });
  await f.verify(); await f.complete();
  const url = (await f.gate()).state.pendingGate.url;
  assert.equal((await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "decision=ACCEPT" })).status, 200);
  const accepted = await f.state(); assert.equal(accepted.currentGoal.stage, "ACCEPTED");
  assert.equal(accepted.currentGoal.humanDecisions.length, 1);
  await f.call("recordProgress", { action: "REVISE", summary: "Another authorized correction, same goal" });
  assert.equal((await f.state()).currentGoal.humanDecisions.length, 1);
  assert.equal((await f.state()).currentGoal.acceptance, null);
});

test("v4 changed evidence or dependency cannot pass completion or a pending acceptance", async t => {
  const f = await fixture(t); await f.define(); await f.verify();
  await writeFile(path.join(f.root, "test.txt"), "Changed evidence");
  await assert.rejects(f.complete(), { code: "STALE_VERIFICATION_ARTIFACT" });
  await f.verify(); await f.complete();
  const url = (await f.gate()).state.pendingGate.url;
  await writeFile(path.join(f.root, "app.txt"), "Unregistered changed deliverable");
  assert.notEqual((await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "decision=ACCEPT" })).status, 200);
  assert.equal((await f.state()).currentGoal.acceptance, null);
});

test("v4 project plan and logs survive restart; related authorized scope stays in same goal", async t => {
  const f = await fixture(t); await f.define();
  const plan = { objective: "Two complete usable outcomes", milestones: [
    { id: "T1", title: "Complete import workflow", completionCriteria: ["Parse, edit and validate"], dependsOn: [] },
    { id: "T2", title: "Complete export workflow", completionCriteria: ["Roundtrip files"], dependsOn: ["T1"] },
  ] };
  const oldContext = summarizeWorkflowResult(await f.state(), { detail: "full" }).contextHash;
  await f.call("recordProgress", { summary: "First meaningful checkpoint", completed: ["Parser"], inProgress: ["Editor"], issues: ["Missing fixture"], nextSteps: ["Complete the same feature"], projectPlan: plan });
  const result = summarizeWorkflowResult(await f.state(), { detail: "full" });
  assert.notEqual(result.contextHash, oldContext);
  assert.deepEqual(result.project.plan.milestones, [plan.milestones[0]]);
  assert.deepEqual((await f.state()).project.plan.milestones, plan.milestones);
  const brief = summarizeWorkflowResult(await f.state(), { knownContextHash: result.contextHash });
  assert.equal(brief.workflow.currentGoal.latestProgress.summary, "First meaningful checkpoint");
  await f.call("recordProgress", { action: "REVISE", summary: "Add related validation under the same outcome", scopeChange: {
    userMessage: "TEST ONLY: include validation in this complete feature", scope: ["Import and validation"], acceptanceCriteria: ["Both work"], verificationRequirements: ["PERSISTENCE"],
  } });
  const before = await readFile(f.runtime.store.stateFile); await f.restart();
  assert.deepEqual(await readFile(f.runtime.store.stateFile), before);
  const state = await f.state();
  assert.equal(state.currentGoal.id, "T1"); assert.equal(state.goalHistory.length, 0);
  assert.equal(state.currentGoal.definitionHistory.length, 1);
  const audited = await f.runtime.store.read();
  assert.equal(audited.events.find(item => item.eventType === "PROGRESS_CHECKPOINT").payload.projectPlan.milestones.length, 2);
  assert.equal(audited.events.find(item => item.eventType === "PROGRESS_REVISE").payload.scopeChange.userMessage, "TEST ONLY: include validation in this complete feature");
  assert.deepEqual(state.currentGoal.verification.requirements.map(x => x.type), ["CUSTOM", "PERSISTENCE"]);
  assert.match(renderWorkflowSummary(state), /Complete import workflow/);
  assert.match(renderWorkflowSummary(state), /Missing fixture/);
  const revision = state.revision;
  await assert.rejects(f.call("recordProgress", { summary: "Invalid plan", projectPlan: { ...plan, milestones: [{ ...plan.milestones[0], dependsOn: ["T2"] }] } }), { code: "INVALID_PLAN_DEPENDENCY" });
  assert.equal((await f.state()).revision, revision);
});

test("v4 pending optional page does not block the next already authorized delivery goal", async t => {
  const f = await fixture(t); await f.define(); await f.verify(); await f.complete(); await f.gate();
  await f.call("defineGoal", { goal: { ...f.input.goal, id: "T2" }, authorization: { userMessage: "TEST ONLY: build next authorized feature" } });
  const state = await f.state();
  assert.equal(state.currentGoal.id, "T2"); assert.equal(state.pendingGate, null);
  assert.equal(state.goalHistory[0].stage, "DELIVERED");
  assert.equal(state.goalHistory[0].acceptance, null);
  assert.equal(state.goalHistory[0].supersededGates.length, 1);
});

test("v4 design/prototype revisions never restore mandatory UI approval", async t => {
  const f = await fixture(t, 3); await f.define();
  await writeFile(path.join(f.root, "design.md"), "Synthetic design");
  await writeFile(path.join(f.root, "demo.html"), "<title>Synthetic mock</title>");
  await f.call("updateUiContext", { designProposalRef: "design.md" });
  const demo = { id: "d1", entryRef: "demo.html", sourceRefs: ["demo.html"], sourceRevision: "test", launchInstruction: "Open fixture", backendMode: "NONE", dataMode: "MOCK", realApiCalls: false, containsSecrets: false, usesRealClassroomData: false, requestsMicrophone: false, externalNetworkRequests: false, usesSharedFrontendCode: true, coveredStates: ["Test"], targetViewports: ["390x844"] };
  await f.call("registerFrontendDemo", { demo });
  await f.verify(); await f.complete(); await f.gate();
  await writeFile(path.join(f.root, "design.md"), "Synthetic changed direction");
  await f.call("updateUiContext", { designProposalRef: "design.md" });
  assert.equal((await f.state()).currentGoal.stage, "IMPLEMENTING");
  assert.equal((await f.state()).pendingGate, null);
  await f.call("registerFrontendDemo", { demo: { ...demo, id: "d2" } });
  for (const gateType of ["GOAL_CONFIRMATION", "DESIGN_SOURCE", "DESIGN_APPROVAL", "DESIGN_DIRECTION", "UI_DEMO_ACCEPTANCE", "BASELINE_PROMOTION"]) {
    await assert.rejects(f.call("requestGate", { gateType, reason: "No stage gates", pageRequest: { explicit: true, userMessage: "Synthetic request" } }), error => error.code === "GATE_BLOCKED" && error.details.blockers[0].code === "OPTIONAL_ACCEPTANCE_ONLY");
  }
  assert.equal((await f.state()).currentGoal.humanDecisions.length, 0);
});

test("bundled multi-project MCP exposes and executes v4 plan/log tools with short receipts", async t => {
  const f = await fixture(t, 1);
  const client = new Client({ name: "v4-bundle-test", version: "1" }, { capabilities: {} });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("../dist/server.mjs", import.meta.url)), "--multi-project", "--approval-key-dir", path.join(f.root, "bundle-test-keys")], stderr: "pipe" }));
  let revision = 0;
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: { projectRoot: f.root, projectId: "plan-test", goalId: "T1", expectedRevision: revision, ...args } });
    assert.equal(result.isError, undefined, JSON.stringify(result));
    revision = result.structuredContent.revision;
    return result.structuredContent.data;
  };
  const defined = await call("define_goal", { goal: f.input.goal, authorization: f.input.authorization });
  assert.equal(defined.workflow.currentGoal.gatePolicy.version, 4);
  assert.equal(defined.workflow.currentGoal.stage, "IMPLEMENTING");
  await call("record_progress", { summary: "Planning a complete feature", projectPlan: { objective: "Complete usable feature", milestones: [{ id: "T1", title: "Complete feature", completionCriteria: ["Works end to end"] }] }, inProgress: ["Design, implement and test within one goal"] });
  const full = await call("get_workflow_state", { detail: "full" });
  assert.equal(full.project.plan.milestones[0].id, "T1");
  const verifications = full.workflow.currentGoal.verification.requirements.map(({ type }) => ({ type, result: "PASSED", source: "AUTOMATED", environment: { kind: "DESKTOP_BROWSER", details: "Synthetic evidence" }, evidenceRefs: ["test.txt"], dependencyRefs: ["app.txt"] }));
  await call("record_verification", { verifications });
  const done = await call("record_progress", { action: "COMPLETE", summary: "Verified synthetic delivery", deliveryRefs: ["app.txt"], completed: ["Complete feature"], nextSteps: ["Preview or modify at any time"] });
  assert.equal(done.workflow.currentGoal.stage, "DELIVERED");
  assert.equal(done.workflow.currentGoal.accepted, false);
  assert.equal(done.workflow.currentGoal.scope, undefined);
  assert.equal(done.workflow.currentGoal.latestProgress.summary, "Verified synthetic delivery");
});
