import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { appRoot, sourceFingerprint, hash, validateManifest } from './files.mjs';
import { build } from './build.mjs';
const run = promisify(execFile), output = resolve(appRoot, 'evidence/m011-r5'); await mkdir(output, { recursive: true });
const report = { checkedAt: new Date().toISOString(), node: process.version, checks: [] };
for (const [name, cwd, files] of [
  ['app', appRoot, [...(await readdir(resolve(appRoot, 'tests'))).filter(name => name.endsWith('.test.mjs')).map(name => `tests/${name}`), 'tests/m010/data.test.mjs']],
  ['m006', resolve(appRoot, '../tests/m006'), (await readdir(resolve(appRoot, '../tests/m006'))).filter(name => name.endsWith('.test.mjs'))],
]) {
  const result = await run(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  await writeFile(resolve(output, `${name}-tests.tap`), result.stdout + result.stderr);
  assert.match(result.stdout, /# fail 0/);
  report.checks.push({ name: `${name} tests`, pass: true, count: Number(result.stdout.match(/# tests (\d+)/)?.[1]) });
}
const current = await sourceFingerprint(), manifest = await build(); assert.equal(manifest.sha256, current.sha256);
report.sourceFingerprint = current.sha256;
const frozenRoot = resolve(appRoot, 'revisions/m009-accepted/dist');
const frozen = validateManifest(JSON.parse(await readFile(resolve(frozenRoot, 'build-manifest.json'), 'utf8')));
assert.equal(frozen.sha256, 'ef6cc3b9a6b1e66471d5200f2c785b3c5fcee918e0dc488d108d34fc0b9f721f');
for (const [name, sha] of Object.entries(frozen.files)) assert.equal(hash(await readFile(resolve(frozenRoot, name))), sha, name);
const unchanged = ['home-intro.js', 'interaction-tokens.js', 'tokens.css', 'styles.css', 'interaction.css', 'brand-asset.js', 'assets/kdl-logo-hd.png', 'export.css'];
for (const name of unchanged) { assert.ok(Object.hasOwn(current.files, name) && Object.hasOwn(frozen.files, name), name); assert.equal(current.files[name], frozen.files[name], name); }
report.checks.push({ name: 'accepted M009 snapshot intact; reused intro, motion tokens and export styles unchanged', pass: true, files: unchanged });
assert.equal(hash(await readFile(resolve(appRoot, '../design/M009/KDL-MOTION-v3-accepted-demo.md'))), '5e67535ddab95d16dadf408bef5269486166ff6a80695818e01d271e07fc377a');
report.checks.push({ name: 'accepted M009 baseline unchanged', pass: true });
const previousRoot = resolve(appRoot, 'revisions/m011-r3/dist');
const previous = validateManifest(JSON.parse(await readFile(resolve(previousRoot, 'build-manifest.json'), 'utf8')));
assert.equal(previous.sha256, '29798c63868d4762aeffa8b213a0c5740d11c8a09f219c704912ff48738d6541');
for (const [name, sha] of Object.entries(previous.files)) assert.equal(hash(await readFile(resolve(previousRoot, name))), sha, name);
report.checks.push({ name: 'previous M011 frontend snapshot remains byte-identical', pass: true, files: Object.keys(previous.files).length });
const browser = JSON.parse(await readFile(resolve(output, 'browser-results.json'), 'utf8'));
assert.equal(browser.passed, true); assert.equal(browser.sourceFingerprint, manifest.sha256);
const details = JSON.parse(await readFile(resolve(output, 'details-results.json'), 'utf8'));
assert.equal(details.passed, true); assert.equal(details.sourceFingerprint, manifest.sha256);
const recording = JSON.parse(await readFile(resolve(output, 'recording-results.json'), 'utf8'));
assert.equal(recording.passed, true); assert.equal(recording.sourceFingerprint, manifest.sha256);
report.checks.push({ name: 'build equals verified frontend', pass: true, sourceFingerprint: manifest.sha256 });
const previousData = JSON.parse(await readFile(resolve(appRoot, 'evidence/m010/browser-results.json'), 'utf8'));
for (const [name, sha] of Object.entries(previousData.dataSources)) assert.equal(hash(await readFile(resolve(appRoot, name))), sha, name);
report.checks.push({ name: 'M010 data layer remains unchanged and separate from the demo', pass: true });
report.passed = true;
await writeFile(resolve(output, 'project-results.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
