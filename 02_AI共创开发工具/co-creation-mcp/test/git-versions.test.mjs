import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const exec = promisify(execFile);
const install = process.env.CO_CREATION_TEST_PLUGIN_PATH ?? fileURLToPath(new URL("../", import.meta.url));

async function fixture(t) {
  const temp = await mkdtemp(path.join(os.tmpdir(), "co-creation-git-"));
  const root = path.join(temp, "project");
  await mkdir(root);
  const descriptor = JSON.parse(await readFile(path.join(install, ".mcp.json"), "utf8")).mcpServers["co-creation-workflow"];
  const client = new Client({ name: "git-version-test", version: "1" });
  t.after(async () => { await client.close(); await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  await client.connect(new StdioClientTransport({ command: descriptor.command, cwd: path.resolve(install, descriptor.cwd),
    args: [...descriptor.args, "--approval-key-dir", path.join(temp, "test-only-keys")], stderr: "pipe" }));
  const git = async (...args) => (await exec("git", ["-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgSign=false", "-c", "core.autocrlf=false", "-c", "core.hooksPath=" + path.join(temp, "no-hooks"), ...args],
    { windowsHide: true, encoding: "utf8" })).stdout.trim();
  const inProject = async (projectRoot) => {
    const initial = await client.callTool({ name: "get_workflow_state", arguments: { projectRoot } });
    assert.equal(initial.isError, undefined);
    const projectId = initial.structuredContent.data.project.id;
    let revision = initial.structuredContent.revision;
    const send = (name, args) => client.callTool({ name, arguments: { projectRoot, projectId, ...args } });
    const ok = async (name, args = {}) => {
      const result = await send(name, args);
      assert.notEqual(result.isError, true, JSON.stringify(result.structuredContent));
      revision = result.structuredContent.revision;
      return result.structuredContent.data;
    };
    return { ok, send, revision: () => revision,
      log: async (args) => (await ok("record_git_version", { expectedRevision: revision, goalId: null, ...args })).gitVersion };
  };
  return { root, git, inProject, project: await inProject(root) };
}

test("packaged workflow saves baseline, finds two tested commits, retries logging and reverts just the button", async t => {
  const { root, git, project } = await fixture(t);
  await git("init", "-q");
  const button = path.join(root, "button.txt");
  const captions = path.join(root, "captions.txt");
  await writeFile(button, "32px\n");
  await writeFile(captions, "single line\n");
  await writeFile(path.join(root, ".gitignore"), "共创/\n.co-creation/\n.env\n");
  await writeFile(path.join(root, ".env"), "DUMMY=local-only\n");
  await git("add", "--", ".gitignore", "button.txt", "captions.txt");
  await git("commit", "-qm", "Save starting code");
  const base = await git("rev-parse", "HEAD");
  const start = await project.log({ kind: "BASELINE", commit: base, summary: "保存界面起点" });
  assert.deepEqual(start.parents, []);
  assert.equal(start.iteration, null);
  const goalId = "T_UI";
  await project.ok("define_goal", { expectedRevision: project.revision(), authorization: { userMessage: "Synthetic UI fixture only" },
    goal: { id: goalId, title: "调整测试界面", scope: ["按钮与字幕"], outOfScope: [], acceptanceCriteria: ["局部修改可撤回"],
      uiAssessment: { level: 0, rationale: "Text fixture" } } });
  const initialGoal = (await project.ok("get_workflow_state")).workflow.currentGoal;

  // Another change already occupies the index. The button save must preserve it.
  await writeFile(captions, "two lines\n");
  await git("add", "--", "captions.txt");
  await writeFile(button, "44px\n");
  assert.equal(await readFile(button, "utf8"), "44px\n");
  await git("commit", "--only", "-qm", "放大回听按钮", "--", "button.txt");
  const sizeCommit = await git("rev-parse", "HEAD");
  assert.equal(await git("diff-tree", "--no-commit-id", "--name-only", "-r", sizeCommit), "button.txt");
  assert.equal(await git("diff", "--cached", "--name-only"), "captions.txt");
  assert.equal(await git("ls-files", "--", ".env", "共创/"), "");
  const sizeEntry = { goalId, kind: "CHANGE", commit: sizeCommit, summary: "放大回听按钮", verification: "核对按钮宽度为 44px" };
  const staleRevision = project.revision();
  const logged = await project.log(sizeEntry);
  assert.deepEqual(logged.parents, [base]);
  assert.equal(logged.iteration, initialGoal.iteration);
  assert.equal(await readFile(captions, "utf8"), "two lines\n");
  await git("commit", "-qm", "调整字幕");
  const captionCommit = await git("rev-parse", "HEAD");
  // Registration can be retried after HEAD moves, even when the first receipt was lost.
  assert.deepEqual(await project.log({ ...sizeEntry, expectedRevision: staleRevision }), logged);
  const captionEntry = { goalId, kind: "CHANGE", commit: captionCommit, summary: "调整字幕", verification: "核对字幕为双行" };
  const stale = await project.send("record_git_version", { ...captionEntry, expectedRevision: staleRevision });
  assert.equal(stale.structuredContent.blockers[0].code, "REVISION_CONFLICT");
  await project.log(captionEntry);
  const query = (await project.ok("get_decision_index", { view: "git_versions", goalId })).recordsPage;
  assert.deepEqual(query.items.map(item => item.record.summary), ["放大回听按钮", "调整字幕"]);
  const entry = query.items.find(item => item.record.summary === "放大回听按钮").record;
  await git("revert", "--no-edit", entry.commit);
  assert.equal(await readFile(button, "utf8"), "32px\n");
  assert.equal(await readFile(captions, "utf8"), "two lines\n");
  await project.log({ goalId, kind: "CHANGE", commit: await git("rev-parse", "HEAD"), summary: "恢复按钮大小", verification: "按钮恢复 32px，双行字幕仍可用" });
  const all = await project.ok("get_decision_index", { view: "git_versions", scope: "project" });
  assert.equal(all.recordsPage.total, 4);
  assert.deepEqual(all.workflow.currentGoal, initialGoal);
  assert.equal(all.project.gitVersionCount, 4);
  assert.equal(all.project.latestGitVersion.commit, await git("rev-parse", "HEAD"));
});

test("only local commit objects in the selected project's history may be logged", async t => {
  const { root, git, project, inProject } = await fixture(t);
  const version = { kind: "BASELINE", commit: "0".repeat(40), summary: "起点", goalId: null };
  const reject = async (scope, args, code) => {
    const res = await scope.send("record_git_version", { expectedRevision: scope.revision(), ...version, ...args });
    assert.equal(res.structuredContent?.blockers[0]?.code, code, JSON.stringify(res.structuredContent));
  };
  await reject(project, {}, "GIT_REPOSITORY_UNAVAILABLE");
  await git("init", "-q");
  const nested = path.join(root, "界面");
  await mkdir(nested);
  await writeFile(path.join(nested, "size.txt"), "32");
  await git("add", "--", "界面/size.txt");
  await git("commit", "-qm", "baseline");
  const base = await git("rev-parse", "HEAD");
  const activeBranch = await git("branch", "--show-current");
  const sub = await inProject(nested);
  assert.equal((await sub.log({ ...version, commit: base })).projectPathInRepository, "界面");
  await reject(sub, { commit: base, summary: "覆盖旧说明" }, "GIT_VERSION_ALREADY_RECORDED");
  await writeFile(path.join(root, "outside.txt"), "sibling");
  await git("add", "--", "outside.txt");
  await git("commit", "-qm", "unrelated sibling");
  const unrelated = await git("rev-parse", "HEAD");
  await reject(sub, { kind: "CHANGE", commit: unrelated, verification: "tested" }, "GIT_PROJECT_NOT_IN_COMMIT");
  await reject(project, { commit: unrelated, kind: "CHANGE" }, "GIT_VERIFICATION_REQUIRED");
  await reject(project, { commit: await git("rev-parse", "HEAD:outside.txt") }, "GIT_COMMIT_NOT_FOUND");
  await reject(project, {}, "GIT_COMMIT_NOT_FOUND");
  await git("switch", "-qc", "fixture-side-branch");
  await git("commit", "--allow-empty", "-qm", "empty");
  const side = await git("rev-parse", "HEAD");
  await reject(project, { commit: side, kind: "CHANGE", verification: "tested" }, "GIT_PROJECT_NOT_IN_COMMIT");
  await git("switch", "-q", activeBranch);
  await reject(project, { commit: side }, "GIT_COMMIT_OUTSIDE_HISTORY");
  assert.equal((await project.ok("get_decision_index", { view: "git_versions", scope: "project" })).recordsPage.total, 0);
});
