import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { inspectFrontendStack } from '../../../../../01_KDL语音观察网页/app/scripts/check-frontend-stack.mjs';
import { inspectUiComponents } from '../../../../../01_KDL语音观察网页/app/scripts/verify-ui-components.mjs';
import { inspectNuxtRuntimeOwnership } from '../../../../../01_KDL语音观察网页/app/scripts/verify-nuxt-runtime-ownership.mjs';

const root = fileURLToPath(new URL('../../../../../', import.meta.url));
const appDirectory = resolve(root, '01_KDL语音观察网页/app');
const report = await inspectFrontendStack({ appDirectory, requirePilot: true });
const components = await inspectUiComponents({ appDirectory });
const ownership = await inspectNuxtRuntimeOwnership({ appDirectory });
assert.equal(components.violations.length, 0);
const packageJson = JSON.parse(await readFile(resolve(appDirectory, 'package.json')));
const lock = JSON.parse(await readFile(resolve(appDirectory, 'package-lock.json')));
const versions = {};
for (const name of ['nuxt','vue','typescript','pinia','vite','reka-ui']) {
  const declared = packageJson.dependencies?.[name] ?? packageJson.devDependencies?.[name];
  assert.equal(declared, lock.packages['node_modules/' + name].version);
  versions[name] = declared;
}
const manifest = JSON.parse(await readFile(resolve(appDirectory, 'dist-current-observation-nuxt/build-manifest.json')));
const changed = [];
for (const [file, expected] of Object.entries(manifest.sourceInputs)) {
  const actual = createHash('sha256').update(await readFile(resolve(appDirectory, file))).digest('hex');
  if (actual !== expected) changed.push(file);
}
assert.deepEqual(changed, []);
const result = { scope: 'Read-only configuration/lock/component/ownership audit; no new product build or journey run',
  stack: report.stack, declaredAndLockedVersions: versions, componentViolations: components.violations,
  runtimeOwnership: ownership.status, buildHash: manifest.sha256, verifiedBuildInputs: Object.keys(manifest.sourceInputs).length,
  changedBuildInputs: changed };
await writeFile(new URL('current-stack-audit.json', import.meta.url), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
