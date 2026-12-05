import { element } from './components.js';
import { createM017ExportDemo } from './m017-export-demo.js';
import { installFixedLayout } from './fixed-layout.js';
import { installPressMotion } from './interaction-motion.js';

const scenarios = [
  ['blocked', '账本未交付'], ['incomplete', '不完整交付'], ['ready', '等待导出'], ['preparing', '准备中'], ['failed', '明确失败'],
  ['unknown', '结果待核对'], ['frozen', '冻结待交付'], ['handed-off', '已交给下载'],
  ['recovered', '重开恢复'], ['conflict', '多标签冲突'],
];
const requested = new URL(location.href).searchParams.get('scenario') || 'ready';
const initial = scenarios.some(([key]) => key === requested) ? requested : 'ready';
const frame = element('div', { className: 'preview-frame m011-preview local-preview m017-preview' });
const notice = element('section', { className: 'preview-notice m017-notice', 'aria-label': '试用说明' });
notice.append(
  element('p', { className: 'preview-notice__title', text: 'M017 · 第二阶段原音ZIP界面 Demo' }),
  element('p', { className: 'm017-demo-boundary', text: '全部是虚构数据 · 不生成文件 · 不读写IndexedDB · 不录音 · 不访问后端或外网' }),
);
const stage = element('div', { className: 'preview-stage' });
const viewport = element('div', { className: 'page-viewport', 'data-fixed': 'true', testId: 'page-viewport' });
const controls = element('aside', { className: 'demo-panel m017-controls', 'aria-label': 'M017虚构状态控制' });
const details = element('details', { className: 'demo-panel__details' });
details.append(element('summary', { text: 'M017 · 状态控制' }));
const body = element('div', { className: 'demo-panel__body' });
const stateText = element('p', { className: 'demo-panel__state', role: 'status', 'aria-live': 'polite', testId: 'demo-state' });
const choices = element('div', { className: 'demo-panel__scenarios' });
body.append(stateText, element('p', { text: '可直接查看各个虚构状态；等待、失败和恢复状态也可点击操作。' }), choices,
  element('p', { className: 'demo-panel__limits', text: '本Demo仅证明界面与模拟交互。真实ZIP下载、合同校验、IndexedDB恢复和并发幂等需在后续正式接入中另行验证。' }));
details.append(body); controls.append(details); stage.append(viewport, controls); frame.append(notice, stage); document.querySelector('#app').append(frame);
installFixedLayout(viewport); installPressMotion(document.body);

let page = createM017ExportDemo({ scenario: initial, onChange: update });
viewport.replaceChildren(page.element); page.focus();
for (const [key, label] of scenarios) {
  const choice = element('button', { className: 'demo-button', type: 'button', text: label, testId: `demo-scenario-${key}` });
  choice.addEventListener('click', () => { page.destroy(); page = createM017ExportDemo({ scenario: key, onChange: update }); viewport.replaceChildren(page.element); page.focus(); select(key); });
  choices.append(choice);
}
function select(key) {
  for (const button of choices.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.testid === `demo-scenario-${key}`));
  stateText.textContent = `当前：${scenarios.find(([name]) => name === key)?.[1] ?? key}`;
}
function update(state) { select(state.phase); }
select(initial);
