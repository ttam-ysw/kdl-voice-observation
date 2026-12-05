import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { frontendStack, inspectFrontendStack, checkFrontendStack } from '../scripts/check-frontend-stack.mjs';

// Synthetic policy fixtures only. No product storage, credentials, cloud calls
// or real TypeScript/Vite execution. The temporary fixtures remain recoverable.
async function fixture({ pilot = false } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'kdl-frontend-stack-policy-'));
  const packageJson = { kdlFrontendStack: { ...frontendStack }, dependencies: {}, devDependencies: {} };
  const lock = { lockfileVersion: 3, packages: { '': { devDependencies: {} } } };
  async function put(name, text) {
    const path = resolve(directory, name); await mkdir(resolve(path, '..'), { recursive: true });
    await writeFile(path, text);
  }
  if (pilot) {
    for (const name of ['nuxt', 'vue', 'pinia', 'vite', '@vitejs/plugin-vue', 'typescript', 'vue-tsc', 'reka-ui']) {
      const version = name === 'nuxt' ? '4.6.1' : name === 'vue' ? '3.0.0' : '1.0.0';
      packageJson.devDependencies[name] = version; lock.packages[''].devDependencies[name] = version; lock.packages['node_modules/' + name] = { version };
      await put(`node_modules/${name}/package.json`, JSON.stringify({ name, version }));
    }
    await put('frontend-pilot/index.html', '<div id="app"></div>');
    await put('frontend-pilot/src/main.ts', "import { createApp } from 'vue';\nimport { createPinia } from 'pinia';\n");
    await put('frontend-pilot/src/runtime.ts', "import type { InjectionKey } from 'vue';\nexport const runtimeKey: InjectionKey<{ destroy(): void }> = Symbol('fictional-runtime');\nexport function createRuntime() { return { destroy() {} }; }\n");
    await put('frontend-pilot/src/App.vue', '<script setup lang="ts">import { inject } from "vue";import { runtimeKey } from "./runtime.ts";const runtime=inject(runtimeKey);if(!runtime)throw Error("fictional runtime missing");</script><template><div>虚构检查数据<slot /></div></template>');
    await put('frontend-pilot/app/plugins/collection.client.ts', "import { defineNuxtPlugin } from '#app';\nimport { createPinia } from 'pinia';\nimport { createRuntime, runtimeKey } from '../../src/runtime.ts';\nexport default defineNuxtPlugin({ name: 'collection-runtime', setup(nuxtApp) { nuxtApp.vueApp.use(createPinia()); const runtime=nuxtApp.vueApp.runWithContext(()=>createRuntime()); nuxtApp.vueApp.provide(runtimeKey,runtime); nuxtApp.vueApp.onUnmount(()=>runtime.destroy()); } });\n");
    await put('frontend-pilot/app/app.vue', '<script setup lang="ts">import PilotApp from "../src/App.vue";</script><template><PilotApp><NuxtPage /></PilotApp></template>');
    await put('frontend-pilot/app/assets/pilot-entry.css', '/* Synthetic Nuxt client stylesheet; no production assets or side effects. */');
    await put('frontend-pilot/app/pages/index.vue', '<template><div /></template>');
    await put('frontend-pilot/app/pages/recovery.vue', '<template><div /></template>');
    await put('frontend-pilot/nuxt.config.ts', 'export default {};');
    await put('frontend-pilot/tsconfig.json', '{}');
    for (const name of ['app', 'node', 'server', 'shared']) await put(`frontend-pilot/.nuxt/tsconfig.${name}.json`, JSON.stringify({ compilerOptions: {
      strict: true, noUnusedLocals: true, noUnusedParameters: true, allowJs: false,
    } }));
    await put('tsconfig.pilot.json', '{}'); await put('vite.pilot.config.mjs', 'export default {};');
    await put('package-lock.json', JSON.stringify(lock));
  }
  async function savePackage() { await put('package.json', JSON.stringify(packageJson)); }
  await savePackage();
  return { directory, packageJson, lock, put, savePackage };
}

test('unstarted migration is reported honestly and cannot pass a new-feature delivery check', async () => {
  const f = await fixture();
  const report = await checkFrontendStack({ appDirectory: f.directory, runCommand: () => assert.fail('must not run') });
  assert.equal(report.status, 'PILOT_NOT_STARTED');
  assert.equal(report.typecheck, 'NOT_RUN'); assert.equal(report.build, 'NOT_RUN');
  await assert.rejects(inspectFrontendStack({ appDirectory: f.directory, requirePilot: true }), { code: 'PILOT_NOT_STARTED' });
});

test('changing the project framework is detected', async () => {
  const f = await fixture(); f.packageJson.kdlFrontendStack.framework = 'react'; await f.savePackage();
  await assert.rejects(inspectFrontendStack({ appDirectory: f.directory }), { code: 'FRONTEND_STACK_CHANGED' });
});

