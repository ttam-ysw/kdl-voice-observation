const demoHoldVoiceBindings = new WeakMap();

function renderHoldVoice({ disabled = false } = {}) {
  return '<button type="button" class="kdl-hold-voice" data-kdl-hold-voice data-hold-state="idle" aria-label="按住说话" aria-pressed="false"' +
    (disabled ? ' disabled' : '') + '><span class="kdl-hold-voice-surface">' +
    '<svg class="kdl-hold-voice-mic" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Z"/><path d="M19 11v1a7 7 0 0 1-14 0v-1m7 8v3m-3 0h6"/></svg>' +
    '<span class="kdl-hold-voice-copy"><span class="kdl-hold-voice-label" data-hold-label>按住说话</span><span class="kdl-hold-voice-hint" data-hold-hint>先报编号，再说表现</span></span>' +
    '<span class="kdl-hold-voice-live" data-hold-live aria-live="polite"></span></span></button>';
}

function mountHoldVoice(phone, { onComplete, onShort, onCancel } = {}) {
  demoHoldVoiceBindings.get(phone)?.();
  const button = phone.querySelector('[data-kdl-hold-voice]');
  if (!button || button.disabled) return;

  const label = button.querySelector('[data-hold-label]');
  const hint = button.querySelector('[data-hold-hint]');
  const live = button.querySelector('[data-hold-live]');
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let held = null;
  let timer = 0;

  function paint() {
    button.dataset.holdState = held ? (held.outside ? 'cancel' : 'holding') : 'idle';
    button.setAttribute('aria-pressed', String(Boolean(held)));
    label.textContent = held ? (held.outside ? '松手取消' : ((performance.now() - held.at) / 1000).toFixed(1) + ' 秒') : '按住说话';
    hint.textContent = held ? (held.outside ? '移回按钮继续' : '松开保存 · 滑出取消') : '先报编号，再说表现';
  }

  function begin(type, value) {
    if (held || button.disabled || !button.isConnected) return false;
    held = { type, value, at: performance.now(), rect: button.getBoundingClientRect(), outside: false };
    paint();
    live.textContent = '正在记录';
    timer = window.setInterval(paint, 100);
    return true;
  }

  function isOutside(event) {
    const box = held.rect;
    // Match the KDL recorder's 24 px tolerance around the actual button.
    return event.clientX < Math.max(0, box.left - 24) ||
      event.clientX > Math.min(innerWidth, box.right + 24) ||
      event.clientY < Math.max(0, box.top - 24) ||
      event.clientY > Math.min(innerHeight, box.bottom + 24);
  }

  function finish(result, announce = true) {
    const previous = held;
    if (!previous) return;
    held = null;
    window.clearInterval(timer);
    timer = 0;
    if (previous.type === 'pointer' && button.hasPointerCapture(previous.value)) {
      button.releasePointerCapture(previous.value);
    }
    paint();
    live.textContent = '';
    if (!announce || !button.isConnected) return;
    const durationMs = Math.round(performance.now() - previous.at);
    if (result === 'cancel') {
      live.textContent = '已取消记录';
      onCancel?.();
    } else if (durationMs < 250) {
      live.textContent = '请稍长按住再松开';
      onShort?.({ durationMs });
    } else {
      live.textContent = '已结束记录';
      onComplete?.({ durationMs });
    }
  }

  const ownsPointer = event => held?.type === 'pointer' && held.value === event.pointerId;
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || !begin('pointer', event.pointerId)) return;
    event.preventDefault();
    button.focus({ preventScroll: true });
    try { button.setPointerCapture(event.pointerId); } catch {}
  }, options);
  window.addEventListener('pointermove', event => {
    if (!ownsPointer(event)) return;
    const outside = isOutside(event);
    if (held.outside === outside) return;
    held.outside = outside;
    live.textContent = outside ? '松手取消' : '正在记录';
    paint();
  }, options);
  window.addEventListener('pointerup', event => {
    if (ownsPointer(event)) finish(isOutside(event) ? 'cancel' : 'complete');
  }, options);
  const cancelPointer = event => { if (ownsPointer(event)) finish('cancel'); };
  window.addEventListener('pointercancel', cancelPointer, options);
  button.addEventListener('lostpointercapture', cancelPointer, options);
  const isHoldKey = key => key === ' ' || key === 'Enter';
  button.addEventListener('keydown', event => {
    if (event.key === 'Escape' && held) {
      event.preventDefault();
      finish('cancel');
      return;
    }
    if (!isHoldKey(event.key)) return;
    event.preventDefault();
    if (!event.repeat) begin('key', event.key);
  }, options);
  button.addEventListener('keyup', event => {
    if (held?.type !== 'key' || held.value !== event.key) return;
    event.preventDefault();
    finish('complete');
  }, options);
  button.addEventListener('contextmenu', event => event.preventDefault(), options);
  const interrupt = () => finish('cancel', false);
  button.addEventListener('blur', interrupt, options);
  window.addEventListener('blur', interrupt, options);
  window.addEventListener('pagehide', interrupt, options);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) interrupt();
  }, options);
  demoHoldVoiceBindings.set(phone, () => {
    controller.abort();
    interrupt();
    demoHoldVoiceBindings.delete(phone);
  });
}
