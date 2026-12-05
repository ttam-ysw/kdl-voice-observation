import assert from "node:assert/strict";
import test from "node:test";

import {
  WorkflowError,
  createInitialState,
  deepClone,
  sha256,
} from "../src/contracts.mjs";
import { WorkflowService } from "../src/workflow-service.mjs";
import { gatePolicyFor } from "../src/contracts.mjs";

class MemoryStore {
  constructor() {
    this.projectId = "kdl-test";
    this.projectRoot = "C:\\workspace\\kdl-test";
    this.state = createInitialState({
      projectId: this.projectId,
      projectRoot: this.projectRoot,
    });
  }

  async read() {
    return deepClone(this.state);
  }

  async transact(meta, mutator) {
    if (this.state.revision !== meta.expectedRevision) {
      throw new WorkflowError(
        "REVISION_CONFLICT",
        "Workflow state changed before commit.",
        { expectedRevision: meta.expectedRevision, actualRevision: this.state.revision },
      );
    }
    const draft = deepClone(this.state);
    const payload = await mutator(draft);
    draft.revision += 1;
    const event = {
      eventId: `event_${draft.revision}`,
      eventType: meta.eventType,
      actor: meta.actor,
      goalId: meta.goalId,
      revision: draft.revision,
      payload: deepClone(payload),
    };
    draft.events.push(event);
    this.state = draft;
    return { state: deepClone(draft), event: deepClone(event), payload };
  }

  async hashArtifactRefs(refs) {
    return refs.map((ref) => ({
      kind: "file",
      ref,
      path: `${this.projectRoot}\\${String(ref).replaceAll("/", "\\")}`,
      relativePath: ref,
      sha256: sha256(ref),
      size: Buffer.byteLength(ref),
    }));
  }

  async resolveProjectArtifact(ref) {
    return (await this.hashArtifactRefs([ref]))[0];
  }
}

class FakeApprovalServer {
  constructor() {
    this.counter = 0;
    this.liveTokens = new Set();
    this.issued = [];
  }

  async issueGate(input) {
    this.counter += 1;
    const tokenHash = `token_hash_${this.counter}`;
    this.liveTokens.add(tokenHash);
    this.issued.push(deepClone({ ...input, tokenHash }));
    return {
      url: `http://127.0.0.1:43123/approval/token-${this.counter}`,
      tokenHash,
    };
  }

  hasLiveToken(tokenHash) {
    return this.liveTokens.has(tokenHash);
  }

  consume(tokenHash) {
    this.liveTokens.delete(tokenHash);
  }
}

function createHarness() {
  const store = new MemoryStore();
  const approval = new FakeApprovalServer();
  // This suite exercises historical v1-v3 behavior; v4 lives in plan-workflow.test.
  const service = new WorkflowService({ store, approvalServer: approval, defaultGatePolicyVersion: 3 });
  return { store, approval, service };
}

function goalInput(level, overrides = {}) {
  return {
    projectId: "kdl-test",
    expectedRevision: overrides.expectedRevision ?? 0,
    goal: {
      id: overrides.id ?? `M00${level + 3}`,
      title: overrides.title ?? "测试小目标",
      scope: overrides.scope ?? ["只完成本轮确认范围"],
      outOfScope: overrides.outOfScope ?? ["不接入真实后端"],
      acceptanceCriteria: overrides.acceptanceCriteria ?? ["产生可检查的验收物"],
      uiAssessment: {
        level,
        rationale: level === 0 ? "不修改可运行界面" : "修改当前网页界面",
        affectedSurfaces: level === 0 ? [] : ["课堂观察主页面"],
        ...(level === 3 ? { baselineChangeSummary: "建立或修改项目UI基线" } : {}),
      },
      verificationRequirements: overrides.verificationRequirements ?? [],
    },
  };
}

async function revision(service) {
  return (await service.getWorkflowState({ projectId: "kdl-test" })).revision;
}

async function request(service, gateType) {
  const state = await service.getWorkflowState({ projectId: "kdl-test" });
  return service.requestGate({
    projectId: "kdl-test",
    goalId: state.currentGoal.id,
    expectedRevision: state.revision,
    gateType,
    reason: `test ${gateType}`,
    pageRequest: { explicit: true, userMessage: "给我验收界面" },
  });
}

async function decide(service, approval, decision, fields = {}) {
  const state = await service.getWorkflowState({
    projectId: "kdl-test",
    includeEvents: true,
  });
  const gate = state.pendingGate;
  assert.ok(gate, "a pending gate is required for a human decision");
  approval.consume(gate.tokenHash);
  return service.handleHumanDecision({
    gateId: gate.id,
    gateType: gate.type,
    projectId: state.project.id,
    goalId: gate.goalId,
    decision,
    fields,
    decidedAt: "2026-09-03T12:00:00.000Z",
    tokenHash: gate.tokenHash,
    signature: `signature-${gate.id}`,
    keyId: "test-key",
  });
}

async function defineAndConfirm(service, approval, level, overrides = {}) {
  await service.defineGoal(goalInput(level, overrides));
  if (overrides.legacy) {
    // Test-only fixture representing a persisted draft from the old release.
    delete service.store.state.currentGoal.gatePolicyVersion;
    service.store.state.currentGoal.verification.requirements = service.store.state.currentGoal.verification.requirements
      .filter((item) => item.type !== "DESIGN_REVIEW");
  }
  await request(service, "GOAL_CONFIRMATION");
  await decide(service, approval, "ACCEPT");
  return service.getWorkflowState({ projectId: "kdl-test" });
}

async function prepareUiImplementation(service, approval, level = 1) {
  let state = await defineAndConfirm(service, approval, level, {
    id: `M_UI_${level}`,
    legacy: level <= 2,
  });
  assert.equal(state.currentGoal.stage, "GOAL_CONFIRMED");

  const designSourceGate = await request(service, "DESIGN_SOURCE");
  assert.deepEqual(
    designSourceGate.state.pendingGate.gate.choices.map((choice) => choice.value),
    ["USER_WILL_DRAW", "AI_AUTONOMOUS", "DEFER"],
  );
  assert.match(
    designSourceGate.state.pendingGate.gate.choices[0].description,
    /对话中直接拖入图片/,
  );
  await decide(service, approval, "USER_WILL_DRAW");
  state = await service.getWorkflowState({ projectId: "kdl-test" });
  await service.updateUiContext({
    projectId: "kdl-test",
    goalId: state.currentGoal.id,
    expectedRevision: state.revision,
    sketchRefs: ["design/sketch-1.png", "design/sketch-2.png"],
    designProposalRef: "design/proposal.html",
    ...(level === 3 ? { candidateBaselineRef: "design/ui-baseline-v1.md" } : {}),
  });
  await request(service, "DESIGN_APPROVAL");
  await decide(service, approval, "ACCEPT");
  state = await service.getWorkflowState({ projectId: "kdl-test" });
  assert.equal(state.currentGoal.stage, "IMPLEMENTING");
  return state;
}

