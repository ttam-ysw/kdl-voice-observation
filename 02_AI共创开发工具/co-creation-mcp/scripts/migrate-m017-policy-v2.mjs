// Explicitly authorized, one-off M017 maintenance. Not a model-facing MCP tool.
import { constants } from "node:fs";
import { copyFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gatePolicyFor, hashObject, invariant, nowIso, sha256 } from "../src/contracts.mjs";
import { WorkflowStore } from "../src/store.mjs";
import { WorkflowService } from "../src/workflow-service.mjs";
import { summarizeWorkflowResult } from "../src/mcp-presenter.mjs";

export const AUTHORIZATION = "我希望M017也采用新流程，因为现在M017只是进入了一个初步的状态。";
export const MIGRATION_ID = "M017_UI1_POLICY_V2_20260910";
const EXPECTED_REVISION = 442;
const EXPECTED_FILE_HASH = "de2d5347fa18db7b6221a2dfa98b12cea525f13bdfc9fd06715de54a724ad9db";
const PROJECT_ID = "kdl-intelligent-observation";

export function migrateM017Projection(state, { userMessage } = {}) {
  invariant(userMessage === AUTHORIZATION, "MIGRATION_AUTHORIZATION_REQUIRED", "This migration requires the recorded explicit M017 exception.");
  invariant(state.project.id === PROJECT_ID && state.revision === EXPECTED_REVISION,
    "MIGRATION_SNAPSHOT_CHANGED", "Reinspect the project before migrating a different revision.");
  invariant(state.pendingGate == null, "PENDING_GATE_BLOCKS_MIGRATION", "Resolve the existing human gate first.");
  const goal = state.currentGoal;
  invariant(goal?.id === "M017" && goal.uiImpactLevel === 1 && goal.stage === "GOAL_CONFIRMED" && goal.iteration === 1,
    "MIGRATION_STAGE_CHANGED", "Only the inspected initial M017 goal is eligible.");
  invariant((goal.gatePolicyVersion ?? 1) === 1 && !goal.gatePolicyMigration,
    "MIGRATION_ALREADY_APPLIED", "The goal already has a different policy or migration.");
  invariant(goal.uiContext?.designSource === "AI_AUTONOMOUS" && goal.uiContext.sourceDecision != null &&
    goal.humanDecisions.some(item => item.gateType === "GOAL_CONFIRMATION" && item.decision === "ACCEPT"),
    "MIGRATION_GOAL_NOT_CONFIRMED", "Existing goal confirmation and autonomous source choice are required.");
  invariant(goal.uiContext.designApproval == null && goal.currentDemoId == null && goal.frontendDemos.length === 0 &&
    goal.verification.attempts.length === 0 && goal.acceptance == null,
    "MIGRATION_EVIDENCE_EXISTS", "This one-off migration does not alter reviewed designs, Demos, evidence or final acceptance.");
  invariant(!goal.verification.requirements.some(item => item.type === "DESIGN_REVIEW"),
    "MIGRATION_REQUIREMENTS_CHANGED", "The original goal must not already contain an internal design check.");

  const beforeGoalHash = hashObject(goal);
  const previousPolicy = gatePolicyFor(goal);
  const at = nowIso();
  goal.gatePolicyVersion = 2;
  goal.verification.requirements.unshift({ type: "DESIGN_REVIEW", required: true });
  goal.gatePolicyMigration = { id: MIGRATION_ID, fromVersion: 1, toVersion: 2,
    requestedBy: "user", userMessage, migratedAt: at, fromRevision: EXPECTED_REVISION };
  goal.updatedAt = at;
  return { migrationId: MIGRATION_ID, goalId: goal.id, authorization: { userMessage },
    previousPolicy, nextPolicy: gatePolicyFor(goal), beforeGoalHash, afterGoalHash: hashObject(goal),
    addedVerification: "DESIGN_REVIEW", humanAcceptanceCreated: false };
}

async function main() {
  const args = process.argv.slice(2);
  invariant(args.length === 0 || (args.length === 1 && args[0] === "--apply"), "INVALID_ARGUMENT", "Use no arguments for preview or --apply for the authorized migration.");
  const projectRoot = fileURLToPath(new URL("../../../", import.meta.url));
  const statePath = path.join(projectRoot, ".co-creation", "workflow.json");
  const originalBytes = await readFile(statePath);
  const original = JSON.parse(originalBytes);
  if (original.currentGoal?.id === "M017" && original.currentGoal.gatePolicyVersion === 2 &&
      original.currentGoal.gatePolicyMigration?.id === MIGRATION_ID) {
    console.log(JSON.stringify({ applied: false, alreadyMigrated: true, revision: original.revision }));
    return;
  }
  invariant(sha256(originalBytes) === EXPECTED_FILE_HASH, "MIGRATION_SNAPSHOT_CHANGED", "The inspected workflow bytes changed; no migration performed.");
  const preview = structuredClone(original);
  const payload = migrateM017Projection(preview, { userMessage: AUTHORIZATION });
  if (!args.includes("--apply")) {
    console.log(JSON.stringify({ applied: false, dryRun: true, revision: original.revision, ...payload }));
    return;
  }

  const store = new WorkflowStore({ projectRoot, projectId: PROJECT_ID });
  const validated = await store.read();
  invariant(hashObject(validated) === hashObject(original), "MIGRATION_SNAPSHOT_CHANGED", "State changed before backup.");
  const backupRef = ".co-creation/evidence/M017-policy-v2-before-r442.json";
  const backupPath = path.join(projectRoot, backupRef);
  try {
    await copyFile(statePath, backupPath, constants.COPYFILE_EXCL);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  invariant(sha256(await readFile(backupPath)) === EXPECTED_FILE_HASH, "MIGRATION_BACKUP_MISMATCH", "Backup must match inspected bytes.");
  const transaction = await store.transact({ expectedRevision: EXPECTED_REVISION,
    eventType: "GOAL_GATE_POLICY_MIGRATED", actor: "system:authorized-maintenance", goalId: "M017" }, draft => {
    invariant(hashObject(draft) === hashObject(original), "MIGRATION_SNAPSHOT_CHANGED", "State changed before commit.");
    return { ...migrateM017Projection(draft, { userMessage: AUTHORIZATION }), backupRef, beforeFileHash: EXPECTED_FILE_HASH };
  });
  // This read uses current workflow code, without starting an approval server.
  const service = new WorkflowService({ store, approvalServer: {
    issueGate() { throw new Error("Migration never creates approval pages"); }, hasLiveToken() { return false; },
  } });
  const result = summarizeWorkflowResult(await service.getWorkflowState(), { detail: "full" });
  console.log(JSON.stringify({ applied: true, eventId: transaction.event.eventId,
    revision: result.workflow.revision, goalId: result.workflow.currentGoal.id,
    goalHash: result.workflow.currentGoal.goalHash, policy: result.workflow.currentGoal.gatePolicy,
    blockers: result.workflow.blockers, nextActions: result.workflow.nextActions, backupRef,
    afterFileHash: sha256(await readFile(statePath)) }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(`${error.code ?? "ERROR"}: ${error.message}`); process.exitCode = 1; });
}
