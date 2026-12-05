import { pathToFileURL } from "node:url";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { summarizeWorkflowResult, readableWorkflowSummary } from "../src/mcp-presenter.mjs";

// Synthetic payload comparison only: not a tokenizer, billing estimate or production benchmark.
const baselineRoot = process.argv[2];
if (!baselineRoot || !path.isAbsolute(baselineRoot)) throw new Error("Supply an absolute pre-change plugin backup root.");
const old = await import(pathToFileURL(path.join(baselineRoot, "src/mcp-presenter.mjs")));
const base = { schemaVersion: 1, revision: 100, project: { id: "synthetic", currentUiBaselineRef: null },
  currentGoal: { id: "T_BENCH", title: "Synthetic comparison", objective: "Local checks only", scope: ["A scoped requirement. ".repeat(100)], outOfScope: ["No external writes"], acceptanceCriteria: [{ id: "AC1", text: "Checks pass" }],
    uiImpactLevel: 0, stage: "IMPLEMENTING", iteration: 1, uiContext: null, uiAssessment: { level: 0 }, verification: { requirements: [], attempts: [] }, humanDecisions: [] },
  events: [], blockers: [], nextActions: [{ action: "RECORD_VERIFICATION" }] };
const bytes = (data, module) => Buffer.byteLength(JSON.stringify({ structuredContent: data, content: module.readableWorkflowSummary(data) }));
const oldReceipts = Array.from({ length: 8 }, (_, i) => {
  const state = { ...base, revision: 101 + i };
  return old.summarizeWorkflowResult({ state, event: { eventId: `v${i}`, eventType: "VERIFICATION_RECORDED", revision: state.revision } });
});
const receipt = summarizeWorkflowResult({ state: { ...base, revision: 101 }, event: { eventId: "batch", eventType: "VERIFICATIONS_RECORDED", revision: 101 } });
const full = summarizeWorkflowResult(base, { detail: "full" });
const cached = summarizeWorkflowResult(base, { detail: "full", knownContextHash: full.contextHash });
const oldSkill = await readFile(path.join(baselineRoot, "skills/co-creation-workflow/SKILL.md"), "utf8");
const newSkill = await readFile(new URL("../skills/co-creation-workflow/SKILL.md", import.meta.url), "utf8");
console.log(JSON.stringify({
  basis: "Synthetic 8-check stage; UTF-8 serialized responses, not tokens or quota",
  verificationCalls: { before: 8, after: 1 },
  stageResponseBytes: { before: oldReceipts.reduce((sum, item) => sum + bytes(item, old), 0), after: bytes(receipt, { readableWorkflowSummary }) },
  repeatedFullReadBytes: { full: bytes(full, { readableWorkflowSummary }), unchanged: bytes(cached, { readableWorkflowSummary }) },
  workflowSkillBytes: { before: Buffer.byteLength(oldSkill), after: Buffer.byteLength(newSkill) },
}, null, 2));
