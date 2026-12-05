import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rm, symlink, truncate, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { WorkflowStore } from "../src/store.mjs";
import { hashObject } from "../src/contracts.mjs";
import { createVersionSnapshot, listVersionSnapshots, readVersionSnapshot, restoreVersionSnapshot } from "../src/version-snapshots.mjs";

const run = promisify(execFile);

async function fixture(t, { git = true } = {}) {
  const parent = await mkdtemp(path.join(os.tmpdir(), "version-snapshot-"));
  t.after(async () => rm(parent, { recursive: true, force: true, maxRetries: 5 }));
  const root = path.join(parent, "project");
  await mkdir(root);
  const gitRun = async args => run("git", ["-C", root, ...args], { windowsHide: true });
  await mkdir(path.join(root, "src"));
  await mkdir(path.join(root, "design"));
  await mkdir(path.join(root, "evidence"));
  await writeFile(path.join(root, "src", "观察.mjs"), "export const result = '原始版本';\n");
  await writeFile(path.join(root, "design", "界面.bin"), Buffer.from([0, 255, 128, 0, 64]));
  await writeFile(path.join(root, "evidence", "report.md"), "Synthetic passing result; no classroom data.\n");
  await writeFile(path.join(root, ".gitignore"), ".co-creation/\n共创/\n");
  if (git) {
    await gitRun(["init"]);
    await gitRun(["config", "user.name", "Synthetic Test"]);
    await gitRun(["config", "user.email", "synthetic-test@example.invalid"]);
    await gitRun(["add", "--", "."]);
    await gitRun(["commit", "-m", "Synthetic initial version"]);
  }
  const store = new WorkflowStore({ projectRoot: root, projectId: "snapshot-test" });
  await store.read();
  const input = { goalId: "T001", iteration: 1, label: "Synthetic technical checkpoint", sourceRefs: ["src/观察.mjs"],
    designRefs: ["design/界面.bin"], evidenceRefs: ["evidence/report.md"] };
  return { parent, root, store, input, gitRun, target: path.join(parent, "restored") };
}

test("snapshot survives source changes, deletion and restart; restores Chinese and binary files outside source tree", async t => {
  const f = await fixture(t);
  const workflowBefore = await readFile(f.store.stateFile);
  const originalCode = await readFile(path.join(f.root, "src", "观察.mjs"));
  const originalBinary = await readFile(path.join(f.root, "design", "界面.bin"));
  const snapshot = await createVersionSnapshot(f.store, f.input);
  assert.equal(snapshot.coverage, "SELECTED_FILES_ONLY");
  assert.equal(snapshot.workflowRegistration, "CALLER_TRANSACTION_REQUIRED");
  assert.equal(snapshot.git.available, true);
  assert.equal(snapshot.git.dirty, false);
  assert.equal(snapshot.git.commitContentArchived, false);
  assert.match(snapshot.git.commit, /^[a-f0-9]{40,64}$/);
  await writeFile(path.join(f.root, "src", "观察.mjs"), "export const result = 'current working copy';\n");
  await unlink(path.join(f.root, "design", "界面.bin"));
  const restarted = new WorkflowStore({ projectRoot: f.root, projectId: "snapshot-test" });
  assert.equal((await readVersionSnapshot(restarted, snapshot.id)).recoverability, "SELECTED_FILES_RECOVERABLE");
  assert.equal((await listVersionSnapshots(restarted)).length, 1);
  const restored = await restoreVersionSnapshot(restarted, snapshot.id, { targetDirectory: f.target });
  assert.equal(restored.fileCount, 3);
  assert.deepEqual(await readFile(path.join(f.target, "src", "观察.mjs")), originalCode);
  assert.deepEqual(await readFile(path.join(f.target, "design", "界面.bin")), originalBinary);
  assert.match(await readFile(path.join(f.root, "src", "观察.mjs"), "utf8"), /current working copy/);
  assert.deepEqual(await readFile(f.store.stateFile), workflowBefore, "local capture and recovery never register workflow events");
  assert.equal(JSON.parse(await readFile(path.join(f.target, ".co-creation-recovery.json"), "utf8")).status, "COMPLETE");
});

test("dirty Git worktree bytes are saved independently of the read-only commit reference", async t => {
  const f = await fixture(t);
  const headBefore = (await f.gitRun(["rev-parse", "HEAD"])).stdout.trim();
  await writeFile(path.join(f.root, "src", "观察.mjs"), "export const result = 'uncommitted exact bytes';\n");
  const snapshot = await createVersionSnapshot(f.store, f.input);
  assert.equal(snapshot.git.dirty, true);
  assert.equal(snapshot.git.head, headBefore);
  assert.equal((await f.gitRun(["rev-parse", "HEAD"])).stdout.trim(), headBefore);
  await restoreVersionSnapshot(f.store, snapshot.id, { targetDirectory: f.target });
  assert.match(await readFile(path.join(f.target, "src", "观察.mjs"), "utf8"), /uncommitted exact bytes/);
});

