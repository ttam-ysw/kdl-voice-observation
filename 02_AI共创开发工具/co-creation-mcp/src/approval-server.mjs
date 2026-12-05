import { createHmac, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { sha256, stableStringify } from "./contracts.mjs";

const LOOPBACK_HOST = "127.0.0.1";
const MAX_BODY_BYTES = 16 * 1024;
const KEY_FILE_NAME = "approval.key";
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const HEX_64_PATTERN = /^[a-f0-9]{64}$/;

const GATE_LABELS = Object.freeze({
  GOAL_CONFIRMATION: "小目标确认",
  DESIGN_SOURCE: "设计来源选择",
  DESIGN_APPROVAL: "设计方案确认",
  DESIGN_DIRECTION: "设计方向与原型确认",
  UI_DEMO_ACCEPTANCE: "前端 Demo 验收",
  GOAL_ACCEPTANCE: "小目标最终验收",
  BASELINE_PROMOTION: "UI 基线升级确认",
});

const GATE_SUMMARIES = Object.freeze({
  GOAL_CONFIRMATION: "请确认本轮小目标、范围、排除项和验收标准。",
  DESIGN_SOURCE: "请选择由你提供原始手稿，或明确授权 AI 自主设计。",
  DESIGN_APPROVAL: "请确认当前设计方案是否可以进入实现。",
  DESIGN_DIRECTION: "请体验轻量原型并确认设计方向；接受后 AI 自主完成实现与验证，下一人工门禁为最终验收。",
  UI_DEMO_ACCEPTANCE: "请运行并体验当前纯前端 Demo，再决定是否接受。",
  GOAL_ACCEPTANCE: "请根据验收标准和已有证据，决定本轮小目标是否完成。",
  BASELINE_PROMOTION: "请单独决定是否把当前候选设计升级为正式 UI 基线。",
});

const UI_LEVEL_LABELS = Object.freeze({
  0: "0 级：不改变可运行界面",
  1: "1 级：沿用现有界面的局部调整",
  2: "2 级：新增页面、组件或局部交互",
  3: "3 级：建立或调整项目整体 UI 基线",
});

const DESIGN_SOURCE_LABELS = Object.freeze({
  USE_EXISTING_SKETCH: "用户提供原始手稿",
  USER_WILL_DRAW: "用户提供原始手稿",
  AI_AUTONOMOUS: "已授权 AI 自主设计",
});

const VERIFICATION_LABELS = Object.freeze({
  DESIGN_REVIEW: "设计方案内部检查",
  DEMO_LAUNCH: "Demo 可以启动",
  NO_BACKEND_DEPENDENCY: "不依赖后端或真实接口",
  AFFECTED_UI_STATES: "受影响的界面状态齐全",
  INTERACTION_FLOW: "交互流程可用",
  VISUAL_CONSISTENCY: "视觉表现一致",
  RESPONSIVE_LAYOUT: "手机与桌面布局适配",
  ACCESSIBILITY_BASIC: "基础键盘操作和可访问性",
  REPRESENTATIVE_SCREEN_REGRESSION: "代表性页面回归检查",
  ANDROID_REAL_DEVICE: "安卓真机验证",
  IOS_REAL_DEVICE: "iPhone 真机验证",
  BACKEND_INTEGRATION: "后端集成验证",
  REAL_RECORDING: "真实录音验证",
  PERSISTENCE: "数据持久化验证",
  CUSTOM: "其他专项验证",
});

const VERIFICATION_STATUS_LABELS = Object.freeze({
  NOT_RUN: "尚未验证",
  PASSED: "已通过",
  PARTIAL: "部分通过",
  FAILED: "未通过",
  STALE: "证据已过期",
});

const ENVIRONMENT_LABELS = Object.freeze({
  DESKTOP_BROWSER: "桌面浏览器",
  BROWSER_EMULATION: "浏览器设备模拟",
  ANDROID_REAL_DEVICE: "安卓真机",
  IOS_REAL_DEVICE: "iPhone 真机",
  SERVER_INTEGRATION: "服务端集成环境",
  OTHER: "其他环境",
});

export const APPROVAL_THREAT_BOUNDARY =
  "本确认页仅防止普通 MCP 工具直接冒充用户批准；不能防止以同一 Windows 账号运行的恶意进程读取本地页面、令牌或密钥。";

const SECURITY_HEADERS = Object.freeze({
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; img-src 'none'; media-src 'none'; object-src 'none'; script-src 'none'; style-src 'none'; connect-src 'none'",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
});

function defaultKeyDirectory() {
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    return path.join(localAppData, "CoCreationMCP");
  }
  return path.join(os.homedir(), ".local", "share", "CoCreationMCP");
}

