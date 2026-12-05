import { gatePolicyFor, hashObject } from "./contracts.mjs";
import { DEFAULT_READ_CHARS, effectiveReadIndex, readRequest, readWorkflowRecords, selectedPlan } from "./workflow-reads.mjs";

const STAGE_LABELS = Object.freeze({
  GOAL_DRAFT: "目标草稿",
  GOAL_CONFIRMED: "目标已确认",
  IMPLEMENTING: "目标进行中（具体工作以授权为准）",
  DELIVERED: "技术已交付（未代表用户验收）",
  AWAITING_ACCEPTANCE: "等待最终验收",
  ACCEPTED: "已验收",
  DEFERRED: "已暂停",
});

const GATE_LABELS = Object.freeze({
  GOAL_CONFIRMATION: "目标确认",
  DESIGN_SOURCE: "设计来源确认",
  DESIGN_APPROVAL: "设计方案确认",
  DESIGN_DIRECTION: "设计方向与原型确认",
  UI_DEMO_ACCEPTANCE: "前端 Demo 验收",
  BASELINE_PROMOTION: "设计基线确认",
  GOAL_ACCEPTANCE: "目标最终验收",
});

const ACTION_LABELS = Object.freeze({
  DEFINE_GOAL: "定义下一个完整功能目标",
  CONTINUE_IMPLEMENTATION: "结合当前用户指令、已授权范围和最新进展，继续本目标工作",
  CONTINUE_AUTHORIZED_PLAN: "展示成果；继续同目标修改或推进已授权的后续计划",
  OPEN_HUMAN_GATE: "打开待确认页面",
  REISSUE_HUMAN_GATE: "用户明确索要时重新生成验收界面",
  REQUEST_GATE: "用户明确索要时生成验收界面",
  ASK_USER_FOR_GATE_PAGE: "展示当前成果并接受修改；仅在用户明确索要时生成验收页",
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
    gatePolicy: gatePolicyFor(goal),
    scope: goal.scope ?? [],
    outOfScope: goal.outOfScope ?? [],
    acceptanceCriteria: (goal.acceptanceCriteria ?? []).map((item) =>
      typeof item === "string" ? item : { id: item.id, text: item.text }),
    ...(goal.gatePolicyVersion === 4 ? { authorization: goal.authorization, technicalCompletion: goal.technicalCompletion,
      deliveryRefs: artifactRefs(goal.deliveryArtifacts), latestProgress: goal.progressLog?.at(-1) ?? null } : {}),
    latestFeedback: goal.feedbackHistory?.at(-1) ?? null,
    feedbackHistory: goal.feedbackHistory ?? [],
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
    decisionCount: goal.humanDecisions?.length ?? 0,
    accepted: Boolean(goal.acceptance),
    baselinePromoted: Boolean(goal.baselinePromotion),
    createdAt: goal.createdAt ?? null,
    updatedAt: goal.updatedAt ?? null,
  };
}

function goalDefinitionHash(goal) {
  if (!goal) return null;
  return hashObject({
    ...(goal.gatePolicyVersion === undefined ? {} : { gatePolicyVersion: goal.gatePolicyVersion }),
    id: goal.id, title: goal.title, objective: goal.objective,
    scope: goal.scope, outOfScope: goal.outOfScope,
    acceptanceCriteria: goal.acceptanceCriteria,
    uiAssessment: goal.uiAssessment,
    verificationRequirements: goal.verification?.requirements,
  });
}

export function workflowContextHash(state) {
  const goal = state.currentGoal;
  return hashObject({
    projectId: state.project.id,
    projectRoot: state.project.root,
    definition: goalDefinitionHash(goal),
    baseline: state.project.currentUiBaselineRef,
    uiContext: goal?.uiContext,
    feedback: goal?.feedbackHistory,
    demo: compactDemo(goal),
    plan: selectedPlan(state),
    deliveryArtifacts: goal?.deliveryArtifacts,
    effectiveDecisions: effectiveReadIndex(state).effective,
    ...(goal?.gatePolicyVersion === 4 ? { authorization: goal.authorization,
      latestProgress: goal.progressLog?.at(-1) } : {}),
  });
}

function briefGoal(goal, derived) {
  if (!goal) return null;
  const demo = compactDemo(goal, derived);
  return {
    id: goal.id,
    title: goal.title,
    goalHash: goalDefinitionHash(goal),
    stage: goal.stage,
    stageLabel: STAGE_LABELS[goal.stage] ?? goal.stage,
    iteration: goal.iteration,
    gatePolicy: gatePolicyFor(goal),
    ui: {
      impactLevel: goal.uiImpactLevel,
      designSource: goal.uiContext?.designSource ?? null,
      designApproved: Boolean(goal.uiContext?.designApproval),
    },
    demo: demo ? { id: demo.id, accepted: demo.accepted } : null,
    verification: compactVerification(goal, derived).requirements.map(({ type, status }) => ({ type, status })),
    accepted: Boolean(goal.acceptance),
    ...(goal.gatePolicyVersion === 4 ? { latestProgress: briefProgress(goal.progressLog?.at(-1)), technicalCompletion: goal.technicalCompletion ?? null } : {}),
    baselinePromoted: Boolean(goal.baselinePromotion),
  };
}

