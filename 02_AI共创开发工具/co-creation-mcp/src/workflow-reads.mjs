import { deepClone, gatePolicyFor, hashObject, invariant, sha256 } from "./contracts.mjs";
import { deriveDecisionIndex } from "./decision-records.mjs";

export const READ_VIEWS = Object.freeze(["effective", "decisions", "human_decisions", "progress", "feedback", "definitions", "events", "goals", "plan", "candidates", "context", "git_versions"]);
export const DEFAULT_READ_CHARS = 48_000;

export function selectReadGoal(state, goalId) {
  if (goalId === undefined || goalId === null) return state.currentGoal ?? null;
  const goal = [state.currentGoal, ...(state.goalHistory ?? [])].find(item => item?.id === goalId);
  invariant(goal, "GOAL_NOT_FOUND", "The requested goal does not exist in this project.");
  return goal;
}

export function effectiveReadIndex(state, goalId = state.currentGoal?.id) {
  return deriveDecisionIndex(state, { goalId, projectOnly: !goalId, includeHistory: false, includeHumanDecisions: false });
}

export function selectedPlan(state, goalId = state.currentGoal?.id) {
  const plan = state.project.plan;
  if (!plan) return null;
  return { objective: plan.objective, milestones: (plan.milestones ?? []).filter(item => item.id === goalId) };
}

// A separate read projection: no saved goal, signature or historical definition is rewritten.
export function goalContextRecord(goal) {
  if (!goal) return null;
  const demo = goal.frontendDemos?.find(item => item.id === goal.currentDemoId);
  return deepClone({
    id: goal.id, title: goal.title, objective: goal.objective, stage: goal.stage,
    iteration: goal.iteration, gatePolicy: gatePolicyFor(goal),
    scope: goal.scope ?? [], outOfScope: goal.outOfScope ?? [],
    acceptanceCriteria: goal.acceptanceCriteria ?? [], authorization: goal.authorization ?? null,
    uiImpactLevel: goal.uiImpactLevel, uiAssessment: goal.uiAssessment ?? null, uiContext: goal.uiContext ? {
      designSource: goal.uiContext.designSource,
      sketchArtifacts: goal.uiContext.sketchArtifacts ?? [],
      baselineRefUsed: goal.uiContext.baselineRefUsed ?? null,
      designProposalArtifacts: goal.uiContext.designProposalArtifacts ?? [],
      candidateBaselineArtifact: goal.uiContext.candidateBaselineArtifact ?? null,
      designApproved: Boolean(goal.uiContext.designApproval),
    } : null,
    verificationRequirements: goal.verification?.requirements ?? [],
    demo: demo ? { id: demo.id, iteration: demo.iteration, entryRef: demo.entryRef,
      sourceRefs: demo.sourceRefs ?? (demo.artifactRefs ?? []).map(item => typeof item === "string" ? item : item.ref),
      launchInstruction: demo.launchInstruction, coveredStates: demo.coveredStates ?? [],
      targetViewports: demo.targetViewports ?? [], contract: demo.contract ?? null,
      accepted: Boolean(demo.acceptance), registeredAt: demo.registeredAt ?? null } : null,
    technicalCompletion: goal.technicalCompletion ?? null,
    deliveryArtifacts: goal.deliveryArtifacts ?? [], latestProgress: goal.progressLog?.at(-1) ?? null,
    latestFeedback: goal.feedbackHistory?.at(-1) ?? null,
    feedbackHistory: goal.feedbackHistory ?? [],
  });
}

export function contextReadRecords(state) {
  const goal = state.currentGoal;
  return [
    ...(goal ? [{ id: "goal", goalId: goal.id, record: goalContextRecord(goal) }] : []),
    ...(state.project.plan ? [{ id: "plan", goalId: goal?.id ?? null, record: selectedPlan(state) }] : []),
  ];
}

function querySelection(state, options) {
  const view = options.view ?? "effective";
  const scope = options.scope ?? "current";
  invariant(READ_VIEWS.includes(view), "INVALID_READ_VIEW", "Unknown history view.");
  invariant(["current", "project"].includes(scope), "INVALID_READ_SCOPE", "Use current or project scope.");
  invariant(!(scope === "project" && options.goalId), "AMBIGUOUS_READ_SCOPE", "Use either project scope or one goalId.");
  invariant(view !== "context" || scope === "current", "INVALID_READ_SCOPE", "Context records require one selected goal.");
  invariant(view !== "candidates" || scope === "project", "INVALID_READ_SCOPE", "Candidate goals require explicit project scope.");
  const goal = scope === "project" ? null : selectReadGoal(state, options.goalId);
  return { view, scope, goal, goalId: goal?.id ?? null };
}

function recordsFor(state, selection) {
  const { view, scope, goal, goalId } = selection;
  const goals = scope === "project" ? [...(state.goalHistory ?? []), ...(state.currentGoal ? [state.currentGoal] : [])] : goal ? [goal] : [];
  if (view === "context") return contextReadRecords({ ...state, currentGoal: goal });
  if (view === "git_versions") return (state.project.gitVersions ?? [])
    .filter(record => scope === "project" || record.goalId === goalId)
    .map(record => ({ id: record.id, goalId: record.goalId, record }));
  if (view === "plan") return state.project.plan ? [{ id: "plan", goalId: null,
    record: scope === "project" ? state.project.plan : selectedPlan(state, goalId) }] : [];
  if (view === "candidates") return (state.candidateGoals ?? []).map((record, index) => ({ id: record.id ?? `candidate:${index}`, goalId: null, record }));
  if (view === "effective" || view === "decisions") {
    const index = deriveDecisionIndex(state, { goalId: scope === "project" ? undefined : goalId,
      projectOnly: scope !== "project" && !goalId, includeHistory: view === "decisions", includeHumanDecisions: false });
    return (view === "effective" ? index.effective : index.history).map(record => ({ id: record.id, goalId: record.scope.goalId ?? null, record }));
  }
  if (view === "events") return (state.events ?? []).filter(event => scope === "project" || event.goalId == null || event.goalId === goalId)
    .map(event => ({ id: event.eventId, goalId: event.goalId ?? null, record: event }));
  if (view === "goals") return goals.map(item => ({ id: item.id, goalId: item.id, record: item }));
  const field = { human_decisions: "humanDecisions", progress: "progressLog", feedback: "feedbackHistory", definitions: "definitionHistory" }[view];
  return goals.flatMap(item => (item[field] ?? []).map((record, index) => ({
    id: record.id ?? `${item.id}:${view}:${index}`, goalId: item.id, record,
  })));
}

