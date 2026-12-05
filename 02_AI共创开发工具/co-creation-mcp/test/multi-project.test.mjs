import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, readFile, writeFile, copyFile, rm, realpath, symlink } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createRuntime, parseArguments } from "../src/server.mjs";
import { WorkflowStore } from "../src/store.mjs";
import { workflowContextHash } from "../src/mcp-presenter.mjs";
import { projectIdForRoot } from "../src/project-router.mjs";
import { stateDirectoryForRoot } from "../src/project-location.mjs";
import { routeMode } from "../scripts/mode-router.mjs";
import { seedLegacyDraft } from "./legacy-fixture.mjs";

const pluginRoot = fileURLToPath(new URL("../", import.meta.url));
const goal = { id: "TASK1", title: "Isolated fictitious project goal", scope: ["Test project isolation"],
  outOfScope: ["No actual user data"], acceptanceCriteria: ["Independent state"], uiAssessment: { level: 0, rationale: "No UI" } };

async function temp(t, cleanup = true) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "co-creation-multi-")));
  if (cleanup) t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test("portable bundled STDIO isolates same-named Chinese projects, gates and restart", async t => {
  const root = await temp(t, false);
  const install = path.join(root, "detached-plugin");
  await mkdir(path.join(install, "dist"), { recursive: true });
  await copyFile(path.join(pluginRoot, "dist/server.mjs"), path.join(install, "dist/server.mjs"));
  // Only the artifact is copied: no repository modules or node_modules nearby.
  const a = path.join(root, "A", "中文项目"); const b = path.join(root, "B", "中文项目");
  await Promise.all([mkdir(a, { recursive: true }), mkdir(b, { recursive: true })]);
  let client;
  async function connect() {
    client = new Client({ name: "detached-isolation-test", version: "1" }, { capabilities: {} });
    await client.connect(new StdioClientTransport({ command: process.execPath,
      args: ["dist/server.mjs", "--multi-project", "--approval-key-dir", path.join(root, "keys")], cwd: install, stderr: "pipe" }));
  }
  await connect(); t.after(async () => { await client.close(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const catalog = await client.listTools();
  assert.equal(catalog.tools.length, 14);
  for (const tool of catalog.tools) assert.ok(tool.inputSchema.required.includes("projectRoot"));
  const call = async (name, args) => client.callTool({ name, arguments: args });
  assert.equal((await call("get_workflow_state", {})).isError, true);
  assert.equal((await call("get_workflow_state", { projectRoot: install })).isError, true);
  const initial = await Promise.all([a, b].map(projectRoot => call("get_workflow_state", { projectRoot, detail: "full" })));
  for (const result of initial) assert.equal(result.isError, undefined);
  const ids = initial.map(result => result.structuredContent.data.project.id);
  assert.notEqual(ids[0], ids[1]);
  for (const directory of [a, b]) {
    assert.equal(await stateDirectoryForRoot(directory), "共创");
    assert.ok(await readFile(path.join(directory, "共创/workflow.json")));
    await assert.rejects(readFile(path.join(directory, ".co-creation/workflow.json")), { code: "ENOENT" });
  }
  const wrong = await call("define_goal", { projectRoot: b, projectId: ids[0], expectedRevision: 0, goal });
  assert.equal(wrong.structuredContent.blockers[0].code, "PROJECT_MISMATCH");
  for (const [i, projectRoot] of [a, b].entries()) {
    await seedLegacyDraft(projectRoot, ids[i], goal, "共创");
    const result = await call("define_goal", { projectRoot, projectId: ids[i], expectedRevision: 0, goal });
    assert.equal(result.isError, undefined);
    assert.equal(result.structuredContent.data.project.root, projectRoot);
    assert.equal(result.structuredContent.revision, 1);
  }
  const page = { gateType: "GOAL_CONFIRMATION", goalId: "TASK1", expectedRevision: 1,
    reason: "Fictitious isolation test", pageRequest: { explicit: true, userMessage: "TEST ONLY: create fixture page" } };
  const gates = await Promise.all([a, b].map((projectRoot, i) => call("request_gate", { ...page, projectRoot, projectId: ids[i] })));
  const urls = gates.map(result => result.structuredContent.data.workflow.pendingGate.url);
  assert.notEqual(new URL(urls[0]).origin, new URL(urls[1]).origin);
  const beforeB = await readFile(path.join(b, "共创/workflow.json"));
  const crossUrl = new URL(new URL(urls[0]).pathname, urls[1]);
  assert.equal((await fetch(crossUrl)).status, 404);
  const submitted = await fetch(urls[0], { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "decision=ACCEPT" });
  assert.equal(submitted.status, 200);
  assert.deepEqual(await readFile(path.join(b, "共创/workflow.json")), beforeB);
  const ready = await call("get_workflow_state", { projectRoot: a, detail: "full" });
  assert.equal(ready.structuredContent.data.workflow.currentGoal.stage, "IMPLEMENTING");
  const cached = await call("get_workflow_state", { projectRoot: b, detail: "full", knownContextHash: ready.structuredContent.data.contextHash });
  assert.equal(cached.structuredContent.data.contextUnchanged, false);
  const beforeA = await readFile(path.join(a, "共创/workflow.json"));
  await client.close(); await connect();
  const resumed = await call("get_workflow_state", { projectRoot: a });
  assert.equal(resumed.structuredContent.data.workflow.currentGoal.stage, "IMPLEMENTING");
  assert.deepEqual(await readFile(path.join(a, "共创/workflow.json")), beforeA);
  const pending = await call("get_workflow_state", { projectRoot: b });
  assert.equal(pending.structuredContent.data.workflow.pendingGate.type, "GOAL_CONFIRMATION");
  assert.deepEqual(await readFile(path.join(b, "共创/workflow.json")), beforeB);
});

test("legacy identities and workflow bytes are preserved; copied roots and ambiguous folders are rejected", async t => {
  const root = await temp(t);
  const original = path.join(root, "legacy"); await mkdir(original);
  const store = new WorkflowStore({ projectRoot: original, projectId: "existing-project-id" });
  await store.read();
  const before = await readFile(store.stateFile);
  const runtime = await createRuntime({ multiProject: true, approvalKeyDirectory: path.join(root, "keys") });
  t.after(() => runtime.close());
  const state = await runtime.router.getWorkflowState({ projectRoot: original });
  assert.equal(state.project.id, "existing-project-id");
  assert.deepEqual(await readFile(store.stateFile), before);
  await assert.rejects(readFile(path.join(original, "共创/workflow.json")), { code: "ENOENT" });
  const copied = path.join(root, "copied"); await mkdir(path.join(copied, ".co-creation"), { recursive: true });
  await copyFile(store.stateFile, path.join(copied, ".co-creation/workflow.json"));
  await assert.rejects(runtime.router.getWorkflowState({ projectRoot: copied }), { code: "PROJECT_ROOT_MISMATCH" });
  await mkdir(path.join(original, "共创"));
  await assert.rejects(runtime.router.getWorkflowState({ projectRoot: original }), { code: "AMBIGUOUS_STATE_DIRECTORY" });
  assert.deepEqual(await readFile(store.stateFile), before);
});

test("missing/wrong identity and redirected workflow paths cannot initialize another project", async t => {
  const root = await temp(t); const target = path.join(root, "target"); await mkdir(target);
  const runtime = await createRuntime({ multiProject: true, approvalKeyDirectory: path.join(root, "keys") });
  t.after(() => runtime.close());
  await assert.rejects(runtime.router.getWorkflowState({}), { code: "PROJECT_ROOT_REQUIRED" });
  await assert.rejects(runtime.router.getWorkflowState({ projectRoot: target, projectId: "wrong" }), { code: "PROJECT_MISMATCH" });
  await assert.rejects(readFile(path.join(target, "共创/workflow.json")), { code: "ENOENT" });
  const elsewhere = path.join(root, "elsewhere"); await mkdir(elsewhere);
  await symlink(elsewhere, path.join(target, "共创"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(runtime.router.getWorkflowState({ projectRoot: target }), { code: "STATE_PATH_REDIRECTED" });
  await assert.rejects(readFile(path.join(elsewhere, "workflow.json")), { code: "ENOENT" });
});

test("explicit mode uses new local folder and never imports another project's legacy session", async t => {
  const root = await temp(t);
  const options = { dataRoot: path.join(root, "data"), legacyDataRoot: path.join(root, "old") };
  await mkdir(path.join(root, "共创")); await writeFile(path.join(root, "共创/workflow.json"), JSON.stringify({ currentGoal: { id: "TASK1" } }));
  assert.ok((await routeMode({ cwd: root, session_id: "new", prompt: "继续" }, options)).hookSpecificOutput);
  const other = path.join(root, "other"); await mkdir(other);
  await mkdir(path.join(options.legacyDataRoot, "sessions"), { recursive: true });
  for (const legacy of [{ mode: "co-create" }, { mode: "co-create", cwd: root }]) {
    await writeFile(path.join(options.legacyDataRoot, "sessions/test.json"), JSON.stringify(legacy));
    assert.equal((await routeMode({ cwd: other, session_id: "test", prompt: "继续" }, options)).hookSpecificOutput, undefined);
  }
});

test("context cache includes root even when legacy project ids collide", () => {
  const a = { project: { id: "same-id", root: "A" }, currentGoal: null };
  const b = { ...a, project: { ...a.project, root: "B" } };
  assert.notEqual(workflowContextHash(a), workflowContextHash(b));
  assert.notEqual(projectIdForRoot(path.resolve("A/中文项目")), projectIdForRoot(path.resolve("B/中文项目")));
  assert.equal(parseArguments(["--multi-project"]).multiProject, true);
  assert.throws(() => parseArguments(["--multi-project", "--project-root", path.resolve("A")]));
});