function demoInput(state, id = "demo-1", overrides = {}) {
  return {
    projectId: "kdl-test",
    goalId: state.currentGoal.id,
    expectedRevision: state.revision,
    demo: {
      id,
      entryRef: `demo/${id}/index.html`,
      launchInstruction: "npm run demo，然后在本机浏览器打开页面",
      sourceRefs: [`src/${id}.js`, "src/theme.css"],
      sourceRevision: `source-${state.currentGoal.iteration}`,
      backendMode: "NONE",
      dataMode: "MOCK",
      realApiCalls: false,
      containsSecrets: false,
      usesRealClassroomData: false,
      requestsMicrophone: false,
      externalNetworkRequests: false,
      usesSharedFrontendCode: true,
      coveredStates: ["正常", "加载", "错误"],
      targetViewports: ["390x844", "430x932"],
      ...overrides,
    },
  };
}

async function passCurrentRequirements(service) {
  let state = await service.getWorkflowState({ projectId: "kdl-test" });
  for (const requirement of state.currentGoal.verification.requirements) {
    const environmentKind = requirement.type === "ANDROID_REAL_DEVICE"
      ? "ANDROID_REAL_DEVICE"
      : requirement.type === "IOS_REAL_DEVICE"
        ? "IOS_REAL_DEVICE"
        : requirement.type === "BACKEND_INTEGRATION"
          ? "SERVER_INTEGRATION"
          : "DESKTOP_BROWSER";
    await service.recordVerification({
      projectId: "kdl-test",
      goalId: state.currentGoal.id,
      expectedRevision: state.revision,
      verification: {
        type: requirement.type,
        result: "PASSED",
        source: "AUTOMATED",
        environment: {
          kind: environmentKind,
          details: "unit-test evidence environment",
        },
        evidenceRefs: [`evidence/${requirement.type}.json`],
        limitations: [],
      },
    });
    state = await service.getWorkflowState({ projectId: "kdl-test" });
  }
  return state;
}

test("M003 level 0 enters IMPLEMENTING only after human goal confirmation", async () => {
  const { service, approval } = createHarness();
  const defined = await service.defineGoal(goalInput(0, {
    id: "M003",
    title: "冻结极简第一版需求",
  }));
  assert.equal(defined.state.currentGoal.stage, "GOAL_DRAFT");

  const gate = await request(service, "GOAL_CONFIRMATION");
  assert.equal(gate.state.currentGoal.stage, "GOAL_DRAFT");
  assert.equal(gate.state.pendingGate.type, "GOAL_CONFIRMATION");

  const accepted = await decide(service, approval, "ACCEPT");
  assert.equal(accepted.state.currentGoal.stage, "IMPLEMENTING");
  assert.equal(accepted.state.currentGoal.uiContext, null);
  assert.match(accepted.event.actor, /^human:/);
  assert.ok(accepted.state.currentGoal.humanDecisions[0].signature);
});

test("a draft returned for changes can be revised without losing the human decision", async () => {
  const { service, approval } = createHarness();
  await service.defineGoal(goalInput(0, { id: "M003", title: "初稿" }));
  await request(service, "GOAL_CONFIRMATION");
  const returned = await decide(service, approval, "CHANGES");
  assert.equal(returned.state.currentGoal.stage, "GOAL_DRAFT");

  const revised = await service.defineGoal(goalInput(0, {
    id: "M003",
    title: "修订稿",
    expectedRevision: returned.state.revision,
  }));
  assert.equal(revised.state.currentGoal.title, "修订稿");
  assert.equal(revised.state.currentGoal.humanDecisions.length, 1);
  assert.equal(revised.state.currentGoal.humanDecisions[0].decision, "CHANGES");
});

test("UI verification depth scales with impact while every level checks Demo and visual consistency", async () => {
  const expectedByLevel = {
    1: ["DESIGN_REVIEW", "DEMO_LAUNCH", "NO_BACKEND_DEPENDENCY", "AFFECTED_UI_STATES", "VISUAL_CONSISTENCY"],
    2: [
      "DEMO_LAUNCH",
      "NO_BACKEND_DEPENDENCY",
      "AFFECTED_UI_STATES",
      "VISUAL_CONSISTENCY",
      "INTERACTION_FLOW",
      "RESPONSIVE_LAYOUT",
      "ACCESSIBILITY_BASIC",
    ],
    3: [
      "DEMO_LAUNCH",
      "NO_BACKEND_DEPENDENCY",
      "AFFECTED_UI_STATES",
      "VISUAL_CONSISTENCY",
      "INTERACTION_FLOW",
      "RESPONSIVE_LAYOUT",
      "ACCESSIBILITY_BASIC",
      "REPRESENTATIVE_SCREEN_REGRESSION",
    ],
  };

  for (const level of [1, 2, 3]) {
    const { service } = createHarness();
    const result = await service.defineGoal(goalInput(level, { id: `M_LEVEL_${level}` }));
    assert.deepEqual(
      result.state.currentGoal.verification.requirements.map((item) => item.type),
      expectedByLevel[level],
    );
  }
});

test("legacy UI 1 goals retain design-source, sketch and design-approval gates", async () => {
  const { service, approval } = createHarness();
  let state = await defineAndConfirm(service, approval, 1, { id: "M006", legacy: true });

  await assert.rejects(
    () => service.updateUiContext({
      projectId: "kdl-test",
      goalId: "M006",
      expectedRevision: state.revision,
      designProposalRef: "design/proposal.html",
    }),
    (error) => error.code === "DESIGN_SOURCE_REQUIRED",
  );

  await request(service, "DESIGN_SOURCE");
  await decide(service, approval, "USER_WILL_DRAW");
  state = await service.getWorkflowState({ projectId: "kdl-test" });
  await assert.rejects(
    () => request(service, "DESIGN_APPROVAL"),
    (error) =>
      error.code === "GATE_BLOCKED" &&
      error.details.blockers.some((blocker) => blocker.code === "DESIGN_SOURCE_UNRESOLVED"),
  );

  await service.updateUiContext({
    projectId: "kdl-test",
    goalId: "M006",
    expectedRevision: state.revision,
    sketchRefs: ["design/user-drawn-sketch.png"],
    designProposalRef: "design/proposal.html",
  });
  await request(service, "DESIGN_APPROVAL");
  const implemented = await decide(service, approval, "ACCEPT");
  assert.equal(implemented.state.currentGoal.stage, "IMPLEMENTING");
  assert.equal(implemented.state.currentGoal.uiContext.designSource, "USER_WILL_DRAW");
  assert.equal(implemented.state.currentGoal.uiContext.sketchArtifacts.length, 1);
});

