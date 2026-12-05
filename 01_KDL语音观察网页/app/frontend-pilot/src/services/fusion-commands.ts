import { createFusionApi, parseFusionRecordResult } from './fusion-client.ts';
import { commandJournal, canonicalCommand } from './command-journal.ts';
import type { CommandEntry, CommandJournal } from './command-journal-types.ts';
import type { FusionRecordResult, FusionSplitInput } from './controller-types.ts';
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const same = (left: unknown, right: unknown) => canonicalCommand(left) === canonicalCommand(right);
const pending = (code = 'FUSION_COMMAND_UNKNOWN') => Object.assign(Error('原操作结果仍待核对，未重复提交。请刷新原资料后继续。'), { code, uncertain: true, automaticRetry: false });
const bodyOf = (entry: CommandEntry) => { if (!object(entry.body)) throw pending('FUSION_COMMAND_CORRUPT'); return entry.body; };
type FusionApi = ReturnType<typeof createFusionApi>;
type ReviewInput = Parameters<FusionApi['review']>[0];
type CloseInput = Parameters<FusionApi['close']>[0];
type Kind = 'split' | 'review' | 'close';
export interface DurableFusionApiOptions {
  actorId: string; role: string; csrfToken(): string; isCurrent(): boolean; fetcher?: typeof fetch; journal?: CommandJournal;
}
/** Private command IDs never enter the existing online JSON. Source-event
 * delivery keeps its own original outbox and is deliberately not logged here. */
