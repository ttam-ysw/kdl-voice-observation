import { ApiClient } from '../api.ts';
import { ApiError, object } from '../contracts.ts';
import type { Member } from '../contracts.ts';
import { commandJournal } from './command-journal.ts';
import type { CommandEntry, CommandJournal } from './command-journal-types.ts';

interface GuidanceView extends Record<string, unknown> {
  classId: string; memberId: string; state: Record<string, unknown>;
  context?: Record<string, unknown>; job?: Record<string, unknown> | null;
}
const unknown = (value: GuidanceView) => ['unknown', 'outcome_unknown'].includes(String(value.state.status)) || ['unknown', 'outcome_unknown'].includes(String(value.job?.status));
export interface GuidanceCommands {
  request(action: string | null, options: { isCurrent(): boolean; signal?: AbortSignal }): Promise<unknown>;
  hasPending(): boolean;
}
/** The retained DOM renderer has no network or command ownership in Nuxt. */
export function createGuidanceCommands(options: { classId: string; getMember(): Member | null; getCsrfToken(): string;
  isCurrent?(): boolean; fetcher?: typeof fetch; journal?: CommandJournal }): GuidanceCommands {
  const member = options.getMember(); if (!member) throw Error('课堂提醒尚未登录。');
  const actor = Object.freeze({ ...member });
  const owner = { actorId: actor.id, role: actor.role, family: 'guidance', resource: options.classId }, journal = options.journal ?? commandJournal;
  const api = new ApiClient(options.fetcher); let pending = false, invalidated = false;
  const view = (value: unknown): GuidanceView => {
    if (!object(value) || value.schema !== 'kdl.guidance.v1' || value.classId !== options.classId || value.memberId !== actor.id || !object(value.state)
      || value.context !== undefined && !object(value.context) || value.job !== null && value.job !== undefined && !object(value.job)) throw new ApiError('课堂提醒来源无法核对。', 0, 'GUIDANCE_INVALID_RESPONSE', true);
    return value as GuidanceView;
  };
  const active = (entry: CommandEntry) => !['confirmed', 'rejected'].includes(entry.status);
  return {
    hasPending: () => pending,
    async request(action, control) {
      const csrf = options.getCsrfToken(); api.csrf = csrf;
      const current = () => {
        if (options.isCurrent?.() === false || options.getMember()?.id !== actor.id || options.getMember()?.role !== actor.role || options.getCsrfToken() !== csrf) invalidated = true;
        return !invalidated && control.isCurrent();
      };
      return journal.withOwner(owner, current, async log => {
        const entries = await log.list(); let entry = entries.find(active);
        const read = async () => view(await api.request('/api/online/guidance?' + new URLSearchParams({ classId: options.classId }), { isCurrent: current, signal: control.signal }));
        const latest = await read();
        if (entry) {
          const baseline = object(entry.baseline) ? entry.baseline : {};
          if (latest.job && latest.job.id !== baseline.jobId && latest.job.binding === baseline.binding && !unknown(latest)) {
            entry = await log.confirm(entry, { jobId: latest.job.id, binding: latest.job.binding }); pending = false;
          } else pending = true;
          // Recovery is always a read. A changed stage/source is not proof that
          // the original provider request failed before submission.
          return latest;
        }
        pending = false;
        if (!action || unknown(latest)) return latest;
        if (!['refresh', 'next', 'retry', 'keep-stage'].includes(action)) throw Error('GUIDANCE_ACTION_INVALID');
        const jobId = typeof latest.job?.id === 'string' ? latest.job.id : '', binding = typeof latest.context?.binding === 'string' ? latest.context.binding : '';
        if (action === 'retry') {
          if (latest.state.status !== 'failed' || latest.state.retryAllowed !== true || latest.job?.status !== 'failed' || latest.job.retryAllowed !== true)
            throw Error('当前任务未明确失败或不允许重试，请先刷新核对。');
          if (entries.some(row => row.policy === 'query-only' && object(row.baseline) && row.baseline.jobId === jobId && row.status !== 'rejected')) return latest;
        }
        const body = { schema: 'kdl.guidance.v1', operationId: crypto.randomUUID(), classId: options.classId, action };
        entry = await log.prepare({ slot: options.classId, operationId: body.operationId, classId: options.classId, targetId: actor.id,
          path: '/api/online/guidance', method: 'POST', body, policy: action === 'keep-stage' ? 'ephemeral' : 'query-only', baseline: { jobId, binding, action } });
        if (entry.operationId !== body.operationId || entry.status !== 'prepared') { pending = true; return latest; }
        entry = await log.attempted(entry); pending = true;
        try {
          const received = view(await api.request(entry.path, { method: entry.method, body: entry.body, signal: control.signal, isCurrent: current }));
          if (unknown(received)) { await log.unknown(entry); return received; }
          await log.confirm(entry, { jobId: typeof received.job?.id === 'string' ? received.job.id : '', binding }); pending = false; return received;
        } catch (error) {
          if (error instanceof ApiError && !error.uncertain && error.status > 0 && error.status < 500) { await log.reject(entry, { status: error.status, code: error.code }); pending = false; }
          else await log.unknown(entry).catch(() => {});
          throw error;
        }
      });
    },
  };
}
