import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { explicitMode, routeMode } from "../scripts/mode-router.mjs";
import { renderWorkflowSummary } from "../scripts/render-workflow-summary.mjs";

test("mode commands exclude plugin management, quotations, questions and ordinary maintenance", () => {
  for (const prompt of ["关闭共创模式这个插件", "请关闭共创模式插件", "整合两个工具，然后关闭共创模式这个插件", "开启共创模式可以吗？", "> 退出共创模式", "```\n退出共创模式\n```", "不要退出共创模式", "继续", "这个任务不进入共创", "我之前说过退出共创模式"]) assert.equal(explicitMode(prompt), null, prompt);
  assert.equal(explicitMode("请开启共创模式，先看目标"), "co-create");
  assert.equal(explicitMode("退出共创模式"), "autonomous");
  assert.equal(explicitMode("切换到自主模式"), "autonomous");
  assert.equal(explicitMode("enable co-creation mode"), "co-create");
});

test("mode state is project/session isolated, short and quiet on continuation", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "merged-mode-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const options = { dataRoot: path.join(root, "data") };
  const event = { session_id: "a/../b", cwd: root, prompt: "开启共创模式" };
  const first = await routeMode(event, options);
  assert.ok(first.hookSpecificOutput.additionalContext.length < 450);
  assert.equal((await routeMode({ ...event, prompt: "继续" }, options)).hookSpecificOutput, undefined);
  assert.equal((await routeMode({ ...event, cwd: path.join(root, "other"), prompt: "状态如何" }, options)).hookSpecificOutput, undefined);
  assert.match((await routeMode({ ...event, prompt: "退出共创模式" }, options)).hookSpecificOutput.additionalContext, /自主模式/);
  assert.equal((await routeMode({ ...event, prompt: "继续" }, options)).hookSpecificOutput, undefined);
});

test("active workflow activates unified guidance once without changing workflow or legacy state", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "merged-existing-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, ".co-creation"));
  const file = path.join(root, ".co-creation", "workflow.json");
  const bytes = JSON.stringify({ currentGoal: { id: "M021" }, revision: 604 });
  await writeFile(file, bytes);
  const event = { session_id: "fresh", cwd: root, prompt: "继续" };
  assert.ok((await routeMode(event, { dataRoot: path.join(root, "data") })).hookSpecificOutput);
  assert.equal(await readFile(file, "utf8"), bytes);
});

test("read-only legacy mode import preserves old data", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "merged-legacy-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const legacyDataRoot = path.join(root, "old");
  await mkdir(path.join(legacyDataRoot, "sessions"), { recursive: true });
  const file = path.join(legacyDataRoot, "sessions", "existing.json");
  const bytes = '\uFEFF' + JSON.stringify({ mode: "co-create", cwd: root });
  await writeFile(file, bytes);
  assert.ok((await routeMode({ session_id: "existing", cwd: root, prompt: "继续" }, { dataRoot: path.join(root, "new"), legacyDataRoot })).hookSpecificOutput);
  assert.equal(await readFile(file, "utf8"), bytes);
});

test("derived summary never calls an unaccepted result accepted", () => {
  const state = { revision: 1, project: { id: "test" }, currentGoal: { id: "M1", title: "sample", stage: "IMPLEMENTING", iteration: 1, uiImpactLevel: 2, gatePolicyVersion: 3 } };
  const before = JSON.stringify(state);
  assert.match(renderWorkflowSummary(state), /最终验收: 尚未接受/);
  assert.match(renderWorkflowSummary(state), /DESIGN_DIRECTION/);
  assert.equal(JSON.stringify(state), before);
});