test("level 1 and 2 designs must cite the current accepted UI baseline when one exists", async () => {
  const { store, service, approval } = createHarness();
  [store.state.project.currentUiBaselineRef] = await store.hashArtifactRefs([
    "design/current-ui-baseline.md",
  ]);
  let state = await defineAndConfirm(service, approval, 2, { id: "M008", legacy: true });
  await request(service, "DESIGN_SOURCE");
  await decide(service, approval, "AI_AUTONOMOUS");
  state = await service.getWorkflowState({ projectId: "kdl-test" });
  await service.updateUiContext({
    projectId: "kdl-test",
    goalId: "M008",
    expectedRevision: state.revision,
    designProposalRef: "design/proposal.html",
  });
  await assert.rejects(
    () => request(service, "DESIGN_APPROVAL"),
    (error) =>
      error.code === "GATE_BLOCKED" &&
      error.details.blockers.some((blocker) => blocker.code === "UI_BASELINE_REFERENCE_REQUIRED"),
  );

  state = await service.getWorkflowState({ projectId: "kdl-test" });
  await service.updateUiContext({
    projectId: "kdl-test",
    goalId: "M008",
    expectedRevision: state.revision,
    baselineRefUsed: "design/current-ui-baseline.md",
  });
  const gate = await request(service, "DESIGN_APPROVAL");
  assert.equal(gate.state.pendingGate.type, "DESIGN_APPROVAL");
});

test("frontend Demo must be mock-only and receives separate Demo and goal acceptance", async () => {
  const { service, approval } = createHarness();
  let state = await prepareUiImplementation(service, approval, 1);

  await assert.rejects(
    () => service.registerFrontendDemo(demoInput(state, "bad-demo", { realApiCalls: true })),
    (error) => error.code === "INVALID_FRONTEND_DEMO_CONTRACT",
  );

  const registered = await service.registerFrontendDemo(demoInput(state));
  assert.equal(registered.state.currentGoal.frontendDemos.length, 1);
  await assert.rejects(
    () => request(service, "UI_DEMO_ACCEPTANCE"),
    (error) => error.code === "GATE_BLOCKED",
  );

  state = await passCurrentRequirements(service);
  await request(service, "UI_DEMO_ACCEPTANCE");
  const demoAccepted = await decide(service, approval, "ACCEPT");
  assert.ok(demoAccepted.state.derived.currentDemo.acceptance);
  assert.equal(demoAccepted.state.currentGoal.stage, "IMPLEMENTING");

  await request(service, "GOAL_ACCEPTANCE");
  state = await service.getWorkflowState({ projectId: "kdl-test" });
  assert.equal(state.currentGoal.stage, "AWAITING_ACCEPTANCE");
  const accepted = await decide(service, approval, "ACCEPT");
  assert.equal(accepted.state.currentGoal.stage, "ACCEPTED");
  assert.ok(accepted.state.currentGoal.acceptance.signature);
});

test("replacing a Demo increments iteration and makes old verification evidence stale", async () => {
  const { service, approval } = createHarness();
  let state = await prepareUiImplementation(service, approval, 1);
  await service.registerFrontendDemo(demoInput(state, "demo-v1"));
  state = await passCurrentRequirements(service);
  assert.ok(state.derived.verificationMatrix.every((item) => item.status === "PASSED"));
  const oldAttemptCount = state.currentGoal.verification.attempts.length;

  const replaced = await service.registerFrontendDemo(demoInput(state, "demo-v2"));
  assert.equal(replaced.state.currentGoal.iteration, 2);
  assert.equal(replaced.state.currentGoal.verification.attempts.length, oldAttemptCount);
  assert.ok(replaced.state.derived.verificationMatrix.every((item) => item.status === "NOT_RUN"));
  assert.ok(replaced.state.derived.verificationMatrix.every((item) => item.staleAttemptCount > 0));
  await assert.rejects(
    () => request(service, "UI_DEMO_ACCEPTANCE"),
    (error) => error.code === "GATE_BLOCKED",
  );
});

test("scope expansion creates a candidate without changing the current goal", async () => {
  const { service, approval } = createHarness();
  const state = await defineAndConfirm(service, approval, 0, { id: "M003" });
  const result = await service.applyFeedbackRoute({
    projectId: "kdl-test",
    goalId: "M003",
    expectedRevision: state.revision,
    classification: "SCOPE_EXPANSION",
    intentChangeBasis: "NEW_SCOPE",
    feedbackSummary: "以后增加实时音量波形",
    aiRationale: "不属于当前需求冻结目标",
    userMessageRef: "turn-123",
    candidateGoal: {
      id: "M-CANDIDATE-WAVEFORM",
      title: "实时音量波形",
      summary: "在录音时显示实时音量波形",
    },
  });

  assert.equal(result.state.currentGoal.id, "M003");
  assert.equal(result.state.currentGoal.stage, "IMPLEMENTING");
  assert.equal(result.state.currentGoal.iteration, 1);
  assert.equal(result.state.candidateGoals.length, 1);
  assert.equal(result.state.candidateGoals[0].id, "M-CANDIDATE-WAVEFORM");
  assert.equal(result.payload.feedback.intentChangeBasis, "NEW_SCOPE");
});

test("implementation fixes cannot be written as feedback routes without a matching intent change", async () => {
  const { service, approval } = createHarness();
  const state = await defineAndConfirm(service, approval, 0, { id: "M-FIX" });
  const common = {
    projectId: "kdl-test",
    goalId: "M-FIX",
    expectedRevision: state.revision,
    classification: "WITHIN_SCOPE_REVISION",
    feedbackSummary: "修复Demo中与既有验收条件不一致的按钮状态",
    aiRationale: "这是实现缺陷，不是用户意图变化",
    userMessageRef: "turn-fix",
  };

  for (const invalid of [
    common,
    { ...common, intentChangeBasis: "CONFIRMED_DESIGN_CHANGE" },
  ]) {
    await assert.rejects(
      () => service.applyFeedbackRoute(invalid),
      (error) => error.code === "FEEDBACK_ROUTE_NOT_APPLICABLE",
    );
  }

  const unchanged = await service.getWorkflowState({ projectId: "kdl-test" });
  assert.equal(unchanged.revision, state.revision);
  assert.equal(unchanged.state.currentGoal.iteration, state.state.currentGoal.iteration);
  assert.equal(unchanged.state.currentGoal.feedbackHistory.length, 0);

  const changedIntent = await service.applyFeedbackRoute({
    ...common,
    intentChangeBasis: "CONFIRMED_BEHAVIOR_CHANGE",
    feedbackSummary: "用户明确要求把已确认的单击操作改成按住操作",
    aiRationale: "明确改变已确认交互，但仍在当前功能范围内",
    userMessageRef: "turn-intent-change",
  });
  assert.equal(changedIntent.state.currentGoal.iteration, state.state.currentGoal.iteration + 1);
  assert.equal(changedIntent.payload.feedback.intentChangeBasis, "CONFIRMED_BEHAVIOR_CHANGE");
});

