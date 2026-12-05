import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot, hash, sourceFingerprint } from './files.mjs';

const state = JSON.parse(await readFile(resolve(appRoot, '../../.co-creation/workflow.json'), 'utf8'));
const goal = state.currentGoal;
assert.equal(goal.id, 'M009');
assert.equal(goal.iteration, 9);
const decision = goal.humanDecisions.find(d => d.id === 'decision_42b052f54e8145b3bd27603664808408');
assert.equal(decision?.decision, 'ACCEPT');
assert.equal(decision?.gateType, 'UI_DEMO_ACCEPTANCE');
const artifacts = new Map();
function collect(value) {
  if (!value || typeof value !== 'object') return;
  if (value.kind === 'file' && value.path && value.sha256) artifacts.set(value.path, value.sha256);
  for (const child of Object.values(value)) collect(child);
}
collect(decision.basis);
for (const [path, expected] of artifacts) assert.equal(hash(await readFile(path)), expected, path);
const source = await sourceFingerprint();
assert.equal(source.sha256, 'ef6cc3b9a6b1e66471d5200f2c785b3c5fcee918e0dc488d108d34fc0b9f721f');
for (const [name, expected] of Object.entries(source.files)) {
  assert.equal(hash(await readFile(resolve(appRoot, 'dist', name))), expected, name);
  const response = await fetch(`http://127.0.0.1:4177/${name}`);
  assert.equal(response.status, 200, name);
  assert.equal(hash(Buffer.from(await response.arrayBuffer())), expected, name);
}
const report = {
  checkedAt: new Date().toISOString(), workflowRevisionRead: state.revision,
  demoId: goal.currentDemoId, decisionId: decision.id, demoAcceptedAt: decision.decidedAt,
  acceptedBasisHash: decision.basisHash, acceptedArtifactsChecked: artifacts.size,
  acceptedArtifactsUnchanged: true, sourceRevision: source.sha256,
  builtAndLiveResourcesChecked: Object.keys(source.files).length, passed: true,
  limits: ['本次仅只读核对已接受Demo的依据、源码、构建及实时页面；不重跑或覆盖第九轮测试、截图和录屏。', '成果验收及正式基线提升仍须用户决定；不是真实业务或手机真机验证。'],
};
const out = resolve(appRoot, 'evidence/m009-goal');
await mkdir(out, { recursive: true });
await writeFile(resolve(out, 'submission-check.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
