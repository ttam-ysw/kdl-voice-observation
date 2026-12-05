import { lstat, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { invariant, sha256 } from "./contracts.mjs";
import { stateDirectoryForRoot } from "./project-location.mjs";

export async function canonicalProjectRoot(value) {
  invariant(typeof value === "string" && path.isAbsolute(value), "PROJECT_ROOT_REQUIRED",
    "Pass the current task's absolute projectRoot on every call; no project is selected implicitly.");
  const root = await realpath(value);
  invariant((await stat(root)).isDirectory(), "INVALID_PROJECT_ROOT", "projectRoot must be an existing directory.");
  invariant(root !== path.parse(root).root && path.relative(root, os.homedir()) !== "",
    "UNSAFE_PROJECT_ROOT", "Select a project directory, not a drive or home directory.");
  return root;
}

export function projectIdForRoot(root) {
  const key = process.platform === "win32" ? root.toLowerCase() : root;
  const slug = path.basename(root).normalize("NFKC").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[^A-Za-z0-9]+|-+$/g, "").slice(0, 48) || "project";
  return `${slug}-${sha256(key).slice(0, 16)}`;
}

async function savedProjectId(root, directoryName) {
  const directory = path.join(root, directoryName);
  for (const filename of [path.join(directory, "workflow.json"), path.join(directory, "workflow.json.bak")]) {
    try {
      const entry = await lstat(filename);
      invariant(entry.isFile() && !entry.isSymbolicLink() && path.relative(filename, await realpath(filename)) === "",
        "STATE_PATH_REDIRECTED", "Project workflow files must not be redirected.");
    } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  let saved = null;
  try { saved = JSON.parse(await readFile(path.join(directory, "workflow.json"), "utf8")); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    try { saved = JSON.parse(await readFile(path.join(directory, "workflow.json.bak"), "utf8")); }
    catch (backupError) { if (backupError.code !== "ENOENT") throw backupError; }
  }
  if (!saved) return null;
  invariant(saved.project?.root === root, "PROJECT_ROOT_MISMATCH", "Existing workflow belongs to another root; copying or moving it requires explicit migration.");
  invariant(typeof saved.project.id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(saved.project.id),
    "INVALID_PROJECT_ID", "Existing workflow has an invalid project id; do not replace it.");
  return saved.project.id;
}

export class ProjectRouter {
  requiresProjectRoot = true;
  #runtimes = new Map();
  constructor({ createProjectRuntime, approvalKeyDirectory, forbiddenRoots = [] }) {
    this.createProjectRuntime = createProjectRuntime;
    this.approvalKeyDirectory = approvalKeyDirectory;
    this.forbiddenRoots = forbiddenRoots.map(value => path.resolve(value));
    for (const method of ["getWorkflowState", "defineGoal", "updateUiContext", "registerFrontendDemo", "recordVerification", "recordProgress", "applyFeedbackRoute", "requestGate", "recordDecision", "getDecisionIndex", "recordGitVersion", "recordVersionSnapshot", "getVersionSnapshots", "restoreVersionSnapshot"]) {
      this[method] = async input => {
        const runtime = await this.resolve(input);
        return runtime.service[method](input);
      };
    }
  }

  async resolve(input = {}) {
    const root = await canonicalProjectRoot(input.projectRoot);
    invariant(!this.forbiddenRoots.some(value => path.relative(value, root) === ""),
      "PLUGIN_ROOT_IS_NOT_PROJECT", "The plugin installation directory is not a product project.");
    const stateDirectoryName = await stateDirectoryForRoot(root);
    const projectId = await savedProjectId(root, stateDirectoryName) ?? projectIdForRoot(root);
    invariant(input.projectId === undefined || input.projectId === projectId, "PROJECT_MISMATCH",
      "projectId does not match this projectRoot. Read that root first and use its returned id.",
      { expectedProjectId: projectId, actualProjectId: input.projectId });
    // Cache promises, never a global 'last selected project'.
    const key = process.platform === "win32" ? root.toLowerCase() : root;
    let pending = this.#runtimes.get(key);
    if (!pending) {
      pending = this.createProjectRuntime({ projectRoot: root, projectId, stateDirectoryName,
        approvalKeyDirectory: this.approvalKeyDirectory && path.join(this.approvalKeyDirectory, sha256(key).slice(0, 24)) });
      this.#runtimes.set(key, pending);
      pending.catch(() => { if (this.#runtimes.get(key) === pending) this.#runtimes.delete(key); });
    }
    const runtime = await pending;
    invariant(runtime.store.projectId === projectId && path.basename(runtime.store.stateDirectory) === stateDirectoryName,
      "PROJECT_ID_CHANGED", "Project identity or storage changed; restart before using it.");
    return runtime;
  }

  async close() {
    const pending = [...this.#runtimes.values()];
    this.#runtimes.clear();
    await Promise.all(pending.map(async item => { const runtime = await item.catch(() => null); if (runtime) await runtime.close(); }));
  }
}
