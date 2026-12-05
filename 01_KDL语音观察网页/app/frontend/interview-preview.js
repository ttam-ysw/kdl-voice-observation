import { createInterviewPanel } from './interview-panel.js';
import { openInterviewStore } from '../storage/interview-store.mjs';
import { createInterviewSession } from '../fusion/interview-session.mjs';
import { emptyInterviewDocument, manualInterviewTurn, appendInterviewTurn, bindInterviewSpeaker } from '../fusion/interview-document.mjs';

const shell = document.querySelector('#preview-shell'), sample = document.querySelector('#preview-sample');
const scope = 'preview:interview:v1', classId = 'fictional-preview-class', observerId = 'fictional-observer';
const context = { scope, classId, observerId, canRecord: () => true,
  members: [{ id: observerId, name: '体验观察员（自己）' }, { id: 'fictional-colleague', name: '同课观察员' }],
  students: [{ id: 'fictional-student-a', name: '虚构小甲', number: '01' }, { id: 'fictional-student-b', name: '虚构小乙', number: '02' }],
  ownedStudentIds: ['fictional-student-a'], indicatorIds: ['U001'] };
const panel = createInterviewPanel({ shell, context, onOpenChange: value => { sample.disabled = value; } });
document.querySelector('#preview-entry').append(panel.element);
panel.setPhase('P4');
document.querySelector('#preview-phase').addEventListener('change', event => {
  panel.setPhase(event.target.value);
  document.querySelector('.preview-class h2').textContent = event.target.selectedOptions[0].textContent;
});
sample.addEventListener('click', async () => {
  sample.disabled = true; const status = document.querySelector('#preview-status');
  let store;
  try {
    store = await openInterviewStore({ scope });
    const id = 'example-' + crypto.randomUUID();
    let document = emptyInterviewDocument();
    const lines = [
      ['采访者', '【示例文字】刚才那次配合，你是怎么考虑的？'],
      ['声音 A', '【示例文字】我看到小乙身边没有人，就把球传给他，然后往前跑。'],
      ['声音 B', '【示例文字】小甲刚才提醒我去右边接球。'],
    ];
    for (const [index, [speakerLabel, text]] of lines.entries()) {
      const turn = await manualInterviewTurn({ id: id + '-turn-' + index, speakerLabel, text });
      document = appendInterviewTurn(document, turn);
      if (index === 0) document = bindInterviewSpeaker(document, { turnIds: [turn.id], identity: { kind: 'member', id: observerId }, actor: observerId });
    }
    const session = createInterviewSession({ id, classId, observerId, document });
    session.status = 'stopped';
    await store.saveSession(session, { expectedRevision: 0 });
    status.textContent = '示例文字已单独保存，无对应录音。进入访谈后可从“已保存访谈”选择；开始录音请点“新访谈”。';
    panel.element.querySelector('[data-testid="interview-open"]').click();
  } catch (error) { status.textContent = error.message || '示例未载入，请重试。'; }
  finally { store?.close(); if (!panel.isOpen()) sample.disabled = false; }
});
