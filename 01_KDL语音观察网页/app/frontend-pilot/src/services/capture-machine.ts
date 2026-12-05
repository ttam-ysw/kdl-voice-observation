import type { ObservationCaptureAdapter } from './observation-view.ts';

export type CapturePhase = 'unprepared' | 'preparing' | 'ready' | 'starting' | 'recording' | 'saving' | 'cancelled' | 'failed' | 'cancel-error';
export interface CaptureState {
  phase: CapturePhase; held: number | null; key: string | null; startedAt: number; elapsed: number;
  attempt: string | null; cancelArmed: boolean; locked: boolean; preparationLocked: boolean;
  notice: string; label: string; disabled: boolean; ariaLabel: string;
}
export interface CaptureVisual {
  press?(): void;
  setPhase?(phase: CapturePhase, timing: { startedAt: number; elapsed: number }): void;
  settleCancellation?(short: boolean): void | Promise<void>;
  releaseHold?(): void;
}
export interface CaptureMachineOptions {
  adapter: ObservationCaptureAdapter;
  announce?: (message: string) => void;
  onNotice?: (message: string) => void;
  onState?: (phase: CapturePhase) => void;
  now?: () => number;
  visual?: CaptureVisual;
}
const labels: Record<CapturePhase, string> = {
  unprepared: '正在连接麦克风', preparing: '正在连接麦克风', ready: '按住说话', starting: '正在开始录音',
  recording: '正在录音 · 可以讲话', saving: '正在保存', cancelled: '', failed: '检查麦克风', 'cancel-error': '重试取消清理',
};
export function captureOutcome(elapsed: number, reason = 'release'): 'cancel' | 'save' | 'review' {
  if (reason === 'cancel' || reason === 'release' && elapsed < 800) return 'cancel';
  if (reason !== 'release' || elapsed >= 25_000) return 'review';
  return 'save';
}

