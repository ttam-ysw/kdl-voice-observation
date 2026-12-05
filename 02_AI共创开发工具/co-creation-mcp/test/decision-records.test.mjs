import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WorkflowStore } from "../src/store.mjs";
import {
  deriveDecisionIndex,
  prepareDecisionRecord,
  renderDecisionIndex,
  validateDecisionLinks,
} from "../src/decision-records.mjs";

const projectId = "synthetic-decision-project";
const timestamp = "2026-10-06T10:00:00.000Z";
function prepare(input = {}, records = [], options = {}) {
  return prepareDecisionRecord({
    id: `D${records.length + 1}`,
    summary: "Keep synthetic original evidence",
    userMessage: "  TEST ONLY: keep the original synthetic evidence.\n",
    source: { type: "USER_MESSAGE", ref: "synthetic-chat:message-1" },
    ...input,
  }, { projectId, goalIds: ["T1", "T2"], records, recordedAt: timestamp, ...options });
}
function state(records = [], root = "C:/synthetic-project") {
  return {
    revision: records.length,
    project: { id: projectId, root, decisionRecords: records },
    currentGoal: { id: "T1", stage: "DELIVERED", humanDecisions: [] },
    goalHistory: [],
    events: [],
  };
}

test("literal user words/source remain intact and registration never claims human acceptance", () => {
  const original = "  TEST ONLY: do not use the synthetic external design tool.\n";
  const record = prepare({ userMessage: original });
  assert.equal(record.userMessage, original);
  assert.deepEqual(record.source, { type: "USER_MESSAGE", ref: "synthetic-chat:message-1" });
  assert.equal(record.recordedBy, "AI");
  assert.equal(record.isHumanAcceptance, false);
  assert.equal(record.recordedAt, timestamp);
});

test("superseding decisions append history without mutating original records, events or acceptance", () => {
  const first = prepare();
  const signed = { id: "signed-1", gateType: "GOAL_ACCEPTANCE", decision: "ACCEPT", signature: "synthetic-signature" };
  const before = state([first]);
  before.currentGoal.humanDecisions = [signed];
  before.currentGoal.acceptance = signed;
  before.events = [{ eventHash: "synthetic-immutable-event" }];
  const saved = structuredClone(before);
  const replacement = prepare({ summary: "Revised synthetic requirement", supersedes: [first.id] }, before.project.decisionRecords);
  assert.deepEqual(before, saved);
  const index = deriveDecisionIndex({ ...before, project: { ...before.project, decisionRecords: [first, replacement] } });
  assert.deepEqual(index.effective.map(item => item.id), [replacement.id]);
  assert.equal(index.history[0].status, "SUPERSEDED");
  assert.deepEqual(index.history[0].supersededBy, [replacement.id]);
  assert.deepEqual(index.humanGateDecisions, [{ ...signed, goalId: "T1" }]);
  index.history[0].source.ref = "changed generated copy";
  assert.equal(first.source.ref, "synthetic-chat:message-1");
});

test("a goal view includes project requirements and only that goal's decisions", () => {
  const project = prepare();
  const first = prepare({ scope: { type: "GOAL", goalId: "T1" } }, [project]);
  const second = prepare({ scope: { type: "GOAL", goalId: "T2" } }, [project, first]);
  const view = deriveDecisionIndex(state([project, first, second]), { goalId: "T1" });
  assert.deepEqual(view.effective.map(item => item.id), [project.id, first.id]);
  assert.equal(view.goalId, "T1");
  assert.equal(deriveDecisionIndex(state([project, first, second])).effective.length, 3);
});

test("AI proposals never become effective user decisions or replace user intent", () => {
  const first = prepare();
  const proposal = prepare({ kind: "AI_PROPOSAL", source: { type: "AI_PROPOSAL", ref: "synthetic-ai:message-2" } }, [first]);
  const index = deriveDecisionIndex(state([first, proposal]));
  assert.deepEqual(index.effective.map(item => item.id), [first.id]);
  assert.equal(index.proposals[0].status, "PROPOSED");
  assert.throws(() => prepare({ kind: "AI_PROPOSAL", source: proposal.source, supersedes: [first.id] }, [first]), { code: "DECISION_KIND_MISMATCH" });
  assert.throws(() => prepare({ source: proposal.source }), { code: "DECISION_SOURCE_KIND_MISMATCH" });
  assert.throws(() => prepare({ kind: "AI_PROPOSAL" }), { code: "DECISION_SOURCE_KIND_MISMATCH" });
});

