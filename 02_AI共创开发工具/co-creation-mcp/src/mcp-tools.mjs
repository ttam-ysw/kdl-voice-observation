import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import path from "node:path";
import { READ_VIEWS } from "./workflow-reads.mjs";
import { FULL_COMMIT_ID } from "./git-versions.mjs";
import { canonicalProjectRoot } from "./project-router.mjs";
import {
  DESIGN_SOURCE_MODES,
  FEEDBACK_CLASSIFICATIONS,
  FEEDBACK_INTENT_CHANGE_BASES,
  GATE_TYPES,
  VERIFICATION_RESULTS,
  VERIFICATION_TYPES,
  WorkflowError,
  invariant,
} from "./contracts.mjs";
import {
  compactErrorDetails,
  readableWorkflowSummary,
  summarizeWorkflowResult,
} from "./mcp-presenter.mjs";

const projectId = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
  .describe("Configured project identifier returned by get_workflow_state.");

const goalId = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
  .describe("Stable outcome-sized goal identifier, for example M006; do not split by file or development phase.");

const expectedRevision = z
  .number()
  .int()
  .nonnegative()
  .describe("Exact revision returned by the most recent state read.");

const boundedText = z.string().trim().min(1).max(2_000);
const artifactRef = z
  .string()
  .trim()
  .min(1)
  .max(1_000)
  .describe("A project-internal file path, or a loopback URL where explicitly allowed.");

const uiAssessmentSchema = z.object({
  level: z.number().int().min(0).max(3),
  rationale: boundedText,
  affectedSurfaces: z.array(boundedText).max(50).default([]),
  baselineChangeSummary: boundedText.optional(),
});

const goalDefinitionSchema = z.object({
  id: goalId,
  title: z.string().trim().min(1).max(160),
  scope: z.array(boundedText).min(1).max(50),
  outOfScope: z.array(boundedText).max(50).default([]),
  acceptanceCriteria: z.array(boundedText).min(1).max(50),
  uiAssessment: uiAssessmentSchema,
  verificationRequirements: z.array(z.enum(VERIFICATION_TYPES)).max(30).default([]),
  designInput: z.object({
    source: z.enum(DESIGN_SOURCE_MODES),
    sketchRefs: z.array(artifactRef).max(20).default([]),
  }).optional(),
});

const verificationSchema = z.object({
  type: z.enum(VERIFICATION_TYPES),
  customType: z.string().trim().min(1).max(100).optional(),
  result: z.enum(VERIFICATION_RESULTS),
  source: z.enum(["AGENT_REPORTED", "AUTOMATED", "HUMAN_OBSERVED"]),
  environment: z.object({
    kind: z.enum(["DESKTOP_BROWSER", "BROWSER_EMULATION", "ANDROID_REAL_DEVICE", "IOS_REAL_DEVICE", "SERVER_INTEGRATION", "OTHER"]),
    details: z.string().trim().min(1).max(1_000),
    simulated: z.boolean().optional(),
  }),
  evidenceRefs: z.array(artifactRef).max(50).default([]),
  dependencyRefs: z.array(artifactRef).max(100).default([]).describe("Files exercised by this check; needed to prove unchanged dependencies for scoped reuse."),
  limitations: z.array(boundedText).max(50).default([]),
  notes: boundedText.optional(),
});

const outputSchema = {
  ok: z.boolean(),
  allowed: z.boolean(),
  revision: z.number().int().nonnegative(),
  eventId: z.string().nullable(),
  blockers: z.array(
    z.object({
      code: z.string(),
      message: z.string(),
    }),
  ),
  nextActions: z.array(z.string()),
  data: z.unknown().optional(),
};

function normalizeBlockers(blockers = []) {
  return blockers.map((blocker) => {
    if (typeof blocker === "string") {
      return { code: "BLOCKED", message: blocker };
    }
    return {
      code: String(blocker.code ?? "BLOCKED"),
      message: String(blocker.message ?? blocker.action ?? blocker.code ?? "Blocked"),
    };
  });
}

function normalizeNextActions(actions = []) {
  return actions.map((action) =>
    typeof action === "string" ? action : String(action.action ?? action.code ?? action),
  );
}

