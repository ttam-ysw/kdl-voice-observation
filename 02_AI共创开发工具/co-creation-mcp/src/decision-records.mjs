import { stat } from "node:fs/promises";
import {
  deepClone,
  invariant,
  newId,
  nowIso,
} from "./contracts.mjs";
import { resolveProjectArtifact } from "./store.mjs";

export const DECISION_KINDS = Object.freeze(["USER_DECISION", "AI_PROPOSAL"]);
export const DECISION_SOURCE_TYPES = Object.freeze(["USER_MESSAGE", "DOCUMENT", "AI_PROPOSAL"]);
export const DECISION_SCOPE_TYPES = Object.freeze(["PROJECT", "GOAL"]);

function nonEmpty(value, field) {
  invariant(typeof value === "string" && value.trim().length > 0,
    "INVALID_DECISION_RECORD", `${field} must be a non-empty string.`, { field });
  return value;
}

function scopeKey(scope) {
  return scope?.type === "GOAL" ? `GOAL:${scope.goalId}` : "PROJECT";
}

function normalizeRefs(refs) {
  invariant(Array.isArray(refs), "INVALID_DECISION_RECORD", "artifactRefs must be an array.");
  return refs.map(ref => {
    if (typeof ref === "string") return nonEmpty(ref, "artifactRefs").trim();
    invariant(ref && typeof ref === "object" && !Array.isArray(ref),
      "INVALID_DECISION_RECORD", "artifactRefs must contain strings or hashed reference objects.");
    nonEmpty(ref.ref, "artifactRefs.ref");
    return deepClone(ref);
  });
}

function assertDecisionGraph(records, projectId) {
  invariant(Array.isArray(records), "INVALID_DECISION_GRAPH", "Decision records must be an array.");
  const byId = new Map();
  for (const record of records) {
    invariant(record && typeof record === "object" && typeof record.id === "string",
      "INVALID_DECISION_GRAPH", "Each decision requires a unique ID.");
    invariant(record.projectId === projectId, "DECISION_PROJECT_MISMATCH",
      "Decision records must belong to the selected project.");
    invariant(DECISION_KINDS.includes(record.kind) && DECISION_SCOPE_TYPES.includes(record.scope?.type),
      "INVALID_DECISION_GRAPH", "Decision records require a known kind and scope.");
    invariant(!byId.has(record.id), "DUPLICATE_DECISION_ID", `Duplicate decision ID: ${record.id}`);
    byId.set(record.id, record);
  }
  const replacedBy = new Map();
  const visited = new Set();
  const visiting = new Set();
  function visit(record) {
    invariant(!visiting.has(record.id), "DECISION_SUPERSESSION_CYCLE", "Decision supersession cannot contain cycles.");
    if (visited.has(record.id)) return;
    visiting.add(record.id);
    const seen = new Set();
    for (const targetId of record.supersedes ?? []) {
      invariant(!seen.has(targetId), "DUPLICATE_SUPERSESSION", `Repeated superseded decision: ${targetId}`);
      seen.add(targetId);
      const target = byId.get(targetId);
      invariant(target, "DECISION_NOT_FOUND", `Superseded decision does not exist: ${targetId}`);
      invariant(scopeKey(record.scope) === scopeKey(target.scope),
        "DECISION_SCOPE_MISMATCH", "A decision can supersede only decisions in the same scope.");
      invariant(record.projectId === target.projectId,
        "DECISION_PROJECT_MISMATCH", "A decision cannot supersede another project's decision.");
      invariant(record.kind === target.kind,
        "DECISION_KIND_MISMATCH", "AI proposals and user decisions cannot supersede each other.");
      const replacingId = replacedBy.get(targetId);
      invariant(!replacingId || replacingId === record.id,
        "DECISION_ALREADY_SUPERSEDED", `Decision ${targetId} already has a replacement.`);
      replacedBy.set(targetId, record.id);
      visit(target);
    }
    visiting.delete(record.id);
    visited.add(record.id);
  }
  for (const record of records) visit(record);
  return { byId, replacedBy };
}

