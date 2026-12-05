// Synthetic fixtures only: keep regression coverage for already saved v3 drafts.
import { writeFile } from "node:fs/promises";
import { WorkflowStore } from "../src/store.mjs";
import { WorkflowService } from "../src/workflow-service.mjs";

export async function seedLegacyDraft(projectRoot, projectId, goal, stateDirectoryName = ".co-creation") {
  const store = new WorkflowStore({ projectRoot, projectId, stateDirectoryName });
  const service = new WorkflowService({ store, defaultGatePolicyVersion: 3,
    approvalServer: { issueGate() { throw Error("Fixture must not issue pages"); }, hasLiveToken() { return false; } } });
  const { state } = await service.defineGoal({ projectId, expectedRevision: 0, goal });
  // Start the isolated regression scenario from a persisted old draft at r0.
  const saved = await store.read(); saved.revision = 0; saved.events = [];
  await writeFile(store.stateFile, JSON.stringify(saved));
  return state.currentGoal;
}
