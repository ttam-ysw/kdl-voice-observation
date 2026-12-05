const op = () => crypto.randomUUID();
const copy = value => structuredClone(value);
export function downloadArchive(bytes, fileName) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
  const a = document.createElement('a'); a.href = url; a.download = fileName; a.hidden = true;
  document.body.append(a);
  try { a.click(); } finally { a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
}

/** Keeps frozen operation identities while presenting one action per card. */
export function createM021ExportController({ sessionId, ledger, audio, confirm, cleanup, deliver = downloadArchive, onChange = () => {} }) {
  const services = { ledger, audio, confirm, cleanup };
  const values = Object.fromEntries(Object.keys(services).map(id => [id, { phase: 'recovering' }]));
  const identities = {}, openedAt = Date.now();
  let busy = false, live = true, cleanupPlan = null;
  const emit = () => { if (live) onChange(); };
  const apply = (id, value) => {
    // Bytes remain in the storage service; never copy archives into UI state.
    const { archiveBytes, ...metadata } = value;
    values[id] = metadata.conflict ? { ...metadata, phase: 'conflict' } : metadata;
    if (metadata.operationId) identities[id] = metadata.operationId;
  };
  function fail(id, error) { values[id] = { ...values[id], phase: 'unknown', error: error.message }; }
  async function inspect(id, userRequested = false) {
    apply(id, await services[id].inspect(sessionId, { openedAt, userRequested }));
  }
  async function recover() {
    if (busy || !live) return;
    busy = true; emit();
    try { for (const id of Object.keys(services)) { try { await inspect(id); } catch (e) { fail(id, e); } } }
    finally { busy = false; emit(); }
  }
  function snapshot() {
    const rows = {};
    for (const [id, v] of Object.entries(values)) {
      const p = v.phase, zip = id === 'ledger' || id === 'audio', title = id === 'ledger' ? '账本' : '原音';
      let status, detail, label, disabled = busy;
      if (zip) {
        label = ['handed-off','recovered','frozen'].includes(p) ? `重新下载同一${title} ZIP` : `导出${title} ZIP`;
        status = ({ ready: '可以导出', blocked: '请先完成账本下载', frozen: '文件已保存，等待下载', 'handed-off': '已交给浏览器下载', recovered: '已恢复下载记录', failed: '下载未完成' })[p] || '正在读取导出状态';
        detail = v.fileName || (id === 'ledger' ? '包含首次原文、修订状态的 TXT 与 JSON。' : '包含原始音频与音频索引 JSON，保留原始格式。');
        if (v.packageComplete === false) { status = '原音包存在缺失'; detail += ` 缺失 ${v.missingCount} 项，暂不能确认完整导出。`; }
        if (p === 'deleted' || values.cleanup.phase === 'deleted' && id === 'audio') {
          status = '本机原音已清理'; label = '本机原音已清理'; detail = '请使用此前下载的原音 ZIP，账本与索引仍保留。'; disabled = true;
        }
      } else if (id === 'confirm') {
        label = '确认两份文件可打开';
        status = p === 'confirmed' ? '已保存你的文件确认' : p === 'blocked' ? '请先完整下载账本和原音' : '请检查下载文件';
        detail = p === 'confirmed' ? `确认时间：${new Date(v.confirmedAt).toLocaleString()}。${v.reminderStatus === 'due' ? '已到七天保留提醒时间，原音仍保留。' : '七天后仅提醒，不会自动删除。'}` : '请自行打开两个 ZIP，检查账本及原音后再确认。';
        if (p === 'confirmed') { label = '文件已确认'; disabled = true; }
      } else {
        label = '清理本节课本机原音'; status = p === 'deleted' ? '本机原音已清理' : p === 'locked' ? '请先确认两份文件可打开' : '原音仍保留在本机';
        detail = p === 'deleted' ? `清理时间：${new Date(v.deletedAt).toLocaleString()}。保留账本、索引和修订历史。` : '仅清理本节课在此浏览器的原音与原音 ZIP 副本，操作前会再次确认。';
        if (p === 'deleted') { label = '已完成清理'; disabled = true; }
      }
      if (['blocked','locked','recovering','saving'].includes(p)) disabled = true;
      if (p === 'unknown') { label = '核对上次操作'; status = '上次操作结果待核对'; detail = '点击核对会读取原操作结果，不会重复下载、确认或清理。'; }
      if (p === 'conflict') { label = '载入最新状态'; status = '课堂状态已更新'; detail = '先载入最新状态，再决定是否继续。'; }
      rows[id] = { phase: p === 'deleted' ? 'done' : p, status, detail, label, disabled };
    }
    return rows;
  }
  function prepareCleanup() {
    if (busy || values.cleanup.phase !== 'ready') return false;
    cleanupPlan = copy(values.cleanup); return true;
  }
  async function action(id) {
    if (!live || busy || snapshot()[id]?.disabled) return false;
    const previous = copy(values[id]); busy = true; emit();
    let succeeded = false;
    try {
      if (['unknown','conflict'].includes(previous.phase)) {
        await inspect(id, true); cleanupPlan = null;
        // Explicit query completes no destructive action or human confirmation.
        return { error: '状态已核对，请查看卡片后选择下一步。' };
      }
      if (id === 'ledger' || id === 'audio') {
        const service = services[id], operationId = identities[id] ||= op();
        const prepared = await service.prepare(sessionId, operationId); apply(id, prepared);
        if (prepared.conflict) return { error: '导出状态已变化，请载入最新状态。' };
        try { await deliver(prepared.archiveBytes, prepared.fileName); }
        catch (e) { apply(id, await service.markFailure(sessionId, operationId, 'DOWNLOAD_TRIGGER_FAILED')); return { error: '下载未完成，请重试同一文件。' }; }
        apply(id, await service.markHandedOff(sessionId, operationId));
      } else if (id === 'confirm') {
        apply(id, await confirm.confirm(sessionId, identities[id] ||= op(), previous));
      } else if (id === 'cleanup') {
        if (!cleanupPlan) return { error: '请重新打开清理确认窗口。' };
        apply(id, await cleanup.remove(sessionId, identities[id] ||= op(), cleanupPlan.planHash, 'user_confirmed_audio_cleanup'));
        cleanupPlan = null;
      }
      succeeded = values[id].phase !== 'conflict';
      return succeeded ? true : { error: '状态已更新，请载入最新状态。' };
    } catch (error) { fail(id, error); return { error: '操作结果待核对，请关闭窗口后点击“核对上次操作”。' }; }
    finally {
      if (succeeded) for (const other of Object.keys(services).filter(key => key !== id)) {
        try { await inspect(other); } catch (e) { fail(other, e); }
      }
      busy = false; emit();
    }
  }
  return { snapshot, recover, action, prepareCleanup, get busy() { return busy; }, destroy() { live = false; } };
}