function requireNonEmptyString(value, name) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`${name} must be a non-empty string`);
  }
  return value;
}

function cloneJson(value, name) {
  try {
    const cloned = structuredClone(value);
    stableStringify(cloned);
    return cloned;
  } catch (error) {
    throw new TypeError(`${name} must be structured-cloneable: ${error.message}`);
  }
}

function normalizeChoices(choices) {
  if (!Array.isArray(choices) || choices.length < 1) {
    throw new TypeError("choices must be a non-empty array");
  }

  const normalized = choices.map((choice, index) => {
    if (typeof choice === "string") {
      requireNonEmptyString(choice, `choices[${index}]`);
      return { value: choice, label: choice, description: "" };
    }
    if (!choice || typeof choice !== "object" || Array.isArray(choice)) {
      throw new TypeError(`choices[${index}] must be a string or object`);
    }
    return {
      value: requireNonEmptyString(choice.value, `choices[${index}].value`),
      label: requireNonEmptyString(choice.label, `choices[${index}].label`),
      description:
        choice.description === undefined
          ? ""
          : String(choice.description),
    };
  });

  const values = new Set();
  for (const choice of normalized) {
    if (values.has(choice.value)) {
      throw new TypeError(`duplicate choice value: ${choice.value}`);
    }
    values.add(choice.value);
  }
  return normalized;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function valuesFromBasis(basis, names) {
  if (!basis || typeof basis !== "object" || Array.isArray(basis)) {
    return [];
  }
  for (const name of names) {
    const value = basis[name];
    if (Array.isArray(value)) {
      return value.map((item) => formatBasisValue(item));
    }
    if (value !== undefined && value !== null && value !== "") {
      return [formatBasisValue(value)];
    }
  }
  return [];
}

function formatBasisValue(value) {
  if (typeof value === "string") {
    return DESIGN_SOURCE_LABELS[value] ??
      VERIFICATION_LABELS[value] ??
      VERIFICATION_STATUS_LABELS[value] ??
      ENVIRONMENT_LABELS[value] ??
      value;
  }
  if (typeof value === "boolean") {
    return value ? "是" : "否";
  }
  if (Array.isArray(value)) {
    return value.map(formatBasisValue).join("；");
  }
  if (value && typeof value === "object") {
    if (value.type) {
      return formatVerificationRequirement(value);
    }
    if (value.kind) {
      return formatEnvironment(value);
    }
    return Object.values(value).map(formatBasisValue).filter(Boolean).join("；");
  }
  return String(value ?? "未记录");
}

function renderList(values, emptyText) {
  if (values.length === 0) {
    return `<p>${escapeHtml(emptyText)}</p>`;
  }
  return `<ul>${values.map((value) => `<li>${escapeHtml(value)}</li>`).join("")}</ul>`;
}

function summarizeArtifact(artifact) {
  if (!artifact || typeof artifact !== "object" || Array.isArray(artifact)) {
    return formatBasisValue(artifact);
  }
  const reference = artifact.ref ?? artifact.relativePath ?? "未命名资料";
  const size = Number.isFinite(artifact.size)
    ? `（${Math.max(1, Math.round(artifact.size / 1024))} KB）`
    : "";
  return `${reference}${size}`;
}

function summarizeArtifactTechnical(artifact) {
  if (!artifact || typeof artifact !== "object" || Array.isArray(artifact)) {
    return "无";
  }
  const reference = artifact.ref ?? artifact.relativePath ?? "未命名资料";
  const digest = artifact.sha256 ?? "无";
  return `${reference}；内容指纹 ${digest}`;
}

function formatVerificationRequirement(requirement) {
  if (typeof requirement === "string") {
    return VERIFICATION_LABELS[requirement] ?? requirement;
  }
  const label = VERIFICATION_LABELS[requirement?.type] ?? requirement?.type ?? "未命名验证";
  return requirement?.required === false ? `${label}（可选）` : label;
}

function formatEnvironment(environment) {
  if (!environment) {
    return "未记录环境";
  }
  if (typeof environment === "string") {
    return ENVIRONMENT_LABELS[environment] ?? environment;
  }
  const label = ENVIRONMENT_LABELS[environment.kind] ?? environment.kind ?? "未记录环境";
  return environment.details ? `${label}：${environment.details}` : label;
}

function summarizeVerificationEvidence(evidence) {
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) {
    return formatBasisValue(evidence);
  }
  const type = VERIFICATION_LABELS[evidence.type] ?? evidence.type ?? "未命名验证";
  const status = VERIFICATION_STATUS_LABELS[evidence.status] ?? evidence.status ?? "未记录";
  const environment = formatEnvironment(evidence.environment);
  const limitations = Array.isArray(evidence.limitations) && evidence.limitations.length > 0
    ? evidence.limitations.map(formatBasisValue).join("；")
    : "无单独记录";
  return `${type}：${status}；环境 ${environment}；限制 ${limitations}`;
}

