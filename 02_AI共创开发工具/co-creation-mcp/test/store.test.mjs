import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { WorkflowError } from "../src/contracts.mjs";
import {
  WorkflowStore,
  hashArtifactRefs,
  resolveProjectArtifact,
} from "../src/store.mjs";

async function withProject(run) {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "共创-store-"));
  const projectRoot = path.join(temporaryRoot, "KDL 智能观察-项目");
  await mkdir(projectRoot);
  try {
    await run({ temporaryRoot, projectRoot });
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

test("constructor requires an absolute, existing project directory", async () => {
  assert.throws(
    () => new WorkflowStore({ projectRoot: "relative/project", projectId: "kdl" }),
    (error) => error instanceof WorkflowError && error.code === "INVALID_PROJECT_ROOT",
  );

  const missing = path.join(os.tmpdir(), `missing-${Date.now()}`);
  assert.throws(
    () => new WorkflowStore({ projectRoot: missing, projectId: "kdl" }),
    (error) => error instanceof WorkflowError && error.code === "PROJECT_ROOT_NOT_FOUND",
  );
});

test("read atomically creates a UTF-8 workflow state and evidence directory", async () => {
  await withProject(async ({ projectRoot }) => {
    const store = new WorkflowStore({ projectRoot, projectId: "中文-project" });
    const state = await store.read();

    assert.equal(state.revision, 0);
    assert.equal(state.project.id, "中文-project");
    assert.equal(state.project.root, projectRoot);
    assert.deepEqual(state.events, []);

    const stored = JSON.parse(
      await readFile(path.join(projectRoot, ".co-creation", "workflow.json"), "utf8"),
    );
    assert.deepEqual(stored, state);
    const evidenceStats = await import("node:fs/promises").then(({ stat }) =>
      stat(path.join(projectRoot, ".co-creation", "evidence")),
    );
    assert.equal(evidenceStats.isDirectory(), true);
  });
});

test("transact manages revisions, immutable hash-chained events, backups, and persistence", async () => {
  await withProject(async ({ projectRoot }) => {
    const store = new WorkflowStore({ projectRoot, projectId: "kdl" });
    await store.read();

    const first = await store.transact(
      {
        expectedRevision: 0,
        eventType: "GOAL_CREATED",
        actor: "agent",
        goalId: "M004",
      },
      (draft) => {
        draft.currentGoal = { id: "M004", title: "建立网页工程" };
        return { changed: "currentGoal" };
      },
    );
    assert.equal(first.state.revision, 1);
    assert.equal(first.event.prevEventHash, null);
    assert.equal(first.event.revision, 1);
    assert.deepEqual(first.payload, { changed: "currentGoal" });

    const second = await store.transact(
      { expectedRevision: 1, eventType: "GOAL_CONFIRMED", goalId: "M004" },
      (draft) => {
        draft.currentGoal.confirmed = true;
        draft.project.currentUiBaselineRef = "设计资料/UI基线.md";
        return { confirmed: true };
      },
    );
    assert.equal(second.state.revision, 2);
    assert.equal(second.event.prevEventHash, first.event.eventHash);
    assert.notEqual(second.event.eventHash, first.event.eventHash);

    const restarted = new WorkflowStore({ projectRoot, projectId: "kdl" });
    const persisted = await restarted.read();
    assert.equal(persisted.revision, 2);
    assert.equal(persisted.currentGoal.confirmed, true);
    assert.equal(persisted.project.currentUiBaselineRef, "设计资料/UI基线.md");
    assert.deepEqual(
      persisted.events.map((event) => event.eventHash),
      [first.event.eventHash, second.event.eventHash],
    );

    const backup = JSON.parse(
      await readFile(path.join(projectRoot, ".co-creation", "workflow.json.bak"), "utf8"),
    );
    assert.equal(backup.revision, 1);
  });
});

test("transact rejects stale revisions and direct event history modification", async () => {
  await withProject(async ({ projectRoot }) => {
    const store = new WorkflowStore({ projectRoot, projectId: "kdl" });
    await store.read();
    await store.transact({ expectedRevision: 0, eventType: "FIRST" }, () => null);

    await assert.rejects(
      store.transact({ expectedRevision: 0, eventType: "STALE" }, () => null),
      (error) => error instanceof WorkflowError && error.code === "REVISION_CONFLICT",
    );
    await assert.rejects(
      store.transact({ expectedRevision: 1, eventType: "TAMPER" }, (draft) => {
        draft.events[0].actor = "forged";
      }),
      (error) => error instanceof WorkflowError && error.code === "EVENTS_IMMUTABLE",
    );
    assert.equal((await store.read()).revision, 1);
  });
});

test("read restores a corrupt main file from the last valid backup", async () => {
  await withProject(async ({ projectRoot }) => {
    const store = new WorkflowStore({ projectRoot, projectId: "kdl" });
    await store.read();
    await store.transact({ expectedRevision: 0, eventType: "FIRST" }, (draft) => {
      draft.currentGoal = { id: "M004" };
    });
    await writeFile(
      path.join(projectRoot, ".co-creation", "workflow.json"),
      "{not-json",
      "utf8",
    );

    const recovered = await store.read();
    assert.equal(recovered.revision, 0);
    assert.deepEqual(recovered.events, []);
  });
});

test("a dead stale lock is removed only after the configured timeout", async () => {
  await withProject(async ({ projectRoot }) => {
    const store = new WorkflowStore({
      projectRoot,
      projectId: "kdl",
      lockTimeoutMs: 40,
    });
    await store.read();

    const lockPath = path.join(projectRoot, ".co-creation", "workflow.lock");
    await writeFile(
      lockPath,
      JSON.stringify({
        projectId: "kdl",
        pid: 2_147_483_647,
        createdAtMs: Date.now() - 10_000,
        nonce: "dead-owner",
      }),
      "utf8",
    );
    const staleDate = new Date(Date.now() - 10_000);
    await utimes(lockPath, staleDate, staleDate);

    const result = await store.transact(
      { expectedRevision: 0, eventType: "AFTER_CRASH" },
      (draft) => {
        draft.currentGoal = { id: "M004" };
      },
    );
    assert.equal(result.state.revision, 1);
  });
});

test("project artifact helpers hash Chinese paths and reject missing or escaping paths", async () => {
  await withProject(async ({ temporaryRoot, projectRoot }) => {
    const nestedDirectory = path.join(projectRoot, "设计资料");
    const artifactPath = path.join(nestedDirectory, "手稿一.txt");
    await mkdir(nestedDirectory);
    await writeFile(artifactPath, "按住录音，松开结束。", "utf8");

    const [relativeResult, absoluteResult] = await hashArtifactRefs(
      projectRoot,
      [path.join("设计资料", "手稿一.txt"), artifactPath],
    );
    const expectedHash = createHash("sha256")
      .update(Buffer.from("按住录音，松开结束。", "utf8"))
      .digest("hex");
    assert.equal(relativeResult.kind, "file");
    assert.equal(relativeResult.sha256, expectedHash);
    assert.equal(relativeResult.size, Buffer.byteLength("按住录音，松开结束。"));
    assert.equal(absoluteResult.sha256, expectedHash);

    const store = new WorkflowStore({ projectRoot, projectId: "kdl" });
    const [instanceResult] = await store.hashArtifactRefs(
      [path.join("设计资料", "手稿一.txt")],
      { allowLoopback: false, requireExisting: true },
    );
    assert.equal(instanceResult.sha256, expectedHash);

    await assert.rejects(
      resolveProjectArtifact(projectRoot, path.join("设计资料", "不存在.txt")),
      (error) => error instanceof WorkflowError && error.code === "ARTIFACT_NOT_FOUND",
    );

    const outsidePath = path.join(temporaryRoot, "outside.txt");
    await writeFile(outsidePath, "outside", "utf8");
    await assert.rejects(
      hashArtifactRefs(projectRoot, [outsidePath]),
      (error) => error instanceof WorkflowError && error.code === "ARTIFACT_OUTSIDE_PROJECT",
    );
    await assert.rejects(
      hashArtifactRefs(projectRoot, [path.join("..", "outside.txt")]),
      (error) => error instanceof WorkflowError && error.code === "ARTIFACT_OUTSIDE_PROJECT",
    );
  });
});

test("loopback URLs are opt-in and non-loopback URLs are rejected", async () => {
  await withProject(async ({ projectRoot }) => {
    await assert.rejects(
      resolveProjectArtifact(projectRoot, "http://127.0.0.1:4173/demo"),
      (error) => error instanceof WorkflowError && error.code === "LOOPBACK_URL_NOT_ALLOWED",
    );
    const loopback = await resolveProjectArtifact(
      projectRoot,
      "http://localhost:4173/demo",
      { allowLoopbackUrl: true },
    );
    assert.deepEqual(loopback, {
      kind: "url",
      ref: "http://localhost:4173/demo",
      url: "http://localhost:4173/demo",
      sha256: null,
      size: null,
    });
    await assert.rejects(
      resolveProjectArtifact(projectRoot, "https://example.com/demo", {
        allowLoopback: true,
      }),
      (error) => error instanceof WorkflowError && error.code === "UNSUPPORTED_ARTIFACT_URL",
    );
  });
});
