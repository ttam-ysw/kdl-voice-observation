import assert from "node:assert/strict";
import test from "node:test";
import { AUTHORIZATION, migrateM017Projection } from "../scripts/migrate-m017-policy-v2.mjs";
import { gatePolicyFor } from "../src/contracts.mjs";
import { WorkflowService } from "../src/workflow-service.mjs";

function fixture() {
  return { project: { id: "kdl-intelligent-observation", currentUiBaselineRef: { ref: "baseline.md", sha256: "baseline" } },
    revision: 442, events: [{ eventId: "test-old-event", signature: "unchanged" }],
    goalHistory: [{ id: "M016", acceptance: { signature: "keep" } }], candidateGoals: [], pendingGate: null,
    currentGoal: { id: "M017", title: "Fictitious migration fixture", uiImpactLevel: 1, stage: "GOAL_CONFIRMED", iteration: 1,
      scope: ["preserved scope"], acceptanceCriteria: [{ id: "AC1", text: "preserved criteria" }], outOfScope: ["preserved exclusion"],
      uiContext: { designSource: "AI_AUTONOMOUS", sourceDecision: { signature: "old-source-choice" }, designApproval: null,
        designProposalArtifacts: [{ ref: "proposal.md", sha256: "proposal" }], baselineRefUsed: { ref: "baseline.md", sha256: "baseline" }, sketchArtifacts: [] },
      humanDecisions: [{ gateType: "GOAL_CONFIRMATION", decision: "ACCEPT", signature: "old-goal-choice" },
        { gateType: "DESIGN_SOURCE", decision: "AI_AUTONOMOUS", signature: "old-source-choice" }],
      currentDemoId: null, frontendDemos: [], acceptance: null,
      verification: { requirements: [{ type: "DEMO_LAUNCH", required: true }, { type: "PERSISTENCE", required: true }], attempts: [] },
      updatedAt: "original" } };
}

test("M017 explicit migration only changes policy metadata and adds an unpassed internal design requirement", async () => {
  const state = fixture();
  const before = structuredClone(state);
  const payload = migrateM017Projection(state, { userMessage: AUTHORIZATION });
  assert.equal(payload.humanAcceptanceCreated, false);
  assert.equal(payload.authorization.userMessage, AUTHORIZATION);
  assert.deepEqual(gatePolicyFor(state.currentGoal).humanGates, ["GOAL_CONFIRMATION", "GOAL_ACCEPTANCE"]);
  assert.deepEqual(state.currentGoal.verification.requirements.slice(1), before.currentGoal.verification.requirements);
  const normalized = structuredClone(state);
  delete normalized.currentGoal.gatePolicyVersion;
  delete normalized.currentGoal.gatePolicyMigration;
  normalized.currentGoal.verification.requirements.shift();
  normalized.currentGoal.updatedAt = before.currentGoal.updatedAt;
  assert.deepEqual(normalized, before, "All other state and original human signatures remain exact");
  const service = new WorkflowService({ store: { read: async () => state, transact() { throw Error("read only"); }, hashArtifactRefs() { throw Error("read only"); } },
    approvalServer: { issueGate() { throw Error("no pages"); }, hasLiveToken: () => false } });
  const result = await service.getWorkflowState();
  assert.equal(result.currentGoal.stage, "GOAL_CONFIRMED");
  assert.deepEqual(result.nextActions, [{ action: "RECORD_VERIFICATION", types: ["DESIGN_REVIEW"] }]);
  assert.equal(result.derived.verificationMatrix[0].status, "NOT_RUN");
});

test("M017 migration rejects unauthorized, concurrent or advanced states without changing them", () => {
  const invalidStates = [
    state => { state.project.id = "different-project"; },
    state => { state.revision++; },
    state => { state.currentGoal.id = "M018"; },
    state => { state.currentGoal.uiImpactLevel = 2; },
    state => { state.currentGoal.stage = "IMPLEMENTING"; },
    state => { state.currentGoal.iteration = 2; },
    state => { state.pendingGate = { id: "pending" }; },
    state => { state.currentGoal.gatePolicyVersion = 2; },
    state => { state.currentGoal.uiContext.designSource = "USER_WILL_DRAW"; },
    state => { state.currentGoal.humanDecisions = []; },
    state => { state.currentGoal.uiContext.designApproval = { signature: "accepted" }; },
    state => { state.currentGoal.frontendDemos.push({ id: "demo" }); },
    state => { state.currentGoal.verification.attempts.push({ type: "PERSISTENCE", result: "PASSED" }); },
    state => { state.currentGoal.acceptance = { signature: "accepted" }; },
  ];
  for (const change of invalidStates) {
    const state = fixture(); change(state);
    const before = structuredClone(state);
    assert.throws(() => migrateM017Projection(state, { userMessage: AUTHORIZATION }));
    assert.deepEqual(state, before);
  }
  for (const userMessage of [undefined, "可以", "只影响新目标"]) {
    const state = fixture(); const before = structuredClone(state);
    assert.throws(() => migrateM017Projection(state, { userMessage }), error => error.code === "MIGRATION_AUTHORIZATION_REQUIRED");
    assert.deepEqual(state, before);
  }
});
