import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openSharedMaterialStore } from '../backend/m028-shared-store.mjs';

// Frozen source from before this store's type migration. Resolve only its two
// relative imports against the present, separately reviewed dependencies; this
// is a store compatibility comparison, not an entire historical deployment.
const baselineSha256 = 'dfc4089b5751eb69cec173e4cb1d5328b6faba74556e154416e827c9ade35fad';
const baselineSource = process.env.KDL_SHARED_PRE_TYPES_SOURCE;
const baselineRequired = { skip: !baselineSource && 'Set KDL_SHARED_PRE_TYPES_SOURCE to the verified pre-migration source snapshot.' };
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function baselineFactory() {
  const bytes = readFileSync(baselineSource);
  assert.equal(digest(bytes), baselineSha256, 'Use the immutable pre-migration shared store source.');
  let source = bytes.toString('utf8');
  for (const path of ['./asr/contract.mjs', './m028-shared-api.mjs']) {
    const relativeImport = `'${path}'`;
    assert.equal(source.split(relativeImport).length, 2, 'Only the existing relative import may be resolved.');
    source = source.replace(relativeImport, JSON.stringify(new URL('../backend/' + path.slice(2), import.meta.url).href));
  }
  return (await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))).openSharedMaterialStore;
}

function persisted(directory) {
  const database = new DatabaseSync(join(directory, 'shared-materials.sqlite'), { readOnly: true });
  try {
    return {
      tables: database.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all(),
      materials: database.prepare('SELECT * FROM shared_materials ORDER BY capture_id').all(),
      receipts: database.prepare('SELECT * FROM shared_revision_receipts ORDER BY capture_id,actor,operation_id').all(),
    };
  } finally { database.close(); }
}

function project(store, fixture) {
  return {
    list: store.list('bob', fixture.classId),
    materials: fixture.sources.map(({ id }) => store.material('bob', id)),
    audio: store.audio('bob', fixture.sources[2].id),
  };
}

async function fixture(t) {
  const originalFactory = await baselineFactory();
  const originalDirectory = mkdtempSync(join(tmpdir(), 'kdl-shared-before-types-'));
  const clock = { value: Date.parse('2026-10-15T01:00:00Z') }, classId = 'fictional-compatibility-class';
  const reportedAt = new Date(clock.value).toISOString();
  const sources = ['pending', 'text-only', 'complete'].map((name, index) => {
    const audio = Buffer.from(`fictional-original-audio-${name}`);
    return {
      id: `fictional-capture-${name}`, audio,
      input: { classId, deviceId: 'fictional-phone', source: {
        localSessionId: 'fictional-local-session', draftId: `fictional-draft-${name}`,
        attemptId: `fictional-attempt-${name}`, finalizeId: `fictional-finalize-${name}`,
        sequence: index + 1, capturedAt: new Date(clock.value + index * 1000).toISOString(), durationMs: 1550,
        audio: { sha256: digest(audio), byteLength: audio.length, mimeType: 'audio/webm;codecs=opus' },
      } },
    };
  });
  const observation = state => ({ state, startedAt: null, completedAt: null, intervals: [], localSessionId: 'fictional-local-session' });
  const classMembers = [
    { memberId: 'alice', joinedAt: reportedAt, stage: 'P4', observation: observation('observing'),
      reportedState: { deviceId: 'fictional-phone', reportedAt, recording: false, pendingUploads: 2, pendingProcessing: 0 } },
    { memberId: 'bob', joinedAt: reportedAt, stage: 'P0', observation: observation('observing'), reportedState: null },
  ];
  const leases = sources.map(({ id }, index) => ({
    captureId: id, memberId: 'alice', deviceId: 'fictional-phone', studentIds: ['fictional-student'],
    active: false, startedAt: reportedAt, finishedAt: reportedAt,
    // A lease saved before phase tracking deliberately has no stage field.
    ...(index === 0 ? {} : { stageAtCapture: index === 1 ? 'P3' : 'P4' }),
  }));
  leases.push({ captureId: 'fictional-active-capture', memberId: 'bob', deviceId: 'fictional-other-phone',
    studentIds: ['fictional-other-student'], active: true, startedAt: reportedAt, stageAtCapture: 'P0' });
  const onlineClassrooms = {
    materialContext(actor, id) {
      assert.equal(id, classId); assert.ok(['alice', 'bob', 'admin'].includes(actor));
      return structuredClone({ actor: { id: actor, displayName: actor, role: actor === 'admin' ? 'admin' : 'observer' },
        status: 'closing', members: classMembers, captureLeases: leases });
    },
  };
  const stores = new Set();
  const open = (factory, directory) => {
    const store = factory({ directory, onlineClassrooms, now: () => clock.value }); stores.add(store); return store;
  };
  const close = store => { store.close(); stores.delete(store); };
  t.after(() => { for (const store of stores) store.close(); });
  const original = open(originalFactory, originalDirectory);
  for (const { id, input } of sources) original.registerSource('alice', id, input);
  const textOnlyTranscript = { text: '虚构学生甲跑向空位。', textSource: 'manual', recordId: 'fictional-first-record', recordedAt: reportedAt };
  const completeTranscript = { text: '虚构学生甲把球传给同伴。', textSource: 'asr' };
  original.putTranscript('alice', sources[1].id, textOnlyTranscript);
  original.putAudio('alice', sources[2].id, sources[2].audio, sources[2].input.source.audio.mimeType);
  original.putTranscript('alice', sources[2].id, completeTranscript);
  const originalRevision = { operationId: 'fictional-prior-revision', expectedVersion: 2,
    text: '虚构学生甲向同伴传球。', reason: '虚构表达修订' };
  original.revise('alice', sources[2].id, originalRevision);
  const details = { classId, sources };
  const before = project(original, details);
  close(original);
  const beforePersisted = persisted(originalDirectory);
  const modernDirectory = mkdtempSync(join(tmpdir(), 'kdl-shared-after-types-'));
  copyFileSync(join(originalDirectory, 'shared-materials.sqlite'), join(modernDirectory, 'shared-materials.sqlite'));
  return { ...details, originalFactory, originalDirectory, modernDirectory, clock, open, close, before, beforePersisted,
    textOnlyTranscript, completeTranscript, originalRevision };
}

