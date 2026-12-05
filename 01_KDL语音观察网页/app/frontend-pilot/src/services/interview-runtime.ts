import { interviewError, interviewIdentifier, requireInterview } from '../../../fusion/interview-session.mjs';
import { openInterviewRepository } from './interview-repository.ts';
import { openCompatibleInterviewRepository } from './interview-stream-repository.ts';
import { createInterviewRecorder } from './interview-recorder.ts';
import type { InterviewStore } from './interview-types.ts';

type Recorder = ReturnType<typeof createInterviewRecorder>;
type RepositoryOptions = Parameters<typeof openInterviewRepository>[0];
type RecorderOptions = Parameters<typeof createInterviewRecorder>[0];
type Source = { factory: IDBFactory | undefined; name: string };
type Entry = { store: InterviewStore; references: number; recorders: Map<string, Recorder>; source: Source; closed: boolean };
export interface InterviewRuntimeOptions {
  openRepository?: typeof openInterviewRepository;
  createRecorder?: typeof createInterviewRecorder;
}

/** A surface never owns the last unsaved tail. Its original recorder and sole
 * connection survive until that same object durably reconciles its metadata. */
export function createInterviewRuntime({ openRepository = openCompatibleInterviewRepository, createRecorder = createInterviewRecorder }: InterviewRuntimeOptions = {}) {
  const retained = new Map<string, Entry>();
  const opening = new Map<string, { source: Source; promise: Promise<Entry> }>();
  const connections = new WeakMap<object, { entry: Entry; closed: boolean }>();
  const unsettled = (recorder: Recorder) => { const value = recorder.snapshot(); return value.pendingCount > 0 || value.canRetrySave || ['starting','recording','saving','pausing','stopping'].includes(value.phase); };
  const sourceOf = (options: RepositoryOptions): Source => ({ factory: options.factory ?? globalThis.indexedDB, name: options.name ?? 'kdl-interviews-v1' });
  function sameSource(first: Source, next: Source) {
    requireInterview(first.factory === next.factory && first.name === next.name, 'INTERVIEW_RUNTIME_SOURCE_CONFLICT');
  }
  function collect(scope: string, entry: Entry) {
    if (entry.closed || retained.get(scope) !== entry) return;
    for (const [id, recorder] of entry.recorders) if (recorder.snapshot().disposed && !unsettled(recorder)) entry.recorders.delete(id);
    if (!entry.references && !entry.recorders.size) {
      entry.closed = true; retained.delete(scope); entry.store.close();
    }
  }
  async function openCollectionInterviewStore(options: RepositoryOptions): Promise<InterviewStore> {
    requireInterview(interviewIdentifier(options?.scope), 'INTERVIEW_STORAGE_UNAVAILABLE');
    const scope = options.scope, source = sourceOf(options);
    let entry = retained.get(scope);
    if (entry) sameSource(entry.source, source);
    else {
      let request = opening.get(scope);
      if (request) sameSource(request.source, source);
      else {
        const promise = Promise.resolve().then(async () => {
          const store = await openRepository(options);
          if (store.scope !== scope) { store.close(); throw interviewError('INTERVIEW_RUNTIME_SCOPE_CONFLICT'); }
          const created: Entry = { store, references: 0, recorders: new Map(), source, closed: false };
          retained.set(scope, created); return created;
        });
        request = { source, promise }; opening.set(scope, request);
      }
      try { entry = await request.promise; }
      finally { if (opening.get(scope) === request) opening.delete(scope); }
    }
    const current = entry; current.references++;
    const connection = { entry: current, closed: false };
    const store: InterviewStore = { ...current.store, close() {
      if (connection.closed) return; connection.closed = true; current.references--; collect(scope, current);
    } };
    connections.set(store, connection); return store;
  }
  function createCollectionInterviewRecorder(options: RecorderOptions): Recorder {
    const connection = connections.get(options.store), scope = options.store.scope;
    requireInterview(connection && !connection.closed && !connection.entry.closed && retained.get(scope) === connection.entry, 'INTERVIEW_RUNTIME_CONNECTION_CLOSED');
    const entry = connection.entry, prior = entry.recorders.get(options.sessionId);
    if (prior && unsettled(prior)) {
      if (prior.snapshot().disposed) return prior;
      throw Error('已有访谈仍在保存，请先返回原页面核对。');
    }
    const recorder = createRecorder(options); entry.recorders.set(options.sessionId, recorder);
    const dispose = recorder.dispose.bind(recorder), retry = recorder.retrySave.bind(recorder);
    recorder.dispose = async () => { try { return await dispose(); } finally { collect(scope, entry); } };
    recorder.retrySave = async () => { try { return await retry(); } finally { collect(scope, entry); } };
    return recorder;
  }
  return { openCollectionInterviewStore, createCollectionInterviewRecorder };
}

const runtime = createInterviewRuntime();
export const openCollectionInterviewStore = runtime.openCollectionInterviewStore;
export const createCollectionInterviewRecorder = runtime.createCollectionInterviewRecorder;
