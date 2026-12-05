import {
  constants as fsConstants,
  existsSync,
  realpathSync,
  statSync,
} from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  stat,
  unlink,
} from "node:fs/promises";
import path from "node:path";

import {
  SCHEMA_VERSION,
  WorkflowError,
  createInitialState,
  deepClone,
  hashObject,
  invariant,
  newId,
  nowIso,
  sha256,
  stableStringify,
} from "./contracts.mjs";

const STATE_DIRECTORY_NAME = ".co-creation";
const STATE_FILE_NAME = "workflow.json";
const BACKUP_FILE_NAME = "workflow.json.bak";
const LOCK_FILE_NAME = "workflow.lock";
const EVIDENCE_DIRECTORY_NAME = "evidence";
const LOCK_POLL_INTERVAL_MS = 25;
const RENAME_RETRY_DELAYS_MS = [0, 10, 25, 50, 100];

function isWithin(basePath, candidatePath, { allowBase = true } = {}) {
  const relative = path.relative(basePath, candidatePath);
  if (relative === "") {
    return allowBase;
  }
  return !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative);
}

function assertWithin(basePath, candidatePath, code, message, details = {}) {
  invariant(isWithin(basePath, candidatePath), code, message, {
    basePath,
    candidatePath,
    ...details,
  });
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function isMissingError(error) {
  return error?.code === "ENOENT";
}

function isRetryableRenameError(error) {
  return ["EACCES", "EBUSY", "EPERM"].includes(error?.code);
}

function normalizeReference(reference) {
  if (typeof reference === "string") {
    return reference;
  }
  if (reference && typeof reference === "object") {
    for (const key of ["ref", "path", "url"]) {
      if (typeof reference[key] === "string") {
        return reference[key];
      }
    }
  }
  throw new WorkflowError(
    "INVALID_ARTIFACT_REFERENCE",
    "Artifact references must be strings or objects containing ref, path, or url.",
    { reference },
  );
}

function normalizeOptions(options = {}) {
  const allowLoopback = options.allowLoopback ?? options.allowLoopbackUrl ?? false;
  const requireExisting = options.requireExisting ?? true;
  return {
    allowLoopback: Boolean(allowLoopback),
    requireExisting: Boolean(requireExisting),
  };
}

function parseLoopbackUrl(reference) {
  let parsed;
  try {
    parsed = new URL(reference);
  } catch {
    return null;
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase();
  const isLoopback = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(hostname);
  if (!isLoopback || parsed.username || parsed.password) {
    return null;
  }
  return parsed;
}

function canonicalProjectRoot(projectRoot) {
  invariant(
    typeof projectRoot === "string" && path.isAbsolute(projectRoot),
    "INVALID_PROJECT_ROOT",
    "projectRoot must be an absolute path.",
    { projectRoot },
  );
  invariant(
    existsSync(projectRoot),
    "PROJECT_ROOT_NOT_FOUND",
    "projectRoot must exist.",
    { projectRoot },
  );
  const rootStats = statSync(projectRoot);
  invariant(
    rootStats.isDirectory(),
    "PROJECT_ROOT_NOT_DIRECTORY",
    "projectRoot must refer to a directory.",
    { projectRoot },
  );
  return realpathSync.native(projectRoot);
}

async function nearestExistingAncestor(candidatePath) {
  let cursor = candidatePath;
  while (true) {
    try {
      await lstat(cursor);
      return cursor;
    } catch (error) {
      if (!isMissingError(error)) {
        throw error;
      }
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return null;
    }
    cursor = parent;
  }
}

/**
 * Resolve a read-only project artifact reference without permitting traversal
 * through lexical paths, symlinks, or directory junctions outside projectRoot.
 */
export async function resolveProjectArtifact(projectRoot, reference, options = {}) {
  const root = canonicalProjectRoot(projectRoot);
  const ref = normalizeReference(reference).trim();
  invariant(
    ref.length > 0,
    "INVALID_ARTIFACT_REFERENCE",
    "Artifact references cannot be empty.",
  );

  const { allowLoopback, requireExisting } = normalizeOptions(options);
  const loopbackUrl = parseLoopbackUrl(ref);
  if (loopbackUrl) {
    invariant(
      allowLoopback,
      "LOOPBACK_URL_NOT_ALLOWED",
      "Loopback URLs are not allowed for this artifact reference.",
      { reference: ref },
    );
    return {
      kind: "url",
      ref,
      url: loopbackUrl.href,
      sha256: null,
      size: null,
    };
  }

  // Any other explicit URI scheme is rejected rather than interpreted as a
  // surprising Windows path such as "file:C:\\...".
  invariant(
    !/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(ref) || /^[a-zA-Z]:[\\/]/.test(ref),
    "UNSUPPORTED_ARTIFACT_URL",
    "Only project files and optional loopback HTTP(S) URLs are supported.",
    { reference: ref },
  );

  const lexicalPath = path.resolve(root, ref);
  assertWithin(
    root,
    lexicalPath,
    "ARTIFACT_OUTSIDE_PROJECT",
    "Artifact references must stay within projectRoot.",
    { reference: ref },
  );

  let resolvedPath = lexicalPath;
  if (existsSync(lexicalPath)) {
    resolvedPath = await realpath(lexicalPath);
    assertWithin(
      root,
      resolvedPath,
      "ARTIFACT_OUTSIDE_PROJECT",
      "Artifact references cannot escape projectRoot through a symlink or junction.",
      { reference: ref },
    );
  } else {
    invariant(
      !requireExisting,
      "ARTIFACT_NOT_FOUND",
      "Artifact file does not exist.",
      { reference: ref, path: lexicalPath },
    );
    const ancestor = await nearestExistingAncestor(lexicalPath);
    invariant(
      ancestor !== null,
      "ARTIFACT_NOT_FOUND",
      "No existing ancestor could be found for the artifact reference.",
      { reference: ref, path: lexicalPath },
    );
    const resolvedAncestor = await realpath(ancestor);
    assertWithin(
      root,
      resolvedAncestor,
      "ARTIFACT_OUTSIDE_PROJECT",
      "Artifact references cannot escape projectRoot through a symlink or junction.",
      { reference: ref },
    );
    resolvedPath = path.join(resolvedAncestor, path.relative(ancestor, lexicalPath));
    assertWithin(
      root,
      resolvedPath,
      "ARTIFACT_OUTSIDE_PROJECT",
      "Artifact references must stay within projectRoot.",
      { reference: ref },
    );
  }

  return {
    kind: "file",
    ref,
    path: resolvedPath,
    relativePath: path.relative(root, resolvedPath),
    sha256: null,
    size: null,
  };
}

export const resolveProjectRef = resolveProjectArtifact;

/** Hash existing project files in input order. */
export async function hashArtifactRefs(projectRoot, refs, options = {}) {
  invariant(
    Array.isArray(refs),
    "INVALID_ARTIFACT_REFERENCES",
    "Artifact references must be an array.",
    { refs },
  );

  const results = [];
  for (const reference of refs) {
    const resolved = await resolveProjectArtifact(projectRoot, reference, options);
    if (resolved.kind === "url") {
      results.push(resolved);
      continue;
    }

    let before;
    try {
      before = await stat(resolved.path);
    } catch (error) {
      if (isMissingError(error)) {
        throw new WorkflowError("ARTIFACT_NOT_FOUND", "Artifact file does not exist.", {
          reference: resolved.ref,
          path: resolved.path,
        });
      }
      throw error;
    }
    invariant(
      before.isFile(),
      "ARTIFACT_NOT_FILE",
      "Only files can be hashed as evidence artifacts.",
      { reference: resolved.ref, path: resolved.path },
    );

    const bytes = await readFile(resolved.path);
    const after = await stat(resolved.path);
    invariant(
      before.size === after.size && before.mtimeMs === after.mtimeMs,
      "ARTIFACT_CHANGED_DURING_HASH",
      "Artifact changed while its hash was being calculated.",
      { reference: resolved.ref, path: resolved.path },
    );
    results.push({
      ...resolved,
      sha256: sha256(bytes),
      size: bytes.length,
    });
  }
  return results;
}

function eventWithoutHash(event) {
  const { eventHash: _eventHash, ...unsigned } = event;
  return unsigned;
}

function validateEventChain(state) {
  let previousHash = null;
  for (let index = 0; index < state.events.length; index += 1) {
    const event = state.events[index];
    invariant(
      event && typeof event === "object" && !Array.isArray(event),
      "INVALID_EVENT",
      "Workflow events must be objects.",
      { index },
    );
    invariant(
      event.revision === index + 1,
      "INVALID_EVENT_REVISION",
      "Workflow event revisions must be contiguous.",
      { index, revision: event.revision },
    );
    invariant(
      event.prevEventHash === previousHash,
      "INVALID_EVENT_CHAIN",
      "Workflow event hash chain is broken.",
      { index, expected: previousHash, actual: event.prevEventHash },
    );
    const expectedHash = hashObject(eventWithoutHash(event));
    invariant(
      event.eventHash === expectedHash,
      "INVALID_EVENT_HASH",
      "Workflow event hash does not match its contents.",
      { index, expected: expectedHash, actual: event.eventHash },
    );
    previousHash = event.eventHash;
  }
  invariant(
    state.revision === state.events.length,
    "INVALID_STATE_REVISION",
    "Workflow revision must equal the number of committed events.",
    { revision: state.revision, eventCount: state.events.length },
  );
}

export class WorkflowStore {
  constructor({ projectRoot, projectId, lockTimeoutMs = 2000, stateDirectoryName = STATE_DIRECTORY_NAME }) {
    this.projectRoot = canonicalProjectRoot(projectRoot);
    invariant(
      typeof projectId === "string" && projectId.trim().length > 0,
      "INVALID_PROJECT_ID",
      "projectId must be a non-empty string.",
      { projectId },
    );
    invariant(
      Number.isFinite(lockTimeoutMs) && lockTimeoutMs > 0,
      "INVALID_LOCK_TIMEOUT",
      "lockTimeoutMs must be a positive finite number.",
      { lockTimeoutMs },
    );

    this.projectId = projectId.trim();
    this.lockTimeoutMs = lockTimeoutMs;
    invariant(["共创", STATE_DIRECTORY_NAME].includes(stateDirectoryName), "INVALID_STATE_DIRECTORY", "Use a supported project-local workflow directory.");
    this.stateDirectory = path.join(this.projectRoot, stateDirectoryName);
    this.stateFile = path.join(this.stateDirectory, STATE_FILE_NAME);
    this.backupFile = path.join(this.stateDirectory, BACKUP_FILE_NAME);
    this.lockFile = path.join(this.stateDirectory, LOCK_FILE_NAME);
    this.evidenceDirectory = path.join(this.stateDirectory, EVIDENCE_DIRECTORY_NAME);
  }

  async resolveProjectArtifact(reference, options = {}) {
    return resolveProjectArtifact(this.projectRoot, reference, options);
  }

  async hashArtifactRefs(refs, options = {}) {
    return hashArtifactRefs(this.projectRoot, refs, options);
  }

  async read() {
    await this.#ensureStorage();
    let mainFailure = null;
    try {
      return await this.#readStateFile(this.stateFile);
    } catch (error) {
      if (!isMissingError(error) && !(error instanceof WorkflowError)) {
        throw error;
      }
      mainFailure = error;
    }

    const release = await this.#acquireLock();
    try {
      try {
        return await this.#readStateFile(this.stateFile);
      } catch (error) {
        if (!isMissingError(error) && !(error instanceof WorkflowError)) {
          throw error;
        }
        mainFailure = error;
      }

      let backupFailure = null;
      try {
        const backup = await this.#readStateFile(this.backupFile);
        await this.#writeJsonAtomic(this.stateFile, backup);
        return deepClone(backup);
      } catch (error) {
        if (!isMissingError(error) && !(error instanceof WorkflowError)) {
          throw error;
        }
        backupFailure = error;
      }

      const mainWasMissing = isMissingError(mainFailure);
      const backupWasMissing = isMissingError(backupFailure);
      if (!mainWasMissing || !backupWasMissing) {
        throw new WorkflowError(
          "STATE_RECOVERY_FAILED",
          "Workflow state is invalid and no valid backup is available.",
          {
            mainError: mainFailure?.code ?? mainFailure?.message,
            backupError: backupFailure?.code ?? backupFailure?.message,
          },
        );
      }

      const initialState = createInitialState({
        projectId: this.projectId,
        projectRoot: this.projectRoot,
      });
      this.#validateState(initialState);
      await this.#writeJsonAtomic(this.stateFile, initialState);
      return deepClone(initialState);
    } finally {
      await release();
    }
  }

  async transact(
    { expectedRevision, eventType, actor = "agent", goalId = null },
    mutator,
  ) {
    invariant(
      Number.isInteger(expectedRevision) && expectedRevision >= 0,
      "INVALID_EXPECTED_REVISION",
      "expectedRevision must be a non-negative integer.",
      { expectedRevision },
    );
    invariant(
      typeof eventType === "string" && eventType.trim().length > 0,
      "INVALID_EVENT_TYPE",
      "eventType must be a non-empty string.",
      { eventType },
    );
    invariant(
      typeof actor === "string" && actor.trim().length > 0,
      "INVALID_ACTOR",
      "actor must be a non-empty string.",
      { actor },
    );
    invariant(
      goalId === null || (typeof goalId === "string" && goalId.trim().length > 0),
      "INVALID_GOAL_ID",
      "goalId must be null or a non-empty string.",
      { goalId },
    );
    invariant(
      typeof mutator === "function",
      "INVALID_MUTATOR",
      "mutator must be a function.",
    );

    await this.read();
    const release = await this.#acquireLock();
    try {
      const current = await this.#readStateFile(this.stateFile);
      invariant(
        current.revision === expectedRevision,
        "REVISION_CONFLICT",
        "Workflow state changed before this transaction could be committed.",
        { expectedRevision, actualRevision: current.revision },
      );

      const draft = deepClone(current);
      const immutableSnapshot = {
        schemaVersion: draft.schemaVersion,
        revision: draft.revision,
        projectId: draft.project?.id,
        projectRoot: draft.project?.root,
        events: deepClone(draft.events),
      };
      const payload = await mutator(draft);

      invariant(
        draft.schemaVersion === immutableSnapshot.schemaVersion,
        "SCHEMA_VERSION_IMMUTABLE",
        "Transactions cannot change schemaVersion.",
      );
      invariant(
        draft.revision === immutableSnapshot.revision,
        "REVISION_IMMUTABLE",
        "Transactions cannot change revision directly.",
      );
      invariant(
        draft.project?.id === immutableSnapshot.projectId &&
          draft.project?.root === immutableSnapshot.projectRoot,
        "PROJECT_IDENTITY_IMMUTABLE",
        "Transactions cannot change projectId or projectRoot.",
      );
      invariant(
        stableStringify(draft.events) === stableStringify(immutableSnapshot.events),
        "EVENTS_IMMUTABLE",
        "Transactions cannot modify the event history directly.",
      );

      const nextRevision = current.revision + 1;
      draft.revision = nextRevision;
      const previousEvent = current.events.at(-1) ?? null;
      const unsignedEvent = {
        eventId: newId("event"),
        eventType: eventType.trim(),
        actor: actor.trim(),
        goalId: goalId === null ? null : goalId.trim(),
        timestamp: nowIso(),
        revision: nextRevision,
        prevEventHash: previousEvent?.eventHash ?? null,
        payload: payload === undefined ? null : deepClone(payload),
      };
      const event = {
        ...unsignedEvent,
        eventHash: hashObject(unsignedEvent),
      };
      draft.events.push(event);

      this.#validateState(draft);
      // JSON serialization is deliberately checked before replacing either
      // durable file, so a cyclic or unsupported payload cannot partially
      // commit a transaction.
      JSON.stringify(draft);

      await this.#writeJsonAtomic(this.backupFile, current);
      await this.#writeJsonAtomic(this.stateFile, draft);

      return {
        state: deepClone(draft),
        event: deepClone(event),
        payload,
      };
    } finally {
      await release();
    }
  }

  async #ensureStorage() {
    await mkdir(this.stateDirectory, { recursive: true });
    const resolvedStateDirectory = await realpath(this.stateDirectory);
    assertWithin(
      this.projectRoot,
      resolvedStateDirectory,
      "STATE_DIRECTORY_OUTSIDE_PROJECT",
      "The workflow state directory must stay within projectRoot.",
    );
    invariant(
      path.relative(resolvedStateDirectory, this.stateDirectory) === "",
      "STATE_DIRECTORY_REDIRECTED",
      "The workflow state directory cannot be a symlink or junction.",
      { expected: this.stateDirectory, actual: resolvedStateDirectory },
    );

    await mkdir(this.evidenceDirectory, { recursive: true });
    const resolvedEvidenceDirectory = await realpath(this.evidenceDirectory);
    assertWithin(
      resolvedStateDirectory,
      resolvedEvidenceDirectory,
      "EVIDENCE_DIRECTORY_OUTSIDE_STATE",
      "The evidence directory must stay within the workflow state directory.",
    );
    invariant(
      path.relative(resolvedEvidenceDirectory, this.evidenceDirectory) === "",
      "EVIDENCE_DIRECTORY_REDIRECTED",
      "The evidence directory cannot be a symlink or junction.",
      { expected: this.evidenceDirectory, actual: resolvedEvidenceDirectory },
    );

    for (const writablePath of [
      this.stateFile,
      this.backupFile,
      this.lockFile,
      this.evidenceDirectory,
    ]) {
      assertWithin(
        resolvedStateDirectory,
        writablePath,
        "WRITE_OUTSIDE_STATE_DIRECTORY",
        "WorkflowStore writes are restricted to the workflow state directory.",
      );
    }
  }

  #validateState(state) {
    invariant(
      state && typeof state === "object" && !Array.isArray(state),
      "INVALID_WORKFLOW_STATE",
      "Workflow state must be an object.",
    );
    invariant(
      state.schemaVersion === SCHEMA_VERSION,
      "UNSUPPORTED_SCHEMA_VERSION",
      "Workflow state schemaVersion is not supported.",
      { expected: SCHEMA_VERSION, actual: state.schemaVersion },
    );
    invariant(
      Number.isInteger(state.revision) && state.revision >= 0,
      "INVALID_STATE_REVISION",
      "Workflow state revision must be a non-negative integer.",
      { revision: state.revision },
    );
    invariant(
      state.project?.id === this.projectId,
      "PROJECT_ID_MISMATCH",
      "Workflow state belongs to a different projectId.",
      { expected: this.projectId, actual: state.project?.id },
    );
    invariant(
      state.project?.root === this.projectRoot,
      "PROJECT_ROOT_MISMATCH",
      "Workflow state belongs to a different projectRoot.",
      { expected: this.projectRoot, actual: state.project?.root },
    );
    invariant(
      Array.isArray(state.events),
      "INVALID_EVENT_HISTORY",
      "Workflow state events must be an array.",
    );
    validateEventChain(state);
  }

  async #readStateFile(filePath) {
    const text = await readFile(filePath, "utf8");
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new WorkflowError("INVALID_STATE_JSON", "Workflow state is not valid JSON.", {
        filePath,
        cause: error.message,
      });
    }
    this.#validateState(parsed);
    return deepClone(parsed);
  }

  async #writeJsonAtomic(targetPath, value) {
    assertWithin(
      this.stateDirectory,
      targetPath,
      "WRITE_OUTSIDE_STATE_DIRECTORY",
      "WorkflowStore writes are restricted to the workflow state directory.",
    );
    const bytes = Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
    const temporaryPath = path.join(
      this.stateDirectory,
      `.${path.basename(targetPath)}.${process.pid}.${newId("tmp")}`,
    );
    assertWithin(
      this.stateDirectory,
      temporaryPath,
      "WRITE_OUTSIDE_STATE_DIRECTORY",
      "WorkflowStore temporary files must stay within the workflow state directory.",
    );

    let handle;
    try {
      handle = await open(temporaryPath, "wx", 0o600);
      await handle.writeFile(bytes);
      await handle.sync();
      await handle.close();
      handle = null;
      await this.#renameWithRetry(temporaryPath, targetPath);
    } finally {
      if (handle) {
        await handle.close().catch(() => {});
      }
      await unlink(temporaryPath).catch((error) => {
        if (!isMissingError(error)) {
          throw error;
        }
      });
    }
  }

  async #renameWithRetry(sourcePath, targetPath) {
    let lastError;
    for (const waitMs of RENAME_RETRY_DELAYS_MS) {
      if (waitMs > 0) {
        await delay(waitMs);
      }
      try {
        await rename(sourcePath, targetPath);
        return;
      } catch (error) {
        lastError = error;
        if (!isRetryableRenameError(error)) {
          throw error;
        }
      }
    }
    throw lastError;
  }

  async #acquireLock() {
    await this.#ensureStorage();
    const deadline = Date.now() + this.lockTimeoutMs;
    while (true) {
      const nonce = newId("lock");
      const metadata = {
        projectId: this.projectId,
        pid: process.pid,
        createdAtMs: Date.now(),
        nonce,
      };
      let handle = null;
      let createdLock = false;
      try {
        handle = await open(
          this.lockFile,
          fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY,
          0o600,
        );
        createdLock = true;
        await handle.writeFile(`${JSON.stringify(metadata)}\n`, "utf8");
        await handle.sync();
        await handle.close();
        handle = null;
        return async () => {
          try {
            const current = JSON.parse(await readFile(this.lockFile, "utf8"));
            if (current.nonce === nonce) {
              await unlink(this.lockFile);
            }
          } catch (error) {
            if (!isMissingError(error) && !(error instanceof SyntaxError)) {
              throw error;
            }
          }
        };
      } catch (error) {
        if (handle) {
          await handle.close().catch(() => {});
        }
        if (error?.code !== "EEXIST") {
          if (createdLock) {
            await unlink(this.lockFile).catch(() => {});
          }
          throw error;
        }
      }

      const removedStaleLock = await this.#removeStaleLockIfSafe();
      if (removedStaleLock) {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new WorkflowError(
          "LOCK_TIMEOUT",
          "Timed out waiting for the workflow state lock.",
          { lockFile: this.lockFile, lockTimeoutMs: this.lockTimeoutMs },
        );
      }
      await delay(LOCK_POLL_INTERVAL_MS);
    }
  }

  async #removeStaleLockIfSafe() {
    assertWithin(
      this.stateDirectory,
      this.lockFile,
      "LOCK_OUTSIDE_STATE_DIRECTORY",
      "Workflow lock must stay within the workflow state directory.",
    );

    let lockStats;
    try {
      lockStats = await lstat(this.lockFile);
    } catch (error) {
      if (isMissingError(error)) {
        return false;
      }
      throw error;
    }
    invariant(
      lockStats.isFile() && !lockStats.isSymbolicLink(),
      "UNSAFE_LOCK_FILE",
      "Workflow lock must be a regular file.",
      { lockFile: this.lockFile },
    );

    const firstRead = await readFile(this.lockFile, "utf8").catch((error) => {
      if (isMissingError(error)) {
        return null;
      }
      throw error;
    });
    if (firstRead === null) {
      return false;
    }

    let metadata = null;
    try {
      metadata = JSON.parse(firstRead);
    } catch {
      // A malformed lock may be recovered only after the same explicit stale
      // timeout as a valid lock owned by a dead process.
    }
    const createdAtMs = Number.isFinite(metadata?.createdAtMs)
      ? metadata.createdAtMs
      : lockStats.mtimeMs;
    const ageMs = Date.now() - Math.max(createdAtMs, lockStats.mtimeMs);
    if (ageMs < this.lockTimeoutMs) {
      return false;
    }
    if (Number.isInteger(metadata?.pid) && this.#isProcessAlive(metadata.pid)) {
      return false;
    }

    const secondRead = await readFile(this.lockFile, "utf8").catch((error) => {
      if (isMissingError(error)) {
        return null;
      }
      throw error;
    });
    if (secondRead === null || secondRead !== firstRead) {
      return false;
    }
    await unlink(this.lockFile).catch((error) => {
      if (!isMissingError(error)) {
        throw error;
      }
    });
    return true;
  }

  #isProcessAlive(pid) {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error?.code === "EPERM";
    }
  }
}
