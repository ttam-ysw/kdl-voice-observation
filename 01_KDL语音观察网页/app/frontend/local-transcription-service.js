import { openRecordingServices } from './local-recording-service.js';
import { openTaskStore } from '../transcription/task-store.mjs';

export function openTranscriptionServices({ openStore, openTasks = openTaskStore, createDataService, openNavigation, createLedgerExports } = {}) {
  const recording = openRecordingServices({ schemaVersion: '1.4', ...(openStore ? { openStore } : {}), ...(createDataService ? { createDataService } : {}),
    ...(openNavigation ? { openNavigation } : {}), ...(createLedgerExports ? { createLedgerExports } : {}) }); let pending;
  const get = () => pending ||= recording.get().then(async runtime => ({ ...runtime, tasks: await openTasks() })).catch(error => { pending = null; throw error; });
  const sessions = { ...recording.sessions };
  // The M014 classroom owner already holds the exclusive recording lock.
  sessions.end = async (sessionId, operationId) => (await get()).data.execute(sessionId, { type: 'end', operationId });
  return { get, sessions };
}
