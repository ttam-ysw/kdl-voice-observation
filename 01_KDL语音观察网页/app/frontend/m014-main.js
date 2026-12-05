import { element } from './components.js';
import { createHomePage } from './home-page.js';
import { createObservationPage } from './observation-page.js';
import { createLocalEndedPage } from './local-ended-page.js';
import { installFixedLayout } from './fixed-layout.js';
import { installPressMotion, createPageTransition } from './interaction-motion.js';
import { createSessionController } from './session-controller.js';
import { createMockSessionService, fixtureFields } from './mock-session-service.js';
import { createTranscriptionView } from './transcription-view.js';
import { createMockTranscriptionController, transcriptionScenarios as captureScenarios } from './mock-transcription-controller.js';

const frame = element('div', { className: 'preview-frame m011-preview' });
const notice = element('section', { className: 'preview-notice m014-notice', 'aria-label': '演示说明' });
const toggle = element('button', { type: 'button', className: 'demo-button', text: '演示场景', 'aria-expanded': 'false', 'aria-controls': 'm014-scenes', testId: 'm014-scenes-toggle' });
notice.append(element('p', { className: 'preview-notice__title', text: 'M014 Demo' }), toggle, element('p', { className: 'm014-demo-boundary', text: '虚构演示 · 不录音、不保存、不上传' }));
const stage = element('div', { className: 'preview-stage' });
const viewport = element('div', { className: 'page-viewport', 'data-fixed': 'true', testId: 'page-viewport' });
const panel = element('aside', { className: 'demo-panel m011-controls', id: 'm014-scenes', 'aria-label': '演示场景', hidden: '' });
const select = element('select', { id: 'm014-scenario', testId: 'm014-scenario' });
for (const [value, text] of captureScenarios) select.append(element('option', { value, text }));
const recover = element('button', { type: 'button', className: 'demo-button', text: '模拟重开与恢复', testId: 'm014-recover' });
const stop = element('button', { type: 'button', className: 'demo-button', text: '模拟音轨中断', testId: 'm014-interrupt' });
const releaseOwner = element('button', { type: 'button', className: 'demo-button', text: '模拟另一页已停止', testId: 'm014-release-owner' });
const advance = element('button', { type: 'button', className: 'demo-button', text: '模拟连接恢复／前序结果返回', testId: 'm014-advance' });
const late = element('button', { type: 'button', className: 'demo-button', text: '模拟旧请求迟到', testId: 'm014-late' });
const stateLabel = element('p', { className: 'demo-panel__state', role: 'status' });
panel.append(element('label', { for: 'm014-scenario', text: '选择虚构场景' }), select, recover, stop, releaseOwner, advance, late, stateLabel, element('p', { text: '场景选择会重置虚构数据。播放无声音，刷新会重置；恢复和播放只展示状态，不证明录音或持久化。' }));
stage.append(viewport, panel); frame.append(notice, stage); document.querySelector('#app').append(frame);
installFixedLayout(viewport);
const press = installPressMotion(document.body), transition = createPageTransition(viewport);
let sessionController = null, capture = null, mockAdapter = null, page = null, pageName = '', generation = 0;
function closePanel() { panel.hidden = true; toggle.setAttribute('aria-expanded', 'false'); }
toggle.addEventListener('click', () => { panel.hidden = !panel.hidden; toggle.setAttribute('aria-expanded', String(!panel.hidden)); });
document.addEventListener('pointerdown', event => { if (!panel.hidden && !panel.contains(event.target) && !toggle.contains(event.target)) closePanel(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !panel.hidden) { closePanel(); toggle.focus({ preventScroll: true }); } });
advance.addEventListener('click', () => { closePanel(); capture?.advanceFixture(); });
late.addEventListener('click', () => { closePanel(); capture?.simulateLate(); });
select.addEventListener('change', () => choose(select.value));
recover.addEventListener('click', () => { closePanel(); void capture?.recover(); });
stop.addEventListener('click', () => { closePanel(); capture?.interrupt(); });
releaseOwner.addEventListener('click', async () => { closePanel(); const current = capture; await current?.releaseOwner(); if (current === capture) await current?.recover(); });

function removePage() { transition.stop(); press.clear(); page?.destroy?.(); page = null; pageName = ''; viewport.replaceChildren(); }
function render(state) {
  viewport.dataset.phase = state.phase;
  stateLabel.textContent = state.message || '可按设计体验虚构交互';
  recover.disabled = stop.disabled = state.screen === 'home' || state.session?.status === 'ended' || state.busy;
  if (state.screen === 'home') {
    if (pageName !== 'home') {
      removePage(); pageName = 'home';
      page = createHomePage({ onStart: fields => sessionController?.start(fields), versionText: 'M014 · 虚构交互演示', informationText: '按住、松开后体验转写入账；录音、播放、识别和恢复均为模拟，刷新后清空。' });
      viewport.replaceChildren(page.element); page.playIntro();
    }
    page.setRuntimeState(state);
  } else if (state.session?.status === 'ended' && !state.busy) {
    if (pageName !== 'ended') {
      removePage(); pageName = 'ended'; capture.setEnded(true);
      page = createLocalEndedPage({ session: { ...state.session, recordCount: capture.snapshot().recordCount, activeRecordCount: capture.snapshot().recordCount, pendingCount: 0 }, statusText: '虚构课堂已结束；演示只保留本页内存，刷新会重置。', onNewClass: () => { capture.destroy(); capture = createMockTranscriptionController(); sessionController.newClass(); } });
      viewport.replaceChildren(page.element);
    }
  } else {
    capture.setSessionBusy(state.busy, state.message);
    if (pageName !== 'observation') {
      const previous = page, fromHome = pageName === 'home', ticket = generation;
      page = createObservationPage({ context: state.fields, sessionView: state, captureController: capture, captureViewFactory: createTranscriptionView, onEnd: () => sessionController?.end() }); pageName = 'observation';
      if (state.transition && fromHome) { const next = page; press.clear(); transition.toObservation(previous.element, next.element).then(() => { previous.destroy?.(); if (ticket !== generation) next.destroy?.(); }); }
      else { previous?.destroy?.(); viewport.replaceChildren(page.element); }
    } else page.setSessionView(state);
  }
  viewport.dataset.page = pageName;
}
async function choose(scenario) {
  const ticket = ++generation; closePanel(); sessionController?.destroy(); capture?.destroy(); removePage(); select.value = scenario;
  capture = createMockTranscriptionController({ scenario });
  releaseOwner.hidden = !['other-page', 'unknown-owner'].includes(scenario);
  const service = createMockSessionService({ scenario: scenario === 'home' ? 'empty' : scenario === 'ended' ? 'ended' : 'observing' });
  sessionController = createSessionController({ service, onChange: render });
  await sessionController.recover();
  if (ticket !== generation) return;
  if (scenario === 'recovery') void capture.recover();
}
const requested = new URLSearchParams(location.search).get('scenario');
void choose(captureScenarios.some(([name]) => name === requested) ? requested : 'home');
window.addEventListener('pagehide', () => capture?.interrupt());
window.addEventListener('pageshow', event => { if (event.persisted) void capture?.recover(); });
