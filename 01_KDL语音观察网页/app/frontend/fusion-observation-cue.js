import { element } from './components.js';
import { action } from './m021-dialog.js';
import { phaseNames } from '../fusion/guidance-prompts.mjs';

// Keeps the currently readable cue stable until it is no longer eligible.
// Capture/saving freezes content; no task acknowledgement is needed to record.
export function createObservationCue({ controller, openDialog, lock }) {
  const root = element('section', { className: 'observation-cue', testId: 'observation-cue', 'aria-label': '观察提示' });
  const head = element('div', { className: 'observation-cue-head' });
  const phase = element('select', { testId: 'guidance-phase', 'aria-label': '当前活动' });
  phase.append(element('option', { value: '', text: '选择当前活动' }));
  for (const [value, text] of Object.entries(phaseNames)) phase.append(element('option', { value, text }));
  const more = action('⋯', 'guidance-more', button => menu(button));
  more.setAttribute('aria-label', '观察提醒选项');
  const resume = action('恢复提醒', 'guidance-resume', () => save({ type: 'pause', paused: false }));
  const card = element('div', { className: 'observation-cue-card', testId: 'guidance-current' });
  const title = element('strong', { testId: 'guidance-subject-name' });
  const copy = element('p', { testId: 'guidance-copy' });
  const skip = action('换一条', 'guidance-skip', () => shown && save({ type: 'skip', subjectId: shown.subjectId, taskId: shown.id }));
  const error = element('p', { className: 'observation-cue-error', role: 'alert', hidden: '' });
  head.append(phase, resume, more); card.append(title, skip, copy); root.append(head, card, error);
  let current, shown, saving = false, capturing = false, disposed = false;
  const writable = () => current?.role === 'teacher' && current.guidanceAvailable && !current.ended;
  async function save(command) {
    if (saving || capturing || disposed) return false;
    saving = true; error.hidden = true; lock(true); render(current, false);
    try {
      await controller.updateGuidance({ ...command, expectedRevision: current.guidanceState.revision });
      if (['phase', 'skip', 'dismiss'].includes(command.type)) shown = null;
      return true;
    } catch (e) { error.textContent = e.message; error.hidden = false; return false; }
    finally {
      saving = false;
      if (!disposed) { lock(false); render(controller.snapshot(), false); }
    }
  }
  function menu(trigger) {
    if (!writable() || capturing || saving) return;
    const task = shown;
    openDialog(trigger, '观察提醒', dialog => {
      const body = element('div', { className: 'observation-cue-options' });
      const choose = (text, id, command) => action(text, id, () => dialog.submit(async () => {
        await controller.updateGuidance({ ...command, expectedRevision: current.guidanceState.revision });
        if (command.type === 'dismiss') shown = null;
      }));
      if (task && !current.guidanceState.paused) body.append(choose('这条建议本阶段不适用', 'guidance-dismiss',
        { type: 'dismiss', taskId: task.id, subjectId: task.subjectId }));
      body.append(choose(current.guidanceState.paused ? '恢复提醒' : '暂停提醒', 'guidance-pause',
        { type: 'pause', paused: !current.guidanceState.paused }));
      if (Object.values(current.guidanceState.dismissed || {}).includes(current.guidanceState.epoch))
        body.append(choose('恢复本阶段排除的建议', 'guidance-restore', { type: 'restoreSuggestions' }));
      dialog.append(body);
    });
  }
  phase.addEventListener('change', () => { if (phase.value) void save({ type: 'phase', phase: phase.value }); });
  function render(state, busy) {
    if (disposed || !state) return;
    current = state; capturing = busy;
    phase.disabled = more.disabled = skip.disabled = resume.disabled = !writable() || busy || saving;
    // Reading, starting, and saving a recording must not move the target or text.
    if (busy || saving) return;
    root.hidden = !!state.ended || !state.guidanceState;
    phase.value = state.guidanceState?.phase || '';
    resume.hidden = !state.guidanceState?.paused;
    const candidates = state.guidance?.candidates || [];
    shown = candidates.find(t => t.key === shown?.key) || state.guidance?.tasks[0] || null;
    card.hidden = !shown || !!state.guidanceState?.paused;
    if (shown) {
      const name = /^\d+$/.test(shown.subjectName) ? shown.subjectName + '号' : shown.subjectName;
      title.textContent = '留意 ' + name; copy.textContent = shown.action;
    }
  }
  return { element: root, render, destroy() { disposed = true; } };
}