test("no Git repository still permits selected-file recovery; invalid requested commit does not save a snapshot", async t => {
  const f = await fixture(t, { git: false });
  const snapshot = await createVersionSnapshot(f.store, f.input);
  assert.equal(snapshot.git.available, false);
  assert.equal((await readVersionSnapshot(f.store, snapshot.id, { verify: false })).recoverability, "NOT_VERIFIED");
  await assert.rejects(createVersionSnapshot(f.store, { ...f.input, gitCommit: "a".repeat(40) }), { code: "SNAPSHOT_GIT_REFERENCE_UNAVAILABLE" });
  assert.equal((await listVersionSnapshots(f.store)).length, 1);
});

test("tampered or missing bytes prevent restoration before any target files are created", async t => {
  const f = await fixture(t);
  const snapshot = await createVersionSnapshot(f.store, f.input);
  const artifact = snapshot.artifacts[0];
  const blob = path.join(f.store.stateDirectory, "snapshots", snapshot.id, "blobs", `${artifact.sha256}.bin`);
  await writeFile(blob, "tampered bytes");
  assert.equal((await readVersionSnapshot(f.store, snapshot.id)).recoverability, "CORRUPT_OR_MISSING");
  await assert.rejects(restoreVersionSnapshot(f.store, snapshot.id, { targetDirectory: f.target }), { code: "SNAPSHOT_NOT_RECOVERABLE" });
  await assert.rejects(access(f.target), { code: "ENOENT" });
  await unlink(blob);
  assert.equal((await readVersionSnapshot(f.store, snapshot.id)).integrity.status, "INVALID");
  await rm(path.join(f.store.stateDirectory, "snapshots", snapshot.id), { recursive: true });
  assert.equal((await readVersionSnapshot(f.store, snapshot.id)).recoverability, "CORRUPT_OR_MISSING");
});

test("tampered manifests and mismatched project identity cannot claim recovery", async t => {
  const f = await fixture(t);
  const snapshot = await createVersionSnapshot(f.store, f.input);
  const manifestPath = path.join(f.store.stateDirectory, "snapshots", snapshot.id, "manifest.json");
  await writeFile(manifestPath, JSON.stringify({ ...snapshot, label: "changed after capture" }));
  assert.equal((await readVersionSnapshot(f.store, snapshot.id)).integrity.errors[0].code, "SNAPSHOT_MANIFEST_HASH_MISMATCH");
  await writeFile(manifestPath, JSON.stringify(snapshot));
  const otherStore = new WorkflowStore({ projectRoot: f.root, projectId: "another-project" });
  assert.equal((await readVersionSnapshot(otherStore, snapshot.id)).recoverability, "CORRUPT_OR_MISSING");
});

test("workflow manifest pin detects an attacker rewriting a manifest and recalculating its hash", async t => {
  const f = await fixture(t);
  const snapshot = await createVersionSnapshot(f.store, f.input);
  const { manifestSha256: oldHash, ...unsigned } = snapshot;
  const changed = { ...unsigned, label: "forged replacement manifest" };
  await writeFile(path.join(f.store.stateDirectory, "snapshots", snapshot.id, "manifest.json"),
    JSON.stringify({ ...changed, manifestSha256: hashObject(changed) }));
  assert.equal((await readVersionSnapshot(f.store, snapshot.id, { expectedManifestSha256: oldHash })).integrity.errors[0].code,
    "SNAPSHOT_MANIFEST_PIN_MISMATCH");
  await assert.rejects(restoreVersionSnapshot(f.store, snapshot.id, { targetDirectory: f.target, expectedManifestSha256: oldHash }),
    { code: "SNAPSHOT_NOT_RECOVERABLE" });
  await assert.rejects(access(f.target), { code: "ENOENT" });
});

test("new projects can save project-level versions without a product goal", async t => {
  const f = await fixture(t, { git: false });
  const snapshot = await createVersionSnapshot(f.store, { ...f.input, goalId: null, iteration: null });
  assert.equal(snapshot.goalId, null);
  assert.equal(snapshot.iteration, null);
  assert.equal((await readVersionSnapshot(f.store, snapshot.id, { expectedManifestSha256: snapshot.manifestSha256 })).recoverability,
    "SELECTED_FILES_RECOVERABLE");
  await assert.rejects(createVersionSnapshot(f.store, { ...f.input, goalId: null }), { code: "INVALID_VERSION_SNAPSHOT" });
});