test("browser emulation cannot pass Android, iPhone or backend verification", async () => {
  const { service, approval } = createHarness();
  const state = await defineAndConfirm(service, approval, 0, {
    id: "M012",
    verificationRequirements: [
      "ANDROID_REAL_DEVICE",
      "IOS_REAL_DEVICE",
      "BACKEND_INTEGRATION",
    ],
  });

  for (const type of ["ANDROID_REAL_DEVICE", "IOS_REAL_DEVICE", "BACKEND_INTEGRATION"]) {
    await assert.rejects(
      () => service.recordVerification({
        projectId: "kdl-test",
        goalId: "M012",
        expectedRevision: state.revision,
        verification: {
          type,
          result: "PASSED",
          source: "AUTOMATED",
          environment: { kind: "BROWSER_EMULATION", details: "Playwright mobile viewport" },
          evidenceRefs: [`evidence/${type}.json`],
          limitations: [],
        },
      }),
      (error) => error.code === "EVIDENCE_ENVIRONMENT_MISMATCH",
    );
  }

  const real = await service.recordVerification({
    projectId: "kdl-test",
    goalId: "M012",
    expectedRevision: state.revision,
    verification: {
      type: "ANDROID_REAL_DEVICE",
      result: "PASSED",
      source: "HUMAN_OBSERVED",
      environment: { kind: "ANDROID_REAL_DEVICE", details: "Physical Android phone" },
      evidenceRefs: ["evidence/android-device.md"],
      limitations: [],
    },
  });
  assert.equal(real.payload.attempt.environment.kind, "ANDROID_REAL_DEVICE");
});

test("real desktop browser storage can pass persistence while simulations cannot", async () => {
  const { service, approval } = createHarness();
  let state = await defineAndConfirm(service, approval, 0, {
    id: "M010",
    verificationRequirements: ["PERSISTENCE"],
  });

  for (const environment of [
    { kind: "BROWSER_EMULATION", details: "Playwright page with an in-memory store" },
    { kind: "DESKTOP_BROWSER", details: "Desktop browser UI backed only by memory", simulated: true },
    { kind: "OTHER", details: "Node in-memory adapter" },
  ]) {
    await assert.rejects(
      () => service.recordVerification({
        projectId: "kdl-test",
        goalId: "M010",
        expectedRevision: state.revision,
        verification: {
          type: "PERSISTENCE",
          result: "PASSED",
          source: "AUTOMATED",
          environment,
          evidenceRefs: ["evidence/persistence-simulation.json"],
          limitations: [],
        },
      }),
      (error) => error.code === "EVIDENCE_ENVIRONMENT_MISMATCH",
    );
  }

  const realBrowserStorage = await service.recordVerification({
    projectId: "kdl-test",
    goalId: "M010",
    expectedRevision: state.revision,
    verification: {
      type: "PERSISTENCE",
      result: "PASSED",
      source: "AUTOMATED",
      environment: {
        kind: "DESKTOP_BROWSER",
        details: "Real desktop Chrome using IndexedDB across refresh and browser restart",
      },
      evidenceRefs: ["evidence/indexeddb-browser-results.json"],
      limitations: ["Does not prove Android or iPhone behavior"],
    },
  });

  assert.equal(realBrowserStorage.payload.attempt.result, "PASSED");
  assert.equal(realBrowserStorage.payload.attempt.environment.kind, "DESKTOP_BROWSER");
  assert.equal(realBrowserStorage.state.derived.verificationMatrix[0].status, "PASSED");
});

test("stale expectedRevision is rejected deterministically", async () => {
  const { service } = createHarness();
  await service.defineGoal(goalInput(0, { id: "M003" }));

  await assert.rejects(
    () => service.applyFeedbackRoute({
      projectId: "kdl-test",
      goalId: "M003",
      expectedRevision: 0,
      classification: "SCOPE_EXPANSION",
      intentChangeBasis: "NEW_SCOPE",
      feedbackSummary: "新增未来目标",
      aiRationale: "测试并发冲突",
      userMessageRef: "turn-stale",
      candidateGoal: {
        id: "M-NEXT",
        title: "未来目标",
        summary: "未来再做",
      },
    }),
    (error) => error.code === "REVISION_CONFLICT",
  );
});

test("level-3 baseline remains unchanged until accepted Demo, accepted goal and promotion gate", async () => {
  const { service, approval } = createHarness();
  let state = await prepareUiImplementation(service, approval, 3);
  await service.registerFrontendDemo(demoInput(state, "baseline-demo"));
  state = await passCurrentRequirements(service);
  await request(service, "UI_DEMO_ACCEPTANCE");
  await decide(service, approval, "ACCEPT");
  await request(service, "GOAL_ACCEPTANCE");
  const accepted = await decide(service, approval, "ACCEPT");
  assert.equal(accepted.state.project.currentUiBaselineRef, null);

  await request(service, "BASELINE_PROMOTION");
  const promoted = await decide(service, approval, "ACCEPT");
  assert.equal(promoted.state.currentGoal.stage, "ACCEPTED");
  assert.equal(
    promoted.state.project.currentUiBaselineRef.ref,
    "design/ui-baseline-v1.md",
  );
  assert.ok(promoted.state.currentGoal.baselinePromotion.signature);
});

