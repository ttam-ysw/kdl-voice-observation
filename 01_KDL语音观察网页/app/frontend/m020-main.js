import { element } from './components.js';
import { createHomePage } from './home-page.js';
import { createObservationPage } from './observation-page.js';
import { createM019ExportDemo } from './m019-export-demo.js';
import { installFixedLayout } from './fixed-layout.js';
import { installPressMotion } from './interaction-motion.js';

const frame = element('div', { className: 'preview-frame m011-preview' });
const notice = element('section', { className: 'preview-notice', 'aria-label': '演示说明' });
notice.append(element('p', { text: 'M020 两端共用UI · 虚构数据，不录音、不保存、不联网' }));
const stage = element('div', { className: 'preview-stage' });
const viewport = element('div', { className: 'page-viewport', 'data-fixed': 'true', testId: 'page-viewport' });
stage.append(viewport); frame.append(notice, stage); document.querySelector('#app').append(frame);
installFixedLayout(viewport); const press = installPressMotion(document.body);
let page;
const scenario = new URLSearchParams(location.search).get('scenario') || 'home';
function observation(name) {
  press.clear(); page?.destroy?.();
  page = createObservationPage({ context: { observer: '虚构观察员', target: '虚构蓝3' }, recordRevisionMode: 'm015' });
  viewport.replaceChildren(page.element); page.setScenario(name); viewport.dataset.page = 'observation';
}
if (scenario === 'home') {
  page = createHomePage({ onStart: () => observation('m015-history'), versionText: 'M020 虚构手机UI检查', informationText: '仅模拟交互；真实设备和恢复另行验证。' });
  viewport.replaceChildren(page.element); viewport.dataset.page = 'home'; page.playIntro();
} else if (scenario.startsWith('m015-') || ['pending', 'error'].includes(scenario)) observation(scenario);
else { page = createM019ExportDemo({ scenario }); viewport.replaceChildren(page.element); viewport.dataset.page = 'ended'; page.focus(); }
window.addEventListener('pagehide', () => page?.destroy?.());
