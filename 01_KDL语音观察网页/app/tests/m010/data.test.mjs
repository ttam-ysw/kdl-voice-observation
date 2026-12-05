import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DataError } from '../../data/value.mjs';
import { checkSnapshot } from '../../data/contract.mjs';
import { schemaErrors } from '../../../tests/m006/schema-check.mjs';
import { validateLocalInvariants, validateSnapshotTransition } from '../../../tests/m006/invariants.mjs';
import { scenarios } from './scenarios.mjs';
import { createHash } from 'node:crypto';
import validateGenerated from '../../data/generated/schema.mjs';

// Only a test adapter. Persistence evidence comes from Chrome, not this Map.
function memoryStore() {
  const envelopes = new Map(), binary = new Map();
  return {
    async read(sid) { return { envelope: structuredClone(envelopes.get(sid) ?? null), blobs: new Map([...binary].filter(([,r]) => r.sessionId === sid).map(([k,r]) => [k,structuredClone(r)])) }; },
    async commit(sid, version, next, additions = []) {
      const prev = envelopes.get(sid); if ((prev?.version ?? 0) !== version) return false;
      checkSnapshot(next.snapshot, prev?.snapshot);
      assert.deepEqual(schemaErrors('observation-local', next.snapshot), []);
      assert.deepEqual(validateLocalInvariants(next.snapshot), []);
      if (prev) assert.deepEqual(validateSnapshotTransition(prev.snapshot, next.snapshot), []);
      const keys = new Set(binary.keys());
      for (const row of additions) { if (keys.has(row.key)) throw new DataError('STORAGE_REQUEST_FAILED'); keys.add(row.key); }
      envelopes.set(sid, structuredClone(next)); for (const row of additions) binary.set(row.key, structuredClone(row)); return true;
    }
  };
}
for (const scenario of scenarios) test(scenario.name, async () => scenario.run(memoryStore()));
test('生成的浏览器Schema与M006虚构样例结果一致', async () => {
  const { readdir } = await import('node:fs/promises');
  const directory = new URL('../../../tests/m006/fixtures/', import.meta.url);
  for (const name of await readdir(directory)) {
    if (!name.endsWith('.local.json')) continue;
    const value = JSON.parse(await readFile(new URL(name, directory), 'utf8'));
    const originalErrors = [...schemaErrors('observation-local', value), ...validateLocalInvariants(value)];
    let passed = true; try { checkSnapshot(value); } catch { passed = false; }
    assert.equal(passed, originalErrors.length === 0, name);
  }
});
test('生成校验器来源指纹与M006原文件一致', async () => {
  const source = JSON.parse(await readFile(new URL('../../data/generated/sources.json',import.meta.url),'utf8'));
  for(const [key,file] of [['schemaSha256','../../../schemas/observation-local.schema.json'],['invariantsSha256','../../../tests/m006/invariants.mjs']]) {
    assert.equal(createHash('sha256').update(await readFile(new URL(file,import.meta.url))).digest('hex'),source[key]);
  }
});
test('日期格式与M006完全一致，包括无效日期、时区与闰秒', async () => {
  const value=JSON.parse(await readFile(new URL('../../../tests/m006/fixtures/confirmed.local.json',import.meta.url),'utf8'));
  for(const t of ['2024-02-29T23:59:59Z','2025-02-29T01:00:00Z','2026-13-01T00:00:00Z','2026-09-06T24:00:00Z','2026-09-06T00:00:00+08:00','2026-09-06T00:00:00','2016-12-31T23:59:60Z','2026-09-06 00:00:00Z']) {
    const changed=structuredClone(value);changed.session.updatedAt=t;
    assert.equal(validateGenerated(changed),schemaErrors('observation-local',changed).length===0,t);
  }
});