test("supersession rejects missing IDs, duplicate replacement, cross-goal scope and cycles", () => {
  const project = prepare();
  assert.throws(() => prepare({ supersedes: ["missing"] }, [project]), { code: "DECISION_NOT_FOUND" });
  assert.throws(() => prepare({ supersedes: [project.id, project.id] }, [project]), { code: "DUPLICATE_SUPERSESSION" });
  assert.throws(() => prepare({ supersedes: [project.id], scope: { type: "GOAL", goalId: "T1" } }, [project]), { code: "DECISION_SCOPE_MISMATCH" });
  const goal = prepare({ scope: { type: "GOAL", goalId: "T1" } }, [project]);
  assert.throws(() => prepare({ supersedes: [goal.id], scope: { type: "GOAL", goalId: "T2" } }, [project, goal]), { code: "DECISION_SCOPE_MISMATCH" });
  const replacement = prepare({ supersedes: [project.id] }, [project]);
  assert.throws(() => prepare({ supersedes: [project.id] }, [project, replacement]), { code: "DECISION_ALREADY_SUPERSEDED" });
  assert.throws(() => prepare({ id: "self", supersedes: ["self"] }), { code: "DECISION_SUPERSESSION_CYCLE" });
  const cyclic = [{ ...project, supersedes: [replacement.id] }, replacement];
  assert.throws(() => deriveDecisionIndex(state(cyclic)), { code: "DECISION_SUPERSESSION_CYCLE" });
});

test("multiple historical requirements may be replaced together, with an intact replacement chain", () => {
  const first = prepare();
  const second = prepare({}, [first]);
  const third = prepare({ supersedes: [first.id, second.id] }, [first, second]);
  const fourth = prepare({ supersedes: [third.id] }, [first, second, third]);
  const index = deriveDecisionIndex(state([first, second, third, fourth]));
  assert.deepEqual(index.effective.map(item => item.id), [fourth.id]);
  assert.deepEqual(index.history.map(item => item.status), ["SUPERSEDED", "SUPERSEDED", "SUPERSEDED", "EFFECTIVE"]);
});

for (const forbidden of ["signature", "acceptance", "gateType", "decidedAt", "isHumanAcceptance"]) {
  test(`requirement registration rejects forged ${forbidden}`, () => {
    assert.throws(() => prepare({ [forbidden]: "synthetic-forgery" }), { code: "SIGNED_DECISION_FIELD_FORBIDDEN" });
  });
}

test("project isolation, duplicate IDs, unknown goals and missing sources are rejected", () => {
  const first = prepare();
  assert.throws(() => prepare({ projectId: "another-project" }), { code: "DECISION_PROJECT_MISMATCH" });
  assert.throws(() => prepare({}, [{ ...first, projectId: "another-project" }]), { code: "DECISION_PROJECT_MISMATCH" });
  assert.throws(() => deriveDecisionIndex(state([{ ...first, projectId: "another-project" }])), { code: "DECISION_PROJECT_MISMATCH" });
  assert.throws(() => prepare({ id: first.id }, [first]), { code: "DUPLICATE_DECISION_ID" });
  assert.throws(() => prepare({ scope: { type: "GOAL", goalId: "unknown" } }), { code: "DECISION_GOAL_NOT_FOUND" });
  assert.throws(() => prepare({ scope: { type: "PROJECT", goalId: "T1" } }), { code: "INVALID_DECISION_SCOPE" });
  assert.throws(() => prepare({ source: undefined }), { code: "DECISION_SOURCE_REQUIRED" });
  assert.throws(() => prepare({ userMessage: " \n" }), { code: "INVALID_DECISION_RECORD" });
  assert.throws(() => prepare({ source: { type: "DOCUMENT", ref: "doc.md", line: 0 } }), { code: "INVALID_DECISION_SOURCE" });
});

test("legacy state needs no migration; rendering stays separate from signed acceptance", () => {
  const legacy = state();
  delete legacy.project.decisionRecords;
  const saved = JSON.stringify(legacy);
  const view = deriveDecisionIndex(legacy);
  assert.deepEqual(view.effective, []);
  assert.equal(JSON.stringify(legacy), saved);
  const markdown = renderDecisionIndex(legacy);
  assert.match(markdown, /co-creation:generated-decision-index:v1/);
  assert.match(markdown, /不是签名人工验收/);
  assert.match(markdown, /暂无登记/);
});

test("generated Markdown displays source and replacement and escapes raw markup", () => {
  const first = prepare({ summary: "<script>synthetic</script>", userMessage: "TEST ONLY: [link](javascript:synthetic)\n# heading" });
  const second = prepare({ supersedes: [first.id], artifactRefs: [{ ref: "report.md", sha256: "synthetic-sha" }] }, [first]);
  const markdown = renderDecisionIndex(state([first, second]));
  assert.ok(!markdown.includes("<script>"));
  assert.ok(!markdown.includes("[link](javascript:"));
  assert.match(markdown, /替代：D1/);
  assert.match(markdown, /后续替代：D2/);
  assert.match(markdown, /report\.md/);
  assert.match(markdown, /synthetic-chat:message-1/);
});

