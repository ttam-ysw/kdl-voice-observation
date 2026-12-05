import { DataError } from '../../../data/value.mjs';
import { createCaptureLock } from '../../../frontend/local-capture-lock.js';
import { createCollectionSessions } from './collection-session.ts';
import type { CollectionSessions } from './collection-session.ts';
import type { ObservationService } from './observation-types.ts';
import type { ObservationRepository } from './observation-repository.ts';
import type { NavigationRepository } from './storage-repository-types.ts';
import type { TranscriptionTaskStore } from './transcription-types.ts';
import { openObservationRepository } from './observation-repository.ts';
import { createPreparedMicrophone } from './recording/prepared-microphone.ts';
import { createCaptureController } from './capture-controller.ts';
import { createTranscriptionCoordinator } from './transcription-coordinator.ts';
import { createTranscriptionClient } from './transcription-client.ts';
import { createMediaOwner } from './media-ownership.ts';
import { bindCollectionPlayback, playCollectionAudio, releaseCollectionAudio, stopCollectionAudio } from './media-playback.ts';
import { openCollectionInterviewStore, createCollectionInterviewRecorder } from './interview-runtime.ts';
import { openTranscriptionTaskRepository } from './transcription-task-repository.ts';
import { createObservationService } from './observation-service.ts';
import { openPortalRepository } from './portal-repository.ts';
import { openNavigationRepository } from './navigation-repository.ts';
import { openDerivedRepository } from './derived-repository.ts';
import { openGuidanceRepository } from './guidance-repository.ts';
import { createLedgerExportService } from './ledger-export.ts';
import { createAudioExportService } from './audio-export.ts';
import { createExportConfirmationService } from './export-confirmation.ts';
import { createAudioCleanupService } from './audio-cleanup.ts';
import { createM021ExportController } from './export-controller.ts';
import { createOnlineMaterialSync } from './material-sync.ts';
import { createOnlineInterviewSync, interviewSyncPending } from './interview-sync.ts';
import { createFusionSync } from './fusion-sync.ts';
import { createFusionLiveController } from './classroom-controller.ts';
import type { ClassroomControllerOptions } from './controller-types.ts';
import { closeCollectionClass } from './close-classroom.ts';
import { createGuidanceCommands } from './guidance-commands.ts';
import { reviewWorkbook } from './review-export.ts';

// Importing this module allocates no microphone, connection or capture owner.
// Each controller receives one coordinator; opening this runtime never starts
// task dispatch. TypeScript owns the journals and original first-text protocol.
export interface CollectionRuntime {
  data: ObservationService; tasks: TranscriptionTaskStore; sessions: CollectionSessions;
  ledgerExports: ReturnType<typeof createLedgerExportService>;
  idle(): Promise<void>; close(): Promise<void>;
}
export interface CollectionRuntimeOptions {
  openStore?(): Promise<ObservationRepository>; openTasks?(): Promise<TranscriptionTaskStore>;
  openNavigation?(): Promise<NavigationRepository>; createDataService?: typeof createObservationService;
  createLedgerExports?: typeof createLedgerExportService;
}
/** One caller owns these connections. Import and construction are inert; a
 * failed open closes every acquired connection and the next get can retry. */
