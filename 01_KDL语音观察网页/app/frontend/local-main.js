import { element } from './components.js';
import { createHomePage } from './home-page.js';
import { createObservationPage } from './observation-page.js';
import { createLocalEndedPage } from './local-ended-page.js';
import { createSessionController } from './session-controller.js';
import { openLocalSessionService } from './local-session-service.js';
import { installFixedLayout } from './fixed-layout.js';
import { installPressMotion, createPageTransition } from './interaction-motion.js';

const frame = element('div', { className: 'preview-frame m011-preview local-preview' });
const notice = element('section', { className: 'preview-notice', 'aria-label': '试用说明' });
notice.append(element('p', { className: 'preview-notice__title', text: '本机保存试用 · 请使用虚构内容' }));
const stage = element('div', { className: 'preview-stage' });
const viewport = element('div', { className: 'page-viewport', 'data-fixed': 'true', testId: 'page-viewport' });
stage.append(viewport); frame.append(notice, stage); document.querySelector('#app').append(frame);
installFixedLayout(viewport);
const press = installPressMotion(document.body), transition = createPageTransition(viewport);
let page, pageName = '', generation = 0;
const controller = createSessionController({ service: openLocalSessionService(), onChange: render });
function clearPage() {
  generation++; transition.stop(); press.clear(); page?.destroy?.(); viewport.replaceChildren(); page = null;
}
function render(state) {
  viewport.dataset.phase = state.phase;
  if (state.screen === 'home') {
    if (pageName !== 'home') {
      clearPage(); pageName = 'home';
      page = createHomePage({ onStart: values => controller.start(values), versionText: '首页建课与本机恢复试用版。', informationText: '课堂保存在当前浏览器中。录音、识别与文件导出将在后续开放。' });
      const retry = element('button', { type: 'button', className: 'demo-button session-home-retry', text: '重新检查', testId: 'home-retry' });
      retry.addEventListener('click', () => controller.retry()); page.element.querySelector('.home-fields').append(retry);
      viewport.replaceChildren(page.element);
      if (state.phase === 'empty') page.playIntro();
    }
    page.setRuntimeState(state);
    page.element.querySelector('[data-testid="home-retry"]').hidden = state.busy || state.retry !== 'recover';
  } else if (state.session.status === 'ended' && !state.busy) {
    if (pageName !== 'export') {
      clearPage(); pageName = 'export';
      page = createLocalEndedPage({ session: state.session, onNewClass: () => controller.newClass() });
      viewport.replaceChildren(page.element); page.focus();
    }
  } else if (pageName === 'observation') page.setSessionView(state);
  else {
    const previous = page, fromHome = pageName === 'home', ticket = ++generation;
    transition.stop(); press.clear();
    page = createObservationPage({ context: state.fields, sessionView: state, onEnd: () => controller.end(), onRetry: () => controller.retry() });
    pageName = 'observation';
    if (state.transition && fromHome) {
      const next = page;
      transition.toObservation(previous.element, next.element).catch(() => {
        if (ticket === generation) viewport.replaceChildren(next.element);
      }).finally(() => previous.destroy?.());
    } else { previous?.destroy?.(); viewport.replaceChildren(page.element); }
  }
  viewport.dataset.page = pageName;
}
await controller.recover();
// Initial home intro follows a confirmed empty location; restored sessions stay stable.
if (controller.snapshot().phase === 'empty') page?.playIntro?.();
window.addEventListener('pageshow', event => { if (event.persisted) { transition.stop(); controller.recover(); } });
