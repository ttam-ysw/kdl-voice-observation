import { createHttpTransport } from './http-transport.ts';
import { canonical, digest, requireState as need } from '../../../data/value.mjs';
import type { ObservationSnapshot, ObservationService } from './observation-types.ts';
import type { TranscriptionMetadata, TranscriptionTask, TranscriptionTaskStore } from './transcription-types.ts';

export interface ServerFirstTextReceipt {
  schema: 'kdl.asr.first-text-ack.v1'; scope: 'server-material-saved'; browserLocalSaved: false;
  operationId: string; owner: string; ticket: string; materialId: string; classId: string;
  metadataSha256: string; resultSha256: string; textSha256: string; sourceSha256: string;
  sourceBytes: number; mimeType: string; materialSourceSha256: string; firstTranscriptSha256: string;
  materialVersion: number; acknowledgedAt: string;
}
export type FirstTextServerConfirmationResult = { status: 'confirmed'; operationId: string; receipt: ServerFirstTextReceipt }
  | { status: 'unconfirmed'; operationId?: string; code: string };
interface ConfirmationIntent {
  schema: 'kdl.asr.server-confirmation.intent.v1'; operationId: string; ticket: string;
  materialId: string; requestSha256: string;
}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value);
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const ticketPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const metadataKeys = ['version', 'instanceId', 'sessionId', 'draftId', 'sourceAttemptId', 'asrJobId', 'retryNumber', 'expectedAsrGeneration',
  'sourceSha256', 'mimeType', 'durationMs', 'byteLength', 'captureState', 'stopReason'] as const;
const receiptKeys = ['schema', 'scope', 'browserLocalSaved', 'operationId', 'owner', 'ticket', 'materialId', 'classId', 'metadataSha256',
  'resultSha256', 'textSha256', 'sourceSha256', 'sourceBytes', 'mimeType', 'materialSourceSha256', 'firstTranscriptSha256', 'materialVersion', 'acknowledgedAt'];