test("an accepted level-3 goal may register only its final candidate baseline before promotion", async () => {
  const { service, approval } = createHarness();
  let state = await prepareUiImplementation(service, approval, 3);
  await service.registerFrontendDemo(demoInput(state, "final-baseline-demo"));
  state = await passCurrentRequirements(service);
  await request(service, "UI_DEMO_ACCEPTANCE");
  await decide(service, approval, "ACCEPT");
  await request(service, "GOAL_ACCEPTANCE");
  const accepted = await decide(service, approval, "ACCEPT");

  await assert.rejects(
    () => service.updateUiContext({
      projectId: "kdl-test",
      goalId: accepted.state.currentGoal.id,
      expectedRevision: accepted.state.revision,
      candidateBaselineRef: "design/ui-baseline-v2-final.md",
      designProposalRef: "design/rewrite-after-acceptance.md",
    }),
    (error) => error.code === "POST_ACCEPTANCE_BASELINE_ONLY",
  );

  const updated = await service.updateUiContext({
    projectId: "kdl-test",
    goalId: accepted.state.currentGoal.id,
    expectedRevision: accepted.state.revision,
    candidateBaselineRef: "design/ui-baseline-v2-final.md",
  });
  assert.equal(updated.event.eventType, "FINAL_CANDIDATE_BASELINE_REGISTERED");
  assert.equal(
    updated.state.currentGoal.uiContext.candidateBaselineArtifact.ref,
    "design/ui-baseline-v2-final.md",
  );
  assert.equal(updated.state.currentGoal.stage, "ACCEPTED");
  assert.equal(updated.state.project.currentUiBaselineRef, null);

  await request(service, "BASELINE_PROMOTION");
  const promoted = await decide(service, approval, "ACCEPT");
  assert.equal(
    promoted.state.project.currentUiBaselineRef.ref,
    "design/ui-baseline-v2-final.md",
  );
});

test("a pending human gate blocks unrelated writes", async () => {
  const { service } = createHarness();
  await service.defineGoal(goalInput(0, { id: "M003" }));
  await request(service, "GOAL_CONFIRMATION");
  const state = await service.getWorkflowState({ projectId: "kdl-test" });

  await assert.rejects(
    () => service.applyFeedbackRoute({
      projectId: "kdl-test",
      goalId: "M003",
      expectedRevision: state.revision,
      classification: "SCOPE_EXPANSION",
      intentChangeBasis: "NEW_SCOPE",
      feedbackSummary: "门禁期间新增目标",
      aiRationale: "应被阻止",
      userMessageRef: "turn-pending",
      candidateGoal: { id: "M-LATER", title: "以后做", summary: "以后做" },
    }),
    (error) => error.code === "PENDING_GATE_BLOCKS_WRITE",
  );
});

test("a dead pending gate token can be reissued for the same gate after restart", async () => {
  const { service, approval } = createHarness();
  await service.defineGoal(goalInput(0, { id: "M003" }));
  const first = await request(service, "GOAL_CONFIRMATION");
  const firstGate = first.state.pendingGate;
  approval.consume(firstGate.tokenHash);

  const beforeReissue = await service.getWorkflowState();
  assert.equal(beforeReissue.nextActions[0].action, "ASK_USER_FOR_GATE_PAGE");
  await assert.rejects(() => service.requestGate({
    projectId: "kdl-test", goalId: "M003", expectedRevision: first.state.revision,
    gateType: "GOAL_CONFIRMATION", reason: "restart without user request",
  }), error => error.code === "USER_PAGE_REQUEST_REQUIRED");
  assert.equal(approval.issued.length, 1);
  assert.equal(await revision(service), first.state.revision);

  const reissued = await service.requestGate({
    projectId: "kdl-test",
    goalId: "M003",
    expectedRevision: first.state.revision,
    gateType: "GOAL_CONFIRMATION",
    reason: "restart recovery",
    pageRequest: { explicit: true, userMessage: "重新给我验收界面" },
  });
  assert.equal(reissued.payload.reissued, true);
  assert.equal(reissued.state.pendingGate.id, firstGate.id);
  assert.notEqual(reissued.state.pendingGate.tokenHash, firstGate.tokenHash);
  assert.equal(reissued.state.revision, first.state.revision + 1);
  assert.equal(reissued.state.pendingGate.pageRequest.userMessage, "重新给我验收界面");
  assert.equal(firstGate.pageRequest.userMessage, "给我验收界面");
});

test("all gate types require a declared explicit page request before issuing any token or state write", async () => {
  const { service, approval, store } = createHarness();
  const defined = await service.defineGoal(goalInput(0, { id: "M003" }));
  assert.equal(defined.state.nextActions[0].action, "ASK_USER_FOR_GATE_PAGE");
  assert.equal(defined.state.pendingGate, null);
  const before = JSON.stringify(store.state);
  for (const gateType of ["GOAL_CONFIRMATION", "DESIGN_SOURCE", "DESIGN_APPROVAL", "UI_DEMO_ACCEPTANCE", "GOAL_ACCEPTANCE", "BASELINE_PROMOTION"]) {
    for (const pageRequest of [undefined, { explicit: false, userMessage: "给我验收界面" }, { explicit: true, userMessage: " " }]) {
      await assert.rejects(() => service.requestGate({
        projectId: "kdl-test", goalId: "M003", expectedRevision: defined.state.revision,
        gateType, reason: "test missing page request", pageRequest,
      }), error => error.code === "USER_PAGE_REQUEST_REQUIRED");
    }
  }
  assert.equal(approval.issued.length, 0);
  assert.equal(JSON.stringify(store.state), before);
  const requested = await request(service, "GOAL_CONFIRMATION");
  assert.equal(approval.issued.length, 1);
  assert.deepEqual(requested.state.pendingGate.pageRequest, { explicit: true, userMessage: "给我验收界面" });
  assert.equal(requested.state.currentGoal.stage, "GOAL_DRAFT");
  assert.equal(requested.state.currentGoal.acceptance, null);
});

async function reviewDesign(service, result = "PASSED") {
  const state = await service.getWorkflowState();
  return service.recordVerification({
    projectId: "kdl-test", goalId: state.currentGoal.id, expectedRevision: state.revision,
    verification: { type: "DESIGN_REVIEW", result, source: "AGENT_REPORTED",
      environment: { kind: "OTHER", details: "Review scope and existing UI baseline" },
      evidenceRefs: ["evidence/design-review.md"] },
  });
}

async function prepareInternalUi(harness, overrides = {}) {
  const { store, service, approval } = harness;
  [store.state.project.currentUiBaselineRef] = await store.hashArtifactRefs(["design/baseline.md"]);
  const state = await defineAndConfirm(service, approval, 1, overrides);
  await service.updateUiContext({ goalId: state.currentGoal.id, expectedRevision: state.revision,
    baselineRefUsed: "design/baseline.md", designProposalRef: "design/proposal.md" });
  await reviewDesign(service);
  return service.getWorkflowState();
}

