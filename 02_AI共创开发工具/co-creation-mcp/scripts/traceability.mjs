#!/usr/bin/env node
import { lstat, open, readFile, realpath, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { createRuntime } from "../src/server.mjs";

const GENERATED_MARKER = "<!-- co-creation:generated-decision-index:v1 -->";
const METHODS = Object.freeze({
  "record-decision": "recordDecision",
  "decision-index": "getDecisionIndex",
  "record-git-version": "recordGitVersion",
  versions: "getVersionSnapshots",
  snapshot: "recordVersionSnapshot",
  restore: "restoreVersionSnapshot",
});

function parseArguments(argv) {
  const [command, ...args] = argv;
  if (!METHODS[command]) throw new Error("Use record-decision, decision-index, record-git-version, versions, snapshot or restore.");
  const options = { command };
  const allowed = new Set(["--project-root", "--project-id", "--goal-id", "--input", "--output", "--expected-revision", "--approval-key-dir"]);
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    if (!allowed.has(key) || typeof args[index + 1] !== "string" || args[index + 1].startsWith("--")) {
      throw new Error(`Unknown or missing option value: ${key}`);
    }
    if (options[key] !== undefined) throw new Error(`Repeated option: ${key}`);
    options[key] = args[index + 1];
  }
  if (!options["--project-root"] || !path.isAbsolute(options["--project-root"])) throw new Error("Pass --project-root <absolute project directory>.");
  if (["record-decision", "record-git-version", "snapshot", "restore"].includes(command) && !options["--input"]) throw new Error(`${command} requires --input <JSON file>.`);
  if (options["--output"] && (command !== "decision-index" || !path.isAbsolute(options["--output"]) || !/\.md$/i.test(options["--output"]))) {
    throw new Error("Only decision-index accepts --output <absolute .md file>; manual notes cannot be replaced.");
  }
  if (options["--expected-revision"] !== undefined && !/^\d+$/.test(options["--expected-revision"])) throw new Error("--expected-revision must be a non-negative integer.");
  return options;
}

async function inspectGeneratedOutput(filename) {
  const parent = path.dirname(filename);
  const resolvedParent = await realpath(parent);
  if (path.relative(parent, resolvedParent) !== "") throw new Error("Generated output parent cannot be a redirected directory.");
  let cursor = parent;
  while (cursor !== path.dirname(cursor)) {
    const entry = await lstat(cursor);
    if (entry.isSymbolicLink() || !entry.isDirectory()) throw new Error("Generated output path cannot contain a symlink or junction.");
    cursor = path.dirname(cursor);
  }
  try {
    const entry = await lstat(filename);
    if (!entry.isFile() || entry.isSymbolicLink() || path.relative(filename, await realpath(filename)) !== "") throw new Error("Generated output must be an ordinary file.");
    const text = await readFile(filename, "utf8");
    if (!text.startsWith(GENERATED_MARKER)) throw new Error("Refusing to overwrite a hand-authored document. Choose a separate generated-index filename.");
    return "GENERATED_EXISTING";
  } catch (error) { if (error.code === "ENOENT") return "NEW"; throw error; }
}

async function writeGeneratedOutput(filename, markdown) {
  const status = await inspectGeneratedOutput(filename);
  if (!markdown.startsWith(GENERATED_MARKER)) throw new Error("The service did not return a recognized generated decision index.");
  if (status === "NEW") {
    const handle = await open(filename, "wx");
    try { await handle.writeFile(markdown); await handle.sync(); } finally { await handle.close(); }
    return;
  }
  const temporary = path.join(path.dirname(filename), `.decision-index-${randomUUID()}.tmp`);
  const handle = await open(temporary, "wx");
  try {
    await handle.writeFile(markdown); await handle.sync(); await handle.close();
    // Recheck the destination before the atomic replacement; never follow its links.
    if (await inspectGeneratedOutput(filename) !== "GENERATED_EXISTING") throw new Error("Generated destination changed before replacement.");
    await rename(temporary, filename);
  } finally {
    await handle.close().catch(() => {});
    await unlink(temporary).catch(error => { if (error.code !== "ENOENT") throw error; });
  }
}

/** Source-side maintenance CLI, backed by the same per-project service as MCP. */
export async function runTraceability(argv = process.argv.slice(2)) {
  const options = parseArguments(argv);
  const projectRoot = path.normalize(options["--project-root"]);
  let input = {};
  if (options["--input"]) {
    input = JSON.parse((await readFile(path.resolve(options["--input"]), "utf8")).replace(/^\uFEFF/, ""));
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Input JSON must be an object.");
  }
  if (input.projectRoot !== undefined && path.normalize(input.projectRoot) !== projectRoot) throw new Error("Input projectRoot does not match --project-root.");
  if (options["--project-id"] && input.projectId !== undefined && input.projectId !== options["--project-id"]) throw new Error("Input projectId does not match --project-id.");
  if (options["--output"]) await inspectGeneratedOutput(options["--output"]);
  const runtime = await createRuntime({ multiProject: true, approvalKeyDirectory: options["--approval-key-dir"] });
  try {
    const state = await runtime.router.getWorkflowState({ projectRoot, projectId: options["--project-id"] ?? input.projectId });
    const projectId = state.project.id;
    const requestedRevision = options["--expected-revision"] !== undefined ? Number(options["--expected-revision"]) : input.expectedRevision ?? state.revision;
    if (!Number.isSafeInteger(requestedRevision) || requestedRevision < 0) throw new Error("expectedRevision must be a non-negative safe integer.");
    const result = await runtime.router[METHODS[options.command]]({
      ...input,
      projectRoot,
      projectId,
      ...(options["--goal-id"] ? { goalId: options["--goal-id"] } : {}),
      ...(["record-decision", "record-git-version", "snapshot"].includes(options.command) ? { expectedRevision: requestedRevision } : {}),
    });
    if (options["--output"]) await writeGeneratedOutput(options["--output"], result.markdown);
    const output = { command: options.command, projectId, projectRoot, revision: result.state.revision,
      ...(result.decision ? { decision: result.decision } : {}),
      ...(result.gitVersion ? { gitVersion: result.gitVersion } : {}),
      ...(result.recordsPage ? { recordsPage: result.recordsPage } : {}),
      ...(result.recordContent ? { recordContent: result.recordContent } : {}),
      ...(result.decisionIndex ? { decisionIndex: result.decisionIndex, markdown: result.markdown, links: result.links } : {}),
      ...(result.versionSnapshot ? { versionSnapshot: result.versionSnapshot } : {}),
      ...(result.versionSnapshots ? { versionSnapshots: result.versionSnapshots } : {}),
      ...(result.restoration ? { restoration: result.restoration } : {}),
      ...(options["--output"] ? { generatedOutput: options["--output"] } : {}),
    };
    return output;
  } finally { await runtime.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runTraceability().then(result => process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)).catch(error => {
    process.stderr.write(`${JSON.stringify({ error: error.code ?? "TRACEABILITY_CLI_ERROR", message: error.message })}\n`);
    process.exitCode = 1;
  });
}
