import type { ExportState } from './export-types.ts';
import { exportErrorMessage } from './export-types.ts';
import { assertOriginWriteAdmission, registerOriginWriteBlocker } from './origin-write-fence.ts';

export type ExportKind = 'ledger' | 'audio' | 'confirm' | 'cleanup';
export interface ExportCard { phase: string; status: string; detail: string; label: string; disabled: boolean }
interface ReadOptions { openedAt?: number; userRequested?: boolean; recovered?: boolean }
interface ExportInspection { inspect(id: string, options?: ReadOptions): Promise<ExportState | null> }
interface ArchiveService extends ExportInspection {
  prepare(id: string, operationId: string): Promise<ExportState>;
  markFailure(id: string, operationId: string, reason?: string): Promise<ExportState>;
  markHandedOff(id: string, operationId: string): Promise<ExportState>;
}
export interface ExportControllerOptions {
  sessionId: string; ledger: ArchiveService; audio: ArchiveService;
  confirm: ExportInspection & { confirm(id: string, operationId: string, batch: { exportSetId: string; ledgerSnapshotId: string }): Promise<ExportState | null> };
  cleanup: ExportInspection & { remove(id: string, operationId: string, planHash: string, method: string): Promise<ExportState | null> };
  deliver?(bytes: Uint8Array, fileName: string): void | Promise<void>;
  onChange?(): void;
}
export function downloadArchive(bytes: Uint8Array, fileName: string): void {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes).buffer], { type: 'application/zip' }));
  const link = document.createElement('a'); link.href = url; link.download = fileName; link.hidden = true;
  document.body.append(link);
  try { link.click(); } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
}
const keys: ExportKind[] = ['ledger', 'audio', 'confirm', 'cleanup'];
const op = () => crypto.randomUUID();
/** The four original commands keep their own identities. Query never downloads,
 * confirms files or deletes audio, even after an unknown commit result. */