function briefProgress(progress) {
  if (!progress) return null;
  return { id: progress.id, iteration: progress.iteration, action: progress.action,
    summary: progress.summary, recordedAt: progress.recordedAt };
}

function addWorkingContext(data, state, maxChars) {
  data.pendingReads = [];
  const contextQuery = id => readRequest(state, { view: "context", ...(state.currentGoal ? { goalId: state.currentGoal.id } : {}), recordId: id, maxChars });
  // The budget applies to record content. Metadata and explicit continuation instructions have small overhead.
  if (JSON.stringify(data).length > maxChars && data.project.plan) {
    delete data.project.plan;
    data.pendingReads.push(contextQuery("plan"));
  }
  if (JSON.stringify(data).length > maxChars && state.currentGoal) {
    data.workflow.currentGoal = briefGoal(state.currentGoal, state.derived);
    data.workflow.currentGoal.requirementsDeferred = true;
    data.pendingReads.push(contextQuery("goal"));
  }
  const remaining = Math.max(1000, maxChars - JSON.stringify(data).length - 1500);
  const page = readWorkflowRecords(state, { view: "effective", limit: 100,
    maxChars: Math.min(64000, remaining) }).recordsPage;
  data.recordIndex = { projectId: state.project.id, goalId: state.currentGoal?.id ?? null,
    effective: page.items.filter(item => item.record).map(item => item.record),
    total: page.total, nextCursor: page.nextCursor };
  data.pendingReads.push(...page.items.filter(item => item.recordRef).map(item => item.recordRef.readRequest));
  if (page.nextRead) data.pendingReads.push(page.nextRead);
  data.contextComplete = data.pendingReads.length === 0;
  data.reusableContextHash = data.contextComplete ? data.contextHash : null;
  data.contextBudget = { maxChars, returnedChars: 0,
    note: "预算限制记录正文；元数据和继续读取说明另计。pendingReads 未补齐前不能假定要求完整或复用缓存。" };
  data.historyRequest = readRequest(state, { view: "decisions", ...(state.currentGoal ? { goalId: state.currentGoal.id } : {}) });
  // Include the envelope and the size field itself in the reported final size.
  for (let pass = 0; pass < 3; pass++) data.contextBudget.returnedChars = JSON.stringify(data).length;
  return data;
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

export function summarizeWorkflowResult(raw = {}, { detail = "summary", knownContextHash, maxChars = DEFAULT_READ_CHARS } = {}) {
  const state = raw.state?.project ? raw.state : raw.project ? raw : null;
  if (!state) return { summaryVersion: 1, receipt: null, workflow: null };

  // A write receipt must stay brief even if a caller asks for details.
  const contextHash = workflowContextHash(state);
  const contextUnchanged = Boolean(knownContextHash && knownContextHash === contextHash);
  const full = !raw.event && ["working", "full"].includes(detail) && !contextUnchanged;
  const detailedEventsRequested = !raw.event && Array.isArray(state.events);
  const eventCount = raw.eventCount ?? state.events?.length ?? null;
  const latestGitVersion = state.project.gitVersions?.at(-1);
  const nextActions = (state.nextActions ?? raw.nextActions ?? []).map(compactAction);
  const blockers = state.blockers ?? raw.blockers ?? [];
  const recentEvents = detailedEventsRequested
    ? state.events.slice(-20).map(compactEvent)
    : [];

  const data = {
    summaryVersion: 3,
    summaryType: raw.event ? "mutation_receipt" : "workflow_state",
    detail: full ? detail : "summary",
    contextHash,
    contextUnchanged,
    selectedGoalId: raw.selectedGoalId ?? state.currentGoal?.id ?? null,
    activeGoalId: Object.hasOwn(raw, "activeGoalId") ? raw.activeGoalId : state.currentGoal?.id ?? null,
    contextComplete: contextUnchanged,
    ...(state.currentGoal && !full && !contextUnchanged ? { detailsRequest: {
      tool: "get_workflow_state",
      arguments: { projectRoot: state.project.root, projectId: state.project.id, goalId: state.currentGoal.id, detail: "working" },
    } } : {}),
    project: {
      id: state.project.id,
      root: state.project.root,
      currentUiBaselineRef: artifactRef(state.project.currentUiBaselineRef),
      ...(state.project.currentUiBaselineRef ? { baselineGuidance: "项目登记基线与目标引用分别保留；实际使用以最新有效用户决定为准。" } : {}),
      ...(full && state.project.plan ? { plan: selectedPlan(state) } : {}),
      decisionCount: state.project.decisionRecords?.length ?? 0,
      versionSnapshotCount: state.project.versionSnapshots?.length ?? 0,
      ...(latestGitVersion ? { gitVersionCount: state.project.gitVersions.length,
        latestGitVersion: { commit: latestGitVersion.commit, kind: latestGitVersion.kind, goalId: latestGitVersion.goalId } } : {}),
    },
    ...(raw.decision ? { decision: raw.decision } : {}),
    ...(raw.gitVersion ? { gitVersion: raw.gitVersion } : {}),
    ...(raw.decisionIndex ? { decisionIndex: raw.decisionIndex, markdown: raw.markdown, links: raw.links } : {}),
    ...(raw.recordsPage ? { recordsPage: raw.recordsPage, ...(raw.markdown ? { markdown: raw.markdown } : {}), ...(raw.links ? { links: raw.links } : {}) } : {}),
    ...(raw.recordContent ? { recordContent: raw.recordContent } : {}),
    ...(raw.versionSnapshot ? { versionSnapshot: raw.versionSnapshot } : {}),
    ...(raw.versionSnapshots ? { versionSnapshots: raw.versionSnapshots } : {}),
    ...(raw.restoration ? { restoration: raw.restoration } : {}),
    workflow: {
      schemaVersion: state.schemaVersion,
      revision: state.revision,
      currentGoal: full && state.currentGoal ? {
        ...compactGoal(state.currentGoal, state.derived),
        goalHash: goalDefinitionHash(state.currentGoal),
      } : briefGoal(state.currentGoal, state.derived),
      pendingGate: compactPendingGate(state.pendingGate),
      blockers,
      completionBlockers: state.derived?.completionBlockers ?? blockers,
      progress: {
        humanDecisionPending: Boolean(state.pendingGate),
        failedChecks: (state.derived?.completionBlockers ?? blockers).filter((item) => item.status === "FAILED").map((item) => item.verificationType),
        incompleteChecks: (state.derived?.completionBlockers ?? blockers).filter((item) => ["PARTIAL", "NOT_RUN"].includes(item.status)).map((item) => item.verificationType),
        guidance: "未完成检查不是额外人工门禁；可独立完成的工作继续。真机等缺口如实保留，验收前必须满足条件。",
      },
      nextActions,
      actionBoundary: "阶段和下一步不构成授权；以当前用户指令和已授权范围为准，技术交付不代表用户验收。",
      ...(state.currentGoal?.progressLog?.length ? { checkpoint: {
        latestId: state.currentGoal?.progressLog?.at(-1)?.id ?? null,
        guidance: "latestProgress 仅为最新检查点；其中 nextSteps 是记录的计划，仍需结合当前指令。旧日志没有问题关闭语义，不能据此假定全部问题已解决或仍未解决。",
        ...(state.currentGoal ? { historyRequest: readRequest(state, { view: "progress", goalId: state.currentGoal.id }) } : {}),
      } } : {}),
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
  return full ? addWorkingContext(data, state, maxChars) : data;
}

export function readableWorkflowSummary(data) {
  if (!data?.workflow) return "共创操作已完成，但没有可显示的流程状态。";
  const { workflow, project, receipt } = data;
  const goal = workflow.currentGoal;
  const lines = [
    `共创状态：revision ${workflow.revision}`,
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
  if (data.gitVersion) lines.push(`Git ${data.gitVersion.kind === "BASELINE" ? "起点" : "改动"} ${data.gitVersion.commit} · ${data.gitVersion.summary}`);
  else if (project.latestGitVersion) lines.push(`项目最近 Git 版本 ${project.latestGitVersion.commit} · ${project.latestGitVersion.goalId ?? "项目级"}`);
  if (goal) {
    if (goal.gatePolicy?.version === 4) {
      lines.push("计划与日志驱动：无固定人工门禁；技术交付不代表验收，修改不被验收页锁住。");
    } else if (goal.gatePolicy?.designReview === "INTERNAL") {
      lines.push("本目标：AI自主设计，设计与Demo内部检查；人工门禁仅目标确认和最终验收。");
    }
    lines.push(`目标指纹：${goal.goalHash}`);
    lines.push(["working", "full"].includes(data.detail)
      ? data.contextComplete ? "当前完整要求：已在 structuredContent.data.workflow.currentGoal 和 recordIndex 返回；文本不重复正文。"
        : "当前要求尚未读全：按 pendingReads 补齐原文，再复用 contextHash。"
      : data.contextUnchanged ? "目标上下文未变，复用已读内容；使用当前 revision。"
        : '仅短状态；开始实施或 contextHash 变化、上下文丢失时读 working。状态咨询无需展开。');
  }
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