export function createCollectionRuntime(options: CollectionRuntimeOptions = {}) {
  let pending: Promise<CollectionRuntime> | null = null, closed = false, closing: Promise<void> | null = null;
  let sessionService: CollectionSessions | null = null;
  const resources: { close(): void }[] = [], running = new Set<Promise<unknown>>();
  const requireOpen = () => { if (closed) throw new DataError('COLLECTION_RUNTIME_CLOSED'); };
  function closeResources() { for (const resource of resources.splice(0).reverse()) { try { resource.close(); } catch {} } }
  async function idle() { while (running.size) await Promise.allSettled([...running]); }
  function tracked<T>(action: () => Promise<T>): Promise<T> {
    try { requireOpen(); } catch (error) { return Promise.reject(error); }
    const work = Promise.resolve().then(action); running.add(work);
    void work.then(() => running.delete(work), () => running.delete(work)); return work;
  }
  async function close() {
    if (closing) return closing;
    closed = true;
    return closing = (async () => { await pending?.catch(() => {}); await idle(); closeResources(); })();
  }
  function get(): Promise<CollectionRuntime> {
    try { requireOpen(); } catch (error) { return Promise.reject(error); }
    if (!pending) {
      const opening = (async () => {
        try {
          if (!globalThis.crypto?.subtle) throw new DataError('SECURE_CONTEXT_REQUIRED');
          const store = await (options.openStore ?? openObservationRepository)(); resources.push(store); requireOpen();
          const data = (options.createDataService ?? createObservationService)(store, { schemaVersion: '1.4' });
          const navigation = await (options.openNavigation ?? openNavigationRepository)(); resources.push(navigation); requireOpen();
          sessionService = createCollectionSessions({ data, navigation });
          const tasks = await (options.openTasks ?? openTranscriptionTaskRepository)(); resources.push({ close: () => tasks.close?.() }); requireOpen();
          const ledgerExports = (options.createLedgerExports ?? createLedgerExportService)(store);
          return { data, tasks, sessions: recordingSessions, ledgerExports, idle, close };
        } catch (error) { closeResources(); throw error; }
      })();
      pending = opening;
      void opening.catch(() => { if (pending === opening) pending = null; });
    }
    return pending;
  }
  const recordingSessions = {
    durableIntent: true as const,
    locate: () => tracked(async () => { await get(); return sessionService!.locate(); }),
    prepareStart: (...args: Parameters<CollectionSessions['prepareStart']>) => tracked(async () => { await get(); return sessionService!.prepareStart(...args); }),
    create: (...args: Parameters<CollectionSessions['create']>) => tracked(async () => { await get(); return sessionService!.create(...args); }),
    start: (...args: Parameters<CollectionSessions['start']>) => tracked(async () => { await get(); return sessionService!.start(...args); }),
    read: (...args: Parameters<CollectionSessions['read']>) => tracked(async () => { await get(); return sessionService!.read(...args); }),
    end: (id: string) => tracked(async () => {
      await get(); const lock = createCaptureLock(id);
      if (!await lock.acquire()) throw new DataError('CAPTURE_OWNED');
      try { return await sessionService!.end(id); } finally { await lock.release(); }
    }),
  };
  // The transcription controller already holds the writer lock. Its original
  // explicit end uses the caller's operation ID rather than endEmpty's ID.
  const sessions = { ...recordingSessions, end: (id: string, operationId: string) => tracked(async () => (await get()).data.execute(id, { type: 'end', operationId })) };
  return { get, sessions, idle, close };
}
export function openCollectionRuntime(options: CollectionRuntimeOptions = {}): Promise<CollectionRuntime> {
  return createCollectionRuntime(options).get();
}

export const collectionRecordingServices = Object.freeze({
  durableCommands: true,
  acquireSound: () => createMediaOwner({ kind: 'playback', label: '课堂提示音' }).acquire(),
  bindAudio: bindCollectionPlayback, playAudio: playCollectionAudio, releaseAudio: releaseCollectionAudio, stopAudio: stopCollectionAudio,
  openRuntime: openCollectionRuntime,
  openStore: openObservationRepository,
  createMicrophone: createPreparedMicrophone,
  createCaptureController,
  createTranscriptionCoordinator,
  createTranscriptionClient,
  openInterviewStore: openCollectionInterviewStore,
  createInterviewRecorder: createCollectionInterviewRecorder,
  openPortalStore: openPortalRepository, openDerivedStore: openDerivedRepository, openGuidanceStore: openGuidanceRepository,
  createAudioExportService, createExportConfirmationService, createAudioCleanupService, createExportController: createM021ExportController,
  createOnlineMaterialSync, createOnlineInterviewSync, interviewSyncPending, createFusionSync,
  createClassroomController: (options: ClassroomControllerOptions) => createFusionLiveController({ ...options, closeClass: closeCollectionClass }),
  createGuidanceCommands, createReviewWorkbook: reviewWorkbook,
});