test('new native-JS business files are rejected while existing legacy JS can remain outside the pilot', async () => {
  const f = await fixture({ pilot: true });
  await f.put('frontend/existing-recorder.js', 'export const fixture = true;');
  assert.equal((await inspectFrontendStack({ appDirectory: f.directory })).status, 'PILOT_CONFIGURED');
  await f.put('frontend-pilot/src/new-page.js', 'export const fixture = true;');
  await assert.rejects(inspectFrontendStack({ appDirectory: f.directory }), { code: 'PILOT_SOURCE_LANGUAGE' });
});

test('a changed Vue major and a missing dependency cannot silently pass', async () => {
  const f = await fixture({ pilot: true });
  await f.put('node_modules/vue/package.json', JSON.stringify({ name: 'vue', version: '2.0.0' }));
  await assert.rejects(inspectFrontendStack({ appDirectory: f.directory }), { code: 'PILOT_DEPENDENCY_VERSION' });
  await f.put('node_modules/vue/package.json', JSON.stringify({ name: 'vue', version: '3.0.0' }));
  delete f.packageJson.devDependencies.pinia; await f.savePackage();
  await assert.rejects(inspectFrontendStack({ appDirectory: f.directory }), { code: 'PILOT_DEPENDENCY_MISSING' });
});

test('entry must connect both Vue and Pinia', async () => {
  const f = await fixture({ pilot: true });
  await f.put('frontend-pilot/app/plugins/collection.client.ts', "import { defineNuxtPlugin } from '#app';\nexport default defineNuxtPlugin(()=>{});\n");
  await assert.rejects(inspectFrontendStack({ appDirectory: f.directory }), { code: 'PILOT_BOOTSTRAP_MISSING' });
});

test('changed installed version or a stale dependency lock prevents delivery', async () => {
  const f = await fixture({ pilot: true });
  f.lock.packages['node_modules/pinia'].version = '1.0.1'; await f.put('package-lock.json', JSON.stringify(f.lock));
  await assert.rejects(inspectFrontendStack({ appDirectory: f.directory }), { code: 'PILOT_VERSION_LOCK_MISMATCH' });
});

test('Vue business scripts must explicitly use TypeScript', async () => {
  const f = await fixture({ pilot: true });
  await f.put('frontend-pilot/src/App.vue', '<script setup>const fixture = true;</script><template><div /></template>');
  await assert.rejects(inspectFrontendStack({ appDirectory: f.directory }), { code: 'PILOT_SOURCE_LANGUAGE' });
  await f.put('frontend-pilot/src/App.vue', '<script setup lang="ts">const fixture: boolean = true;</script><template><div /></template>');
  assert.equal((await inspectFrontendStack({ appDirectory: f.directory })).status, 'PILOT_CONFIGURED');
});

test('configured checks run strict type checking before building, without package downloads', async () => {
  const f = await fixture({ pilot: true }), commands = [];
  const report = await checkFrontendStack({ appDirectory: f.directory, runCommand: (args, cwd) => commands.push({ args, cwd }) });
  assert.equal(report.status, 'FRONTEND_CHECKS_PASSED'); assert.equal(commands.length, 5);
  assert.match(commands[0].args[0], /nuxt/); assert.equal(commands[0].args[1], 'typecheck');
  assert.ok(commands[1].args.includes('--strict')); assert.ok(commands[1].args.includes('--noEmit'));
  assert.match(commands[2].args[0], /nuxt-frontend/);
  assert.match(commands[3].args[0], /vue-tsc/); assert.ok(commands[3].args.includes('--strict'));
  assert.match(commands[4].args[0], /vite/); assert.equal(commands[4].args[1], 'build'); assert.equal(commands[0].cwd, f.directory);
});

test('type-check failure stops the build and does not create a success report', async () => {
  const f = await fixture({ pilot: true }); let calls = 0;
  await assert.rejects(checkFrontendStack({ appDirectory: f.directory, runCommand: () => {
    calls++; throw Object.assign(Error('synthetic type error'), { code: 'SYNTHETIC_TYPE_ERROR' });
  } }), { code: 'SYNTHETIC_TYPE_ERROR' });
  assert.equal(calls, 1);
});

test('Nuxt generated strict settings cannot be disabled behind a successful command', async () => {
  const f = await fixture({ pilot: true });
  await f.put('frontend-pilot/.nuxt/tsconfig.app.json', JSON.stringify({compilerOptions:{strict:false}}));
  let calls = 0;
  await assert.rejects(checkFrontendStack({appDirectory:f.directory,runCommand:()=>{calls++;}}),{code:'NUXT_STRICT_CHECK_DISABLED'});
  assert.equal(calls,1);
});
