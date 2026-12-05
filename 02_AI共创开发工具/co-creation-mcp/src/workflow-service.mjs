import {
  CURRENT_GATE_POLICY_VERSION,
  gatePolicyFor,
  usesInternalUiReviews,
  usesDesignDirection,
  usesPlanWorkflow,
  DESIGN_SOURCE_MODES,
  FEEDBACK_CLASSIFICATIONS,
  FEEDBACK_INTENT_CHANGE_BASES,
  GATE_TYPES,
  UI_IMPACT_LEVELS,
  VERIFICATION_RESULTS,
  VERIFICATION_TYPES,
  deepClone,
  hashObject,
  invariant,
  newId,
  nowIso,
} from "./contracts.mjs";
import { prepareDecisionRecord, deriveDecisionIndex, renderDecisionIndex, validateDecisionLinks } from "./decision-records.mjs";
import { createVersionSnapshot, readVersionSnapshot, restoreVersionSnapshot } from "./version-snapshots.mjs";
import { inspectGitCommit } from "./git-versions.mjs";
import { readWorkflowRecords, selectReadGoal } from "./workflow-reads.mjs";

const ACCEPT_DECISIONS = new Set(["ACCEPT", "ACCEPTED", "APPROVE", "APPROVED"]);
const CHANGE_DECISIONS = new Set(["CHANGES", "CHANGE", "REVISE", "REVISION"]);
const DEFER_DECISIONS = new Set(["DEFER", "DEFERRED", "REJECT", "REJECTED"]);

const FEEDBACK_BASIS_BY_CLASSIFICATION = Object.freeze({
  WITHIN_SCOPE_REVISION: "CONFIRMED_BEHAVIOR_CHANGE",
  REDESIGN: "CONFIRMED_DESIGN_CHANGE",
  SCOPE_EXPANSION: "NEW_SCOPE",
  DEFER: "USER_REQUESTED_DEFER",
});

const UI_VERIFICATIONS_BY_LEVEL = Object.freeze({
  1: Object.freeze([
    "DEMO_LAUNCH",
    "NO_BACKEND_DEPENDENCY",
    "AFFECTED_UI_STATES",
    "VISUAL_CONSISTENCY",
  ]),
  2: Object.freeze([
    "DEMO_LAUNCH",
    "NO_BACKEND_DEPENDENCY",
    "AFFECTED_UI_STATES",
    "VISUAL_CONSISTENCY",
    "INTERACTION_FLOW",
    "RESPONSIVE_LAYOUT",
    "ACCESSIBILITY_BASIC",
  ]),
  3: Object.freeze([
    "DEMO_LAUNCH",
    "NO_BACKEND_DEPENDENCY",
    "AFFECTED_UI_STATES",
    "VISUAL_CONSISTENCY",
    "INTERACTION_FLOW",
    "RESPONSIVE_LAYOUT",
    "ACCESSIBILITY_BASIC",
    "REPRESENTATIVE_SCREEN_REGRESSION",
  ]),
});

const REQUIRED_ENVIRONMENTS_BY_TYPE = Object.freeze({
  ANDROID_REAL_DEVICE: new Set(["ANDROID_REAL_DEVICE"]),
  IOS_REAL_DEVICE: new Set(["IOS_REAL_DEVICE"]),
  BACKEND_INTEGRATION: new Set(["SERVER_INTEGRATION"]),
  REAL_RECORDING: new Set(["ANDROID_REAL_DEVICE", "IOS_REAL_DEVICE"]),
  PERSISTENCE: new Set([
    "DESKTOP_BROWSER",
    "SERVER_INTEGRATION",
    "ANDROID_REAL_DEVICE",
    "IOS_REAL_DEVICE",
  ]),
});

const UI_VERIFICATION_TYPES = new Set(
  Object.values(UI_VERIFICATIONS_BY_LEVEL).flat(),
);

const GATE_CHOICES = Object.freeze({
  GOAL_CONFIRMATION: ["ACCEPT", "CHANGES", "DEFER"],
  DESIGN_SOURCE: ["USER_WILL_DRAW", "AI_AUTONOMOUS", "DEFER"],
  DESIGN_APPROVAL: ["ACCEPT", "CHANGES", "DEFER"],
  DESIGN_DIRECTION: ["ACCEPT", "CHANGES", "DEFER"],
  UI_DEMO_ACCEPTANCE: ["ACCEPT", "CHANGES", "DEFER"],
  BASELINE_PROMOTION: ["ACCEPT", "DEFER"],
  GOAL_ACCEPTANCE: ["ACCEPT", "CHANGES", "DEFER"],
});

function unique(values) {
  return [...new Set(values)];
}

function normalizeString(value, fieldName) {
  invariant(
    typeof value === "string" && value.trim().length > 0,
    "INVALID_ARGUMENT",
    `${fieldName} must be a non-empty string.`,
    { fieldName },
  );
  return value.trim();
}

function normalizeStringArray(values, fieldName, { allowEmpty = true } = {}) {
  const normalized = values == null
    ? []
    : Array.isArray(values)
      ? values.map((value) => normalizeString(value, fieldName))
      : [normalizeString(values, fieldName)];
  invariant(
    allowEmpty || normalized.length > 0,
    "INVALID_ARGUMENT",
    `${fieldName} must contain at least one value.`,
    { fieldName },
  );
  return unique(normalized);
}

function normalizeCriteria(criteria) {
  invariant(
    Array.isArray(criteria) && criteria.length > 0,
    "INVALID_ACCEPTANCE_CRITERIA",
    "At least one acceptance criterion is required.",
  );
  const ids = new Set();
  return criteria.map((criterion, index) => {
    const item = typeof criterion === "string"
      ? { id: `AC${index + 1}`, text: criterion }
      : criterion;
    const id = normalizeString(item?.id ?? `AC${index + 1}`, "acceptanceCriteria.id");
    const text = normalizeString(item?.text, "acceptanceCriteria.text");
    invariant(!ids.has(id), "DUPLICATE_CRITERION", `Duplicate criterion id: ${id}`, { id });
    ids.add(id);
    return { id, text };
  });
}

function normalizeDecision(decision) {
  return String(decision ?? "").trim().toUpperCase();
}

function isAcceptDecision(decision) {
  return ACCEPT_DECISIONS.has(normalizeDecision(decision));
}

function isChangeDecision(decision) {
  return CHANGE_DECISIONS.has(normalizeDecision(decision));
}

function isDeferDecision(decision) {
  return DEFER_DECISIONS.has(normalizeDecision(decision));
}

function assertExpectedRevision(expectedRevision) {
  invariant(
    Number.isInteger(expectedRevision) && expectedRevision >= 0,
    "EXPECTED_REVISION_REQUIRED",
    "Every write requires a non-negative expectedRevision.",
  );
}

function assertNoPendingGate(state) {
  if (usesPlanWorkflow(state.currentGoal)) {
    // Invalidated requests remain in the audit history, never as human decisions.
    // Called inside transactions for all substantive writes; stale callbacks fail.
    if (state.pendingGate) {
      const previousStage = state.pendingGate.previousStage ?? "IMPLEMENTING";
      (state.currentGoal.supersededGates ??= []).push({ ...deepClone(state.pendingGate), supersededAt: nowIso(), reason: "work_continued" });
      state.pendingGate = null;
      if (state.currentGoal.stage === "AWAITING_ACCEPTANCE") state.currentGoal.stage = previousStage;
    }
    return;
  }
  invariant(
    state.pendingGate == null,
    "PENDING_GATE_BLOCKS_WRITE",
    "A human gate is pending; resolve it before any other write.",
    state.pendingGate ? { gateId: state.pendingGate.id, gateType: state.pendingGate.type } : {},
  );
}

function getGoal(state, goalId) {
  const goal = state.currentGoal;
  invariant(goal != null, "NO_CURRENT_GOAL", "There is no current goal.");
  invariant(
    goal.id === goalId,
    "GOAL_MISMATCH",
    `The current goal is ${goal.id}, not ${goalId}.`,
    { currentGoalId: goal.id, requestedGoalId: goalId },
  );
  return goal;
}

function getCurrentDemo(goal) {
  if (!goal.currentDemoId) return null;
  return goal.frontendDemos.find((demo) => demo.id === goal.currentDemoId) ?? null;
}

function designReviewHash(goal) {
  return hashObject({
    assessment: goal.uiAssessment,
    proposals: goal.uiContext?.designProposalArtifacts,
    baseline: goal.uiContext?.baselineRefUsed,
  });
}

function internalDesignBlockers(state) {
  const goal = state.currentGoal;
  const blockers = [];
  if (!designSourceResolved(goal)) {
    blockers.push({ code: "DESIGN_SOURCE_UNRESOLVED", message: "Confirm the goal to enable autonomous design." });
  }
  if (!goal.uiContext?.designProposalArtifacts.length) {
    blockers.push({ code: "DESIGN_PROPOSAL_REQUIRED", message: "Register the design proposal artifact." });
  }
  if (state.project.currentUiBaselineRef && !sameArtifact(goal.uiContext?.baselineRefUsed, state.project.currentUiBaselineRef)) {
    blockers.push({ code: "UI_BASELINE_REFERENCE_REQUIRED", message: "Register the current accepted UI baseline." });
  }
  return blockers;
}

function verificationMatrix(goal) {
  const currentDemo = getCurrentDemo(goal);
  return goal.verification.requirements.map((requirement) => {
    const attempts = goal.verification.attempts.filter(
      (attempt) =>
        attempt.type === requirement.type &&
        attempt.iteration === goal.iteration &&
        (attempt.type !== "DESIGN_REVIEW" || attempt.designArtifactHash === designReviewHash(goal)) &&
        (!UI_VERIFICATION_TYPES.has(attempt.type) || attempt.demoId === (currentDemo?.id ?? null)),
    );
    const latest = attempts.at(-1) ?? null;
    return {
      ...requirement,
      status: latest?.result ?? "NOT_RUN",
      latestAttemptId: latest?.id ?? null,
      latestEvidenceRefs: latest?.evidenceRefs ?? [],
      staleAttemptCount: goal.verification.attempts.filter(
        (attempt) =>
          attempt.type === requirement.type && attempt.iteration !== goal.iteration,
      ).length,
    };
  });
}

function verificationBlockers(goal, allowedTypes = null) {
  return verificationMatrix(goal)
    .filter((item) => allowedTypes == null || allowedTypes.has(item.type))
    .filter((item) => item.required && item.status !== "PASSED")
    .map((item) => ({
      code: `VERIFICATION_${item.status}`,
      message: `${item.type} must pass for iteration ${goal.iteration}.`,
      verificationType: item.type,
      status: item.status,
    }));
}

function uiVerificationBlockers(goal) {
  return verificationBlockers(
    goal,
    new Set(UI_VERIFICATIONS_BY_LEVEL[goal.uiImpactLevel] ?? []),
  );
}

function designSourceResolved(goal) {
  const context = goal.uiContext;
  if (!context?.designSource) return false;
  if (context.designSource === "AI_AUTONOMOUS") {
    return usesPlanWorkflow(goal) || context.sourceDecision != null || ((usesInternalUiReviews(goal) || usesDesignDirection(goal)) &&
      goal.humanDecisions.some((decision) => decision.gateType === "GOAL_CONFIRMATION" && isAcceptDecision(decision.decision)));
  }
  return context.sketchArtifacts.length > 0;
}

function sameArtifact(left, right) {
  if (!left || !right) return false;
  if (left.sha256 && right.sha256) return left.sha256 === right.sha256;
  return left.ref === right.ref;
}

function sameArtifactList(left = [], right = []) {
  return (
    left.length === right.length &&
    left.every((artifact, index) => sameArtifact(artifact, right[index]))
  );
}

