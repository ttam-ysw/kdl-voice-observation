import { createAudioCleanupService } from '../data/audio-cleanup.mjs';
import { openObservationStore } from '../data/indexeddb-store.mjs';
import { createExportConfirmationService } from '../data/export-confirmation.mjs';
import { createAudioExportService } from '../data/audio-export.mjs';
import { element } from './components.js';
import { createHomePage } from './home-page.js';
import { createObservationPage } from './observation-page.js';
import { createM019ExportPage } from './m019-export-page.js';
import { createSessionController } from './session-controller.js';
import { openTranscriptionServices } from './local-transcription-service.js';
import { createTranscriptionView } from './transcription-view.js';
import { createLocalTranscriptionController } from './local-transcription-controller.js';
import { installFixedLayout } from './fixed-layout.js';
import { installPressMotion, createPageTransition } from './interaction-motion.js';

const frame = element('div', { className: 'preview-frame m011-preview local-preview' });
const notice = element('section', { className: 'preview-notice', 'aria-label': '试用说明' });
notice.append(element('p', { className: 'preview-notice__title', text: 'M020 手机兼容测试 · 请使用虚构课堂' }));
const stage = element('div', { className: 'preview-stage' });
const viewport = element('div', { className: 'page-viewport', 'data-fixed': 'true', testId: 'page-viewport' });
stage.append(viewport); frame.append(notice, stage); document.querySelector('#app').append(frame);
installFixedLayout(viewport);
const press = installPressMotion(document.body), transition = createPageTransition(viewport);
const services = openTranscriptionServices();
let audioService;
const getAudioService = () => audioService ||= openObservationStore().then(store => createAudioExportService(store))
  .catch(error => { audioService = null; throw error; });
let cleanupService;
const getCleanup = () => cleanupService ||= openObservationStore().then(s=>createAudioCleanupService(s)).catch(e=>{cleanupService=null;throw e;});
const cleanup = Object.fromEntries(['inspect','preview','remove'].map(method=>[method,async(...args)=>(await getCleanup())[method](...args)]));
let confirmationService;
const getConfirmationService = () => confirmationService ||= openObservationStore().then(store => createExportConfirmationService(store)).catch(e => { confirmationService = null; throw e; });
const confirmations = Object.fromEntries(['inspect', 'confirm'].map(method => [method, async (...args) => (await getConfirmationService())[method](...args)]));
const audioExports = Object.fromEntries(['inspect', 'prepare', 'markFailure', 'markHandedOff'].map(method =>
  [method, async (...args) => (await getAudioService())[method](...args)]));
let page, pageName = '', capture = null, captureSession = null, generation = 0, data = null, tasks = null, ledgerExports = null;
const sessionService = { ...services.sessions, async locate(...args) {
  const runtime = await services.get(); data = runtime.data; tasks = runtime.tasks; ledgerExports = runtime.ledgerExports;
  return runtime.sessions.locate(...args);
} };
const controller = createSessionController({ service: sessionService, onChange: render, canEnd: () => capture && !capture.endReason() });
function clearPage() { generation++; transition.stop(); press.clear(); page?.destroy?.(); viewport.replaceChildren(); page = null; }
function clearCapture() { capture?.destroy(); capture = null; captureSession = null; }
function render(state) {
  viewport.dataset.phase = state.phase;
  if (state.screen === 'home') {
    if (pageName !== 'home') {
      clearPage(); clearCapture(); pageName = 'home';
      page = createHomePage({ onStart: fields => controller.start(fields), versionText: 'M020 · 录音、原文与导出文件保存在当前浏览器。',
        informationText: '首次原文、当前修订、撤销状态和原音元数据会进入冻结账本；账本交付后可继续导出同批原音ZIP。仅在获得授权并开启识别后，测试短音频才会交给语音识别服务。完整导出并确认后，可手动清理本节课本机原音。' });
      const retry = element('button', { type: 'button', className: 'demo-button session-home-retry', text: '重新检查', testId: 'home-retry' });
      retry.addEventListener('click', () => controller.retry()); page.element.querySelector('.home-fields').append(retry);
      viewport.replaceChildren(page.element); if (state.phase === 'empty') page.playIntro();
    }
    page.setRuntimeState(state); page.element.querySelector('[data-testid="home-retry"]').hidden = state.busy || state.retry !== 'recover';
  } else if (state.session.status === 'ended' && !state.busy) {
    if (pageName !== 'ended') {
      clearPage(); clearCapture(); pageName = 'ended';
      page = createM019ExportPage({ session: state.session, ledgerExports, audioExports, confirmations, cleanup, onNewClass: () => controller.newClass() });
      viewport.replaceChildren(page.element); page.focus();
    }
  } else {
    if (captureSession !== state.session.id) {
      clearCapture(); captureSession = state.session.id;
      capture = createLocalTranscriptionController({ data, tasks, sessionId: captureSession,
        onSessionEnded: () => { if (controller.snapshot().session?.status !== 'ended') void controller.recover(); } });
    }
    capture.setSessionBusy(state.busy, state.message);
    if (pageName === 'observation') page.setSessionView(state);
    else {
      const previous = page, fromHome = pageName === 'home', ticket = ++generation;
      transition.stop(); press.clear();
      page = createObservationPage({ context: state.fields, sessionView: state, captureController: capture,
        captureViewFactory: createTranscriptionView, recordRevisionMode: 'm015',
        onEnd: () => controller.end(), onRetry: () => controller.retry() });
      pageName = 'observation';
      if (state.transition && fromHome) {
        const next = page;
        transition.toObservation(previous.element, next.element).catch(() => {
          if (ticket === generation) viewport.replaceChildren(next.element);
        }).finally(() => previous.destroy?.());
      } else { previous?.destroy?.(); viewport.replaceChildren(page.element); }
      void capture.recover();
    }
  }
  viewport.dataset.page = pageName;
}
await controller.recover();
if (controller.snapshot().phase === 'empty') page?.playIntro?.();
window.addEventListener('pagehide', () => capture?.interrupt('page_unloading'));
window.addEventListener('pageshow', event => {
  if (event.persisted) { transition.stop(); void capture?.recover(); void page?.recover?.(); void controller.recover(); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) capture?.interrupt('page_hidden'); });
