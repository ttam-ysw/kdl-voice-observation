import test from 'node:test';
import assert from 'node:assert/strict';
import { sharedRoute, sharedByteRange, dispatchSharedRequest } from '../backend/m028-shared-api.mjs';

test('shared routes use explicit methods, reject traversal/query and never accept actor from URL', () => {
  assert.deepEqual(sharedRoute('/api/online/classes/class-a/materials', 'GET'), { kind: 'list', classId: 'class-a' });
  for (const [suffix, method, kind] of [['', 'GET', 'material'], ['/audio', 'GET', 'audioRead'], ['/audio', 'PUT', 'audio'],
    ['/source', 'PUT', 'source'], ['/transcript', 'PUT', 'transcript'], ['/revisions', 'POST', 'revision']])
    assert.deepEqual(sharedRoute('/api/online/materials/capture-a' + suffix, method), { kind, captureId: 'capture-a' });
  for (const path of ['/api/online/materials/../audio', '/api/online/materials/%2e/audio', '/api/online/materials/id?actor=admin', '/api/online/materials/id/delete'])
    assert.equal(sharedRoute(path, 'GET'), null);
  assert.equal(sharedRoute('/api/online/materials/capture-a/audio', 'DELETE'), null);
});

test('single byte ranges support open/suffix bounds and reject malformed, multiple or unsatisfiable ranges', () => {
  assert.deepEqual(sharedByteRange(undefined, 10), { status: 200, start: 0, end: 9 });
  assert.deepEqual(sharedByteRange('bytes=2-5', 10), { status: 206, start: 2, end: 5 });
  assert.deepEqual(sharedByteRange('bytes=7-', 10), { status: 206, start: 7, end: 9 });
  assert.deepEqual(sharedByteRange('bytes=-4', 10), { status: 206, start: 6, end: 9 });
  assert.deepEqual(sharedByteRange('bytes=3-99', 10), { status: 206, start: 3, end: 9 });
  for (const range of ['bytes=', 'bytes=-', 'bytes=-0', 'bytes=10-', 'bytes=7-2', 'bytes=0-1,5-6', 'items=1-2', 'bytes=999999999999999999999-'])
    assert.equal(sharedByteRange(range, 10).status, 416);
});

test('audio ranges pass authenticated actor to store and return exact bytes/content ranges', () => {
  let actor; const store = { audio(owner, id) { actor = owner; assert.equal(id, 'capture-a'); return { bytes: Buffer.from('0123456789'), mimeType: 'audio/webm', sha256: 'a'.repeat(64) }; } };
  const selected = dispatchSharedRequest(store, { target: '/api/online/materials/capture-a/audio', method: 'GET', actor: 'alice', range: 'bytes=2-5' });
  assert.equal(actor, 'alice'); assert.equal(selected.status, 206); assert.equal(selected.bytes.toString(), '2345');
  assert.equal(selected.headers['Content-Range'], 'bytes 2-5/10'); assert.equal(selected.headers['Cache-Control'], 'private, no-store');
  const invalid = dispatchSharedRequest(store, { target: '/api/online/materials/capture-a/audio', method: 'GET', actor: 'alice', range: 'bytes=12-' });
  assert.equal(invalid.status, 416); assert.equal(invalid.headers['Content-Range'], 'bytes */10'); assert.equal(invalid.bytes.length, 0);
});
