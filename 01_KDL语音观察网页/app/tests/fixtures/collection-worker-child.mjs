// Synthetic fixture only. Production has no environment-selected fake provider.
import { readFile } from 'node:fs/promises';
import { createSharedDeepSeekClassifier } from '../../backend/m028-deepseek-classifier.mjs';
import { createDeepSeekAdvisor } from '../../backend/m028-deepseek-advisor.mjs';
import { makeSourceRef } from '../../fusion/online-evidence.mjs';

const settings = JSON.parse(await readFile(process.argv[2], 'utf8'));
const { startCollectionWorker } = await import(settings.workerEntry ?? new URL('../../scripts/start-collection-worker.mjs', import.meta.url).href);
let result, sequence = 0;
const pending = new Map();
const send = value => process.send?.(value);
process.on('message', message => {
  if (message.type === 'release') { for (const done of pending.values()) done(); pending.clear(); }
  if (message.type === 'stop') void result.stop({ timeoutMs: message.timeoutMs ?? 2000 }).then(value => send({ type: 'stop-result', ...value }));
});
try {
  result = await startCollectionWorker(settings.env, { pollMs: 20,
    onState: state => send({ type: 'state', state }), onError: error => send({ type: 'control-error', code: error.code ?? error.message }),
    runtimeOptions: {
      createClassifier: options => { send({ type: 'provider-created', provider: 'classifier' }); return createSharedDeepSeekClassifier({ ...options, fetcher }); },
      createAdvisor: options => { send({ type: 'provider-created', provider: 'advisor' }); return createDeepSeekAdvisor({ ...options, fetcher }); },
    } });
  send({ type: 'ready', pid: process.pid, instanceId: result.instanceId });
  await result.settled(); send({ type: 'settled' }); process.disconnect();
} catch (error) { send({ type: 'failed', code: error.code ?? error.message }); process.exitCode = 1; process.disconnect(); }

async function fetcher(url, options) {
  if (url !== 'https://api.deepseek.com/chat/completions') throw Error('UNEXPECTED_FAKE_URL');
  const body = JSON.parse(options.body), input = JSON.parse(body.messages[1].content), id = ++sequence;
  send({ type: 'sent', id, task: input.task, source: input.source?.materialId ?? input.turns?.[0]?.source.materialId ?? null, pid: process.pid });
  if (settings.mode === 'hold') await new Promise(done => pending.set(id, done));
  if (settings.mode === 'unknown') throw Error('FICTIONAL_LOST_PROVIDER_RESPONSE');
  let answer;
  if (input.task === 'classify_evidence_only') answer = { units: [] };
  else if (input.task === 'interview_followup') answer = { question: '刚才那一次发生了什么？', condition: '愿意继续交流时',
    subjectIds: input.scope.subjectIds.slice(0, 1), indicatorIds: input.scope.indicatorIds.slice(0, 1),
    source_refs: [makeSourceRef(input.turns[0].source, 0, [...input.turns[0].source.text].length)] };
  else { const candidate = input.candidates[0]; answer = { question: '下一次自然出现练习机会时看到了什么？', condition: candidate.condition ?? '',
    subjectIds: candidate.subjectIds, indicatorIds: candidate.indicatorIds, source_refs: input.context.source_refs.slice(0, 1) }; }
  return new Response(JSON.stringify({ model: 'deepseek-flash', usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 },
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }] }));
}
