import { runtimeHandoffFixture, denyFictionalExternalRequests } from './runtime-handoff.mjs';
import { runVerifiedCollectionTakeover } from '../../backend/core/runtime-handoff.mjs';

const cleanup = [], t = { after(fn) { cleanup.push(fn); } }, calls = denyFictionalExternalRequests(t);
try {
  const f = await runtimeHandoffFixture(t), selection = await f.selection();
  const result = await runVerifiedCollectionTakeover({ selection, stop: f.stop, env: f.env,
    backupDirectory: f.home + '/final-backup', recoveryDirectory: f.home + '/final-recovery' });
  process.send?.({ status: 'ACTIVE', home: f.home, controlDirectory: f.controlDirectory, stateDirectory: f.stateDirectory,
    budgetPath: f.budgetPath, dataNamespace: f.dataNamespace, origin: f.origin, env: f.env, operationId: f.operationId,
    selectionRequest: selection, selection: result.selection, memberToken: f.account.token, ledger: f.ledger(), providerCalls: calls });
  const keepAlive = setInterval(() => {}, 1000);
  process.on('message', async value => {
    if (value?.action === 'counts') process.send?.({ status: 'COUNTS', providerCalls: calls });
    if (value?.action === 'stop') {
      await result.stop(); for (const fn of cleanup.reverse()) await fn(); clearInterval(keepAlive); process.disconnect?.();
    }
  });
} catch (error) {
  process.send?.({ status: 'FAILED', code: error.code ?? error.message });
  for (const fn of cleanup.reverse()) { try { await fn(); } catch {} }
  process.exitCode = 1; process.disconnect?.();
}
