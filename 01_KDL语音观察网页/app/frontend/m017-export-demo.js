import { createM017ExportPage } from './m017-export-page.js';

/** Fictitious services: only memory and timers; no byte generation or storage. */
export function createM017ExportDemo({ scenario = 'ready', onChange } = {}) {
  const fileName = 'KDL-m016-fictional-0123456789abcdef-原音.zip';
  let phase = scenario === 'incomplete' || scenario === 'recovered' ? 'handed-off' : scenario;
  let ledgerPhase = scenario === 'blocked' ? 'ready' : 'handed-off';
  const current = () => ({ phase, fileName, operationId: phase === 'ready' || phase === 'blocked' ? null : 'fictional-operation', packageComplete: scenario !== 'incomplete', missingCount: scenario === 'incomplete' ? 2 : 0 });
  const audioExports = {
    async inspect() { if (phase === 'blocked' && ledgerPhase === 'handed-off') phase = 'ready'; return current(); },
    async prepare() { await new Promise(done => setTimeout(done, 600)); phase = 'frozen'; return current(); },
    async markHandedOff() { phase = 'handed-off'; return current(); },
    async markFailure() { phase = 'failed'; return current(); },
  };
  if (scenario === 'conflict') audioExports.inspect = async () => { const next = current(); phase = 'handed-off'; return next; };
  const ledger = () => ({ phase: ledgerPhase, operationId: 'fictional-ledger', fileName: 'KDL-m016-fictional-0123456789abcdef-账本.zip' });
  const page = createM017ExportPage({ session: { id: 'fictional', observer: '虚构观察员', target: '虚构蓝3', recordCount: 3, activeRecordCount: 2, pendingCount: 0 },
    ledgerExports: { async inspect() { return ledger(); }, async prepare() { return ledger(); }, async markHandedOff() { ledgerPhase = 'handed-off'; return ledger(); } },
    audioExports, deliver() {}, onChange });
  setTimeout(() => { page.element.querySelector('[data-testid="export-continue"]')?.click(); }, 0);
  return page;
}