test("new UI 1 auto-selects AI after goal confirmation and never issues internal human gates", async () => {
  const { service, approval, store } = createHarness();
  const defined = await service.defineGoal(goalInput(1));
  assert.equal(defined.state.currentGoal.gatePolicyVersion, 3);
  assert.equal(defined.state.currentGoal.uiContext.designSource, null);
  await request(service, "GOAL_CONFIRMATION");
  assert.equal(store.state.pendingGate.basis.gatePolicy.designReview, "INTERNAL");
  await decide(service, approval, "ACCEPT");
  const before = JSON.stringify(store.state);
  const issued = approval.issued.length;
  for (const gate of ["DESIGN_SOURCE", "DESIGN_APPROVAL", "UI_DEMO_ACCEPTANCE"]) {
    await assert.rejects(() => request(service, gate), error => error.code === "GATE_BLOCKED" &&
      error.details.blockers.some(item => item.code === "INTERNAL_UI_GATE"));
  }
  assert.equal(JSON.stringify(store.state), before);
  assert.equal(approval.issued.length, issued);
  assert.equal(store.state.currentGoal.uiContext.designSource, "AI_AUTONOMOUS");
  assert.equal(store.state.currentGoal.uiContext.sourceDecision, null);
  assert.equal(store.state.currentGoal.uiContext.designApproval, null);
  assert.deepEqual(store.state.currentGoal.humanDecisions.map(item => item.gateType), ["GOAL_CONFIRMATION"]);
});

test("internal design checks require materials, baseline, evidence and passing result", async () => {
  const { store, service, approval } = createHarness();
  [store.state.project.currentUiBaselineRef] = await store.hashArtifactRefs(["design/baseline.md"]);
  let state = await defineAndConfirm(service, approval, 1);
  await assert.rejects(() => reviewDesign(service), error => error.code === "DESIGN_REVIEW_BLOCKED");
  await service.updateUiContext({ goalId: state.currentGoal.id, expectedRevision: state.revision, designProposalRef: "design/proposal.md" });
  await assert.rejects(() => reviewDesign(service), error => error.code === "DESIGN_REVIEW_BLOCKED");
  state = await service.getWorkflowState();
  await service.updateUiContext({ goalId: state.currentGoal.id, expectedRevision: state.revision, baselineRefUsed: "design/wrong.md" });
  await assert.rejects(() => reviewDesign(service), error => error.code === "DESIGN_REVIEW_BLOCKED");
  state = await service.getWorkflowState();
  await service.updateUiContext({ goalId: state.currentGoal.id, expectedRevision: state.revision, baselineRefUsed: "design/baseline.md" });
  for (const result of ["FAILED", "PARTIAL"]) {
    const checked = await reviewDesign(service, result);
    assert.equal(checked.state.currentGoal.stage, "GOAL_CONFIRMED");
    await assert.rejects(() => service.registerFrontendDemo(demoInput(checked.state)), error => error.code === "WRONG_STAGE");
  }
  state = await service.getWorkflowState();
  await assert.rejects(() => service.recordVerification({
    goalId: state.currentGoal.id, expectedRevision: state.revision,
    verification: { type: "DESIGN_REVIEW", result: "PASSED", evidenceRefs: [] },
  }), error => ["INVALID_ARGUMENT", "VERIFICATION_EVIDENCE_REQUIRED"].includes(error.code));
  const checked = await reviewDesign(service);
  assert.equal(checked.state.currentGoal.stage, "IMPLEMENTING");
  assert.equal(checked.state.currentGoal.uiContext.designApproval, null);
});

test("new UI 1 final acceptance requires internal UI checks and functional evidence, not human Demo approval", async () => {
  const harness = createHarness();
  const { service, approval } = harness;
  let state = await prepareInternalUi(harness, { verificationRequirements: ["PERSISTENCE"] });
  await assert.rejects(() => request(service, "GOAL_ACCEPTANCE"), error => error.code === "GATE_BLOCKED");
  await assert.rejects(() => service.registerFrontendDemo(demoInput(state, "bad", { requestsMicrophone: true })),
    error => error.code === "INVALID_FRONTEND_DEMO_CONTRACT");
  await service.registerFrontendDemo(demoInput(state));
  state = await service.getWorkflowState();
  await assert.rejects(() => service.recordVerification({
    goalId: state.currentGoal.id, expectedRevision: state.revision,
    verification: { type: "PERSISTENCE", result: "PASSED", environment: { kind: "BROWSER_EMULATION" }, evidenceRefs: ["evidence/fake.md"] },
  }), error => error.code === "EVIDENCE_ENVIRONMENT_MISMATCH");
  state = await passCurrentRequirements(service);
  assert.deepEqual(state.nextActions.map(item => item.gateType), ["GOAL_ACCEPTANCE"]);
  assert.equal(state.derived.currentDemo.acceptance, null);
  assert.equal(state.currentGoal.acceptance, null);
  await request(service, "GOAL_ACCEPTANCE");
  state = await service.getWorkflowState();
  assert.equal(state.currentGoal.stage, "AWAITING_ACCEPTANCE");
  assert.equal(state.currentGoal.acceptance, null);
  const accepted = await decide(service, approval, "ACCEPT");
  assert.equal(accepted.state.currentGoal.stage, "ACCEPTED");
  assert.deepEqual(accepted.state.currentGoal.humanDecisions.map(item => item.gateType), ["GOAL_CONFIRMATION", "GOAL_ACCEPTANCE"]);
});

test("internal design edits, Demo replacement and final rejection invalidate checks without human UI gates", async () => {
  const harness = createHarness();
  const { service, approval } = harness;
  let state = await prepareInternalUi(harness);
  await service.registerFrontendDemo(demoInput(state, "first"));
  state = await passCurrentRequirements(service);
  await service.updateUiContext({ goalId: state.currentGoal.id, expectedRevision: state.revision, designProposalRef: "design/revised.md" });
  state = await service.getWorkflowState();
  assert.equal(state.currentGoal.iteration, 2);
  assert.equal(state.currentGoal.stage, "GOAL_CONFIRMED");
  assert.ok(state.derived.verificationMatrix.every(item => item.status === "NOT_RUN"));
  await reviewDesign(service);
  state = await service.getWorkflowState();
  await service.registerFrontendDemo(demoInput(state, "second"));
  state = await passCurrentRequirements(service);
  await service.registerFrontendDemo(demoInput(state, "third"));
  state = await service.getWorkflowState();
  assert.equal(state.currentGoal.iteration, 3);
  assert.ok(state.derived.verificationMatrix.every(item => item.status === "NOT_RUN"));
  await assert.rejects(() => request(service, "GOAL_ACCEPTANCE"), error => error.code === "GATE_BLOCKED");
  await passCurrentRequirements(service);
  await request(service, "GOAL_ACCEPTANCE");
  await decide(service, approval, "CHANGES");
  state = await service.getWorkflowState();
  assert.equal(state.currentGoal.iteration, 4);
  assert.equal(state.currentGoal.gatePolicyVersion, 3);
  assert.deepEqual(state.nextActions[0].types, ["DESIGN_REVIEW"]);
  await reviewDesign(service);
  state = await service.getWorkflowState();
  await service.registerFrontendDemo(demoInput(state, "fourth"));
  state = await passCurrentRequirements(service);
  assert.equal(state.nextActions[0].gateType, "GOAL_ACCEPTANCE");
});

