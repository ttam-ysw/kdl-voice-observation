import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// Development-side check: execute the installed descriptor, never a source fallback.
const [installedRoot, existingProject] = process.argv.slice(2);
assert.ok(path.isAbsolute(installedRoot));
assert.ok(path.isAbsolute(existingProject));
const descriptor = JSON.parse(await readFile(path.join(installedRoot, ".mcp.json"), "utf8")).mcpServers["co-creation-workflow"];
assert.deepEqual(descriptor.args, ["dist/server.mjs", "--multi-project"]);
const existingRecords = [];
for (const directory of [".co-creation", "共创"]) {
  for (const filename of ["workflow.json", "workflow.json.bak"]) {
    const location = path.join(existingProject, directory, filename);
    try { existingRecords.push({ location, bytes: await readFile(location) }); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
}
const primary = existingRecords.find(item => path.basename(item.location) === "workflow.json");
assert.ok(primary, "Pass an existing project with saved workflow state; this verification must not initialize it.");
const before = primary.bytes;
const savedProject = JSON.parse(before);
const unchanged = async () => {
  for (const item of existingRecords) assert.deepEqual(await readFile(item.location), item.bytes);
};
function assertWorkingRead(data) {
  assert.equal(typeof data.contextComplete, "boolean");
  assert.ok(Array.isArray(data.pendingReads));
  assert.equal(data.contextComplete, data.pendingReads.length === 0);
  const forbidden = new Set(["goalHistory", "humanDecisions", "humanGateDecisions", "definitionHistory", "progressLog", "signature", "history"]);
  const inspect = value => {
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      assert.equal(forbidden.has(key), false, `Working context must omit historical body: ${key}`);
      inspect(child);
    }
  };
  inspect(data);
}
const temporary = await mkdtemp(path.join(os.tmpdir(), "installed-project-isolation-"));
const restoreTarget = `${temporary}-restored`;
const client = new Client({ name: "installed-project-isolation-check", version: "1" }, { capabilities: {} });
try {
  await client.connect(new StdioClientTransport({ command: descriptor.command,
    args: [...descriptor.args, "--approval-key-dir", path.join(temporary, "test-only-keys")],
    cwd: path.resolve(installedRoot, descriptor.cwd), stderr: "pipe" }));
  const tools = await client.listTools();
  assert.equal(tools.tools.length, 14);
  for (const name of ["record_git_version", "record_decision", "get_decision_index", "record_version_snapshot", "get_version_snapshots", "restore_version_snapshot"]) {
    assert.ok(tools.tools.some(tool => tool.name === name), `Missing installed traceability tool: ${name}`);
  }
  assert.ok(tools.tools.every(tool => tool.inputSchema.required.includes("projectRoot")));
  const fresh = await client.callTool({ name: "get_workflow_state", arguments: { projectRoot: temporary } });
  assert.equal(fresh.isError, undefined);
  assert.equal(fresh.structuredContent.data.workflow.currentGoal, null);
  assert.ok(await readFile(path.join(temporary, "共创/workflow.json")));
  const legacy = await client.callTool({ name: "get_workflow_state", arguments: { projectRoot: existingProject } });
  assert.equal(legacy.isError, undefined);
  assert.equal(legacy.structuredContent.data.project.id, savedProject.project.id);
  const existingRead = async (name, input = {}) => {
    assert.ok(["get_workflow_state", "get_decision_index"].includes(name));
    assert.equal(input.projectRoot ?? existingProject, existingProject);
    assert.equal(input.projectId ?? savedProject.project.id, savedProject.project.id);
    const result = await client.callTool({ name, arguments: {
      projectRoot: existingProject, projectId: savedProject.project.id, ...input,
    } });
    assert.equal(result.isError, undefined, "Existing-project read must succeed without changing its records.");
    assert.equal(result.structuredContent.revision, savedProject.revision);
    await unchanged();
    return result.structuredContent.data;
  };
  for (const detail of ["working", "full"]) {
    const data = await existingRead("get_workflow_state", { detail });
    assertWorkingRead(data);
    assert.equal(data.workflow.currentGoal?.id ?? null, savedProject.currentGoal?.id ?? null);
  }
  // Query an actual saved historical decision without printing its content or signature.
  const historicalGoal = [...(savedProject.goalHistory ?? []), savedProject.currentGoal]
    .find(goal => goal?.humanDecisions?.length);
  if (historicalGoal) {
    const history = await existingRead("get_decision_index", {
      view: "human_decisions", goalId: historicalGoal.id, limit: 1, maxChars: 64000,
    });
    assert.equal(history.recordsPage.total, historicalGoal.humanDecisions.length);
    assert.equal(history.recordsPage.items.length, 1);
    const entry = history.recordsPage.items[0];
    let restoredRecord = entry.record;
    if (entry.recordRef) {
      let nextRead = entry.recordRef.readRequest;
      let serialized = "";
      while (nextRead) {
        const chunk = (await existingRead(nextRead.tool, nextRead.arguments)).recordContent;
        assert.equal(chunk.offset, serialized.length);
        assert.equal(chunk.sha256, entry.recordRef.sha256);
        serialized += chunk.content;
        nextRead = chunk.nextRead;
      }
      assert.equal(createHash("sha256").update(serialized).digest("hex"), entry.recordRef.sha256);
      restoredRecord = JSON.parse(serialized);
    }
    assert.deepEqual(restoredRecord, historicalGoal.humanDecisions[0], "History reads must retain the exact saved signed record.");
  }
  await unchanged();
  const reread = await client.callTool({ name: "get_workflow_state", arguments: { projectRoot: temporary } });
  assert.equal(reread.structuredContent.data.workflow.currentGoal, null);
  let revision = 0;
  const projectId = fresh.structuredContent.data.project.id;
  const call = async (name, input) => {
    const result = await client.callTool({ name, arguments: { projectRoot: temporary, projectId, expectedRevision: revision, goalId: "T_INSTALLED", ...input } });
    assert.equal(result.isError, undefined, JSON.stringify(result.structuredContent));
    revision = result.structuredContent.revision;
    return result.structuredContent.data;
  };
  await writeFile(path.join(temporary, "fixture.txt"), "Synthetic installed-plugin test only");
  await writeFile(path.join(temporary, "source.mjs"), "export const syntheticVersion = 1;\n");
  await writeFile(path.join(temporary, "design.md"), "Synthetic design only\n");
  const defined = await call("define_goal", { authorization: { userMessage: "TEST ONLY: implement the isolated fictitious outcome" }, goal: {
    id: "T_INSTALLED", title: "Complete synthetic outcome", scope: ["Test plugin behavior only"], outOfScope: ["No real project changes"],
    acceptanceCriteria: ["Plan and logs persist without fixed gates"], uiAssessment: { level: 0, rationale: "No UI" },
  } });
  assert.equal(defined.workflow.currentGoal.stage, "IMPLEMENTING");
  assert.deepEqual(defined.workflow.currentGoal.gatePolicy.humanGates, []);
  await call("record_progress", { summary: "Test progress", projectPlan: { objective: "Complete outcome", milestones: [{ id: "T_INSTALLED", title: "Whole feature", completionCriteria: ["Verified"] }] }, completed: ["Synthetic implementation"] });
  await call("record_verification", { verification: { type: "CUSTOM", customType: "synthetic-check", result: "PASSED", source: "AUTOMATED", environment: { kind: "OTHER", details: "Synthetic test fixture" }, evidenceRefs: ["fixture.txt"], dependencyRefs: ["fixture.txt"] } });
  const complete = await call("record_progress", { action: "COMPLETE", summary: "Synthetic technical delivery", deliveryRefs: ["fixture.txt"] });
  assert.equal(complete.workflow.currentGoal.stage, "DELIVERED");
  assert.equal(complete.workflow.currentGoal.accepted, false);
  const first = await call("record_decision", { id: "D_INSTALLED_1", kind: "USER_DECISION",
    summary: "Preserve synthetic design", userMessage: "  TEST ONLY: preserve the original synthetic design.\n",
    source: { type: "USER_MESSAGE", ref: "synthetic-installation-test:user-message-1" }, scope: { type: "PROJECT" }, artifactRefs: ["design.md"] });
  assert.equal(first.decision.isHumanAcceptance, false);
  assert.equal(first.decision.userMessage, "  TEST ONLY: preserve the original synthetic design.\n");
  await call("record_decision", { id: "D_INSTALLED_2", kind: "USER_DECISION",
    summary: "Change synthetic design rule", userMessage: "TEST ONLY: supersede the previous synthetic rule.",
    source: { type: "USER_MESSAGE", ref: "synthetic-installation-test:user-message-2" }, scope: { type: "PROJECT" }, supersedes: ["D_INSTALLED_1"] });
  await call("record_decision", { id: "P_INSTALLED_1", kind: "AI_PROPOSAL",
    summary: "Synthetic proposal only", userMessage: "TEST ONLY: AI proposal, not authorization.",
    source: { type: "AI_PROPOSAL", ref: "synthetic-installation-test:assistant-message-1" }, scope: { type: "PROJECT" } });
  const decisions = await call("get_decision_index", {});
  assert.equal(decisions.recordsPage.view, "effective");
  assert.deepEqual(decisions.recordsPage.items.map(item => item.record.id), ["D_INSTALLED_2"]);
  assert.equal(decisions.recordsPage.complete, true);
  assert.equal("decisionIndex" in decisions, false);
  assert.equal("markdown" in decisions, false);
  assert.equal("links" in decisions, false);
  assert.equal(decisions.workflow.currentGoal.stage, "DELIVERED");
  assert.equal(decisions.workflow.currentGoal.accepted, false);
  const history = await call("get_decision_index", { view: "decisions", limit: 2 });
  assert.equal(history.recordsPage.total, 3);
  assert.equal(history.recordsPage.items.length, 2);
  assert.equal(history.recordsPage.complete, false);
  assert.equal(history.recordsPage.items[0].record.userMessage, first.decision.userMessage);
  assert.equal(history.recordsPage.items[0].record.status, "SUPERSEDED");
  assert.deepEqual(history.recordsPage.items[0].record.supersededBy, ["D_INSTALLED_2"]);
  const remaining = await call(history.recordsPage.nextRead.tool, history.recordsPage.nextRead.arguments);
  assert.equal(remaining.recordsPage.complete, true);
  assert.equal(remaining.recordsPage.items[0].record.kind, "AI_PROPOSAL");
  assert.equal(remaining.recordsPage.items[0].record.isHumanAcceptance, false);
  const exported = await call("get_decision_index", { view: "decisions", format: "markdown", validateLinks: true });
  assert.equal(exported.links.valid, true);
  assert.equal(typeof exported.markdown, "string");
  assert.match(exported.markdown, /D_INSTALLED_1/);
  let workingContextHash;
  for (const detail of ["working", "full"]) {
    const data = await call("get_workflow_state", { detail });
    assertWorkingRead(data);
    assert.equal(data.contextComplete, true);
    assert.deepEqual(data.recordIndex.effective.map(record => record.id), ["D_INSTALLED_2"]);
    assert.equal(data.workflow.currentGoal.authorization.userMessage, "TEST ONLY: implement the isolated fictitious outcome");
    if (workingContextHash) assert.equal(data.contextHash, workingContextHash);
    workingContextHash = data.contextHash;
  }
  const deferred = await call("get_workflow_state", { detail: "working", maxChars: 1000 });
  assertWorkingRead(deferred);
  assert.equal(deferred.contextComplete, false);
  assert.equal(deferred.reusableContextHash, null);
  assert.ok(deferred.pendingReads.length > 0);
  const deferredRead = deferred.pendingReads[0];
  assert.equal(deferredRead.arguments.projectRoot, temporary);
  const deferredResult = await call(deferredRead.tool, deferredRead.arguments);
  assert.ok(deferredResult.recordsPage || deferredResult.recordContent);
  const cached = await call("get_workflow_state", { detail: "working", knownContextHash: workingContextHash });
  assert.equal(cached.contextUnchanged, true);
  assert.equal(cached.contextComplete, true);
  const snapshot = await call("record_version_snapshot", { label: "Synthetic installed version",
    sourceRefs: ["source.mjs"], designRefs: ["design.md"], evidenceRefs: ["fixture.txt"] });
  assert.equal(snapshot.versionSnapshot.coverage, "SELECTED_FILES_ONLY");
  assert.equal(snapshot.versionSnapshot.recoverability, "SELECTED_FILES_RECOVERABLE");
  const versionId = snapshot.versionSnapshot.id;
  const versions = await call("get_version_snapshots", { snapshotId: versionId });
  assert.equal(versions.versionSnapshots.length, 1);
  assert.equal(versions.versionSnapshots[0].integrity.status, "VERIFIED");
  await writeFile(path.join(temporary, "source.mjs"), "export const syntheticVersion = 2;\n");
  const restored = await call("restore_version_snapshot", { snapshotId: versionId, targetDirectory: restoreTarget });
  assert.equal(restored.workflow.currentGoal.accepted, false);
  assert.equal(await readFile(path.join(restoreTarget, "source.mjs"), "utf8"), "export const syntheticVersion = 1;\n");
  assert.equal(await readFile(path.join(temporary, "source.mjs"), "utf8"), "export const syntheticVersion = 2;\n");
  const rejected = await client.callTool({ name: "restore_version_snapshot", arguments: {
    projectRoot: temporary, projectId, snapshotId: versionId, targetDirectory: restoreTarget } });
  assert.equal(rejected.isError, true, "Restoring over an existing directory must fail.");
  await unchanged();
  console.log(JSON.stringify({ installedDescriptor: true, requiredProjectRootTools: tools.tools.length,
    newProjectFolder: "共创", existingProjectBytesUnchanged: true, noCrossProjectGoal: true, planWorkflowV4: true,
    technicalDeliveryNotAcceptance: true, decisionSupersessionAndAiIsolation: true,
    boundedWorkingContextAndFullAlias: true, explicitPagedHistory: true, pendingReadContract: true,
    savedHumanDecisionPreserved: historicalGoal ? true : "NO_SAVED_HUMAN_DECISION",
    selectedFilesVerifiedAndRestored: true, sourceWorkingTreePreserved: true, restoreOverwriteRejected: true }));
} finally {
  await client.close();
  assert.ok(path.isAbsolute(temporary) && path.basename(temporary).startsWith("installed-project-isolation-"));
  assert.ok(path.isAbsolute(restoreTarget) && path.dirname(restoreTarget) === path.dirname(temporary) && restoreTarget === `${temporary}-restored`);
  await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  await rm(restoreTarget, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
