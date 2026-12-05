import { createHash } from 'node:crypto';
import { makeSourceRef } from '../../fusion/online-evidence.mjs';

export const start = Date.parse('2026-10-13T02:00:00Z');
export function guidanceFixture() {
  const classroom = { id: 'class-a', status: 'open', plannedEndAt: new Date(start + 40 * 60000).toISOString(),
    students: [{ id: 'student-a' }, { id: 'student-b' }], indicatorIds: ['U001', 'U002', 'U003'],
    assignments: [{ studentId: 'student-a', memberId: 'alice', version: 1 }, { studentId: 'student-b', memberId: 'bob', version: 1 }],
    members: ['alice', 'bob'].map(memberId => ({ memberId, stage: 'P2',
      observation: { state: 'observing', startedAt: new Date(start).toISOString(), intervals: [{ startAt: new Date(start).toISOString(), endAt: null }] },
      reportedState: { recording: false, reportedAt: new Date(start).toISOString(), pendingUploads: 0, pendingProcessing: 0 } })) };
  const data = { classroom, memberId: 'alice', materials: [], bundles: [], interviews: [], now: start };
  const add = ({ id = 'record-a', subjectIds = ['student-a'], indicatorIds = ['U001'], authorId = 'bob', text = '虚构学生完成了本轮练习。', status = 'candidate' } = {}) => {
    const source = { materialId: id, version: 2, text, sha256: createHash('sha256').update(text).digest('hex') };
    const ref = makeSourceRef(source, 0, [...text].length);
    const material = { id, classId: classroom.id, version: 2, authorId, studentIds: subjectIds, audioReady: true,
      firstTranscript: { text, textSource: 'asr' }, effectiveText: text, source: { capturedAt: new Date(data.now).toISOString() } };
    const bundle = { materialId: id, revision: 1, status: 'complete', current: { id: 'batch-' + id, source, stale: false,
      units: [{ id: 'unit-' + id, subjectIds, indicatorIds, sourceType: 'observer_description', source_refs: [ref], status }] } };
    data.materials.push(material); data.bundles.push(bundle); return { material, bundle, source, ref };
  };
  const tick = ms => { data.now += ms; for (const member of classroom.members) member.reportedState.reportedAt = new Date(data.now).toISOString(); };
  return { data, classroom, add, tick };
}
export function answerFor(input, question = '下一次练习机会出现时，请记录这位学生的具体表现。') {
  const candidate = input.candidates[0];
  return { question, subjectIds: candidate.subjectIds, indicatorIds: candidate.indicatorIds,
    condition: candidate.condition, source_refs: input.context.source_refs.slice(0, 1),
    model: { provider: 'deepseek', actualModel: 'fictional-test-model' } };
}
