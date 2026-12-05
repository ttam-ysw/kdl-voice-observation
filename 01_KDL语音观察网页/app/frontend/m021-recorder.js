import { element } from './components.js';
import { glyph } from './m021-dialog.js';
import { createM021Paint } from './m021-paint.js';
import { captureOutcome, MIN_CAPTURE_MS, MAX_CAPTURE_MS } from './m021-capture-rules.js';
export { captureOutcome } from './m021-capture-rules.js';

/** Adapter owns audio and storage. Only adapter.begin resolving can signal actual capture. */
export function createM021Recorder({ adapter, announce = () => {}, onNotice = () => {}, onState = () => {}, now = () => performance.now(), paint = false }) {
  const root = element('div', { className: 'm021-recorder', testId: 'recorder' });
  const button = element('button', { type: 'button', className: 'm021-record-button', testId: 'record-button', 'data-motion': 'none' });
  const visual = element('span', { className: 'm021-record-surface' });
  const label = element('span', { className: 'm021-record-label' });
  const icon = element('span', { className: 'm021-record-icon', 'aria-hidden': 'true' }); icon.append(glyph('mic'));
  const text = element('span'); label.append(icon, text);
  const wave = element('span', { className: 'obs-wave m021-wave', 'aria-hidden': 'true' });
  for (let i = 0; i < 47; i++) { const bar = element('i'); bar.style.setProperty('--wave-height', `${6 + Math.sin(i * 1.7) ** 2 * 14}px`); bar.style.setProperty('--wave-delay', `${-i * 31}ms`); wave.append(bar); }
  const hint = element('span', { className: 'm021-slide-hint', text: '滑出后松手取消', 'aria-hidden': 'true' });
  const boundary = element('div', { className: 'm021-cancel-boundary', 'aria-hidden': 'true', hidden: '' });
  const floatingTime = element('span', { className: 'm021-floating-time', testId: 'recording-time', 'aria-hidden': 'true', hidden: '' });
  visual.append(label, wave, hint); button.append(visual); root.append(button, boundary, floatingTime);
  let pointerPosition = null;
  function positionTime() {
    if (floatingTime.hidden) return;
    const r = root.getBoundingClientRect(), b = button.getBoundingClientRect(), v = visualViewport;
    const point = pointerPosition || { x: b.left + b.width / 2, y: b.top };
    const left = v?.offsetLeft || 0, top = v?.offsetTop || 0, width = v?.width || innerWidth;
    const half = floatingTime.offsetWidth / 2;
    const x = Math.max(left + half + 8, Math.min(point.x, left + width - half - 8));
    const y = Math.max(top + floatingTime.offsetHeight + 8, point.y - 32);
    floatingTime.style.left = `${x - r.left}px`; floatingTime.style.top = `${y - r.top}px`;
  }
  const pigment = paint ? createM021Paint(root, button, paint === true ? {} : paint) : null;
  let phase = 'unprepared', held = null, key = null, bounds, ticket = 0, attempt = null, started = 0, elapsed = 0, timer, limitTimer, alive = true, locked = false, cleanupError = false, cancelling = false, cancelArmed = false;
  const labels = { unprepared: '准备录音', preparing: '正在准备录音', ready: '按住说话', starting: '正在开始录音', recording: '正在录音 · 可以讲话', saving: '正在保存', cancelled: '', failed: '重新准备录音', 'cancel-error': '重试取消清理' };
  let preparationLocked = false, inputReady;
  const afterCapture = () => inputReady === false ? 'failed' : 'ready';
  function render(next = phase) {
    const changed = next !== phase; phase = next; root.dataset.phase = phase; root.dataset.held = String(held !== null || key !== null);
    root.dataset.cancelArmed = String(cancelArmed);
    const blocked = ['unprepared', 'preparing', 'failed'].includes(phase) ? preparationLocked : locked;
    text.textContent = blocked && !['recording', 'starting', 'cancelled', 'saving'].includes(phase) ? '暂不可录音' : labels[phase];
    const seconds = `${(elapsed / 1000).toFixed(1)}s`;
    floatingTime.hidden = phase !== 'recording' || (held === null && key === null);
    floatingTime.textContent = seconds; positionTime();
    if (phase === 'recording') text.textContent = paint ? seconds : `${text.textContent} ${seconds}`;
    if (cancelArmed && ['starting', 'recording'].includes(phase)) text.textContent = '松手取消';
    hint.textContent = cancelArmed ? '移回继续录音' : '滑出后松手取消';
    button.disabled = blocked && !['recording', 'starting'].includes(phase) || ['preparing', 'saving', 'cancelled'].includes(phase);
    button.setAttribute('aria-label', cancelArmed ? '松手取消，移回继续录音' : phase === 'cancelled' ? '正在取消录音' : paint && phase === 'recording' ? `正在录音，${seconds}，松开结束，滑出后松手取消` : text.textContent); button.setAttribute('aria-pressed', String(phase === 'recording'));
    pigment?.setPhase(phase, { startedAt: started, elapsed });
    if (changed) { announce(labels[phase]); onState(phase); }
  }
  function releaseHold() { const old = held; held = null; key = null; pointerPosition = null; cancelArmed = false; boundary.hidden = true; if (old !== null && button.hasPointerCapture?.(old)) button.releasePointerCapture(old); render(); }
  function stopClock() { clearInterval(timer); clearTimeout(limitTimer); timer = limitTimer = null; }
  async function prepare() {
    if (preparationLocked || !['unprepared', 'failed'].includes(phase)) return;
    const own = ++ticket; onNotice(''); render('preparing');
    try { await adapter.prepare(); if (alive && own === ticket) render('ready'); }
    catch { if (alive && own === ticket) { render('failed'); onNotice('麦克风准备未完成，请检查权限后重试。'); announce('麦克风准备未完成，请检查权限后重试。'); } }
  }
  function setBounds() {
    const b = button.getBoundingClientRect(), v = visualViewport;
    bounds = { left: Math.max(v?.offsetLeft || 0, b.left - 24), right: Math.min((v?.offsetLeft || 0) + (v?.width || innerWidth), b.right + 24), top: Math.max(v?.offsetTop || 0, b.top - 24), bottom: Math.min((v?.offsetTop || 0) + (v?.height || innerHeight), b.bottom + 24) };
    Object.assign(boundary.style, { left: bounds.left + 'px', top: bounds.top + 'px', width: bounds.right - bounds.left + 'px', height: bounds.bottom - bounds.top + 'px' }); boundary.hidden = false;
  }
  const outside = e => bounds && (e.clientX < bounds.left || e.clientX > bounds.right || e.clientY < bounds.top || e.clientY > bounds.bottom);
  async function begin() {
    const own = ++ticket; attempt = `capture-${own}`; elapsed = 0; onNotice(''); render('starting');
    try {
      const result = await adapter.begin(attempt);
      if (!alive || own !== ticket) return;
      started = Number.isFinite(result?.startedAt) ? result.startedAt : now(); render('recording');
      const clock = () => { elapsed = Math.max(0, now() - started); if (elapsed >= MAX_CAPTURE_MS) void finish('max-duration'); else render(); };
      timer = setInterval(clock, 80);
      limitTimer = setTimeout(() => void finish('max-duration'), Math.max(0, MAX_CAPTURE_MS - (now() - started)));
    } catch { if (alive && own === ticket) { stopClock(); releaseHold(); render('failed'); onNotice('录音没有开始，请重新准备。'); announce('录音没有开始，请重新准备。'); } }
  }
  async function cancel() {
    if (cancelling || !['starting', 'recording', 'cancel-error'].includes(phase)) return;
    elapsed = phase === 'recording' ? Math.max(0, now() - started) : 0;
    cancelling = true; ++ticket; stopClock(); cleanupError = false; render('cancelled'); boundary.hidden = true;
    const visualSettled = pigment?.settleCancellation(elapsed < MIN_CAPTURE_MS);
    try { await adapter.cancel(attempt); }
    catch { cleanupError = true; }
    await visualSettled;
    cancelling = false; if (!alive) return;
    if (cleanupError) { render('cancel-error'); onNotice('取消后的临时内容尚未清理，不会提交识别。请重试清理。'); announce('取消后的临时内容尚未清理，不会提交识别。请重试清理。'); }
    else if (held === null && key === null) { onNotice(''); render(afterCapture()); }
  }
  async function finish(reason = 'release') {
    if (!['recording', 'starting'].includes(phase)) { releaseHold(); return; }
    elapsed = phase === 'recording' ? Math.max(0, now() - started) : 0;
    if (phase === 'starting' || captureOutcome(elapsed, reason) === 'cancel') { const job = cancel(); releaseHold(); await job; return; }
    ++ticket; stopClock(); releaseHold(); render('saving');
    try { await adapter.finish(attempt, elapsed, captureOutcome(elapsed, reason), reason); if (alive) render(afterCapture()); }
    catch { if (alive) { render('failed'); onNotice('本次保存未完成，请处理待办。'); announce('本次保存未完成，请处理待办。'); } }
  }
  async function interrupt() {
    if (phase === 'preparing') { ++ticket; void adapter.cancel(null); render('unprepared'); return; }
    if (phase === 'starting') { ++ticket; void adapter.interrupt?.(attempt); releaseHold(); render('unprepared'); return; }
    if (phase === 'recording') await finish('interrupted'); else releaseHold();
  }
  const down = e => { if (e.button !== 0 || !e.isPrimary || phase !== 'ready' || locked || held !== null || key !== null) return; e.preventDefault(); button.focus({ preventScroll: true }); held = e.pointerId; pointerPosition = { x: e.clientX, y: e.clientY }; pigment?.press(e.clientX, e.clientY); setBounds(); button.setPointerCapture?.(held); void begin(); };
  const move = e => {
    if (e.pointerId !== held || !['starting', 'recording'].includes(phase)) return;
    pointerPosition = { x: e.clientX, y: e.clientY }; positionTime();
    const next = !!outside(e);
    if (next !== cancelArmed) { cancelArmed = next; render(); announce(next ? '松手取消，移回继续录音' : '继续录音'); }
    if (!next) pigment?.move(e.clientX, e.clientY);
  };
  const up = e => { if (e.pointerId !== held) return; if (outside(e) && ['starting', 'recording'].includes(phase)) { const job = cancel(); releaseHold(); void job; } else if (['cancelled', 'cancel-error'].includes(phase)) { releaseHold(); if (!cancelling && !cleanupError && phase === 'cancelled') render(afterCapture()); } else void finish(); };
  const pointerCancel = e => { if (e.pointerId === held) void interrupt(); };
  const click = e => { e.preventDefault(); if (phase === 'cancel-error') void cancel(); else void prepare(); };
  const keydown = e => { if (e.key === 'Escape' && ['starting', 'recording'].includes(phase)) { e.preventDefault(); const job = cancel(); releaseHold(); void job; return; } if (![' ', 'Enter'].includes(e.key) || phase !== 'ready' || locked) return; e.preventDefault(); if (e.repeat || key !== null || held !== null) return; key = e.key; pigment?.press(); void begin(); };
  const keyup = e => { if (e.key === key) { e.preventDefault(); void finish(); } };
  const hidden = () => { if (document.hidden) void interrupt(); };
  // Browser permission prompts can blur/resize a visible page. Keep the same
  // preparation alive; visibilitychange still cancels actual background work.
  const blur = () => { if (held !== null || key !== null) void interrupt(); };
  const events = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: pointerCancel, lostpointercapture: pointerCancel, click, keydown, keyup, contextmenu: e => e.preventDefault() };
  for (const [event, fn] of Object.entries(events)) button.addEventListener(event, fn);
  document.addEventListener('visibilitychange', hidden); window.addEventListener('blur', blur); window.addEventListener('resize', blur);
  render();
  return { element: root, button, snapshotPaint: () => pigment?.snapshot(), getState: () => ({ phase, held, elapsed, attempt, cancelArmed }),
    setLocked(value, { preparationLocked: prepareLock = value } = {}) { if (locked !== !!value || preparationLocked !== !!prepareLock) { locked = !!value; preparationLocked = !!prepareLock; render(); } },
    setAvailability(value) {
      if (typeof value !== 'boolean' || inputReady === value) return;
      inputReady = value;
      if (!value && phase === 'ready') render('failed');
      else if (value && ['unprepared', 'failed'].includes(phase)) render('ready');
    }, interrupt, async prepare() { await prepare(); },
    setPrepared() { if (alive && ['unprepared', 'failed'].includes(phase)) render('ready'); },
    setUnprepared() { if (alive && ['ready', 'failed'].includes(phase)) render('unprepared'); },
    destroy() { alive = false; ++ticket; stopClock(); void adapter.interrupt?.(attempt); releaseHold(); pigment?.destroy(); for (const [event, fn] of Object.entries(events)) button.removeEventListener(event, fn); document.removeEventListener('visibilitychange', hidden); window.removeEventListener('blur', blur); window.removeEventListener('resize', blur); } };
}
