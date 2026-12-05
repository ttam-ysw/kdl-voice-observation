import { readFile, writeFile } from 'node:fs/promises';
import { summarizeWorkflowResult as before, readableWorkflowSummary as beforeText } from './presenter-before-compact-v2.mjs';
import { summarizeWorkflowResult as after, readableWorkflowSummary as afterText } from '../src/mcp-presenter.mjs';
import { WorkflowService } from '../src/workflow-service.mjs';

const snapshot = JSON.parse(await readFile(new URL('./workflow-before-compact-v2.json', import.meta.url), 'utf8'));
const service = new WorkflowService({
  store: {
    projectId: snapshot.project.id,
    read: async () => structuredClone(snapshot),
    transact: async () => { throw new Error('Read-only benchmark'); },
    hashArtifactRefs: async () => { throw new Error('Read-only benchmark'); },
  },
  approvalServer: { hasLiveToken: () => false, issueGate: () => { throw new Error('Read-only benchmark'); } },
});
const rawRead = await service.getWorkflowState();
const rawWrite = { ...rawRead, event: snapshot.events.at(-1) };
const size = (raw, summarize, readable) => {
  const data = summarize(raw);
  const structuredContent = {
    ok: true, allowed: true, revision: raw.revision,
    eventId: raw.event?.eventId ?? null,
    blockers: raw.blockers,
    nextActions: raw.nextActions.map(action => typeof action === 'string' ? action : action.action ?? action.code),
    data,
  };
  const text = readable(data);
  return { structuredChars: JSON.stringify(structuredContent).length, textChars: text.length,
    totalChars: JSON.stringify(structuredContent).length + text.length };
};
const measure = raw => {
  const old = size(raw, before, beforeText), current = size(raw, after, afterText);
  return { before: old, after: current,
    totalReductionPercent: Number((100 * (1 - current.totalChars / old.totalChars)).toFixed(1)) };
};
const report = {
  measuredAt: new Date().toISOString(), goalId: snapshot.currentGoal?.id, revision: snapshot.revision,
  units: 'JSON character count plus text character count; not tokenizer tokens or quota percent',
  snapshotRead: measure(rawRead), mutationReceipt: measure(rawWrite),
  detail: size(rawRead, raw => after(raw, { detail: 'full' }), afterText),
  productionWrites: false,
};
await writeFile(new URL('./compact-v2-measurement.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