function demoContractBlockers(demo) {
  const blockers = [];
  if (!demo) {
    return [{ code: "FRONTEND_DEMO_REQUIRED", message: "A current frontend demo is required." }];
  }
  const contract = demo.contract ?? {};
  const required = [
    [contract.mode === "FRONTEND_MOCK_ONLY", "DEMO_NOT_FRONTEND_MOCK_ONLY"],
    [contract.usesSharedFrontendCode === true, "DEMO_NOT_SHARED_FRONTEND"],
    [contract.usesRealApi === false, "DEMO_USES_REAL_API"],
    [contract.includesSecrets === false, "DEMO_INCLUDES_SECRETS"],
    [contract.usesRealClassroomData === false, "DEMO_USES_REAL_CLASSROOM_DATA"],
    [contract.usesMicrophone === false, "DEMO_USES_MICROPHONE"],
    [contract.allowsExternalNetwork === false, "DEMO_ALLOWS_EXTERNAL_NETWORK"],
  ];
  for (const [condition, code] of required) {
    if (!condition) blockers.push({ code, message: code.replaceAll("_", " ").toLowerCase() });
  }
  return blockers;
}

function gateBlockers(state, gateType) {
  const goal = state.currentGoal;
  if (!goal) return [{ code: "NO_CURRENT_GOAL", message: "There is no current goal." }];
  if (usesPlanWorkflow(goal)) {
    if (gateType !== "GOAL_ACCEPTANCE") return [{ code: "OPTIONAL_ACCEPTANCE_ONLY", message: "Plan workflow has no stage gates. Only explicitly requested final acceptance is available." }];
    return [
      ...(!["IMPLEMENTING", "DELIVERED", "AWAITING_ACCEPTANCE"].includes(goal.stage) ? [{ code: "WRONG_STAGE", message: "This goal is not ready for optional acceptance." }] : []),
      ...(!goal.deliveryArtifacts?.length ? [{ code: "DELIVERY_REQUIRED", message: "Register the current deliverable before formal acceptance." }] : []),
      ...verificationBlockers(goal),
    ];
  }
  if ((usesInternalUiReviews(goal) || usesDesignDirection(goal)) && ["DESIGN_SOURCE", "DESIGN_APPROVAL", "UI_DEMO_ACCEPTANCE"].includes(gateType)) {
    return [{ code: "INTERNAL_UI_GATE", message: "This goal uses autonomous design and internal UI checks; no human gate applies here." }];
  }

  switch (gateType) {
    case "DESIGN_DIRECTION": {
      if (!usesDesignDirection(goal)) return [{ code: "DIRECTION_NOT_APPLICABLE", message: "Design direction applies only to policy-v3 UI2 goals." }];
      const blockers = internalDesignBlockers(state);
      if (goal.stage !== "GOAL_CONFIRMED") blockers.push({ code: "WRONG_STAGE", message: "Direction confirmation requires GOAL_CONFIRMED." });
      blockers.push(...demoContractBlockers(getCurrentDemo(goal)), ...uiVerificationBlockers(goal));
      return blockers;
    }
    case "GOAL_CONFIRMATION":
      return goal.stage === "GOAL_DRAFT"
        ? []
        : [{ code: "WRONG_STAGE", message: "Goal confirmation requires GOAL_DRAFT." }];

    case "DESIGN_SOURCE":
      if (goal.uiImpactLevel === 0) {
        return [{ code: "UI_NOT_APPLICABLE", message: "A level-0 goal has no UI design source gate." }];
      }
      return goal.stage === "GOAL_CONFIRMED"
        ? []
        : [{ code: "WRONG_STAGE", message: "Design source selection requires GOAL_CONFIRMED." }];

    case "DESIGN_APPROVAL": {
      const blockers = [];
      if (goal.uiImpactLevel === 0) {
        blockers.push({ code: "UI_NOT_APPLICABLE", message: "A level-0 goal has no UI design gate." });
      }
      if (goal.stage !== "GOAL_CONFIRMED") {
        blockers.push({ code: "WRONG_STAGE", message: "Design approval requires GOAL_CONFIRMED." });
      }
      if (!designSourceResolved(goal)) {
        blockers.push({ code: "DESIGN_SOURCE_UNRESOLVED", message: "Resolve the chosen design source first." });
      }
      if ((goal.uiContext?.designProposalArtifacts.length ?? 0) === 0) {
        blockers.push({ code: "DESIGN_PROPOSAL_REQUIRED", message: "A project artifact for the design proposal is required." });
      }
      if (goal.uiImpactLevel === 3 && !goal.uiContext?.candidateBaselineArtifact) {
        blockers.push({ code: "CANDIDATE_BASELINE_REQUIRED", message: "A level-3 design needs a candidate baseline artifact." });
      }
      if ([1, 2].includes(goal.uiImpactLevel) && state.project.currentUiBaselineRef) {
        if (!goal.uiContext?.baselineRefUsed) {
          blockers.push({
            code: "UI_BASELINE_REFERENCE_REQUIRED",
            message: "This local UI design must reference the current accepted UI baseline.",
          });
        } else if (!sameArtifact(goal.uiContext.baselineRefUsed, state.project.currentUiBaselineRef)) {
          blockers.push({
            code: "UI_BASELINE_REFERENCE_MISMATCH",
            message: "The registered baseline reference is not the current accepted UI baseline.",
          });
        }
      }
      return blockers;
    }

    case "UI_DEMO_ACCEPTANCE": {
      const blockers = [];
      if (goal.uiImpactLevel === 0) {
        blockers.push({ code: "UI_NOT_APPLICABLE", message: "A level-0 goal has no UI demo gate." });
      }
      if (goal.stage !== "IMPLEMENTING") {
        blockers.push({ code: "WRONG_STAGE", message: "UI demo acceptance requires IMPLEMENTING." });
      }
      const demo = getCurrentDemo(goal);
      if (demo?.iteration !== goal.iteration) {
        blockers.push({ code: "CURRENT_DEMO_REQUIRED", message: `A demo for iteration ${goal.iteration} is required.` });
      } else {
        blockers.push(...demoContractBlockers(demo));
      }
      blockers.push(...uiVerificationBlockers(goal));
      return blockers;
    }

    case "GOAL_ACCEPTANCE": {
      const blockers = [];
      if (!["IMPLEMENTING", "AWAITING_ACCEPTANCE"].includes(goal.stage)) {
        blockers.push({ code: "WRONG_STAGE", message: "Goal acceptance requires IMPLEMENTING or AWAITING_ACCEPTANCE." });
      }
      blockers.push(...verificationBlockers(goal));
      if (goal.uiImpactLevel > 0) {
        const demo = getCurrentDemo(goal);
        if (!demo || demo.iteration !== goal.iteration) {
          blockers.push({ code: "CURRENT_DEMO_REQUIRED", message: "The current iteration has no frontend demo." });
        } else if (usesInternalUiReviews(goal)) {
          blockers.push(...internalDesignBlockers(state), ...demoContractBlockers(demo));
        } else if (usesDesignDirection(goal)) {
          blockers.push(...internalDesignBlockers(state), ...demoContractBlockers(demo));
          if (!goal.uiContext.designApproval) blockers.push({ code: "DESIGN_DIRECTION_REQUIRED", message: "Confirm the design direction first." });
        } else if (!demo.acceptance) {
          blockers.push({ code: "DEMO_NOT_ACCEPTED", message: "The current frontend demo needs human acceptance first." });
        }
      }
      return blockers;
    }

    case "BASELINE_PROMOTION": {
      const blockers = [];
      if (goal.uiImpactLevel !== 3) {
        blockers.push({ code: "LEVEL_3_REQUIRED", message: "Only a level-3 goal can promote the UI baseline." });
      }
      if (goal.stage !== "ACCEPTED") {
        blockers.push({ code: "GOAL_NOT_ACCEPTED", message: "The goal must be accepted before baseline promotion." });
      }
      const demo = getCurrentDemo(goal);
      if (!demo?.acceptance || demo.iteration !== goal.iteration) {
        blockers.push({ code: "CURRENT_DEMO_NOT_ACCEPTED", message: "The current demo must be accepted before baseline promotion." });
      }
      if (!goal.uiContext?.candidateBaselineArtifact) {
        blockers.push({ code: "CANDIDATE_BASELINE_REQUIRED", message: "No candidate baseline artifact is registered." });
      }
      if (goal.baselinePromotionDecision) {
        blockers.push({
          code: "BASELINE_DECISION_ALREADY_RECORDED",
          message: "This goal already has a final baseline promotion decision.",
        });
      }
      return blockers;
    }

    default:
      return [{ code: "UNKNOWN_GATE_TYPE", message: `Unknown gate type: ${gateType}` }];
  }
}

function startNewIteration(goal, reason) {
  goal.iteration += 1;
  goal.currentDemoId = null;
  goal.acceptance = null;
  if (usesPlanWorkflow(goal)) {
    goal.deliveryArtifacts = [];
    goal.technicalCompletion = null;
  }
  goal.lastRevisionReason = reason;
  goal.updatedAt = nowIso();
}

