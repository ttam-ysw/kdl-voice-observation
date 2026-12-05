import type { RevisionCommand, RevisionControllerOptions, RevisionInput, RevisionIssue, RevisionResult, RevisionState, RevisionType } from './controller-types.ts';
import { assertOriginWriteAdmission, registerOriginWriteBlocker } from './origin-write-fence.ts';

const copy = <T>(value: T): T => structuredClone(value);
const definite = new Set(['STALE_RECORD_REVISION', 'RESTORE_BEFORE_EDIT', 'ALREADY_IN_REVISION_STATE',
  'SESSION_NOT_EDITABLE', 'SESSION_NOT_OBSERVING', 'RECORD_NOT_FOUND', 'TEXT_REQUIRED',
  'UNKNOWN_COMMAND_FIELD', 'OPERATION_ID_REUSED_WITH_DIFFERENT_INPUT']);
const codeOf = (error: unknown, fallback: string) => error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : fallback;

/** Formal writes keep one exact operation until its local receipt is known. */
export function createRecordRevisionController({ data, sessionId, refresh, onChange = () => {}, makeId = () => crypto.randomUUID() }: RevisionControllerOptions) {
  let active = true, busy: RevisionState['busy'] = null, issue: (RevisionIssue & { command: RevisionCommand }) | null = null, message = '';
  let closedUnconfirmed = false;
  const removeWriteBlocker = registerOriginWriteBlocker('revision/' + sessionId, () => busy || closedUnconfirmed || issue?.status === 'result-unknown'
    ? [{ code: 'RECORD_REVISION_UNCONFIRMED' }] : []);
  const emit = () => { if (active) onChange(); };
  const snapshot = (): RevisionState => copy({ busy, issue: issue && { recordId: issue.recordId, type: issue.type, status: issue.status, code: issue.code }, message });
  async function run(command: RevisionCommand, { retain = false } = {}): Promise<RevisionResult> {
    if (!retain) assertOriginWriteAdmission();
    if (!active || busy) return { status: 'busy' };
    busy = { recordId: command.recordId, type: command.type, operationId: command.operationId };
    if (!retain) issue = null;
    message = ''; emit();
    try {
      await data.execute(sessionId, command); await refresh();
      busy = null; issue = null;
      message = command.type === 'edit' ? '修改已保存' : command.type === 'revoke' ? '记录已撤销，原文和原音仍保留' : '记录已恢复';
      emit(); return { status: 'saved', operationId: command.operationId };
    } catch (error) {
      busy = null; const code = codeOf(error, 'WRITE_RESULT_UNKNOWN');
      if (code === 'STALE_RECORD_REVISION') {
        issue = { recordId: command.recordId, type: command.type, status: 'conflict', code, command };
        message = '此记录已在另一页面更新，本次操作未保存。'; emit(); return { status: 'conflict', code, operationId: command.operationId };
      }
      if (definite.has(code)) {
        issue = null; message = code === 'SESSION_NOT_EDITABLE' ? '课堂已结束，记录保持只读。' : '本次操作未保存，请重新检查记录状态。';
        emit(); return { status: 'failed', code, operationId: command.operationId };
      }
      issue = { recordId: command.recordId, type: command.type, status: 'result-unknown', code, command };
      message = '保存结果待确认；先查询原操作，不能重复写入。'; emit(); return { status: 'result-unknown', code, operationId: command.operationId };
    }
  }
  function command(type: RevisionType, input: RevisionInput): RevisionCommand {
    return { type, operationId: makeId(), recordId: input.recordId, expectedRevisionCount: input.expectedRevisionCount, ...(type === 'edit' ? { text: input.text } : {}) };
  }
  async function loadLatest(recordId: string): Promise<RevisionResult> {
    if (!active || busy) return { status: 'busy' };
    busy = { recordId, type: 'reload', operationId: null }; emit();
    try { await refresh(); busy = null; issue = null; message = '已载入最新记录；未覆盖另一页面的内容。'; emit(); return { status: 'loaded' }; }
    catch (error) { busy = null; message = '最新记录暂时无法读取；已有内容未被改动。'; emit(); return { status: 'failed', code: codeOf(error, 'STORAGE_READ_FAILED') }; }
  }
  async function queryOriginal(recordId: string): Promise<RevisionResult> {
    if (!active || busy || issue?.recordId !== recordId || issue.status !== 'result-unknown') return { status: 'unavailable' };
    const pending = issue;
    busy = { recordId, type: 'query', operationId: pending.command.operationId }; emit();
    try {
      const receipt = await data.readOperation(sessionId, pending.command.operationId);
      if (receipt) {
        await refresh(); busy = null; issue = null; message = '已确认原操作保存成功，没有重复写入。'; emit();
        return { status: 'saved', operationId: 'operationId' in receipt && typeof receipt.operationId === 'string' ? receipt.operationId : null };
      }
      busy = null; pending.status = 'retry-ready'; pending.code = 'OPERATION_NOT_COMMITTED';
      message = '原操作尚未写入；现在可以用同一操作标识重试。'; emit(); return { status: 'retry-ready', operationId: pending.command.operationId };
    } catch (error) {
      busy = null; message = '原操作结果仍无法确认，请稍后再次查询。'; emit(); return { status: 'result-unknown', code: codeOf(error, 'STORAGE_READ_FAILED') };
    }
  }
  async function retryOriginal(recordId: string): Promise<RevisionResult> {
    if (!active || busy || issue?.recordId !== recordId || issue.status !== 'retry-ready') return { status: 'unavailable' };
    return run(issue.command, { retain: true });
  }
  return { snapshot, edit: (input: RevisionInput) => run(command('edit', input)), revoke: (input: RevisionInput) => run(command('revoke', input)), restore: (input: RevisionInput) => run(command('restore', input)),
    loadLatest, queryOriginal, retryOriginal, destroy() { closedUnconfirmed = !!busy || issue?.status === 'result-unknown'; active = false; busy = null; issue = null; removeWriteBlocker(); } };
}
