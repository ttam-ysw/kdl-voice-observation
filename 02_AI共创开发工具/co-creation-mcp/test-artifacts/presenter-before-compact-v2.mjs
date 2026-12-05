const STAGE_LABELS = Object.freeze({
  GOAL_DRAFT: "目标草稿",
  GOAL_CONFIRMED: "目标已确认",
  IMPLEMENTING: "实施中",
  AWAITING_ACCEPTANCE: "等待最终验收",
  ACCEPTED: "已验收",
  DEFERRED: "已暂停",
});

const GATE_LABELS = Object.freeze({
  GOAL_CONFIRMATION: "目标确认",
  DESIGN_SOURCE: "设计来源确认",
  DESIGN_APPROVAL: "设计方案确认",
  UI_DEMO_ACCEPTANCE: "前端 Demo 验收",
  BASELINE_PROMOTION: "设计基线确认",
  GOAL_ACCEPTANCE: "小目标最终验收",
});

const ACTION_LABELS = Object.freeze({
  DEFINE_GOAL: "定义下一个小目标",
  OPEN_HUMAN_GATE: "打开待确认页面",
  REISSUE_HUMAN_GATE: "重新发起确认页面",
  REQUEST_GATE: "发起用户确认",
  UPDATE_UI_CONTEXT: "补充 UI 设计资料",
  REGISTER_FRONTEND_DEMO: "登记纯前端 Demo",
  RECORD_VERIFICATION: "登记验证证据",
});

function artifactRef(value) {
  if (typeof value === "string") return value;
  return value?.ref ?? null;
}

function artifactRefs(values = []) {
  return values.map(artifactRef).filter(Boolean);
}

function compactDecision(decision) {
  if (!decision) return null;
  return {
    id: decision.id ?? null,
    gateType: decision.gateType ?? null,
    gateLabel: GATE_LABELS[decision.gateType] ?? decision.gateType ?? null,
    decision: decision.decision ?? null,
    decidedAt: decision.decidedAt ?? null,
    basisHash: decision.basisHash ?? null,
  };
}

function compactAction(action) {
  if (typeof action === "string") {
    return { action, label: ACTION_LABELS[action] ?? action };
  }
  const name = action?.action ?? action?.code ?? "UNKNOWN";
  return {
    action: name,
    label: ACTION_LABELS[name] ?? name,
    ...(action?.gateType ? {
      gateType: action.gateType,
      gateLabel: GATE_LABELS[action.gateType] ?? action.gateType,
    } : {}),
    ...(action?.field ? { field: action.field } : {}),
    ...(action?.types ? { types: action.types } : {}),
    ...(action?.url ? { url: action.url } : {}),
  };
}

function compactDemo(goal, derived) {
  const demo = derived?.currentDemo ??
    goal?.frontendDemos?.find((candidate) => candidate.id === goal.currentDemoId) ??
    null;
  if (!demo) return null;
  return {
    id: demo.id,
    iteration: demo.iteration,
    entryRef: demo.entryRef,
    sourceRefs: demo.sourceRefs ?? artifactRefs(demo.artifactRefs),
    launchInstruction: demo.launchInstruction,
    coveredStates: demo.coveredStates ?? [],
    targetViewports: demo.targetViewports ?? [],
    contract: demo.contract ?? null,
    accepted: Boolean(demo.acceptance),
    acceptance: compactDecision(demo.acceptance),
    registeredAt: demo.registeredAt ?? null,
  };
}

function compactVerification(goal, derived) {
  const attempts = goal?.verification?.attempts ?? [];
  const latestByType = new Map();
  for (const attempt of attempts) {
    if (attempt.iteration === goal.iteration) latestByType.set(attempt.type, attempt);
  }
  const matrix = derived?.verificationMatrix ?? (goal?.verification?.requirements ?? []).map((item) => {
    const attempt = latestByType.get(item.type);
    return {
      type: item.type,
      required: item.required,
      status: attempt?.result ?? "NOT_RUN",
      latestAttemptId: attempt?.id ?? null,
    };
  });
  return {
    attemptCount: attempts.length,
    requirements: matrix.map((item) => ({
      type: item.type,
      required: item.required,
      status: item.status,
      latestAttemptId: item.latestAttemptId ?? null,
      staleAttemptCount: item.staleAttemptCount ?? 0,
    })),
  };
}

function compactGoal(goal, derived = null) {
  if (!goal) return null;
  return {
    id: goal.id,
    title: goal.title,
    objective: goal.objective,
    stage: goal.stage,
    stageLabel: STAGE_LABELS[goal.stage] ?? goal.stage,
    iteration: goal.iteration,
    scope: goal.scope ?? [],
    outOfScope: goal.outOfScope ?? [],
    acceptanceCriteria: (goal.acceptanceCriteria ?? []).map((item) =>
      typeof item === "string" ? item : { id: item.id, text: item.text }),
    ui: {
      impactLevel: goal.uiImpactLevel,
      assessment: goal.uiAssessment ?? null,
      designSource: goal.uiContext?.designSource ?? null,
      designSourceResolved: derived?.designSourceResolved ?? null,
      sketchRefs: artifactRefs(goal.uiContext?.sketchArtifacts),
      designProposalRefs: artifactRefs(goal.uiContext?.designProposalArtifacts),
      baselineRefUsed: artifactRef(goal.uiContext?.baselineRefUsed),
      candidateBaselineRef: artifactRef(goal.uiContext?.candidateBaselineArtifact),
      designApproved: Boolean(goal.uiContext?.designApproval),
    },
    demo: compactDemo(goal, derived),
    verification: compactVerification(goal, derived),
    decisions: (goal.humanDecisions ?? []).map(compactDecision),
    accepted: Boolean(goal.acceptance),
    baselinePromoted: Boolean(goal.baselinePromotion),
    createdAt: goal.createdAt ?? null,
    updatedAt: goal.updatedAt ?? null,
  };
}

