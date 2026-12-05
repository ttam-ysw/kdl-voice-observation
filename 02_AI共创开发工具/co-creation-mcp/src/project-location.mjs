import { lstat, realpath } from "node:fs/promises";
import path from "node:path";
import { invariant } from "./contracts.mjs";

export async function stateDirectoryForRoot(root, { defaultName = "共创" } = {}) {
  const existing = [];
  for (const name of ["共创", ".co-creation"]) {
    const directory = path.join(root, name);
    try {
      const entry = await lstat(directory);
      invariant(entry.isDirectory() && !entry.isSymbolicLink() && path.relative(directory, await realpath(directory)) === "",
        "STATE_PATH_REDIRECTED", "Workflow storage must be a real project-local directory.");
      existing.push(name);
    } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  invariant(existing.length <= 1, "AMBIGUOUS_STATE_DIRECTORY", "Both 共创 and .co-creation exist; resolve which is authoritative before continuing.");
  return existing[0] ?? defaultName;
}
