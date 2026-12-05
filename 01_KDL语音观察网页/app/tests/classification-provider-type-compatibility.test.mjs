import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import * as classifier from '../backend/m028-deepseek-classifier.mjs';
import * as advisor from '../backend/m028-deepseek-advisor.mjs';
import * as response from '../backend/m028-provider-response.mjs';
import * as document from '../fusion/interview-document.mjs';
import * as values from '../data/value.mjs';
import { makeSourceRef } from '../fusion/online-evidence.mjs';

const directory = process.env.KDL_DEPLOYMENT_PRE_TYPES_DIRECTORY;
const required = { skip: !directory && 'Set KDL_DEPLOYMENT_PRE_TYPES_DIRECTORY to the immutable pre-type source blobs.' };
const hashes = {
  classifier: '0293115a94135aad365db3114bee8497e2de8e693c355441989c44ca5b191659',
  advisor: '4dd99a384f0f4aaf92d3ba16c2083ec2aec2f0af3992e63c541c5885e6324618',
  response: '33d5baf2cbd4b10454ef62b70d87c44638341c8970925121f5f81ecd20ab1d1a',
  document: '9e0f970d03bf6606e49a88c04ef430537980108b30eea8e51a3662e880f13382',
  values: 'e75e054bff79d51b40d70b2fce8becdf4114c4329ae081211796c9a359d1c795',
  evidence: '0fde9888053b10695424589d84467b3d39d73c26908db4ddf772ffa9bed78070',
  catalog: '1240b9065194a90b5db568e4854fd4b08e3403b071528f7a53d37c01572d9fae',
  rules: '5101f45ee1046803a6ec0d24e1c3dd8c619829b33e21525a8a04a766d230abb0',
};
const imports = {
  classifier: { '../fusion/guidance-catalog.mjs': 'catalog', '../fusion/online-evidence.mjs': 'evidence', '../fusion/interview-document.mjs': 'document', './m028-provider-response.mjs': 'response' },
  advisor: { '../fusion/online-evidence.mjs': 'evidence', './m028-deepseek-classifier.mjs': 'classifier', './m028-provider-response.mjs': 'response' },
  document: { '../data/value.mjs': 'values', './online-evidence.mjs': 'evidence', './guidance-catalog.mjs': 'catalog' },
};
const digest = value => createHash('sha256').update(value).digest('hex');
function originalBytes(name) { const bytes = readFileSync(join(directory, hashes[name] + '.bin')); assert.equal(digest(bytes), hashes[name], `Fixed pre-type ${name} source required.`); return bytes; }
let old;
async function originals() {
  if (old) return old;
  const urls = new Map();
  function url(name) {
    if (urls.has(name)) return urls.get(name);
    let source = originalBytes(name).toString('utf8');
    for (const [relative, dependency] of Object.entries(imports[name] ?? {})) {
      assert.equal(source.split(`'${relative}'`).length, 2);
      source = source.replace(`'${relative}'`, JSON.stringify(url(dependency)));
    }
    if (name === 'classifier') {
      originalBytes('rules');
      const target = "new URL('./shared-classification-rules.json', import.meta.url)";
      assert.equal(source.split(target).length, 2);
      source = source.replace(target, `new URL(${JSON.stringify(pathToFileURL(join(directory, hashes.rules + '.bin')).href)})`);
    }
    const result = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64'); urls.set(name, result); return result;
  }
  old = Object.fromEntries(await Promise.all(['classifier', 'advisor', 'response', 'document', 'values'].map(async name => [name, await import(url(name))]))); return old;
}
const error = e => ({ name: e?.name, message: e?.message, code: e?.code, outcomeUnknown: e?.outcomeUnknown });
const observe = action => { try { return { value: action() }; } catch (e) { return { error: error(e) }; } };
const asyncObserve = async action => { try { return { value: await action() }; } catch (e) { return { error: error(e) }; } };
const text = '😀虚构甲提醒同伴补位。', source = { materialId: 'fictional-turn', version: 2, text, sha256: digest(text) };
const classroom = { id: 'fictional-class', students: [{ id: 'student-a', name: '虚构甲', number: '3' }] };
const input = { source, classroom, material: { id: source.materialId, version: 2, audioReady: true, firstTranscript: { text }, effectiveText: text }, jobId: 'fictional-provider-job' };
const classificationAnswer = () => ({ units: [{ quote: '提醒同伴补位', subjectIds: ['student-a'], indicatorIds: ['U021'] }] });
const key = 'FICTIONAL_PROVIDER_KEY_FOR_TYPES_0123456789';
const followup = { jobId: 'fictional-followup-job', binding: digest('fictional-followup-binding'), classroom,
  interview: { id: 'fictional-interview', outline: ['刚才发生了什么？'] },
  context: { stage: 'P4', ownedStudentIds: ['student-a'], plannedIndicatorIds: ['U021'], turns: [{ source, identity: { kind: 'student', id: 'student-a' } }] } };
