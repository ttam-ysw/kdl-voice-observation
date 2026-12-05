import { element } from './components.js';
import { createHomePage } from './home-page.js';
import { createObservationPage } from './observation-page.js';
import { createLocalEndedPage } from './local-ended-page.js';
import { createSessionController } from './session-controller.js';
import { openTranscriptionServices } from './local-transcription-service.js';
import { createTranscriptionView } from './transcription-view.js';
import { createLocalTranscriptionController } from './local-transcription-controller.js';
import { installFixedLayout } from './fixed-layout.js';
import { installPressMotion, createPageTransition } from './interaction-motion.js';
import { createFusionLivePanel } from './fusion-live-panel.js';
import { closeFusionClass } from '../fusion/close-class.mjs';

const frame = element('div', { className: 'preview-frame m011-preview local-preview' });
const notice = element('section', { className: 'preview-notice', 'aria-label': '试用说明' });
notice.append(element('p', { className: 'preview-notice__title', text: '本机转写试用 · 收费识别需单独授权' }));
const stage = element('div', { className: 'preview-stage' });
const viewport = element('div', { className: 'page-viewport', 'data-fixed': 'true', testId: 'page-viewport' });
stage.append(viewport); frame.append(notice, stage); document.querySelector('#app').append(frame);
installFixedLayout(viewport);
const press = installPressMotion(document.body), transition = createPageTransition(viewport);
const services = openTranscriptionServices();
let page, pageName = '', capture = null, captureSession = null, fusion = null, generation = 0, data = null, tasks = null;
const sessionService = { ...services.sessions, async locate(...args) { const runtime = await services.get(); data = runtime.data; tasks = runtime.tasks; return runtime.sessions.locate(...args); } };
const controller = createSessionController({ service: sessionService, onChange: render, canEnd: () => capture && !capture.endReason() });
function clearPage() { generation++; transition.stop(); press.clear(); fusion?.destroy(); fusion = null; page?.destroy?.(); viewport.replaceChildren(); page = null; }
function clearCapture() { capture?.destroy(); capture = null; captureSession = null; }
function render(state) {
  viewport.dataset.phase = state.phase;
  if (state.screen === 'home') {
    if (pageName !== 'home') {
      clearPage(); clearCapture(); pageName = 'home';
      page = createHomePage({ onStart: fields => controller.start(fields), versionText: '原音、首次转写与本机恢复试用版。', informationText: '原音保存在当前浏览器中，刷新后可恢复。先准备麦克风，再按住说话；转写服务默认关闭；完成本机授权后，新课堂录音才会送出识别。' });
      const retry = element('button', { type: 'button', className: 'demo-button session-home-retry', text: '重新检查', testId: 'home-retry' });
      retry.addEventListener('click', () => controller.retry()); page.element.querySelector('.home-fields').append(retry);
      viewport.replaceChildren(page.element); if (state.phase === 'empty') page.playIntro();
    }
    page.setRuntimeState(state); page.element.querySelector('[data-testid="home-retry"]').hidden = state.busy || state.retry !== 'recover';
  } else if (state.session.status === 'ended' && !state.busy) {
    if (pageName !== 'ended') {
      clearPage(); clearCapture(); pageName = 'ended';
      page = createLocalEndedPage({ session: state.session, onNewClass: () => controller.newClass() });
      const fusionStatus = element('p', { className: 'export-ended__status', role: 'status' });
      const retryFusion = element('button', { type: 'button', className: 'export-button export-button--secondary',
        text: '重试分析同步', testId: 'fusion-close-retry' });
      const fusionSection = element('div', { className: 'fusion-ended-status' });
      fusionSection.append(fusionStatus, retryFusion); fusionSection.hidden = true;
      page.element.querySelector('.export-ended__hero').append(fusionSection);
      let finishing = false;
      const finishFusion = async () => {
        if (finishing) return;
        finishing = true; retryFusion.disabled = true;
        try {
          const result = await closeFusionClass({ data, sessionId: state.session.id });
          fusionSection.hidden = !result;
          fusionStatus.textContent = result?.paused ? '本课分析同步已暂停，原始账本仍已结束。'
            : result?.observerFinished ? '本机观察已结束，原文已同步；共享课堂由教师结束。'
            : result ? `本课原文版本已同步封存；${result.analysisPending} 条分析仍待处理。`
              : '';
          retryFusion.hidden = !result || !result.paused;
        } catch {
          fusionSection.hidden = false;
          fusionStatus.textContent = '原始账本已结束，分析同步暂未确认；可稍后重试。';
          retryFusion.hidden = false;
        } finally { finishing = false; retryFusion.disabled = false; }
      };
      retryFusion.addEventListener('click', finishFusion);
      viewport.replaceChildren(page.element); page.focus(); void finishFusion();
    }
  } else {
    if (captureSession !== state.session.id) {
      clearCapture(); captureSession = state.session.id;
      capture = createLocalTranscriptionController({ data, tasks, sessionId: captureSession, onSessionEnded: () => { if (controller.snapshot().session?.status !== 'ended') void controller.recover(); } });
    }
    capture.setSessionBusy(state.busy, state.message);
    if (pageName === 'observation') page.setSessionView(state);
    else {
      const previous = page, fromHome = pageName === 'home', ticket = ++generation;
      transition.stop(); press.clear();
      page = createObservationPage({ context: state.fields, sessionView: state, captureController: capture, captureViewFactory: createTranscriptionView, onEnd: () => controller.end(), onRetry: () => controller.retry() }); pageName = 'observation';
      fusion = createFusionLivePanel({ shell: page.element, data, capture,
        sessionId: captureSession, target: state.fields.target });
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