export function createM021ExportController({ sessionId, ledger, audio, confirm, cleanup, deliver = downloadArchive, onChange = () => {} }: ExportControllerOptions) {
  const services = { ledger, audio, confirm, cleanup };
  const values: Record<ExportKind, ExportState> = { ledger: { phase: 'recovering' }, audio: { phase: 'recovering' }, confirm: { phase: 'recovering' }, cleanup: { phase: 'recovering' } };
  const identities: Partial<Record<ExportKind, string>> = {}, openedAt = Date.now();
  let busy = false, live = true, cleanupPlan: ExportState | null = null;
  const removeWriteBlocker = registerOriginWriteBlocker('export/' + sessionId, () => busy || keys.some(key => values[key].phase === 'unknown')
    ? [{ code: 'EXPORT_WRITE_UNCONFIRMED' }] : []);
  const emit = () => { if (live) onChange(); };
  function apply(id: ExportKind, value: ExportState | null): void {
    if (!value) throw Error('导出回执尚未核对。');
    const { archiveBytes: ignored, ...metadata } = value; void ignored;
    values[id] = metadata.conflict ? { ...metadata, phase: 'conflict' } : metadata;
    if (metadata.operationId) identities[id] = metadata.operationId;
  }
  function fail(id: ExportKind, error: unknown) { values[id] = { ...values[id], phase: 'unknown', error: exportErrorMessage(error) }; }
  async function inspect(id: ExportKind, userRequested = false) { apply(id, await services[id].inspect(sessionId, { openedAt, userRequested })); }
  async function recover() {
    if (busy || !live) return;
    busy = true; emit();
    try { for (const id of keys) { try { await inspect(id); } catch (error) { fail(id, error); } } }
    finally { busy = false; emit(); }
  }
  function snapshot(): Record<ExportKind, ExportCard> {
    const rows = {} as Record<ExportKind, ExportCard>;
    for (const id of keys) {
      const value = values[id], phase = value.phase, archive = id === 'ledger' || id === 'audio', title = id === 'ledger' ? '账本' : '原音';
      let status: string, detail: string, label: string, disabled = busy;
      if (archive) {
        label = ['handed-off', 'recovered', 'frozen'].includes(phase) ? `重新下载同一${title} ZIP` : `导出${title} ZIP`;
        const statuses: Record<string, string> = { ready: '可以导出', blocked: '请先完成账本下载', frozen: '文件已保存，等待下载', 'handed-off': '已交给浏览器下载', recovered: '已恢复下载记录', failed: '下载未完成' };
        status = statuses[phase] || '正在读取导出状态';
        detail = value.fileName || (id === 'ledger' ? '包含首次原文、修订状态的 TXT 与 JSON。' : '包含原始音频与音频索引 JSON，保留原始格式。');
        if (value.packageComplete === false) { status = '原音包存在缺失'; detail += ` 缺失 ${value.missingCount} 项，暂不能确认完整导出。`; }
        if (phase === 'deleted' || values.cleanup.phase === 'deleted' && id === 'audio') { status = label = '本机原音已清理'; detail = '请使用此前下载的原音 ZIP，账本与索引仍保留。'; disabled = true; }
      } else if (id === 'confirm') {
        label = '确认两份文件可打开'; status = phase === 'confirmed' ? '已保存你的文件确认' : phase === 'blocked' ? '请先完整下载账本和原音' : '请检查下载文件';
        detail = phase === 'confirmed' ? `确认时间：${new Date(value.confirmedAt ?? '').toLocaleString()}。${value.reminderStatus === 'due' ? '已到七天保留提醒时间，原音仍保留。' : '七天后仅提醒，不会自动删除。'}` : '请自行打开两个 ZIP，检查账本及原音后再确认。';
        if (phase === 'confirmed') { label = '文件已确认'; disabled = true; }
      } else {
        label = '清理本节课本机原音'; status = phase === 'deleted' ? '本机原音已清理' : phase === 'locked' ? '请先确认两份文件可打开' : '原音仍保留在本机';
        detail = phase === 'deleted' ? `清理时间：${new Date(value.deletedAt ?? '').toLocaleString()}。保留账本、索引和修订历史。` : '仅清理本节课观察库中的原音与原音 ZIP 副本；短观察恢复分块和访谈原音分别保留。操作前会再次确认。';
        if (phase === 'deleted') { label = '已完成清理'; disabled = true; }
      }
      if (['blocked', 'locked', 'recovering', 'saving'].includes(phase)) disabled = true;
      if (phase === 'unknown') { label = '核对上次操作'; status = '上次操作结果待核对'; detail = '点击核对会读取原操作结果，不会重复下载、确认或清理。'; }
      if (phase === 'conflict') { label = '载入最新状态'; status = '课堂状态已更新'; detail = '先载入最新状态，再决定是否继续。'; }
      rows[id] = { phase: phase === 'deleted' ? 'done' : phase, status, detail, label, disabled };
    }
    return rows;
  }
  function prepareCleanup() { if (busy || values.cleanup.phase !== 'ready') return false; cleanupPlan = structuredClone(values.cleanup); return true; }
  async function action(id: ExportKind) {
    assertOriginWriteAdmission();
    if (!live || busy || snapshot()[id]?.disabled) return false;
    const previous = structuredClone(values[id]); busy = true; emit(); let succeeded = false;
    try {
      if (!live) return false;
      if (['unknown', 'conflict'].includes(previous.phase)) { await inspect(id, true); cleanupPlan = null; return { error: '状态已核对，请查看卡片后选择下一步。' }; }
      if (id === 'ledger' || id === 'audio') {
        const service = services[id], operationId = identities[id] ||= op(), prepared = await service.prepare(sessionId, operationId); apply(id, prepared);
        if (!live) return false;
        if (prepared.conflict) return { error: '导出状态已变化，请载入最新状态。' };
        if (!(prepared.archiveBytes instanceof Uint8Array) || typeof prepared.fileName !== 'string') throw Error('导出文件尚未完整核对。');
        try { await deliver(prepared.archiveBytes, prepared.fileName); }
        catch { apply(id, await service.markFailure(sessionId, operationId, 'DOWNLOAD_TRIGGER_FAILED')); return { error: '下载未完成，请重试同一文件。' }; }
        apply(id, await service.markHandedOff(sessionId, operationId));
      } else if (id === 'confirm') {
        if (typeof previous.exportSetId !== 'string' || typeof previous.ledgerSnapshotId !== 'string') throw Error('导出批次尚未核对。');
        apply(id, await confirm.confirm(sessionId, identities[id] ||= op(), { exportSetId: previous.exportSetId, ledgerSnapshotId: previous.ledgerSnapshotId }));
      } else {
        if (!cleanupPlan || typeof cleanupPlan.planHash !== 'string') return { error: '请重新打开清理确认窗口。' };
        apply(id, await cleanup.remove(sessionId, identities[id] ||= op(), cleanupPlan.planHash, 'user_confirmed_audio_cleanup')); cleanupPlan = null;
      }
      succeeded = values[id].phase !== 'conflict'; return succeeded ? true : { error: '状态已更新，请载入最新状态。' };
    } catch (error) { fail(id, error); return { error: '操作结果待核对，请关闭窗口后点击“核对上次操作”。' }; }
    finally { if (succeeded) for (const other of keys.filter(key => key !== id)) { try { await inspect(other); } catch (error) { fail(other, error); } } busy = false; emit(); }
  }
  return { snapshot, recover, action, prepareCleanup, get busy() { return busy; }, destroy() { live = false; removeWriteBlocker(); } };
}