function currentGoalDerived(state, approvalServer) {
  const goal = state.currentGoal;
  if (!goal) {
    return {
      blockers: [],
      nextActions: [{ action: "DEFINE_GOAL" }],
      verificationMatrix: [],
    };
  }

  const blockers = [];
  const nextActions = [];
  const demo = getCurrentDemo(goal);

  if (usesPlanWorkflow(goal)) return {
    blockers: [],
    completionBlockers: verificationBlockers(goal),
    nextActions: [{ action: ["DELIVERED", "ACCEPTED", "DEFERRED"].includes(goal.stage) ? "CONTINUE_AUTHORIZED_PLAN" : "CONTINUE_IMPLEMENTATION" }],
    verificationMatrix: verificationMatrix(goal), currentDemo: demo,
    designSourceResolved: goal.uiImpactLevel === 0 ? null : designSourceResolved(goal),
    acceptanceOptional: true,
  };

  if (state.pendingGate) {
    const live = approvalServer.hasLiveToken(state.pendingGate.tokenHash);
    blockers.push({
      code: "PENDING_HUMAN_GATE",
      message: `Human decision pending for ${state.pendingGate.type}.`,
      gateId: state.pendingGate.id,
    });
    nextActions.push({
      action: live ? "OPEN_HUMAN_GATE" : "ASK_USER_FOR_GATE_PAGE",
      gateType: state.pendingGate.type,
      url: live ? state.pendingGate.url : null,
    });
  } else if (goal.stage === "GOAL_DRAFT") {
    nextActions.push({ action: "ASK_USER_FOR_GATE_PAGE", gateType: "GOAL_CONFIRMATION" });
  } else if (goal.stage === "GOAL_CONFIRMED") {
    if (usesDesignDirection(goal)) {
      blockers.push(...gateBlockers(state, "DESIGN_DIRECTION"));
      if (internalDesignBlockers(state).length) nextActions.push({ action: "UPDATE_UI_CONTEXT" });
      else if (!demo) nextActions.push({ action: "REGISTER_FRONTEND_DEMO" });
      else if (uiVerificationBlockers(goal).length) nextActions.push({ action: "RECORD_VERIFICATION", types: uiVerificationBlockers(goal).map((item) => item.verificationType) });
      else nextActions.push({ action: "ASK_USER_FOR_GATE_PAGE", gateType: "DESIGN_DIRECTION" });
    } else if (usesInternalUiReviews(goal)) {
      blockers.push(...internalDesignBlockers(state));
      if (blockers.length) {
        nextActions.push({ action: "UPDATE_UI_CONTEXT" });
      } else {
        blockers.push(...verificationBlockers(goal, new Set(["DESIGN_REVIEW"])));
        nextActions.push({ action: "RECORD_VERIFICATION", types: ["DESIGN_REVIEW"] });
      }
    } else if (!goal.uiContext?.designSource) {
      blockers.push({ code: "DESIGN_SOURCE_REQUIRED", message: "The user must choose a design source." });
      nextActions.push({ action: "ASK_USER_FOR_GATE_PAGE", gateType: "DESIGN_SOURCE" });
    } else if (!designSourceResolved(goal)) {
      blockers.push({ code: "SKETCH_ARTIFACT_REQUIRED", message: "Register the user's sketch as a project artifact." });
      nextActions.push({ action: "UPDATE_UI_CONTEXT", field: "sketchRefs" });
    } else if (
      [1, 2].includes(goal.uiImpactLevel) &&
      state.project.currentUiBaselineRef &&
      !sameArtifact(goal.uiContext.baselineRefUsed, state.project.currentUiBaselineRef)
    ) {
      blockers.push({
        code: goal.uiContext.baselineRefUsed
          ? "UI_BASELINE_REFERENCE_MISMATCH"
          : "UI_BASELINE_REFERENCE_REQUIRED",
        message: "Register the current accepted UI baseline before approving this local UI design.",
      });
      nextActions.push({ action: "UPDATE_UI_CONTEXT", field: "baselineRefUsed" });
    } else if (goal.uiContext.designProposalArtifacts.length === 0) {
      blockers.push({ code: "DESIGN_PROPOSAL_REQUIRED", message: "Register the design proposal artifact." });
      nextActions.push({ action: "UPDATE_UI_CONTEXT", field: "designProposalRefs" });
    } else if (!goal.uiContext.designApproval) {
      blockers.push({ code: "DESIGN_APPROVAL_REQUIRED", message: "The design proposal needs human approval." });
      nextActions.push({ action: "ASK_USER_FOR_GATE_PAGE", gateType: "DESIGN_APPROVAL" });
    }
  } else if (goal.stage === "IMPLEMENTING") {
    const verification = verificationBlockers(goal);
    const uiVerification = goal.uiImpactLevel > 0 ? uiVerificationBlockers(goal) : [];
    const designVerification = usesInternalUiReviews(goal)
      ? [...internalDesignBlockers(state), ...verificationBlockers(goal, new Set(["DESIGN_REVIEW"]))] : [];
    if (designVerification.length) {
      blockers.push(...designVerification);
      nextActions.push(internalDesignBlockers(state).length
        ? { action: "UPDATE_UI_CONTEXT" }
        : { action: "RECORD_VERIFICATION", types: ["DESIGN_REVIEW"] });
    } else if (goal.uiImpactLevel > 0 && (!demo || demo.iteration !== goal.iteration)) {
      blockers.push({ code: "FRONTEND_DEMO_REQUIRED", message: `Register a frontend demo for iteration ${goal.iteration}.` });
      nextActions.push({ action: "REGISTER_FRONTEND_DEMO" });
    } else if (uiVerification.length > 0) {
      blockers.push(...uiVerification);
      nextActions.push({
        action: "RECORD_VERIFICATION",
        types: uiVerification.map((item) => item.verificationType),
      });
    } else if (goal.uiImpactLevel > 0 && !usesInternalUiReviews(goal) && !usesDesignDirection(goal) && !demo.acceptance) {
      blockers.push({ code: "DEMO_ACCEPTANCE_REQUIRED", message: "The user must test and accept the current browser demo." });
      nextActions.push({ action: "ASK_USER_FOR_GATE_PAGE", gateType: "UI_DEMO_ACCEPTANCE" });
    } else if (verification.length > 0) {
      blockers.push(...verification);
      nextActions.push({
        action: "RECORD_VERIFICATION",
        types: verification.map((item) => item.verificationType),
      });
    } else {
      nextActions.push({ action: "ASK_USER_FOR_GATE_PAGE", gateType: "GOAL_ACCEPTANCE" });
    }
  } else if (goal.stage === "AWAITING_ACCEPTANCE") {
    nextActions.push({ action: "ASK_USER_FOR_GATE_PAGE", gateType: "GOAL_ACCEPTANCE" });
  } else if (goal.stage === "ACCEPTED") {
    if (goal.uiImpactLevel === 3 && !goal.baselinePromotionDecision) {
      blockers.push({ code: "BASELINE_PROMOTION_PENDING", message: "The accepted level-3 baseline still needs a human promotion decision." });
      nextActions.push({ action: "ASK_USER_FOR_GATE_PAGE", gateType: "BASELINE_PROMOTION" });
    } else {
      nextActions.push({ action: "DEFINE_GOAL" });
    }
  } else if (goal.stage === "DEFERRED") {
    nextActions.push({ action: "DEFINE_GOAL" });
  }

  return {
    blockers,
    nextActions,
    verificationMatrix: verificationMatrix(goal),
    currentDemo: demo,
    designSourceResolved: goal.uiImpactLevel === 0 ? null : designSourceResolved(goal),
  };
}

function verificationEvidenceSummary(goal) {
  return verificationMatrix(goal).map((item) => {
    const attempt = item.latestAttemptId
      ? goal.verification.attempts.find((candidate) => candidate.id === item.latestAttemptId)
      : null;
    return {
      type: item.type,
      required: item.required,
      status: item.status,
      demoId: attempt?.demoId ?? null,
      environment: attempt?.environment ?? null,
      evidenceRefs: attempt?.evidenceRefs ?? [],
      limitations: attempt?.limitations ?? [],
      notes: attempt?.notes ?? null,
    };
  });
}

function gateBasis(state, gateType) {
  const goal = state.currentGoal;
  const demo = goal ? getCurrentDemo(goal) : null;
  return {
    stateRevision: state.revision,
    goalId: goal?.id ?? null,
    goalTitle: goal?.title ?? null,
    goalObjective: goal?.objective ?? null,
    goalStage: goal?.stage ?? null,
    goalIteration: goal?.iteration ?? null,
    gateType,
    uiImpactLevel: goal?.uiImpactLevel ?? null,
    gatePolicy: goal ? gatePolicyFor(goal) : null,
    uiAssessment: goal?.uiAssessment ?? null,
    baselineChangeSummary: goal?.uiAssessment?.baselineChangeSummary ?? null,
    scope: goal?.scope ?? [],
    acceptanceCriteria: goal?.acceptanceCriteria?.map((item) => item.text) ?? [],
    outOfScope: goal?.outOfScope ?? [],
    acceptanceCriteriaHash: goal ? hashObject(goal.acceptanceCriteria) : null,
    verificationRequirements: goal?.verification?.requirements ?? [],
    verificationEvidence: goal ? verificationEvidenceSummary(goal) : [],
    designSource: goal?.uiContext?.designSource ?? null,
    sketchArtifacts: goal?.uiContext?.sketchArtifacts ?? [],
    baselineRefUsed: goal?.uiContext?.baselineRefUsed ?? null,
    designProposalArtifacts: goal?.uiContext?.designProposalArtifacts ?? [],
    currentDemoId: demo?.id ?? null,
    currentDemoArtifactRefs: demo?.artifactRefs ?? [],
    currentDemoEntryArtifact:
      demo?.artifactRefs?.find((artifact) => artifact.ref === demo.entryRef) ?? null,
    currentDemoLaunchInstruction: demo?.launchInstruction ?? null,
    currentDemoCoveredStates: demo?.coveredStates ?? [],
    currentDemoTargetViewports: demo?.targetViewports ?? [],
    currentDemoContract: demo?.contract ?? null,
    candidateBaselineArtifact: goal?.uiContext?.candidateBaselineArtifact ?? null,
    ...(usesPlanWorkflow(goal) ? { deliveryArtifacts: goal.deliveryArtifacts ?? [], technicalCompletion: goal.technicalCompletion ?? null } : {}),
  };
}

function gateSummary(goal, gateType) {
  const labels = {
    GOAL_CONFIRMATION: "Confirm the goal and its frozen acceptance criteria.",
    DESIGN_SOURCE: "Choose a user-provided sketch or explicitly authorize autonomous AI design.",
    DESIGN_APPROVAL: "Review and approve the registered design proposal.",
    DESIGN_DIRECTION: "Experience the lightweight prototype and confirm its design direction once.",
    UI_DEMO_ACCEPTANCE: "Run the current frontend-only mock demo in a browser, then decide.",
    GOAL_ACCEPTANCE: "Give the final goal acceptance decision.",
    BASELINE_PROMOTION: "Promote the accepted level-3 candidate UI baseline.",
  };
  return `${goal.id}: ${labels[gateType] ?? gateType}`;
}

function signedDecisionRecord(envelope, pendingGate) {
  return {
    id: newId("decision"),
    gateId: envelope.gateId,
    gateType: envelope.gateType,
    decision: envelope.decision,
    fields: deepClone(envelope.fields ?? {}),
    decidedAt: envelope.decidedAt ?? nowIso(),
    tokenHash: envelope.tokenHash,
    signature: envelope.signature,
    keyId: envelope.keyId,
    gate: deepClone(pendingGate.gate),
    basis: deepClone(pendingGate.basis),
    basisHash: pendingGate.basisHash,
  };
}

function normalizedGateChoices(gateType) {
  const copy = {
    ACCEPT: ["接受", "确认当前内容并进入下一阶段。"],
    CHANGES: ["退回修改", "保留当前小目标，根据反馈修改后重新提交。"],
    DEFER: ["暂缓", "暂停当前小目标或暂不升级UI基线。"],
    USE_EXISTING_SKETCH: ["有原始手稿", "请在后续与AI的对话中直接拖入图片。"],
    USER_WILL_DRAW: ["有原始手稿", "已有或稍后绘制均可；提交后请在与AI的对话中直接拖入图片。"],
    AI_AUTONOMOUS: ["授权AI自主设计", "没有或不使用手稿，由AI基于已验收UI基线提出方案。"],
  };
  return GATE_CHOICES[gateType].map((value) => ({
    value,
    label: copy[value]?.[0] ?? value,
    description: copy[value]?.[1] ?? "",
  }));
}

export class WorkflowService {
  constructor({ store, approvalServer, defaultGatePolicyVersion = CURRENT_GATE_POLICY_VERSION }) {
    invariant(store && typeof store.read === "function", "INVALID_DEPENDENCY", "store.read is required.");
    invariant(store && typeof store.transact === "function", "INVALID_DEPENDENCY", "store.transact is required.");
    invariant(
      store && typeof store.hashArtifactRefs === "function",
      "INVALID_DEPENDENCY",
      "store.hashArtifactRefs is required.",
    );
    invariant(
      approvalServer && typeof approvalServer.issueGate === "function",
      "INVALID_DEPENDENCY",
      "approvalServer.issueGate is required.",
    );
    invariant(
      approvalServer && typeof approvalServer.hasLiveToken === "function",
      "INVALID_DEPENDENCY",
      "approvalServer.hasLiveToken is required.",
    );
    this.store = store;
    this.approvalServer = approvalServer;
    this.defaultGatePolicyVersion = defaultGatePolicyVersion;
  }

  _decorateState(state) {
    const snapshot = deepClone(state);
    snapshot.derived = currentGoalDerived(snapshot, this.approvalServer);
    snapshot.blockers = snapshot.derived.blockers;
    snapshot.nextActions = snapshot.derived.nextActions;
    return snapshot;
  }

  _decorateTransaction(transaction) {
    const state = this._decorateState(transaction.state);
    return {
      ...transaction,
      revision: state.revision,
      blockers: state.blockers,
      nextActions: state.nextActions,
      state,
    };
  }

  async _hashRefs(refs, { allowEmpty = true } = {}) {
    const normalized = normalizeStringArray(refs, "artifactRefs", { allowEmpty });
    if (normalized.length === 0) return [];
    return this.store.hashArtifactRefs(normalized, {
      allowLoopback: false,
      allowLoopbackUrl: false,
      requireExisting: true,
    });
  }

  async getWorkflowState({ projectId, goalId, includeEvents = false, detail } = {}) {
    this._assertProjectId(projectId);
    const state = await this.store.read();
    const selectedGoal = selectReadGoal(state, goalId);
    if (detail !== undefined) {
      invariant(["summary", "working", "full"].includes(detail), "INVALID_READ_DETAIL", "Use summary or working (full is a compatibility alias).");
      const snapshot = this._decorateState({ ...state, currentGoal: selectedGoal, goalHistory: [],
        pendingGate: state.pendingGate?.goalId === selectedGoal?.id ? state.pendingGate : null,
        events: includeEvents ? state.events.slice(-20) : [] });
      if (!includeEvents) delete snapshot.events;
      return { state: snapshot, revision: state.revision, blockers: snapshot.blockers, nextActions: snapshot.nextActions,
        selectedGoalId: selectedGoal?.id ?? null, activeGoalId: state.currentGoal?.id ?? null,
        eventCount: state.events.length };
    }
    // Preserve the existing local-service/CLI contract; MCP reads always specify detail.
    const snapshot = this._decorateState(state);
    snapshot.recordIndex = deriveDecisionIndex(state, { goalId });
    snapshot.versionIndex = state.project.versionSnapshots ?? [];
    const eventCount = snapshot.events.length;
    if (!includeEvents) delete snapshot.events;
    // Keep the direct fields convenient for local callers while also exposing
    // the uniform mutation-style `state` envelope consumed by the MCP layer.
    return {
      ...snapshot,
      eventCount,
      state: deepClone(snapshot),
    };
  }

