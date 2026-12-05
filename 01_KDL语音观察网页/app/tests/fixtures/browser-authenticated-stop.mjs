import { createApp } from 'vue';
import BrowserMaintenance from '../../frontend-pilot/src/components/BrowserMaintenance.vue';
import { createBrowserMaintenanceControl } from '../../frontend-pilot/src/services/browser-maintenance-control.ts';
import { authenticatedBrowserStop, createAuthenticatedBrowserStop, browserStopIdentityDatabase } from '../../frontend-pilot/src/services/browser-authenticated-stop.ts';
import { originWriteFence } from '../../frontend-pilot/src/services/origin-write-fence.ts';
import { browserServerHoldKey, browserWriteIntentKey, readBrowserServerHold, readBrowserServerHoldHistory } from '../../data/browser-write-intent.mjs';
import { createExtendedBrowserBackup } from '../../frontend-pilot/src/services/legacy-browser-storage.ts';
import { prepareNine, confirmAndClose, newWriteAttempt } from './browser-write-fence.mjs';

let client, app, mode = '', requests = [];
export async function prepare() { await prepareNine(); const original = await confirmAndClose(); client = authenticatedBrowserStop(); return { original, identity: await client.prepareIdentity() }; }
export function status() { client ??= authenticatedBrowserStop(); return client.status(); }
export async function baseline() { const value = await createExtendedBrowserBackup(); return { data: value.databases, missing: value.missing, metadata: Object.fromEntries(Object.entries(localStorage).filter(([key]) => ![browserServerHoldKey, browserWriteIntentKey].includes(key)).sort(([a],[b]) => a.localeCompare(b))) }; }
export function setMode(value) { mode = value; client = createAuthenticatedBrowserStop({ fetcher: async (url, init) => {
  requests.push({ path: new URL(url).pathname, method: init.method });
  if (String(url).endsWith('/maintenance/hold') && ['bad-signature','bad-nonce'].includes(mode)) {
    const value = JSON.parse(init.body);
    if (mode === 'bad-nonce') value.challenge.nonce = 'wrong-original-nonce';
    else { const pair = await crypto.subtle.generateKey({ name:'ECDSA',namedCurve:'P-256' },false,['sign','verify']), raw = new Uint8Array(await crypto.subtle.sign({ name:'ECDSA',hash:'SHA-256' },pair.privateKey,new TextEncoder().encode(JSON.stringify({ challenge:value.challenge,localEpoch:value.localEpoch,snapshotSha256:value.snapshotSha256,durableHold:true })))); value.signature = btoa(String.fromCharCode(...raw)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''); }
    init = { ...init,body:JSON.stringify(value) };
  }
  const response = await fetch(url,init);
  if (String(url).endsWith('/maintenance/recovery-challenge') && response.ok && mode === 'bad-recovery-snapshot') { const value = await response.json(); value.recovery.snapshotSha256='d'.repeat(64); return new Response(JSON.stringify(value),{status:200,headers:{'content-type':'application/json'}}); }
  if (String(url).endsWith('/maintenance/challenge') && response.ok && ['wrong-profile','prefix-token'].includes(mode)) { const value = await response.json(); if(mode==='wrong-profile')value.profileId = 'wrong-profile';else {value.controllerId='_'+value.controllerId.slice(1);value.nonce='-'+value.nonce.slice(1);} return new Response(JSON.stringify(value),{status:200,headers:{'content-type':'application/json'}}); }
  return response;
} }); }
export async function connect(options) { client ??= authenticatedBrowserStop(); try { return { ok:true,value:await client.connect(options) }; } catch(error) { return { ok:false,code:error.code ?? error.name,state:client.status() }; } }
export function disconnect() { client.disconnect(); }
export async function releaseAttempt() { try { await (await originWriteFence().begin()).release(); return {ok:true}; } catch(error) { return {ok:false,code:error.code}; } }
export async function finishAttempt() { try { return {ok:true,state:await client.finishVerification()}; } catch(error) { return {ok:false,code:error.code}; } }
export async function saved() { const result = await client.readSnapshot(); return { sha256:result.sha256, rawJson:result.rawJson,parsed:JSON.parse(result.rawJson),hold:readBrowserServerHold(localStorage,location.origin) }; }
export async function keyProperties() { const request = indexedDB.open(browserStopIdentityDatabase); const db = await new Promise((done,reject)=>{request.onsuccess=()=>done(request.result);request.onerror=()=>reject(request.error);}); try { const tx=db.transaction('identities','readonly'), request=tx.objectStore('identities').getAll(), rows=await new Promise((done,reject)=>{request.onsuccess=()=>done(request.result);request.onerror=()=>reject(request.error);}); let rejects=false; try { await crypto.subtle.exportKey('pkcs8',rows[0].privateKey); } catch { rejects=true; } return { count:rows.length,extractable:rows[0].privateKey.extractable,privateExportRejected:rejects }; } finally { db.close(); } }
export async function boot() { const before=(await indexedDB.databases()).map(row=>row.name).sort(),metadata=JSON.stringify(Object.entries(localStorage).sort()), control=createBrowserMaintenanceControl(); const state=await control.status(); client=authenticatedBrowserStop(); app=createApp(BrowserMaintenance,{control}); app.mount(document.querySelector('#mount')); await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))); return {before,after:(await indexedDB.databases()).map(row=>row.name).sort(),metadataBefore:metadata,metadataAfter:JSON.stringify(Object.entries(localStorage).sort()),state,client:client.status(),requests,mic:globalThis.fixtureMicCalls??0}; }
export {newWriteAttempt};
export function telemetry() { return { requests,mic:globalThis.fixtureMicCalls??0,hold:localStorage.getItem(browserServerHoldKey),intent:localStorage.getItem(browserWriteIntentKey) }; }
export function history() { return readBrowserServerHoldHistory(localStorage,location.origin); }
