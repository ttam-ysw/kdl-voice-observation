import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inspectNuxtRuntimeOwnership } from '../scripts/verify-nuxt-runtime-ownership.mjs';
const override = source => ({ sourceOverrides:new Map([['frontend-pilot/app/app.vue',`<script setup lang="ts">${source}</script><template><main /></template>`]]) });
test('runtime ownership scans actual Nuxt pages/plugins and hashes source without executing application code',async()=>{
  const report=await inspectNuxtRuntimeOwnership();assert.equal(report.status,'NUXT_RUNTIME_SINGLE_OWNER');assert.ok(report.entries.includes('frontend-pilot/app/plugins/collection.client.ts'));assert.ok(report.entries.includes('frontend-pilot/app/pages/recovery.vue'));
  assert.ok(report.edges.some(row=>row.kind==='dynamic'&&row.to==='frontend-pilot/src/services/online-observation-controller.ts'));
  assert.ok(report.files.some(row=>row.path==='recording/media-owner-protocol.mjs'&&row.category==='lockProtocol'));
  for(const file of ['data/browser-write-intent.mjs','data/browser-participant-roster.mjs']) assert.ok(report.files.some(row=>row.path===file&&row.category==='lockProtocol'));
  assert.ok(report.edges.some(row=>row.from==='frontend-pilot/app/plugins/collection.client.ts'&&row.to==='data/browser-participant-roster.mjs'));
  assert.ok(report.edges.some(row=>row.from==='frontend-pilot/src/runtime.ts'&&row.to==='frontend-pilot/src/services/browser-participant-roster.ts'));
  const manifest=Object.fromEntries(report.files.map(row=>[row.path,row.sha256]));assert.equal(report.sha256,createHash('sha256').update(JSON.stringify(manifest)).digest('hex'));assert.equal(report.boundaries.runtimeExecution,'none');
  await inspectNuxtRuntimeOwnership(override('throw Error("This source must never execute");'));
});
test('type-only imports/re-exports and declarations do not pull retired runtime modules into the closure',async()=>{
  const report=await inspectNuxtRuntimeOwnership(override("import type {OldUI} from '../../frontend/online-guidance.js';import {type OldStore} from '../../storage/interview-store.mjs';export type {OldController} from '../../frontend/local-transcription-service.js';"));
  assert.equal(report.files.some(row=>row.path==='frontend/online-guidance.js'||row.path.endsWith('.d.ts')),false);
});
test('static, lazy and re-exported retired owners are all rejected',async()=>{
  for(const source of ["import '../../frontend/online-observation-bridge.js';","const load=()=>import('../../frontend/local-recording-service.js');","export {createOnlineGuidance} from '../../frontend/online-guidance.js';","import old = require('../../frontend/online-guidance.js');","import '../../data/legacy-write-fence.mjs';"])
    await assert.rejects(inspectNuxtRuntimeOwnership(override(source)),{code:'NUXT_RETIRED_RUNTIME_OWNER'});
});
test('an extra Vue root is rejected through a direct import, alias, namespace or computed namespace call',async()=>{
  for(const source of ["import {createApp} from 'vue';createApp({});","import {createApp as mountAnother} from 'vue';mountAnother({});","import * as Framework from 'vue';Framework.createApp({});","import * as Framework from 'vue';Framework['createSSRApp']({});","import * as Framework from 'vue';const saved=Framework.createApp;saved({});","export * as Framework from 'vue';"])
    await assert.rejects(inspectNuxtRuntimeOwnership(override(source)),{code:'NUXT_DUPLICATE_VUE_ROOT'});
});
test('only shared byte verification may be imported from the old material-export module',async()=>{
  await assert.rejects(inspectNuxtRuntimeOwnership(override("import {exportOnlineMaterials} from '../../fusion/online-material-export.mjs';")),{code:'NUXT_RETIRED_RUNTIME_OWNER'});
  const report=await inspectNuxtRuntimeOwnership(override("import {verifyMaterialAudio} from '../../fusion/online-material-export.mjs';"));assert.equal(report.status,'NUXT_RUNTIME_SINGLE_OWNER');
});
test('nonliteral dynamic code, actual declaration imports and unreviewed helper/package dependencies fail closed',async()=>{
  const cases=[["const moduleName='unknown';import(moduleName);",'NUXT_DYNAMIC_RUNTIME_UNRESOLVED'],["new Function('return 1')();",'NUXT_DYNAMIC_RUNTIME_UNRESOLVED'],["import '../src/legacy.d.ts';",'NUXT_RUNTIME_DECLARATION_IMPORTED'],["import '../../frontend/operation-id.js';",'NUXT_RUNTIME_DEPENDENCY_UNREVIEWED'],["import 'node:fs';",'NUXT_RUNTIME_EXTERNAL_UNREVIEWED']];
  for(const [source,code]of cases)await assert.rejects(inspectNuxtRuntimeOwnership(override(source)),{code});
});
