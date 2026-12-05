import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { appRoot, sourceFingerprint, hash, validateManifest } from './files.mjs';
import { buildLocal } from './build-m011-local.mjs';
const run = promisify(execFile), output = resolve(appRoot, process.env.KDL_M011_LOCAL_EVIDENCE || 'evidence/m011-local'); await mkdir(output, { recursive: true });
const report = { checkedAt: new Date().toISOString(), node: process.version, checks: [] };
for (const [name, cwd, files] of [
  ['app', appRoot, [...(await readdir(resolve(appRoot, 'tests'))).filter(name => name.endsWith('.test.mjs')).map(name => `tests/${name}`), 'tests/m010/data.test.mjs']],
  ['m006', resolve(appRoot, '../tests/m006'), (await readdir(resolve(appRoot, '../tests/m006'))).filter(name => name.endsWith('.test.mjs'))],
]) {
  const result = await run(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  await writeFile(resolve(output, `${name}-tests.tap`), result.stdout + result.stderr);
  assert.match(result.stdout, /# fail 0/); report.checks.push({ name: `${name} tests`, pass: true, count: Number(result.stdout.match(/# tests (\d+)/)?.[1]) });
}
const current = await sourceFingerprint(), manifest = await buildLocal();
report.sourceFingerprint = current.sha256; report.localBuildSha256 = manifest.sha256;
for (const [path, expected] of [
  ['revisions/m009-accepted/dist/build-manifest.json', 'ef6cc3b9a6b1e66471d5200f2c785b3c5fcee918e0dc488d108d34fc0b9f721f'],
  ['revisions/m011-ui-accepted/manifest.json', '52a359c4458fd2ad31dde9e90ce6f32883de45a50f467452736e35ee0f2598c0'],
]) {
  const snapshot = validateManifest(JSON.parse(await readFile(resolve(appRoot, path), 'utf8'))); assert.equal(snapshot.sha256, expected);
  const root = resolve(appRoot, path, path.endsWith('/manifest.json') ? '../frontend' : '..');
  for (const [name, sha] of Object.entries(snapshot.files)) assert.equal(hash(await readFile(resolve(root, name))), sha, name);
  report.checks.push({ name: `${path} remains byte-identical`, pass: true, files: Object.keys(snapshot.files).length });
}
assert.equal(hash(await readFile(resolve(appRoot, '../design/M009/KDL-MOTION-v3-accepted-demo.md'))), '5e67535ddab95d16dadf408bef5269486166ff6a80695818e01d271e07fc377a');
const frozen = JSON.parse(await readFile(resolve(appRoot, 'revisions/m009-accepted/dist/build-manifest.json'), 'utf8'));
for (const name of ['home-intro.js', 'interaction-tokens.js', 'tokens.css', 'styles.css', 'interaction.css', 'brand-asset.js', 'assets/kdl-logo-hd.png', 'export.css']) assert.equal(current.files[name], frozen.files[name], name);
report.checks.push({ name: 'accepted M009 baseline, brand, intro and motion tokens unchanged', pass: true });
for (const name of ['browser', 'details', 'recording', 'card-scroll', 'keyboard']) {
  const proof = JSON.parse(await readFile(resolve(appRoot, process.env.KDL_M011_EVIDENCE || 'evidence/m011-r8', `${name}-results.json`), 'utf8'));
  assert.equal(proof.passed, true); assert.equal(proof.sourceFingerprint, current.sha256);
  report.checks.push({ name: `current UI ${name}`, pass: true, count: proof.checks.length });
}
const browser = JSON.parse(await readFile(resolve(output, 'browser-results.json'), 'utf8'));
assert.equal(browser.result, 'PASSED'); assert.equal(browser.simulated, false); assert.equal(browser.environment, 'DESKTOP_BROWSER'); assert.equal(browser.buildSha256, manifest.sha256);
report.checks.push({ name: 'real desktop persistence uses this exact local build', pass: true, count: browser.checks.length });
const previousData = JSON.parse(await readFile(resolve(appRoot, 'evidence/m010/browser-results.json'), 'utf8'));
const permittedChanges = ['data/domain.mjs', 'data/indexeddb-store.mjs', 'data/observation-service.mjs'];
for (const [name, sha] of Object.entries(previousData.dataSources)) if (!permittedChanges.includes(name)) assert.equal(hash(await readFile(resolve(appRoot, name))), sha, name);
report.checks.push({ name: 'M010 contract and evidence logic unchanged outside declared service additions', pass: true, permittedChanges });
report.passed = true;
await writeFile(resolve(output, 'project-results.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
