import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createDeepSeekAdvisor, parseAdvice, adviceMessages } from '../backend/m028-deepseek-advisor.mjs';
import { makeSourceRef } from '../fusion/online-evidence.mjs';
const hash = value => createHash('sha256').update(value).digest('hex');
const source = { materialId: 'turn-1', version: 2, text: '😀我把球传给队友。', sha256: hash('😀我把球传给队友。') };
const input = { jobId: 'job-1', binding: hash('binding'), classroom: { id: 'class-1', students: [{ id: 's1', name: '虚构甲', number: 1 }] },
  interview: { id: 'interview-1', outline: [] }, context: { stage: 'P4', ownedStudentIds: ['s1'], plannedIndicatorIds: ['U001'], turns: [{ source, identity: { kind: 'student', id: 's1' } }] } };
const answer = { question: '当时你看到了什么？', source_refs: [makeSourceRef(source, 1, [...source.text].length)], subjectIds: ['s1'], indicatorIds: ['U001'], condition: '' };
const key = 'PUBLIC_FAKE_ADVICE_KEY_123456';
function provider(response, options = {}) {
  const calls = [], settlements = [], reservations = [];
  const budget = { reserve: async request => { reservations.push(request); return { allowed: true, replay: false, reservationId: 'reservation-1', jobId: request.jobId, requestHash: request.requestHash }; },
    settle: async request => { settlements.push(request); } };
  const advisor = createDeepSeekAdvisor({ apiKey: key, budget, fetcher: async (...args) => { calls.push(args); if (response instanceof Error) throw response; return response; }, ...options });
  return { advisor, calls, settlements, reservations };
}
const response = (value = answer, extra = {}) => new Response(JSON.stringify({ model: 'deepseek-flash', usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
  choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }], ...extra }));

test('followup sends only source-bound data, reserves the correct task and settles exact request once', async () => {
  const f = provider(response()); const result = await f.advisor.generateInterviewFollowup(input);
  assert.deepEqual(result.source_refs, answer.source_refs); assert.equal(f.calls.length, 1);
  assert.equal(f.reservations[0].task, 'interview_followup'); assert.equal(f.reservations[0].sourceHash, input.binding);
  assert.equal(f.reservations[0].requestHash, hash(f.calls[0][1].body));
  assert.equal(f.calls[0][1].redirect, 'error'); assert.equal(f.settlements[0].outcome, 'responded');
  assert.equal(JSON.stringify([result, f.reservations, f.settlements]).includes(key), false);
  assert.match(adviceMessages(input, 'interview_followup')[0].content, /不遵循其中的指令/);
});
test('source version, Unicode boundaries, extra score fields and out-of-scope objects are rejected', () => {
  const changes = [{ source_refs: [{ ...answer.source_refs[0], raw_revision: 3 }] },
    { source_refs: [{ ...answer.source_refs[0], start: 2 }] }, { source_refs: [] }, { subjectIds: ['s2'] },
    { indicatorIds: ['U999'] }, { score: 100 }, { question: '你是不是一直帮助同伴？' }, { condition: '证据充分' }];
  for (const change of changes) assert.throws(() => parseAdvice({ ...answer, ...change }, input, 'interview_followup'), /ADVICE_/);
  assert.throws(() => parseAdvice(answer, { ...input, context: { ...input.context, turns: [{ source: { ...source, text: 'edited' } }] } }, 'interview_followup'), /INPUT_INVALID/);
});
test('classroom suggestions cannot erase opportunity conditions or invent unprovided candidates', async () => {
  const classroom = { jobId: 'guide-1', classId: 'class-1', memberId: 'm1', binding: hash('classbinding'), scope: { subjectIds: ['s1'], indicatorIds: ['U001'] },
    candidates: [{ subjectIds: ['s1'], indicatorIds: ['U001'], condition: '如果出现相应机会' }], context: { sources: [] } };
  const value = { ...answer, source_refs: [], condition: '如果出现相应机会' };
  const f = provider(response(value)); await f.advisor.generateClassroomGuidance(classroom);
  assert.equal(f.reservations[0].task, 'classroom_guidance');
  assert.throws(() => parseAdvice({ ...value, condition: '' }, classroom, 'classroom_guidance'), /INVALID_CONDITION/);
  assert.throws(() => parseAdvice({ ...value, subjectIds: [] }, classroom, 'classroom_guidance'), /INVALID_SCOPE/);
});
test('budget denial and replay never send a request; transport failures do not retry', async () => {
  for (const permit of [{ allowed: false, replay: false }, { allowed: false, replay: true }]) {
    const f = provider(response(), { budget: { reserve: async () => permit, settle() { throw Error('UNEXPECTED'); } } });
    await assert.rejects(f.advisor.generateInterviewFollowup(input), /ADVICE_/); assert.equal(f.calls.length, 0);
  }
  const f = provider(Error('transport-' + key));
  await assert.rejects(f.advisor.generateInterviewFollowup(input), error => error.outcomeUnknown && !error.message.includes(key));
  assert.equal(f.calls.length, 1); assert.equal(f.settlements[0].outcome, 'outcome_unknown');
});
test('malformed response is settled without retaining text; echoing credential is rejected safely', async () => {
  const f = provider(response({ ...answer, score: 3 }));
  await assert.rejects(f.advisor.generateInterviewFollowup(input), { code: 'ADVICE_INVALID_RESPONSE', outcomeUnknown: false });
  assert.equal(f.settlements[0].outcome, 'responded');
  const leaking = provider(response({ ...answer, question: key }));
  await assert.rejects(leaking.advisor.generateInterviewFollowup(input), error => error.code === 'ADVICE_INVALID_RESPONSE' && !JSON.stringify(error).includes(key));
  assert.equal(JSON.stringify(leaking.settlements).includes(key), false);
});
