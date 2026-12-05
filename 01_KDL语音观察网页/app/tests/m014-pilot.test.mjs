import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { preparePilot } from '../scripts/start-m014-pilot.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';

const now=Date.parse('2026-09-09T00:00:00Z');
const location=()=>join(mkdtempSync(join(tmpdir(),'m014-pilot-unit-')),'isolated-test-only');
test('pilot requires explicit confirmation and ready configuration before creating any authorization',()=>{
  const directory=location();
  assert.throws(()=>preparePilot({confirmed:false,configuration:{ready:true},directory,now}),/EXPLICIT_CONFIRMATION_REQUIRED/);
  assert.equal(existsSync(directory),false);
  assert.throws(()=>preparePilot({confirmed:true,configuration:{ready:false,code:'CREDENTIALS_NOT_READY'},directory,now}),/CREDENTIALS_NOT_READY/);
  assert.equal(existsSync(directory),false);
});
test('pilot preparation contains only three fictional phrases with bounded budget and expiry',()=>{
  const directory=location(),path=preparePilot({confirmed:true,configuration:{ready:true},directory,now});
  const manifest=JSON.parse(readFileSync(path,'utf8'));
  assert.equal(manifest.maxCalls,3);assert.equal(manifest.maxDurationMs,25000);
  assert.equal(manifest.maxCostCny,.1);assert.equal(manifest.totalBudgetCny,20);
  assert.equal(Date.parse(manifest.expiresAt)-now,3600000);assert.equal(manifest.testPhrases.length,3);
  assert.equal(manifest.scope,'new-fictional-session-only');
  assert.deepEqual(readdirSync(directory),['authorization.json']);
  const quota=openM014Authorization(path,{now:()=>now});assert.equal(quota.remaining(),3);
});
test('repeating pilot preparation or restarting cannot issue a fresh call allowance',()=>{
  const directory=location(),args={confirmed:true,configuration:{ready:true},directory,now},path=preparePilot(args);
  const before=readFileSync(path,'utf8');
  assert.throws(()=>preparePilot(args),/ALREADY_PREPARED_OR_USED/);assert.equal(readFileSync(path,'utf8'),before);
  openM014Authorization(path,{now:()=>now});
  assert.throws(()=>preparePilot(args),/ALREADY_PREPARED_OR_USED/);
  assert.throws(()=>openM014Authorization(path,{now:()=>now}),{code:'EEXIST'});
});
