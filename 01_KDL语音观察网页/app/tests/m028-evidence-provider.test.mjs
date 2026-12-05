import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createSharedDeepSeekClassifier, parseSharedClassification, sharedClassificationMessages, loadSharedClassificationRules } from '../backend/m028-deepseek-classifier.mjs';
const text = '😀3号传球给5号，然后提醒队友补位。';
const source = { materialId: 'capture-a', version: 2, text, sha256: createHash('sha256').update(text).digest('hex') };
const classroom = { id: 'class-a', students: [{ id: 'student-a', name: '虚构甲', number: '3' }, { id: 'student-b', name: '虚构乙', number: '5' }] };
const material = { id: 'capture-a', version: 2, audioReady: true, firstTranscript: { text }, effectiveText: text };
const input = { source, classroom, material, jobId: 'job-a' };
const answer = () => ({ units: [{ quote: '提醒队友补位', subjectIds: ['student-a'], indicatorIds: ['U021'] }] });
function fixture({ response, budgetChange, settleFails = false } = {}) {
  const calls = [], settlements = [], reservations = [];
  const budget = { async reserve(request) { reservations.push(request); return { allowed: true, replay: false, reservationId: 'reserve-a', jobId: request.jobId, requestHash: request.requestHash, ...budgetChange }; },
    async settle(request) { settlements.push(request); if (settleFails) throw Error('private accounting detail'); } };
  const classifier = createSharedDeepSeekClassifier({ apiKey: 'fictional-key', model: 'deepseek-flash', budget,
    fetcher: async (url, options) => { calls.push({ url, options }); if (response) return response(); return new Response(JSON.stringify({ model: 'deepseek-flash', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer()) } }], usage: { prompt_tokens: 12, completion_tokens: 10, total_tokens: 22 } })); } });
  return { classifier, calls, reservations, settlements };
}
test('pinned 35-rule snapshot matches public catalog and retains full classification definitions', () => {
  const rules = loadSharedClassificationRules(); assert.equal(rules.indicators.length, 35); assert.equal(rules.version, '0.4.0');
  assert.ok(rules.indicators.every(rule => rule.anchor && rule.boundary));
  const messages = sharedClassificationMessages({ source, classroom });
  const data = JSON.parse(messages[1].content); assert.equal(data.students[0].number, '3'); assert.equal(data.students[0].name, '虚构甲');
  assert.equal(data.indicators.length, 35); assert.match(messages[0].content, /不得输出评分/);
});
test('no budget bridge or model configuration means no outbound model request', async () => {
  let sent = 0; const classifier = createSharedDeepSeekClassifier({ apiKey: 'fictional-key', model: 'deepseek-flash', fetcher: () => sent++ });
  assert.equal(classifier.available, false); await assert.rejects(classifier.classify(input), /NOT_CONFIGURED/); assert.equal(sent, 0);
});
test('atomic budget permit binds exact request, parser creates source refs with code point offsets', async () => {
  const f = fixture(), result = await f.classifier.classify(input);
  assert.equal(f.calls.length, 1); assert.equal(f.reservations.length, 1); assert.equal(f.settlements.length, 1);
  const request = JSON.parse(f.calls[0].options.body); assert.equal(request.response_format.type, 'json_object'); assert.equal(request.model, 'deepseek-flash');
  assert.deepEqual(request.thinking, { type: 'disabled' });
  assert.equal(f.reservations[0].requestBody, f.calls[0].options.body);
  assert.equal(result.units[0].source_refs[0].quote, '提醒队友补位');
  assert.equal([...text].slice(result.units[0].source_refs[0].start, result.units[0].source_refs[0].end).join(''), '提醒队友补位');
  assert.equal(result.units[0].audio, null); assert.equal(result.units[0].status, 'candidate'); assert.equal(f.settlements[0].outcome, 'responded');
});
test('denied, replayed or mismatched reservations never send requests', async () => {
  for (const budgetChange of [{ allowed: false }, { replay: true }, { jobId: 'other-job' }, { requestHash: 'different' }]) {
    const f = fixture({ budgetChange });
    await assert.rejects(f.classifier.classify(input), error => budgetChange.allowed === false
      ? error.code === 'CLASSIFICATION_BUDGET_DENIED' && !error.outcomeUnknown
      : error.code === 'CLASSIFICATION_ACCOUNTING_UNKNOWN' && error.outcomeUnknown);
    assert.equal(f.calls.length, 0);
  }
});
test('source mismatch fails before reserving allowance', async () => {
  const f = fixture(); await assert.rejects(f.classifier.classify({ ...input, source: { ...source, text: '篡改' } }), /SOURCE_INVALID/);
  assert.equal(f.reservations.length, 0); assert.equal(f.calls.length, 0);
});

