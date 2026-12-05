import { element } from './components.js';
import { createHomePage } from './home-page.js';
import { createPageTransition, installPressMotion } from './interaction-motion.js';
import { installFixedLayout } from './fixed-layout.js';
import { createM021Workspace } from './m021-workspace.js';
import { createM021Mock, m021Scenes } from './m021-mock.js';
import { action } from './m021-dialog.js';
import { createM021GoGate } from './m021-go-gate.js';

const frame = element('div', { className: 'preview-frame m011-preview m021-preview' });
const notice = element('section', { className: 'preview-notice' });
const toggle = action('演示场景', 'scenes-toggle', () => { panel.hidden = !panel.hidden; toggle.setAttribute('aria-expanded', String(!panel.hidden)); }); toggle.classList.add('demo-button'); toggle.setAttribute('aria-expanded', 'false');
notice.append(element('p', { text: 'M021 · 颜料交互 Demo · 仅模拟，不录音' }), toggle);
const stage = element('div', { className: 'preview-stage' }), viewport = element('div', { className: 'page-viewport', 'data-fixed': 'true', testId: 'page-viewport' });
const panel = element('aside', { className: 'demo-panel', hidden: '' });
const select = element('select', { testId: 'scenario', 'aria-label': '选择虚构场景' });
for (const [value, text] of m021Scenes) select.append(element('option', { value, text }));
const actions = element('div', { className: 'm021-test-actions' });
for (const ms of [799, 800, 801, 25000]) actions.append(action(`模拟 ${ms} 毫秒`, `boundary-${ms}`, () => { closePanel(); controller?.injectBoundary(ms); }));
actions.append(action('模拟系统中断', 'interrupt', () => { closePanel(); void page?.recorder?.interrupt(); }), action('模拟迟到结果', 'late', () => { closePanel(); controller?.late(); }));
const preparationMode = element('select', { testId: 'go-device-scenario', 'aria-label': '模拟麦克风准备结果' });
for (const [value, text] of [['ready','权限允许且检查成功'],['slow','缓慢准备成功'],['denied','权限被拒绝'],['failed','授权后设备检查失败'],['timeout','准备超时']]) preparationMode.append(element('option', { value, text }));
panel.append(element('p', { text: '仅虚构数据；播放无声，导出不生成文件。Go使用下方模拟结果，不弹出系统权限窗口。' }), select, preparationMode, actions);
stage.append(viewport, panel); frame.append(notice, stage); document.querySelector('#app').append(frame);
installFixedLayout(viewport); const transition = createPageTransition(viewport), press = installPressMotion(document.body);
let page, controller, generation = 0, gate, goFields;
function closePanel() { panel.hidden = true; toggle.setAttribute('aria-expanded', 'false'); }
function choose(scenario) {
  generation++; gate?.destroy(); gate = null; closePanel(); transition.stop(); press.clear(); page?.destroy?.(); controller?.destroy(); controller = null; select.value = scenario;
  if (scenario === 'home') {
    gate = createM021GoGate({ timeoutMs: 3500,
      prepare: signal => new Promise((resolve, reject) => {
        const mode = preparationMode.value;
        const timer = setTimeout(() => mode === 'denied' ? reject(Object.assign(new Error(), { name: 'NotAllowedError' }))
          : mode === 'failed' ? reject(new Error('SELF_CHECK_FAILED')) : resolve(), mode === 'timeout' ? 6000 : mode === 'slow' ? 2500 : 650);
        signal.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('CANCELLED')); }, { once: true });
      }), enter: fields => start(fields),
      onChange: state => { if (viewport.dataset.page !== 'home') return; goFields = state.fields || goFields;
        page.setRuntimeState({ fields: goFields, phase: state.busy ? 'preparing' : 'ready', quietStart: true, busy: state.busy, locked: false, blocked: false, message: state.message, tone: 'error' }); },
    });
    page = createHomePage({ onStart: fields => gate.run(fields), versionText: 'M021 UI2 颜料 Demo', informationText: '仅虚构数据。权限结果由演示场景模拟。' }); viewport.replaceChildren(page.element); viewport.dataset.page = 'home'; page.playIntro();
  } else {
    controller = createM021Mock({ scenario, paintFlow: true }); page = createM021Workspace({ controller, onNewClass: () => choose('home'), paint: { saveDurationMs: scenario === 'paint-slow-save' ? 1900 : 420 } }); viewport.replaceChildren(page.element); viewport.dataset.page = 'observation';
    if (scenario.startsWith('paint')) page.recorder.setPrepared();
  }
}
async function start(context) {
  const previous = page, own = generation;
  controller = createM021Mock({ scenario: 'empty', context, paintFlow: true }); page = createM021Workspace({ controller, onNewClass: () => choose('home'), paint: true });
  const next = page; press.clear();
  next.recorder.setPrepared();
  viewport.dataset.page = 'observation';
  await transition.toObservation(previous.element, next.element); previous.destroy?.(); if (own !== generation) next.destroy();
}
select.addEventListener('change', () => choose(select.value));
document.addEventListener('pointerdown', e => { if (!panel.hidden && !panel.contains(e.target) && !toggle.contains(e.target)) closePanel(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) { closePanel(); toggle.focus(); } });
const scene = new URLSearchParams(location.search).get('scenario'); choose(m021Scenes.some(([s]) => s === scene) ? scene : 'home');
window.addEventListener('pagehide', () => { gate?.cancel(); void page?.recorder?.interrupt(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) gate?.cancel(); });
