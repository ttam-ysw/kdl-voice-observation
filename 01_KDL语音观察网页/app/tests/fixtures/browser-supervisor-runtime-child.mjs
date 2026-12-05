import { join } from 'node:path';
import { runtimeHandoffFixture, denyFictionalExternalRequests } from './runtime-handoff.mjs';
import { startBrowserStopControl } from '../../backend/core/browser-stop-verification.mjs';
import { runVerifiedCollectionTakeover } from '../../backend/core/runtime-handoff.mjs';

// Actual capabilities stay in this owned child. IPC carries only fictional
// fixture inputs and descriptive results; a copied proof is never accepted.
const cleanup = [], t = { after(fn) { cleanup.push(fn); } }, calls = denyFictionalExternalRequests(t);
let fixture, controller, active;
process.on('message', async message => {
 try {
  if (message.action === 'initialize') {
   const { origin,controlOrigin,identity,certificateConfigPath } = message.value; process.env.KDL_M023_CERT_CONFIG=certificateConfigPath;fixture = await runtimeHandoffFixture(t,{freeze:false,origin});
   fixture.registry.register({operationId:'register-browser',participant:{id:'fictional-browser',kind:'managed-browser',protocol:'nuxt-fence-v1',origin,profileId:identity.profileId}});
   await fixture.prepare();
   const browserControlDirectory = join(fixture.home,'browser-control');
   controller = await startBrowserStopControl({review:fixture.review,controlOrigin,memberDirectory:fixture.stateDirectory,controlDirectory:browserControlDirectory,tls:fixture.certificate,
    bindings:[{participantId:'fictional-browser',profileId:identity.profileId,memberId:'admin',publicKey:identity.publicKey,publicKeySha256:identity.publicKeySha256}]});
   process.send?.({id:message.id,ok:true,value:{home:fixture.home,controlDirectory:fixture.controlDirectory,browserControlDirectory,stateDirectory:fixture.stateDirectory,budgetPath:fixture.budgetPath,dataNamespace:fixture.dataNamespace,origin,env:fixture.env,operationId:fixture.operationId,memberToken:fixture.account.token,ledger:fixture.ledger()}});return;
  }
  if (message.action === 'handoff') {
   const selection = await fixture.selection(), {filePath,sha256} = message.value;
   active = await controller.withProof(async browserProof => runVerifiedCollectionTakeover({selection,stop:{...fixture.stop,browserProof},env:fixture.env,
    backupDirectory:join(fixture.home,'original-backup'),recoveryDirectory:join(fixture.home,'original-recovery'),
    browserSnapshots:[{participantId:'fictional-browser',filePath,expectedSha256:sha256,reviewOperationId:fixture.review.operationId,reviewEpoch:fixture.review.epoch,rosterSha256:fixture.review.rosterSha256}]}));
   // Deliberately leave the browser stopped: a supervisor may die after commit
   // but before its original control response delivers completion.
   process.send?.({id:message.id,ok:true,value:{status:active.status,selectionRequest:selection,selection:active.selection,providerCalls:calls,preparationReport:active.preparationReport}});return;
  }
  if (message.action === 'counts') { process.send?.({id:message.id,ok:true,value:calls});return; }
  if (message.action === 'stop') { await active?.stop(); await controller?.close(); for(const fn of cleanup.reverse())await fn();process.send?.({id:message.id,ok:true,value:{stopped:true}});process.disconnect?.();return; }
  throw Object.assign(Error('FICTIONAL_ACTION_INVALID'),{code:'FICTIONAL_ACTION_INVALID'});
 } catch(error) { process.send?.({id:message.id,ok:false,code:error.code??'FICTIONAL_CHILD_FAILED'}); }
});