function cursorIdentity(state, selection) {
  return hashObject({ projectId: state.project.id, root: state.project.root,
    revision: state.revision, view: selection.view, scope: selection.scope, goalId: selection.goalId });
}

export function readRequest(state, options = {}) {
  return { tool: "get_decision_index", arguments: {
    projectRoot: state.project.root, projectId: state.project.id, ...options,
  } };
}

function cursorFor(identity, offset) {
  return Buffer.from(JSON.stringify({ version: 1, identity, offset })).toString("base64url");
}

function parseCursor(cursor, identity) {
  if (!cursor) return 0;
  let parsed;
  try { parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")); } catch { /* validated below */ }
  invariant(parsed?.version === 1 && parsed.identity === identity && Number.isInteger(parsed.offset) && parsed.offset >= 0,
    "INVALID_READ_CURSOR", "The cursor is invalid or its project, goal, view or revision changed; restart the read.");
  return parsed.offset;
}

export function readWorkflowRecords(state, options = {}) {
  const selection = querySelection(state, options);
  const limit = options.limit ?? 20;
  const maxChars = options.maxChars ?? DEFAULT_READ_CHARS;
  invariant(Number.isInteger(limit) && limit >= 1 && limit <= 100, "INVALID_READ_LIMIT", "limit must be 1 to 100.");
  invariant(Number.isInteger(maxChars) && maxChars >= 1_000 && maxChars <= 64_000, "INVALID_READ_BUDGET", "maxChars must be 1000 to 64000.");
  const records = recordsFor(state, selection);
  const query = { view: selection.view, scope: selection.scope, ...(selection.goalId ? { goalId: selection.goalId } : {}) };
  const identity = cursorIdentity(state, selection);
  if (options.recordId !== undefined) {
    invariant(!options.cursor, "AMBIGUOUS_READ_CURSOR", "A record read cannot also use a page cursor.");
    const matches = records.filter(item => item.id === options.recordId);
    invariant(matches.length <= 1, "AMBIGUOUS_READ_RECORD", "This ID occurs in several goals; select one goalId.");
    const entry = matches[0];
    invariant(entry, "READ_RECORD_NOT_FOUND", "The record is not in the requested scope.");
    const serialized = JSON.stringify(entry.record);
    const digest = sha256(serialized);
    invariant(!options.expectedSha256 || options.expectedSha256 === digest, "READ_RECORD_CHANGED", "The record changed; restart this record read.");
    const offset = options.offset ?? 0;
    invariant(Number.isInteger(offset) && offset >= 0 && offset <= serialized.length, "INVALID_READ_OFFSET", "offset is outside this record.");
    // Slice raw JSON, never a paraphrase; the caller concatenates fragments and verifies sha256.
    let end = Math.min(serialized.length, offset + maxChars);
    if (end < serialized.length && /[\uD800-\uDBFF]/.test(serialized[end - 1]) && /[\uDC00-\uDFFF]/.test(serialized[end])) end--;
    const content = serialized.slice(offset, end);
    const nextOffset = offset + content.length < serialized.length ? offset + content.length : null;
    return { recordContent: { id: entry.id, goalId: entry.goalId, revision: state.revision, format: "json", content,
      offset, nextOffset, totalChars: serialized.length, sha256: digest, complete: nextOffset === null,
      ...(nextOffset !== null ? { nextRead: readRequest(state, { ...query, recordId: entry.id, offset: nextOffset, maxChars, expectedSha256: digest }) } : {}) } };
  }
  invariant(options.offset === undefined && options.expectedSha256 === undefined, "READ_RECORD_REQUIRED", "offset and expectedSha256 require recordId.");
  let position = parseCursor(options.cursor, identity);
  invariant(position <= records.length, "INVALID_READ_CURSOR", "The cursor exceeds the selected records.");
  const items = [];
  let used = 0;
  while (position < records.length && items.length < limit) {
    const entry = records[position];
    const serialized = JSON.stringify(entry.record);
    let item = entry;
    if (JSON.stringify(entry).length > maxChars) item = { id: entry.id, goalId: entry.goalId, recordRef: {
      charLength: serialized.length, sha256: sha256(serialized),
      readRequest: readRequest(state, { ...query, ...(entry.goalId ? { scope: "current", goalId: entry.goalId } : {}), recordId: entry.id, maxChars, expectedSha256: sha256(serialized) }),
    } };
    const size = JSON.stringify(item).length;
    if (items.length && used + size > maxChars) break;
    items.push(deepClone(item)); used += size; position++;
  }
  const nextCursor = position < records.length ? cursorFor(identity, position) : null;
  return { recordsPage: { view: selection.view, scope: selection.scope, goalId: selection.goalId, revision: state.revision,
    total: records.length, items, nextCursor, complete: nextCursor === null && items.every(item => !item.recordRef),
    ...(nextCursor ? { nextRead: readRequest(state, { ...query, cursor: nextCursor, limit, maxChars }) } : {}) } };
}