function getDemoEntryArtifact(entry) {
  if (!["UI_DEMO_ACCEPTANCE", "DESIGN_DIRECTION", "GOAL_ACCEPTANCE"].includes(entry.gateType)) {
    return null;
  }
  const artifact = entry.basis?.currentDemoEntryArtifact;
  if (
    !artifact ||
    typeof artifact !== "object" ||
    Array.isArray(artifact) ||
    typeof artifact.path !== "string" ||
    !path.isAbsolute(artifact.path) ||
    typeof artifact.sha256 !== "string" ||
    !HEX_64_PATTERN.test(artifact.sha256.toLowerCase()) ||
    ![".html", ".htm"].includes(path.extname(artifact.path).toLowerCase())
  ) {
    return null;
  }
  return artifact;
}

function renderApprovalPage(entry, token) {
  const gateLabel = GATE_LABELS[entry.gateType] ?? "共创流程确认";
  const readableTitle = `${gateLabel}：${entry.basis?.goalTitle ?? entry.goalId}`;
  const readableReason = entry.gateType === "DESIGN_SOURCE"
    ? "这一步只确认设计资料由谁提供。选择“有原始手稿”后，请在后续与 AI 的对话中直接拖入已有或稍后绘制的图片。"
    : entry.reason;
  const scope = valuesFromBasis(entry.basis, ["scope", "inScope"]);
  const criteria = valuesFromBasis(entry.basis, [
    "acceptanceCriteria",
    "criteria",
  ]);
  const boundaries = valuesFromBasis(entry.basis, [
    "boundaries",
    "boundary",
    "outOfScope",
  ]);
  const uiImpact = UI_LEVEL_LABELS[entry.basis?.uiImpactLevel] ?? "未记录";
  const uiRationale = entry.basis?.uiAssessment?.rationale ?? "未记录";
  const affectedSurfaces = valuesFromBasis(entry.basis?.uiAssessment, [
    "affectedSurfaces",
  ]);
  const baselineChangeSummary =
    entry.basis?.uiAssessment?.baselineChangeSummary ?? "未记录";
  const verificationRequirements = Array.isArray(entry.basis?.verificationRequirements)
    ? entry.basis.verificationRequirements.map(formatVerificationRequirement)
    : [];
  const verificationEvidence = Array.isArray(entry.basis?.verificationEvidence)
    ? entry.basis.verificationEvidence.map(summarizeVerificationEvidence)
    : [];
  const designSource = DESIGN_SOURCE_LABELS[entry.basis?.designSource] ?? "尚未决定";
  const sketchArtifacts = Array.isArray(entry.basis?.sketchArtifacts)
    ? entry.basis.sketchArtifacts.map(summarizeArtifact)
    : [];
  const baselineRefUsed = entry.basis?.baselineRefUsed
    ? summarizeArtifact(entry.basis.baselineRefUsed)
    : "未使用既有基线";
  const candidateBaseline = entry.basis?.candidateBaselineArtifact
    ? summarizeArtifact(entry.basis.candidateBaselineArtifact)
    : "未登记候选基线";
  const designMaterials = Array.isArray(entry.basis?.designProposalArtifacts)
    ? entry.basis.designProposalArtifacts.map(summarizeArtifact)
    : [];
  const demoArtifact = getDemoEntryArtifact(entry);
  const demoInstructions = valuesFromBasis(entry.basis, [
    "currentDemoLaunchInstruction",
  ]);
  const demoStates = valuesFromBasis(entry.basis, [
    "currentDemoCoveredStates",
  ]);
  const demoViewports = valuesFromBasis(entry.basis, [
    "currentDemoTargetViewports",
  ]);
  const designSection = designMaterials.length > 0
    ? `<h2>设计方案资料</h2>${renderList(designMaterials, "未登记设计方案资料。")}`
    : "";
  const demoSection = ["UI_DEMO_ACCEPTANCE", "DESIGN_DIRECTION", "GOAL_ACCEPTANCE"].includes(entry.gateType)
    ? `<h2>纯前端浏览器 Demo</h2>
       <h3>启动方式</h3>
       ${renderList(demoInstructions, "未登记启动说明，请不要接受。")}
       <h3>待测状态</h3>
       ${renderList(demoStates, "未登记待测状态。")}
       <h3>目标屏幕</h3>
       ${renderList(demoViewports, "未登记目标屏幕。")}
       <h3>Demo 入口证据</h3>
       ${demoArtifact ? renderList([summarizeArtifact(demoArtifact)], "未登记 Demo 入口。") : renderList([], "未登记 Demo 入口。")}
       <p><strong>边界：</strong>这次操作只验收当前迭代的UI和Mock交互，不代表后端、真实录音、持久化、安卓真机或iPhone真机通过。</p>`
    : "";
  const action = `/approval/${encodeURIComponent(token)}`;
  const visibleChoices = entry.gateType === "DESIGN_SOURCE"
    ? [
        entry.choices.find((choice) => choice.value === "USER_WILL_DRAW"),
        entry.choices.find((choice) => choice.value === "AI_AUTONOMOUS"),
        entry.choices.find((choice) => choice.value === "DEFER"),
      ]
        .filter(Boolean)
        .map((choice) => choice.value === "USER_WILL_DRAW"
          ? {
              ...choice,
              label: "有原始手稿",
              description: "已有或稍后绘制均可；提交后请在与 AI 的对话中直接拖入图片。",
            }
          : choice)
    : entry.choices;
  const choices = visibleChoices
    .map(
      (choice, index) => `
        <p>
          <label>
            <input type="radio" name="decision" value="${escapeHtml(choice.value)}"${index === 0 ? " required" : ""}>
            ${escapeHtml(choice.label)}
          </label>
          ${choice.description ? `<br><small>${escapeHtml(choice.description)}</small>` : ""}
        </p>`,
    )
    .join("");
  const technicalArtifacts = [
    ...sketchArtifacts.map((_, index) => summarizeArtifactTechnical(entry.basis.sketchArtifacts[index])),
    ...(Array.isArray(entry.basis?.designProposalArtifacts)
      ? entry.basis.designProposalArtifacts.map(summarizeArtifactTechnical)
      : []),
    ...(entry.basis?.candidateBaselineArtifact
      ? [summarizeArtifactTechnical(entry.basis.candidateBaselineArtifact)]
      : []),
  ];

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(readableTitle)}｜本地确认</title>
</head>
<body>
  <main>
    <h1>共创流程本地确认</h1>
    <p>请核对后再选择。此页面不会载入任何外部资源。</p>

    <h2>目标</h2>
    <p><strong>${escapeHtml(readableTitle)}</strong></p>
    <p>小目标：${escapeHtml(entry.goalId)}；当前环节：${escapeHtml(gateLabel)}</p>
    <p>${escapeHtml(GATE_SUMMARIES[entry.gateType] ?? entry.summary)}</p>
    ${readableReason ? `<p><strong>发起原因：</strong>${escapeHtml(readableReason)}</p>` : ""}

    <h2>范围</h2>
    ${renderList(scope, "未单独列出，以上述摘要为准。")}

    <h2>验收标准</h2>
    ${renderList(criteria, "未单独列出验收标准。")}

    <h2>UI影响</h2>
    <p>等级：${escapeHtml(uiImpact)}</p>
    <p>理由：${escapeHtml(uiRationale)}</p>
    <h3>受影响页面或组件</h3>
    ${renderList(affectedSurfaces, "未单独列出。")}

    <h2>验证要求与证据</h2>
    <h3>必须验证</h3>
    ${renderList(verificationRequirements, "未登记验证要求。")}
    <h3>已有证据的环境与限制</h3>
    ${renderList(verificationEvidence, "未登记验证证据。")}

    <h2>设计来源与手稿</h2>
    <p>设计来源：${escapeHtml(entry.basis?.gatePolicy?.designReview === "INTERNAL" && entry.gateType === "GOAL_CONFIRMATION" ? "目标确认后自动采用 AI 自主设计" : designSource)}</p>
    ${entry.basis?.gatePolicy?.version === 4 ? `<p>计划与日志驱动：本页是按需正式验收，不是继续修改的通行证。技术交付不代表用户已经验收；修改后旧页面失效。</p><h3>本次交付文件</h3>${renderList((entry.basis.deliveryArtifacts ?? []).map(summarizeArtifact), "未登记")}` : entry.basis?.gatePolicy?.designReview === "INTERNAL" ? "<p>本目标由 AI 自主完成设计、Demo内部检查、正式实现及验证；你只需确认目标和最终验收。设计与Demo检查不记录为用户验收。</p>" : ""}
    ${entry.basis?.gatePolicy?.designReview === "DIRECTION" ? "<p>本目标仅确认目标、设计方向与最终成果；设计来源随目标确认，轻量原型与设计合并确认。成果展示不自动创建验收门禁。</p>" : ""}
    ${renderList(sketchArtifacts, "未登记手稿资料。")}

    <h2>UI基线</h2>
    <p>当前依据：${escapeHtml(baselineRefUsed)}</p>
    <p>候选基线：${escapeHtml(candidateBaseline)}</p>
    <p>基线变更摘要：${escapeHtml(baselineChangeSummary)}</p>

    <h2>边界</h2>
    ${renderList(boundaries, "未单独列出项目边界。")}
    <p>${escapeHtml(APPROVAL_THREAT_BOUNDARY)}</p>

    ${designSection}
    ${demoSection}

    <details>
      <summary>高级技术信息（一般无需查看）</summary>
      <p>项目内部编号：${escapeHtml(entry.projectId)}</p>
      <p>本次状态指纹：${escapeHtml(entry.basisHash)}</p>
      ${renderList(technicalArtifacts, "没有额外的文件指纹信息。")}
    </details>

    <h2>请选择</h2>
    <form method="post" action="${escapeHtml(action)}" accept-charset="UTF-8">
      ${choices}
      <p><button type="submit">确认并提交</button></p>
    </form>
  </main>
