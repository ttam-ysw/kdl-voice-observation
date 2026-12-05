import { execFile } from "node:child_process";
import { lstat, mkdir, open, readdir, realpath, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { hashObject, invariant, newId, nowIso, sha256 } from "./contracts.mjs";
import { resolveProjectArtifact } from "./store.mjs";

const execFileAsync = promisify(execFile);
const MAX_FILES = 2000;
const MAX_BYTES = 128 * 1024 * 1024;
const ID_PATTERN = /^snapshot_[a-f0-9]{32}$/;
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const CODE_EXTENSION = /\.(?:[cm]?js|jsx|tsx?|py|ps1|sh|css|html?|vue|svelte|go|rs|java|c|cpp|h|cs)$/i;
const MEDIA_OR_DATABASE = /\.(?:wav|mp3|mp4|m4a|ogg|opus|pcm|webm|aac|flac|sqlite3?|db|db3|wal|bak)$/i;
const SECRET_FILE = /(?:^|[\/\\])(?:\.env(?:\.[^\/\\]+)?|\.npmrc|\.pypirc|id_(?:rsa|ed25519)|credentials(?:\.[^\/\\]+)?|secrets?(?:\.[^\/\\]+)?|.*\.(?:pem|key|p12|pfx|keystore))(?:$)/i;
const FORBIDDEN_DIRECTORY = /(?:^|[\/\\])(?:\.git|\.aws|\.ssh|\.co-creation|共创|node_modules|recordings?|audio|原音|录音|真实课堂|真实名单|runtime-data|service-data)(?:[\/\\]|$)/i;
const BUSINESS_FILE = /(?:roster|ledger|classroom[-_]?data|student[-_]?data|账本|名单|原始记录|原始音频|学生数据|课堂数据)/i;
const SECRET_KEY = /^(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret[_-]?key|password|authorization|private[_-]?key)$/i;

function within(base, candidate) {
  const relative = path.relative(base, candidate);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function assertRelative(value) {
  invariant(typeof value === "string" && value.length > 0 && !value.includes("\0") &&
    !path.isAbsolute(value) && !/^[A-Za-z]:/.test(value) && !/[\\]/.test(value) &&
    value.split("/").every(part => part && part !== "." && part !== ".." && !/[<>:"|?*]/.test(part) &&
      !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)),
  "UNSAFE_SNAPSHOT_PATH", "Snapshot paths must be ordinary relative paths.");
}

function assertAllowedFile(relativePath, bytes) {
  invariant(!SECRET_FILE.test(relativePath) && !FORBIDDEN_DIRECTORY.test(relativePath) &&
    !MEDIA_OR_DATABASE.test(relativePath) &&
    path.basename(relativePath) !== ".co-creation-recovery.json" &&
    (CODE_EXTENSION.test(relativePath) || !BUSINESS_FILE.test(path.basename(relativePath))),
  "SENSITIVE_SNAPSHOT_ARTIFACT", "Credentials, original audio and business data cannot enter version snapshots.", { relativePath });
  if (bytes) {
    const text = bytes.toString("utf8");
    invariant(!/-----BEGIN (?:[A-Z ]*PRIVATE KEY|OPENSSH PRIVATE KEY)-----/.test(text) &&
      !/\b(?:sk-[A-Za-z0-9_-]{24,}|AKIA[A-Z0-9]{16})\b/.test(text),
    "SENSITIVE_SNAPSHOT_ARTIFACT", "Credential-like content cannot enter version snapshots.", { relativePath });
    if (/\.json$/i.test(relativePath)) {
      let parsed;
      try { parsed = JSON.parse(text); } catch { /* Non-JSON files still retain filename/content checks. */ }
      const queue = parsed && typeof parsed === "object" ? [parsed] : [];
      while (queue.length) {
        const current = queue.pop();
        for (const [key, value] of Object.entries(current)) {
          const emptyOrPlaceholder = value == null || value === "" || typeof value !== "string" ||
            /^(?:\$\{[^}]+\}|<[^>]+>|(?:your|example|placeholder|dummy|fake|test)[_-].*|redacted|\*+)$/i.test(value);
          invariant(!SECRET_KEY.test(key) || emptyOrPlaceholder, "SENSITIVE_SNAPSHOT_ARTIFACT",
            "JSON credential values cannot enter version snapshots.", { relativePath });
          if (value && typeof value === "object") queue.push(value);
        }
      }
    }
  }
}

async function readBoundedFile(filename, maxBytes, expectedSize) {
  const handle = await open(filename, "r");
  try {
    const before = await handle.stat();
    invariant(before.isFile() && before.size <= maxBytes && (expectedSize === undefined || before.size === expectedSize),
      "SNAPSHOT_FILE_SIZE_MISMATCH", "Snapshot file is not a regular file of the expected bounded size.");
    const buffer = Buffer.alloc(before.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const after = await handle.stat();
    invariant(offset === before.size && after.size === before.size && after.mtimeMs === before.mtimeMs,
      "SNAPSHOT_ARTIFACT_CHANGED", "Snapshot bytes changed while being read.");
    return buffer.subarray(0, offset);
  } finally { await handle.close(); }
}

async function assertPlainPath(base, candidate, { allowMissing = false } = {}) {
  invariant(within(base, candidate), "SNAPSHOT_PATH_OUTSIDE_ROOT", "Snapshot storage must stay inside its root.");
  const relative = path.relative(base, candidate);
  const segments = relative === "" ? [] : relative.split(path.sep);
  let cursor = base;
  for (const segment of [null, ...segments]) {
    if (segment !== null) cursor = path.join(cursor, segment);
    let entry;
    try { entry = await lstat(cursor); }
    catch (error) { if (error.code === "ENOENT" && allowMissing) return; throw error; }
    invariant(!entry.isSymbolicLink() && path.relative(cursor, await realpath(cursor)) === "",
      "SNAPSHOT_PATH_REDIRECTED", "Snapshot paths cannot use symlinks or directory junctions.", { path: cursor });
  }
}

async function snapshotRoot(store, { create = false } = {}) {
  invariant(store && typeof store.projectRoot === "string" && typeof store.stateDirectory === "string" &&
    typeof store.projectId === "string", "INVALID_SNAPSHOT_STORE", "Use a project-local WorkflowStore.");
  const projectRoot = await realpath(store.projectRoot);
  const stateDirectory = path.resolve(store.stateDirectory);
  invariant(within(projectRoot, stateDirectory) && path.dirname(stateDirectory) === projectRoot &&
    [".co-creation", "共创"].includes(path.basename(stateDirectory)),
  "UNSAFE_SNAPSHOT_STORE", "Snapshots must use this project's existing workflow directory.");
  await assertPlainPath(projectRoot, stateDirectory, { allowMissing: true });
  const directory = path.join(stateDirectory, "snapshots");
  await assertPlainPath(projectRoot, directory, { allowMissing: true });
  if (create) {
    await mkdir(directory, { recursive: true });
    await assertPlainPath(projectRoot, directory);
  }
  return { projectRoot, directory };
}

async function gitMetadata(projectRoot, gitCommit) {
  if (gitCommit !== undefined) invariant(typeof gitCommit === "string" && /^[a-f0-9]{7,64}$/i.test(gitCommit),
    "INVALID_SNAPSHOT_GIT_COMMIT", "Use a hexadecimal Git commit id, never an arbitrary Git revision expression.");
  const git = async args => (await execFileAsync("git", ["-C", projectRoot, ...args],
    { encoding: "utf8", timeout: 10000, maxBuffer: 4 * 1024 * 1024, windowsHide: true })).stdout.trim();
  let repositoryRoot;
  try { repositoryRoot = await git(["rev-parse", "--show-toplevel"]); }
  catch (error) {
    invariant(gitCommit === undefined, "SNAPSHOT_GIT_REFERENCE_UNAVAILABLE", "No Git repository is available for the requested commit.");
    return { available: false, reason: error.code === "ENOENT" ? "GIT_NOT_INSTALLED" : "NOT_A_GIT_REPOSITORY" };
  }
  let head = null;
  try { head = await git(["rev-parse", "--verify", "HEAD^{commit}"]); }
  catch { /* A new repository may have no first commit. */ }
  let commit = head;
  if (gitCommit !== undefined) {
    try { commit = await git(["rev-parse", "--verify", `${gitCommit}^{commit}`]); }
    catch { invariant(false, "INVALID_SNAPSHOT_GIT_COMMIT", "The requested Git commit is not available."); }
  }
  const status = await git(["status", "--porcelain=v1", "--untracked-files=normal", "--", ".", ":(exclude).co-creation", ":(exclude)共创"]);
  const branch = await git(["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(() => null);
  return { available: true, commit, head, branch, dirty: status.length > 0,
    projectPathInRepository: path.relative(await realpath(repositoryRoot), projectRoot).split(path.sep).join("/"),
    commitContentArchived: false };
}

function snapshotId(id) {
  invariant(typeof id === "string" && ID_PATTERN.test(id), "INVALID_SNAPSHOT_ID", "Use a registered snapshot id.");
  return id;
}

/** Save selected files only. Workflow registration is the caller's transaction. */
export async function createVersionSnapshot(store, input = {}) {
  const goalId = input.goalId ?? null;
  const iteration = input.iteration ?? null;
  invariant(((goalId === null && iteration === null) || (typeof goalId === "string" && goalId.trim().length > 0 &&
    Number.isInteger(iteration) && iteration > 0)) && typeof input.label === "string" && input.label.trim().length > 0,
  "INVALID_VERSION_SNAPSHOT", "A label and either a goal with a positive iteration or a project-level null goal/iteration are required.");
  const { projectRoot, directory } = await snapshotRoot(store);
  const selected = new Map();
  for (const [category, refs = []] of [["SOURCE", input.sourceRefs], ["DESIGN", input.designRefs], ["EVIDENCE", input.evidenceRefs]]) {
    invariant(Array.isArray(refs), "INVALID_SNAPSHOT_REFERENCES", "Snapshot references must be arrays.");
    for (const ref of refs) {
      const resolved = await resolveProjectArtifact(projectRoot, ref);
      invariant(resolved.kind === "file", "INVALID_SNAPSHOT_ARTIFACT", "Only local project files can be snapshotted.");
      await assertPlainPath(projectRoot, path.resolve(projectRoot, resolved.ref));
      await assertPlainPath(projectRoot, resolved.path);
      const relativePath = resolved.relativePath.split(path.sep).join("/");
      assertRelative(relativePath);
      assertAllowedFile(relativePath);
      const key = process.platform === "win32" ? relativePath.toLowerCase() : relativePath;
      if (selected.has(key)) { selected.get(key).categories.push(category); continue; }
      invariant(selected.size < MAX_FILES, "SNAPSHOT_FILE_LIMIT", `Snapshots are limited to ${MAX_FILES} files.`);
      selected.set(key, { ...resolved, relativePath, categories: [category] });
    }
  }
  invariant(selected.size > 0, "SNAPSHOT_FILES_REQUIRED", "Select actual source, design or evidence files.");
  let totalBytes = 0;
  const artifacts = [];
  const blobs = new Map();
  for (const file of selected.values()) {
    const before = await stat(file.path);
    invariant(before.isFile(), "SNAPSHOT_ARTIFACT_NOT_FILE", "Snapshot references must identify regular files.");
    invariant(totalBytes + before.size <= MAX_BYTES, "SNAPSHOT_SIZE_LIMIT", "Snapshots are limited to 128 MiB.");
    const bytes = await readBoundedFile(file.path, MAX_BYTES - totalBytes);
    const after = await stat(file.path);
    await assertPlainPath(projectRoot, file.path);
    invariant(before.size === after.size && before.mtimeMs === after.mtimeMs && before.ino === after.ino,
      "SNAPSHOT_ARTIFACT_CHANGED", "An artifact changed during snapshot capture.", { ref: file.ref });
    totalBytes += bytes.length;
    invariant(totalBytes <= MAX_BYTES, "SNAPSHOT_SIZE_LIMIT", "Snapshots are limited to 128 MiB.");
    assertAllowedFile(file.relativePath, bytes);
    const hash = sha256(bytes);
    artifacts.push({ ref: file.ref, relativePath: file.relativePath, categories: [...new Set(file.categories)], sha256: hash, size: bytes.length });
    blobs.set(hash, bytes);
  }
  const git = await gitMetadata(projectRoot, input.gitCommit);
  const id = newId("snapshot");
  const unsigned = { formatVersion: 1, id, projectId: store.projectId, goalId: goalId === null ? null : goalId.trim(), iteration,
    label: input.label.trim(), createdAt: nowIso(), coverage: "SELECTED_FILES_ONLY", workflowRegistration: "CALLER_TRANSACTION_REQUIRED",
    git, artifacts, fileCount: artifacts.length, totalBytes };
  const manifest = { ...unsigned, manifestSha256: hashObject(unsigned) };
  await snapshotRoot(store, { create: true });
  const pending = path.join(directory, `.pending_${id}`);
  await mkdir(pending);
  await mkdir(path.join(pending, "blobs"));
  for (const [hash, bytes] of blobs) await writeFile(path.join(pending, "blobs", `${hash}.bin`), bytes, { flag: "wx" });
  await writeFile(path.join(pending, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx" });
  // Interrupted or failed captures remain recognizable .pending_* or unregistered
  // directories, never a fabricated workflow event or overwritten snapshot.
  await rename(pending, path.join(directory, id));
  return manifest;
}

function validateManifest(manifest, id, projectId) {
  invariant(manifest && manifest.formatVersion === 1 && manifest.id === id && manifest.projectId === projectId &&
    manifest.coverage === "SELECTED_FILES_ONLY" && Array.isArray(manifest.artifacts) && manifest.artifacts.length > 0 &&
    manifest.artifacts.length <= MAX_FILES && manifest.fileCount === manifest.artifacts.length,
  "INVALID_SNAPSHOT_MANIFEST", "Snapshot manifest identity or format is invalid.");
  const { manifestSha256, ...unsigned } = manifest;
  invariant(HASH_PATTERN.test(manifestSha256) && hashObject(unsigned) === manifestSha256,
    "SNAPSHOT_MANIFEST_HASH_MISMATCH", "Snapshot manifest changed after capture.");
  const paths = new Set();
  let total = 0;
  for (const item of manifest.artifacts) {
    assertRelative(item.relativePath);
    assertAllowedFile(item.relativePath);
    const key = process.platform === "win32" ? item.relativePath.toLowerCase() : item.relativePath;
    invariant(!paths.has(key) && HASH_PATTERN.test(item.sha256) && Number.isSafeInteger(item.size) && item.size >= 0,
      "INVALID_SNAPSHOT_MANIFEST", "Snapshot files must have unique safe paths and valid hashes.");
    paths.add(key); total += item.size;
  }
  invariant(total === manifest.totalBytes && total <= MAX_BYTES, "INVALID_SNAPSHOT_MANIFEST", "Snapshot byte count is invalid.");
}

/** Validate manifest and saved bytes. Git metadata alone never proves recovery. */
export async function readVersionSnapshot(store, id, { verify = true, expectedManifestSha256 } = {}) {
  snapshotId(id);
  invariant(expectedManifestSha256 === undefined || HASH_PATTERN.test(expectedManifestSha256),
    "INVALID_SNAPSHOT_MANIFEST_PIN", "The expected manifest hash must be a SHA-256 value.");
  const { projectRoot, directory } = await snapshotRoot(store);
  const location = path.join(directory, id);
  let manifest;
  const errors = [];
  try {
    await assertPlainPath(projectRoot, location);
    await assertPlainPath(projectRoot, path.join(location, "manifest.json"));
    const manifestBytes = await readBoundedFile(path.join(location, "manifest.json"), 4 * 1024 * 1024);
    manifest = JSON.parse(manifestBytes.toString("utf8"));
    validateManifest(manifest, id, store.projectId);
    invariant(expectedManifestSha256 === undefined || manifest.manifestSha256 === expectedManifestSha256,
      "SNAPSHOT_MANIFEST_PIN_MISMATCH", "Snapshot manifest does not match the hash registered in workflow history.");
  } catch (error) {
    return { id, coverage: "SELECTED_FILES_ONLY", recoverability: "CORRUPT_OR_MISSING",
      integrity: { status: "INVALID", errors: [{ code: error.code ?? "INVALID_SNAPSHOT_MANIFEST" }] } };
  }
  if (verify) for (const item of manifest.artifacts) {
    try {
      const blob = path.join(location, "blobs", `${item.sha256}.bin`);
      await assertPlainPath(projectRoot, blob);
      const bytes = await readBoundedFile(blob, item.size, item.size);
      invariant(bytes.length === item.size && sha256(bytes) === item.sha256, "SNAPSHOT_BLOB_HASH_MISMATCH", "Saved snapshot bytes do not match their hash.");
      assertAllowedFile(item.relativePath, bytes);
    } catch (error) { errors.push({ relativePath: item.relativePath, code: error.code ?? "SNAPSHOT_BLOB_UNAVAILABLE" }); }
  }
  return { ...manifest, recoverability: !verify ? "NOT_VERIFIED" : errors.length ? "CORRUPT_OR_MISSING" : "SELECTED_FILES_RECOVERABLE",
    integrity: { status: !verify ? "NOT_VERIFIED" : errors.length ? "INVALID" : "VERIFIED", errors } };
}

export async function listVersionSnapshots(store, { verify = true } = {}) {
  const { directory } = await snapshotRoot(store);
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
  const snapshots = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith(".pending_") && ID_PATTERN.test(entry.name.slice(9))) {
      snapshots.push({ id: entry.name.slice(9), recoverability: "INCOMPLETE", coverage: "SELECTED_FILES_ONLY", localDirectory: entry.name });
    } else if (ID_PATTERN.test(entry.name)) snapshots.push(await readVersionSnapshot(store, entry.name, { verify }));
  }
  return snapshots;
}

/** Restore selected bytes to a brand-new directory outside the source project. */
export async function restoreVersionSnapshot(store, id, { targetDirectory, expectedManifestSha256 } = {}) {
  const snapshot = await readVersionSnapshot(store, id, { expectedManifestSha256 });
  invariant(snapshot.recoverability === "SELECTED_FILES_RECOVERABLE", "SNAPSHOT_NOT_RECOVERABLE", "Snapshot bytes must all pass verification before restoration.", { integrity: snapshot.integrity });
  invariant(typeof targetDirectory === "string" && path.isAbsolute(targetDirectory), "INVALID_SNAPSHOT_RESTORE_TARGET", "Use an absolute, new recovery directory.");
  const { projectRoot, directory } = await snapshotRoot(store);
  const target = path.resolve(targetDirectory);
  invariant(!within(projectRoot, target) && !within(target, projectRoot) && target !== path.parse(target).root,
    "SNAPSHOT_RESTORE_IN_SOURCE_TREE", "Recovery must use a separate directory outside the source project.");
  const parent = path.dirname(target);
  const resolvedParent = await realpath(parent);
  invariant(path.relative(parent, resolvedParent) === "" && !within(projectRoot, resolvedParent),
    "SNAPSHOT_RESTORE_PATH_REDIRECTED", "Recovery parent directories cannot redirect into another location.");
  // Inspect every existing parent component, including junctions that resolve to
  // the same textual location. Never create unknown ancestor directories.
  await assertPlainPath(path.parse(parent).root, parent);
  try { await lstat(target); invariant(false, "SNAPSHOT_RESTORE_TARGET_EXISTS", "Recovery never overwrites an existing directory or file."); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  // Read and validate everything again before creating any output, so tampering
  // between the first verification and restore cannot produce mixed versions.
  const files = [];
  for (const item of snapshot.artifacts) {
    const blob = path.join(directory, id, "blobs", `${item.sha256}.bin`);
    await assertPlainPath(projectRoot, blob);
    const bytes = await readBoundedFile(blob, item.size, item.size);
    invariant(bytes.length === item.size && sha256(bytes) === item.sha256, "SNAPSHOT_BLOB_HASH_MISMATCH", "Saved bytes changed before restoration.");
    assertAllowedFile(item.relativePath, bytes);
    files.push({ item, bytes });
  }
  await mkdir(target); // Non-recursive creation is the final no-overwrite check.
  await writeFile(path.join(target, ".co-creation-recovery.json"), JSON.stringify({ snapshotId: id, coverage: snapshot.coverage,
    projectId: snapshot.projectId, goalId: snapshot.goalId, iteration: snapshot.iteration, restoredAt: nowIso(), status: "INCOMPLETE" }, null, 2), { flag: "wx" });
  for (const { item, bytes } of files) {
    const destination = path.join(target, ...item.relativePath.split("/"));
    invariant(within(target, destination), "UNSAFE_SNAPSHOT_PATH", "Recovery files must stay within the new directory.");
    await assertPlainPath(target, path.dirname(destination), { allowMissing: true });
    await mkdir(path.dirname(destination), { recursive: true });
    await assertPlainPath(target, path.dirname(destination));
    await writeFile(destination, bytes, { flag: "wx" });
  }
  await writeFile(path.join(target, ".co-creation-recovery.json"), JSON.stringify({ snapshotId: id, coverage: snapshot.coverage,
    projectId: snapshot.projectId, goalId: snapshot.goalId, iteration: snapshot.iteration, restoredAt: nowIso(), status: "COMPLETE", fileCount: files.length }, null, 2));
  return { id, targetDirectory: target, fileCount: files.length, totalBytes: snapshot.totalBytes, coverage: snapshot.coverage };
}