/** Prepare an append-only requirement/intent record, never a signed gate decision. */
export function prepareDecisionRecord(input, {
  projectId,
  goalIds = [],
  records = [],
  recordedAt = nowIso(),
  id = newId("project_decision"),
} = {}) {
  invariant(input && typeof input === "object" && !Array.isArray(input),
    "INVALID_DECISION_RECORD", "decision must be an object.");
  nonEmpty(projectId, "projectId");
  invariant(input.projectId === undefined || input.projectId === projectId,
    "DECISION_PROJECT_MISMATCH", "Decision projectId does not match the selected project.");
  for (const reserved of ["signature", "acceptance", "gateType", "decidedAt", "isHumanAcceptance"]) {
    invariant(input[reserved] === undefined, "SIGNED_DECISION_FIELD_FORBIDDEN",
      "Requirement records cannot impersonate a human acceptance or gate decision.", { field: reserved });
  }
  const kind = input.kind ?? "USER_DECISION";
  invariant(DECISION_KINDS.includes(kind), "INVALID_DECISION_KIND", "Use USER_DECISION or AI_PROPOSAL.");
  const summary = nonEmpty(input.summary, "summary").trim();
  // Preserve the user's literal words, including whitespace; normalize only labels.
  const userMessage = nonEmpty(input.userMessage, "userMessage");
  invariant(input.source && typeof input.source === "object" && !Array.isArray(input.source),
    "DECISION_SOURCE_REQUIRED", "A decision requires its actual source reference.");
  const source = {
    type: input.source.type,
    ref: nonEmpty(input.source.ref, "source.ref").trim(),
  };
  invariant(DECISION_SOURCE_TYPES.includes(source.type), "INVALID_DECISION_SOURCE", "Unknown decision source type.");
  invariant(kind === "AI_PROPOSAL" ? source.type === "AI_PROPOSAL" : source.type !== "AI_PROPOSAL",
    "DECISION_SOURCE_KIND_MISMATCH", "AI proposals must not be presented as user decisions.");
  if (input.source.line !== undefined) {
    invariant(Number.isInteger(input.source.line) && input.source.line >= 1,
      "INVALID_DECISION_SOURCE", "source.line must be a positive integer.");
    source.line = input.source.line;
  }
  const inputScope = input.scope ?? { type: "PROJECT" };
  invariant(inputScope && typeof inputScope === "object" && DECISION_SCOPE_TYPES.includes(inputScope.type),
    "INVALID_DECISION_SCOPE", "Use a PROJECT or GOAL scope.");
  const scope = { type: inputScope.type };
  if (scope.type === "GOAL") {
    scope.goalId = nonEmpty(inputScope.goalId, "scope.goalId").trim();
    invariant(goalIds.includes(scope.goalId), "DECISION_GOAL_NOT_FOUND", "The scoped goal must exist in the selected project.");
  } else {
    invariant(inputScope.goalId === undefined || inputScope.goalId === null,
      "INVALID_DECISION_SCOPE", "A project-scoped decision cannot carry a goalId.");
  }
  const supersedes = input.supersedes ?? [];
  invariant(Array.isArray(supersedes), "INVALID_DECISION_RECORD", "supersedes must be an array.");
  const recordId = nonEmpty(input.id ?? id, "id").trim();
  invariant(!records.some(record => record.id === recordId), "DUPLICATE_DECISION_ID", `Duplicate decision ID: ${recordId}`);
  invariant(typeof recordedAt === "string" && Number.isFinite(Date.parse(recordedAt)),
    "INVALID_DECISION_RECORD", "recordedAt must be a valid timestamp.");
  const record = {
    id: recordId,
    projectId,
    kind,
    summary,
    userMessage,
    source,
    scope,
    supersedes: supersedes.map(value => nonEmpty(value, "supersedes").trim()),
    artifactRefs: normalizeRefs(input.artifactRefs ?? []),
    recordedAt,
    recordedBy: "AI",
    isHumanAcceptance: false,
  };
  // Validate the whole chain so imported broken/ambiguous graphs cannot produce
  // an apparently authoritative effective view.
  assertDecisionGraph([...records, record], projectId);
  return record;
}

/** Read-only generated views; missing records on legacy state are not migrated. */
export function deriveDecisionIndex(state, { goalId, projectOnly = false, includeHistory = true, includeHumanDecisions = true } = {}) {
  const records = state.project?.decisionRecords ?? [];
  const { replacedBy } = assertDecisionGraph(records, state.project.id);
  const selected = records.filter(record => record.scope.type === "PROJECT" || (!projectOnly && (!goalId || record.scope.goalId === goalId)));
  const history = selected.map(record => ({
    ...deepClone(record),
    status: replacedBy.has(record.id) ? "SUPERSEDED" : record.kind === "AI_PROPOSAL" ? "PROPOSED" : "EFFECTIVE",
    supersededBy: replacedBy.has(record.id) ? [replacedBy.get(record.id)] : [],
  }));
  const goals = [...(state.goalHistory ?? []), ...(state.currentGoal ? [state.currentGoal] : [])];
  return {
    projectId: state.project.id,
    revision: state.revision,
    goalId: goalId ?? null,
    effective: history.filter(record => record.status === "EFFECTIVE"),
    ...(includeHistory ? { history } : {}),
    proposals: history.filter(record => record.kind === "AI_PROPOSAL"),
    ...(includeHumanDecisions ? { humanGateDecisions: goals.filter(goal => !goalId || goal.id === goalId).flatMap(goal =>
      (goal.humanDecisions ?? []).map(decision => ({ ...deepClone(decision), goalId: goal.id }))) } : {}),
  };
}

