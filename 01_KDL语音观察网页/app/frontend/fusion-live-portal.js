import { openFusionClassSettings } from './fusion-class-settings.js';
import { createFusionCardPortal } from './fusion-card-portal.js';
import { installFusionTouch } from './fusion-touch.js';
import { openFusionPortalStore } from './fusion-portal-store.js';
import { createFusionLiveController } from './fusion-live-controller.js';
import { openTranscriptionServices } from './local-transcription-service.js';
import { createPreparedMicrophone } from '../recording/prepared-microphone.mjs';
import { openObservationStore } from '../data/indexeddb-store.mjs';
import { createAudioExportService } from '../data/audio-export.mjs';
import { createExportConfirmationService } from '../data/export-confirmation.mjs';
import { createAudioCleanupService } from '../data/audio-cleanup.mjs';
import { createFusionApi } from '../fusion/api-client.mjs';
import { openFusionStore } from '../fusion/derived-store.mjs';
import { openGuidanceStore } from '../fusion/guidance-store.mjs';
import { createFusionSync } from '../fusion/sync-coordinator.mjs';
import { U031_TRIAL_NOTICE } from '../fusion/result-view.mjs';
import { digest } from '../data/value.mjs';
import { element } from './components.js';
import { createOnlineClassroomHub } from './online-classroom.js';
import { createOnlineObservationBridge } from './online-observation-bridge.js';
import { admitLegacyBrowserClient } from '../data/legacy-write-fence.mjs';

// Admission precedes device metadata, store recovery and any microphone work.
try { await admitLegacyBrowserClient(); }
catch (error) {
  const status = document.createElement('p'); status.setAttribute('role', 'status');
  status.textContent = error.code === 'ORIGIN_WRITES_FROZEN' ? '本机资料正在核对与备份，现有录音和文字已保留。请等待维护结束后重新进入。' : '本机资料状态暂时无法核对，请保留此浏览器中的资料后重试。';
  document.querySelector('#app')?.replaceChildren(status); throw error;
}

