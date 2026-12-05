import { openObservationStore } from '../data/indexeddb-store.mjs';
import { createObservationService } from '../data/observation-service.mjs';
import { createLedgerExportService } from '../data/ledger-export.mjs';
import { openSessionNavigation } from '../data/session-navigation.mjs';
import { createLocalSessionService } from './local-session-service.js';
import { createCaptureLock } from './local-capture-lock.js';

export function openRecordingServices({ schemaVersion = '1.3', openStore = openObservationStore, createDataService = createObservationService,
  openNavigation = openSessionNavigation, createLedgerExports = createLedgerExportService } = {}) {
  let pending;
  const get = () => pending ||= (async () => {
    if (!globalThis.crypto?.subtle) throw Object.assign(new Error('SECURE_CONTEXT_REQUIRED'), { code: 'SECURE_CONTEXT_REQUIRED' });
    const store = await openStore(); let navigation;
    try {
      const data = createDataService(store, { schemaVersion }); navigation = await openNavigation();
      const sessions = createLocalSessionService({ data, navigation });
      const end = sessions.end;
      sessions.end = async (...args) => {
        const lock = createCaptureLock(args[0]);
        if (!await lock.acquire()) throw Object.assign(new Error('课堂正在另一页面录音或保存'), { code: 'CAPTURE_OWNED' });
        try { return await end(...args); } finally { await lock.release(); }
      };
      return { data, sessions, ledgerExports: createLedgerExports(store) };
    } catch (error) { navigation?.close(); store.close(); throw error; }
  })().catch(error => { pending = null; throw error; });
  const sessions = { durableIntent: true };
  for (const method of ['locate', 'prepareStart', 'create', 'start', 'read', 'end']) sessions[method] = async (...args) => (await get()).sessions[method](...args);
  return { sessions, get };
}
