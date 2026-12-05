import { ApiError, object, stale } from '../contracts.ts';
import type { RequestOptions } from '../api.ts';
import type { CommandEntry, CommandJournalSession } from './command-journal-types.ts';

export const copyCommand = <T>(value: T): T => structuredClone(value);
export const commandActive = (entry: CommandEntry) => entry.status !== 'confirmed' && entry.status !== 'rejected';
export const commandCurrent = (current: () => boolean) => { if (!current()) throw stale(); };
export const commandUncertain = (error: unknown) => !(error instanceof ApiError) || error.uncertain || error.name === 'AbortError';
export const commandFailure = (error: unknown) => ({ code: error instanceof ApiError ? error.code : 'COMMAND_UNCONFIRMED',
  status: error instanceof ApiError ? error.status : 0 });
export function commandDispatchFailure(error: unknown, dispatched: boolean, uncertain = dispatched): Error & { dispatched: boolean; uncertain: boolean } {
  const failure = error instanceof Error ? error : new Error(String(error));
  return Object.assign(failure, { dispatched, uncertain: dispatched && uncertain });
}
export function commandObject(entry: CommandEntry): Record<string, unknown> {
  if (!object(entry.body)) throw new ApiError('待核对操作内容无法识别，原请求已保留。', 0, 'COMMAND_JOURNAL_INVALID', true);
  return copyCommand(entry.body);
}
/** Storage is authoritative. An uncertain receipt or failed receipt commit never
 * permits a fresh operation. There is deliberately no retry loop here. */
export async function dispatchCommand<T>(session: CommandJournalSession, original: CommandEntry,
  request: (path: string, options: RequestOptions) => Promise<unknown>, current: () => boolean,
  validate: (value: unknown) => T): Promise<T> {
  let entry: CommandEntry;
  try { commandCurrent(current); entry = await session.attempted(original); commandCurrent(current); }
  catch (error) { throw commandDispatchFailure(error, false); }
  let responseValidated = false;
  try {
    const value = await request(entry.path, { method: entry.method, body: copyCommand(entry.body), isCurrent: current });
    commandCurrent(current);
    const result = validate(value);
    responseValidated = true;
    await session.confirm(entry, result);
    commandCurrent(current);
    return result;
  } catch (error) {
    const refused = !responseValidated && error instanceof ApiError && error.status >= 400 && error.status < 500 && !error.uncertain;
    if (!current()) throw commandDispatchFailure(refused ? error : stale(), true, !refused);
    try {
      if (refused) await session.reject(entry, commandFailure(error));
      else await session.unknown(entry, commandFailure(error));
    } catch { /* An attempted row already blocks a new operation after failed settlement. */ }
    throw commandDispatchFailure(error, true, !refused);
  }
}
