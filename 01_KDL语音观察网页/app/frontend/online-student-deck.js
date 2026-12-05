import { motionTokens } from './interaction-tokens.js';
import { createCardWave } from './card-wave.js';

const PAGE_SIZE = 5;
const ease = motionTokens.land, glide = motionTokens.glide;
const selected = (card, state) => Object.hasOwn(card, 'selected') ? !!card.selected : state.selectedId === card.id;

/** Page-specific adapter for the accepted M027 phone cards.
 * Geometry and motion come from fusion-card-portal.js:updateDeck,
 * dealCandidates and flipCandidates. No business or persistence adapter is used.
 *
 * CSS contract: .online-student-fan is a relative, perspective:900px deck;
 * .candidate-card is absolute, 100x162px (92x154px below 350px), positioned
 * by --left/--top and rotate(--angle) translateY(--pull), origin 50% 90%.
 * .card-turn preserves 3D; .card-face covers it, with backface hidden;
 * .face-back rotates 180deg. Keep the existing 16px card radius and tone tokens.
 */
export function createOnlineStudentDeck({ cards = [], pageState = {}, animateEntrance = false, onSelect, label = '观察对象' } = {}) {
  const descriptors = [...cards];
  if (descriptors.some(card => !card || typeof card.id !== 'string') || new Set(descriptors.map(card => card.id)).size !== descriptors.length)
    throw TypeError('Online student cards need unique string IDs.');
  let pageCount = Math.ceil(descriptors.length / PAGE_SIZE), wave;
  let index = Math.max(0, Math.min(pageCount - 1, Number.isInteger(pageState.index) ? pageState.index : 0));
  if (!pageCount) index = 0;
  pageState.index = index;
  let side = index % 2, destroyed = false, phase = 'idle', ticket = 0, selecting = false;
  let entrancePending = !!animateEntrance, layoutSignature = '', pendingPage = null, frame;
  const animations = new Set(), preference = matchMedia('(prefers-reduced-motion: reduce)');
  const element = document.createElement('section'); element.className = 'online-student-deck';
  element.setAttribute('aria-label', label); element.dataset.page = String(index); element.dataset.motionState = 'idle';
  const toolbar = document.createElement('div'); toolbar.className = 'candidate-toolbar online-student-toolbar';
  const range = document.createElement('span'); range.className = 'candidate-range online-caption';
  range.setAttribute('role', 'status'); range.setAttribute('aria-live', 'polite'); toolbar.append(range);
  const deck = document.createElement('div'); deck.className = 'deck online-student-fan'; deck.setAttribute('aria-label', label + '卡牌');
  element.append(toolbar, deck);
  const controls = [], slots = [];
  const descriptorAt = (page, slot) => descriptors[page * PAGE_SIZE + slot];
  function control(text, className, delta) {
    const button = document.createElement('button'); button.type = 'button';
    button.className = 'online-button ' + className; button.textContent = text; button.dataset.motion = 'none';
    const click = () => { const target = pendingPage?.index ?? index; void flipTo(pageCount === 2 ? 1 - target : target + delta); };
    button.addEventListener('click', click); toolbar.append(button); controls.push({ button, click, delta });
    return button;
  }
  function refreshToolbar() {
    for (const { button, click } of controls) { button.removeEventListener('click', click); button.remove(); }
    controls.length = 0;
    if (pageCount === 2) control('翻转', 'flip-candidates online-deck-flip', 1);
    else if (pageCount > 2) { control('上一组', 'online-deck-previous', -1); control('下一组', 'online-deck-next', 1); }
  }
  function createSlot(slot, adopted) {
    const button = adopted || document.createElement('button'); button.type = 'button';
    button.className = 'subject-card candidate-card'; button.dataset.mode = 'select'; button.dataset.motion = 'none';
    button.removeAttribute('style');
    let turn = button.querySelector('.card-turn');
    if (!turn) { turn = document.createElement('span'); turn.className = 'card-turn'; button.replaceChildren(turn); }
    const faces = [0, 1].map(faceSide => {
      let face = turn.children[faceSide];
      if (!face) { face = document.createElement('span'); face.append(document.createElement('small'), document.createElement('strong'), document.createElement('em')); turn.append(face); }
      face.className = 'card-face ' + (faceSide ? 'face-back' : 'face-front');
      const [corner, number, caption] = face.children; corner.className = 'card-corner';
      return { face, corner, number, caption, card: null };
    });
    button.append(turn); deck.append(button); return { button, node: button, turn, faces, slot };
  }
  refreshToolbar();
  for (let slot = 0; slot < Math.min(PAGE_SIZE, descriptors.length); slot++) slots.push(createSlot(slot));
  function faceCard(item, faceSide, card) {
    const nodes = item.faces[faceSide]; nodes.card = card || null;
    const tone = ['green', 'blue', 'red'].includes(card?.tone) ? card.tone : 'red';
    nodes.face.className = 'card-face ' + (faceSide ? 'face-back' : 'face-front') + (card ? ' tone-' + tone : ' empty-face');
    if (card) nodes.face.dataset.faceSubject = card.id; else delete nodes.face.dataset.faceSubject;
    nodes.corner.textContent = card?.name || ''; nodes.number.textContent = card?.number ?? '';
    nodes.caption.textContent = card?.caption ?? (card && selected(card, pageState) ? '✓ 已选择' : '点按选择');
    nodes.face.classList.toggle('selected', !!card && selected(card, pageState));
    delete nodes.caption.dataset.testid;
    nodes.face.setAttribute('aria-hidden', String(faceSide !== side || !card));
  }
  function refreshControls() {
    const target = pendingPage?.index ?? index;
    element.dataset.page = String(index); element.dataset.targetPage = String(target); element.dataset.motionState = phase;
    range.textContent = descriptors.length ? `${label} ${target * PAGE_SIZE + 1}–${Math.min((target + 1) * PAGE_SIZE, descriptors.length)} / ${descriptors.length}` : `${label} 0 / 0`;
    toolbar.hidden = !descriptors.length;
    for (const { button, delta } of controls) {
      button.disabled = pageCount > 2 && (target + delta < 0 || target + delta >= pageCount);
      button.setAttribute('aria-label', pageCount === 2 ? `翻转，查看${target ? '前' : '后'}五个${label}` : `${delta < 0 ? '上一组' : '下一组'}${label}`);
    }
  }
  function syncSlots() {
    for (const item of slots) {
      const card = descriptorAt(index, item.slot);
      faceCard(item, side, card);
      const otherPage = pageCount === 2 ? 1 - index : Math.min(pageCount - 1, index + 1);
      faceCard(item, 1 - side, otherPage !== index ? descriptorAt(otherPage, item.slot) : null);
      item.button.hidden = !card; item.button.disabled = !card || !!card.disabled;
      item.button.dataset.subject = card?.id || '';
      item.button.dataset.studentId = card?.id || '';
      item.button.dataset.front = item.faces[0].card?.id || ''; item.button.dataset.back = item.faces[1].card?.id || '';
      if (card?.testId) item.button.dataset.testid = card.testId; else delete item.button.dataset.testid;
      if (card?.actionTestId) item.faces[side].caption.dataset.testid = card.actionTestId;
      item.button.setAttribute('aria-label', card ? `${card.number ?? ''}号 ${card.name || ''}，${card.caption || '点按选择'}` : '空卡位');
      item.turn.style.transform = `rotateY(${side * 180}deg)`;
    }
    refreshControls();
  }
  function cancelAnimations({ settle = true } = {}) {
    wave?.cancel(); ticket++; for (const animation of animations) animation.cancel(); animations.clear();
    if (settle && pendingPage) { index = pendingPage.index; side = pendingPage.side; pageState.index = index; }
    pendingPage = null; phase = 'idle'; deck.inert = false; delete deck.dataset.flipping;
    if (!destroyed) syncSlots();
  }
  function animate(node, frames, options) {
    if (preference.matches || typeof node.animate !== 'function') return Promise.resolve();
    const animation = node.animate(frames, { fill: 'both', ...options }); animations.add(animation);
    return animation.finished.catch(() => {});
  }
  function layout() {
    const width = deck.clientWidth || 342, height = deck.clientHeight;
    // These bounds and coordinates are unchanged from M027 updateDeck.
    const bounds = (w, h, angle, pull) => {
      const rad = angle * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
      const points = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => ({
        x: w / 2 + (x - w / 2) * cos - (y - h * .9 + pull) * sin,
        y: h * .9 + (x - w / 2) * sin + (y - h * .9 + pull) * cos,
      }));
      return { left: Math.min(...points.map(p => p.x)), right: Math.max(...points.map(p => p.x)), top: Math.min(...points.map(p => p.y)), bottom: Math.max(...points.map(p => p.y)) };
    };
    const w = slots[0]?.button.offsetWidth || 100, h = slots[0]?.button.offsetHeight || 162, n = slots.length;
    const spread = Math.min(55, Math.max(0, (width - w - 24 - 2 * Math.sin(Math.PI / 15) * (h * .9 + 40)) / Math.max(1, n - 1)));
    const poses = slots.map((item, i) => {
      const angle = n === 1 ? 0 : (i / (n - 1) - .5) * Math.min(24, (n - 1) * 12), arc = Math.abs(angle) * 1.2;
      const a = bounds(w, h, angle, 0), b = bounds(w, h, angle, -40);
      return { item, i, angle, x: i * spread, y: arc, left: i * spread + Math.min(a.left, b.left), right: i * spread + Math.max(a.right, b.right), top: arc + Math.min(a.top, b.top), bottom: arc + Math.max(a.bottom, b.bottom) };
    });
    const left = Math.min(0, ...poses.map(p => p.left)), right = Math.max(0, ...poses.map(p => p.right));
    const top = Math.min(0, ...poses.map(p => p.top)), bottom = Math.max(0, ...poses.map(p => p.bottom));
    const dx = (width - (right - left)) / 2 - left, dy = Math.max(6, (height - (bottom - top)) / 2) - top;
    for (const { item, i, angle, x, y } of poses) {
      const card = descriptorAt(index, item.slot), chosen = !!card && selected(card, pageState);
      item.button.style.zIndex = String(i); item.button.classList.toggle('selected', chosen);
      if (card && Object.hasOwn(card, 'selected')) {
        item.button.setAttribute('role', 'checkbox'); item.button.setAttribute('aria-checked', String(chosen)); item.button.removeAttribute('aria-pressed');
      } else {
        item.button.removeAttribute('role'); item.button.removeAttribute('aria-checked'); item.button.setAttribute('aria-pressed', String(chosen));
        if (card?.actionOnly) item.button.removeAttribute('aria-pressed');
      }
      if (card) item.button.setAttribute('aria-label', `${card.number ?? ''}号 ${card.name || ''}，${card.caption || '点按选择'}`);
      item.button.style.setProperty('--left', x + dx + 'px'); item.button.style.setProperty('--top', y + dy + 'px');
      item.button.style.setProperty('--angle', angle + 'deg'); item.button.style.setProperty('--pull', chosen ? '-32px' : '0px');
      for (const nodes of item.faces) {
        nodes.face.classList.toggle('selected', !!nodes.card && selected(nodes.card, pageState));
        nodes.caption.textContent = nodes.card?.caption ?? (nodes.card && selected(nodes.card, pageState) ? '✓ 已选择' : '点按选择');
      }
    }
  }
  async function deal() {
    const own = ++ticket; phase = 'dealing'; deck.inert = true; refreshControls();
    element.dataset.dealRuns = String(1 + Number(element.dataset.dealRuns || 0));
    const visible = slots.filter(item => !item.button.hidden).reverse();
    await Promise.all(visible.map(({ button }, i) => {
      const angle = parseFloat(button.style.getPropertyValue('--angle')), pull = parseFloat(button.style.getPropertyValue('--pull'));
      const x = deck.clientWidth - button.offsetLeft + 100;
      return animate(button, [
        { opacity: 1, transform: `translateX(${x}px) rotate(0deg) translateY(${pull}px)`, offset: 0, easing: glide },
        { opacity: 1, transform: `translateX(8px) rotate(${angle * .85}deg) translateY(${pull}px)`, offset: .72, easing: ease },
        { opacity: 1, transform: `translateX(-2px) rotate(${angle + .4}deg) translateY(${pull}px)`, offset: .9, easing: ease },
        { opacity: 1, transform: `translateX(0px) rotate(${angle}deg) translateY(${pull}px)`, offset: 1 },
      ], { duration: 560, delay: i * 70, easing: 'linear' });
    }));
    if (destroyed || own !== ticket) return;
    cancelAnimations(); layout();
  }
  function makeWave() {
    wave?.cancel();
    wave = createCardWave({ items: slots,
      paint(item, page, faceSide) { const card = descriptorAt(page, item.slot); faceCard(item, faceSide, card); return card; },
      pose(item, page) {
        const angle = item.button.style.getPropertyValue('--angle'), card = descriptorAt(page, item.slot);
        const pull = card && selected(card, pageState) ? -32 : 0;
        return { lift: 'rotate('+angle+') translateY('+(pull-56)+'px) scale(1.045)', lower: 'rotate('+angle+') translateY('+(pull-28)+'px) scale(1.02)', end: 'rotate('+angle+') translateY('+pull+'px)' };
      },
      onBusy() { phase = 'flipping'; deck.dataset.flipping = 'true'; deck.inert = true; refreshControls(); },
      onSettled(page) {
        if (destroyed) return;
        index = page; side = page % 2; pageState.index = index; pendingPage = null; phase = 'idle';
        for (const item of slots) { item.button.style.transform = ''; item.button.style.opacity = ''; }
        deck.inert = false; delete deck.dataset.flipping; syncSlots(); layout();
      },
    });
  }
  function flipTo(nextIndex) {
    const previousTarget = pendingPage?.index ?? index;
    if (destroyed || selecting || nextIndex < 0 || nextIndex >= pageCount || nextIndex === previousTarget) return;
    if (phase === 'dealing') cancelAnimations();
    pendingPage = { index: nextIndex, side: nextIndex % 2 }; refreshControls();
    wave.enqueue(nextIndex, nextIndex > previousTarget ? 1 : -1);
  }
  // Reconcile the visible fan by student identity. An extracted card can be
  // adopted again after receiving/withdrawing, without creating a replacement.
  function setCards(nextCards, adopted = new Map()) {
    if (destroyed) return;
    const existing = new Map(slots.map(item => [item.button.dataset.studentId, item.button]));
    cancelAnimations({ settle: false });
    descriptors.splice(0, descriptors.length, ...nextCards); pageCount = Math.ceil(descriptors.length / PAGE_SIZE);
    index = Math.max(0, Math.min(Math.max(0, pageCount - 1), pageState.index || 0)); side = index % 2; pageState.index = index;
    const wanted = descriptors.slice(index * PAGE_SIZE, index * PAGE_SIZE + PAGE_SIZE);
    const previous = [...slots]; slots.length = 0;
    for (const [i, card] of wanted.entries()) slots.push(createSlot(i, adopted.get(card.id) || existing.get(card.id)));
    for (const item of previous) if (!slots.some(slot => slot.button === item.button) && item.button.parentElement === deck) item.button.remove();
    refreshToolbar(); syncSlots(); layout(); makeWave();
  }
  async function click(event) {
    const button = event.target.closest('button.candidate-card'), item = slots.find(slot => slot.button === button);
    if (!item || destroyed || phase !== 'idle' || selecting || button.matches(':disabled')) return;
    const card = descriptorAt(index, item.slot); if (!card) return;
    if (typeof onSelect !== 'function') return;
    if (!Object.hasOwn(card, 'selected') && !card.actionOnly) pageState.selectedId = pageState.selectedId === card.id ? null : card.id;
    selecting = true;
    try {
      // Invoke the page's action now. Its synchronous controlled selection/caption
      // changes are reflected before awaiting any asynchronous business work.
      const result = onSelect?.(card, button); if (!destroyed) layout();
      await result; if (!destroyed) layout();
    } finally { selecting = false; }
  }
  function updateLayout() {
    if (destroyed) return;
    if (phase === 'idle') syncSlots();
    const signature = `${deck.clientWidth}:${deck.clientHeight}:${slots[0]?.button.offsetWidth}:${slots[0]?.button.offsetHeight}`;
    if (layoutSignature && signature !== layoutSignature && phase !== 'idle') cancelAnimations();
    layoutSignature = signature; layout();
    if (entrancePending && deck.isConnected && deck.clientWidth > 0 && deck.clientHeight > 0) {
      entrancePending = false; void deal();
    }
  }
  const resize = () => updateLayout();
  const reduce = () => { if (preference.matches) cancelAnimations(); updateLayout(); };
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  deck.addEventListener('click', click); window.addEventListener('resize', resize); preference.addEventListener('change', reduce);
  observer?.observe(deck); syncSlots(); layout(); makeWave(); frame = requestAnimationFrame(updateLayout);
  return { element, updateLayout, setCards, getCard: id => slots.find(item => item.button.dataset.studentId === id)?.button, destroy() {
    if (destroyed) return; destroyed = true; entrancePending = false; cancelAnimationFrame(frame); observer?.disconnect();
    window.removeEventListener('resize', resize); preference.removeEventListener('change', reduce); deck.removeEventListener('click', click);
    for (const { button, click } of controls) button.removeEventListener('click', click);
    cancelAnimations({ settle: false }); element.remove();
  } };
}