  async recordDecision(input) {
    this._assertProjectId(input.projectId);
    assertExpectedRevision(input.expectedRevision);
    const before = await this.store.read();
    invariant(before.revision === input.expectedRevision, "REVISION_CONFLICT", "State revision changed.", { actualRevision: before.revision });
    const artifacts = await this._hashRefs(input.artifactRefs ?? []);
    const record = prepareDecisionRecord({ ...input, artifactRefs: artifacts }, {
      projectId: before.project.id,
      goalIds: [...before.goalHistory, before.currentGoal].filter(Boolean).map(goal => goal.id),
      records: before.project.decisionRecords ?? [],
    });
    const transaction = await this.store.transact({ expectedRevision: input.expectedRevision,
      eventType: "PROJECT_DECISION_RECORDED", actor: "ai", goalId: record.scope.goalId ?? null }, state => {
      (state.project.decisionRecords ??= []).push(record);
      return { decision: record };
    });
    return { ...this._decorateTransaction(transaction), decision: record };
  }

  async getDecisionIndex({ projectId, goalId, validateLinks = true, view, format = "json", ...readOptions } = {}) {
    this._assertProjectId(projectId);
    const state = await this.store.read();
    if (goalId) selectReadGoal(state, goalId);
    if (view !== undefined) {
      const result = readWorkflowRecords(state, { ...readOptions, view, goalId });
      const selectedGoal = readOptions.scope === "project" ? state.currentGoal : selectReadGoal(state, goalId);
      const snapshot = this._decorateState({ ...state, currentGoal: selectedGoal, goalHistory: [], events: [],
        pendingGate: state.pendingGate?.goalId === selectedGoal?.id ? state.pendingGate : null });
      delete snapshot.events;
      const links = validateLinks && ["effective", "decisions"].includes(view)
        ? await validateDecisionLinks(state, { projectRoot: this.store.projectRoot,
          goalId: readOptions.scope === "project" ? undefined : selectedGoal?.id,
          projectOnly: readOptions.scope !== "project" && !selectedGoal }) : null;
      if (links) links.validationScope = { scope: readOptions.scope ?? "current",
        goalId: readOptions.scope === "project" ? null : selectedGoal?.id ?? null,
        coverage: "All registered decisions in the selected scope, including history; not only this page." };
      return { state: snapshot, revision: state.revision, eventCount: state.events.length, ...result,
        selectedGoalId: selectedGoal?.id ?? null, activeGoalId: state.currentGoal?.id ?? null,
        ...(links ? { links } : {}),
        ...(format === "markdown" && result.recordsPage ? { markdown: `# 共创记录查询\n\n项目：${state.project.id}；revision：${state.revision}\n\n\`\`\`json\n${JSON.stringify(result.recordsPage, null, 2)}\n\`\`\`\n` } : {}) };
    }
    const decisionIndex = deriveDecisionIndex(state, { goalId });
    const links = validateLinks ? await validateDecisionLinks(state, { projectRoot: this.store.projectRoot, goalId }) : null;
    return { state: this._decorateState(state), decisionIndex, markdown: renderDecisionIndex(state, { goalId }), links };
  }

  async recordGitVersion({ projectId, expectedRevision, goalId, kind, commit, summary, verification }) {
    this._assertProjectId(projectId);
    assertExpectedRevision(expectedRevision);
    invariant(goalId === null || (typeof goalId === "string" && goalId.length > 0), "GIT_SCOPE_REQUIRED",
      "Pass the relevant goal ID, or null for a project baseline or independent maintenance.");
    invariant(["BASELINE", "CHANGE"].includes(kind), "INVALID_GIT_VERSION_KIND", "Use BASELINE or CHANGE.");
    invariant(typeof summary === "string" && summary.trim() && summary.length <= 2000, "INVALID_GIT_SUMMARY", "Describe the saved version.");
    invariant(verification === undefined || (typeof verification === "string" && verification.trim() && verification.length <= 2000),
      "INVALID_GIT_VERIFICATION", "Describe the actual checks and results.");
    invariant(kind !== "CHANGE" || verification?.trim(), "GIT_VERIFICATION_REQUIRED", "Record the checks that passed for this change.");
    const state = await this.store.read();
    const existing = state.project.gitVersions?.find(item => item.goalId === goalId && item.kind === kind && item.commit === commit);
    if (existing) {
      invariant(existing.summary === summary.trim() && existing.verification === (verification?.trim() ?? null),
        "GIT_VERSION_ALREADY_RECORDED", "This commit already has a different log entry in this scope.");
      return { state: this._decorateState(state), revision: state.revision, gitVersion: existing };
    }
    invariant(state.revision === expectedRevision, "REVISION_CONFLICT", "State revision changed.", { actualRevision: state.revision });
    const goal = goalId === null ? null : getGoal(state, goalId);
    const git = await inspectGitCommit(this.store.projectRoot, commit, kind);
    const version = { id: newId("git"), kind, ...git, goalId, iteration: goal?.iteration ?? null,
      summary: summary.trim(), verification: verification?.trim() ?? null, recordedAt: nowIso() };
    const transaction = await this.store.transact({ expectedRevision, eventType: "GIT_VERSION_RECORDED", actor: "ai", goalId }, draft => {
      (draft.project.gitVersions ??= []).push(version);
      return { gitVersion: version };
    });
    return { ...this._decorateTransaction(transaction), gitVersion: version };
  }

  async recordVersionSnapshot(input) {
    this._assertProjectId(input.projectId);
    assertExpectedRevision(input.expectedRevision);
    const before = await this.store.read();
    invariant(before.revision === input.expectedRevision, "REVISION_CONFLICT", "State revision changed.", { actualRevision: before.revision });
    // Explicit null records project maintenance without associating it with a
    // product goal. Omitting the field retains the convenient current-goal default.
    const goal = input.goalId === null ? null : input.goalId !== undefined ? getGoal(before, input.goalId) : before.currentGoal;
    const manifest = await createVersionSnapshot(this.store, { ...input, goalId: goal?.id ?? null, iteration: goal?.iteration ?? null });
    const snapshotRef = { id: manifest.id, goalId: manifest.goalId, iteration: manifest.iteration,
      label: manifest.label, recordedAt: manifest.createdAt ?? manifest.recordedAt,
      coverage: manifest.coverage, fileCount: manifest.artifacts.length, git: manifest.git,
      manifestSha256: manifest.manifestSha256 };
    const transaction = await this.store.transact({ expectedRevision: input.expectedRevision,
      eventType: "VERSION_SNAPSHOT_RECORDED", actor: "ai", goalId: goal?.id ?? null }, state => {
      (state.project.versionSnapshots ??= []).push(snapshotRef);
      return { versionSnapshot: snapshotRef };
    });
    return { ...this._decorateTransaction(transaction), versionSnapshot: await readVersionSnapshot(this.store, manifest.id, { expectedManifestSha256: manifest.manifestSha256 }) };
  }

  async getVersionSnapshots({ projectId, goalId, snapshotId, verify = true } = {}) {
    this._assertProjectId(projectId);
    const state = await this.store.read();
    if (goalId) getGoal(state, goalId);
    const refs = (state.project.versionSnapshots ?? []).filter(item => (goalId === undefined || item.goalId === goalId) && (!snapshotId || item.id === snapshotId));
    invariant(!snapshotId || refs.length > 0, "SNAPSHOT_NOT_REGISTERED", "Snapshot is not registered in this project.");
    const versionSnapshots = await Promise.all(refs.map(item => readVersionSnapshot(this.store, item.id, { verify, expectedManifestSha256: item.manifestSha256 })));
    return { state: this._decorateState(state), versionSnapshots };
  }

  async restoreVersionSnapshot({ projectId, snapshotId, targetDirectory }) {
    this._assertProjectId(projectId);
    const state = await this.store.read();
    const snapshotRef = (state.project.versionSnapshots ?? []).find(item => item.id === snapshotId);
    invariant(snapshotRef, "SNAPSHOT_NOT_REGISTERED", "Snapshot is not registered in this project.");
    const restoration = await restoreVersionSnapshot(this.store, snapshotId, { targetDirectory, expectedManifestSha256: snapshotRef.manifestSha256 });
    return { state: this._decorateState(state), restoration };
  }

  _assertProjectId(projectId) {
    if (projectId === undefined) return;
    invariant(
      projectId === this.store.projectId,
      "PROJECT_MISMATCH",
      `This service is configured for ${this.store.projectId}, not ${projectId}.`,
      { expectedProjectId: this.store.projectId, actualProjectId: projectId },
    );
  }

