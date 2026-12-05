import { element } from './components.js';

const scenarioLabels = Object.freeze({ empty: '空白', filled: '已填写', error: '错误', busy: '忙碌' });

/** Preview controls sit outside the product surface and use fictional text only. */
export function createDemoControls({ onScenario, onReset, onReplay }) {
  const panel = element('aside', { className: 'demo-panel', 'aria-label': '界面模拟工具', testId: 'demo-panel' });
  const details = element('details', { className: 'demo-panel__details' });
  const summary = element('summary', { text: '界面模拟工具', testId: 'demo-tools-toggle' });
  const body = element('div', { className: 'demo-panel__body' });
  const status = element('p', {
    className: 'demo-panel__state', text: '当前：空白（模拟）', role: 'status',
    'aria-live': 'polite', 'aria-atomic': 'true', testId: 'demo-state-label',
  });
  const note = element('p', { text: '使用虚构观察者 demo 和对象 蓝3。所有状态仅供界面体验。' });
  const buttons = element('div', { className: 'demo-panel__scenarios', role: 'group', 'aria-label': '选择模拟状态' });
  const scenarioButtons = new Map();
  for (const [mode, label] of Object.entries(scenarioLabels)) {
    const button = element('button', {
      className: 'demo-button', type: 'button', text: `${label}（模拟）`,
      testId: `demo-${mode}`, 'aria-pressed': String(mode === 'empty'),
    });
    button.addEventListener('click', () => onScenario(mode));
    buttons.append(button);
    scenarioButtons.set(mode, button);
  }
  const reset = element('button', { className: 'demo-button demo-button--reset', text: '重置演示', type: 'button', testId: 'demo-reset' });
  reset.addEventListener('click', onReset);
  const replay = element('button', { className: 'demo-button demo-button--reset', text: '重播开场动画', type: 'button', testId: 'demo-replay' });
  replay.addEventListener('click', onReplay);
  const motionNote = element('p', { className: 'demo-panel__limits', text: '约2秒开场，可重复体验；系统开启“减少动态效果”时直接显示静态首页。' });
  const limits = element('p', { className: 'demo-panel__limits', text: '此预览不访问麦克风，不识别、保存或导出数据，也不会建立课堂会话。' });
  const logoNote = element('p', { className: 'demo-panel__limits', text: 'Logo 暂用用户提供的原透明图；高清修复尚未完成。' });
  body.append(status, note, buttons, replay, motionNote, reset, limits, logoNote);
  details.append(summary, body);
  panel.append(details);
  return {
    element: panel,
    setState({ mode }) {
      status.textContent = `当前：${scenarioLabels[mode] ?? '空白'}（模拟）`;
      for (const [key, button] of scenarioButtons) button.setAttribute('aria-pressed', String(mode === key));
    },
  };
}