const app = document.querySelector('#app');
installFusionTouch();
const localHost = element('section', { className: 'online-local-host', testId: 'local-classroom-host' });
app.append(localHost);
localHost.append(element('p', { className: 'fusion-demo-notice', text: '正在载入智能工作台…', role: 'status' }));
let csrf = '', portal, onlineState, config;
const onlineObservation = createOnlineObservationBridge({ mount: app });
const onlineHub = createOnlineClassroomHub({ mount: app, localHost,
  onWorkspaceChange: state => { onlineState = state; portal?.setOnlineState(state); },
  onSyncMaterials: (classroom, controls) => onlineObservation.syncSaved(classroom, controls),
  onStartObservation: async (classroom, controls) => {
    onlineHub.setObservationActive(true);
    const loading = element('p', { className: 'fusion-demo-notice', role: 'status', text: '正在进入观察；如有已提交的转写，先等待它保存完成…' });
    app.append(loading);
    try { await onlineObservation.open(classroom, controls); }
    catch (error) { await controls.onReturn(); throw error; }
    finally { loading.remove(); }
  },
});
// Preserve the accepted full-height recording layout when returning from the workbench.
const viewObserver = new MutationObserver(() => {
  const observing = localHost.querySelector('.m027-card-portal')?.dataset.view === 'observe';
  if (!localHost.hidden) onlineHub.setLocalObservationActive(!!observing);
});
viewObserver.observe(localHost, { subtree: true, attributes: true, attributeFilter: ['data-view'] });
const api = createFusionApi({ csrfToken: () => csrf }), microphone = createPreparedMicrophone();
try {
  const session = await api.session().catch(async error => {
    // The shared classroom list remains available without the separate analysis service.
    await onlineHub.ready;
    const member = onlineHub.getMember();
    if (!member?.id) throw error;
    return { memberId: member.id, csrfToken: '' };
  }); csrf = session.csrfToken;
  const account = session.memberId;
  const metadata = await openFusionPortalStore(account), saved = await metadata.read();
  const services = openTranscriptionServices(), runtime = await services.get(), derived = await openFusionStore();
  const guidanceStore = await openGuidanceStore(account).catch(() => null);
  const store = await openObservationStore(), exportServices = { ledger: runtime.ledgerExports,
    audio: createAudioExportService(store), confirm: createExportConfirmationService(store), cleanup: createAudioCleanupService(store) };
  for (const c of saved.classes) {
    try {
      const s = await runtime.data.readMetadata(c.id);
      if (s.session.sessionStatus === 'observing' || s.session.sessionStatus === 'ended') c.summary = {
        ended: s.session.sessionStatus === 'ended', records: s.records.map(r => ({ revoked: r.revoked, judgments: [], status: 'awaiting_sync' })),
      };
    } catch (e) { if (e.code !== 'SESSION_NOT_FOUND') throw e; }
  }
  const subjectId = async value => 'sub-' + (await digest(new TextEncoder().encode(value.trim()))).value.slice(0, 32);
  async function openController(c) {
    return createFusionLiveController({ classroom: c, runtime, exportServices, microphone, api, derived, guidanceStore,
      async endSession() {
        // createM021RealController has already verified its transcription ownership lease.
        const before = await runtime.data.readMetadata(c.id);
        if (before.session.sessionStatus !== 'ended') await runtime.data.execute(c.id, { type: 'end', operationId: c.id + '-end' });
        return (await runtime.data.readMetadata(c.id)).session.sessionStatus === 'ended';
      },
    });
  }
  async function createController(c) {
    // Keep the existing local start contract; a list fallback never fabricates a binding.
    const session = await api.session();
    if (session.memberId !== account) throw Error('登录账号已变化，请刷新工作台后继续。');
    csrf = session.csrfToken;
    config = await api.config();
    c.observer = account;
    await runtime.data.create(c.id, { observer: account, observationTarget: c.selected.join('、') }, `${c.id}-create`);
    if ((await runtime.data.readMetadata(c.id)).session.sessionStatus === 'not_started')
      await runtime.data.execute(c.id, { type: 'start', operationId: `${c.id}-start` });
    if (!await derived.readBinding(c.id)) {
      const next = await api.createClass({ localSessionId: c.id, context: { subject_ids: await Promise.all(c.selected.map(subjectId)),
          boundary_status: c.selected.length === 1 ? 'clear' : 'unclear' }, ruleHash: config.ruleHash });
      await createFusionSync({ observation: runtime.data, derived, transport: api }).enable(next);
    }
    return openController(c);
  }
  const settings=(controller,trigger,host,onClose,appendExtras)=>openFusionClassSettings({controller,trigger,host,onClose,appendExtras,onReturn:()=>portal.refresh()});
  config = await api.config().catch(() => null);
  portal = createFusionCardPortal({ account, accountLabel: '团队测试账号', candidateRoster: saved.candidates, candidateTones: saved.candidateTones, classes: saved.classes,
    mount: localHost,
    onlineState, onOpenOnline: id => onlineHub.showOnline(id), onRefreshOnline: () => onlineHub.refresh(), onMessages: (trigger, options) => onlineHub.showMessages(trigger, options),
    prepareMicrophone: () => microphone.prepare(),
    demo: false, persist: value => metadata.save(value), createController, openController, onSettings: settings,
    noticeText: config ? ''
      : '本地分析连接未就绪；在线课堂仍可进入，本机已有材料保留。' });
} catch (e) {
  localHost.replaceChildren(element('p', { className: 'fusion-demo-notice', role: 'alert', text: e.code === 'FUSION_AUTH_REQUIRED'
    ? '团队登录已失效，请重新扫描手机测试入口。' : `工作台暂未载入：${e.message}。请刷新重试。` }));
}
function suspend() { portal?.suspend(); microphone.release(); onlineObservation.suspend(); }
window.addEventListener('pagehide', suspend);
document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); else { microphone.refreshReadiness(); onlineObservation.refreshReadiness(); } });
window.addEventListener('focus', () => { microphone.refreshReadiness(); onlineObservation.refreshReadiness(); });