  async defineGoal(input) {
    const { expectedRevision, projectId } = input;
    this._assertProjectId(projectId);
    const definition = input.goal ?? input;
    const goalId = definition.id ?? input.goalId;
    const title = definition.title ?? input.title;
    const scope = definition.scope ?? (input.objective ? [input.objective] : []);
    const outOfScope = definition.outOfScope ?? [];
    const objective = input.objective ?? scope.join("\n");
    const acceptanceCriteria = definition.acceptanceCriteria ?? input.acceptanceCriteria;
    const uiImpactLevel = definition.uiAssessment?.level ?? input.uiImpactLevel ?? 0;
    const uiAssessment = definition.uiAssessment ?? {
      level: uiImpactLevel,
      rationale: "Not supplied by the caller.",
      affectedSurfaces: [],
    };
    const requiredVerificationTypes =
      definition.verificationRequirements ?? input.requiredVerificationTypes ?? [];
    assertExpectedRevision(expectedRevision);
    const id = normalizeString(goalId, "goalId");
    const normalizedTitle = normalizeString(title, "title");
    const normalizedObjective = normalizeString(objective, "objective");
    const criteria = normalizeCriteria(acceptanceCriteria);
    invariant(
      UI_IMPACT_LEVELS.includes(uiImpactLevel),
      "INVALID_UI_IMPACT_LEVEL",
      `uiImpactLevel must be one of ${UI_IMPACT_LEVELS.join(", ")}.`,
    );
    const requestedVerifications = normalizeStringArray(
      requiredVerificationTypes,
      "requiredVerificationTypes",
    );
    for (const type of requestedVerifications) {
      invariant(VERIFICATION_TYPES.includes(type), "INVALID_VERIFICATION_TYPE", `Unknown verification type: ${type}`);
    }
    const verificationTypes = unique([
      ...requestedVerifications,
      ...(UI_VERIFICATIONS_BY_LEVEL[uiImpactLevel] ?? []),
    ]);
    const designInput = definition.designInput;
    if (designInput !== undefined) {
      invariant(uiImpactLevel > 0, "DESIGN_INPUT_NOT_APPLICABLE", "A non-UI goal has no design input.");
      invariant(["AI_AUTONOMOUS", "USER_WILL_DRAW", "USE_EXISTING_SKETCH"].includes(designInput.source), "INVALID_DESIGN_SOURCE", "Invalid design input source.");
      invariant(designInput.source !== "AI_AUTONOMOUS" || !(designInput.sketchRefs?.length), "SKETCH_NOT_APPLICABLE", "Autonomous input cannot claim a user sketch.");
    }
    const inputSketches = designInput?.sketchRefs?.length ? await this._hashRefs(designInput.sketchRefs) : [];
    invariant(designInput?.source !== "USE_EXISTING_SKETCH" || inputSketches.length > 0, "SKETCH_ARTIFACT_REQUIRED", "Provide the existing user sketch.");

    const transaction = await this.store.transact(
      {
        expectedRevision,
        eventType: "GOAL_DEFINED",
        actor: "ai",
        goalId: id,
      },
      (state) => {
        assertNoPendingGate(state);
        let previousDraft = null;
        if (state.currentGoal) {
          if (state.currentGoal.stage === "GOAL_DRAFT") {
            invariant(
              state.currentGoal.id === id,
              "DRAFT_GOAL_ID_IMMUTABLE",
              `Revise draft ${state.currentGoal.id} instead of replacing it with ${id}.`,
            );
            previousDraft = state.currentGoal;
          } else {
            invariant(
              ["ACCEPTED", "DEFERRED"].includes(state.currentGoal.stage) || (usesPlanWorkflow(state.currentGoal) && state.currentGoal.stage === "DELIVERED"),
              "ACTIVE_GOAL_EXISTS",
              `Goal ${state.currentGoal.id} is still active.`,
            );
            invariant(
              usesPlanWorkflow(state.currentGoal) || state.currentGoal.uiImpactLevel !== 3 ||
                state.currentGoal.stage === "DEFERRED" ||
                state.currentGoal.baselinePromotionDecision != null,
              "BASELINE_DECISION_REQUIRED",
              "Resolve the accepted level-3 baseline promotion gate before defining the next goal.",
            );
            state.goalHistory.push(state.currentGoal);
          }
        }
        invariant(
          !state.goalHistory.some((goal) => goal.id === id),
          "DUPLICATE_GOAL_ID",
          `Goal id ${id} already exists in history.`,
        );
        const at = nowIso();
        const gatePolicyVersion = previousDraft
          ? previousDraft.gatePolicyVersion ?? 1
          : this.defaultGatePolicyVersion;
        const planWorkflow = usesPlanWorkflow({ gatePolicyVersion });
        const authorization = planWorkflow ? normalizeString(input.authorization?.userMessage, "authorization.userMessage") : null;
        const internalUi = usesInternalUiReviews({ gatePolicyVersion, uiImpactLevel });
        const directionUi = usesDesignDirection({ gatePolicyVersion, uiImpactLevel });
        invariant(designInput === undefined || directionUi || planWorkflow, "LEGACY_POLICY_IMMUTABLE", "Inline design input does not migrate a legacy draft.");
        invariant(internalUi || planWorkflow || !requestedVerifications.includes("DESIGN_REVIEW"),
          "DESIGN_REVIEW_NOT_APPLICABLE", "Internal design review applies only to new-policy level-1 goals.");
        state.currentGoal = {
          id,
          ...(previousDraft && previousDraft.gatePolicyVersion === undefined ? {} : { gatePolicyVersion }),
          title: normalizedTitle,
          objective: normalizedObjective,
          scope: normalizeStringArray(scope, "goal.scope", { allowEmpty: false }),
          outOfScope: normalizeStringArray(outOfScope, "goal.outOfScope"),
          stage: planWorkflow ? "IMPLEMENTING" : "GOAL_DRAFT",
          ...(planWorkflow ? { authorization: { userMessage: authorization, recordedAt: at }, progressLog: [], deliveryArtifacts: [], technicalCompletion: null } : {}),
          iteration: 1,
          acceptanceCriteria: criteria,
          uiImpactLevel,
          uiAssessment: deepClone(uiAssessment),
          uiContext: uiImpactLevel === 0
            ? null
            : {
                designSource: directionUi || planWorkflow ? designInput?.source ?? "AI_AUTONOMOUS" : null,
                sourceDecision: null,
                sketchArtifacts: directionUi || planWorkflow ? inputSketches : [],
                designProposalArtifacts: [],
                designApproval: null,
                baselineRefUsed: null,
                candidateBaselineArtifact: null,
              },
          frontendDemos: [],
          currentDemoId: null,
          verification: {
            requirements: unique([...(internalUi ? ["DESIGN_REVIEW"] : []), ...(planWorkflow && verificationTypes.length === 0 ? ["CUSTOM"] : []), ...verificationTypes.filter(type => !planWorkflow || !["DEMO_LAUNCH", "NO_BACKEND_DEPENDENCY"].includes(type) || requestedVerifications.includes(type))])
              .map((type) => ({ type, required: true })),
            attempts: [],
          },
          feedbackHistory: [],
          humanDecisions: deepClone(previousDraft?.humanDecisions ?? []),
          acceptance: null,
          baselinePromotion: null,
          baselinePromotionDecision: null,
          createdAt: previousDraft?.createdAt ?? at,
          updatedAt: at,
        };
        return { goalId: id, stage: state.currentGoal.stage };
      },
    );
    return this._decorateTransaction(transaction);
  }

  async updateUiContext(input) {
    const {
      expectedRevision,
      projectId,
      goalId,
      sketchRefs,
      baselineRefUsed,
      candidateBaselineRef,
      uiAssessment,
      affectedSurfaces,
      baselineChangeSummary,
    } = input;
    this._assertProjectId(projectId);
    const designProposalRefs = input.designProposalRefs ??
      (input.designProposalRef === undefined ? undefined : [input.designProposalRef]);
    assertExpectedRevision(expectedRevision);
    const before = await this.store.read();
    invariant(before.revision === expectedRevision, "REVISION_CONFLICT", "State revision changed.", {
      expectedRevision,
      actualRevision: before.revision,
    });
    assertNoPendingGate(before);
    const beforeGoal = getGoal(before, goalId);
    invariant(beforeGoal.uiImpactLevel > 0, "UI_NOT_APPLICABLE", "A level-0 goal has no UI context.");
    const acceptedBaselineOnly = beforeGoal.stage === "ACCEPTED" && !usesPlanWorkflow(beforeGoal);
    if (acceptedBaselineOnly) {
      const acceptedDemo = getCurrentDemo(beforeGoal);
      invariant(
        beforeGoal.uiImpactLevel === 3 &&
          beforeGoal.acceptance != null &&
          acceptedDemo?.iteration === beforeGoal.iteration &&
          acceptedDemo.acceptance != null &&
          beforeGoal.baselinePromotionDecision == null &&
          candidateBaselineRef !== undefined &&
          sketchRefs === undefined &&
          designProposalRefs === undefined &&
          baselineRefUsed === undefined &&
          uiAssessment === undefined &&
          affectedSurfaces === undefined &&
          baselineChangeSummary === undefined,
        "POST_ACCEPTANCE_BASELINE_ONLY",
        "After acceptance, only the final candidate baseline may be registered before its human promotion decision.",
      );
    } else {
      invariant((usesPlanWorkflow(beforeGoal) && beforeGoal.stage !== "DEFERRED") || beforeGoal.stage === "GOAL_CONFIRMED" || (usesInternalUiReviews(beforeGoal) && beforeGoal.stage === "IMPLEMENTING"),
        "WRONG_STAGE", "UI context requires GOAL_CONFIRMED, or internal UI review while IMPLEMENTING.");
    }
    invariant(beforeGoal.uiContext.designSource != null, "DESIGN_SOURCE_REQUIRED", "Choose a design source first.");

    const artifacts = {
      sketchArtifacts: sketchRefs === undefined ? undefined : await this._hashRefs(sketchRefs, { allowEmpty: false }),
      designProposalArtifacts: designProposalRefs === undefined
        ? undefined
        : await this._hashRefs(designProposalRefs, { allowEmpty: false }),
      baselineRefUsed: baselineRefUsed === undefined
        ? undefined
        : (await this._hashRefs([baselineRefUsed], { allowEmpty: false }))[0],
      candidateBaselineArtifact: candidateBaselineRef === undefined
        ? undefined
        : (await this._hashRefs([candidateBaselineRef], { allowEmpty: false }))[0],
    };

    const transaction = await this.store.transact(
      {
        expectedRevision,
        eventType: acceptedBaselineOnly ? "FINAL_CANDIDATE_BASELINE_REGISTERED" : "UI_CONTEXT_UPDATED",
        actor: "ai",
        goalId,
      },
      (state) => {
        assertNoPendingGate(state);
        const goal = getGoal(state, goalId);
        if (acceptedBaselineOnly) {
          const acceptedDemo = getCurrentDemo(goal);
          invariant(
            goal.stage === "ACCEPTED" &&
              goal.uiImpactLevel === 3 &&
              goal.acceptance != null &&
              acceptedDemo?.iteration === goal.iteration &&
              acceptedDemo.acceptance != null &&
              goal.baselinePromotionDecision == null,
            "POST_ACCEPTANCE_BASELINE_BLOCKED",
            "The accepted goal is no longer eligible for a final candidate baseline update.",
          );
        } else {
          invariant((usesPlanWorkflow(goal) && goal.stage !== "DEFERRED") || goal.stage === "GOAL_CONFIRMED" || (usesInternalUiReviews(goal) && goal.stage === "IMPLEMENTING"),
            "WRONG_STAGE", "UI context requires GOAL_CONFIRMED, or internal UI review while IMPLEMENTING.");
        }
        const previousDesignHash = designReviewHash(goal);
        invariant(goal.uiImpactLevel > 0, "UI_NOT_APPLICABLE", "A level-0 goal has no UI context.");
        invariant(goal.uiContext.designSource != null, "DESIGN_SOURCE_REQUIRED", "Choose a design source first.");
        if (artifacts.sketchArtifacts !== undefined) {
          invariant(
            goal.uiContext.designSource !== "AI_AUTONOMOUS",
            "SKETCH_NOT_APPLICABLE",
            "An autonomous AI design cannot silently introduce a user sketch.",
          );
          if (goal.uiContext.designSource === "USE_EXISTING_SKETCH") {
            invariant(
              sameArtifactList(goal.uiContext.sketchArtifacts, artifacts.sketchArtifacts),
              "HUMAN_SKETCH_IMMUTABLE",
              "The original sketch selected by the user cannot be replaced by an AI write.",
            );
          } else if (goal.uiContext.sketchArtifacts.length > 0) {
            invariant(
              sameArtifactList(goal.uiContext.sketchArtifacts, artifacts.sketchArtifacts),
              "HUMAN_SKETCH_IMMUTABLE",
              "A registered user-drawn sketch cannot be replaced by an AI write.",
            );
          } else {
            goal.uiContext.sketchArtifacts = artifacts.sketchArtifacts;
          }
        }
        if (artifacts.designProposalArtifacts !== undefined) {
          goal.uiContext.designProposalArtifacts = artifacts.designProposalArtifacts;
          goal.uiContext.designApproval = null;
        }
        if (artifacts.baselineRefUsed !== undefined) goal.uiContext.baselineRefUsed = artifacts.baselineRefUsed;
        if (artifacts.candidateBaselineArtifact !== undefined) {
          invariant(goal.uiImpactLevel === 3, "LEVEL_3_REQUIRED", "Only level 3 may register a candidate baseline.");
          goal.uiContext.candidateBaselineArtifact = artifacts.candidateBaselineArtifact;
        }
        if (uiAssessment !== undefined) {
          invariant(
            uiAssessment.level === goal.uiImpactLevel,
            "UI_LEVEL_IMMUTABLE",
            "The confirmed goal's UI impact level cannot be changed through UI context.",
          );
          goal.uiAssessment = deepClone(uiAssessment);
        }
        if (affectedSurfaces !== undefined) {
          goal.uiAssessment.affectedSurfaces = normalizeStringArray(
            affectedSurfaces,
            "affectedSurfaces",
          );
        }
        if (baselineChangeSummary !== undefined) {
          goal.uiAssessment.baselineChangeSummary = normalizeString(
            baselineChangeSummary,
            "baselineChangeSummary",
          );
        }
        if (usesInternalUiReviews(goal) && goal.stage === "IMPLEMENTING" && previousDesignHash !== designReviewHash(goal)) {
          startNewIteration(goal, "internal_design_changed");
          goal.stage = "GOAL_CONFIRMED";
        }
        if (usesDesignDirection(goal) && goal.currentDemoId && previousDesignHash !== designReviewHash(goal)) {
          startNewIteration(goal, "direction_materials_changed");
          goal.stage = "GOAL_CONFIRMED";
        }
        if (usesPlanWorkflow(goal) && previousDesignHash !== designReviewHash(goal)) {
          startNewIteration(goal, "design_materials_changed");
          goal.stage = "IMPLEMENTING";
        }
        goal.updatedAt = nowIso();
        return { goalId, uiContext: deepClone(goal.uiContext) };
      },
    );
    return this._decorateTransaction(transaction);
  }