test('uncertain reservation never sends or exposes private accounting errors', async () => {
  let sent = 0;
  const classifier = createSharedDeepSeekClassifier({ apiKey: 'fictional-key', model: 'deepseek-flash',
    budget: { reserve: async () => { throw Error('private accounting details'); }, settle: async () => {} },
    fetcher: () => sent++ });
  await assert.rejects(classifier.classify(input), error => error.code === 'CLASSIFICATION_ACCOUNTING_UNKNOWN'
    && error.outcomeUnknown && !error.message.includes('private'));
  assert.equal(sent, 0);
});
test('timeout-like provider failure retains unknown accounting outcome and never retries', async () => {
  const f = fixture({ response: () => { throw Error('network lost'); } });
  await assert.rejects(f.classifier.classify(input), error => error.outcomeUnknown === true);
  assert.equal(f.calls.length, 1); assert.equal(f.settlements[0].outcome, 'outcome_unknown');
});
test('truncated or malformed answers still settle usage and remain failed', async () => {
  const f = fixture({ response: () => new Response(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '{' } }], usage: { total_tokens: 99 } })) });
  await assert.rejects(f.classifier.classify(input), /INCOMPLETE_RESPONSE/); assert.equal(f.calls.length, 1); assert.equal(f.settlements[0].usage.total_tokens, 99);
  assert.equal(f.settlements[0].outcome, 'responded');
});
test('settlement failure prevents publishing success as paid status is unknown', async () => {
  const f = fixture({ settleFails: true }); await assert.rejects(f.classifier.classify(input), error => error.code === 'CLASSIFICATION_ACCOUNTING_UNKNOWN' && error.outcomeUnknown);
  assert.equal(f.calls.length, 1);
});
test('duplicate quotations require exact ranges; unsupported evaluation fields are rejected', () => {
  const repeated = { ...source, text: '传球。传球。' };
  assert.throws(() => parseSharedClassification({ units: [{ quote: '传球', subjectIds: [], indicatorIds: [] }] }, { source: repeated, classroom }), /AMBIGUOUS_QUOTE/);
  assert.throws(() => parseSharedClassification({ ...answer(), score: 10 }, { source, classroom }), /INVALID_RESPONSE/);
  assert.throws(() => parseSharedClassification({ units: [{ ...answer().units[0], audio: { start: 1 } }] }, { source, classroom }), /INVALID_RESPONSE/);
  assert.throws(() => parseSharedClassification({ units: [{ ...answer().units[0], subjectIds: ['invented'] }] }, { source, classroom }));
});

test('interview speaker context permits bounded first-person attribution without changing short observation rules', () => {
  const interviewContext = { interviewId: 'interview-a', turnId: source.materialId,
    identity: { kind: 'student', id: 'student-a' }, identityVersion: 1, contextTurns: [] };
  const value = { units: [{ quote: '提醒队友补位', subjectIds: ['student-a'], indicatorIds: ['U021'], sourceType: 'student_self_report' }] };
  assert.equal(parseSharedClassification(value, { source, classroom, interviewContext })[0].sourceType, 'student_self_report');
  assert.throws(() => parseSharedClassification(value, { source, classroom }));
  assert.throws(() => parseSharedClassification(value, { source, classroom, interviewContext: { ...interviewContext, identity: null } }), /SPEAKER_UNCONFIRMED/);
  assert.throws(() => parseSharedClassification({ units: [{ ...value.units[0], sourceType: 'interviewer_question' }] }, { source, classroom, interviewContext }), /QUESTION_AS_EVIDENCE/);
  const messages = sharedClassificationMessages({ source, classroom, interviewContext });
  assert.deepEqual(JSON.parse(messages[1].content).interview.speaker, interviewContext.identity);
  assert.match(messages[0].content, /speaker只说明谁说话/);
});
