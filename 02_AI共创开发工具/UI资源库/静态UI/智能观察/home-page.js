import { element, createBrand, createCapsuleField, createStartButton, createFeedback, createTextButton } from './components.js';
import { createHomeIntro } from './home-intro.js';
import { createGoActivation } from './interaction-motion.js';

/** A presentation-only shell: no classroom session, permissions or persistence. */
export function createHomePage({ onStateChange = () => {}, onStart, versionText, informationText } = {}) {
  const state = { observer: '', target: '', mode: 'empty' };
  let runtime = null;
  const shell = element('main', {
    className: 'home-shell', testId: 'home-shell', 'aria-labelledby': 'home-title',
  });
  const form = element('form', { className: 'home-form', novalidate: 'novalidate', testId: 'home-form' });
  const start = createStartButton();
  start.button.dataset.motion = 'none';
  const fields = element('div', { className: 'home-fields' });
  const observer = createCapsuleField({
    id: 'observer', name: 'observer', label: '观察者', placeholder: '请输入观察者',
    onInput: (value) => updateValue('observer', value),
  });
  const target = createCapsuleField({
    id: 'target', name: 'target', label: '观察对象', placeholder: '请输入观察对象', enterKeyHint: 'go',
    onInput: (value) => updateValue('target', value),
  });
  const help = element('p', { className: 'home-help', id: 'home-help', testId: 'home-help' });
  const feedback = createFeedback({ id: 'home-feedback', testId: 'home-feedback' });
  fields.append(observer.element, target.element, help, feedback.element);
  form.append(createBrand(), start.element, fields);

  const footer = element('footer', { className: 'home-footer' });
  const information = createFeedback({ id: 'home-information', testId: 'home-information' });
  const footerButtons = element('div', { className: 'home-footer__buttons' });
  footerButtons.append(
    createTextButton({
      text: '版本信息', testId: 'version-button',
      onClick: () => information.show(versionText || 'M009 交互 Demo · 三页面体验，尚未发布正式应用版本。'),
    }),
    createTextButton({
      text: '其他信息', testId: 'information-button',
      onClick: () => information.show(informationText || '本页使用虚构内容，仅在当前页面模拟交互。刷新后清空，不录音、不识别、不保存、不下载。'),
    }),
  );
  footer.append(information.element, footerButtons);
  shell.append(form, footer);
  const intro = createHomeIntro(shell);
  const activation = createGoActivation(shell, start.button);
  let wasComplete = false;

  function render() {
    const complete = Boolean(state.observer.trim() && state.target.trim());
    const busy = runtime ? runtime.busy : state.mode === 'busy';
    shell.dataset.previewState = state.mode;
    shell.setAttribute('aria-busy', String(Boolean(busy)));
    start.setState({ disabled: !complete || busy || Boolean(runtime?.blocked), busy, preserveAppearance: !!runtime?.quietStart && busy && complete });
    observer.input.readOnly = target.input.readOnly = Boolean(runtime?.locked || busy);
    observer.setError(state.mode === 'error' ? '模拟错误：请填写观察者后再试。' : '');
    target.setError('');
    help.textContent = runtime?.quietStart && busy ? '开始后，观察者与对象将锁定' : runtime?.help || (busy
      ? runtime ? '正在核对课堂状态，请稍候。' : '模拟忙碌：正在检查界面状态，暂不可开始。'
      : complete
        ? '开始后，观察者与对象将锁定'
        : '请先填写观察者和观察对象');
    if (runtime) feedback.show(runtime.message || '', runtime.tone || 'info');
    if (complete && !wasComplete && !busy) { intro.stop(); activation.play(); }
    if (!complete || busy) activation.stop();
    wasComplete = complete;
    onStateChange({ ...state, complete });
  }

  function updateValue(key, value) {
    if (runtime?.locked || runtime?.busy) return;
    state[key] = value;
    state.mode = state.observer.trim() && state.target.trim() ? 'filled' : 'empty';
    feedback.show('');
    render();
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (start.button.disabled || runtime?.busy || runtime?.blocked) return;
    intro.stop(); activation.stop();
    if (onStart) onStart({ observer: state.observer.trim(), target: state.target.trim() });
    else feedback.show('仅界面演示，尚未开始观察。填写内容仍可修改，刷新后清空。');
  });

  function setScenario(mode) {
    runtime = null;
    if (!['empty', 'filled', 'error', 'busy', 'start-error'].includes(mode)) return;
    intro.stop();
    state.mode = mode;
    state.observer = mode === 'empty' || mode === 'error' ? '' : 'demo';
    state.target = mode === 'empty' ? '' : '蓝3';
    observer.setValue(state.observer);
    target.setValue(state.target);
    feedback.show(mode === 'busy' ? '模拟状态：没有调用麦克风或执行任何检查。可切换状态或重置。' : mode === 'start-error' ? '模拟开始检查失败，尚未进入观察。填写内容已保留，可再次点击 Go 重试。' : '', mode === 'start-error' ? 'error' : 'info');
    information.show('');
    render();
  }

  // Do not restore values from browser form history or a back/forward cache.
  function reset() { setScenario('empty'); }
  render();
  return { element: shell, setScenario, reset,
    setRuntimeState(next) {
      runtime = next;
      if (next.fields) {
        state.observer = next.fields.observer; state.target = next.fields.target;
        observer.setValue(state.observer); target.setValue(state.target);
      }
      state.mode = next.phase || 'empty'; render();
    },
    playIntro() { activation.stop(); return intro.play(); },
    playActivation() { if (!start.button.disabled) activation.play(); },
    destroy() { intro.destroy(); activation.destroy(); },
  };
}