test('pre-migration shared SQLite retains mixed pending sources, original audio, first text and receipts without rewriting', baselineRequired, async t => {
  const f = await fixture(t);
  const originalBytes = digest(readFileSync(join(f.originalDirectory, 'shared-materials.sqlite')));
  const store = f.open(openSharedMaterialStore, f.modernDirectory);
  assert.deepEqual(project(store, f), f.before);
  assert.deepEqual(persisted(f.modernDirectory), f.beforePersisted);
  const list = store.list('bob', f.classId);
  assert.equal(list.materials[0].stageAtCapture, null);
  assert.equal(list.materials[0].firstTranscript, null);
  assert.equal(list.materials[0].effectiveText, null);
  assert.deepEqual(list.state.members.map(({ recording, pendingUploads, pendingProcessing }) => ({ recording, pendingUploads, pendingProcessing })), [
    { recording: false, pendingUploads: 2, pendingProcessing: 0 },
    { recording: true, pendingUploads: null, pendingProcessing: null },
  ]);
  assert.deepEqual([list.state.missingAudio, list.state.missingTranscript], [2, 1]);
  assert.throws(() => store.audio('bob', f.sources[0].id), error => error.code === 'ONLINE_MATERIAL_NOT_READY');
  assert.equal(digest(store.audio('bob', f.sources[2].id).bytes), f.sources[2].input.source.audio.sha256);
  assert.deepEqual(store.revise('alice', f.sources[2].id, f.originalRevision), f.before.materials[2]);
  assert.deepEqual(persisted(f.modernDirectory), f.beforePersisted, 'Prior revision receipt replay must not write metadata or receipt rows.');
  f.close(store);
  assert.deepEqual(persisted(f.modernDirectory), f.beforePersisted);
  assert.equal(digest(readFileSync(join(f.originalDirectory, 'shared-materials.sqlite'))), originalBytes);
});

