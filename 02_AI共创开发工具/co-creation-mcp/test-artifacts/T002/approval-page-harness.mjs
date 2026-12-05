import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ApprovalServer } from "../../src/approval-server.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const decisionLog = path.join(here, "页面测试决策记录.md");
const keyDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "co-creation-page-test-"));

const server = new ApprovalServer({
  keyDirectory,
  onDecision: async (decision) => {
    const gateName = {
      UI_DEMO_ACCEPTANCE: "前端 Demo 验收页",
      GOAL_ACCEPTANCE: "小目标最终验收页",
      BASELINE_PROMOTION: "UI 基线升级确认页",
    }[decision.gateType] ?? decision.gateType;
    const decisionName = {
      ACCEPT: "页面测试通过",
      CHANGES: "页面需要修改",
      DEFER: "跳过本页",
    }[decision.decision] ?? decision.decision;
    await fs.appendFile(
      decisionLog,
      `- ${decision.decidedAt}｜${gateName}｜${decisionName}\n`,
      "utf8",
    );
  },
});

await fs.writeFile(
  decisionLog,
  "# 共创工具验收页面测试记录\n\n以下决定只用于测试确认页，不写入正式共创工作流，也不代表真实产品、Demo或UI基线通过验收。\n\n",
  "utf8",
);

await server.start();

const commonBasis = {
  goalTitle: "共创工具验收页面模拟测试",
  scope: ["检查中文页面是否易读", "检查按钮提交和一次性令牌", "检查本地决策能否保存"],
  acceptanceCriteria: ["页面不展示大段 JSON 或代码", "用户提交后能看到成功结果", "同一令牌不能重复使用"],
  outOfScope: ["不创建或验收真实 KDL Demo", "不修改正式产品代码", "不升级真实 UI 基线"],
  uiImpactLevel: 3,
  currentDemoLaunchInstruction: "本轮没有创建产品 Demo；当前页面使用共创工具内置的模拟资料，只测试确认页本身。",
  currentDemoCoveredStates: ["页面正常显示", "用户选择决定", "决定保存后令牌失效"],
  currentDemoTargetViewports: ["Codex 内置浏览器"],
  verificationRequirements: [
    { type: "DEMO_LAUNCH", required: true },
    { type: "NO_BACKEND_DEPENDENCY", required: true },
  ],
  verificationEvidence: [
    {
      type: "DEMO_LAUNCH",
      status: "PARTIAL",
      environment: { kind: "DESKTOP_BROWSER", details: "共创工具确认页模拟测试" },
      limitations: ["没有创建真实产品 Demo", "不代表 KDL 功能通过"],
      notes: "这里只验证确认页面的展示与提交流程。",
    },
    {
      type: "NO_BACKEND_DEPENDENCY",
      status: "PASSED",
      environment: { kind: "OTHER", details: "独立页面测试夹具" },
      limitations: ["结论只适用于本次确认页面测试"],
      notes: "页面测试不调用 KDL 后端、麦克风或外部 API。",
    },
  ],
  currentDemoEntryArtifact: {
    kind: "test-fixture",
    ref: "共创工具内置页面测试夹具（非产品 Demo）",
  },
};

const gates = [
  {
    key: "demo",
    gateId: "page-test-demo",
    gateType: "UI_DEMO_ACCEPTANCE",
    title: "【页面测试】前端 Demo 验收",
    summary: "只测试这类确认页面是否清楚、易读，以及决定能否保存。",
    reason: "本页不声称真实 Demo 已经完成。请选择页面显示是否符合验收工具的可读性要求。",
    choices: [
      { value: "ACCEPT", label: "页面测试通过", description: "页面清楚易读，提交功能正常。" },
      { value: "CHANGES", label: "页面需要修改", description: "记录本页仍需改进。" },
      { value: "DEFER", label: "跳过本页", description: "暂不评价这个页面。" },
    ],
  },
  {
    key: "goal",
    gateId: "page-test-goal",
    gateType: "GOAL_ACCEPTANCE",
    title: "【页面测试】小目标最终验收",
    summary: "只测试最终验收页面的中文信息组织和决定保存。",
    reason: "本页不会完成或关闭正式 T002 目标。请选择页面测试结果。",
    choices: [
      { value: "ACCEPT", label: "页面测试通过", description: "页面清楚易读，提交功能正常。" },
      { value: "CHANGES", label: "页面需要修改", description: "记录本页仍需改进。" },
      { value: "DEFER", label: "跳过本页", description: "暂不评价这个页面。" },
    ],
  },
  {
    key: "baseline",
    gateId: "page-test-baseline",
    gateType: "BASELINE_PROMOTION",
    title: "【页面测试】UI 基线升级确认",
    summary: "只测试独立升级确认页，不升级任何真实 UI 基线。",
    reason: "请检查本页能否让人明确区分“验收当前目标”和“升级项目 UI 基线”。",
    choices: [
      { value: "ACCEPT", label: "页面测试通过", description: "确认页面表达清楚；不会升级真实基线。" },
      { value: "DEFER", label: "跳过本页", description: "暂不评价这个页面。" },
    ],
  },
];

for (const gate of gates) {
  const issued = server.issueGate({
    ...gate,
    projectId: "co-creation-page-test",
    goalId: "T002-PAGE-TEST",
    basis: commonBasis,
  });
  process.stdout.write(`${gate.key.toUpperCase()}_URL=${issued.url}\n`);
}

process.stdout.write(`DECISION_LOG=${decisionLog}\n`);
process.stdout.write("页面测试服务器运行中。按 Ctrl+C 停止。\n");

const shutdown = async () => {
  await server.stop();
  await fs.rm(keyDirectory, { recursive: true, force: true });
  process.exit(0);
};

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
await new Promise(() => {});
