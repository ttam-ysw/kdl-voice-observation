import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { seedLegacyDraft } from "./legacy-fixture.mjs";

test("real STDIO UI2 prototype gate renders and signs only three fictitious decisions across restart", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ui2-direction-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [name, content] of [["design.md", "Synthetic design only"], ["evidence.md", "Synthetic gate validation only"], ["demo.html", "<!doctype html><title>Synthetic prototype</title>"]]) await writeFile(path.join(root, name), content);
  let client;
  async function connect() {
    client = new Client({ name: "synthetic-ui2", version: "1" }, { capabilities: {} });
    await client.connect(new StdioClientTransport({ command: process.execPath,
      args: [fileURLToPath(new URL("../src/server.mjs", import.meta.url)), "--project-root", root, "--project-id", "ui2-test", "--approval-key-dir", path.join(root, "synthetic-keys")], stderr: "pipe" }));
  }
  await seedLegacyDraft(root, "ui2-test", { id: "T_UI2", title: "Saved synthetic UI2", scope: ["Test"], acceptanceCriteria: ["Test"], uiAssessment: { level: 2, rationale: "Test" } });
  await connect();
  t.after(() => client.close());
  let revision = 0;
  async function call(name, input = {}) {
    const result = await client.callTool({ name, arguments: { projectId: "ui2-test", goalId: "T_UI2", expectedRevision: revision, ...input } });
    assert.equal(result.isError, undefined, JSON.stringify(result.structuredContent));
    revision = result.structuredContent.revision;
    return result.structuredContent.data;
  }
  async function acceptTestGate(gateType) {
    const data = await call("request_gate", { gateType, reason: "Synthetic project integration test", pageRequest: { explicit: true, userMessage: "TEST ONLY: show this synthetic gate" } });
    const url = data.workflow.pendingGate.url;
    const html = await (await fetch(url)).text();
    if (gateType === "DESIGN_DIRECTION") {
      assert.match(html, /设计方向与原型确认/);
      assert.match(html, /Synthetic|demo.html/);
    }
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "decision=ACCEPT" });
    assert.equal(response.status, 200);
    return call("get_workflow_state", { detail: "full" });
  }
  await call("define_goal", { goal: { id: "T_UI2", title: "Synthetic UI2 direction", scope: ["Prototype test only"], outOfScope: ["No real product or classroom"], acceptanceCriteria: ["Gate contract works"], uiAssessment: { level: 2, rationale: "New synthetic page" } } });
  await acceptTestGate("GOAL_CONFIRMATION");
  await call("update_ui_context", { designProposalRef: "design.md" });
  const demo = { id: "demo-1", entryRef: "demo.html", sourceRefs: ["demo.html"], sourceRevision: "synthetic-1", launchInstruction: "Open synthetic file", backendMode: "NONE", dataMode: "MOCK", realApiCalls: false, containsSecrets: false, usesRealClassroomData: false, requestsMicrophone: false, externalNetworkRequests: false, usesSharedFrontendCode: true, coveredStates: ["synthetic"], targetViewports: ["390x844"] };
  await call("register_frontend_demo", { demo });
  let current = await call("get_workflow_state", { detail: "full" });
  const checks = current.workflow.currentGoal.verification.requirements.map(({ type }) => ({ type, result: "PASSED", source: "AUTOMATED", environment: { kind: "DESKTOP_BROWSER", details: "Only synthetic fixture evidence" }, evidenceRefs: ["evidence.md"] }));
  await call("record_verification", { verifications: checks });
  current = await call("get_workflow_state", { detail: "full" });
  assert.equal(current.workflow.pendingGate, null);
  assert.equal(current.workflow.nextActions[0].gateType, "DESIGN_DIRECTION");
  const snapshot = await readFile(path.join(root, ".co-creation", "workflow.json"));
  await client.close();
  await connect();
  await call("get_workflow_state", { detail: "full" });
  assert.deepEqual(await readFile(path.join(root, ".co-creation", "workflow.json")), snapshot);
  await acceptTestGate("DESIGN_DIRECTION");
  await call("register_frontend_demo", { demo: { ...demo, id: "demo-2", sourceRevision: "synthetic-2" } });
  await call("record_verification", { verifications: checks });
  const final = await acceptTestGate("GOAL_ACCEPTANCE");
  assert.equal(final.workflow.currentGoal.accepted, true);
  assert.equal(final.workflow.currentGoal.demo.accepted, false);
  const audit = await call("get_decision_index", { view: "human_decisions" });
  assert.deepEqual(audit.recordsPage.items.map(item => item.record.gateType), ["GOAL_CONFIRMATION", "DESIGN_DIRECTION", "GOAL_ACCEPTANCE"]);
});