function escapeMarkdown(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/([\\`*_{}\[\]()#!|])/g, "\\$1").replace(/\r?\n/g, " ");
}

function refText(ref) { return typeof ref === "string" ? ref : ref.ref; }

function renderRecord(record) {
  const lines = [
    `- ${escapeMarkdown(record.id)}：${escapeMarkdown(record.summary)}`,
    `  范围：${record.scope.type === "PROJECT" ? "项目" : escapeMarkdown(record.scope.goalId)}；状态：${record.status}`,
    `  原话：${escapeMarkdown(record.userMessage)}`,
    `  来源：${record.source.type} / ${escapeMarkdown(record.source.ref)}${record.source.line ? `:${record.source.line}` : ""}`,
  ];
  if (record.supersedes.length) lines.push(`  替代：${record.supersedes.map(escapeMarkdown).join("、")}`);
  if (record.supersededBy.length) lines.push(`  后续替代：${record.supersededBy.map(escapeMarkdown).join("、")}`);
  if (record.artifactRefs.length) lines.push(`  关联资料：${record.artifactRefs.map(ref => escapeMarkdown(refText(ref))).join("；")}`);
  return lines;
}

/** Return generated Markdown; callers must never replace human-authored notes. */
export function renderDecisionIndex(state, options = {}) {
  const index = deriveDecisionIndex(state, options);
  const lines = [
    "<!-- co-creation:generated-decision-index:v1 -->",
    "# 共创决定索引（自动派生）", "",
    `项目：${escapeMarkdown(index.projectId)}；revision：${index.revision}`, "",
    "以下需求决定由 AI 根据来源登记，不是签名人工验收；AI 建议不构成执行授权。", "",
  ];
  for (const [label, records] of [["当前有效用户决定", index.effective], ["AI 建议", index.proposals], ["完整登记历史", index.history]]) {
    lines.push(`## ${label}`, "");
    if (!records.length) lines.push("暂无登记。", "");
    else for (const record of records) lines.push(...renderRecord(record), "");
  }
  lines.push("## 既有人工门禁决定（单独保留）", "");
  if (!index.humanGateDecisions.length) lines.push("暂无门禁决定。");
  for (const decision of index.humanGateDecisions) {
    lines.push(`- ${escapeMarkdown(decision.goalId)} / ${escapeMarkdown(decision.id)}：${escapeMarkdown(decision.gateType)} / ${escapeMarkdown(decision.decision)}`);
  }
  lines.push("", "人工详细说明和原始签名事件保持原位；此索引可重新生成，不修改目标或验收状态。", "");
  return lines.join("\n");
}

/** Check project-local links without opening network locations or changing state. */
export async function validateDecisionLinks(state, { projectRoot = state.project.root, goalId, projectOnly = false } = {}) {
  invariant(projectRoot === state.project.root, "DECISION_PROJECT_ROOT_MISMATCH",
    "Link validation must use the selected project's root.");
  const index = deriveDecisionIndex(state, { goalId, projectOnly });
  const links = [];
  for (const record of index.history) {
    const refs = record.artifactRefs.map(refText);
    if (record.source.type === "DOCUMENT") refs.push(record.source.ref);
    for (const ref of [...new Set(refs)]) {
      try {
        const resolved = await resolveProjectArtifact(projectRoot, ref, { allowLoopback: false, requireExisting: true });
        invariant(resolved.kind === "file" && (await stat(resolved.path)).isFile(),
          "ARTIFACT_NOT_FILE", "Decision links must point to project-local files.");
        links.push({ decisionId: record.id, ref, valid: true });
      } catch (error) {
        links.push({ decisionId: record.id, ref, valid: false, code: error.code ?? "DECISION_LINK_ERROR", message: error.message });
      }
    }
  }
  return { projectId: index.projectId, checkedCount: links.length, valid: links.every(link => link.valid), links };
}