function successResult(raw = {}, presentation = {}) {
  const revision = Number(raw.revision ?? raw.state?.revision ?? raw.workflow?.revision ?? 0);
  const data = summarizeWorkflowResult(raw, presentation);
  const structuredContent = {
    ok: raw.ok ?? true,
    allowed: raw.allowed ?? true,
    revision: Number.isInteger(revision) && revision >= 0 ? revision : 0,
    eventId: raw.eventId ?? raw.event?.eventId ?? raw.event?.id ?? null,
    blockers: normalizeBlockers(raw.blockers),
    nextActions: normalizeNextActions(raw.nextActions),
    data,
  };
  return {
    structuredContent,
    content: [
      {
        type: "text",
        text: readableWorkflowSummary(data),
      },
    ],
  };
}

function errorResult(error) {
  const isWorkflowError = error instanceof WorkflowError;
  const code = isWorkflowError ? error.code : "INTERNAL_ERROR";
  const message = isWorkflowError ? error.message : "The co-creation workflow operation failed.";
  if (!isWorkflowError) {
    console.error(error);
  }
  const revision = Number(
    error?.details?.actualRevision ??
      error?.details?.currentRevision ??
      error?.details?.revision ??
      0,
  );
  const structuredContent = {
    ok: false,
    allowed: false,
    revision: Number.isInteger(revision) && revision >= 0 ? revision : 0,
    eventId: null,
    blockers: [{ code, message }],
    nextActions: normalizeNextActions(error?.details?.nextActions ?? ["Call get_workflow_state and retry with the current revision."]),
    data: isWorkflowError ? compactErrorDetails(error.details) : undefined,
  };
  return {
    isError: true,
    structuredContent,
    content: [{ type: "text", text: `共创操作失败：${code}｜${message}` }],
  };
}

function guarded(handler, presentation = () => ({})) {
  return async (input) => {
    try {
      return successResult(await handler(input), presentation(input));
    } catch (error) {
      return errorResult(error);
    }
  };
}

const readAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: false,
};

const writeAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

export const SERVER_INSTRUCTIONS =
  "传projectRoot，先调用 get_workflow_state。实施读working并补齐pendingReads。存Git起点，测好提交登记。阶段不授权，保留旧策略，模型不得代替用户验收。";

