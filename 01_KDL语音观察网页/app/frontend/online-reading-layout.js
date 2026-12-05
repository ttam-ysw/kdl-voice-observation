import { element } from './components.js';

export function animateReadingSurface(node, direction = 1) {
  node.getAnimations?.().forEach(animation => animation.cancel());
  if (!node.isConnected || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // Keep the entrance inside the space released by scaling, including while
  // animation is running on a narrow phone. No content clipping is needed.
  const travel = Math.min(10, node.clientWidth * .006);
  node.animate([{ opacity: .25, transform: `translateX(${direction * travel}px) scale(.985)` }, { opacity: 1, transform: 'translateX(0) scale(1)' }],
    { duration: 220, easing: 'cubic-bezier(.2,.75,.25,1)', fill: 'none' });
}

// These controls only change which existing content is visible. They never
// change a source, a selection, or a saved record.
export function pageControls({ count, index = 0, onChange, key = 'online-pages', label = '页' }) {
  const root = element('nav', { className: 'online-page-controls', 'aria-label': label + '切换', testId: key });
  const previous = element('button', { type: 'button', className: 'online-button', text: '←', 'aria-label': '上一' + label, testId: key + '-previous' });
  const next = element('button', { type: 'button', className: 'online-button', text: '→', 'aria-label': '下一' + label, testId: key + '-next' });
  const select = element('select', { 'aria-label': '选择' + label, testId: key + '-select' });
  for (let i = 0; i < Math.max(1, count); i++) select.append(element('option', { value: String(i), text: `${i + 1} / ${Math.max(1, count)} ${label}` }));
  function update(value) {
    index = Math.max(0, Math.min(Math.max(0, count - 1), value));
    select.value = String(index); previous.disabled = index === 0; next.disabled = index >= count - 1;
  }
  previous.dataset.press = next.dataset.press = 'soft';
  previous.addEventListener('click', () => onChange(index - 1)); next.addEventListener('click', () => onChange(index + 1));
  select.addEventListener('change', () => onChange(Number(select.value)));
  root.append(previous, select, next); update(index);
  return { element: root, update };
}

export function pagedItems(host, items, { key, state = { index: 0 }, size = 1, label = '张', beforeChange = () => {} } = {}) {
  const stage = element('div', { className: 'online-page-stage online-scroll-list', testId: key + '-stage', tabindex: '0', 'aria-label': label + '列表' });
  stage.append(...items); host.append(stage);
  items.forEach(item => { item.hidden = false; });
  const savedScroll = state.scrollTop || 0;
  let restored = false;
  stage.addEventListener('pointerdown', () => { state.scrollTop = stage.scrollTop; }, { passive: true });
  stage.addEventListener('scroll', () => { if (restored && stage.isConnected && stage.clientHeight) state.scrollTop = stage.scrollTop; }, { passive: true });
  requestAnimationFrame(() => { stage.scrollTop = savedScroll; restored = true; });
  host.classList.add('online-paged-items');
  return { show(index) { beforeChange(); items[index]?.scrollIntoView({ block: 'nearest' }); }, stage, controls: null };
}

export function taskPanels(panels, { key, state = { index: 0 }, label = '内容', onChange = () => {} } = {}) {
  const root = element('div', { className: 'online-task-panels', testId: key });
  const navigation = element('nav', { className: 'online-task-tabs', 'aria-label': label });
  const stage = element('div', { className: 'online-task-stage' });
  const buttons = [];
  function show(index, motion = true) {
    const previous = state.index; state.index = Math.max(0, Math.min(panels.length - 1, index));
    panels.forEach((panel, i) => { panel.node.hidden = i !== state.index; buttons[i].setAttribute('aria-pressed', String(i === state.index)); });
    root.dataset.active = String(state.index); onChange(state.index);
    if (motion && state.index !== previous) animateReadingSurface(panels[state.index].node, Math.sign(state.index - previous));
  }
  panels.forEach((panel, i) => {
    const button = element('button', { type: 'button', className: 'online-button', text: panel.label, testId: key + '-' + i, 'data-tone': panel.tone || ['green', 'blue', 'red'][i % 3] });
    button.dataset.press = 'soft'; button.addEventListener('click', () => show(i)); buttons.push(button); navigation.append(button);
    panel.node.classList.add('online-task-panel'); panel.node.dataset.tone = panel.tone || ['green', 'blue', 'red'][i % 3]; stage.append(panel.node);
  });
  root.append(navigation, stage); root.showPanel = show; show(state.index);
  return { element: root, show };
}

export function readingPages(text, { key, testId, refs = [], markTestId, chars = 120, className = 'online-material-text' } = {}) {
  const root = element('div', { className: 'online-reading-pages', testId: key });
  const points = [...String(text || '')], ranges = []; let start = 0, units = 0;
  for (let i = 0; i < points.length; i++) {
    const cost = points[i] === '\n' ? 20 : 1;
    if (i > start && units + cost > chars) { ranges.push([start, i]); start = i; units = 0; }
    units += cost;
  }
  ranges.push([start, points.length]);
  const count = ranges.length;
  let index = refs.length ? Math.max(0, ranges.findIndex(([start, end]) => refs[0].start >= start && refs[0].start < end)) : 0;
  const paragraph = element('p', { className, testId });
  function show(next) {
    const previous = index; index = Math.max(0, Math.min(count - 1, next)); paragraph.replaceChildren();
    const [first, last] = ranges[index];
    for (let start = first; start < last;) {
      const marked = refs.some(ref => start >= ref.start && start < ref.end); let end = start + 1;
      while (end < last && refs.some(ref => end >= ref.start && end < ref.end) === marked) end++;
      const value = points.slice(start, end).join('');
      paragraph.append(marked ? element('mark', { text: value, ...(markTestId ? { testId: markTestId } : {}) }) : document.createTextNode(value)); start = end;
    }
    controls.update(index); root.dataset.page = String(index); root.dataset.pageCount = String(count);
    if (index !== previous) animateReadingSurface(paragraph, Math.sign(index - previous));
  }
  const controls = pageControls({ count, index, onChange: show, key: key + '-pages', label: '页' });
  root.append(paragraph); if (count > 1) root.append(controls.element); show(index);
  return root;
}

export function pagedChoices(field, { key, size = 2 } = {}) {
  const items = [...field.children].filter(node => node.tagName === 'LABEL');
  if (items.length <= size) return;
  pagedItems(field, items, { key, size, label: '组' });
}