test("recovery refuses existing targets and source-tree writes without changing sentinel files", async t => {
  const f = await fixture(t);
  const snapshot = await createVersionSnapshot(f.store, f.input);
  await mkdir(f.target);
  await writeFile(path.join(f.target, "sentinel.txt"), "must survive");
  await assert.rejects(restoreVersionSnapshot(f.store, snapshot.id, { targetDirectory: f.target }), { code: "SNAPSHOT_RESTORE_TARGET_EXISTS" });
  assert.equal(await readFile(path.join(f.target, "sentinel.txt"), "utf8"), "must survive");
  await assert.rejects(restoreVersionSnapshot(f.store, snapshot.id, { targetDirectory: path.join(f.root, "recovery") }), { code: "SNAPSHOT_RESTORE_IN_SOURCE_TREE" });
  await assert.rejects(restoreVersionSnapshot(f.store, snapshot.id, { targetDirectory: f.parent }), { code: "SNAPSHOT_RESTORE_IN_SOURCE_TREE" });
});

test("outside references, invalid ids and credential/audio/business files are rejected before storage", async t => {
  const f = await fixture(t);
  await writeFile(path.join(f.parent, "outside.txt"), "outside");
  await assert.rejects(createVersionSnapshot(f.store, { ...f.input, sourceRefs: ["../outside.txt"] }), { code: "ARTIFACT_OUTSIDE_PROJECT" });
  await assert.rejects(readVersionSnapshot(f.store, "../workflow.json"), { code: "INVALID_SNAPSHOT_ID" });
  for (const ref of [".env", ".env.production", "key.pem", "original.wav", "dump.sqlite", "config/credentials.json", "design/课堂账本.json", "runtime-data/sample.json", "raw/学生数据.json"]) {
    await mkdir(path.dirname(path.join(f.root, ref)), { recursive: true });
    await writeFile(path.join(f.root, ref), "synthetic sensitive material");
    await assert.rejects(createVersionSnapshot(f.store, { ...f.input, sourceRefs: [ref] }), { code: "SENSITIVE_SNAPSHOT_ARTIFACT" }, ref);
  }
  await writeFile(path.join(f.root, "config.txt"), `sk-${"x".repeat(32)}`);
  await assert.rejects(createVersionSnapshot(f.store, { ...f.input, sourceRefs: ["config.txt"] }), { code: "SENSITIVE_SNAPSHOT_ARTIFACT" });
  await writeFile(path.join(f.root, "config.json"), JSON.stringify({ provider: { apiKey: "synthetic-live-credential" } }));
  await assert.rejects(createVersionSnapshot(f.store, { ...f.input, sourceRefs: ["config.json"] }), { code: "SENSITIVE_SNAPSHOT_ARTIFACT" });
  assert.deepEqual(await listVersionSnapshots(f.store), []);
});

test("ordinary business source code and shared categorized references are supported", async t => {
  const f = await fixture(t);
  await writeFile(path.join(f.root, "src", "student-roster.mjs"), "export const loadRoster = () => [];\n");
  const snapshot = await createVersionSnapshot(f.store, { ...f.input, sourceRefs: ["src/student-roster.mjs"],
    designRefs: ["src/student-roster.mjs"], evidenceRefs: [] });
  assert.equal(snapshot.fileCount, 1);
  assert.deepEqual(snapshot.artifacts[0].categories, ["SOURCE", "DESIGN"]);
  await writeFile(path.join(f.root, "config.example.json"), JSON.stringify({ apiKey: "${SERVICE_KEY}" }));
  await createVersionSnapshot(f.store, { ...f.input, sourceRefs: ["config.example.json"] });
});

test("project and recovery directory junctions cannot redirect snapshot reads or writes", async t => {
  const f = await fixture(t);
  const link = path.join(f.root, "source-link");
  await symlink(path.join(f.root, "src"), link, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(createVersionSnapshot(f.store, { ...f.input, sourceRefs: ["source-link/观察.mjs"] }), { code: "SNAPSHOT_PATH_REDIRECTED" });
  const snapshot = await createVersionSnapshot(f.store, f.input);
  const recoveryParentLink = path.join(f.parent, "recovery-link");
  const realRecoveryParent = path.join(f.parent, "real-recovery-parent");
  await mkdir(realRecoveryParent);
  await symlink(realRecoveryParent, recoveryParentLink, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(restoreVersionSnapshot(f.store, snapshot.id, { targetDirectory: path.join(recoveryParentLink, "output") }), { code: "SNAPSHOT_RESTORE_PATH_REDIRECTED" });
});

test("redirected snapshot storage is rejected and oversized artifacts are not read", async t => {
  const f = await fixture(t);
  const external = path.join(f.parent, "external");
  await mkdir(external);
  const snapshots = path.join(f.store.stateDirectory, "snapshots");
  await symlink(external, snapshots, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(createVersionSnapshot(f.store, f.input), { code: "SNAPSHOT_PATH_REDIRECTED" });
  await unlink(snapshots);
  const huge = path.join(f.root, "huge.bin");
  await writeFile(huge, "");
  await truncate(huge, 128 * 1024 * 1024 + 1);
  await assert.rejects(createVersionSnapshot(f.store, { ...f.input, sourceRefs: ["huge.bin"] }), { code: "SNAPSHOT_SIZE_LIMIT" });
  assert.deepEqual(await listVersionSnapshots(f.store), []);
});
