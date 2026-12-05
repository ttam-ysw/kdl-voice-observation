import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from '../scripts/files.mjs';

test('offline phone review uses isolated sample accounts and opens the real interview without cloud calls', { timeout: 90000 }, async t => {
  const result = await promisify(execFile)(process.execPath, ['scripts/open-workbench-offline.mjs', '--verify'],
    { cwd: appRoot, windowsHide: true, timeout: 80000, maxBuffer: 1024 * 1024 });
  const receipt = result.stdout.trim().split(/\r?\n/).map(line => {
    try { return JSON.parse(line); } catch { return null; }
  }).find(item => item?.ready && item.mode === 'COMPLETE_WORKBENCH_OFFLINE');
  assert.ok(receipt?.evidence);
  const report = JSON.parse(await readFile(resolve(receipt.evidence, 'report.json'), 'utf8'));
  assert.equal(report.verified, true);
  assert.equal(report.cloudCalls, 0);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.external, []);
  assert.equal(report.microphone, 'synthetic test only');
  assert.deepEqual(report.reviewPages, ['observer', 'administrator']);
  t.diagnostic('Offline review report: ' + receipt.evidence);
});
