import { element } from './components.js';
import { createHomePage } from './home-page.js';
import { createObservationPage } from './observation-page.js';
import { createLocalEndedPage } from './local-ended-page.js';
import { createSessionController } from './session-controller.js';
import { openRecordingServices } from './local-recording-service.js';
import { createLocalCaptureController } from './local-capture-controller.js';
import { installFixedLayout } from './fixed-layout.js';
import { installPressMotion, createPageTransition } from './interaction-motion.js';

const frame = element('div', { className: 'preview-frame m011-preview local-preview' });
const notice = element('section', { className: 'preview-notice', 'aria-label': '试用说明' });
notice.append(element('p', { className: 'preview-notice__title', text: '本机录音试用 · 请使用虚构内容' }));
const stage = element('div', { className: 'preview-stage' });
const viewport = element('div', { className: 'page-viewport', 'data-fixed': 'true', testId: 'page-viewport' });
stage.append(viewport); frame.append(notice, stage); document.querySelector('#app').append(frame);
installFixedLayout(viewport);
const press = installPressMotion(document.body), transition = createPageTransition(viewport);
const services = openRecordingServices();
let page, pageName = '', capture = null, captureSession = null, generation = 0, data = null;
const sessionService = { ...services.sessions, async locate(...args) { const runtime = await services.get(); data = runtime.data; return runtime.sessions.locate(...args); } };
const controller = createSessionController({ service: sessionService, onChange: render });
function clearPage() { generation++; transition.stop(); press.clear(); page?.destroy?.(); viewport.replaceChildren(); page = null; }
function clearCapture() { capture?.destroy(); capture = null; captureSession = null; }
function render(state) {
  viewport.dataset.phase = state.phase;
  if (state.screen === 'home') {
    if (pageName !== 'home') {
      clearPage(); clearCapture(); pageName = 'home';
      page = createHomePage({ onStart: fields => controller.start(fields), versionText: '逐条录音与本机原音保存试用版。', informationText: '原音保存在当前浏览器中，刷新后可恢复。先准备麦克风，再按住说话；转写和导出将在后续开放。' });
      const retry = element('button', { type: 'button', className: 'demo-button session-home-retry', text: '重新检查', testId: 'home-retry' });
      retry.addEventListener('click', () => controller.retry()); page.element.querySelector('.home-fields').append(retry);
      viewport.replaceChildren(page.element); if (state.phase === 'empty') page.playIntro();
    }
    page.setRuntimeState(state); page.element.querySelector('[data-testid="home-retry"]').hidden = state.busy || state.retry !== 'recover';
  } else if (state.session.status === 'ended' && !state.busy) {
    if (pageName !== 'ended') { clearPage(); clearCapture(); pageName = 'ended'; page = createLocalEndedPage({ session: state.session, onNewClass: () => controller.newClass() }); viewport.replaceChildren(page.element); page.focus(); }
  } else {
    if (captureSession !== state.session.id) {
      clearCapture(); captureSession = state.session.id;
      capture = createLocalCaptureController({ data, sessionId: captureSession, onSessionEnded: () => { if (controller.snapshot().session?.status !== 'ended') void controller.recover(); } });
    }
    capture.setSessionBusy(state.busy, state.message);
    if (pageName === 'observation') page.setSessionView(state);
    else {
      const previous = page, fromHome = pageName === 'home', ticket = ++generation;
      transition.stop(); press.clear();
      page = createObservationPage({ context: state.fields, sessionView: state, captureController: capture, onEnd: () => controller.end(), onRetry: () => controller.retry() }); pageName = 'observation';
      if (state.transition && fromHome) { const next = page; transition.toObservation(previous.element, next.element).catch(() => { if (ticket === generation) viewport.replaceChildren(next.element); }).finally(() => previous.destroy?.()); }
      else { previous?.destroy?.(); viewport.replaceChildren(page.element); }
      void capture.recover();
    }
  }
  viewport.dataset.page = pageName;
}
await controller.recover();
if (controller.snapshot().phase === 'empty') page?.playIntro?.();
window.addEventListener('pagehide', () => capture?.interrupt('page_unloading'));
window.addEventListener('pageshow', event => { if (event.persisted) { transition.stop(); void capture?.recover(); void controller.recover(); } });
document.addEventListener('visibilitychange', () => { if (document.hidden) capture?.interrupt('page_hidden'); });
