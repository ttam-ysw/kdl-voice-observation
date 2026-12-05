import { createOperationId } from './operation-id.js';

const copy = value => value == null ? value : structuredClone(value);
const definite = new Set([
  'STALE_RECORD_REVISION', 'RESTORE_BEFORE_EDIT', 'ALREADY_IN_REVISION_STATE',
  'SESSION_NOT_EDITABLE', 'SESSION_NOT_OBSERVING', 'RECORD_NOT_FOUND', 'TEXT_REQUIRED',
  'UNKNOWN_COMMAND_FIELD', 'OPERATION_ID_REUSED_WITH_DIFFERENT_INPUT',
]);

/**
 * Coordinates formal record writes without owning audio capture. A failed write
 * keeps its original operationId so an uncertain result is queried before the
 * exact command may be retried.
 */
export function createRecordRevisionController({ data, sessionId, refresh, onChange = () => {}, makeId = createOperationId }) {
  let active = true, busy = null, issue = null, message = '';
  const emit = () => { if (active) onChange(); };
  const state = () => copy({ busy, issue: issue && { recordId: issue.recordId, type: issue.type, status: issue.status, code: issue.code }, message });

  async function run(command, { retain = false } = {}) {
    if (!active || busy) return { status: 'busy' };
    busy = { recordId: command.recordId, type: command.type, operationId: command.operationId };
    if (!retain) issue = null;
    message = ''; emit();
    try {
      await data.execute(sessionId, command);
      await refresh();
      busy = null; issue = null;
      message = command.type === 'edit' ? '修改已保存' : command.type === 'revoke' ? '记录已撤销，原文和原音仍保留' : '记录已恢复';
      emit(); return { status: 'saved', operationId: command.operationId };
    } catch (error) {
      busy = null;
      const code = error?.code || 'WRITE_RESULT_UNKNOWN';
      if (code === 'STALE_RECORD_REVISION') {
        issue = { recordId: command.recordId, type: command.type, status: 'conflict', code, command };
        message = '此记录已在另一页面更新，本次操作未保存。';
        emit(); return { status: 'conflict', code, operationId: command.operationId };
      }
      if (definite.has(code)) {
        issue = null; message = code === 'SESSION_NOT_EDITABLE' ? '课堂已结束，记录保持只读。' : '本次操作未保存，请重新检查记录状态。';
        emit(); return { status: 'failed', code, operationId: command.operationId };
      }
      issue = { recordId: command.recordId, type: command.type, status: 'result-unknown', code, command };
      message = '保存结果待确认；先查询原操作，不能重复写入。';
      emit(); return { status: 'result-unknown', code, operationId: command.operationId };
    }
  }

  function command(type, recordId, expectedRevisionCount, text) {
    const value = { type, operationId: makeId(), recordId, expectedRevisionCount };
    if (type === 'edit') value.text = text;
    return value;
  }

  async function loadLatest(recordId) {
    if (!active || busy) return { status: 'busy' };
    busy = { recordId, type: 'reload', operationId: null }; emit();
    try {
      await refresh(); busy = null; issue = null; message = '已载入最新记录；未覆盖另一页面的内容。'; emit();
      return { status: 'loaded' };
    } catch (error) {
      busy = null; message = '最新记录暂时无法读取；已有内容未被改动。'; emit();
      return { status: 'failed', code: error?.code || 'STORAGE_READ_FAILED' };
    }
  }

  async function queryOriginal(recordId) {
    if (!active || busy || issue?.recordId !== recordId || issue.status !== 'result-unknown') return { status: 'unavailable' };
    busy = { recordId, type: 'query', operationId: issue.command.operationId }; emit();
    try {
      const receipt = await data.readOperation(sessionId, issue.command.operationId);
      if (receipt) {
        await refresh(); busy = null; issue = null; message = '已确认原操作保存成功，没有重复写入。'; emit();
        return { status: 'saved', operationId: receipt.operationId || null };
      }
      busy = null; issue.status = 'retry-ready'; issue.code = 'OPERATION_NOT_COMMITTED';
      message = '原操作尚未写入；现在可以用同一操作标识重试。'; emit();
      return { status: 'retry-ready', operationId: issue.command.operationId };
    } catch (error) {
      busy = null; message = '原操作结果仍无法确认，请稍后再次查询。'; emit();
      return { status: 'result-unknown', code: error?.code || 'STORAGE_READ_FAILED' };
    }
  }

  async function retryOriginal(recordId) {
    if (!active || busy || issue?.recordId !== recordId || issue.status !== 'retry-ready') return { status: 'unavailable' };
    return run(issue.command, { retain: true });
  }

  return {
    snapshot: state,
    edit: ({ recordId, expectedRevisionCount, text }) => run(command('edit', recordId, expectedRevisionCount, text)),
    revoke: ({ recordId, expectedRevisionCount }) => run(command('revoke', recordId, expectedRevisionCount)),
    restore: ({ recordId, expectedRevisionCount }) => run(command('restore', recordId, expectedRevisionCount)),
    loadLatest, queryOriginal, retryOriginal,
    destroy() { active = false; busy = null; issue = null; },
  };
}
