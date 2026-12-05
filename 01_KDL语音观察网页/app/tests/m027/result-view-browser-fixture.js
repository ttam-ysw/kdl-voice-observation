// Isolated browser verification only; the production build never imports this.
import { harness } from './tests/m010/scenarios.mjs';
import { openObservationStore } from './data/indexeddb-store.mjs';
import { openTaskStore } from './transcription/task-store.mjs';
import { openFusionStore } from './fusion/derived-store.mjs';
import { createFusionSync } from './fusion/sync-coordinator.mjs';
import { digest } from './data/value.mjs';
import { createFusionLiveController } from './fusion-live-controller.js';
import { createFusionCardPortal } from './fusion-card-portal.js';
import { installFusionTouch } from './fusion-touch.js';
import { U031_TRIAL_NOTICE } from './fusion/result-view.mjs';

installFusionTouch();
window.fetch = async () => { throw Error('No ASR or cloud requests in this fixture'); };
const store = await openObservationStore(), tasks = await openTaskStore(), derived = await openFusionStore();
const h = harness(store, 'result-view-fictional'), names = ['虚构蓝1', '虚构红2'];
const subjectIds = await Promise.all(names.map(async n => 'sub-' + (await digest(new TextEncoder().encode(n))).value.slice(0, 32)));
const binding = { enabled: true, classId: 'result-view-class', localSessionId: h.sid,
  contextVersion: 'context-1', ruleHash: 'b'.repeat(64), dataClass: 'fictional' };
const rows = new Map(), changes = [], reviewCalls = [];
const cases = [
  { name: 'unrelated', text: '虚构蓝1完成一次传球技术练习。', q1: false, q2: 'not_recorded', q3: 'not_evaluable', q4: 'not_recorded', use: 'unresolved' },
  { name: 'context', text: '虚构蓝1比赛中脚踝疼，教师要求休息。', q1: true, q2: 'determinable', q3: 'not_evaluable', q4: 'limits_attribution', use: 'context_only' },
  { name: 'insufficient', text: '虚构蓝1似乎停下了，原因和场景不明确。', q1: true, q2: 'insufficient', q3: 'not_evaluable', q4: 'uncertain', use: 'unresolved' },
  { name: 'positive', text: '虚构蓝1在比赛失误后继续回追防守。', q1: true, q2: 'determinable', q3: 'support', q4: 'not_recorded', use: 'usable' },
  { name: 'negative', text: '虚构蓝1具备参赛条件，却明确放弃本场任务。', q1: true, q2: 'determinable', q3: 'reverse', q4: 'not_recorded', use: 'usable' },
  { name: 'neutral', text: '虚构中性方向控件检查。', q1: true, q2: 'determinable', q3: 'neutral', q4: 'not_recorded', use: 'usable' },
];
const api = {
  async config() { return { ruleHash: binding.ruleHash, modelRoute: 'enabled', supportedIndicators: ['U031'] }; },
  async classDetails() { return { localSessionId: h.sid, role: 'teacher' }; },
  async postRecordEvents({ events }) { return { receipts: events.map(e => ({ event_id: e.event_id, accepted: true })) }; },
  async changes({ after }) { return { changes: changes.slice(after), next_cursor: changes.length, has_more: false }; },
  async record({ recordId }) { return structuredClone(rows.get(recordId)); },
  async review(value) {
    reviewCalls.push(value);
    for (const row of rows.values()) for (const j of row.judgments) if (j.judgment_id === value.judgmentId) {
      j.review = { decision: 'accept', teacher_direction: value.teacherDirection, teacher_subject_id: value.teacherSubjectId };
      j.review_version++; changes.push({ record_id: row.record_id });
    }
  },
};
const sync = createFusionSync({ observation: h.service, derived, transport: api });
if (!await derived.readBinding(h.sid)) {
  await h.start(); await sync.enable(binding);
  for (const c of cases) {
    const capture = await h.begin();
    await h.command('captureUnavailable', { ...capture, endReason: 'start_failed' });
    await h.command('manualText', { ...capture, text: c.text, confirmed: true });
  }
}
for (const [i, event] of (await sync.currentSource(h.sid)).entries()) {
  const c = cases[i]; c.id = event.record_id;
  const { protocol, event_id, class_id, record_id, source_revision, text_sha256, context_version, rule_hash } = event;
  const j = { protocol, event_id, class_id, record_id, source_revision, text_sha256, context_version, rule_hash,
    judgment_id: `judgment-${c.name}`, indicator_id: 'U031', subject_id: subjectIds[0], review_version: 0,
    association_status: c.q1 ? 'candidate' : null, analysis_state: c.q1 ? 'needs_review' : 'no_related',
    evaluation_use: c.use, evidence_status: c.q2, direction: c.q3, external_factors: c.q4,
    answers: { q1: c.q1, q2: c.q2, q3: c.q3, q4: c.q4, q1_probability: null },
    review_flags: ['NEEDS_REVIEW'], metadata: { provider: 'offline-fixture' }, review: null };
  // This models the actual server's coarse aggregate state, which previously
  // caused a no_related answer to become a visible candidate in the controller.
  rows.set(event.record_id, { event_id, record_id, source_revision, source: event, analysis_state: 'needs_review', judgments: [j] });
  changes.push({ record_id: event.record_id });
}
const classroom = { id: h.sid, title: '虚构课堂 · 指标状态核验', selected: names, observer: 'fixture' };
const control = await createFusionLiveController({ classroom, runtime: { data: h.service, tasks },
  exportServices: {}, microphone: { isPrepared: () => false, release() {} }, api, derived, endSession: async () => false });
const before = await h.service.read(h.sid);
const portal = createFusionCardPortal({ account: 'fixture', candidateRoster: names,
  classes: [{ ...classroom, controller: control }], noticeText: '虚构课堂测试 · ' + U031_TRIAL_NOTICE,
  persist: async () => {}, openController: async () => control, createController: async () => { throw Error('not used'); }, onSettings() {} });
window.fixture = { control, cases, rows, reviewCalls, before, read: () => h.service.read(h.sid), portal };
window.fixtureReady = true;
window.addEventListener('pagehide', () => { portal.destroy(); store.close(); tasks.close(); derived.close(); });
