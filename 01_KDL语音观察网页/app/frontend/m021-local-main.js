import { element } from './components.js';
import { createHomePage } from './home-page.js';
import { createPageTransition, installPressMotion } from './interaction-motion.js';
import { installFixedLayout } from './fixed-layout.js';
import { createM021Workspace } from './m021-workspace.js';
import { createM021RealController } from './m021-real-controller.js';
import { createSessionController } from './session-controller.js';
import { openTranscriptionServices } from './local-transcription-service.js';
import { openObservationStore } from '../data/indexeddb-store.mjs';
import { createAudioExportService } from '../data/audio-export.mjs';
import { createExportConfirmationService } from '../data/export-confirmation.mjs';
import { createAudioCleanupService } from '../data/audio-cleanup.mjs';
import { createPreparedMicrophone } from '../recording/prepared-microphone.mjs';
import { createM021GoGate } from './m021-go-gate.js';
import { teamCopy } from './m025-copy.js';
import { createSiteRegistration } from './site-registration.js';
const teamMode = document.documentElement.dataset.team === 'true';

const frame = element('div', { className: 'preview-frame m011-preview m021-preview local-preview' });
const notice = element('section', { className: 'preview-notice', 'aria-label': '试用说明' });
notice.append(element('p', { text: teamMode ? teamCopy.notice : 'M021 · 真实接入测试 · 请使用虚构课堂' }));
const stage = element('div', { className: 'preview-stage' });
const viewport = element('div', { className: 'page-viewport', 'data-fixed': 'true', testId: 'page-viewport' });
stage.append(viewport); frame.append(notice, stage); document.querySelector('#app').append(frame);
installFixedLayout(viewport);
const press = installPressMotion(document.body), transition = createPageTransition(viewport);
const services = openTranscriptionServices();
const microphone = createPreparedMicrophone();
let runtime, exportServices, page, current, sessionId, screen = '', generation = 0, entryTask, goState = null;
const gate = createM021GoGate({
  prepare: signal => microphone.prepare(() => !signal.aborted && !document.hidden),
  release: () => microphone.release(),
  async enter(fields) {
    await session.start(fields); await entryTask;
    if (session.snapshot().screen === 'home') { microphone.release(); goState = null; render(session.snapshot()); }
  },
  onChange(state) { goState = { ...goState, ...state }; if (screen === 'home') render(session.snapshot()); },
});
const sessionService = { ...services.sessions, async locate() {
  runtime = await services.get();
  if (!exportServices) {
    const store = await openObservationStore();
    exportServices = { ledger: runtime.ledgerExports, audio: createAudioExportService(store),
      confirm: createExportConfirmationService(store), cleanup: createAudioCleanupService(store) };
  }
  return runtime.sessions.locate();
} };
const session = createSessionController({ service: sessionService, onChange: render, canEnd: () => current && !current.snapshot().endReason });
function render(state) {
  viewport.dataset.phase = state.phase;
  if (state.screen === 'home') {
    if (screen !== 'home') {
      generation++; transition.stop(); press.clear(); page?.destroy?.(); current?.destroy(); current = null; sessionId = null;
      microphone.release(); goState = null; screen = 'home';
      page = createHomePage({ onStart: fields => gate.run(fields), versionText: teamMode ? teamCopy.version : 'M021 · 录音与账本保存在当前浏览器。',
        informationText: teamMode ? teamCopy.information : '真实录音测试请使用虚构课堂。原音、首次原文与修订历史保存在本机；转写连接未开启时可先手动输入。结束后完整下载账本和原音，再确认文件可打开。' });
      const retry = element('button', { type: 'button', className: 'demo-button session-home-retry', text: '重新检查', testId: 'home-retry' });
      retry.addEventListener('click', () => session.retry()); page.element.querySelector('.home-fields').append(retry);
      const registrationFooter = createSiteRegistration();
      if (registrationFooter) page.element.append(registrationFooter);
      viewport.replaceChildren(page.element);
      if (state.phase === 'empty') page.playIntro();
    }
    page.setRuntimeState({ ...state, quietStart: true, busy: state.busy || !!goState?.busy,
      fields: goState?.fields || state.fields, message: goState?.busy ? '' : goState?.message || state.message,
      tone: goState?.message ? 'error' : state.tone });
    page.element.querySelector('[data-testid="home-retry"]').hidden = state.busy || !!goState?.busy || state.retry !== 'recover';
  } else {
    if (sessionId !== state.session.id) {
      const previous = page, fromHome = screen === 'home', own = ++generation;
      transition.stop(); press.clear(); current?.destroy(); sessionId = state.session.id;
      current = createM021RealController({ data: runtime.data, tasks: runtime.tasks, sessionId,
        context: state.fields, exports: exportServices, recorder: microphone, pollLimit: teamMode ? 400 : undefined,
        async endSession() { await session.end(); return session.snapshot().session?.status === 'ended'; } });
      page = createM021Workspace({ controller: current, onNewClass: () => session.newClass(), paint: true });
      screen = 'workspace';
      const next = page, model = current;
      model.setSessionState(state);
      entryTask = (async () => {
        await model.recover();
        if (own !== generation) return;
        const ready = model.capture.adoptPrepared();
        if (ready) next.recorder.setPrepared();
        if (fromHome && state.transition && ready && !document.hidden) {
          try { await transition.toObservation(previous.element, next.element); }
          catch { if (own === generation) viewport.replaceChildren(next.element); }
        } else viewport.replaceChildren(next.element);
        previous?.destroy?.();
      })();
    }
    current.setSessionState(state);
  }
  viewport.dataset.page = screen;
}
await session.recover();
function suspend() {
  gate.cancel(); const oldPage = page;
  const settling = oldPage?.recorder?.interrupt(); current?.capture.interrupt(); microphone.release();
  void Promise.resolve(settling).finally(() => oldPage?.recorder?.setUnprepared());
}
window.addEventListener('pagehide', suspend);
document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); else microphone.refreshReadiness(); });
window.addEventListener('focus', () => microphone.refreshReadiness());
window.addEventListener('pageshow', event => { if (event.persisted) { transition.stop(); void current?.recover(); void session.recover(); } });