test("old drafts stay legacy on redefinition and legacy goals stay legacy after restart and redesign", async () => {
  const { service, store, approval } = createHarness();
  await service.defineGoal(goalInput(1));
  delete store.state.currentGoal.gatePolicyVersion;
  store.state.currentGoal.verification.requirements = store.state.currentGoal.verification.requirements.filter(item => item.type !== "DESIGN_REVIEW");
  const draft = await service.defineGoal(goalInput(1, { expectedRevision: store.state.revision }));
  assert.equal(draft.state.currentGoal.gatePolicyVersion, undefined);
  assert.ok(draft.state.currentGoal.verification.requirements.every(item => item.type !== "DESIGN_REVIEW"));
  await request(service, "GOAL_CONFIRMATION");
  await decide(service, approval, "ACCEPT");
  assert.equal((await service.getWorkflowState()).nextActions[0].gateType, "DESIGN_SOURCE");
  await request(service, "DESIGN_SOURCE");
  await decide(service, approval, "AI_AUTONOMOUS");
  await service.updateUiContext({ goalId: store.state.currentGoal.id, expectedRevision: store.state.revision, designProposalRef: "design/old.md" });
  const before = JSON.stringify(store.state);
  await assert.rejects(() => reviewDesign(service), error => error.code === "DESIGN_REVIEW_NOT_APPLICABLE");
  const restarted = new WorkflowService({ store, approvalServer: new FakeApprovalServer() });
  assert.equal((await restarted.getWorkflowState()).nextActions[0].gateType, "DESIGN_APPROVAL");
  assert.equal(JSON.stringify(store.state), before);
  await request(service, "DESIGN_APPROVAL");
  await decide(service, approval, "ACCEPT");
  await service.applyFeedbackRoute({ goalId: store.state.currentGoal.id, expectedRevision: store.state.revision,
    classification: "REDESIGN", intentChangeBasis: "CONFIRMED_DESIGN_CHANGE",
    feedbackSummary: "Change the confirmed design", userMessageRef: "test-only", aiRationale: "Explicit design change" });
  assert.equal(store.state.currentGoal.gatePolicyVersion, undefined);
  assert.equal(store.state.currentGoal.stage, "GOAL_CONFIRMED");
});

test("new draft revisions keep v3 and creating the next goal preserves terminal legacy history", async () => {
  const { service, store, approval } = createHarness();
  await service.defineGoal(goalInput(2));
  const revised = await service.defineGoal(goalInput(1, { id: "M005", expectedRevision: store.state.revision }));
  assert.equal(revised.state.currentGoal.gatePolicyVersion, 3);
  assert.equal(revised.state.currentGoal.verification.requirements[0].type, "DESIGN_REVIEW");
  await request(service, "GOAL_CONFIRMATION");
  await decide(service, approval, "DEFER");
  delete store.state.currentGoal.gatePolicyVersion;
  const old = deepClone(store.state.currentGoal);
  const next = await service.defineGoal(goalInput(1, { id: "M_NEW", expectedRevision: store.state.revision }));
  assert.deepEqual(next.state.goalHistory.at(-1), old);
  assert.equal(next.state.currentGoal.gatePolicyVersion, 3);
});

function check(type, extras = {}) {
  return { type, result: "PASSED", source: "AUTOMATED", environment: { kind: "DESKTOP_BROWSER", details: "synthetic test" }, evidenceRefs: [`evidence/${type}.json`], ...extras };
}

async function prepareDirection(harness, input = goalInput(2)) {
  const { service, approval } = harness;
  await service.defineGoal(input);
  await request(service, "GOAL_CONFIRMATION");
  await decide(service, approval, "ACCEPT");
  let state = await service.getWorkflowState({});
  await service.updateUiContext({ projectId: "kdl-test", goalId: state.currentGoal.id, expectedRevision: state.revision, designProposalRef: "design/direction.md" });
  state = await service.getWorkflowState({});
  await service.registerFrontendDemo(demoInput(state));
  state = await service.getWorkflowState({});
  await service.recordVerification({ projectId: "kdl-test", goalId: state.currentGoal.id, expectedRevision: state.revision,
    verifications: state.currentGoal.verification.requirements.filter((item) => item.type !== "PERSISTENCE").map((item) => check(item.type)) });
  return service.getWorkflowState({});
}

test("UI2 v3 has exactly goal, prototype direction and final decisions; routine Demo edits keep direction", async () => {
  const h = createHarness();
  let state = await prepareDirection(h);
  assert.deepEqual(gatePolicyFor(state.currentGoal).humanGates, ["GOAL_CONFIRMATION", "DESIGN_DIRECTION", "GOAL_ACCEPTANCE"]);
  assert.equal(state.currentGoal.uiContext.sourceDecision, null);
  assert.equal(state.currentGoal.uiContext.designSource, "AI_AUTONOMOUS");
  assert.equal(state.pendingGate, null);
  for (const type of ["DESIGN_SOURCE", "DESIGN_APPROVAL", "UI_DEMO_ACCEPTANCE", "GOAL_ACCEPTANCE"]) await assert.rejects(() => request(h.service, type), (e) => e.code === "GATE_BLOCKED");
  await assert.rejects(() => h.service.recordVerification({ goalId: state.currentGoal.id, expectedRevision: state.revision, verification: check("PERSISTENCE") }), (e) => e.code === "WRONG_STAGE");
  await request(h.service, "DESIGN_DIRECTION");
  await decide(h.service, h.approval, "ACCEPT");
  state = await h.service.getWorkflowState({});
  const direction = deepClone(state.currentGoal.uiContext.designApproval);
  await h.service.registerFrontendDemo(demoInput(state, "revised-demo"));
  state = await passCurrentRequirements(h.service);
  assert.deepEqual(state.currentGoal.uiContext.designApproval, direction);
  assert.equal(state.derived.currentDemo.acceptance, null);
  await request(h.service, "GOAL_ACCEPTANCE");
  await decide(h.service, h.approval, "ACCEPT");
  state = await h.service.getWorkflowState({});
  assert.equal(state.currentGoal.stage, "ACCEPTED");
  assert.deepEqual(state.currentGoal.humanDecisions.map((d) => d.gateType), ["GOAL_CONFIRMATION", "DESIGN_DIRECTION", "GOAL_ACCEPTANCE"]);
});

