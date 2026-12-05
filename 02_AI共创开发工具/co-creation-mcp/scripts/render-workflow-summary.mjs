import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gatePolicyFor } from "../src/contracts.mjs";
import { stateDirectoryForRoot } from "../src/project-location.mjs";

export function renderWorkflowSummary(state) {
  const goal = state.currentGoal;
  const lines = ["# 共创流程状态（自动派生）", "", `revision: ${state.revision}`, `项目: ${state.project.id}`];
  if (state.project.gitVersions?.length) {
    lines.push("", "## 最近 Git 版本");
    for (const version of state.project.gitVersions.slice(-5)) {
      lines.push(`- ${version.commit} · ${version.goalId ?? "项目"} · ${version.kind === "BASELINE" ? "起点" : "改动"} · ${version.summary}`);
    }
  }
  if (!goal) return [...lines, "当前目标: 无", ""].join("\n");
  if (state.project.plan) {
    lines.push("", "## 项目计划", state.project.plan.objective);
    for (const item of state.project.plan.milestones) lines.push(`- ${item.id} ${item.title}；依赖: ${(item.dependsOn ?? []).join(", ") || "无"}；完成标准: ${item.completionCriteria.join("；")}`);
  }
  if (goal.gatePolicyVersion === 4) {
    lines.push("", "固定人工门禁: 0；正式验收按需；技术交付不等于用户验收", "", "## 最近进展");
    for (const item of (goal.progressLog ?? []).slice(-5)) {
      lines.push(`- ${item.recordedAt} ${item.summary}`);
      for (const [key, label] of [["completed", "已完成"], ["inProgress", "进行中"], ["issues", "待解决"], ["nextSteps", "下一步"]]) {
        if (item[key]?.length) lines.push(`  ${label}: ${item[key].join("；")}`);
      }
    }
  }
  lines.push(`当前目标: ${goal.id} — ${goal.title}`, `阶段: ${goal.stage}；迭代: ${goal.iteration}`, `策略: v${gatePolicyFor(goal).version} / UI${goal.uiImpactLevel}`, `人工门禁: ${gatePolicyFor(goal).humanGates.join(" → ")}`, `当前待处理门禁: ${state.pendingGate?.type ?? "无"}`, `最终验收: ${goal.acceptance?.id ?? "尚未接受"}`, "", "权威状态为 workflow.json；此摘要不批准目标、不替代验证或人类验收。", "");
  return lines.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== "--project-root" || !path.isAbsolute(args[1])) throw new Error("Use --project-root <absolute project path>");
  const state = JSON.parse(await readFile(path.join(args[1], await stateDirectoryForRoot(args[1]), "workflow.json"), "utf8"));
  process.stdout.write(renderWorkflowSummary(state));
}
