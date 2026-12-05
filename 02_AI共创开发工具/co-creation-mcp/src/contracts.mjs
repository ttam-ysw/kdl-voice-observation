import { createHash, randomUUID } from "node:crypto";

export const SCHEMA_VERSION = 1;

// Frozen on goal creation. Missing versions are legacy, including old drafts.
export const CURRENT_GATE_POLICY_VERSION = 4;
export function usesPlanWorkflow(goal) {
  return goal?.gatePolicyVersion === 4;
}
export function usesInternalUiReviews(goal) {
  return [2, 3].includes(goal?.gatePolicyVersion) && goal.uiImpactLevel === 1;
}

export function usesDesignDirection(goal) {
  return goal?.gatePolicyVersion === 3 && goal.uiImpactLevel === 2;
}

export function gatePolicyFor(goal) {
  if (usesPlanWorkflow(goal)) return {
    version: 4, workflow: "PLAN_AND_LOG", designSource: goal.uiImpactLevel ? "GOAL_INPUT" : "NOT_APPLICABLE",
    designReview: goal.uiImpactLevel ? "INTERNAL" : "NOT_APPLICABLE",
    demoReview: goal.uiImpactLevel ? "INTERNAL" : "NOT_APPLICABLE",
    humanGates: [], optionalHumanGates: ["GOAL_ACCEPTANCE"],
  };
  const internal = usesInternalUiReviews(goal);
  const direction = usesDesignDirection(goal);
  const hasUi = goal.uiImpactLevel > 0;
  return {
    version: goal.gatePolicyVersion ?? 1,
    designSource: !hasUi ? "NOT_APPLICABLE" : internal ? "AI_AUTONOMOUS" : direction ? "GOAL_INPUT" : "HUMAN_CHOICE",
    designReview: !hasUi ? "NOT_APPLICABLE" : internal ? "INTERNAL" : direction ? "DIRECTION" : "HUMAN",
    demoReview: !hasUi ? "NOT_APPLICABLE" : internal || direction ? "INTERNAL" : "HUMAN",
    humanGates: ["GOAL_CONFIRMATION",
      ...(direction ? ["DESIGN_DIRECTION"] : hasUi && !internal ? ["DESIGN_SOURCE", "DESIGN_APPROVAL", "UI_DEMO_ACCEPTANCE"] : []),
      "GOAL_ACCEPTANCE", ...(goal.uiImpactLevel === 3 ? ["BASELINE_PROMOTION"] : [])],
  };
}

export const GOAL_STAGES = Object.freeze([
  "GOAL_DRAFT",
  "GOAL_CONFIRMED",
  "IMPLEMENTING",
  "DELIVERED",
  "AWAITING_ACCEPTANCE",
  "ACCEPTED",
  "DEFERRED",
]);

export const UI_IMPACT_LEVELS = Object.freeze([0, 1, 2, 3]);

export const DESIGN_SOURCE_MODES = Object.freeze([
  "USE_EXISTING_SKETCH",
  "USER_WILL_DRAW",
  "AI_AUTONOMOUS",
]);

export const GATE_TYPES = Object.freeze([
  "GOAL_CONFIRMATION",
  "DESIGN_SOURCE",
  "DESIGN_APPROVAL",
  "DESIGN_DIRECTION",
  "UI_DEMO_ACCEPTANCE",
  "BASELINE_PROMOTION",
  "GOAL_ACCEPTANCE",
]);

export const VERIFICATION_RESULTS = Object.freeze([
  "PASSED",
  "PARTIAL",
  "FAILED",
]);

export const VERIFICATION_TYPES = Object.freeze([
  "DESIGN_REVIEW",
  "DEMO_LAUNCH",
  "NO_BACKEND_DEPENDENCY",
  "AFFECTED_UI_STATES",
  "INTERACTION_FLOW",
  "VISUAL_CONSISTENCY",
  "RESPONSIVE_LAYOUT",
  "ACCESSIBILITY_BASIC",
  "REPRESENTATIVE_SCREEN_REGRESSION",
  "ANDROID_REAL_DEVICE",
  "IOS_REAL_DEVICE",
  "BACKEND_INTEGRATION",
  "REAL_RECORDING",
  "PERSISTENCE",
  "CUSTOM",
]);

export const FEEDBACK_CLASSIFICATIONS = Object.freeze([
  "WITHIN_SCOPE_REVISION",
  "REDESIGN",
  "SCOPE_EXPANSION",
  "DEFER",
]);

export const FEEDBACK_INTENT_CHANGE_BASES = Object.freeze([
  "CONFIRMED_BEHAVIOR_CHANGE",
  "CONFIRMED_DESIGN_CHANGE",
  "NEW_SCOPE",
  "USER_REQUESTED_DEFER",
]);

export class WorkflowError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "WorkflowError";
    this.code = code;
    this.details = details;
  }
}

export function invariant(condition, code, message, details = {}) {
  if (!condition) {
    throw new WorkflowError(code, message, details);
  }
}

export function canonicalize(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonicalize(value[key])]),
    );
  }
  return value;
}

export function stableStringify(value) {
  return JSON.stringify(canonicalize(value));
}

export function sha256(value) {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(String(value), "utf8");
  return createHash("sha256").update(bytes).digest("hex");
}

export function hashObject(value) {
  return sha256(stableStringify(value));
}

export function newId(prefix) {
  return `${prefix}_${randomUUID().replaceAll("-", "")}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function deepClone(value) {
  return structuredClone(value);
}

export function createInitialState({ projectId, projectRoot }) {
  return {
    schemaVersion: SCHEMA_VERSION,
    revision: 0,
    project: {
      id: projectId,
      root: projectRoot,
      currentUiBaselineRef: null,
    },
    currentGoal: null,
    goalHistory: [],
    candidateGoals: [],
    pendingGate: null,
    events: [],
  };
}
