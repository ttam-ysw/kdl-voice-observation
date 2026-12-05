import test from 'node:test';
import assert from 'node:assert/strict';
import { evidenceRoute, dispatchEvidenceRequest } from '../backend/m028-evidence-api.mjs';

test('evidence routes allow only member-scoped reads and explicit versioned writes', () => {
  assert.deepEqual(evidenceRoute('/api/online/classes/class-a/evidence', 'GET'), { kind: 'list', classId: 'class-a' });
  assert.deepEqual(evidenceRoute('/api/online/materials/capture-a/evidence', 'GET'), { kind: 'read', materialId: 'capture-a' });
  assert.deepEqual(evidenceRoute('/api/online/materials/capture-a/evidence-revisions', 'POST'), { kind: 'revise', materialId: 'capture-a' });
  assert.deepEqual(evidenceRoute('/api/online/materials/capture-a/classification', 'POST'), { kind: 'classify', materialId: 'capture-a' });
  for (const target of ['/api/online/materials/../evidence', '/api/online/materials/%2e/evidence', '/api/online/materials/id/evidence?actor=admin'])
    assert.equal(evidenceRoute(target, 'GET'), null);
  assert.equal(evidenceRoute('/api/online/materials/id/evidence', 'PUT'), null);
});

test('dispatcher uses authenticated actor and never accepts caller-provided results as model work', () => {
  const calls = [], store = {
    read(...args) { calls.push(['read', ...args]); return {}; }, list(...args) { calls.push(['list', ...args]); return {}; },
    revise(...args) { calls.push(['revise', ...args]); return {}; }, classify(...args) { calls.push(['classify', ...args]); return {}; },
  };
  dispatchEvidenceRequest(store, { target: '/api/online/materials/id/classification', method: 'POST', actor: 'alice', input: { actor: 'admin', result: 'fake' } });
  assert.deepEqual(calls[0], ['classify', 'alice', 'id', { actor: 'admin', result: 'fake' }]);
  dispatchEvidenceRequest(store, { target: '/api/online/classes/class-a/evidence', method: 'GET', actor: 'bob' });
  assert.deepEqual(calls[1], ['list', 'bob', 'class-a']);
});