test("UI2 direction rejection and explicit redesign reopen direction without fake acceptance", async () => {
  const h = createHarness();
  await prepareDirection(h);
  await request(h.service, "DESIGN_DIRECTION");
  await decide(h.service, h.approval, "CHANGES");
  let state = await h.service.getWorkflowState({});
  assert.equal(state.currentGoal.stage, "GOAL_CONFIRMED");
  assert.equal(state.currentGoal.uiContext.designApproval, null);
  await h.service.registerFrontendDemo(demoInput(state, "prototype-2"));
  await passCurrentRequirements(h.service);
  await request(h.service, "DESIGN_DIRECTION");
  await decide(h.service, h.approval, "ACCEPT");
  state = await h.service.getWorkflowState({});
  await h.service.applyFeedbackRoute({ goalId: state.currentGoal.id, expectedRevision: state.revision, classification: "REDESIGN", intentChangeBasis: "CONFIRMED_DESIGN_CHANGE", summary: "User changes main interaction" });
  state = await h.service.getWorkflowState({});
  assert.equal(state.currentGoal.stage, "GOAL_CONFIRMED");
  assert.equal(state.currentGoal.uiContext.designApproval, null);
});

test("UI2 sketch is included in goal confirmation and cannot be silently replaced", async () => {
  const h = createHarness();
  const input = goalInput(2);
  input.goal.designInput = { source: "USE_EXISTING_SKETCH", sketchRefs: ["design/user.png"] };
  await h.service.defineGoal(input);
  const gate = await request(h.service, "GOAL_CONFIRMATION");
  assert.equal(gate.state.pendingGate.basis.sketchArtifacts[0].ref, "design/user.png");
  await decide(h.service, h.approval, "ACCEPT");
  const state = await h.service.getWorkflowState({});
  await assert.rejects(() => h.service.updateUiContext({ goalId: state.currentGoal.id, expectedRevision: state.revision, sketchRefs: ["design/replacement.png"] }), (e) => e.code === "HUMAN_SKETCH_IMMUTABLE");
});

test("batch checks commit once and invalid batches roll back all state", async () => {
  const h = createHarness();
  let state = await defineAndConfirm(h.service, h.approval, 0, { verificationRequirements: ["PERSISTENCE", "CUSTOM"] });
  const before = deepClone(h.store.state);
  const input = { goalId: state.currentGoal.id, expectedRevision: state.revision };
  await assert.rejects(() => h.service.recordVerification({ ...input, verifications: [check("CUSTOM", { customType: "contract" }), check("PERSISTENCE", { environment: { kind: "BROWSER_EMULATION" } })] }), (e) => e.code === "EVIDENCE_ENVIRONMENT_MISMATCH");
  assert.deepEqual(h.store.state, before);
  await assert.rejects(() => h.service.recordVerification({ ...input, verifications: [check("PERSISTENCE"), check("DESIGN_REVIEW")] }), (e) => e.code === "DESIGN_REVIEW_NOT_APPLICABLE");
  assert.deepEqual(h.store.state, before);
  for (const extra of [{ verifications: [] }, { verifications: [check("PERSISTENCE"), check("PERSISTENCE")] }, { verification: check("PERSISTENCE"), verifications: [check("PERSISTENCE")] }]) await assert.rejects(() => h.service.recordVerification({ ...input, ...extra }));
  assert.deepEqual(h.store.state, before);
  const saved = await h.service.recordVerification({ ...input, verifications: [check("CUSTOM", { customType: "contract" }), check("PERSISTENCE")] });
  assert.equal(saved.revision, state.revision + 1);
  assert.equal(saved.state.events.length, before.events.length + 1);
  assert.equal(saved.state.currentGoal.verification.attempts.length, 2);
  assert.equal(saved.event.eventType, "VERIFICATIONS_RECORDED");
  await assert.rejects(() => h.service.recordVerification({ ...input, verifications: [check("PERSISTENCE")] }), (e) => e.code === "REVISION_CONFLICT");
});

test("v2 saved UI1/UI2 drafts remain v2 while the new default is v3", async () => {
  for (const level of [1, 2]) {
    const h = createHarness();
    await h.service.defineGoal(goalInput(level));
    h.store.state.currentGoal.gatePolicyVersion = 2;
    const next = await h.service.defineGoal(goalInput(level, { expectedRevision: h.store.state.revision }));
    assert.equal(next.state.currentGoal.gatePolicyVersion, 2);
    assert.equal(gatePolicyFor(next.state.currentGoal).humanGates.includes("DESIGN_DIRECTION"), false);
  }
});

test("scoped Demo replacement reuses only unchanged dependency-backed non-UI checks", async () => {
  const h = createHarness();
  let state = await prepareDirection(h, goalInput(2, { verificationRequirements: ["PERSISTENCE"] }));
  await request(h.service, "DESIGN_DIRECTION");
  await decide(h.service, h.approval, "ACCEPT");
  state = await h.service.getWorkflowState({});
  await h.service.recordVerification({ goalId: state.currentGoal.id, expectedRevision: state.revision, verification: check("PERSISTENCE", { dependencyRefs: ["src/storage.mjs"] }) });
  state = await h.service.getWorkflowState({});
  const changeImpact = { summary: "Only Demo colors changed; storage unchanged", evidenceRefs: ["evidence/impact.md"], unchangedVerificationTypes: ["PERSISTENCE"] };
  const next = await h.service.registerFrontendDemo({ ...demoInput(state, "colors"), changeImpact });
  const carried = next.state.currentGoal.verification.attempts.at(-1);
  assert.ok(carried.carriedFromAttemptId);
  assert.equal(carried.iteration, next.state.currentGoal.iteration);
  assert.equal(next.state.derived.verificationMatrix.find((item) => item.type === "DEMO_LAUNCH").status, "NOT_RUN");
  state = await h.service.getWorkflowState({});
  await assert.rejects(() => h.service.registerFrontendDemo({ ...demoInput(state, "bad-reuse"), changeImpact: { ...changeImpact, unchangedVerificationTypes: ["DEMO_LAUNCH"] } }), (e) => e.code === "UNSAFE_VERIFICATION_REUSE");
  const hashOriginal = h.store.hashArtifactRefs.bind(h.store);
  h.store.hashArtifactRefs = async (refs) => (await hashOriginal(refs)).map((item) => item.ref === "src/storage.mjs" ? { ...item, sha256: "changed" } : item);
  const before = deepClone(h.store.state);
  await assert.rejects(() => h.service.registerFrontendDemo({ ...demoInput(state, "changed-storage"), changeImpact }), (e) => e.code === "CHANGED_VERIFICATION_DEPENDENCY");
  assert.deepEqual(h.store.state, before);
});
