import { createLocalInterviewService } from '../../frontend-pilot/src/local-interview.ts';
import { createOnlineInterviewSync } from '../../frontend-pilot/src/services/interview-sync.ts';
import { createExtendedBrowserBackup, verifyPrivateBrowserBackup, decodePrivateValue } from '../../frontend-pilot/src/services/legacy-browser-storage.ts';
import { interviewHash } from '../../fusion/interview-session.mjs';
import { createApp, h, shallowRef } from 'vue';
import InterviewTranscript from '../../frontend-pilot/src/components/InterviewTranscript.vue';
import InterviewCapturePanel from '../../frontend-pilot/src/components/InterviewCapturePanel.vue';
import KdlDialogHost from '../../frontend-pilot/src/ui/components/KdlDialogHost.vue';
import type { InterviewSession, InterviewSnapshot } from '../../frontend-pilot/src/services/interview-types.ts';
import '../../frontend-pilot/src/ui/tokens.css';

const config = await (await fetch('/fixture-config.json')).json();
const session = shallowRef<InterviewSession | null>(null), capture = shallowRef<InterviewSnapshot | null>(null);
let micRequests = 0;
let recoveryControlAppearances = 0;
const liveNotices: string[] = [];
const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
navigator.mediaDevices.getUserMedia = constraints => { micRequests++; return gum(constraints); };
const sync = createOnlineInterviewSync({ classId: config.classId, memberId: 'alice', deviceId: 'phone-live', localSessionId: 'local-live', getCsrfToken: () => 'fixture-csrf' });
const service = await createLocalInterviewService({ classId: config.classId, observerId: 'alice', scope: 'speech-browser-alice', indicators: ['U001'], canRecord: () => true,
  changed: (value, state) => { session.value = value; capture.value = state; if (state?.phase === 'recording' && state.liveTranscription && liveNotices.at(-1) !== state.liveTranscription.notice) liveNotices.push(state.liveTranscription.notice); },
  strategy: { classId: config.classId, observerId: 'alice', scope: 'speech-browser-alice', students: config.students, members: [], indicatorIds: ['U001'], canRecord: () => true,
    beforeRecord: async (value, segmentId, store) => { const lease = await (await fetch('/fixture-capture', { method: 'POST' })).json(); return sync.beforeRecord(value, segmentId, store, lease.captureId); },
    afterRecord: (value, store) => sync.afterRecord(value, store), afterRecovery: (value, store) => sync.flush(value, store),
    afterEdit: (value, store) => sync.flush(value, store), getDerived: (value, store) => sync.readDerived(value, store),
    speechRequest: body => sync.speechRequest(body), syncAudio: (value, store, boundary) => sync.syncAudio(value, store, boundary),
  },
});
const rows = await service.list();
if (rows.length) await service.choose(rows[0]!.id); else await service.create();
const fixture = {
  start: () => service.capture('start'), pause: () => service.capture('pause'), resume: () => service.capture('resume'), stop: () => service.capture('stop'),
  snapshot() { const value = service.snapshot(); return { ...value, micRequests, recoveryControlAppearances, liveNotices: [...liveNotices], session: value.session && { ...value.session, iflytekSpeech: value.session.iflytekSpeech && { ...value.session.iflytekSpeech, pieces: value.session.iflytekSpeech.pieces.map(({ audio, ...row }) => ({ ...row, byteLength: audio.size })) } } }; },
  async recover() { await service.reconcileTranscription(); return fixture.snapshot(); },
  async backup() {
    const backup = await createExtendedBrowserBackup(); await verifyPrivateBrowserBackup(backup);
    const database = backup.databases.find(row => row.name === 'kdl-interviews-v1')!;
    const decoded = await decodePrivateValue(database.tables.find(row => row.name === 'sessions')!.rows[0]!.value) as InterviewSession;
    return { version: database.version, hashes: await Promise.all(decoded.iflytekSpeech!.pieces.map(row => interviewHash(row.audio))),
      expected: decoded.iflytekSpeech!.pieces.map(row => row.sha256), firstText: decoded.document.turns.map(row => row.firstFinal) };
  },
  async exported() { const result = await service.exportFiles(true, false); return result.index; },
  showSaveFailure() { if (capture.value) capture.value = { ...capture.value, phase: 'save_failed', error: 'INTERVIEW_STORAGE_FAILED', pendingCount: 1, canRetrySave: true }; },
  async close() { await service.dispose(); await sync.idle(); sync.stop(); },
};
Object.assign(window, { interviewSpeechFixture: fixture });
createApp({ render: () => h('main', { style: 'height:700px;max-width:390px;margin:auto;padding:16px;display:flex;flex-direction:column' }, [
  h('h1', '虚构访谈实时转写验证'),
  h(InterviewCapturePanel, { session: session.value, capture: capture.value, busy: false, canRecord: true }),
  h('output', { 'data-testid': 'speech-status' }, capture.value?.liveTranscription?.notice),
  h(InterviewTranscript, { style: 'flex:1', turns: session.value?.document.turns ?? [], derived: null, listening: capture.value?.phase === 'recording' }),
  h(KdlDialogHost),
]) }).mount('#app');
new MutationObserver(records => {
  for (const record of records) for (const node of record.addedNodes) if (node instanceof Element
    && (node.matches('[data-testid="interview-retry-save"], [data-testid="interview-export-pending"]') || node.querySelector('[data-testid="interview-retry-save"], [data-testid="interview-export-pending"]')))
    recoveryControlAppearances++;
}).observe(document.querySelector('#app')!, { childList: true, subtree: true });