function compactPendingGate(pendingGate) {
  if (!pendingGate) return null;
  return {
    id: pendingGate.id,
    type: pendingGate.type,
    label: GATE_LABELS[pendingGate.type] ?? pendingGate.type,
    goalId: pendingGate.goalId,
    iteration: pendingGate.iteration,
    url: pendingGate.url,
    requestedAt: pendingGate.requestedAt ?? null,
    reissuedAt: pendingGate.reissuedAt ?? null,
  };
}

function compactEvent(event) {
  if (!event) return null;
  return {
    eventId: event.eventId ?? null,
    eventType: event.eventType ?? null,
    goalId: event.goalId ?? null,
    actor: event.actor ?? null,
    revision: event.revision ?? null,
    timestamp: event.timestamp ?? null,
    eventHash: event.eventHash ?? null,
  };
}

export function summarizeWorkflowResult(raw = {}) {
  const state = raw.state?.project ? raw.state : raw.project ? raw : null;
  if (!state) return { summaryVersion: 1, receipt: null, workflow: null };

  const detailedEventsRequested = !raw.event && Array.isArray(state.events);
  const eventCount = raw.eventCount ?? state.events?.length ?? null;
  const nextActions = (state.nextActions ?? raw.nextActions ?? []).map(compactAction);
  const blockers = state.blockers ?? raw.blockers ?? [];
  const recentEvents = detailedEventsRequested
    ? state.events.slice(-20).map(compactEvent)
    : [];

  return {
    summaryVersion: 1,
    summaryType: raw.event ? "mutation_receipt" : "workflow_state",
    project: {
      id: state.project.id,
      currentUiBaselineRef: artifactRef(state.project.currentUiBaselineRef),
    },
    workflow: {
      schemaVersion: state.schemaVersion,
      revision: state.revision,
      currentGoal: compactGoal(state.currentGoal, state.derived),
      pendingGate: compactPendingGate(state.pendingGate),
      blockers,
      nextActions,
      candidateGoals: (state.candidateGoals ?? []).map((goal) => ({
        id: goal.id,
        title: goal.title,
        summary: goal.summary ?? null,
      })),
      goalHistory: (state.goalHistory ?? []).map((goal) => ({
        id: goal.id,
        title: goal.title,
        stage: goal.stage,
        stageLabel: STAGE_LABELS[goal.stage] ?? goal.stage,
      })),
      eventHistory: {
        total: eventCount,
        included: recentEvents.length,
        recent: recentEvents,
      },
    },
    receipt: raw.event ? {
      event: compactEvent(raw.event),
      changed: raw.event.eventType ?? null,
    } : null,
  };
}

export function readableWorkflowSummary(data) {
  if (!data?.workflow) return "门禁操作已完成，但没有可显示的流程状态。";
  const { workflow, project, receipt } = data;
  const goal = workflow.currentGoal;
  const lines = [
    `门禁状态：revision ${workflow.revision}`,
    `项目：${project.id}`,
    goal
      ? `当前目标：${goal.id}｜${goal.title}｜${goal.stageLabel}`
      : "当前目标：无",
    workflow.pendingGate
      ? `待确认：${workflow.pendingGate.label}｜${workflow.pendingGate.url}`
      : "待确认：无",
    `阻塞项：${workflow.blockers.length === 0 ? "无" : workflow.blockers.map((item) => item.message ?? item.code).join("；")}`,
    `下一步：${workflow.nextActions.length === 0 ? "无" : workflow.nextActions.map((item) => item.label).join("；")}`,
  ];
  if (receipt?.event?.eventType) lines.push(`本次记录：${receipt.event.eventType}｜${receipt.event.eventId}`);
  return lines.join("\n");
}

export function compactErrorDetails(details = {}) {
  return {
    ...(Number.isInteger(details.expectedRevision) ? { expectedRevision: details.expectedRevision } : {}),
    ...(Number.isInteger(details.actualRevision) ? { actualRevision: details.actualRevision } : {}),
    ...(Number.isInteger(details.currentRevision) ? { currentRevision: details.currentRevision } : {}),
    ...(details.expectedProjectId ? { expectedProjectId: details.expectedProjectId } : {}),
    ...(details.actualProjectId ? { actualProjectId: details.actualProjectId } : {}),
    ...(Array.isArray(details.blockers) ? { blockers: details.blockers } : {}),
    ...(Array.isArray(details.nextActions)
      ? { nextActions: details.nextActions.map(compactAction) }
      : {}),
  };
}
