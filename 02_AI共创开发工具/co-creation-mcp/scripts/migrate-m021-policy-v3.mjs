// One explicitly authorized snapshot migration; never a general auto-migration.
import { constants } from "node:fs";
import { copyFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gatePolicyFor, hashObject, invariant, nowIso, sha256 } from "../src/contracts.mjs";
import { WorkflowStore } from "../src/store.mjs";
import { WorkflowService } from "../src/workflow-service.mjs";

export const AUTHORIZATION = "将 M021 迁移到新流程";
export const MIGRATION_ID = "M021_UI2_POLICY_V3_20260916";
export const EXPECTED_REVISION = 651;
export const EXPECTED_FILE_HASH = "b2bee5cc6cbe52a3b5a659a5d8aa92e5351a87dd77ab2369520425e9fbf2e482";
const PROJECT_ID = "kdl-intelligent-observation";
const DESIGN_DECISION_ID = "decision_1b9b07f6dd794f058860ac971d9db6f8";
const DEMO_DECISION_ID = "decision_45a01068480b4968bed73ba13d4a96bd";
export const BACKUP_REF = ".co-creation/evidence/M021-policy-v3-before-r651.json";
const equal = (a, b) => hashObject(a) === hashObject(b);

export function migrateM021Projection(state, { userMessage } = {}) {
  invariant(userMessage === AUTHORIZATION, "MIGRATION_AUTHORIZATION_REQUIRED", "Explicit M021 migration authorization is required.");
  invariant(state.project.id === PROJECT_ID && state.revision === EXPECTED_REVISION,
    "MIGRATION_SNAPSHOT_CHANGED", "Reinspect any changed snapshot; never rebase this migration automatically.");
  invariant(state.pendingGate == null, "PENDING_GATE_BLOCKS_MIGRATION", "An existing human gate must not be silently invalidated.");
  const goal = state.currentGoal;
  invariant(goal?.id === "M021" && goal.uiImpactLevel === 2 && goal.gatePolicyVersion === 2 &&
    goal.stage === "IMPLEMENTING" && goal.iteration === 7 && !goal.acceptance && !goal.gatePolicyMigration,
  "MIGRATION_STAGE_CHANGED", "Only the inspected, unfinished M021 UI2 v2 iteration 7 is eligible.");
  const approval = goal.uiContext?.designApproval;
  const acceptedDemo = goal.frontendDemos.find(demo => demo.id === "M021-paint-r6-confirmed-design");
  const demoDecision = acceptedDemo?.acceptance;
  const currentDemo = goal.frontendDemos.find(demo => demo.id === goal.currentDemoId);
  invariant(approval?.id === DESIGN_DECISION_ID && approval.gateType === "DESIGN_APPROVAL" && approval.decision === "ACCEPT" &&
    demoDecision?.id === DEMO_DECISION_ID && demoDecision.gateType === "UI_DEMO_ACCEPTANCE" && demoDecision.decision === "ACCEPT" &&
    acceptedDemo.iteration === 6 && approval.basis.goalIteration === 6 && demoDecision.basis.goalIteration === 6 &&
    currentDemo?.id === "m021-r7-latest-record-revoke" && currentDemo.iteration === 7 && currentDemo.acceptance == null,
  "MIGRATION_DECISION_MISMATCH", "The real iteration-6 approvals and unaccepted iteration-7 Demo must be preserved.");
  invariant(goal.humanDecisions.some(d => d.gateType === "GOAL_CONFIRMATION" && d.decision === "ACCEPT"),
    "MIGRATION_GOAL_NOT_CONFIRMED", "Original goal confirmation is required.");
  for (const decision of [approval, demoDecision]) {
    invariant(decision.signature && goal.humanDecisions.some(d => equal(d, decision)),
      "MIGRATION_DECISION_MISMATCH", "Carryover must reference an unchanged original signed decision.");
    invariant(decision.basis.goalId === goal.id && decision.basis.acceptanceCriteriaHash === hashObject(goal.acceptanceCriteria) &&
      equal(decision.basis.scope, goal.scope) && equal(decision.basis.outOfScope, goal.outOfScope) &&
      equal(decision.basis.designProposalArtifacts, goal.uiContext.designProposalArtifacts) &&
      equal(decision.basis.baselineRefUsed, goal.uiContext.baselineRefUsed) &&
      decision.basis.designSource === goal.uiContext.designSource,
    "MIGRATION_DESIGN_CHANGED", "Goal and design materials must still match the accepted direction.");
  }
  const laterFeedback = goal.feedbackHistory.filter(item => item.recordedAt > demoDecision.decidedAt);
  invariant(laterFeedback.length === 1 && laterFeedback[0].classification === "WITHIN_SCOPE_REVISION" &&
    laterFeedback[0].id === "feedback_30f8299b2c6241aab375a3c47bd1e842",
  "MIGRATION_FEEDBACK_CHANGED", "Only the inspected within-scope iteration-7 revision may retain the approved direction.");

  const beforeGoalHash = hashObject(goal);
  const previousPolicy = gatePolicyFor(goal);
  goal.gatePolicyVersion = 3;
  goal.gatePolicyMigration = {
    id: MIGRATION_ID, fromVersion: 2, toVersion: 3, fromRevision: EXPECTED_REVISION,
    requestedBy: "user", userMessage, migratedAt: nowIso(),
    directionCarryover: {
      kind: "EXISTING_DESIGN_AND_DEMO_DECISIONS",
      designDecisionId: approval.id, demoDecisionId: demoDecision.id, acceptedDemoId: acceptedDemo.id,
      feedbackId: laterFeedback[0].id,
      note: "Preserve original decisions verbatim as direction evidence; no new DESIGN_DIRECTION or iteration-7 Demo acceptance is fabricated.",
    },
  };
  goal.updatedAt = goal.gatePolicyMigration.migratedAt;
  return { migrationId: MIGRATION_ID, goalId: goal.id, authorization: { userMessage }, previousPolicy,
    nextPolicy: gatePolicyFor(goal), beforeGoalHash, afterGoalHash: hashObject(goal),
    directionCarryover: goal.gatePolicyMigration.directionCarryover, humanAcceptanceCreated: false };
}

