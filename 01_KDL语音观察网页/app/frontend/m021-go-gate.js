/** Shared Go prerequisite lifecycle; the Demo injects a fictional device. */
export function createM021GoGate({ prepare, enter, release = () => {}, onChange = () => {}, timeoutMs = 15000 }) {
  let active = null, serial = 0, disposed = false;
  const failure = error => error?.name === 'NotAllowedError' || error?.code === 'NotAllowedError' ? '请允许麦克风权限，再点 Go 重试。'
    : error?.code === 'PREPARE_TIMEOUT' ? '麦克风连接超时，请点 Go 重试。' : '麦克风未准备好，请点 Go 重试。';
  async function run(fields) {
    if (disposed || active || !fields.observer.trim() || !fields.target.trim()) return false;
    const own = ++serial, abort = new AbortController(); active = abort;
    let timer;
    onChange({ busy: true, fields, message: '' });
    try {
      // Invoke immediately within the click gesture; do not await storage or animation first.
      const preparation = prepare(abort.signal);
      await Promise.race([preparation, new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error(), { code: 'PREPARE_TIMEOUT' })), timeoutMs);
        abort.signal.addEventListener('abort', () => reject(Object.assign(new Error(), { name: 'AbortError' })), { once: true });
      })]);
      clearTimeout(timer);
      if (disposed || own !== serial || abort.signal.aborted) return false;
      await enter(fields);
      return true;
    } catch (error) {
      if (own !== serial || disposed) return false;
      abort.abort(); release(); onChange({ busy: false, fields, message: failure(error) }); return false;
    } finally { clearTimeout(timer); if (own === serial) active = null; }
  }
  function cancel(message = '操作已中断，请点 Go 重试。') {
    if (!active) return;
    serial++; active.abort(); active = null; release(); onChange({ busy: false, message });
  }
  return { run, cancel, get busy() { return !!active; }, destroy() { disposed = true; cancel(); } };
}
