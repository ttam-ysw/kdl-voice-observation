import { readFile, writeFile } from "node:fs/promises";

import { readableWorkflowSummary, summarizeWorkflowResult } from "../src/mcp-presenter.mjs";
import { WorkflowService } from "../src/workflow-service.mjs";

const snapshot = JSON.parse(await readFile(new URL("./workflow-before-compact-v2.json", import.meta.url), "utf8"));
const previous = JSON.parse(await readFile(new URL("./compact-v2-measurement.json", import.meta.url), "utf8"));
const service = new WorkflowService({
  store: {
    projectId: snapshot.project.id,
    read: async () => structuredClone(snapshot),
    transact: async () => { throw new Error("Read-only benchmark"); },
    hashArtifactRefs: async () => { throw new Error("Read-only benchmark"); },
  },
  approvalServer: {
    hasLiveToken: () => false,
    issueGate: () => { throw new Error("Read-only benchmark"); },
  },
});

const raw = await service.getWorkflowState();
const data = summarizeWorkflowResult(raw, { detail: "full" });
const structuredContent = {
  ok: true,
  allowed: true,
  revision: raw.revision,
  eventId: null,
  blockers: raw.blockers,
  nextActions: raw.nextActions.map((action) => typeof action === "string" ? action : action.action ?? action.code),
  data,
};
const text = readableWorkflowSummary(data);
const after = {
  structuredChars: JSON.stringify(structuredContent).length,
  textChars: text.length,
  totalChars: JSON.stringify(structuredContent).length + text.length,
};
const before = previous.detail;
const report = {
  measuredAt: new Date().toISOString(),
  goalId: snapshot.currentGoal?.id,
  revision: snapshot.revision,
  units: "JSON character count plus text character count; not tokenizer tokens or quota percent",
  before,
  after,
  removedTextChars: before.textChars - after.textChars,
  totalReductionPercent: Number((100 * (1 - after.totalChars / before.totalChars)).toFixed(1)),
  structuredGoalPreserved: JSON.stringify(data.workflow.currentGoal).includes(snapshot.currentGoal.acceptanceCriteria[0].text),
  textDuplicatesGoal: text.includes(snapshot.currentGoal.acceptanceCriteria[0].text),
  productionWrites: false,
};

await writeFile(new URL("./full-detail-dedup-measurement.json", import.meta.url), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
