import { element } from './components.js';
import { createObservationPage } from './observation-page.js';
import { installFixedLayout } from './fixed-layout.js';
import { installPressMotion } from './interaction-motion.js';

document.body.classList.add('m015-demo');

export const revisionScenarios = Object.freeze([
  ['m015-edited', '已修改记录'],
  ['m015-revoked', '已撤销记录仍保留'],
  ['m015-history', '完整修改与状态历史'],
  ['m015-conflict-edit', '多标签修改冲突'],
  ['m015-conflict-revoke', '多标签撤销冲突'],
  ['m015-conflict-restore', '多标签恢复冲突'],
  ['m015-result-unknown', '保存结果待确认'],
  ['m015-ended', '已结束课堂只读'],
  ['m015-long-history', '长修订历史'],
  ['m015-many-records', '24条记录与撤销'],
  ['pending', 'M014等待识别回归'],
  ['error', 'M014识别失败回归'],
]);

const frame = element('div', { className: 'preview-frame m011-preview' });
const notice = element('section', { className: 'preview-notice m015-notice', 'aria-label': '演示说明' });
const toggle = element('button', { type: 'button', className: 'demo-button', text: '演示场景', 'aria-expanded': 'false', 'aria-controls': 'm015-scenes', testId: 'm015-scenes-toggle' });
notice.append(element('p', { className: 'preview-notice__title', text: 'M015 Demo' }), toggle, element('p', { className: 'm015-demo-boundary', text: '全部是虚构数据 · 不录音、不保存、不上传' }));
const stage = element('div', { className: 'preview-stage' });
const viewport = element('div', { className: 'page-viewport', 'data-fixed': 'true', testId: 'page-viewport' });
const panel = element('aside', { className: 'demo-panel m011-controls', id: 'm015-scenes', 'aria-label': '演示场景', hidden: '' });
const select = element('select', { id: 'm015-scenario', testId: 'm015-scenario' });
for (const [value, label] of revisionScenarios) select.append(element('option', { value, text: label }));
const stateLabel = element('p', { className: 'demo-panel__state', role: 'status' });
panel.append(element('label', { for: 'm015-scenario', text: '选择虚构场景' }), select, stateLabel, element('p', { text: '切换场景会重置本页虚构数据；刷新也会重置。播放没有声音，页面不访问IndexedDB、麦克风、后端或外网。' }));
stage.append(viewport, panel); frame.append(notice, stage); document.querySelector('#app').append(frame);
installFixedLayout(viewport);
const press = installPressMotion(document.body);
let page = null;

function closePanel() { panel.hidden = true; toggle.setAttribute('aria-expanded', 'false'); }
function renderScenario(name) {
  press.clear(); page?.destroy?.(); viewport.replaceChildren();
  page = createObservationPage({ context: { observer: '虚构观察员', target: '虚构蓝3' }, recordRevisionMode: 'm015' });
  viewport.append(page.element);
  page.setScenario(name);
  viewport.dataset.page = 'observation';
  stateLabel.textContent = `当前：${revisionScenarios.find(([value]) => value === name)?.[1] || name}`;
  select.value = name;
}

toggle.addEventListener('click', () => { panel.hidden = !panel.hidden; toggle.setAttribute('aria-expanded', String(!panel.hidden)); });
select.addEventListener('change', () => { const name = select.value; closePanel(); renderScenario(name); });
document.addEventListener('pointerdown', event => { if (!panel.hidden && !panel.contains(event.target) && !toggle.contains(event.target)) closePanel(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !panel.hidden) { closePanel(); toggle.focus({ preventScroll: true }); } });

const requested = new URLSearchParams(location.search).get('scenario');
renderScenario(revisionScenarios.some(([name]) => name === requested) ? requested : 'm015-history');
window.addEventListener('pagehide', () => page?.destroy?.());