</body>
</html>`;
}

function renderResultPage(title, message) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
</head>
<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></main></body>
</html>`;
}

function humanDecisionFailureMessage(error) {
  switch (error?.code) {
    case "ARTIFACT_NOT_FOUND":
      return "找不到填写的手稿文件。请确认文件已经放在当前项目中，并且每行只填写一个完整文件路径。";
    case "ARTIFACT_NOT_FILE":
      return "填写的是文件夹，不是具体手稿文件。请填写文件夹中的图片或设计文件；有多张时每行一个。";
    case "ARTIFACT_OUTSIDE_PROJECT":
      return "填写的手稿位于当前项目之外。请先把文件复制到当前项目中，再填写项目内路径。";
    case "INVALID_ARTIFACT_REFERENCE":
    case "INVALID_ARTIFACT_REFERENCES":
      return "手稿路径格式无效。请每行填写一个当前项目内的具体文件路径。";
    case "ARTIFACT_CHANGED_DURING_HASH":
      return "手稿文件在读取时发生变化。请等待文件复制完成后重新确认。";
    case "REVISION_CONFLICT":
    case "PENDING_GATE_CHANGED":
    case "TOKEN_MISMATCH":
      return "共创状态已经变化，这张确认页已过期。请返回 Codex 重新发起当前确认。";
    default:
      return "本地工作流未能保存该决定。令牌已失效，请返回 Codex 重新发起确认。";
  }
}

