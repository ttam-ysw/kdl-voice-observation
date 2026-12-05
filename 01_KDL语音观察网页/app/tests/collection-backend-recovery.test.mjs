import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectionFixture, digest } from './helpers/collection-fixture.mjs';
import { createCollectionSnapshot, restoreCollectionSnapshot, verifyCollectionSnapshot } from '../backend/collection-recovery.mjs';
import { runCollectionRecovery } from '../scripts/collection-recovery.mjs';
import { materials } from '../frontend-pilot/src/contracts.ts';
import { changeMember } from '../backend/m025-members.mjs';
import { execFileSync } from 'node:child_process';

const target = label => join(mkdtempSync(join(tmpdir(), 'kdl-recovery-fictional-')), label);
const rejects = (fn, code) => assert.throws(fn, error => error.code === 'COLLECTION_RECOVERY_' + code);
async function closedFixture(t) {
  const f = await collectionFixture(t), c = await f.seed(), source = await f.source(c);
  const path = '/api/online/materials/' + source.captureId;
  assert.equal((await f.raw('alice', path + '/audio', { method: 'PUT', bytes: source.audio, contentType: source.type })).status, 200);
  const original = { text: '虚构恢复演练的首次文字。', textSource: 'manual' };
  assert.equal((await f.raw('alice', path + '/transcript', { method: 'PUT', json: original })).status, 200);
  const interview = await f.interview(c);
  assert.equal((await f.raw('alice', interview.path, { method: 'PUT', bytes: interview.audio, contentType: interview.chunk.mimeType })).status, 200);
  assert.equal((await interview.send('addManualTurn', { turnId: 'turn-a', text: '虚构访谈首次文字', speakerLabel: 'speaker-a',
    chunkIds: ['chunk-a'], audio: null })).status, 200);
  const state = { classId: c.id, captureId: source.captureId, operationId: 'recovery-stale-safe',
    expectedRevision: f.online.workspace('bob').revision, command: 'claimStudents', payload: { classId: c.id, studentIds: [c.students[1].id] } };
  assert.equal((await f.raw('bob', '/api/online/commands', { method: 'POST', json: {
    operationId: state.operationId, expectedRevision: state.expectedRevision, command: state.command, payload: state.payload } })).status, 200);
  changeMember(f.directory, 'revoke', 'outsider');
  await f.stop(); return { f, c, source, interview, original, state };
}

test('closed collection snapshot restores accounts, original media, first text and receipts into fresh HTTPS runtime', async t => {
  const { f, c, source, interview, original, state } = await closedFixture(t);
  const snapshot = target('snapshot'), restored = target('restored');
  const saved = createCollectionSnapshot({ stateDirectory: f.directory, targetDirectory: snapshot, closed: true });
  assert.equal(saved.verified, true); assert.equal(saved.fileCount, 4);
  assert.deepEqual(verifyCollectionSnapshot(snapshot), saved);
  const cli = JSON.parse(execFileSync(process.execPath, ['scripts/collection-recovery.mjs', 'restore',
    '--snapshot', snapshot, '--target', restored], { encoding: 'utf8', windowsHide: true }));
  assert.equal(cli.restored, true); assert.equal(cli.manifestSha256, saved.manifestSha256);
  const reopened = await collectionFixture(t, { directory: restored, accounts: f.accounts });
  for (const actor of ['alice', 'bob', 'admin']) await reopened.connect(actor);
  const list = await reopened.clients.get('alice').api.request('/api/online/classes/' + c.id + '/materials');
  assert.deepEqual(materials(list, c.id)[0].firstTranscript, original);
  assert.equal(digest((await reopened.raw('alice', '/api/online/materials/' + source.captureId + '/audio')).bytes), digest(source.audio));
  assert.equal(digest((await reopened.raw('bob', interview.path)).bytes), digest(interview.audio));
  const restoredInterview = reopened.interviews.interview('alice', c.id, 'interview-a');
  assert.equal(restoredInterview.turns[0].manualOriginal.text, '虚构访谈首次文字');
  assert.equal(restoredInterview.turns[0].firstFinal, null);
  const revision = reopened.online.workspace('bob').revision;
  const replay = await reopened.raw('bob', '/api/online/commands', { method: 'POST', json: {
    operationId: state.operationId, expectedRevision: state.expectedRevision, command: state.command, payload: state.payload } });
  assert.equal(replay.status, 200); assert.equal(reopened.online.workspace('bob').revision, revision);
  assert.equal((await reopened.raw(null, '/m025-connect', { method: 'POST', json: { token: f.accounts.outsider.token } })).status, 401);
});

test('snapshot refuses live WAL state and requires explicit closed-state confirmation', async t => {
  const f = await collectionFixture(t); await f.seed();
  const destination = target('live-rejected');
  rejects(() => createCollectionSnapshot({ stateDirectory: f.directory, targetDirectory: destination }), 'CLOSED_STATE_CONFIRMATION_REQUIRED');
  rejects(() => createCollectionSnapshot({ stateDirectory: f.directory, targetDirectory: destination, closed: true }), 'STATE_NOT_QUIESCENT');
  assert.equal(existsSync(destination), false);
});

test('restore refuses existing targets and corrupted snapshots before creating a destination', async t => {
  const { f } = await closedFixture(t), snapshot = target('snapshot');
  createCollectionSnapshot({ stateDirectory: f.directory, targetDirectory: snapshot, closed: true });
  const existing = target('occupied'); mkdirSync(existing); writeFileSync(join(existing, 'keep.txt'), 'keep');
  rejects(() => restoreCollectionSnapshot({ snapshotDirectory: snapshot, targetDirectory: existing }), 'TARGET_EXISTS');
  assert.equal(readFileSync(join(existing, 'keep.txt'), 'utf8'), 'keep');
  const bytes = readFileSync(join(snapshot, 'shared-materials.sqlite')); bytes[0] ^= 0xff;
  writeFileSync(join(snapshot, 'shared-materials.sqlite'), bytes);
  const untouched = target('not-created');
  rejects(() => restoreCollectionSnapshot({ snapshotDirectory: snapshot, targetDirectory: untouched }), 'HASH_MISMATCH');
  assert.equal(existsSync(untouched), false);
});

test('manifest paths cannot escape recovery scope; linked targets and repository destinations are refused', async t => {
  const { f } = await closedFixture(t), snapshot = target('snapshot');
  createCollectionSnapshot({ stateDirectory: f.directory, targetDirectory: snapshot, closed: true });
  const manifestPath = join(snapshot, 'collection-snapshot.json'), original = readFileSync(manifestPath, 'utf8');
  const manifest = JSON.parse(original); manifest.files[0].name = '../outside.json'; writeFileSync(manifestPath, JSON.stringify(manifest));
  rejects(() => verifyCollectionSnapshot(snapshot), 'MANIFEST_INVALID');
  writeFileSync(manifestPath, original);
  const parent = mkdtempSync(join(tmpdir(), 'kdl-recovery-link-')), linked = join(parent, 'link');
  symlinkSync(f.directory, linked, process.platform === 'win32' ? 'junction' : 'dir');
  rejects(() => createCollectionSnapshot({ stateDirectory: linked, targetDirectory: target('linked'), closed: true }), 'LINK_OR_NON_DIRECTORY');
  rejects(() => restoreCollectionSnapshot({ snapshotDirectory: snapshot, targetDirectory: process.cwd() }), 'PRIVATE_DIRECTORY_REQUIRED');
  rejects(() => runCollectionRecovery(['snapshot', '--state-dir', f.directory, '--state-dir', f.directory]), 'ARGUMENT_INVALID');
});
