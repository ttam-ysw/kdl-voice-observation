import { element } from './components.js';
import { createHomePage } from './home-page.js';
import { createObservationPage } from './observation-page.js';
import { createExportPage } from './export-page.js';
import { installFixedLayout } from './fixed-layout.js';
import { createSessionController } from './session-controller.js';
import { createMockSessionService, fixtureFields } from './mock-session-service.js';
import { installPressMotion, createPageTransition } from './interaction-motion.js';

const frame = element('div', { className: 'preview-frame m011-preview' });
const notice = element('section', { className: 'preview-notice', 'aria-label': '演示说明' });
notice.append(element('p', { className: 'preview-notice__title', text: 'M011 · 虚构演示' }));
const toggle = element('button', { type: 'button', className: 'demo-button', text: '演示场景', 'aria-expanded': 'false', 'aria-controls': 'm011-scenes', testId: 'm011-toggle-scenes' });
notice.append(toggle);
const quick = element('div', { className: 'm011-quick' });
const quickButton = (text, scenario, testId) => {
  const button = element('button', { type: 'button', className: 'demo-button', text, testId });
  button.addEventListener('click', () => choose(scenario)); return button;
};
quick.append(quickButton('体验文字卡片', 'editor', 'm011-open-editor'), quickButton('体验建课流程', 'empty', 'm011-open-session'));
const stage = element('div', { className: 'preview-stage' });
const viewport = element('div', { className: 'page-viewport', testId: 'page-viewport', 'data-fixed': 'true' });
const panel = element('aside', { className: 'demo-panel', id: 'm011-scenes', 'aria-label': '演示场景', hidden: '' });
const details = element('details', { className: 'demo-panel__details', open: '' });
details.append(element('summary', { text: '切换演示场景' }));
const body = element('div', { className: 'demo-panel__body m011-controls' });
const label = element('label', { text: '当前场景', for: 'm011-scenario' });
const select = element('select', { id: 'm011-scenario', testId: 'm011-scenario' });
const scenarios = [
  ['empty', '首次进入'], ['filled', '已填写背景'], ['recovering', '正在读取'], ['saving', '正在保存'],
  ['start-error', '开始失败与重试'], ['unconfirmed', '保存结果待核对'], ['resumed', '恢复尚未开始的课堂'],
  ['observing', '恢复进行中空课堂'], ['ended', '已结束与下一场'], ['end-error', '结束失败与重试'], ['end-unconfirmed', '结束结果待核对'],
  ['records', '恢复已有记录'], ['pending', '恢复待处理事项'], ['issues', '恢复技术复核事项'],
  ['recovery-error', '读取失败'], ['ambiguous', '多个课堂待确定'], ['editor', '编辑与原文修订'], ['many-records', '多条记录与列表滚动'], ['manual', '手动输入原文'],
];
for (const [value, text] of scenarios) select.append(element('option', { value, text }));
select.addEventListener('change', () => choose(select.value));
const status = element('p', { className: 'demo-panel__state', role: 'status', testId: 'm011-demo-state' });
const retained = element('p', { testId: 'm011-retained' });
// Recovery here reuses this page's memory adapter; reloading clears it.
const recoverButton = element('button', { type: 'button', className: 'demo-button', text: '模拟重开这场课堂', testId: 'm011-recover' });
recoverButton.addEventListener('click', () => controller?.recover());
body.append(quick, label, select, status, retained, recoverButton, element('p', { text: '场景切换会重置虚构内容。刷新后清空，未连接录音、识别、本机存储与真实导出。' }));
details.append(body); panel.append(details); stage.append(viewport, panel); frame.append(notice, stage); document.querySelector('#app').append(frame);
function closeScenes(restoreFocus = false) { panel.hidden = true; toggle.setAttribute('aria-expanded', 'false'); if (restoreFocus) toggle.focus({ preventScroll: true }); }
toggle.addEventListener('click', () => { panel.hidden = !panel.hidden; toggle.setAttribute('aria-expanded', String(!panel.hidden)); });
document.addEventListener('pointerdown', event => { if (!panel.hidden && !panel.contains(event.target) && !toggle.contains(event.target)) closeScenes(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !panel.hidden) { event.preventDefault(); closeScenes(true); } });
installFixedLayout(viewport);
const transition = createPageTransition(viewport), press = installPressMotion(document.body);
let controller = null, service = null, page = null, pageName = '', generation = 0;

