import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { appRoot, sourceFingerprint, hash, validateManifest } from './files.mjs';

const output = resolve(appRoot, 'evidence/m011-r6');
await mkdir(resolve(output, 'screenshots'), { recursive: true });
const source = await sourceFingerprint();
assert.equal(source.sha256, '52a359c4458fd2ad31dde9e90ce6f32883de45a50f467452736e35ee0f2598c0');
const report = {
  checkedAt: new Date().toISOString(), sourceFingerprint: source.sha256, iteration: 6,
  purpose: 'Reissue UI acceptance with a clear phase boundary. Product code and the 4182 build are unchanged.',
  retainedEvidence: [], checks: [], limitations: [
    'Prior UI, motion, responsive and accessibility results are retained for identical source bytes, not represented as newly executed suites.',
    'Current LAN browser checks and applicable app/contract tests are newly executed.',
    'Real page reload intentionally clears the mock. M011 persistence and physical Safari are not passed by this UI acceptance.'
  ]
};
const manifest = validateManifest(JSON.parse(await readFile(resolve(appRoot, 'dist/build-manifest.json'), 'utf8')));
assert.equal(manifest.sha256, source.sha256);
for (const [name, sha] of Object.entries(manifest.files)) assert.equal(hash(await readFile(resolve(appRoot, 'dist', name))), sha, name);
report.checks.push({ name: 'current source and every built public asset match the previously tested version', pass: true, files: Object.keys(manifest.files).length });
for (const name of ['browser-results.json', 'details-results.json', 'recording-results.json', 'project-results.json', 'playback-results.json']) {
  const path = resolve(appRoot, 'evidence/m011-r5', name), bytes = await readFile(path), prior = JSON.parse(bytes);
  assert.equal(prior.passed, true, name); assert.equal(prior.sourceFingerprint, source.sha256, name);
  report.retainedEvidence.push({ ref: `../m011-r5/${name}`, fileSha256: hash(bytes), sourceFingerprint: prior.sourceFingerprint, priorCheckCount: prior.checks?.length ?? null });
}
const run = promisify(execFile);
for (const [name, cwd, files] of [
  ['app', appRoot, [...(await readdir(resolve(appRoot, 'tests'))).filter(name => name.endsWith('.test.mjs')).map(name => `tests/${name}`), 'tests/m010/data.test.mjs']],
  ['m006', resolve(appRoot, '../tests/m006'), (await readdir(resolve(appRoot, '../tests/m006'))).filter(name => name.endsWith('.test.mjs'))]
]) {
  const result = await run(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  assert.match(result.stdout, /# fail 0/);
  await writeFile(resolve(output, `${name}-tests.tap`), result.stdout + result.stderr);
  report.checks.push({ name: `${name} tests`, pass: true, count: Number(result.stdout.match(/# tests (\d+)/)?.[1]) });
}
// Reuse the read-only LAN verification against the same already running entry.
const liveScript = (await readFile(resolve(appRoot, 'scripts/verify-m011-r5-live.mjs'), 'utf8')).replaceAll('evidence/m011-r5', 'evidence/m011-r6');
await writeFile(resolve(appRoot, 'scripts/verify-m011-r6-live.mjs'), liveScript);
await import('./verify-m011-r6-live.mjs');
const live = JSON.parse(await readFile(resolve(output, 'live-results.json'), 'utf8'));
assert.equal(live.passed, true); assert.equal(live.sourceFingerprint, source.sha256);
report.checks.push({ name: 'current LAN preview and flows verified in desktop Chrome', pass: true, count: live.checks.length });
assert.equal((await sourceFingerprint()).sha256, source.sha256);
report.passed = true;
await writeFile(resolve(output, 'reissue-results.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ passed: true, sourceFingerprint: source.sha256, checks: report.checks, retainedEvidence: report.retainedEvidence.length }));