/** Owns input identity, asynchronous epochs and clocks; Vue owns geometry and paint. */
export function createCaptureMachine({ adapter, announce = () => {}, onNotice = () => {}, onState = () => {}, now = () => performance.now(), visual }: CaptureMachineOptions) {
  let phase: CapturePhase = 'unprepared', held: number | null = null, key: string | null = null;
  let ticket = 0, attempt: string | null = null, started = 0, elapsed = 0, alive = true;
  let locked = false, preparationLocked = false, cleanupError = false, cancelling = false, cancelArmed = false;
  let inputReady: boolean | undefined, notice = '';
  let timer: ReturnType<typeof setInterval> | undefined, limitTimer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<(state: CaptureState) => void>();
  const afterCapture = (): CapturePhase => inputReady === false ? 'failed' : 'ready';
  function getState(): CaptureState {
    const blocked = ['unprepared', 'preparing', 'failed'].includes(phase) ? preparationLocked : locked;
    let label = blocked && !['recording', 'starting', 'cancelled', 'saving'].includes(phase) ? '暂不可录音' : labels[phase];
    if (cancelArmed && ['starting', 'recording'].includes(phase)) label = '松手取消';
    const seconds = `${(elapsed / 1000).toFixed(1)}s`;
    return { phase, held, key, startedAt: started, elapsed, attempt, cancelArmed, locked, preparationLocked, notice, label,
      disabled: blocked && !['recording', 'starting'].includes(phase) || ['saving', 'cancelled'].includes(phase),
      ariaLabel: cancelArmed ? '松手取消，移回继续录音' : phase === 'cancelled' ? '正在取消录音'
        : phase === 'recording' ? `正在录音，${seconds}，松开结束，滑出后松手取消` : label };
  }
  function render(next = phase) {
    const changed = next !== phase; phase = next;
    if (!alive) return;
    visual?.setPhase?.(phase, { startedAt: started, elapsed });
    if (changed) { announce(labels[phase]); onState(phase); }
    const state = getState(); for (const listener of listeners) listener(state);
  }
  function setNotice(value: string) { notice = value; onNotice(value); }
  function failure(value: string) { setNotice(value); announce(value); }
  function releaseHold() { held = null; key = null; cancelArmed = false; visual?.releaseHold?.(); render(); }
  function stopClock() { clearInterval(timer); clearTimeout(limitTimer); timer = limitTimer = undefined; }
  async function prepare() {
    if (preparationLocked || !['unprepared', 'failed'].includes(phase)) return;
    const own = ++ticket; setNotice(''); render('preparing');
    try {
      await adapter.prepare();
      if (!alive || own !== ticket) return;
      render('ready');
      if (held !== null || key !== null) {
        if (locked || preparationLocked) releaseHold();
        else if (!cancelArmed) void begin();
      }
    } catch { if (alive && own === ticket) { releaseHold(); render('failed'); failure('麦克风准备未完成，请检查权限后重试。'); render(); } }
  }
  const acceptsHold = () => alive && !locked && held === null && key === null &&
    (phase === 'ready' || !preparationLocked && ['unprepared','preparing','failed'].includes(phase));
  function startHeldInput() {
    visual?.press?.();
    if (phase === 'ready') void begin();
    else if (phase === 'preparing') render();
    else void prepare();
  }
  async function begin() {
    const own = ++ticket; attempt = `capture-${own}`; elapsed = 0; setNotice(''); render('starting');
    try {
      const result = await adapter.begin(attempt);
      if (!alive || own !== ticket) return;
      started = result && typeof result.startedAt === 'number' && Number.isFinite(result.startedAt) ? result.startedAt : now(); render('recording');
      const clock = () => { elapsed = Math.max(0, now() - started); if (elapsed >= 25_000) void finish('max-duration'); else render(); };
      timer = setInterval(clock, 80);
      limitTimer = setTimeout(() => void finish('max-duration'), Math.max(0, 25_000 - (now() - started)));
    } catch { if (alive && own === ticket) { stopClock(); releaseHold(); render('failed'); failure('录音没有开始，请重新准备。'); render(); } }
  }
  async function cancel() {
    if (cancelling || !['starting', 'recording', 'cancel-error'].includes(phase)) return;
    elapsed = phase === 'recording' ? Math.max(0, now() - started) : 0;
    cancelling = true; ++ticket; stopClock(); cleanupError = false; render('cancelled');
    const settled = visual?.settleCancellation?.(elapsed < 800);
    try { await adapter.cancel(attempt); } catch { cleanupError = true; }
    await settled;
    cancelling = false; if (!alive) return;
    if (cleanupError) { render('cancel-error'); failure('取消后的临时内容尚未清理，不会提交识别。请重试清理。'); render(); }
    else if (held === null && key === null) { setNotice(''); render(afterCapture()); }
  }
  async function finish(reason = 'release') {
    if (!['recording', 'starting'].includes(phase)) { releaseHold(); return; }
    elapsed = phase === 'recording' ? Math.max(0, now() - started) : 0;
    const outcome = captureOutcome(elapsed, reason);
    if (phase === 'starting' || outcome === 'cancel') { const job = cancel(); releaseHold(); await job; return; }
    ++ticket; stopClock(); releaseHold(); render('saving');
    try { await adapter.finish(attempt, elapsed, outcome, reason); if (alive) render(afterCapture()); }
    catch { if (alive) { render('failed'); failure('本次保存未完成，请处理待办。'); render(); } }
  }
  async function interrupt() {
    if (phase === 'preparing') { ++ticket; releaseHold(); try { await adapter.cancel(null); if (alive) render('unprepared'); } catch { if (alive) { render('cancel-error'); failure('取消准备尚未确认，请重试清理。'); render(); } } return; }
    if (phase === 'starting') { ++ticket; try { await adapter.interrupt?.(attempt); releaseHold(); if (alive) render('unprepared'); } catch { releaseHold(); if (alive) { render('cancel-error'); failure('开始录音的中断结果尚未确认，请重试清理。'); render(); } } return; }
    if (phase === 'recording') await finish('interrupted'); else releaseHold();
  }
  return {
    getState,
    subscribe(listener: (state: CaptureState) => void) { listeners.add(listener); listener(getState()); return () => { listeners.delete(listener); }; },
    press(pointerId: number) {
      if (!acceptsHold()) return false;
      held = pointerId; startHeldInput(); return true;
    },
    drag(pointerId: number, outside: boolean) {
      if (pointerId !== held || !['preparing', 'ready', 'starting', 'recording'].includes(phase)) return;
      if (outside !== cancelArmed) { cancelArmed = outside; render(); announce(outside ? '松手取消，移回继续录音' : '继续录音'); }
      if (!outside && phase === 'ready' && !locked) void begin();
    },
    async release(pointerId: number, outside = false) {
      if (pointerId !== held) return;
      if (outside && ['starting', 'recording'].includes(phase)) { const job = cancel(); releaseHold(); await job; }
      else if (['cancelled', 'cancel-error'].includes(phase)) { releaseHold(); if (!cancelling && !cleanupError && phase === 'cancelled') render(afterCapture()); }
      else await finish();
    },
    pointerCancel(pointerId: number) { if (pointerId === held) { if (phase === 'preparing') releaseHold(); else return interrupt(); } return Promise.resolve(); },
    keyDown(value: string, repeat = false) {
      if (value === 'Escape' && ['starting', 'recording'].includes(phase)) { const job = cancel(); releaseHold(); void job; return true; }
      if (![' ', 'Enter'].includes(value) || !acceptsHold() || repeat) return false;
      key = value; startHeldInput(); return true;
    },
    async keyUp(value: string) { if (value === key) await finish(); },
    async click() { if (phase === 'cancel-error') await cancel(); else await prepare(); },
    interrupt,
    blur() { if (held !== null || key !== null) { if (phase === 'preparing') releaseHold(); else void interrupt(); } },
    setLocked(value: boolean, { preparationLocked: prepareLock = value } = {}) { if (locked !== value || preparationLocked !== prepareLock) { locked = value; preparationLocked = prepareLock; render(); } },
    setAvailability(value: boolean) { if (inputReady === value) return; inputReady = value; if (!value && phase === 'ready') render('failed'); else if (value && ['unprepared', 'failed'].includes(phase)) render('ready'); },
    setPrepared() { if (alive && ['unprepared', 'failed'].includes(phase)) render('ready'); },
    setUnprepared() { if (alive && ['ready', 'failed'].includes(phase)) render('unprepared'); },
    prepare,
    destroy() { alive = false; ++ticket; stopClock(); void adapter.interrupt?.(attempt); releaseHold(); listeners.clear(); },
  };
}