async function fixture(t) {
  const testDirectory = fileURLToPath(new URL("../test-artifacts/", import.meta.url));
  await mkdir(testDirectory, { recursive: true });
  const root = await mkdtemp(path.join(testDirectory, "decision-records-"));
  const outside = await mkdtemp(path.join(testDirectory, "decision-records-outside-"));
  t.after(async () => {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
    await rm(outside, { recursive: true, force: true, maxRetries: 5 });
  });
  await writeFile(path.join(root, "report.md"), "Synthetic decision evidence");
  await writeFile(path.join(outside, "external.md"), "Synthetic outside file");
  return { root, outside };
}

test("local artifact and document-source links are checked without changing manual notes", async t => {
  const { root } = await fixture(t);
  const manual = path.join(root, "manual.md");
  await writeFile(manual, "Preserved synthetic hand-authored notes");
  const record = prepare({ artifactRefs: ["report.md", { ref: "manual.md", sha256: "synthetic" }], source: { type: "DOCUMENT", ref: "report.md", line: 1 } });
  const value = state([record], root);
  const saved = structuredClone(value);
  const result = await validateDecisionLinks(value);
  assert.equal(result.checkedCount, 2);
  assert.equal(result.valid, true);
  assert.deepEqual(value, saved);
  renderDecisionIndex(value);
  assert.equal(await readFile(manual, "utf8"), "Preserved synthetic hand-authored notes");
});

test("missing, directory, traversal, external-root and network artifact links fail honestly", async t => {
  const { root, outside } = await fixture(t);
  await mkdir(path.join(root, "directory"));
  const record = prepare({ artifactRefs: ["missing.md", "directory", "../outside.md", path.join(outside, "external.md"), "https://example.invalid/report", "http://127.0.0.1:12345/report"] });
  const result = await validateDecisionLinks(state([record], root));
  assert.equal(result.checkedCount, 6);
  assert.equal(result.valid, false);
  assert.ok(result.links.every(link => !link.valid));
  assert.deepEqual(result.links.map(link => link.code), ["ARTIFACT_NOT_FOUND", "ARTIFACT_NOT_FILE", "ARTIFACT_OUTSIDE_PROJECT", "ARTIFACT_OUTSIDE_PROJECT", "UNSUPPORTED_ARTIFACT_URL", "LOOPBACK_URL_NOT_ALLOWED"]);
  await assert.rejects(validateDecisionLinks(state([record], root), { projectRoot: outside }), { code: "DECISION_PROJECT_ROOT_MISMATCH" });
});

test("local directory junctions cannot make decision links escape the project", async t => {
  const { root, outside } = await fixture(t);
  await symlink(outside, path.join(root, "redirect"), process.platform === "win32" ? "junction" : "dir");
  const record = prepare({ artifactRefs: ["redirect/external.md"] });
  const result = await validateDecisionLinks(state([record], root));
  assert.equal(result.valid, false);
  assert.equal(result.links[0].code, "ARTIFACT_OUTSIDE_PROJECT");
});

test("a decision record persists using existing atomic revision transactions without rewriting signed events", async t => {
  const { root } = await fixture(t);
  const store = new WorkflowStore({ projectRoot: root, projectId });
  await store.read();
  const first = await store.transact({ expectedRevision: 0, eventType: "SYNTHETIC_LEGACY_EVENT", actor: "human" }, draft => {
    draft.currentGoal = { id: "T1", humanDecisions: [{ id: "signed-1", signature: "unchanged-synthetic-signature" }] };
    return { signature: "unchanged-synthetic-signature" };
  });
  const oldEvent = structuredClone(first.state.events[0]);
  const record = prepare();
  await store.transact({ expectedRevision: 1, eventType: "PROJECT_DECISION_RECORDED", actor: "ai" }, draft => {
    draft.project.decisionRecords = [...(draft.project.decisionRecords ?? []), record];
    return { decisionRecord: record };
  });
  const restart = new WorkflowStore({ projectRoot: root, projectId });
  const persisted = await restart.read();
  assert.equal(persisted.revision, 2);
  assert.deepEqual(persisted.events[0], oldEvent);
  assert.equal(persisted.currentGoal.humanDecisions[0].signature, "unchanged-synthetic-signature");
  assert.deepEqual(persisted.project.decisionRecords, [record]);
  await assert.rejects(store.transact({ expectedRevision: 1, eventType: "STALE_DECISION" }, () => null), { code: "REVISION_CONFLICT" });
});