test('pre-migration shared sources continue uploads and revisions with identical immutable originals, latest receipt replays and stale presence', baselineRequired, async t => {
  const f = await fixture(t);
  const original = f.open(f.originalFactory, f.originalDirectory);
  const modern = f.open(openSharedMaterialStore, f.modernDirectory);
  const pendingTranscript = { text: '虚构学生甲接球后转身。', textSource: 'asr' };
  const oldRevisionIds = new Set(f.before.materials.flatMap(material => material.revisions.map(revision => revision.id)));
  const normalizeMaterial = material => ({ ...material, revisions: material.revisions.map(revision =>
    oldRevisionIds.has(revision.id) ? revision : { ...revision, id: '<new revision id>' }) });
  const compare = action => assert.deepEqual(normalizeMaterial(action(modern)), normalizeMaterial(action(original)));
  for (const source of f.sources.slice(0, 2)) {
    compare(store => store.registerSource('alice', source.id, source.input));
    compare(store => store.putAudio('alice', source.id, source.audio, source.input.source.audio.mimeType));
  }
  compare(store => store.putTranscript('alice', f.sources[0].id, pendingTranscript));
  compare(store => store.putTranscript('alice', f.sources[1].id, f.textOnlyTranscript));
  f.clock.value += 10_000;
  const revisions = [
    { operationId: 'fictional-new-pending-revision', expectedVersion: 2, text: '虚构学生甲接球后转向同伴。' },
    { operationId: 'fictional-new-manual-revision', expectedVersion: 2, text: '虚构学生甲跑向队友留下的空位。', reason: '虚构补充' },
    { operationId: 'fictional-new-complete-revision', expectedVersion: 3, text: '虚构学生甲把球传给前方同伴。' },
  ];
  f.sources.forEach((source, index) => compare(store => store.revise(index === 1 ? 'admin' : 'alice', source.id, revisions[index])));
  const beforeReplay = persisted(f.modernDirectory);
  const replay = modern.revise('alice', f.sources[2].id, f.originalRevision);
  assert.equal(replay.version, 4, 'Shared receipt replay returns the latest material, not the old version snapshot.');
  assert.equal(replay.revisions.length, 2);
  assert.deepEqual(normalizeMaterial(replay), normalizeMaterial(original.revise('alice', f.sources[2].id, f.originalRevision)));
  assert.deepEqual(persisted(f.modernDirectory), beforeReplay);
  for (const store of [original, modern]) {
    assert.throws(() => store.revise('alice', f.sources[2].id, { ...f.originalRevision, text: '不同的重复修订' }), error => error.code === 'ONLINE_MATERIAL_CONFLICT');
    assert.throws(() => store.putTranscript('alice', f.sources[2].id, { ...f.completeTranscript, text: '改写首次文字' }), error => error.code === 'ONLINE_MATERIAL_CONFLICT');
    assert.deepEqual(store.material('bob', f.sources[0].id).firstTranscript, pendingTranscript);
    assert.deepEqual(store.material('bob', f.sources[1].id).firstTranscript, f.textOnlyTranscript);
    assert.deepEqual(store.material('bob', f.sources[2].id).firstTranscript, f.completeTranscript);
    for (const source of f.sources) assert.equal(digest(store.audio('bob', source.id).bytes), source.input.source.audio.sha256);
  }
  f.clock.value += 60_001;
  const oldList = original.list('bob', f.classId), newList = modern.list('bob', f.classId);
  assert.deepEqual({ ...newList, materials: newList.materials.map(normalizeMaterial) }, { ...oldList, materials: oldList.materials.map(normalizeMaterial) });
  assert.equal(newList.state.members[0].recording, null);
  assert.equal(newList.state.members[0].pendingUploads, null);
  assert.equal(newList.state.members[0].pendingProcessing, null);
  assert.equal(newList.state.members[1].recording, true, 'An active server lease remains true after client presence becomes stale.');
  assert.deepEqual([newList.state.missingAudio, newList.state.missingTranscript], [0, 0]);
  assert.equal(newList.state.incomplete, true);
  const oldStored = persisted(f.originalDirectory), newStored = persisted(f.modernDirectory);
  const normalizeStored = stored => ({ ...stored, materials: stored.materials.map(row => ({ ...row,
    metadata: normalizeMaterial(JSON.parse(row.metadata)) })) });
  assert.deepEqual(normalizeStored(newStored), normalizeStored(oldStored));
});
