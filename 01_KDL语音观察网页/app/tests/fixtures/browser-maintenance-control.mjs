import { createApp } from 'vue';
import BrowserMaintenance from '../../frontend-pilot/src/components/BrowserMaintenance.vue';
import { createBrowserMaintenanceControl } from '../../frontend-pilot/src/services/browser-maintenance-control.ts';
import { createOriginWriteFence } from '../../frontend-pilot/src/services/origin-write-fence.ts';
import { browserWriteIntentKey } from '../../data/browser-write-intent.mjs';
import { browserProfileKey } from '../../data/browser-participant-roster.mjs';
import { prepareLegacySeven, settleAndClose, newLegacyWriter } from './browser-participant-roster.mjs';
let app, control, round;
export { prepareLegacySeven, settleAndClose, newLegacyWriter };
export async function begin(scope = 'owned-managed-cohort', unknownParticipants = []) {
  round = await createOriginWriteFence().begin({ scope, unknownParticipants });
  return { epoch: round.epoch, value: localStorage.getItem(browserWriteIntentKey) };
}
export async function seedLegacyIntent() {
  const value = { schema: 'kdl.origin-maintenance-intent.v1', origin: location.origin, epoch: 'original-v1-maintenance', preparedAt: new Date().toISOString() };
  localStorage.setItem(browserWriteIntentKey, JSON.stringify(value)); return value;
}
export async function mount() {
  const before = (await indexedDB.databases()).map(row => row.name).sort(), storageBefore = localStorage.getItem(browserProfileKey);
  control = createBrowserMaintenanceControl(); const status = await control.status();
  app = createApp(BrowserMaintenance, { control }); app.mount(document.querySelector('#mount'));
  await new Promise(done => setTimeout(done, 10));
  return { before, after: (await indexedDB.databases()).map(row => row.name).sort(), storageBefore, storageAfter: localStorage.getItem(browserProfileKey),
    state: status, exposedMethods: Object.keys(control).sort(), raw: localStorage.getItem(browserWriteIntentKey) };
}
export async function status() { return control.status(); }
export async function verify() { return control.verifyLocalStop(); }
export async function verifyTwice() { const [first, second] = await Promise.all([control.verifyLocalStop(), control.verifyLocalStop()]); return { first, second }; }
export async function weakerRecovery() {
  try { await createOriginWriteFence().begin({ scope: 'owned-managed-cohort', unknownParticipants: [] }); return { ok: true }; }
  catch (error) { return { ok: false, code: error.code }; }
}
export async function shutdown() { app?.unmount(); }