  async registerFrontendDemo(input) {
    const { expectedRevision, projectId, goalId } = input;
    this._assertProjectId(projectId);
    const suppliedDemo = input.demo ?? input;
    const artifactRefs = input.artifactRefs ?? [
      suppliedDemo.entryRef,
      ...(suppliedDemo.sourceRefs ?? []),
    ].filter(Boolean);
    const launchInstruction = input.launchInstruction ?? suppliedDemo.launchInstruction;
    const contract = input.contract ?? {
      mode: suppliedDemo.backendMode === "NONE" && suppliedDemo.dataMode === "MOCK"
        ? "FRONTEND_MOCK_ONLY"
        : null,
      usesSharedFrontendCode: suppliedDemo.usesSharedFrontendCode,
      usesRealApi: suppliedDemo.realApiCalls,
      includesSecrets: suppliedDemo.containsSecrets,
      usesRealClassroomData: suppliedDemo.usesRealClassroomData,
      usesMicrophone: suppliedDemo.requestsMicrophone,
      allowsExternalNetwork: suppliedDemo.externalNetworkRequests,
    };
    assertExpectedRevision(expectedRevision);
    const normalizedInstruction = normalizeString(launchInstruction, "launchInstruction");
    const normalizedContract = {
      mode: contract?.mode,
      usesSharedFrontendCode: contract?.usesSharedFrontendCode,
      usesRealApi: contract?.usesRealApi,
      includesSecrets: contract?.includesSecrets,
      usesRealClassroomData: contract?.usesRealClassroomData,
      usesMicrophone: contract?.usesMicrophone,
      allowsExternalNetwork: contract?.allowsExternalNetwork,
    };
    const contractBlockers = demoContractBlockers({ contract: normalizedContract });
    invariant(
      contractBlockers.length === 0,
      "INVALID_FRONTEND_DEMO_CONTRACT",
      "The demo must be frontend-only, mock-only, local, secret-free, and share product frontend code.",
      { blockers: contractBlockers },
    );
    const hashedArtifacts = await this._hashRefs(artifactRefs, { allowEmpty: false });
    const carried = [];
    let impactEvidence = [];
    if (input.changeImpact) {
      const before = await this.store.read();
      const goal = getGoal(before, goalId);
      invariant([3, 4].includes(goal.gatePolicyVersion) && goal.currentDemoId, "IMPACT_REUSE_NOT_APPLICABLE", "Scoped reuse requires a v3/v4 Demo replacement; old goals keep their invalidation policy.");
      invariant(before.revision === expectedRevision, "REVISION_CONFLICT", "State revision changed.", { actualRevision: before.revision, expectedRevision });
      normalizeString(input.changeImpact.summary, "changeImpact.summary");
      impactEvidence = await this._hashRefs(input.changeImpact.evidenceRefs, { allowEmpty: false });
      for (const type of unique(input.changeImpact.unchangedVerificationTypes ?? [])) {
        invariant(VERIFICATION_TYPES.includes(type) && !UI_VERIFICATION_TYPES.has(type) && type !== "DESIGN_REVIEW", "UNSAFE_VERIFICATION_REUSE", "Changed Demo UI and design checks must be rerun.");
        const attempt = goal.verification.attempts.find((item) => item.id === verificationMatrix(goal).find((item) => item.type === type)?.latestAttemptId);
        invariant(attempt?.result === "PASSED" && attempt.dependencyArtifacts?.length, "DEPENDENCY_EVIDENCE_REQUIRED", "Reuse needs a passing check with recorded dependency files.");
        for (const artifacts of [attempt.dependencyArtifacts, attempt.evidenceRefs]) {
          const current = await this._hashRefs(artifacts.map((item) => item.ref), { allowEmpty: false });
          invariant(current.every((item, index) => item.sha256 && item.sha256 === artifacts[index].sha256), "CHANGED_VERIFICATION_DEPENDENCY", "Changed dependencies or evidence require a fresh check.");
        }
        carried.push(deepClone(attempt));
      }
    }

    const transaction = await this.store.transact(
      {
        expectedRevision,
        eventType: "FRONTEND_DEMO_REGISTERED",
        actor: "ai",
        goalId,
      },
      (state) => {
        assertNoPendingGate(state);
        const goal = getGoal(state, goalId);
        invariant(goal.uiImpactLevel > 0, "UI_NOT_APPLICABLE", "A level-0 goal does not require a frontend demo.");
        if (usesPlanWorkflow(goal) && ["ACCEPTED", "DELIVERED"].includes(goal.stage)) {
          startNewIteration(goal, "delivered_work_revised");
          goal.stage = "IMPLEMENTING";
        }
        const directionPrototype = usesDesignDirection(goal) && goal.stage === "GOAL_CONFIRMED";
        invariant(goal.stage === "IMPLEMENTING" || directionPrototype, "WRONG_STAGE", "Register a demo during implementation, or a UI2 direction prototype after goal confirmation.");
        if (directionPrototype) {
          const blockers = internalDesignBlockers(state);
          invariant(blockers.length === 0, "DESIGN_MATERIALS_REQUIRED", "Register direction materials first.", { blockers });
        } else if (usesInternalUiReviews(goal)) {
          const blockers = [...internalDesignBlockers(state), ...verificationBlockers(goal, new Set(["DESIGN_REVIEW"]))];
          invariant(blockers.length === 0, "DESIGN_NOT_REVIEWED", "The current design must pass internal review first.", { blockers });
        } else if (!usesPlanWorkflow(goal)) {
          invariant(goal.uiContext.designApproval != null, "DESIGN_NOT_APPROVED", "The design must be approved first.");
        }

        const demoId = suppliedDemo.id ?? newId("demo");
        invariant(
          !goal.frontendDemos.some((candidate) => candidate.id === demoId),
          "DUPLICATE_DEMO_ID",
          `Frontend Demo id ${demoId} has already been used for this goal.`,
        );
        if (goal.currentDemoId) startNewIteration(goal, "frontend_demo_modified");
        const demo = {
          id: demoId,
          iteration: goal.iteration,
          artifactRefs: hashedArtifacts,
          entryRef: suppliedDemo.entryRef ?? null,
          sourceRefs: deepClone(suppliedDemo.sourceRefs ?? []),
          sourceRevision: suppliedDemo.sourceRevision ?? null,
          launchInstruction: normalizedInstruction,
          contract: normalizedContract,
          coveredStates: deepClone(suppliedDemo.coveredStates ?? []),
          targetViewports: deepClone(suppliedDemo.targetViewports ?? []),
          acceptance: null,
          registeredAt: nowIso(),
        };
        goal.frontendDemos.push(demo);
        goal.currentDemoId = demo.id;
        for (const previous of carried) {
          goal.verification.attempts.push({ ...previous, id: newId("verification"), iteration: goal.iteration,
            carriedFromAttemptId: previous.id, carryReason: input.changeImpact.summary, carryEvidenceRefs: impactEvidence,
            recordedAt: nowIso() });
        }
        goal.updatedAt = nowIso();
        return { goalId, demo: deepClone(demo) };
      },
    );
    return this._decorateTransaction(transaction);
  }

  async recordVerification(input) {
    const { expectedRevision, projectId, goalId } = input;
    this._assertProjectId(projectId);
    assertExpectedRevision(expectedRevision);
    const batch = input.verifications;
    invariant(batch === undefined || input.verification === undefined, "AMBIGUOUS_VERIFICATION_INPUT", "Use verification or verifications, not both.");
    const supplied = batch ?? [input.verification ?? input];
    invariant(Array.isArray(supplied) && supplied.length > 0 && supplied.length <= 30, "INVALID_VERIFICATION_BATCH", "Submit 1–30 checks per transaction.");
    const keys = supplied.map((item) => `${item.type}:${item.customType ?? ""}`);
    invariant(new Set(keys).size === keys.length, "DUPLICATE_VERIFICATION", "Do not submit conflicting checks in the same batch.");
    const prepared = await Promise.all(supplied.map((item) => this._prepareVerification(item)));
    const transaction = await this.store.transact(
      { expectedRevision, eventType: batch ? "VERIFICATIONS_RECORDED" : "VERIFICATION_RECORDED", actor: "ai", goalId },
      (state) => {
        assertNoPendingGate(state);
        const goal = getGoal(state, goalId);
        const attempts = prepared.map((item) => this._appendVerification(state, goal, item));
        return batch ? { goalId, attempts } : { goalId, attempt: attempts[0] };
      },
    );
    return this._decorateTransaction(transaction);
  }

  async _assertCurrentArtifacts(goal) {
    const attempts = verificationMatrix(goal).map(item => goal.verification.attempts.find(attempt => attempt.id === item.latestAttemptId));
    // Also check additional passing tests, even if not a required category.
    const latest = new Map();
    for (const item of goal.verification.attempts.filter(item => item.iteration === goal.iteration)) latest.set(`${item.type}:${item.customType ?? ""}`, item);
    attempts.push(...[...latest.values()].filter(item => item.result === "PASSED"));
    const artifacts = [...(goal.deliveryArtifacts ?? []), ...(getCurrentDemo(goal)?.artifactRefs ?? []),
      ...(goal.uiContext?.designProposalArtifacts ?? []), ...(goal.uiContext?.sketchArtifacts ?? []),
      ...(goal.uiContext?.baselineRefUsed ? [goal.uiContext.baselineRefUsed] : []),
      ...attempts.filter(Boolean).flatMap(item => [...item.evidenceRefs, ...(item.dependencyArtifacts ?? [])])];
    for (const artifact of artifacts) {
      const [current] = await this._hashRefs([artifact.ref], { allowEmpty: false });
      invariant(current.sha256 === artifact.sha256, "STALE_VERIFICATION_ARTIFACT", "A deliverable, test dependency or evidence changed; revise and rerun affected checks before completion/acceptance.", { ref: artifact.ref });
    }
  }