export function createCoCreationMcpServer(service) {
  const rootSchema = z.string().min(1).max(4096).describe("Absolute root of the current user-authorized project, never the plugin directory. Supply on every multi-project call.");
  const locationSchema = { projectRoot: service.requiresProjectRoot ? rootSchema : rootSchema.optional() };
  const invoke = async (method, input) => {
    if (!service.requiresProjectRoot && input.projectRoot !== undefined) {
      invariant(path.relative(await canonicalProjectRoot(input.projectRoot), service.store.projectRoot) === "",
        "PROJECT_ROOT_MISMATCH", "This fixed-project server cannot operate on another projectRoot.");
    }
    return service[method](input);
  };
  const server = new McpServer(
    { name: "co-creation-workflow", version: "0.2.0" },
    { instructions: SERVER_INSTRUCTIONS },
  );

  server.registerTool(
    "get_workflow_state",
    {
      title: "读取共创流程状态",
      description:
        '状态查询读summary；开始实施读working（full为兼容别名），默认当前目标。完整读取当前要求后复用knownContextHash；contextComplete=false时按pendingReads补齐。历史用get_decision_index分页查询。',
      inputSchema: {
        ...locationSchema,
        projectId: projectId.optional(),
        goalId: goalId.optional(),
        includeEvents: z.boolean().default(false),
        detail: z.enum(["summary", "working", "full"]).default("summary"),
        maxChars: z.number().int().min(1000).max(64000).optional(),
        knownContextHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      },
      outputSchema,
      annotations: readAnnotations,
    },
    guarded((input) => invoke("getWorkflowState", input), (input) => ({ detail: input.detail, knownContextHash: input.knownContextHash, maxChars: input.maxChars })),
  );

  server.registerTool(
    "define_goal",
    {
      title: "定义完整功能目标",
      description:
        "新目标v4：按完整功能/可交付成果组织，含设计、实现、测试、相关修正，阶段放在计划内不另拆目标。记录用户已给的范围授权后直接实施，所有UI等级无固定人工门禁；旧目标/草稿不迁移。",
      inputSchema: {
        ...locationSchema,
        projectId,
        expectedRevision,
        goal: goalDefinitionSchema,
        authorization: z.object({ userMessage: boundedText.describe("Actual user authorization for this goal's scope, not human acceptance; do not invent or expand it.") }).optional().describe("Required for a genuinely new v4 goal; optional only when revising an old draft."),
      },
      outputSchema,
      annotations: writeAnnotations,
    },
    guarded((input) => invoke("defineGoal", input)),
  );

  server.registerTool(
    "update_ui_context",
    {
      title: "更新UI设计上下文",
      description:
        "登记设计资料，不代表用户批准。v4实施/交付后可继续修改，设计变化使旧证据失效，不要求设计审批。旧策略UI3验收后仅能补登候选基线；其他旧目标按保存策略。",
      inputSchema: {
        ...locationSchema,
        projectId,
        goalId,
        expectedRevision,
        uiAssessment: uiAssessmentSchema.optional(),
        baselineRefUsed: artifactRef.optional(),
        sketchRefs: z.array(artifactRef).max(20).optional(),
        designProposalRef: artifactRef.optional(),
        candidateBaselineRef: artifactRef.optional(),
        affectedSurfaces: z.array(boundedText).max(50).optional(),
        baselineChangeSummary: boundedText.optional(),
      },
      outputSchema,
      annotations: writeAnnotations,
    },
    guarded((input) => invoke("updateUiContext", input)),
  );

  server.registerTool(
    "register_frontend_demo",
    {
      title: "登记纯前端浏览器Demo",
      description:
        "可选登记纯前端Mock Demo。v4不要求单独Demo即可实施和验证实际产品；选择登记Mock Demo时必须复用正式组件，不含后端、真实API、密钥、麦克风或外网请求。旧策略要求保持。",
      inputSchema: {
        ...locationSchema,
        projectId,
        goalId,
        expectedRevision,
        changeImpact: z.object({
          summary: boundedText,
          evidenceRefs: z.array(artifactRef).min(1).max(20),
          unchangedVerificationTypes: z.array(z.enum(VERIFICATION_TYPES)).max(30),
        }).optional().describe("v3/v4 Demo replacement: preserve passing non-UI checks with byte-identical dependencies and evidence; UI always reruns."),
        demo: z.object({
          id: z.string().trim().min(1).max(100),
          entryRef: artifactRef,
          launchInstruction: z.string().trim().min(1).max(1_000),
          sourceRefs: z.array(artifactRef).min(1).max(100),
          sourceRevision: z.string().trim().min(1).max(200),
          backendMode: z.literal("NONE"),
          dataMode: z.literal("MOCK"),
          realApiCalls: z.literal(false),
          containsSecrets: z.literal(false),
          usesRealClassroomData: z.literal(false),
          requestsMicrophone: z.literal(false),
          externalNetworkRequests: z.literal(false),
          usesSharedFrontendCode: z.literal(true),
          coveredStates: z.array(boundedText).min(1).max(50),
          targetViewports: z.array(z.string().trim().min(1).max(80)).min(1).max(20),
        }),
      },
      outputSchema,
      annotations: writeAnnotations,
    },
    guarded((input) => invoke("registerFrontendDemo", input)),
  );

  server.registerTool(
    "record_verification",
    {
      title: "登记验证尝试",
      description:
        "按阶段批量登记验证，不是申请实施放行。v4通过项必须提供实际受测文件dependencyRefs；不强制独立Demo。真机/后端/存储证据不得用模拟冒充。旧目标按原策略。",
      inputSchema: {
        ...locationSchema,
        projectId,
        goalId,
        expectedRevision,
        verification: verificationSchema.optional(),
        verifications: z.array(verificationSchema).min(1).max(30).optional().describe("Preferred: stage batch, atomic validation and one revision; do not also provide verification."),
      },
      outputSchema,
      annotations: writeAnnotations,
    },
    guarded((input) => invoke("recordVerification", input)),
  );

  server.registerTool(
    "apply_feedback_route",
    {
      title: "路由已确认意图变更",
      description:
        "仅用于用户明确改变已确认行为/设计、扩展范围或要求暂缓。修Bug、测试失败、Mock/测试数据调整、重构及按既有标准实现不得调用；本工具会写事件，部分分类会开启新迭代并使旧证据失效。",
      inputSchema: {
        ...locationSchema,
        projectId,
        goalId,
        expectedRevision,
        classification: z.enum(FEEDBACK_CLASSIFICATIONS),
        intentChangeBasis: z.enum(FEEDBACK_INTENT_CHANGE_BASES),
        feedbackSummary: boundedText,
        aiRationale: boundedText,
        userMessageRef: z.string().trim().min(1).max(300),
        criterionIds: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
        candidateGoal: z
          .object({
            id: goalId,
            title: z.string().trim().min(1).max(160),
            summary: boundedText,
          })
          .optional(),
      },
      outputSchema,
      annotations: writeAnnotations,
    },
    guarded((input) => invoke("applyFeedbackRoute", input)),
  );

  server.registerTool(
    "record_progress",
    {
      title: "记录项目计划与进展",
      description: "v4计划日志：CHECKPOINT批量记录进度；REVISE在同一目标继续修改并使旧验收页/证据过期；COMPLETE校验文件与证据后仅标记技术交付，不冒充用户验收；DEFER暂停。普通修改不走反馈审批。相关新增范围用scopeChange记录实际授权，不强迫拆新目标。",
      inputSchema: {
        ...locationSchema, projectId, goalId, expectedRevision,
        action: z.enum(["CHECKPOINT", "REVISE", "COMPLETE", "DEFER"]).default("CHECKPOINT"),
        summary: boundedText,
        completed: z.array(boundedText).max(50).optional(),
        inProgress: z.array(boundedText).max(50).optional(),
        issues: z.array(boundedText).max(50).optional(),
        nextSteps: z.array(boundedText).max(50).optional(),
        deliveryRefs: z.array(artifactRef).min(1).max(100).optional(),
        projectPlan: z.object({ objective: boundedText, milestones: z.array(z.object({
          id: goalId, title: boundedText, dependsOn: z.array(goalId).max(50).default([]),
          completionCriteria: z.array(boundedText).min(1).max(50),
        })).min(1).max(100) }).optional().describe("Ordered project roadmap, not blanket execution authorization; preserve unrelated milestones."),
        scopeChange: z.object({ userMessage: boundedText, scope: z.array(boundedText).min(1).max(50),
          outOfScope: z.array(boundedText).max(50).optional(), acceptanceCriteria: z.array(boundedText).min(1).max(50),
          verificationRequirements: z.array(z.enum(VERIFICATION_TYPES)).max(30).optional(),
        }).optional().describe("Only with REVISE and real user scope authorization. Adds related work under the same goal; preserves previous definitions."),
      }, outputSchema, annotations: writeAnnotations,
    },
    guarded((input) => invoke("recordProgress", input)),
  );

  server.registerTool(
    "record_decision",
    {
      title: "登记需求决定与来源",
      description: "追加用户原话或明确标注的AI建议，关联适用范围、设计/报告及被替代的决定；不会签署验收、改变目标阶段或覆盖旧记录。",
      inputSchema: {
        ...locationSchema, projectId, expectedRevision,
        id: z.string().trim().min(1).max(160).optional(),
        kind: z.enum(["USER_DECISION", "AI_PROPOSAL"]).default("USER_DECISION"),
        summary: boundedText,
        userMessage: z.string().min(1).max(10000),
        source: z.object({ type: z.enum(["USER_MESSAGE", "DOCUMENT", "AI_PROPOSAL"]), ref: artifactRef, line: z.number().int().positive().optional() }),
        scope: z.object({ type: z.enum(["PROJECT", "GOAL"]), goalId: goalId.optional() }),
        supersedes: z.array(z.string().min(1).max(160)).max(50).default([]),
        artifactRefs: z.array(artifactRef).max(100).default([]),
      }, outputSchema, annotations: writeAnnotations,
    },
    guarded(input => invoke("recordDecision", input)),
  );

  server.registerTool(
    "get_decision_index",
    {
      title: "查看当前有效决定与历史",
      description: "默认分页读取当前目标及项目的有效决定。历史按view、goalId或显式scope=project查询；超长记录按recordId分片读取并校验sha256。format=markdown才生成本页导出；不修改历史或验收。",
      inputSchema: { ...locationSchema, projectId, goalId: goalId.optional(),
        view: z.enum(READ_VIEWS).default("effective"), scope: z.enum(["current", "project"]).default("current"),
        limit: z.number().int().min(1).max(100).default(20), cursor: z.string().max(2000).optional(),
        maxChars: z.number().int().min(1000).max(64000).optional(), recordId: z.string().min(1).max(200).optional(),
        offset: z.number().int().nonnegative().optional(), expectedSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
        format: z.enum(["json", "markdown"]).default("json"), validateLinks: z.boolean().default(false) },
      outputSchema, annotations: readAnnotations,
    },
    guarded(input => invoke("getDecisionIndex", input)),
  );

  server.registerTool(
    "record_git_version",
    {
      title: "登记本地 Git 版本",
      description: "开始开发先保存本地代码起点，每项改动测好后用 Git 提交，再用本工具核对完整提交号并写入共创日志。填写实际通过的检查。独立维护传 goalId=null；同一条记录可安全补登。通过 get_decision_index(view=git_versions) 查询。",
      inputSchema: {
        ...locationSchema, projectId, expectedRevision, goalId: goalId.nullable(),
        kind: z.enum(["BASELINE", "CHANGE"]), commit: z.string().regex(FULL_COMMIT_ID),
        summary: boundedText, verification: boundedText.optional().describe("Checks actually run and their results; required for CHANGE."),
      }, outputSchema, annotations: writeAnnotations,
    },
    guarded(input => invoke("recordGitVersion", input)),
  );

  server.registerTool(
    "record_version_snapshot",
    {
      title: "保存目标版本与所选文件",
      description: "保存明确选择的源码、设计和证据字节及Git版本信息，后续可恢复所选文件；不自动提交、推送或收集整个项目，拒绝密钥和课堂原始数据。",
      inputSchema: {
        ...locationSchema, projectId, expectedRevision, goalId: goalId.nullable().optional().describe("Omit for current goal; null for project-level maintenance."),
        label: z.string().trim().min(1).max(200),
        sourceRefs: z.array(artifactRef).max(2000).default([]),
        designRefs: z.array(artifactRef).max(2000).default([]),
        evidenceRefs: z.array(artifactRef).max(2000).default([]),
        gitCommit: z.string().trim().min(1).max(100).optional(),
      }, outputSchema, annotations: writeAnnotations,
    },
    guarded(input => invoke("recordVersionSnapshot", input)),
  );

  server.registerTool(
    "get_version_snapshots",
    {
      title: "核对已保存版本及可恢复范围",
      description: "查询本项目已登记的版本，默认检查清单与备份内容；仅明确所选文件的恢复范围，未核验时不宣称可恢复。",
      inputSchema: { ...locationSchema, projectId, goalId: goalId.nullable().optional(), snapshotId: z.string().min(1).max(160).optional(), verify: z.boolean().default(true) },
      outputSchema, annotations: readAnnotations,
    },
    guarded(input => invoke("getVersionSnapshots", input)),
  );

  server.registerTool(
    "restore_version_snapshot",
    {
      title: "把保存版本恢复到新目录",
      description: "核验所选文件后恢复到项目工作树之外的全新目录；拒绝已存在目录、路径逃逸和损坏快照，不覆盖原项目或执行Git重置。",
      inputSchema: { ...locationSchema, projectId, snapshotId: z.string().min(1).max(160), targetDirectory: z.string().min(1).max(4096) },
      outputSchema, annotations: writeAnnotations,
    },
    guarded(input => invoke("restoreVersionSnapshot", input)),
  );

  server.registerTool(
    "request_gate",
    {
      title: "请求用户本机确认",
      description:
        "仅在用户明确索要本次界面后生成/重发，提供原话。成果展示和修改不创建门禁、不反复询问是否验收；‘继续’及其他阶段请求不是本次授权。本工具不代替用户验收。",
      inputSchema: {
        ...locationSchema,
        projectId,
        goalId,
        expectedRevision,
        gateType: z.enum(GATE_TYPES),
        reason: boundedText,
        pageRequest: z.object({
          explicit: z.literal(true),
          userMessage: boundedText.describe("Verbatim user request for this gate page; never invent or reuse another stage's request."),
        }),
      },
      outputSchema,
      annotations: writeAnnotations,
    },
    guarded((input) => invoke("requestGate", input)),
  );

  return server;
}

export const TOOL_NAMES = Object.freeze([
  "get_workflow_state",
  "define_goal",
  "update_ui_context",
  "register_frontend_demo",
  "record_verification",
  "record_progress",
  "record_decision",
  "get_decision_index",
  "record_git_version",
  "record_version_snapshot",
  "get_version_snapshots",
  "restore_version_snapshot",
  "apply_feedback_route",
  "request_gate",
]);
