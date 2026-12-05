import test from 'node:test';
import assert from 'node:assert/strict';
import { editDistance, evaluate } from '../../scripts/evaluate-m022-asr.mjs';

test('character errors ignore punctuation and retain Chinese term differences', () => {
  assert.deepEqual(editDistance('全体验，蓝三传球。', '全体验蓝三传球'), { edits: 0, referenceCharacters: 7 });
  assert.equal(editDistance('全比赛', '全比塞').edits, 1);
});

test('three-arm report only accepts a measured hotword improvement without CER regression', () => {
  const report = evaluate({ version: 1, samples: [{ id: 'fictional-1', reference: '全体验中采用学练赛评',
    targets: ['全体验', '学练赛评'],
    baseline: { status: 'succeeded', text: '全体燕中采用学练赛平', latencyMs: 100 },
    model: { status: 'succeeded', text: '全体验中采用学练赛平', latencyMs: 110 },
    hotwords: { status: 'succeeded', text: '全体验中采用学练赛评', latencyMs: 120 } }] });
  assert.equal(report.acceptance, true);
  assert.equal(report.summary.baseline.targetHitRate, 0);
  assert.equal(report.summary.hotwords.targetHitRate, 1);
  assert.equal(report.summary.hotwords.characterErrorRate, 0);
});

test('failed or incomplete arms cannot claim accuracy improvement', () => {
  const report = evaluate({ version: 1, samples: [{ id: 'fictional-2', reference: 'KDL', targets: ['KDL'],
    baseline: { status: 'succeeded', text: 'KDL', latencyMs: 10 },
    model: { status: 'failed' }, hotwords: { status: 'succeeded', text: 'KDL', latencyMs: 11 } }] });
  assert.equal(report.eligible, false);
  assert.equal(report.acceptance, false);
});