  async recordProgress(input) {
    const { projectId, goalId, expectedRevision, action = "CHECKPOINT", projectPlan, scopeChange } = input;
    this._assertProjectId(projectId);
    assertExpectedRevision(expectedRevision);
    invariant(["CHECKPOINT", "REVISE", "COMPLETE", "DEFER"].includes(action), "INVALID_PROGRESS_ACTION", "Unknown progress action.");
    const summary = normalizeString(input.summary, "summary");
    const before = await this.store.read();
    invariant(before.revision === expectedRevision, "REVISION_CONFLICT", "State revision changed.", { actualRevision: before.revision, expectedRevision });
    const beforeGoal = getGoal(before, goalId);
    invariant(usesPlanWorkflow(beforeGoal), "LEGACY_POLICY_IMMUTABLE", "Progress actions require a v4 goal; this does not migrate old goals.");
    const deliveryArtifacts = input.deliveryRefs === undefined ? undefined : await this._hashRefs(input.deliveryRefs, { allowEmpty: false });
    if (projectPlan) {
      normalizeString(projectPlan.objective, "projectPlan.objective");
      invariant(Array.isArray(projectPlan.milestones) && projectPlan.milestones.length > 0, "INVALID_PLAN", "Plan needs outcome-sized milestones.");
      const seen = new Set();
      for (const milestone of projectPlan.milestones) {
        normalizeString(milestone.id, "milestone.id"); normalizeString(milestone.title, "milestone.title");
        normalizeStringArray(milestone.completionCriteria, "milestone.completionCriteria", { allowEmpty: false });
        invariant(!seen.has(milestone.id) && (milestone.dependsOn ?? []).every(id => seen.has(id)), "INVALID_PLAN_DEPENDENCY", "Milestone ids must be unique and dependencies must precede consumers.");
        seen.add(milestone.id);
      }
    }
    if (scopeChange) {
      invariant(action === "REVISE", "SCOPE_CHANGE_REQUIRES_REVISION", "Revise scope explicitly, not through a log-only checkpoint.");
      normalizeString(scopeChange.userMessage, "scopeChange.userMessage");
      normalizeStringArray(scopeChange.scope, "scopeChange.scope", { allowEmpty: false });
      normalizeCriteria(scopeChange.acceptanceCriteria);
      invariant((scopeChange.verificationRequirements ?? []).every(type => VERIFICATION_TYPES.includes(type)), "INVALID_VERIFICATION_TYPE", "Unknown verification type.");
    }
    if (action === "COMPLETE") {
      const candidate = { ...beforeGoal, deliveryArtifacts: deliveryArtifacts ?? beforeGoal.deliveryArtifacts };
      invariant(candidate.deliveryArtifacts?.length, "DELIVERY_REQUIRED", "Technical completion needs actual deliverable files.");
      const blockers = verificationBlockers(candidate);
      invariant(blockers.length === 0, "VERIFICATION_INCOMPLETE", "Required checks must pass before technical completion.", { blockers });
      invariant(candidate.verification.attempts.some(item => item.iteration === candidate.iteration && item.result === "PASSED"), "VERIFICATION_REQUIRED", "Technical completion requires at least one evidence-backed passing check.");
      await this._assertCurrentArtifacts(candidate);
    }
    const transaction = await this.store.transact({ expectedRevision, eventType: `PROGRESS_${action}`, actor: "ai", goalId }, state => {
      assertNoPendingGate(state);
      const goal = getGoal(state, goalId);
      if (action === "REVISE") {
        startNewIteration(goal, summary);
        goal.stage = "IMPLEMENTING";
      }
      if (scopeChange) {
        (goal.definitionHistory ??= []).push({ scope: goal.scope, outOfScope: goal.outOfScope, acceptanceCriteria: goal.acceptanceCriteria,
          authorization: goal.authorization, revisedAt: nowIso() });
        goal.scope = normalizeStringArray(scopeChange.scope, "scopeChange.scope", { allowEmpty: false });
        goal.objective = goal.scope.join("\n");
        goal.outOfScope = normalizeStringArray(scopeChange.outOfScope ?? goal.outOfScope, "scopeChange.outOfScope");
        goal.acceptanceCriteria = normalizeCriteria(scopeChange.acceptanceCriteria);
        // Adding scope cannot silently remove required checks.
        goal.verification.requirements = unique([...goal.verification.requirements.map(item => item.type), ...(scopeChange.verificationRequirements ?? [])]).map(type => ({ type, required: true }));
        goal.authorization = { userMessage: scopeChange.userMessage, recordedAt: nowIso() };
      }
      if (deliveryArtifacts) {
        invariant(goal.stage === "IMPLEMENTING" || action === "COMPLETE", "REVISE_REQUIRED", "Use REVISE before changing a delivered/accepted artifact.");
        goal.deliveryArtifacts = deliveryArtifacts;
      }
      if (action === "COMPLETE") {
        invariant(["IMPLEMENTING", "DELIVERED"].includes(goal.stage), "WRONG_STAGE", "Reopen deferred/accepted work before changing completion.");
        goal.stage = "DELIVERED";
        goal.technicalCompletion = { iteration: goal.iteration, completedAt: nowIso(), summary, acceptance: "NOT_IMPLIED" };
      }
      if (action === "DEFER") goal.stage = "DEFERRED";
      if (projectPlan) state.project.plan = { ...deepClone(projectPlan), updatedAt: nowIso() };
      const entry = { id: newId("progress"), iteration: goal.iteration, action, summary,
        completed: normalizeStringArray(input.completed, "completed"), inProgress: normalizeStringArray(input.inProgress, "inProgress"),
        issues: normalizeStringArray(input.issues, "issues"), nextSteps: normalizeStringArray(input.nextSteps, "nextSteps"),
        recordedAt: nowIso() };
      (goal.progressLog ??= []).push(entry);
      goal.updatedAt = nowIso();
      return { goalId, progress: entry, stage: goal.stage,
        ...(projectPlan ? { projectPlan: deepClone(state.project.plan) } : {}),
        ...(scopeChange ? { scopeChange: deepClone(scopeChange) } : {}),
      };
    });
    return this._decorateTransaction(transaction);
  }

  async _prepareVerification(verification) {
    const {
      type,
      result,
      evidenceRefs = [],
      environment = {},
      notes = null,
      source = "AGENT_REPORTED",
      limitations = [],
      customType = null,
      dependencyRefs = [],
    } = verification;
    invariant(VERIFICATION_TYPES.includes(type), "INVALID_VERIFICATION_TYPE", `Unknown verification type: ${type}`);
    invariant(VERIFICATION_RESULTS.includes(result), "INVALID_VERIFICATION_RESULT", `Unknown verification result: ${result}`);
    if (type === "CUSTOM") normalizeString(customType, "customType");
    const normalizedEnvironment = typeof environment === "string"
      ? { kind: environment }
      : deepClone(environment ?? {});
    const requiredEnvironments = REQUIRED_ENVIRONMENTS_BY_TYPE[type];
    if (requiredEnvironments && result === "PASSED") {
      invariant(
        requiredEnvironments.has(normalizedEnvironment.kind) && normalizedEnvironment.simulated !== true,
        "EVIDENCE_ENVIRONMENT_MISMATCH",
        `${type} cannot be passed by a browser simulation or an unsupported environment.`,
        { requiredEnvironments: [...requiredEnvironments], environment: normalizedEnvironment },
      );
    }
    const hashedEvidence = await this._hashRefs(evidenceRefs, {
      allowEmpty: result === "FAILED",
    });
    if (["PASSED", "PARTIAL"].includes(result)) {
      invariant(hashedEvidence.length > 0, "VERIFICATION_EVIDENCE_REQUIRED", `${result} requires evidence artifacts.`);
    }

    const dependencyArtifacts = await this._hashRefs(dependencyRefs);
    return { type, result, hashedEvidence, normalizedEnvironment, notes, source, limitations, customType, dependencyArtifacts };
  }

  _appendVerification(state, goal, prepared) {
        const { type, result, hashedEvidence, normalizedEnvironment, notes, source, limitations, customType, dependencyArtifacts } = prepared;
        if (usesPlanWorkflow(goal)) {
          invariant(goal.stage === "IMPLEMENTING", "WRONG_STAGE", "Reopen delivered work before registering new verification.");
          invariant(result !== "PASSED" || dependencyArtifacts.length > 0, "DEPENDENCY_EVIDENCE_REQUIRED", "Passing plan-workflow checks must identify the files actually tested.");
        } else if (type === "DESIGN_REVIEW") {
          invariant(usesInternalUiReviews(goal), "DESIGN_REVIEW_NOT_APPLICABLE", "Internal design review applies only to new-policy level-1 goals.");
          invariant(["GOAL_CONFIRMED", "IMPLEMENTING"].includes(goal.stage), "WRONG_STAGE", "Confirm the goal before internal design review.");
          const blockers = internalDesignBlockers(state);
          invariant(blockers.length === 0, "DESIGN_REVIEW_BLOCKED", "Register design materials and the accepted baseline before review.", { blockers });
        } else {
          invariant(goal.stage === "IMPLEMENTING" || (usesDesignDirection(goal) && goal.stage === "GOAL_CONFIRMED" && UI_VERIFICATION_TYPES.has(type)), "WRONG_STAGE", "Only prototype UI checks may precede design direction confirmation.");
        }
        const currentDemo = getCurrentDemo(goal);
        if (UI_VERIFICATION_TYPES.has(type) && !usesPlanWorkflow(goal)) {
          invariant(
            currentDemo?.iteration === goal.iteration,
            "CURRENT_DEMO_REQUIRED",
            `${type} must be verified against the current registered frontend Demo.`,
          );
        }
        const attempt = {
          id: newId("verification"),
          type,
          iteration: goal.iteration,
          result,
          evidenceRefs: hashedEvidence,
          environment: normalizedEnvironment,
          notes,
          source,
          limitations: deepClone(limitations),
          customType,
          ...(dependencyArtifacts.length ? { dependencyArtifacts } : {}),
          ...(type === "DESIGN_REVIEW" ? { designArtifactHash: designReviewHash(goal) } : {}),
          demoId: UI_VERIFICATION_TYPES.has(type) ? currentDemo?.id ?? null : null,
          demoArtifactHash: UI_VERIFICATION_TYPES.has(type) && currentDemo
            ? hashObject(currentDemo.artifactRefs)
            : null,
          recordedAt: nowIso(),
        };
        goal.verification.attempts.push(attempt);
        if (type === "DESIGN_REVIEW" && result === "PASSED") goal.stage = "IMPLEMENTING";
        goal.updatedAt = nowIso();
        return deepClone(attempt);
  }

  async applyFeedbackRoute(input) {
    const {
      expectedRevision,
      projectId,
      goalId,
      classification,
      intentChangeBasis,
      criterionIds = [],
      candidateGoal = null,
    } = input;
    this._assertProjectId(projectId);
    const summary = input.summary ?? input.feedbackSummary;
    assertExpectedRevision(expectedRevision);
    invariant(
      FEEDBACK_CLASSIFICATIONS.includes(classification),
      "INVALID_FEEDBACK_CLASSIFICATION",
      `Unknown feedback classification: ${classification}`,
    );
    invariant(
      FEEDBACK_INTENT_CHANGE_BASES.includes(intentChangeBasis) &&
        FEEDBACK_BASIS_BY_CLASSIFICATION[classification] === intentChangeBasis,
      "FEEDBACK_ROUTE_NOT_APPLICABLE",
      "apply_feedback_route is only for an explicit user change to confirmed behavior, design, scope, or deferral. Handle implementation fixes without this route.",
      { expectedIntentChangeBasis: FEEDBACK_BASIS_BY_CLASSIFICATION[classification] },
    );
    const normalizedSummary = normalizeString(summary, "summary");

    const transaction = await this.store.transact(
      {
        expectedRevision,
        eventType: `FEEDBACK_${classification}`,
        actor: "ai",
        goalId,
      },
      (state) => {
        assertNoPendingGate(state);
        const goal = getGoal(state, goalId);
        const feedback = {
          id: newId("feedback"),
          classification,
          intentChangeBasis,
          summary: normalizedSummary,
          aiRationale: input.aiRationale ?? null,
          userMessageRef: input.userMessageRef ?? null,
          iteration: goal.iteration,
          recordedAt: nowIso(),
        };

        if (classification === "SCOPE_EXPANSION") {
          const candidate = {
            id: candidateGoal?.id ?? newId("candidate"),
            title: normalizeString(candidateGoal?.title ?? normalizedSummary, "candidateGoal.title"),
            objective: normalizeString(
              candidateGoal?.objective ?? candidateGoal?.summary ?? normalizedSummary,
              "candidateGoal.objective",
            ),
            sourceGoalId: goal.id,
            sourceFeedbackId: feedback.id,
            createdAt: nowIso(),
          };
          state.candidateGoals.push(candidate);
          feedback.candidateGoalId = candidate.id;
        } else {
          invariant(
            usesPlanWorkflow(goal) || !["ACCEPTED", "DEFERRED"].includes(goal.stage),
            "TERMINAL_GOAL",
            `Feedback cannot reopen ${goal.stage}; create a candidate goal instead.`,
          );
          if (classification === "WITHIN_SCOPE_REVISION") {
            invariant(
              ["IMPLEMENTING", "AWAITING_ACCEPTANCE"].includes(goal.stage) || (usesPlanWorkflow(goal) && ["ACCEPTED", "DELIVERED"].includes(goal.stage)),
              "WRONG_STAGE",
              "Within-scope implementation feedback requires an already confirmed goal.",
            );
            const knownCriteria = new Set(goal.acceptanceCriteria.map((criterion) => criterion.id));
            for (const criterionId of criterionIds) {
              invariant(knownCriteria.has(criterionId), "UNKNOWN_CRITERION", `Unknown criterion id: ${criterionId}`);
            }
            startNewIteration(goal, "within_scope_revision");
            goal.stage = "IMPLEMENTING";
          } else if (classification === "REDESIGN") {
            invariant(
              ["IMPLEMENTING", "AWAITING_ACCEPTANCE"].includes(goal.stage) || (usesPlanWorkflow(goal) && ["ACCEPTED", "DELIVERED"].includes(goal.stage)),
              "WRONG_STAGE",
              "Redesign feedback requires an already confirmed goal.",
            );
            startNewIteration(goal, "redesign");
            if (goal.uiImpactLevel > 0) {
              goal.stage = usesPlanWorkflow(goal) ? "IMPLEMENTING" : "GOAL_CONFIRMED";
              goal.uiContext.designProposalArtifacts = [];
              goal.uiContext.designApproval = null;
              goal.uiContext.candidateBaselineArtifact = null;
            } else {
              goal.stage = "IMPLEMENTING";
            }
          } else if (classification === "DEFER") {
            goal.stage = "DEFERRED";
          }
        }
        goal.feedbackHistory.push(feedback);
        goal.updatedAt = nowIso();
        return { goalId, feedback: deepClone(feedback) };
      },
    );
    return this._decorateTransaction(transaction);
  }

