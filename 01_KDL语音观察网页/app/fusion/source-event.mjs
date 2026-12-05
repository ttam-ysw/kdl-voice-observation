import { canonical, digest, requireState as need, identifier } from '../data/value.mjs';

const textHash = async text => (await digest(new TextEncoder().encode(text))).value;
export const FUSION_PROTOCOL = 'kdl.fusion.v1';
export const FUSION_EVENT_KEYS = Object.freeze(['protocol','event_id','class_id','local_session_id','record_id',
  'source_revision','revision_ids','capture_order','captured_at','source_kind','effective_text','text_sha256',
  'original_text_sha256','revoked','context_version','rule_hash','data_class']);

function checkBinding(snapshot, binding) {
  need(binding?.enabled === true, 'FUSION_NOT_ENABLED');
  need(snapshot?.session?.sessionId === binding.localSessionId, 'CLASS_BINDING_MISMATCH');
  identifier(binding.classId); identifier(binding.localSessionId);
  need(typeof binding.contextVersion === 'string' && binding.contextVersion.length > 0, 'CONTEXT_VERSION_REQUIRED');
  need(/^[a-f0-9]{64}$/.test(binding.ruleHash), 'RULE_HASH_REQUIRED');
  need(['fictional','real'].includes(binding.dataClass), 'DATA_CLASS_REQUIRED');
}

async function eventFor(record, binding, text, revoked, revisionIds) {
  const event = {
    protocol: FUSION_PROTOCOL, class_id: binding.classId, local_session_id: binding.localSessionId,
    record_id: record.recordId, source_revision: revisionIds.length + 1,
    revision_ids: revisionIds, capture_order: record.captureOrder,
    captured_at: record.capturedAt, source_kind: record.textSource,
    effective_text: text, text_sha256: await textHash(text), original_text_sha256: await textHash(record.rawText),
    revoked, context_version: binding.contextVersion, rule_hash: binding.ruleHash,
    data_class: binding.dataClass,
  };
  event.event_id = 'fe-' + await textHash(canonical(event));
  return event;
}

// Rebuild every committed version from the original evidence and its immutable
// revision chain. This closes the offline edit/revoke/restore gap without
// copying source text into the derived outbox database.
export async function sourceEventHistory(snapshot, binding) {
  checkBinding(snapshot, binding);
  const output = [];
  for (const record of snapshot.records) {
    need(record.recordStorageStatus === 'saved' && Array.isArray(record.revisionHistory), 'SOURCE_NOT_COMMITTED');
    need(typeof record.rawText === 'string' && /\S/.test(record.rawText), 'SOURCE_TEXT_REQUIRED');
    let text = record.rawText, revoked = false;
    const revisionIds = [];
    output.push(await eventFor(record, binding, text, revoked, []));
    for (const revision of record.revisionHistory) {
      need(typeof revision.revisionId === 'string' && revision.revisionId.length > 0
        && !revisionIds.includes(revision.revisionId), 'INVALID_REVISION_HISTORY');
      if (revision.action === 'edit') {
        need(!revoked && revision.beforeText === text && typeof revision.afterText === 'string' && /\S/.test(revision.afterText), 'INVALID_REVISION_HISTORY');
        text = revision.afterText;
      } else {
        need(revision.action === (revoked ? 'restore' : 'revoke') && revision.previousRevoked === revoked
          && revision.nextRevoked === (revision.action === 'revoke'), 'INVALID_REVISION_HISTORY');
        revoked = revision.nextRevoked;
      }
      revisionIds.push(revision.revisionId);
      output.push(await eventFor(record, binding, text, revoked, [...revisionIds]));
    }
    need(text === (record.editedText ?? record.rawText) && revoked === record.revoked, 'INVALID_REVISION_HISTORY');
  }
  return output;
}

// Current versions are the only ones allowed to contribute visible evidence.
export async function sourceEvents(snapshot, binding) {
  const history = await sourceEventHistory(snapshot, binding);
  const latest = new Map();
  for (const event of history) latest.set(event.record_id, event);
  return [...latest.values()];
}

// A result is displayable only for the exact current source, never a previous edit.
export function resultMatches(event, result) {
  return !event.revoked && result?.protocol === FUSION_PROTOCOL &&
    ['event_id','class_id','record_id','source_revision','text_sha256','context_version','rule_hash']
      .every(key => event[key] === result[key]);
}
