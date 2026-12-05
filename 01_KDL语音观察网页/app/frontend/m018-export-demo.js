import { createM018ExportPage } from './m018-export-page.js';

export function createM018ExportDemo({ scenario = 'ready', onChange } = {}) {
  let phase = scenario === 'recovered' || scenario === 'due' ? 'confirmed' : scenario;
  const batch = { exportSetId: 'fictional-batch', ledgerSnapshotId: 'fictional-snapshot' };
  const current = () => ({ phase, ...batch, confirmedAt: '2026-09-01T08:00:00.000Z', cleanupReminderAt: '2026-09-08T08:00:00.000Z', reminderStatus: scenario === 'due' ? 'due' : 'not_due', blockedCode: 'BOTH_FILES_NOT_HANDED_OFF' });
  const delivered = () => ({ phase: 'handed-off', operationId: 'fictional-export', packageComplete: true, ...batch, fileName: '虚构ZIP' });
  const service = { async inspect() { return delivered(); }, async prepare() { return delivered(); }, async markHandedOff() { return delivered(); } };
  const confirmations = {
    async inspect(id, { userRequested } = {}) { if (userRequested && ['unknown','conflict','recovering'].includes(phase)) phase = 'ready'; return current(); },
    async confirm() { await new Promise(r => setTimeout(r, 600)); phase = 'confirmed'; return current(); },
  };
  const page = createM018ExportPage({ session: { id: 'fictional', observer: '虚构观察员', target: '虚构蓝3', recordCount: 3, activeRecordCount: 2, pendingCount: 0 },
    ledgerExports: service, audioExports: service, confirmations, deliver() {}, onChange });
  setTimeout(() => page.element.querySelector('[data-testid="export-continue"]')?.click(), 0);
  return page;
}