function sendHtml(response, status, html) {
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "text/html; charset=utf-8",
  });
  response.end(html);
}

function isLoopbackRemote(address) {
  return address === "127.0.0.1" || address === "::ffff:127.0.0.1";
}

async function readUrlEncodedBody(request) {
  const mediaType = String(request.headers["content-type"] ?? "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (mediaType !== "application/x-www-form-urlencoded") {
    const error = new Error("unsupported media type");
    error.statusCode = 415;
    throw error;
  }

  const declaredLength = Number(request.headers["content-length"] ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    const error = new Error("request body too large");
    error.statusCode = 413;
    throw error;
  }

  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      const error = new Error("request body too large");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

async function loadOrCreateKey(keyDirectory) {
  await fs.mkdir(keyDirectory, { recursive: true, mode: 0o700 });
  await bestEffortChmod(keyDirectory, 0o700);
  const keyPath = path.join(keyDirectory, KEY_FILE_NAME);

  let key;
  try {
    key = await fs.readFile(keyPath);
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
    const candidate = randomBytes(32);
    try {
      await fs.writeFile(keyPath, candidate, { flag: "wx", mode: 0o600 });
      key = candidate;
    } catch (writeError) {
      if (writeError.code !== "EEXIST") {
        throw writeError;
      }
      key = await fs.readFile(keyPath);
    }
  }
  if (key.length < 32) {
    throw new Error(`approval key at ${keyPath} must contain at least 32 bytes`);
  }
  await bestEffortChmod(keyPath, 0o600);
  return key;
}

async function bestEffortChmod(targetPath, mode) {
  try {
    await fs.chmod(targetPath, mode);
  } catch (error) {
    if (process.platform !== "win32") {
      throw error;
    }
  }
}

export function createDecisionSigningPayload({
  gate,
  basis,
  decision,
  fields,
  decidedAt,
  tokenHash,
}) {
  return {
    gate: {
      gateId: gate.gateId,
      gateType: gate.gateType,
      projectId: gate.projectId,
      goalId: gate.goalId,
      title: gate.title,
      summary: gate.summary,
      reason: gate.reason ?? "",
      choices: gate.choices,
    },
    basis,
    decision,
    fields,
    decidedAt,
    tokenHash,
  };
}

export class ApprovalServer {
  #host;
  #port;
  #keyDirectory;
  #onDecision;
  #server = null;
  #origin = null;
  #key = null;
  #keyId = null;
  #tokens = new Map();

  constructor({
    host = LOOPBACK_HOST,
    port = 0,
    keyDirectory = defaultKeyDirectory(),
    onDecision,
  } = {}) {
    if (host !== LOOPBACK_HOST) {
      throw new TypeError("ApprovalServer host must be exactly 127.0.0.1");
    }
    if (!Number.isInteger(port) || port < 0 || port > 65_535) {
      throw new TypeError("port must be an integer from 0 to 65535");
    }
    if (typeof onDecision !== "function") {
      throw new TypeError("onDecision must be a function");
    }
    this.#host = host;
    this.#port = port;
    this.#keyDirectory = path.resolve(keyDirectory);
    this.#onDecision = onDecision;
  }

  async start() {
    if (this.#server) {
      return this.address();
    }
    this.#key = await loadOrCreateKey(this.#keyDirectory);
    this.#keyId = sha256(this.#key).slice(0, 16);

    const server = http.createServer((request, response) => {
      this.#handleRequest(request, response).catch(() => {
        if (!response.headersSent) {
          sendHtml(
            response,
            500,
            renderResultPage("处理失败", "本地确认服务无法处理该请求。"),
          );
        } else if (!response.writableEnded) {
          response.end();
        }
      });
    });

    try {
      await new Promise((resolve, reject) => {
        const onError = (error) => {
          server.off("listening", onListening);
          reject(error);
        };
        const onListening = () => {
          server.off("error", onError);
          resolve();
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(this.#port, this.#host);
      });
    } catch (error) {
      this.#key = null;
      this.#keyId = null;
      throw error;
    }

    this.#server = server;
    const address = server.address();
    this.#origin = `http://${this.#host}:${address.port}`;
    return this.address();
  }

  async stop() {
    const server = this.#server;
    if (!server) {
      return;
    }
    this.#server = null;
    this.#origin = null;
    this.#tokens.clear();
    this.#key = null;
    this.#keyId = null;
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections?.();
    });
  }

  address() {
    if (!this.#server || !this.#origin) {
      return null;
    }
    const address = this.#server.address();
    return {
      host: this.#host,
      port: address.port,
      origin: this.#origin,
    };
  }

  issueGate({
    gateId,
    gateType,
    projectId,
    goalId,
    title,
    summary,
    reason = "",
    choices,
    basis,
  }) {
    if (!this.#server || !this.#origin || !this.#key) {
      throw new Error("ApprovalServer must be started before issuing a gate");
    }
    const gate = {
      gateId: requireNonEmptyString(gateId, "gateId"),
      gateType: requireNonEmptyString(gateType, "gateType"),
      projectId: requireNonEmptyString(projectId, "projectId"),
      goalId: requireNonEmptyString(goalId, "goalId"),
      title: requireNonEmptyString(title, "title"),
      summary: requireNonEmptyString(summary, "summary"),
      reason: String(reason),
      choices: normalizeChoices(choices),
      basis: cloneJson(basis ?? {}, "basis"),
    };
    gate.basisHash = sha256(stableStringify(gate.basis));

    const token = randomBytes(32).toString("base64url");
    const tokenHash = sha256(token);
    this.#tokens.set(tokenHash, {
      ...gate,
      tokenHash,
      consumed: false,
      issuedAt: new Date().toISOString(),
    });
    return {
      url: `${this.#origin}/approval/${token}`,
      tokenHash,
    };
  }

  hasLiveToken(tokenHash) {
    const entry = this.#tokens.get(tokenHash);
    return Boolean(entry && !entry.consumed);
  }

  async #handleRequest(request, response) {
    if (!isLoopbackRemote(request.socket.remoteAddress)) {
      sendHtml(response, 403, renderResultPage("禁止访问", "仅允许本机回环访问。"));
      return;
    }

    const parsedUrl = new URL(request.url ?? "/", this.#origin);
    const match = /^\/approval\/([^/]+)$/.exec(parsedUrl.pathname);
    if (!match) {
      sendHtml(response, 404, renderResultPage("未找到", "确认页面不存在。"));
      return;
    }
    const token = decodeURIComponent(match[1]);
    if (!TOKEN_PATTERN.test(token)) {
      sendHtml(response, 404, renderResultPage("未找到", "确认令牌无效。"));
      return;
    }
    const tokenHash = sha256(token);
    const entry = this.#tokens.get(tokenHash);
    if (!entry) {
      sendHtml(response, 404, renderResultPage("未找到", "确认令牌无效。"));
      return;
    }
    if (entry.consumed) {
      sendHtml(response, 410, renderResultPage("已失效", "该一次性确认令牌已使用。"));
      return;
    }

    if (request.method === "GET") {
      sendHtml(response, 200, renderApprovalPage(entry, token));
      return;
    }
    if (request.method !== "POST") {
      response.setHeader("Allow", "GET, POST");
      sendHtml(response, 405, renderResultPage("方法不允许", "仅支持 GET 和 POST。"));
      return;
    }

    let form;
    try {
      form = await readUrlEncodedBody(request);
    } catch (error) {
      const status = error.statusCode ?? 400;
      sendHtml(
        response,
        status,
        renderResultPage(
          "提交失败",
          status === 415
            ? "仅接受 application/x-www-form-urlencoded 表单。"
            : status === 413
              ? "表单内容超过大小限制。"
              : "无法读取表单。",
        ),
      );
      return;
    }

    const decisions = form.getAll("decision");
    const allowedFields = new Set(["decision"]);
    for (const name of form.keys()) {
      if (!allowedFields.has(name)) {
        sendHtml(response, 400, renderResultPage("提交失败", "表单包含未允许的字段。"));
        return;
      }
    }
    if (decisions.length !== 1) {
      sendHtml(response, 400, renderResultPage("提交失败", "必须且只能选择一个选项。"));
      return;
    }
    const decision = decisions[0];
    if (!entry.choices.some((choice) => choice.value === decision)) {
      sendHtml(response, 400, renderResultPage("提交失败", "选择不属于当前门禁的允许选项。"));
      return;
    }

    const fields = {};

    // Consume before awaiting the callback so concurrent submissions cannot win twice.
    entry.consumed = true;
    const decidedAt = new Date().toISOString();
    const signingPayload = createDecisionSigningPayload({
      gate: entry,
      basis: entry.basis,
      decision,
      fields,
      decidedAt,
      tokenHash,
    });
    const signature = createHmac("sha256", this.#key)
      .update(stableStringify(signingPayload))
      .digest("hex");
    const envelope = {
      gateId: entry.gateId,
      gateType: entry.gateType,
      projectId: entry.projectId,
      goalId: entry.goalId,
      decision,
      fields,
      decidedAt,
      tokenHash,
      signature,
      keyId: this.#keyId,
    };

    try {
      await this.#onDecision(envelope);
    } catch (error) {
      console.error("Failed to record local human decision", {
        code: error?.code,
        message: error?.message,
        details: error?.details,
      });
      sendHtml(
        response,
        500,
        renderResultPage(
          "决策未记录",
          humanDecisionFailureMessage(error),
        ),
      );
      return;
    }

    sendHtml(
      response,
      200,
      renderResultPage("已记录", "你的决定已写入本地共创流程，可关闭此页。"),
    );
  }
}
