import assert from "node:assert/strict";
import test from "node:test";
import { AUTHORIZATION, migrateM021Projection } from "../scripts/migrate-m021-policy-v3.mjs";
import { gatePolicyFor, hashObject } from "../src/contracts.mjs";
import { WorkflowService } from "../src/workflow-service.mjs";

function fixture() {
  const criteria = [{ id: "AC1", text: "Keep evidence and finish device verification" }];
  const proposal = [{ ref: "proposal.md", sha256: "proposal" }];
  const baseline = { ref: "baseline.md", sha256: "baseline" };
  const basis = { goalId: "M021", goalIteration: 6, acceptanceCriteriaHash: hashObject(criteria),
    scope: ["UI work"], outOfScope: ["data deletion"], designProposalArtifacts: proposal,
    baselineRefUsed: baseline, designSource: "AI_AUTONOMOUS" };
  const approval = { id: "decision_1b9b07f6dd794f058860ac971d9db6f8", gateType: "DESIGN_APPROVAL",
    decision: "ACCEPT", signature: "synthetic-design-signature", decidedAt: "2026-09-16T08:25:02.602Z", basis };
  const accepted = { id: "decision_45a01068480b4968bed73ba13d4a96bd", gateType: "UI_DEMO_ACCEPTANCE",
    decision: "ACCEPT", signature: "synthetic-demo-signature", decidedAt: "2026-09-16T09:04:55.147Z", basis };
  return JSON.parse(JSON.stringify({ project: { id: "kdl-intelligent-observation", currentUiBaselineRef: baseline }, revision: 651,
    pendingGate: null, events: [{ eventId: "historical-event", eventHash: "keep" }],
    goalHistory: [{ id: "M020", gatePolicyVersion: 2, acceptance: { signature: "keep" } }], candidateGoals: [{ id: "M022" }],
    currentGoal: { id: "M021", title: "Synthetic migration fixture", gatePolicyVersion: 2, uiImpactLevel: 2,
      stage: "IMPLEMENTING", iteration: 7, scope: basis.scope, outOfScope: basis.outOfScope,
      acceptanceCriteria: criteria, acceptance: null, updatedAt: "before",
      uiContext: { designSource: "AI_AUTONOMOUS", sourceDecision: { signature: "keep" }, designApproval: approval,
        designProposalArtifacts: proposal, baselineRefUsed: baseline },
      frontendDemos: [{ id: "M021-paint-r6-confirmed-design", iteration: 6, acceptance: accepted },
        { id: "m021-r7-latest-record-revoke", iteration: 7, acceptance: null }], currentDemoId: "m021-r7-latest-record-revoke",
      humanDecisions: [{ gateType: "GOAL_CONFIRMATION", decision: "ACCEPT", signature: "keep" }, approval, accepted],
      feedbackHistory: [{ id: "feedback_30f8299b2c6241aab375a3c47bd1e842", classification: "WITHIN_SCOPE_REVISION",
        recordedAt: "2026-09-16T13:56:32.796Z" }],
      verification: { requirements: [{ type: "DEMO_LAUNCH", required: true }, { type: "ANDROID_REAL_DEVICE", required: true }],
        attempts: [{ id: "passed-ui", type: "DEMO_LAUNCH", iteration: 7, result: "PASSED", demoId: "m021-r7-latest-record-revoke" },
          { id: "old-device", type: "ANDROID_REAL_DEVICE", iteration: 6, result: "PASSED" }] } } }));
}

test("M021 migration preserves every field except policy and migration metadata", () => {
  const state = fixture(); const before = structuredClone(state);
  const result = migrateM021Projection(state, { userMessage: AUTHORIZATION });
  assert.equal(result.humanAcceptanceCreated, false);
  assert.equal(result.directionCarryover.designDecisionId, before.currentGoal.uiContext.designApproval.id);
  assert.deepEqual(gatePolicyFor(state.currentGoal).humanGates, ["GOAL_CONFIRMATION", "DESIGN_DIRECTION", "GOAL_ACCEPTANCE"]);
  assert.equal(state.currentGoal.frontendDemos[1].acceptance, null);
  assert.equal(state.currentGoal.humanDecisions.some(d => d.gateType === "DESIGN_DIRECTION"), false);
  state.currentGoal.gatePolicyVersion = 2;
  state.currentGoal.updatedAt = before.currentGoal.updatedAt;
  delete state.currentGoal.gatePolicyMigration;
  assert.deepEqual(state, before);
});

test("M021 migrated policy removes the repeat Demo gate but retains unperformed device verification", async () => {
  const state = fixture();
  const service = new WorkflowService({ store: { read: async () => state,
    transact() { throw Error("Read only"); }, hashArtifactRefs() { throw Error("Read only"); } }, approvalServer: {
    issueGate() { throw Error("No gate may be created"); }, hasLiveToken: () => false,
  } });
  const before = await service.getWorkflowState();
  assert.ok(before.blockers.some(b => b.code === "DEMO_ACCEPTANCE_REQUIRED"));
  migrateM021Projection(state, { userMessage: AUTHORIZATION });
  const after = await service.getWorkflowState();
  assert.equal(after.blockers.some(b => b.code === "DEMO_ACCEPTANCE_REQUIRED"), false);
  assert.equal(after.derived.verificationMatrix.find(v => v.type === "ANDROID_REAL_DEVICE").status, "NOT_RUN");
  assert.equal(after.nextActions[0].action, "RECORD_VERIFICATION");
  assert.equal(after.currentGoal.acceptance, null);
});

test("M021 migration refuses changed, pending, unauthorized or incompatible snapshots atomically", () => {
  const changes = [s => { s.revision++; }, s => { s.project.id = "other"; }, s => { s.currentGoal.id = "M022"; },
    s => { s.pendingGate = { id: "keep" }; }, s => { s.currentGoal.iteration++; },
    s => { s.currentGoal.gatePolicyVersion = 3; }, s => { s.currentGoal.acceptance = { signature: "keep" }; },
    s => { s.currentGoal.uiContext.designApproval = null; }, s => { s.currentGoal.humanDecisions.pop(); },
    s => { s.currentGoal.scope.push("new scope"); }, s => { s.currentGoal.uiContext.designProposalArtifacts[0].sha256 = "changed"; },
    s => { s.currentGoal.feedbackHistory[0].classification = "REDESIGN"; },
    s => { s.currentGoal.frontendDemos[1].acceptance = { signature: "new" }; }];
  for (const change of changes) {
    const state = fixture(); change(state); const before = structuredClone(state);
    assert.throws(() => migrateM021Projection(state, { userMessage: AUTHORIZATION }));
    assert.deepEqual(state, before);
  }
  for (const userMessage of [undefined, "可以", "将 M022 迁移到新流程"]) {
    const state = fixture(); const before = structuredClone(state);
    assert.throws(() => migrateM021Projection(state, { userMessage }), { code: "MIGRATION_AUTHORIZATION_REQUIRED" });
    assert.deepEqual(state, before);
  }
});