function removePage() { transition.stop(); press.clear(); page?.destroy?.(); page = null; pageName = ''; viewport.replaceChildren(); }
function showExport(context, summary, onNewClass) {
  removePage(); pageName = 'export';
  page = createExportPage({ context, summary, onPressClear: press.clear, onNewClass });
  viewport.replaceChildren(page.element); viewport.dataset.page = 'export'; viewport.dataset.phase = 'ended';
}
function finishRecordingDemo(context, snapshot) {
  const records = snapshot.records;
  showExport(context, { total: records.length, active: records.filter(record => !record.revoked).length }, () => choose('empty'));
  status.textContent = '虚构观察已结束，当前显示保存与导出页面。';
}
function enterRecordingDemo() {
  controller?.destroy(); controller = null; service = null;
  pageName = 'fixture'; viewport.dataset.page = 'fixture'; viewport.dataset.phase = 'recording-demo';
  status.textContent = '正在体验虚构录音与卡片；内容只在本页内存中，刷新后清空。';
  retained.textContent = ''; recoverButton.disabled = true;
}
function render(state) {
  viewport.dataset.phase = state.phase;
  status.textContent = state.message || (state.screen === 'observation' ? state.session.status === 'ended' ? '已结束' : '课堂进行中' : '可以填写背景');
  const summary = service?.describe();
  retained.textContent = summary ? `本页虚构课堂：${summary.sessions.length} 场 · 已结束 ${summary.sessions.filter(item => item.status === 'ended').length} 场` : '';
  recoverButton.disabled = state.busy;
  if (state.screen === 'home') {
    if (pageName !== 'home') {
      removePage(); pageName = 'home';
      page = createHomePage({ onStart: values => controller?.start(values), versionText: 'M011 页面 Demo · 尚未发布正式应用版本。', informationText: '此 Demo 使用虚构内存内容，刷新后清空。可体验建课、模拟录音、文字卡片、恢复和结束；不采集声音。' });
      const retry = element('button', { type: 'button', className: 'demo-button session-home-retry', text: '重新检查', testId: 'home-retry' });
      retry.addEventListener('click', () => controller?.retry()); page.element.querySelector('.home-fields').append(retry);
      viewport.replaceChildren(page.element);
      if (state.phase === 'empty' || state.phase === 'recovering') page.playIntro();
    }
    page.setRuntimeState(state);
    page.element.querySelector('[data-testid="home-retry"]').hidden = state.busy || state.retry !== 'recover';
  } else if (state.session?.status === 'ended' && !state.busy) {
    if (pageName !== 'export') showExport(state.fields, { total: state.session.recordCount, active: state.session.recordCount }, () => controller?.newClass());
  } else {
    if (pageName === 'observation') page.setSessionView(state);
    else {
      const previous = page, fromHome = pageName === 'home', ticket = generation;
      page = createObservationPage({ context: state.fields, sessionView: state,
        onEnd: snapshot => snapshot ? finishRecordingDemo(state.fields, snapshot) : controller?.end(),
        onDemoRecording: enterRecordingDemo, onNewClass: () => controller?.newClass(), onRetry: () => controller?.retry() });
      pageName = 'observation';
      if (state.transition && fromHome) {
        const next = page; press.clear();
        transition.toObservation(previous.element, next.element).then(() => { previous.destroy?.(); if (ticket !== generation) next.destroy?.(); });
      } else { previous?.destroy?.(); viewport.replaceChildren(page.element); }
    }
  }
  viewport.dataset.page = pageName;
}
async function choose(name) {
  const ticket = ++generation;
  closeScenes(); controller?.destroy(); controller = null; removePage(); select.value = name;
  if (['editor', 'many-records', 'manual'].includes(name)) {
    service = null; pageName = 'fixture';
    page = createObservationPage({ context: fixtureFields, onEnd: snapshot => finishRecordingDemo(fixtureFields, snapshot) }); viewport.replaceChildren(page.element);
    page.setScenario(name === 'editor' ? 'filled' : name === 'manual' ? 'missing-audio' : name);
    viewport.dataset.page = 'fixture'; viewport.dataset.phase = name;
    status.textContent = '虚构记录：点击“修改文字”或“原文修订”体验卡片。'; retained.textContent = ''; recoverButton.disabled = true;
  } else {
    service = createMockSessionService({ scenario: name, delay: ['saving', 'recovering'].includes(name) ? 1200 : 180 });
    controller = createSessionController({ service, onChange: render });
    await controller.recover();
    if (ticket !== generation) return;
    if (name === 'filled') page.setRuntimeState({ ...controller.snapshot(), fields: fixtureFields });
    if (['saving', 'start-error', 'unconfirmed'].includes(name)) controller.start(fixtureFields);
  }
}
const requested = new URLSearchParams(location.search).get('scenario');
choose(scenarios.some(([key]) => key === requested) ? requested : 'empty');
window.addEventListener('pageshow', event => { if (event.persisted) choose('empty'); });