export function createDurableFusionApi({ actorId, role, csrfToken, isCurrent, fetcher, journal = commandJournal }: DurableFusionApiOptions) {
  const api = createFusionApi({ csrfToken, isCurrent, fetcher });
  const current = () => { if (!isCurrent()) throw pending('FUSION_COMMAND_SCOPE_CHANGED'); };
  async function teacher(classId: string) { current(); const details = await api.classDetails({ classId }); current();
    if (details.role !== 'teacher') throw Object.assign(Error('当前账号没有本课堂的教师操作权限。'), { status: 403, code: 'FUSION_AUTH_REQUIRED', uncertain: false }); return details; }
  async function sources(classId: string) {
    const packet = await api.currentSources({ classId }); current();
    if (!Array.isArray(packet.sources)) throw pending();
    return packet.sources.map((value: unknown) => { if (!object(value) || typeof value.recordId !== 'string' || typeof value.eventId !== 'string' || typeof value.sourceRevision !== 'number' || value.historyComplete !== true) throw pending();
      return { recordId: value.recordId, eventId: value.eventId, sourceRevision: value.sourceRevision }; });
  }
  async function findJudgment(classId: string, id: string): Promise<{ record: FusionRecordResult; judgment: FusionRecordResult['judgments'][number] } | null> {
    const walk = (record: FusionRecordResult): ReturnType<typeof find> => { const match = record.judgments.find(j => j.judgment_id === id); if (match) return { record, judgment: match };
      for (const child of record.children ?? []) { const found = walk(child); if (found) return found; } return null; };
    function find(record: FusionRecordResult): { record: FusionRecordResult; judgment: FusionRecordResult['judgments'][number] } | null { return walk(record); }
    for (const source of await sources(classId)) { const found = find(await api.record({ classId, recordId: source.recordId })); current(); if (found) return found; } return null;
  }
  async function reconcile(kind: Kind, entry: CommandEntry): Promise<Record<string, unknown> | FusionRecordResult | null> {
    const classId = entry.classId, body = bodyOf(entry); if (!classId) throw pending(); await teacher(classId);
    if (kind === 'split') {
      if (!entry.targetId || typeof body.expectedVersion !== 'number') throw pending();
      const record = await api.record({ classId, recordId: entry.targetId }); current(); const split: unknown = record.split;
      const units = Array.isArray(body.units) ? body.units.map(unit => object(unit) && typeof unit.text === 'string' ? { ...unit, text: unit.text.trim() } : unit) : body.units;
      return record.event_id === body.expectedEventId && record.history_complete && object(split) && split.version === body.expectedVersion + 1
        && split.eventId === body.expectedEventId && split.actorId === actorId && split.stale !== true
        && split.kind === body.kind && same(split.units, units) && same(split.checks, body.checks)
        && split.automatic === (body.automatic ?? false) && (split.subjectId ?? null) === (body.subjectId ?? null) ? record : null;
    }
    if (kind === 'review') {
      if (!entry.targetId || typeof body.expectedReviewVersion !== 'number') throw pending();
      const found = await findJudgment(classId, entry.targetId), review = found?.judgment.review;
      if (!found || !review || found.record.event_id !== body.expectedEventId || !found.record.history_complete
        || found.judgment.review_version !== body.expectedReviewVersion + 1 || review.version !== body.expectedReviewVersion + 1
        || review.source_event_id !== body.expectedEventId || review.actor_id !== actorId || review.decision !== body.decision
        || review.teacher_direction !== body.teacherDirection || (review.teacher_subject_id ?? null) !== (body.teacherSubjectId ?? null)) return null;
      return { protocol: 'kdl.fusion.v1', judgment_id: entry.targetId, review, review_version: found.judgment.review_version };
    }
    const details = await teacher(classId); if (details.closed !== true) return null;
    const actual = await sources(classId); if (!same(sortSources(actual), sortSources(body.expectedSources))) return null;
    return { ...details, protocol: 'kdl.fusion.v1', classId, closed: true, recordCount: actual.length };
  }
  function sortSources(value: unknown) {
    if (!Array.isArray(value)) return null;
    return value.map(item => { if (!object(item) || typeof item.recordId !== 'string' || typeof item.eventId !== 'string' || typeof item.sourceRevision !== 'number') throw pending();
      return { recordId: item.recordId, eventId: item.eventId, sourceRevision: item.sourceRevision }; }).sort((a,b) => a.recordId.localeCompare(b.recordId));
  }
  async function durable<T>(kind: Kind, classId: string, targetId: string | undefined, path: string, body: Record<string, unknown>, baseline: () => Promise<unknown>, send: () => Promise<T>): Promise<T | Record<string, unknown> | FusionRecordResult> {
    const frozen = structuredClone(body); current();
    return journal.withOwner({ actorId, role, family: 'fusion-' + kind, resource: classId }, isCurrent, async session => {
      current(); const slot = targetId ?? 'class'; let entry = await session.find(slot);
      const tombstone = (await session.list()).find(row => row.status === 'confirmed' && row.path === path && same(row.body, frozen));
      if (!entry && tombstone) throw Object.assign(Error('这次操作已经确认，不会重复提交；请刷新查看当前资料。'), { code: 'FUSION_COMMAND_CONFIRMED', uncertain: false, automaticRetry: false });
      if (entry && (entry.status !== 'prepared' || !same(entry.body, frozen))) {
        const result = await reconcile(kind, entry); current();
        if (result) { await session.confirm(entry, { reconciled: true }); if (same(entry.body, frozen)) return result; throw pending('FUSION_COMMAND_RECONCILED'); }
        throw pending();
      }
      const before = await baseline(); current();
      if (kind === 'split' && object(before) && before.noOp === true) { if (entry) await session.reject(entry, { notSubmitted: true, automaticNoOp: true }); return parseFusionRecordResult(before.record); }
      entry ??= await session.prepare({ slot, operationId: crypto.randomUUID(), path, method: kind === 'close' ? 'POST' : 'PUT', body: frozen,
        policy: 'query-only', classId, ...(targetId ? { targetId } : {}), baseline: before }); current();
      if (!same(entry.body, frozen) || entry.status !== 'prepared') throw pending();
      entry = await session.attempted(entry); current(); let confirmed = false, received = false;
      try {
        const result = await send(); received = true; current(); const proof = await reconcile(kind, entry); current(); if (!proof) throw pending();
        await session.confirm(entry, { reconciled: true }); confirmed = true; return result;
      } catch (error) {
        if (!confirmed) try {
          const status = object(error) && typeof error.status === 'number' ? error.status : 0;
          const known = !received && status >= 400 && status < 500 && !(object(error) && error.uncertain === true);
          if (known) await session.reject(entry, { status }); else await session.unknown(entry);
        } catch { /* Keep the original attempted/confirmed row when feedback is lost. */ }
        throw error;
      }
    });
  }
  return { ...api,
    async split(input: FusionSplitInput): Promise<FusionRecordResult> {
      const frozen = structuredClone(input), { classId, recordId, ...rest } = frozen, body = { protocol: 'kdl.fusion.v1', ...rest };
      const result = await durable('split', classId, recordId, `/api/fusion/classes/${classId}/records/${recordId}/split`, body, async () => {
        await teacher(classId); const record = await api.record({ classId, recordId }); current();
        if (frozen.automatic === true && record.event_id === frozen.expectedEventId && record.split && record.split.stale !== true) return { noOp: true, record };
        if (record.event_id !== frozen.expectedEventId || (record.split?.version ?? 0) !== frozen.expectedVersion) throw pending('FUSION_COMMAND_SOURCE_CHANGED');
        return { eventId: record.event_id, version: record.split?.version ?? 0, sourceRevision: record.source_revision };
      }, () => api.split(frozen));
      // Both direct and reconciled split results came through the same parser.
      if (!('record_id' in result) || result.record_id !== recordId) throw pending();
      return parseFusionRecordResult(result);
    },
    review(input: ReviewInput) {
      const frozen = structuredClone(input), { classId, judgmentId, expectedEventId, expectedReviewVersion, decision, teacherDirection, teacherSubjectId } = frozen;
      const body = { protocol: 'kdl.fusion.v1', expectedEventId, expectedReviewVersion, decision, teacherDirection, ...(teacherSubjectId ? { teacherSubjectId } : {}) };
      return durable('review', classId, judgmentId, `/api/fusion/classes/${classId}/judgments/${judgmentId}/review`, body, async () => {
        await teacher(classId); const found = await findJudgment(classId, judgmentId);
        if (!found || found.record.event_id !== expectedEventId || found.judgment.review_version !== expectedReviewVersion) throw pending('FUSION_COMMAND_SOURCE_CHANGED');
        return { recordId: found.record.record_id, eventId: found.record.event_id, reviewVersion: found.judgment.review_version };
      }, () => api.review(frozen));
    },
    close(input: CloseInput) {
      const frozen = structuredClone(input), { classId, expectedSources } = frozen, body = { protocol: 'kdl.fusion.v1', expectedSources };
      return durable('close', classId, undefined, `/api/fusion/classes/${classId}/close`, body, async () => {
        await teacher(classId); const actual = await sources(classId); if (!same(sortSources(actual), sortSources(expectedSources))) throw pending('FUSION_COMMAND_SOURCE_CHANGED');
        return { sources: actual };
      }, () => api.close(frozen));
    },
  };
}