const guidance = { jobId: 'fictional-guidance-job', classId: classroom.id, memberId: 'fictional-observer', binding: digest('fictional-guidance-binding'), phase: 'P4',
  scope: { subjectIds: ['student-a'], indicatorIds: ['U021'] }, candidates: [{ subjectIds: ['student-a'], indicatorIds: ['U021'], condition: '仅当机会自然出现时' }], context: { sources: [], source_refs: [] } };
const answer = (task = 'interview_followup') => ({ question: '刚才你看到了什么？', source_refs: task === 'interview_followup' ? [makeSourceRef(source, 1, [...text].length)] : [], subjectIds: ['student-a'], indicatorIds: ['U021'], condition: task === 'interview_followup' ? '' : guidance.candidates[0].condition });

// Strip comments/cast parentheses and normalize declaration grouping only.
// Also inline the three explicitly reviewed same-object aliases. Their fields
// are still evaluated at each original access; no getter result is cached.
function syntax(sourceText) {
  const file = ts.createSourceFile('checked.mjs', sourceText, ts.ScriptTarget.ES2022, false, ts.ScriptKind.JS);
  assert.equal(file.parseDiagnostics.length, 0);
  function nodes(node, mode = '') {
    const inner = expression => ts.isParenthesizedExpression(expression) ? inner(expression.expression) : expression;
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'parseAdvice') mode = node.body.statements.some(statement => ts.isVariableStatement(statement)
      && statement.declarationList.declarations.some(d => ts.isIdentifier(d.name) && d.name.text === 'candidate'
        && d.initializer && ts.isIdentifier(inner(d.initializer)) && inner(d.initializer).text === 'value')) ? 'parseAdvice' : '';
    if (ts.isParenthesizedExpression(node)) return nodes(node.expression, mode);
    if (ts.isVariableStatement(node)) {
      return node.declarationList.declarations.filter(d => !ts.isIdentifier(d.name) || !['reservation', ...(mode === 'parseAdvice' ? ['candidate'] : [])].includes(d.name.text))
        .map(d => [ts.SyntaxKind.VariableStatement, node.declarationList.flags & ts.NodeFlags.BlockScoped, nodes(d, mode)]);
    }
    const rename = value => value === 'reservation' ? 'permit' : mode === 'parseAdvice' && value === 'candidate' ? 'value' : mode === 'parseAdvice' && value === 'selected' ? 'candidate' : value;
    if (ts.isShorthandPropertyAssignment(node)) return ['property', rename(node.name.text), nodes(node.name, mode)];
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) return ['property', node.name.text, nodes(node.initializer, mode)];
    const children = [];
    ts.forEachChild(node, child => { const value = nodes(child, mode); if (ts.isVariableStatement(child)) children.push(...value); else children.push(value); });
    const literal = ts.isIdentifier(node) ? rename(node.text) : ts.isStringLiteral(node) || ts.isNumericLiteral(node) || ts.isRegularExpressionLiteral(node)
      || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) ? node.text : null;
    return [node.kind, literal, children];
  }
  return nodes(file);
}
test('provider/document/value runtime syntax stays unchanged apart from explicit same-object aliases and declaration grouping', required, () => {
  for (const [name, path] of Object.entries({ classifier: 'backend/m028-deepseek-classifier.mjs', advisor: 'backend/m028-deepseek-advisor.mjs', response: 'backend/m028-provider-response.mjs', document: 'fusion/interview-document.mjs', values: 'data/value.mjs' })) {
    assert.deepEqual(syntax(readFileSync(new URL('../' + path, import.meta.url), 'utf8')), syntax(originalBytes(name).toString('utf8')), path);
  }
});
test('fixed rules, exact prompt payloads, Unicode quote matching and primitive/unknown classification results match complete old closure', required, async () => {
  const old = await originals(); assert.deepEqual(classifier.loadSharedClassificationRules(), old.classifier.loadSharedClassificationRules());
  const contexts = [null, { interviewId: 'fictional-interview', turnId: source.materialId, identity: null, identityVersion: 0, contextTurns: [] },
    { interviewId: 'fictional-interview', turnId: source.materialId, identity: { kind: 'student', id: 'student-a' }, identityVersion: 1, contextTurns: [] }];
  for (const interviewContext of contexts) {
    const options = { source, classroom, interviewContext };
    assert.deepEqual(classifier.sharedClassificationMessages(options), old.classifier.sharedClassificationMessages(options));
    for (const value of [null, false, 1, 'unknown', [], {}, { units: null }, classificationAnswer(), { ...classificationAnswer(), score: 100 },
      ...[{ start: 5, end: 11 }, { start: -1, end: 2 }, { start: '5', end: 11 }, { quote: '缺失原句' }, { subjectIds: ['invented'] }, { sourceType: 'student_self_report' }, { sourceType: 'interviewer_question' }].map(change => ({ units: [{ ...classificationAnswer().units[0], ...change }] }))]) {
      assert.deepEqual(observe(() => classifier.parseSharedClassification(value, options)), observe(() => old.classifier.parseSharedClassification(value, options)));
    }
  }
  const repeated = { ...source, text: '补位。补位。' };
  for (const range of [{}, { start: 0, end: 2 }, { start: 3, end: 5 }]) {
    const value = { units: [{ quote: '补位', subjectIds: [], indicatorIds: [], ...range }] }, options = { source: repeated, classroom };
    assert.deepEqual(observe(() => classifier.parseSharedClassification(value, options)), observe(() => old.classifier.parseSharedClassification(value, options)));
  }
});
function mockOptions({ value, raw, status = 200, reserveChange, reserveThrows = false, settleThrows = false, transportThrows = false } = {}) {
  const calls = [], reservations = [], settlements = [];
  const budget = { async reserve(request) { reservations.push(structuredClone(request)); if (reserveThrows) throw Error('fictional private accounting'); return { allowed: true, replay: false, reservationId: 'fictional-reservation', jobId: request.jobId, requestHash: request.requestHash, ...reserveChange }; },
    async settle(request) { settlements.push(structuredClone(request)); if (settleThrows) throw Error('fictional private settlement'); } };
  const fetcher = async (url, options) => { calls.push({ url, ...options, signal: { aborted: options.signal.aborted } }); if (transportThrows) throw Error('fictional transport-' + key);
    return new Response(raw ?? JSON.stringify(value), { status }); };
  return { options: { apiKey: key, model: 'deepseek-flash', budget, fetcher }, calls, reservations, settlements };
}
const envelope = content => ({ model: 'deepseek-flash', usage: { prompt_tokens: 4, completion_tokens: 3, total_tokens: 7 }, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }] });
test('classifier reservation, response parsing, accounting unknown states and failure sanitation preserve exact sends/settlements without retries', required, async () => {
  const old = await originals(), valid = envelope(classificationAnswer());
  const cases = [{ value: valid }, { value: valid, reserveChange: { allowed: false } }, { value: valid, reserveChange: { replay: true } },
    { value: valid, reserveChange: { requestHash: 'wrong' } }, { value: valid, reserveChange: { reservationId: '' } },
    { reserveThrows: true }, { value: valid, settleThrows: true }, { transportThrows: true }, { status: 429, value: {} },
    { raw: 'malformed JSON' }, ...[null, false, [], {}, { ...valid, usage: { total_tokens: -1 } }, { ...valid, usage: [] }, { ...valid, choices: null },
      { ...valid, choices: [{ finish_reason: 'length', message: { content: '{}' } }] }, { ...valid, choices: [{ finish_reason: 'stop', message: { content: '{' } }] },
      envelope({ ...classificationAnswer(), score: 99 }), envelope({ units: [{ ...classificationAnswer().units[0], quote: key }] })].map(value => ({ value }))];
  for (const scenario of cases) {
    const results = [];
    for (const module of [old.classifier, classifier]) { const f = mockOptions(scenario), provider = module.createSharedDeepSeekClassifier(f.options);
      const result = await asyncObserve(() => provider.classify(input)); assert.ok(f.calls.length <= 1, 'Never automatically repeat a simulated provider request.');
      results.push({ result, calls: f.calls, reservations: f.reservations, settlements: f.settlements }); }
    assert.deepEqual(results[1], results[0]);
  }
  for (const module of [old.classifier, classifier]) {
    let calls = 0; const provider = module.createSharedDeepSeekClassifier({ apiKey: key, model: 'deepseek-flash', fetcher: async () => { calls++; throw Error('unexpected'); } });
    assert.equal(provider.available, false); await assert.rejects(provider.classify(input), { code: 'CLASSIFICATION_NOT_CONFIGURED' }); assert.equal(calls, 0);
  }
});
test('advice preserves task-scoped payloads, exact candidate conditions, source guards, usage and ambiguous accounting behavior', required, async () => {
  const old = await originals();
  for (const task of ['interview_followup', 'classroom_guidance']) {
    const context = task === 'interview_followup' ? followup : guidance, valid = answer(task), method = task === 'interview_followup' ? 'generateInterviewFollowup' : 'generateClassroomGuidance';
    assert.deepEqual(advisor.adviceMessages(context, task), old.advisor.adviceMessages(context, task));
    for (const value of [null, false, [], {}, valid, { ...valid, condition: '证据充分' }, { ...valid, subjectIds: [null] }, { ...valid, source_refs: [null] }, { ...valid, subjectIds: ['outsider'] }, { ...valid, score: 1 }]) {
      assert.deepEqual(observe(() => advisor.parseAdvice(value, context, task)), observe(() => old.advisor.parseAdvice(value, context, task)));
    }
    const good = envelope(valid), cases = [{ value: good }, { value: good, reserveChange: { allowed: false } }, { value: good, reserveChange: { replay: true } },
      { value: good, reserveChange: { jobId: 'wrong' } }, { reserveThrows: true }, { value: good, settleThrows: true }, { transportThrows: true },
      { raw: 'malformed' }, { value: null }, { status: 503, value: {} }, { value: { ...good, usage: { total_tokens: '7' } } },
      { value: { ...good, choices: [{ finish_reason: 'length' }] } }, { value: envelope({ ...valid, question: key }) }];
    for (const scenario of cases) {
      const results = [];
      for (const module of [old.advisor, advisor]) { const f = mockOptions(scenario), provider = module.createDeepSeekAdvisor(f.options), result = await asyncObserve(() => provider[method](context));
        assert.ok(f.calls.length <= 1); results.push({ result, calls: f.calls, reservations: f.reservations, settlements: f.settlements }); }
      assert.deepEqual(results[1], results[0]);
    }
  }
});
test('bounded streaming/fallback responses preserve exact UTF-8 limits, cancellation and reader-release behavior', required, async () => {
  const old = await originals();
  for (const scenario of ['fallback', 'fallback-overflow', 'split', 'overflow', 'invalid-utf8', 'cancel-rejects', 'read-rejects']) {
    const results = [];
    for (const module of [old.response, response]) {
      const events = [], bytes = new TextEncoder().encode('虚构🙂'), chunks = scenario === 'invalid-utf8' ? [new Uint8Array([255])] : [...bytes].map(byte => new Uint8Array([byte]));
      let index = 0;
      const upstream = scenario.startsWith('fallback') ? { text: async () => '虚构🙂' } : { body: { getReader() { events.push('reader'); return {
        async read() { events.push('read'); if (scenario === 'read-rejects') throw Error('fictional read'); return index < chunks.length ? { done: false, value: chunks[index++] } : { done: true }; },
        async cancel() { events.push('cancel'); if (scenario === 'cancel-rejects') throw Error('fictional cancel'); }, releaseLock() { events.push('release'); },
      }; } } };
      const limit = ['overflow', 'fallback-overflow', 'cancel-rejects'].includes(scenario) ? 2 : bytes.length;
      results.push({ result: await asyncObserve(() => module.boundedProviderText(upstream, limit)), events });
    }
    assert.deepEqual(results[1], results[0]);
  }
});
test('shared document/value dependency keeps originals, speaker/evidence revisions, quality unknowns and detached projections unchanged', required, async () => {
  const old = await originals(), results = [];
  for (const module of [old.document, document]) {
    let doc = module.emptyInterviewDocument();
    for (let i = 1; i <= 3; i++) doc = module.appendInterviewTurn(doc, await module.manualInterviewTurn({ id: 'fictional-turn-' + i, text, speakerLabel: 'fictional-voice', at: 1000 }));
    const before = structuredClone(doc), unknown = module.pendingInterviewSpeakers(doc);
    doc = module.saveInterviewEvidence(doc, { turnId: doc.turns[0].id, start: 1, end: [...text].length, subjectIds: ['student-a'], indicatorIds: ['U021'], sourceType: 'observer_description', students: classroom.students, actor: 'fictional-observer', at: 2000 });
    doc = module.bindInterviewSpeaker(doc, { turnIds: [doc.turns[0].id], identity: { kind: 'student', id: 'student-a' }, actor: 'fictional-observer', at: 3000 });
    const revision = await module.prepareInterviewTextRevision(doc.turns[0], '修订后的虚构原话。'); doc = module.applyInterviewTextRevision(doc, revision, 'fictional-observer', 4000);
    results.push({ before, unknown, doc });
  }
  assert.deepEqual(results[1], results[0]);
  for (const value of [null, undefined, false, 1, '🙂', [1, null], { z: 1, a: [false, { b: '甲' }] }]) assert.deepEqual(observe(() => values.canonical(value)), observe(() => old.values.canonical(value)));
});