function inspectPreservation(before, after) {
  const normalized = structuredClone(after);
  normalized.currentGoal.gatePolicyVersion = before.currentGoal.gatePolicyVersion;
  normalized.currentGoal.updatedAt = before.currentGoal.updatedAt;
  delete normalized.currentGoal.gatePolicyMigration;
  normalized.revision = before.revision;
  normalized.events = normalized.events.slice(0, before.events.length);
  invariant(equal(normalized, before), "MIGRATION_UNEXPECTED_CHANGE", "All other goals, history, evidence and signatures must remain exact.");
}

export async function runMigration({ projectRoot, apply = false }) {
  const statePath = path.join(projectRoot, ".co-creation", "workflow.json");
  const originalBytes = await readFile(statePath);
  const original = JSON.parse(originalBytes);
  if (original.currentGoal?.id === "M021" && original.currentGoal.gatePolicyVersion === 3 &&
      original.currentGoal.gatePolicyMigration?.id === MIGRATION_ID) {
    return { applied: false, alreadyMigrated: true, revision: original.revision };
  }
  invariant(sha256(originalBytes) === EXPECTED_FILE_HASH, "MIGRATION_SNAPSHOT_CHANGED", "Workflow bytes changed; no write performed.");
  const preview = structuredClone(original);
  const payload = migrateM021Projection(preview, { userMessage: AUTHORIZATION });
  inspectPreservation(original, preview);
  const store = new WorkflowStore({ projectRoot, projectId: PROJECT_ID });
  // Rehash current design/baseline; do not rewrite historical artifact snapshots.
  for (const artifact of [...original.currentGoal.uiContext.designProposalArtifacts, original.currentGoal.uiContext.baselineRefUsed]) {
    const [current] = await store.hashArtifactRefs([artifact.ref]);
    invariant(current.sha256 === artifact.sha256, "MIGRATION_ARTIFACT_CHANGED", "The accepted design file changed since registration.");
  }
  if (!apply) return { applied: false, dryRun: true, revision: original.revision, ...payload };
  const transaction = await store.transact({ expectedRevision: EXPECTED_REVISION,
    eventType: "GOAL_GATE_POLICY_MIGRATED", actor: "system:authorized-maintenance", goalId: "M021" }, async draft => {
    invariant(equal(draft, original), "MIGRATION_SNAPSHOT_CHANGED", "Workflow changed before commit.");
    // Exclusive backup made inside the same workflow lock as the commit.
    const backupPath = path.join(projectRoot, BACKUP_REF);
    try { await copyFile(statePath, backupPath, constants.COPYFILE_EXCL); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
    invariant(sha256(await readFile(backupPath)) === EXPECTED_FILE_HASH,
      "MIGRATION_BACKUP_MISMATCH", "The backup must match the exact inspected bytes.");
    const result = migrateM021Projection(draft, { userMessage: AUTHORIZATION });
    inspectPreservation(original, draft);
    return { ...result, backupRef: BACKUP_REF, beforeFileHash: EXPECTED_FILE_HASH };
  });
  inspectPreservation(original, transaction.state);
  const service = new WorkflowService({ store, approvalServer: {
    issueGate() { throw Error("Migration must not create approval pages"); }, hasLiveToken() { return false; },
  } });
  const state = await service.getWorkflowState();
  return { applied: true, migrationRevision: transaction.state.revision, eventId: transaction.event.eventId,
    latestRevision: state.revision, goalId: state.currentGoal.id, policy: gatePolicyFor(state.currentGoal),
    blockers: state.blockers, nextActions: state.nextActions, backupRef: BACKUP_REF,
    humanAcceptanceCreated: false, historicalStatePreserved: true };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  invariant(args.length === 0 || (args.length === 1 && args[0] === "--apply"), "INVALID_ARGUMENT", "Use no arguments for preview or --apply.");
  runMigration({ projectRoot: fileURLToPath(new URL("../../../", import.meta.url)), apply: args.includes("--apply") })
    .then(result => console.log(JSON.stringify(result)))
    .catch(error => { console.error(`${error.code ?? "ERROR"}: ${error.message}`); process.exitCode = 1; });
}
