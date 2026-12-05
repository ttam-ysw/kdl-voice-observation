import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { WorkflowError, invariant } from "./contracts.mjs";

const exec = promisify(execFile);
export const FULL_COMMIT_ID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

// Read local objects only, under the project selected by the router. In particular,
// a Git environment inherited from another checkout must not redirect these reads.
export async function inspectGitCommit(projectRoot, commit, kind) {
  invariant(typeof commit === "string" && FULL_COMMIT_ID.test(commit), "INVALID_GIT_COMMIT",
    "Supply the full object ID printed by Git after the local commit.");
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));
  Object.assign(env, { GIT_NO_LAZY_FETCH: "1", GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" });
  const git = async (...args) => (await exec("git", ["--no-replace-objects", "-C", projectRoot, ...args],
    { env, encoding: "utf8", timeout: 10000, maxBuffer: 65536, windowsHide: true })).stdout.replace(/\r?\n$/, "");

  let inside;
  try { inside = await git("rev-parse", "--is-inside-work-tree"); }
  catch (error) {
    throw new WorkflowError(error.code === "ENOENT" ? "GIT_NOT_INSTALLED" : "GIT_REPOSITORY_UNAVAILABLE",
      "Open the project in its local Git working tree and check that Git is available.");
  }
  invariant(inside === "true", "GIT_REPOSITORY_UNAVAILABLE", "A Git working tree is required.");
  const prefix = (await git("rev-parse", "--show-prefix")).replace(/\/$/, "");
  let metadata;
  try {
    metadata = await git("show", "--no-patch", "--no-notes", "--no-show-signature", "--format=%H %P", commit + "^{commit}", "--");
  } catch { throw new WorkflowError("GIT_COMMIT_NOT_FOUND", "The local project does not contain this commit."); }
  const [resolved, ...parents] = metadata.trim().split(/\s+/);
  invariant(resolved === commit, "INVALID_GIT_COMMIT", "Use a full commit object ID, rather than a tag or an abbreviation.");
  try { await git("merge-base", "--is-ancestor", commit, "HEAD"); }
  catch { throw new WorkflowError("GIT_COMMIT_OUTSIDE_HISTORY", "Use a commit from the current checkout's history."); }
  if (kind === "BASELINE" && prefix) {
    const type = await git("cat-file", "-t", commit + ":" + prefix).catch(() => null);
    invariant(type === "tree", "GIT_PROJECT_NOT_IN_COMMIT", "This baseline does not contain the selected project.");
  }
  if (kind === "CHANGE") {
    // Compare against the first parent for merges, or the empty tree for an initial commit.
    const range = parents.length ? [parents[0], commit] : [commit];
    let changed = false;
    try { await git("diff-tree", "--root", "-r", "--quiet", "--no-renames", "--no-ext-diff",
      "--no-textconv", "--ignore-submodules=none", ...range, "--", "."); }
    catch (error) {
      if (error.code !== 1) throw new WorkflowError("GIT_DIFF_UNAVAILABLE", "Git could not read this project's committed change.");
      changed = true;
    }
    invariant(changed, "GIT_PROJECT_NOT_IN_COMMIT", "This commit has no changes in the selected project.");
  }
  return { commit, parents, projectPathInRepository: prefix };
}