  async requestGate({ expectedRevision, projectId, goalId, gateType, reason, pageRequest }) {
    this._assertProjectId(projectId);
    assertExpectedRevision(expectedRevision);
    invariant(GATE_TYPES.includes(gateType), "INVALID_GATE_TYPE", `Unknown gate type: ${gateType}`);
    const normalizedReason = normalizeString(reason, "reason");
    invariant(
      pageRequest?.explicit === true &&
        typeof pageRequest.userMessage === "string" &&
        pageRequest.userMessage.trim().length > 0 &&
        pageRequest.userMessage.length <= 2_000,
      "USER_PAGE_REQUEST_REQUIRED",
      "仅用户明确索要本次验收界面时生成或重发；日常展示和修改无需询问是否验收。",
      { nextActions: [{ action: "ASK_USER_FOR_GATE_PAGE", gateType }] },
    );
    const normalizedPageRequest = { explicit: true, userMessage: pageRequest.userMessage.trim() };
    const state = await this.store.read();
    invariant(state.revision === expectedRevision, "REVISION_CONFLICT", "State revision changed.", {
      expectedRevision,
      actualRevision: state.revision,
    });
    const goal = getGoal(state, goalId);

    if (usesPlanWorkflow(goal)) await this._assertCurrentArtifacts(goal);

    if (state.pendingGate) {
      invariant(
        state.pendingGate.goalId === goalId && state.pendingGate.type === gateType,
        "PENDING_GATE_BLOCKS_WRITE",
        `Gate ${state.pendingGate.id} is already pending.`,
      );
      if (this.approvalServer.hasLiveToken(state.pendingGate.tokenHash)) {
        const decorated = this._decorateState(state);
        return {
          revision: decorated.revision,
          blockers: decorated.blockers,
          nextActions: decorated.nextActions,
          state: decorated,
          event: null,
          payload: { gate: deepClone(state.pendingGate), reissued: false },
        };
      }
      const issued = await this.approvalServer.issueGate({
        gateId: state.pendingGate.id,
        gateType,
        projectId: state.project.id,
        goalId,
        title: state.pendingGate.gate.title,
        summary: state.pendingGate.gate.summary,
        reason: state.pendingGate.gate.reason,
        choices: state.pendingGate.gate.choices,
        basis: state.pendingGate.basis,
      });
      const transaction = await this.store.transact(
        {
          expectedRevision,
          eventType: "HUMAN_GATE_REISSUED",
          actor: "system",
          goalId,
        },
        (draft) => {
          invariant(draft.pendingGate?.id === state.pendingGate.id, "PENDING_GATE_CHANGED", "Pending gate changed.");
          draft.pendingGate.url = issued.url;
          draft.pendingGate.tokenHash = issued.tokenHash;
          draft.pendingGate.reissuedAt = nowIso();
          draft.pendingGate.pageRequest = normalizedPageRequest;
          return { gate: deepClone(draft.pendingGate), reissued: true };
        },
      );
      return this._decorateTransaction(transaction);
    }

    const blockers = gateBlockers(state, gateType);
    invariant(blockers.length === 0, "GATE_BLOCKED", `${gateType} is blocked.`, { blockers });
    const basis = gateBasis(state, gateType);
    const gateId = newId("gate");
    const gate = {
      gateId,
      gateType,
      projectId: state.project.id,
      goalId,
      title: `${gateType}: ${goal.title}`,
      summary: gateSummary(goal, gateType),
      reason: normalizedReason,
      choices: normalizedGateChoices(gateType),
    };
    const issued = await this.approvalServer.issueGate({
      ...gate,
      basis,
    });

    const transaction = await this.store.transact(
      {
        expectedRevision,
        eventType: "HUMAN_GATE_REQUESTED",
        actor: "ai",
        goalId,
      },
      (draft) => {
        assertNoPendingGate(draft);
        const current = getGoal(draft, goalId);
        const currentBlockers = gateBlockers(draft, gateType);
        invariant(currentBlockers.length === 0, "GATE_BLOCKED", `${gateType} is blocked.`, {
          blockers: currentBlockers,
        });
        const previousStage = current.stage;
        if (gateType === "GOAL_ACCEPTANCE") current.stage = "AWAITING_ACCEPTANCE";
        draft.pendingGate = {
          id: gateId,
          type: gateType,
          goalId,
          iteration: current.iteration,
          ...(usesPlanWorkflow(current) ? { previousStage } : {}),
          url: issued.url,
          tokenHash: issued.tokenHash,
          gate,
          basis,
          basisHash: hashObject(basis),
          requestedAt: nowIso(),
          pageRequest: normalizedPageRequest,
        };
        current.updatedAt = nowIso();
        return { gate: deepClone(draft.pendingGate), reissued: false };
      },
    );
    return this._decorateTransaction(transaction);
  }

  async handleHumanDecision(envelope) {
    invariant(envelope && typeof envelope === "object", "INVALID_HUMAN_DECISION", "Decision envelope is required.");
    const state = await this.store.read();
    const pending = state.pendingGate;
    invariant(pending != null, "NO_PENDING_GATE", "No human gate is pending.");
    invariant(envelope.projectId === state.project.id, "PROJECT_MISMATCH", "Decision project does not match.");
    invariant(envelope.goalId === pending.goalId, "GOAL_MISMATCH", "Decision goal does not match.");
    invariant(envelope.gateId === pending.id, "GATE_MISMATCH", "Decision gate does not match.");
    invariant(envelope.gateType === pending.type, "GATE_TYPE_MISMATCH", "Decision gate type does not match.");
    invariant(envelope.tokenHash === pending.tokenHash, "TOKEN_MISMATCH", "Decision token does not match.");
    normalizeString(envelope.signature, "signature");
    normalizeString(envelope.keyId, "keyId");
    if (usesPlanWorkflow(state.currentGoal) && isAcceptDecision(envelope.decision)) await this._assertCurrentArtifacts(state.currentGoal);

    let designSourceArtifacts = null;
    const submittedArtifactRefs = Array.isArray(envelope.fields?.artifactRefs)
      ? envelope.fields.artifactRefs
      : envelope.fields?.artifactRef
        ? [envelope.fields.artifactRef]
        : [];
    if (
      pending.type === "DESIGN_SOURCE" &&
      normalizeDecision(envelope.decision) === "USE_EXISTING_SKETCH"
    ) {
      designSourceArtifacts = await this._hashRefs(submittedArtifactRefs, { allowEmpty: false });
    } else if (
      pending.type === "DESIGN_SOURCE" &&
      normalizeDecision(envelope.decision) === "USER_WILL_DRAW" &&
      submittedArtifactRefs.length > 0
    ) {
      designSourceArtifacts = await this._hashRefs(submittedArtifactRefs, { allowEmpty: false });
    }

    const transaction = await this.store.transact(
      {
        expectedRevision: state.revision,
        eventType: `HUMAN_DECISION_${pending.type}`,
        actor: `human:${envelope.keyId}`,
        goalId: pending.goalId,
      },
      (draft) => {
        invariant(draft.pendingGate?.id === pending.id, "PENDING_GATE_CHANGED", "Pending gate changed before decision commit.");
        invariant(draft.pendingGate.tokenHash === envelope.tokenHash, "TOKEN_MISMATCH", "Decision token changed.");
        const goal = getGoal(draft, pending.goalId);
        invariant(goal.iteration === pending.iteration, "ITERATION_MISMATCH", "Decision targets a stale iteration.");
        const decisionRecord = signedDecisionRecord(envelope, pending);
        goal.humanDecisions.push(decisionRecord);
        draft.pendingGate = null;

        if (pending.type === "DESIGN_SOURCE") {
          const decision = normalizeDecision(envelope.decision);
          if (isDeferDecision(decision)) {
            goal.stage = "DEFERRED";
          } else {
            invariant(DESIGN_SOURCE_MODES.includes(decision), "INVALID_DESIGN_SOURCE", `Unknown design source: ${decision}`);
            goal.uiContext.designSource = decision;
            goal.uiContext.sourceDecision = decisionRecord;
            goal.uiContext.sketchArtifacts = designSourceArtifacts ?? [];
          }
        } else if (isDeferDecision(envelope.decision)) {
          if (pending.type === "BASELINE_PROMOTION") {
            goal.baselinePromotionDecision = decisionRecord;
          } else {
            goal.stage = "DEFERRED";
          }
        } else if (pending.type === "GOAL_CONFIRMATION") {
          if (isAcceptDecision(envelope.decision)) {
            goal.stage = goal.uiImpactLevel === 0 ? "IMPLEMENTING" : "GOAL_CONFIRMED";
            if (usesInternalUiReviews(goal)) goal.uiContext.designSource = "AI_AUTONOMOUS";
          } else {
            invariant(isChangeDecision(envelope.decision), "INVALID_HUMAN_DECISION", "Use Accept, Changes, or Defer.");
            goal.stage = "GOAL_DRAFT";
          }
        } else if (pending.type === "DESIGN_APPROVAL") {
          if (isAcceptDecision(envelope.decision)) {
            goal.uiContext.designApproval = decisionRecord;
            goal.stage = "IMPLEMENTING";
          } else {
            invariant(isChangeDecision(envelope.decision), "INVALID_HUMAN_DECISION", "Use Accept, Changes, or Defer.");
            goal.uiContext.designApproval = null;
            goal.stage = "GOAL_CONFIRMED";
          }
        } else if (pending.type === "DESIGN_DIRECTION") {
          if (isAcceptDecision(envelope.decision)) {
            const blockers = gateBlockers({ ...draft, pendingGate: null }, "DESIGN_DIRECTION");
            invariant(blockers.length === 0, "GATE_BLOCKED", "Direction evidence is no longer valid.", { blockers });
            goal.uiContext.designApproval = decisionRecord;
            goal.stage = "IMPLEMENTING";
          } else {
            invariant(isChangeDecision(envelope.decision), "INVALID_HUMAN_DECISION", "Use Accept, Changes, or Defer.");
            startNewIteration(goal, "human_requested_direction_changes");
            goal.uiContext.designApproval = null;
            goal.stage = "GOAL_CONFIRMED";
          }
        } else if (pending.type === "UI_DEMO_ACCEPTANCE") {
          if (isAcceptDecision(envelope.decision)) {
            const demo = getCurrentDemo(goal);
            invariant(demo && demo.iteration === goal.iteration, "CURRENT_DEMO_REQUIRED", "The accepted demo is no longer current.");
            demo.acceptance = decisionRecord;
          } else {
            invariant(isChangeDecision(envelope.decision), "INVALID_HUMAN_DECISION", "Use Accept, Changes, or Defer.");
            startNewIteration(goal, "human_requested_demo_changes");
            goal.stage = "IMPLEMENTING";
          }
        } else if (pending.type === "GOAL_ACCEPTANCE") {
          if (isAcceptDecision(envelope.decision)) {
            const blockers = gateBlockers({ ...draft, pendingGate: null }, "GOAL_ACCEPTANCE");
            invariant(blockers.length === 0, "GATE_BLOCKED", "Goal acceptance is no longer valid.", { blockers });
            goal.acceptance = decisionRecord;
            goal.stage = "ACCEPTED";
          } else {
            invariant(isChangeDecision(envelope.decision), "INVALID_HUMAN_DECISION", "Use Accept, Changes, or Defer.");
            startNewIteration(goal, "human_requested_goal_changes");
            goal.stage = "IMPLEMENTING";
          }
        } else if (pending.type === "BASELINE_PROMOTION") {
          if (isAcceptDecision(envelope.decision)) {
            const blockers = gateBlockers({ ...draft, pendingGate: null }, "BASELINE_PROMOTION");
            invariant(blockers.length === 0, "GATE_BLOCKED", "Baseline promotion is no longer valid.", { blockers });
            goal.baselinePromotion = decisionRecord;
            goal.baselinePromotionDecision = decisionRecord;
            draft.project.currentUiBaselineRef = deepClone(goal.uiContext.candidateBaselineArtifact);
          } else {
            invariant(isChangeDecision(envelope.decision), "INVALID_HUMAN_DECISION", "Use Accept, Changes, or Defer.");
          }
        }

        goal.updatedAt = nowIso();
        return { goalId: goal.id, decision: deepClone(decisionRecord), stage: goal.stage };
      },
    );
    return this._decorateTransaction(transaction);
  }
}

export function createWorkflowService(dependencies) {
  return new WorkflowService(dependencies);
}