const sha = async (value: string) => (await digest(new TextEncoder().encode(value))).value;
function metadataFor(task: TranscriptionTask, sessionId: string): TranscriptionMetadata {
  const value = task.metadata;
  need(value && Object.keys(value).length === metadataKeys.length && metadataKeys.every(key => Object.hasOwn(value, key))
    && value.version === 'kdl.asr.v1' && typeof value.instanceId === 'string' && ticketPattern.test(value.instanceId)
    && value.sessionId === sessionId && value.draftId === task.draftId && value.sourceAttemptId === task.attemptId && value.asrJobId === task.id
    && Number.isSafeInteger(value.retryNumber) && value.retryNumber === task.retryNumber && Number(value.retryNumber) >= 0
    && Number.isSafeInteger(value.expectedAsrGeneration) && value.expectedAsrGeneration === task.generation
    && hash(value.sourceSha256) && typeof value.mimeType === 'string' && value.mimeType.length > 0
    && Number.isFinite(value.durationMs) && Number(value.durationMs) >= 800 && Number(value.durationMs) <= 25000
    && Number.isSafeInteger(value.byteLength) && Number(value.byteLength) >= 16 && Number(value.byteLength) <= 4 * 1024 * 1024
    && value.captureState === 'saved-valid' && value.stopReason === 'user-release', 'SERVER_CONFIRMATION_METADATA_INCOMPLETE');
  // Preserve the server's original 14-field order for its metadata fingerprint.
  return Object.fromEntries(metadataKeys.map(key => [key, value[key]])) as unknown as TranscriptionMetadata;
}
/** Only confirms original work. No ASR admission, upload, provider or automatic retry. */
export function createFirstTextServerConfirmation({ tasks, data, sessionId, memberId, classId, fetcher, isCurrent = () => true, timeoutMs = 15000 }: {
  tasks: TranscriptionTaskStore;
  data: Pick<ObservationService, 'readCaptures' | 'readOperation' | 'readAttemptAudio' | 'execute'>;
  sessionId: string; memberId: string; classId: string; fetcher?: typeof fetch; isCurrent?: () => boolean; timeoutMs?: number;
}) {
  need(id(sessionId) && id(memberId) && id(classId), 'SERVER_CONFIRMATION_SCOPE_INVALID');
  const transport = createHttpTransport({ fetcher, timeoutMs }); let tail: Promise<unknown> = Promise.resolve();
  const current = () => need(isCurrent(), 'SERVER_CONFIRMATION_SCOPE_CHANGED');
  async function change(taskId: string, action: (task: TranscriptionTask) => void): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt++) {
      current(); const old = await tasks.read(sessionId); current();
      need(old.sessionId === sessionId && Number.isSafeInteger(old.revision) && old.revision >= 0 && Array.isArray(old.tasks), 'TASK_ROW_INVALID');
      const next = structuredClone(old), task = next.tasks.find(item => item.id === taskId); need(task, 'TASK_NOT_FOUND'); action(task);
      next.revision++; if (await tasks.write(next, old.revision)) { current(); return; }
    }
    throw Object.assign(Error('TASK_REVISION_CONFLICT'), { code: 'TASK_REVISION_CONFLICT' });
  }
  async function confirm({ task: supplied, materialId }: { task: TranscriptionTask; materialId: string }): Promise<FirstTextServerConfirmationResult> {
    let operationId: string | undefined;
    try {
      current(); need(id(materialId), 'SERVER_CONFIRMATION_MATERIAL_REQUIRED');
      const row = await tasks.read(sessionId); current();
      const task = row.tasks.find(item => item.id === supplied.id);
      need(task && task.state === 'completed' && task.ticket && ticketPattern.test(task.ticket)
        && task.draftId === supplied.draftId && task.attemptId === supplied.attemptId && task.generation === supplied.generation
        && canonical(task.metadata) === canonical(supplied.metadata) && task.ticket === supplied.ticket, 'SERVER_CONFIRMATION_TASK_NOT_SAVED');
      const metadata = metadataFor(task, sessionId), command = task.command;
      need(command?.type === 'asrResult' && command.draftId === task.draftId && command.attemptId === task.attemptId
        && command.expectedAsrGeneration === task.generation && id(command.operationId) && typeof command.text === 'string' && /\S/.test(command.text), 'SERVER_CONFIRMATION_FIRST_TEXT_REQUIRED');
      const text = command.text;
      const localReceipt = await data.readOperation(sessionId, command.operationId); current(); need(localReceipt, 'SERVER_CONFIRMATION_LOCAL_RECEIPT_MISSING');
      // readOperation exposes the result, not its original input fingerprint. The
      // original command and operation must pass the repository's idempotency check.
      const original = await data.execute(sessionId, command); current();
      const local = await data.readCaptures(sessionId); current();
      const capture = local.captures.find(item => item.draftId === task.draftId); need(capture, 'SERVER_CONFIRMATION_CAPTURE_MISSING');
      function matching(snapshot: ObservationSnapshot): boolean {
        if (snapshot.session.sessionId !== sessionId) return false;
        const record = snapshot.records.find(item => item.finalizeId === capture!.finalizeId && item.sourceAttemptId === task!.attemptId);
        if (record) return record.rawText === text && record.textSource === 'asr';
        const drafts = [...snapshot.session.pendingCaptures, ...(snapshot.session.activeCapture ? [snapshot.session.activeCapture] : [])];
        return drafts.some(item => item.draftId === task!.draftId && (item.selectedAttemptId ?? item.currentAttemptId) === task!.attemptId && item.rawText === text && item.textSource === 'asr');
      }
      need(matching(local.snapshot) && matching(localReceipt.snapshot) && matching(original.snapshot), 'SERVER_CONFIRMATION_LOCAL_TEXT_MISMATCH');
      const saved = await data.readAttemptAudio(sessionId, task.draftId, task.attemptId); current();
      try {
        need(saved.bytes instanceof Uint8Array && saved.bytes.byteLength === metadata.byteLength && saved.attempt.attemptId === task.attemptId
          && saved.attempt.checksum.value === metadata.sourceSha256 && saved.attempt.mimeType === metadata.mimeType
          && saved.attempt.durationMs === metadata.durationMs && (await digest(saved.bytes)).value === metadata.sourceSha256, 'SERVER_CONFIRMATION_LOCAL_AUDIO_MISMATCH');
      } finally { saved.bytes.fill(0); }
      current();
      operationId = 'asr-ack-' + await sha(canonical({ owner: memberId, ticket: task.ticket, metadata, materialId })!); current();
      const request = { operationId, ticket: task.ticket, metadata, materialId };
      const intent: ConfirmationIntent = { schema: 'kdl.asr.server-confirmation.intent.v1', operationId, ticket: task.ticket, materialId,
        requestSha256: await sha(canonical(request)!) }; current();
      const metadataSha256 = await sha(JSON.stringify(metadata)), textSha256 = await sha(text); current();
      function checkTask(currentTask: TranscriptionTask | undefined): asserts currentTask is TranscriptionTask {
        need(currentTask && currentTask.draftId === task!.draftId && currentTask.attemptId === task!.attemptId && currentTask.generation === task!.generation
          && currentTask.state === 'completed' && currentTask.ticket === task!.ticket && canonical(currentTask.metadata) === canonical(task!.metadata)
          && canonical(currentTask.command) === canonical(task!.command), 'SERVER_CONFIRMATION_TASK_CHANGED');
      }
      function checkedReceipt(ack: unknown): ServerFirstTextReceipt {
        need(object(ack) && Object.keys(ack).sort().join(',') === [...receiptKeys].sort().join(',')
          && ack.schema === 'kdl.asr.first-text-ack.v1' && ack.scope === 'server-material-saved' && ack.browserLocalSaved === false
          && ack.operationId === operationId && ack.owner === memberId && ack.ticket === task!.ticket && ack.materialId === materialId && ack.classId === classId
          && ack.metadataSha256 === metadataSha256 && ack.textSha256 === textSha256 && ack.sourceSha256 === metadata.sourceSha256
          && ack.sourceBytes === metadata.byteLength && ack.mimeType === metadata.mimeType
          && hash(ack.resultSha256) && hash(ack.materialSourceSha256) && hash(ack.firstTranscriptSha256)
          && Number.isSafeInteger(ack.materialVersion) && Number(ack.materialVersion) >= 2
          && typeof ack.acknowledgedAt === 'string' && Number.isFinite(Date.parse(ack.acknowledgedAt)), 'SERVER_CONFIRMATION_RECEIPT_MISMATCH');
        return structuredClone(ack) as unknown as ServerFirstTextReceipt;
      }
      const persisted = await tasks.read(sessionId); current();
      const persistedTask = persisted.tasks.find(item => item.id === task.id); checkTask(persistedTask);
      if (persistedTask.serverConfirmationIntent !== undefined) need(canonical(persistedTask.serverConfirmationIntent) === canonical(intent), 'SERVER_CONFIRMATION_INTENT_CONFLICT');
      if (persistedTask.serverConfirmationReceipt !== undefined) {
        need(canonical(persistedTask.serverConfirmationIntent) === canonical(intent), 'SERVER_CONFIRMATION_INTENT_CONFLICT');
        return { status: 'confirmed', operationId, receipt: checkedReceipt(persistedTask.serverConfirmationReceipt) };
      }
      if (persistedTask.serverConfirmationIntent === undefined) await change(task.id, currentTask => {
        checkTask(currentTask);
        const old = currentTask.serverConfirmationIntent;
        if (old !== undefined) need(canonical(old) === canonical(intent), 'SERVER_CONFIRMATION_INTENT_CONFLICT');
        currentTask.serverConfirmationIntent = intent;
      });
      current();
      const response = await transport.request({ path: '/api/m014/ack', method: 'POST', json: request, maxResponseBytes: 16384, isCurrent }); current();
      if (response.status === 404) return { status: 'unconfirmed', operationId, code: 'SERVER_CONFIRMATION_UNSUPPORTED' };
      const value = response.value;
      if (!response.ok || !object(value) || value.ok !== true) {
        const error = object(value) && object(value.error) ? value.error : {};
        return { status: 'unconfirmed', operationId, code: typeof error.code === 'string' ? error.code : 'SERVER_CONFIRMATION_UNAVAILABLE' };
      }
      const receipt = checkedReceipt(value.ack);
      await change(task.id, currentTask => {
        checkTask(currentTask);
        need(canonical(currentTask.serverConfirmationIntent) === canonical(intent) && currentTask.state === 'completed'
          && currentTask.ticket === task.ticket && canonical(currentTask.command) === canonical(task.command), 'SERVER_CONFIRMATION_TASK_CHANGED');
        currentTask.serverConfirmationReceipt = receipt;
      });
      return { status: 'confirmed', operationId, receipt };
    } catch (error) {
      const value = error as { code?: unknown; message?: unknown };
      const code = typeof value.code === 'string' ? value.code : typeof value.message === 'string' && /^[A-Z][A-Z0-9_]+$/.test(value.message) ? value.message : 'SERVER_CONFIRMATION_UNAVAILABLE';
      return { status: 'unconfirmed', ...(operationId ? { operationId } : {}), code };
    }
  }
  return { confirm(options: { task: TranscriptionTask; materialId: string }): Promise<FirstTextServerConfirmationResult> {
    const operation = tail.catch(() => {}).then(() => confirm(options)); tail = operation; return operation;
  } };
}
