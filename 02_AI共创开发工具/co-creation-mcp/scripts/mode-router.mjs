import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";
import { stateDirectoryForRoot } from "../src/project-location.mjs";

// Mode selection only. Never change a product goal, gate, or classroom record.
export function explicitMode(prompt = "") {
  const text = prompt.replace(/```[\s\S]*?```/g, "").split(/\r?\n/).filter((line) => !/^\s*>/.test(line)).join("\n");
  const matches = [...text.matchAll(/(?:^|[\n。；;])\s*(?:请|帮我)?\s*(开启|启用|使用|采用|进入|切换到|恢复|继续|用|退出|关闭|停用)\s*(?:AI\s*)?(共创模式|自主模式|普通模式)(?!\s*(?:这个|的|这一)?\s*插件)/g)];
  if (!matches.length) {
    const english = text.match(/^\s*(enable|enter|exit|disable)\s+co[ -]?creation mode\s*[.!]?\s*$/i);
    return english ? /enable|enter/i.test(english[1]) ? "co-create" : "autonomous" : null;
  }
  const [, action, mode] = matches.at(-1);
  const tail = text.slice(matches.at(-1).index + matches.at(-1)[0].length).split(/[\n。；;]/)[0];
  if (/[？?]|怎么样|可以吗|是否|插件/.test(tail)) return null;
  return mode === "共创模式" && !/退出|关闭|停用/.test(action) ? "co-create" : "autonomous";
}

export async function routeMode(event, { dataRoot, legacyDataRoot } = {}) {
  const result = { continue: true, suppressOutput: true };
  if (!event?.session_id || !event.cwd || !dataRoot) return result;
  const cwd = path.resolve(event.cwd);
  const key = createHash("sha256").update(`${cwd}\0${event.session_id}`).digest("hex");
  const statePath = path.join(dataRoot, "sessions", `${key}.json`);
  let saved = null;
  try { saved = JSON.parse(await readFile(statePath, "utf8")); } catch (error) { if (error.code !== "ENOENT") return result; }
  const requested = explicitMode(event.prompt);
  let mode = requested ?? saved?.mode;
  if (!mode) {
    try {
      const workflow = JSON.parse(await readFile(path.join(cwd, await stateDirectoryForRoot(cwd), "workflow.json"), "utf8"));
      if (workflow.currentGoal) mode = "co-create";
    } catch { /* Default autonomous project. */ }
    if (!mode && legacyDataRoot) {
      const legacyId = String(event.session_id).replace(/[^A-Za-z0-9._-]/g, "_");
      try {
        const legacy = JSON.parse((await readFile(path.join(legacyDataRoot, "sessions", `${legacyId}.json`), "utf8")).replace(/^\uFEFF/, ""));
        // A session-only record cannot prove which project it belongs to.
        if (legacy.cwd && path.relative(path.resolve(legacy.cwd), cwd) === "") mode = legacy.mode;
      } catch { /* Read-only optional legacy import. */ }
    }
  }
  mode = ["co-create", "autonomous"].includes(mode) ? mode : "autonomous";
  if (saved?.mode !== mode) {
    await mkdir(path.dirname(statePath), { recursive: true });
    const temporary = `${statePath}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify({ schemaVersion: 1, mode, cwd, updatedAt: new Date().toISOString() }), { flag: "wx" });
    await rename(temporary, statePath);
  }
  if (requested || (!saved && mode === "co-create")) {
    result.hookSpecificOutput = {
      hookEventName: "UserPromptSubmit",
      additionalContext: mode === "co-create"
        ? "[共创计划与日志] 使用 co-creation-mcp 工作流技能。每次传当前项目projectRoot并核对projectId；新项目使用‘共创’文件夹，旧目录保留。新目标按完整功能组织，以计划日志驱动，设计实现测试是内部步骤；无固定人工门禁，验收按需且不锁修改。旧目标保留原策略，不自动迁移。实施先存本地Git起点，每项改动测好后提交并用record_git_version登记。单项维护不推进产品目标。"
        : "[共创流程门禁] 本任务采用自主模式；不另加逐目标确认和日志要求。已有目标、验收记录及权限边界保留，恢复旧目标时仍按其保存的策略执行。",
    };
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  try {
    const dataRoot = process.env.PLUGIN_DATA ?? path.join(process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex"), "plugins", "data", "co-creation-mcp-personal");
    console.log(JSON.stringify(await routeMode(JSON.parse(raw), { dataRoot, legacyDataRoot: process.env.CO_CREATION_LEGACY_DATA ?? path.join(path.dirname(dataRoot), "web-app-co-creation-personal") })));
  } catch {
    console.log(JSON.stringify({ continue: true, suppressOutput: true }));
  }
}
