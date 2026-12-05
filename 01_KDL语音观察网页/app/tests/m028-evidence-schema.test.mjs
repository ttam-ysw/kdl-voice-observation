import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { validateUnits, validateSourceRef, makeSourceRef, utf16ToCodePoint, codePointToUtf16, playbackRange, evidenceAvailability } from '../fusion/online-evidence.mjs';
import { exportOnlineMaterials } from '../fusion/online-material-export.mjs';
import { inspectStoredZip } from '../data/zip-archive.mjs';

const text = '⚽️3号传球。3号提醒队友补位。';
const source = { materialId: 'capture-a', version: 2, text, sha256: createHash('sha256').update(text).digest('hex') };
const students = [{ id: 'student-a', name: '虚构甲', number: '3' }, { id: 'student-b', name: '虚构乙', number: '5' }];
const unit = () => ({ id: 'unit-a', subjectIds: ['student-a'], indicatorIds: ['U021'], sourceType: 'observer_description',
  source_refs: [makeSourceRef(source, 2, 7)], audio: null, status: 'candidate' });
const context = (origin = 'model') => ({ source, students, indicatorIds: ['U021', 'U001'], origin, durationMs: 10000 });

test('Unicode quote ranges preserve emoji, roundtrip DOM offsets and reject split surrogate pairs', () => {
  const sample = '😀3号';
  assert.equal(utf16ToCodePoint(sample, 2), 1); assert.equal(codePointToUtf16(sample, 1), 2);
  assert.throws(() => utf16ToCodePoint(sample, 1));
  assert.equal(validateSourceRef(source, unit().source_refs[0]), true);
  const ref = makeSourceRef({ ...source, text: sample }, 0, 1); assert.equal(ref.quote, '😀');
});
test('source version, hash and exact quote are mandatory, with no fuzzy remapping', () => {
  for (const change of [{ raw_revision: 3 }, { text_sha256: 'f'.repeat(64) }, { quote: '改写内容' }, { end: 999 }, { offset_unit: 'utf16' }]) {
    const u = unit(); Object.assign(u.source_refs[0], change); assert.throws(() => validateUnits([u], context()));
  }
});
test('known students and indicators may be many or unresolved; assignment does not bind subjects', () => {
  const u = unit(); u.subjectIds = ['student-b']; u.indicatorIds.push('U001');
  assert.deepEqual(validateUnits([u], context())[0].subjectIds, ['student-b']);
  u.subjectIds = []; u.indicatorIds = []; assert.equal(validateUnits([u], context())[0].subjectIds.length, 0);
  u.subjectIds = ['outside']; assert.throws(() => validateUnits([u], context()));
  u.subjectIds = ['student-a']; u.indicatorIds = ['U999']; assert.throws(() => validateUnits([u], context()));
});
test('model output cannot smuggle evaluation, teacher acceptance or audio timestamps', () => {
  for (const change of [{ score: 99 }, { status: 'human_modified' }, { audio: { startMs: 1, endMs: 100, method: 'manual' } }]) {
    assert.throws(() => validateUnits([{ ...unit(), ...change }], context()));
  }
});
test('human audio alignment stays separate from padded playback and clamps both ends', () => {
  const u = { ...unit(), status: 'human_modified', audio: { startMs: 1000, endMs: 9000, method: 'manual' } };
  validateUnits([u], context('human')); assert.deepEqual(playbackRange(u, 10000), { startMs: 0, endMs: 10000, method: 'manual' });
  assert.equal(u.audio.startMs, 1000); assert.equal(playbackRange(unit(), 10000), null);
  u.audio.endMs = 10001; assert.throws(() => validateUnits([u], context('human'))); assert.equal(playbackRange(u, 10000), null);
});
test('duplicated identity and overlapping references are rejected; empty model result remains valid', () => {
  assert.throws(() => validateUnits([unit(), unit()], context()));
  const u = unit(); u.source_refs.push({ ...u.source_refs[0] }); assert.throws(() => validateUnits([u], context()));
  assert.deepEqual(validateUnits([], context()), []);
});
test('export carries subject/indicator/current history, manual range, and rejects invalid quote as current', async () => {
  const material = { id: source.materialId, classId: 'class-a', authorId: 'author-a', studentIds: ['student-b'], version: 2,
    firstTranscript: { text, textSource: 'manual' }, effectiveText: text, revisions: [], audioReady: false,
    source: { durationMs: 10000, sequence: 1, draftId: 'draft-a', capturedAt: '2026-10-11T00:00:00Z', audio: { sha256: 'f'.repeat(64), byteLength: 10 } } };
  const classroom = { id: 'class-a', title: '虚构课堂', status: 'closed', students, indicatorIds: ['U001'], members: [] };
  const u = { ...unit(), status: 'human_modified', audio: { startMs: 1000, endMs: 9000, method: 'manual' } };
  const batch = { id: 'batch-a', revision: 1, source, origin: 'human', units: [u] };
  const bundle = { materialId: material.id, revision: 1, available: false, status: 'complete', current: batch, history: [batch] };
  const result = await exportOnlineMaterials({ classroom, materials: [material], evidenceBundles: [bundle], includeAudio: true });
  assert.equal(result.snapshot.evidenceBundles[0].current.sourceValid, true);
  assert.equal(result.snapshot.evidenceBundles[0].current.units[0].subjectIds[0], 'student-a');
  const readable = new TextDecoder().decode(inspectStoredZip(result.bytes).find(item => item.name === 'materials.txt').bytes);
  assert.match(readable, /U021/); assert.match(readable, /1000–9000ms/); assert.match(readable, /0–10000ms/);
  const broken = structuredClone(bundle); broken.current.source.text = '改过的文字';
  const next = await exportOnlineMaterials({ classroom, materials: [material], evidenceBundles: [broken] });
  assert.equal(next.snapshot.evidenceBundles[0].current, null); assert.equal(next.snapshot.evidenceWarnings.length > 0, true);
});
test('no bundle, unavailable classification and stale results remain distinct from zero related records', () => {
  const material = { id: 'capture-a', version: 3, firstTranscript: { text } };
  assert.equal(evidenceAvailability([material], []).unknown, 1);
  assert.equal(evidenceAvailability([material], [{ materialId: material.id, available: false, status: 'unavailable' }]).unavailable, 1);
  assert.equal(evidenceAvailability([material], [{ materialId: material.id, available: true, status: 'stale' }]).stale, 1);
});
