import { readFileSync } from 'node:fs';

const punctuation = /[\s，。！？、；：“”‘’（）()《》,.!?;:'"\-]/gu;
export function normalizedCharacters(value) {
  return [...String(value ?? '').normalize('NFKC').toLowerCase().replace(punctuation, '')];
}
export function editDistance(left, right) {
  const a = normalizedCharacters(left), b = normalizedCharacters(right);
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) current[j] = Math.min(
      previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = current;
  }
  return { edits: previous[b.length], referenceCharacters: a.length };
}

export function evaluate(value) {
  if (!value || value.version !== 1 || !Array.isArray(value.samples) || value.samples.length === 0) {
    throw new Error('M022_EVALUATION_INVALID');
  }
  const arms = ['baseline', 'model', 'hotwords'];
  const totals = Object.fromEntries(arms.map(arm => [arm, { edits: 0, referenceCharacters: 0,
    targetHits: 0, targetTotal: 0, successes: 0, failures: 0, latencyMs: 0 }]));
  const samples = value.samples.map((sample) => {
    if (!sample?.id || typeof sample.reference !== 'string' || !Array.isArray(sample.targets)) {
      throw new Error('M022_EVALUATION_INVALID');
    }
    const result = { id: sample.id, arms: {} };
    for (const arm of arms) {
      const run = sample[arm];
      if (!run || !['succeeded', 'failed'].includes(run.status)
        || (run.status === 'succeeded' && (typeof run.text !== 'string' || !Number.isFinite(run.latencyMs)))) {
        throw new Error('M022_EVALUATION_INVALID');
      }
      if (run.status === 'failed') { totals[arm].failures++; result.arms[arm] = { status: 'failed' }; continue; }
      const distance = editDistance(sample.reference, run.text);
      const normalizedText = normalizedCharacters(run.text).join('');
      const hits = sample.targets.filter(target => normalizedText.includes(normalizedCharacters(target).join(''))).length;
      Object.assign(totals[arm], { edits: totals[arm].edits + distance.edits,
        referenceCharacters: totals[arm].referenceCharacters + distance.referenceCharacters,
        targetHits: totals[arm].targetHits + hits, targetTotal: totals[arm].targetTotal + sample.targets.length,
        successes: totals[arm].successes + 1, latencyMs: totals[arm].latencyMs + run.latencyMs });
      result.arms[arm] = { status: 'succeeded', edits: distance.edits,
        referenceCharacters: distance.referenceCharacters, targetHits: hits, targetTotal: sample.targets.length,
        latencyMs: run.latencyMs };
    }
    return result;
  });
  const summary = Object.fromEntries(arms.map((arm) => {
    const t = totals[arm];
    return [arm, { characterErrorRate: t.referenceCharacters ? t.edits / t.referenceCharacters : null,
      targetHitRate: t.targetTotal ? t.targetHits / t.targetTotal : null,
      meanLatencyMs: t.successes ? t.latencyMs / t.successes : null,
      successes: t.successes, failures: t.failures }];
  }));
  const eligible = arms.every(arm => summary[arm].failures === 0 && summary[arm].successes === value.samples.length);
  return { version: 1, sampleCount: value.samples.length, eligible, summary, samples,
    acceptance: eligible && summary.hotwords.targetHitRate > summary.baseline.targetHitRate
      && summary.hotwords.characterErrorRate <= summary.baseline.characterErrorRate };
}

if (process.argv[1] && import.meta.url === new URL(`file:///${process.argv[1].replaceAll('\\', '/')}`).href) {
  const path = process.argv[2];
  if (!path) throw new Error('Usage: node scripts/evaluate-m022-asr.mjs <results.json>');
  process.stdout.write(`${JSON.stringify(evaluate(JSON.parse(readFileSync(path, 'utf8'))), null, 2)}\n`);
}
