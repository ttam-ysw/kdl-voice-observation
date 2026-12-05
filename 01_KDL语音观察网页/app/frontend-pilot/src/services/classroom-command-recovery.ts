import { ApiError, object, revision } from '../contracts.ts';
import { canonicalCommand } from './command-journal.ts';
import type { CommandEntry, CommandJournalSession } from './command-journal-types.ts';
import { commandCurrent, commandObject } from './persisted-commands.ts';

/** Commit the authority's original receipt/fence before releasing a journal slot. */
export async function reconcileClassroomCommand(
  session: CommandJournalSession, entry: CommandEntry,
  request: (path: string, options: { method: string; body: unknown; isCurrent: () => boolean }) => Promise<unknown>,
  current: () => boolean,
): Promise<CommandEntry> {
  commandCurrent(current);
  if (entry.status === 'confirmed' || entry.status === 'rejected') return entry;
  const body = commandObject(entry);
  if (entry.path !== '/api/online/commands' || entry.method !== 'POST' || body.operationId !== entry.operationId
    || typeof body.command !== 'string' || !object(body.payload)) throw new ApiError('原请求记录不完整，请保留记录后核对。', 0, 'INVALID_COMMAND_RECEIPT', true);
  const value = await request('/api/online/commands/reconcile', { method: 'POST', body, isCurrent: current });
  commandCurrent(current);
  if (!object(value) || value.protocol !== 'kdl.online.command-resolution.v1' || value.actor !== entry.actorId
    || value.operationId !== entry.operationId || value.command !== body.command
    || canonicalCommand(value.payload) !== canonicalCommand(body.payload)) throw new ApiError('旧请求核对回执不匹配，原记录已保留。', 0, 'INVALID_COMMAND_RECEIPT', true);
  if (value.outcome === 'confirmed') {
    revision(value.response);
    if (!Object.hasOwn(value.response, 'result')) throw new ApiError('旧请求缺少确认结果，原记录已保留。', 0, 'INVALID_COMMAND_RECEIPT', true);
    return session.confirm(entry, value.response);
  }
  if (value.outcome === 'retired' && body.command === 'reportPresence') return session.reject(entry, value);
  if (value.outcome === 'unknown') return entry;
  throw new ApiError('旧请求仍未核对完成，原记录已保留。', 0, 'INVALID_COMMAND_RECEIPT', true);
}
