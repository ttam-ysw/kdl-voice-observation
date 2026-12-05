import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRuntime } from '../src/server.mjs';
import { workflowContextHash } from '../src/mcp-presenter.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'traceability-'));
  let runtime = await createRuntime({ projectRoot: root, projectId: 'traceability', approvalKeyDirectory: path.join(root, 'test-keys') });
  t.after(async () => { await runtime.close(); await rm(root, { recursive: true, force: true }); });
  await writeFile(path.join(root, 'source.txt'), '原始版本\n');
  const state = () => runtime.service.getWorkflowState({ projectId: 'traceability' });
  const call = async (method, args) => runtime.service[method]({ projectId: 'traceability', expectedRevision: (await state()).revision, ...args });
  return { root, state, call, get runtime() { return runtime; }, async restart() {
    await runtime.close(); runtime = await createRuntime({ projectRoot: root, projectId: 'traceability', approvalKeyDirectory: path.join(root, 'test-keys') });
  } };
}

const decision = (summary, extra = {}) => ({ summary, userMessage: '  用户原话\n保留换行  ',
  source: { type: 'USER_MESSAGE', ref: 'chat:synthetic-user-message' }, scope: { type: 'PROJECT' }, ...extra });

test('decisions persist, supersede explicitly, refresh context and never manufacture acceptance', async t => {
  const f = await fixture(t); const before = await f.state();
  const a = await f.call('recordDecision', decision('最初选择', { artifactRefs: ['source.txt'] }));
  assert.equal(a.decision.userMessage, '  用户原话\n保留换行  ');
  await f.call('recordDecision', decision('新选择', { supersedes: [a.decision.id] }));
  await f.restart();
  const index = await f.runtime.service.getDecisionIndex({ projectId: 'traceability' });
  assert.equal(index.decisionIndex.effective.length, 1);
  assert.equal(index.decisionIndex.history.length, 2);
  assert.equal(index.state.currentGoal, before.currentGoal);
  assert.equal(index.decisionIndex.humanGateDecisions.length, 0);
  assert.notEqual(workflowContextHash(index.state), workflowContextHash(before));
  assert.equal(index.links.valid, true);
  assert.match(index.markdown, /新选择/);
  const bytes = await readFile(f.runtime.store.stateFile);
  await assert.rejects(f.runtime.service.recordDecision({ projectId: 'traceability', expectedRevision: 0, ...decision('过期写入') }), { code: 'REVISION_CONFLICT' });
  assert.deepEqual(await readFile(f.runtime.store.stateFile), bytes);
});

test('registered version survives source edits and restart; restore does not change workflow or overwrite a directory', async t => {
  const f = await fixture(t);
  const a = await f.call('recordVersionSnapshot', { label: '原始选定文件', sourceRefs: ['source.txt'] });
  const id = a.versionSnapshot.id;
  assert.ok((await f.state()).project.versionSnapshots[0].manifestSha256);
  await writeFile(path.join(f.root, 'source.txt'), '新的内容'); await f.restart();
  const versions = await f.runtime.service.getVersionSnapshots({ projectId: 'traceability', snapshotId: id });
  assert.equal(versions.versionSnapshots[0].recoverability, 'SELECTED_FILES_RECOVERABLE');
  const target = f.root + '-restored'; t.after(() => rm(target, { recursive: true, force: true }));
  const before = await readFile(f.runtime.store.stateFile);
  const restored = await f.runtime.service.restoreVersionSnapshot({ projectId: 'traceability', snapshotId: id, targetDirectory: target });
  assert.equal(restored.restoration.fileCount, 1);
  assert.equal(await readFile(path.join(target, 'source.txt'), 'utf8'), '原始版本\n');
  await assert.rejects(f.runtime.service.restoreVersionSnapshot({ projectId: 'traceability', snapshotId: id, targetDirectory: target }));
  assert.deepEqual(await readFile(f.runtime.store.stateFile), before);
  await assert.rejects(f.runtime.service.getVersionSnapshots({ projectId: 'traceability', snapshotId: 'unregistered' }), { code: 'SNAPSHOT_NOT_REGISTERED' });
});

test('actual STDIO exposes decision and version results through the presenter', async t => {
  const f = await fixture(t); await f.runtime.close();
  const pluginRoot = fileURLToPath(new URL('../', import.meta.url));
  const client = new Client({ name: 'traceability-test', version: '1' });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath,
    args: [path.join(pluginRoot, 'src/server.mjs'), '--project-root', f.root, '--project-id', 'traceability', '--approval-key-dir', path.join(f.root, 'test-keys')], stderr: 'pipe' }));
  let revision = 0;
  const call = async (name, args = {}) => { const result = await client.callTool({ name, arguments: { projectId: 'traceability', expectedRevision: revision, ...args } });
    assert.notEqual(result.isError, true, JSON.stringify(result.structuredContent)); revision = result.structuredContent.revision; return result.structuredContent.data; };
  const listed = await client.listTools(); assert.equal(listed.tools.length, 14);
  const d = await call('record_decision', decision('真实协议决定')); assert.equal(d.decision.summary, '真实协议决定');
  const index = await call('get_decision_index'); assert.equal(index.recordsPage.items.length, 1);
  assert.equal(index.recordsPage.items[0].record.id, d.decision.id);
  assert.equal(index.markdown, undefined);
  const exported = await call('get_decision_index', { view: 'decisions', format: 'markdown' });
  assert.match(exported.markdown, /真实协议决定/);
  const snap = await call('record_version_snapshot', { goalId: null, label: '真实协议版本', sourceRefs: ['source.txt'] }); assert.ok(snap.versionSnapshot.id);
  const versions = await call('get_version_snapshots'); assert.equal(versions.versionSnapshots.length, 1);
  const target = f.root + '-stdio-restored'; t.after(() => rm(target, { recursive: true, force: true }));
  const restore = await call('restore_version_snapshot', { snapshotId: snap.versionSnapshot.id, targetDirectory: target });
  assert.equal(restore.restoration.fileCount, 1);
});

test('explicit project-level snapshots preserve an existing goal and stay separate from its versions', async t => {
  const f = await fixture(t);
  await f.call('defineGoal', { authorization: { userMessage: 'Synthetic outcome only' }, goal: {
    id: 'T_ACTIVE', title: 'Synthetic product goal', scope: ['Synthetic change'], outOfScope: ['Maintenance'],
    acceptanceCriteria: ['Verified outcome'], uiAssessment: { level: 0, rationale: 'No UI' },
  } });
  const before = (await f.state()).currentGoal;
  const maintenance = await f.call('recordVersionSnapshot', { goalId: null, label: '项目维护', sourceRefs: ['source.txt'] });
  assert.equal(maintenance.versionSnapshot.goalId, null);
  assert.equal(maintenance.versionSnapshot.iteration, null);
  const product = await f.call('recordVersionSnapshot', { label: '产品目标版本', sourceRefs: ['source.txt'] });
  assert.equal(product.versionSnapshot.goalId, 'T_ACTIVE');
  assert.deepEqual((await f.state()).currentGoal, before);
  const onlyMaintenance = await f.runtime.service.getVersionSnapshots({ goalId: null });
  assert.equal(onlyMaintenance.versionSnapshots.length, 1);
  assert.equal(onlyMaintenance.versionSnapshots[0].id, maintenance.versionSnapshot.id);
  assert.equal((await f.runtime.service.getVersionSnapshots({ goalId: 'T_ACTIVE' })).versionSnapshots.length, 1);
});
