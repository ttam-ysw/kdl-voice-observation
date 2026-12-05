import { openPortalRepository } from '../../frontend-pilot/src/services/portal-repository.ts';
import { checkNavigation } from '../../frontend-pilot/src/services/navigation-contract.ts';
import { openNavigationRepository } from '../../frontend-pilot/src/services/navigation-repository.ts';
import { openDerivedRepository } from '../../frontend-pilot/src/services/derived-repository.ts';
import { openGuidanceRepository } from '../../frontend-pilot/src/services/guidance-repository.ts';
import { openFusionPortalStore } from '/legacy/frontend/fusion-portal-store.js';
import { openSessionNavigation, checkNavigation as legacyNavigation } from '/legacy/data/session-navigation.mjs';
import { openFusionStore } from '/legacy/fusion/derived-store.mjs';
import { openGuidanceStore } from '/legacy/fusion/guidance-store.mjs';

const prefix = 'fictional-nuxt-remaining-3a-', owner = 'fictional-owner', classId = 'fictional-class', at = '2026-10-16T08:00:00.000Z';
const names = Object.fromEntries(['portal', 'navigation', 'derived', 'guidance'].map(kind => [kind, prefix + kind]));
const newerNames = Object.fromEntries(['portal', 'navigation', 'derived', 'guidance'].map(kind => [kind, prefix + 'new-' + kind]));
const checks = [], live = new Set();
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const same = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
const check = (name, passed) => { if (!passed) throw Error(name); checks.push({ name, passed: true }); };
const eq = (name, a, b) => check(name, same(a, b));
const rejected = async (name, action, expected) => {
  let thrown; try { await action(); } catch (error) { thrown = error; }
  check(name, !!thrown && (!expected || [thrown.code, thrown.name, thrown.message].includes(expected)));
};
const track = async pending => { const value = await pending; live.add(value); return value; };
const close = store => { store.close(); live.delete(store); };
const request = req => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
const done = tx => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); tx.onerror = () => {}; });
async function oldPortal(who = owner, database = names.portal) {
  const original = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function (name, ...args) { return Reflect.apply(original, this, [name === 'kdl-fusion-workbench-v1' ? database : name, ...args]); };
  try { return await track(openFusionPortalStore(who)); } finally { IDBFactory.prototype.open = original; }
}
const modernPortal = (who = owner, database = names.portal) => track(openPortalRepository(who, { name: database }));
const oldNav = (database = names.navigation) => track(openSessionNavigation({ name: database }));
const modernNav = (database = names.navigation) => track(openNavigationRepository({ name: database }));
const oldDerived = (database = names.derived) => track(openFusionStore({ name: database }));
const modernDerived = (database = names.derived) => track(openDerivedRepository({ name: database }));
const oldGuidance = (who = owner, database = names.guidance) => track(openGuidanceStore(who, { name: database }));
const modernGuidance = (who = owner, database = names.guidance) => track(openGuidanceRepository(who, { name: database }));
async function encoded(value) {
  if (value instanceof Date) return { type: 'date', value: value.toISOString() };
  if (typeof value === 'bigint') return { type: 'bigint', value: value.toString() };
  if (value === undefined) return { type: 'undefined' };
  if (ArrayBuffer.isView(value)) return { type: value.constructor.name, bytes: [...new Uint8Array(value.buffer, value.byteOffset, value.byteLength)] };
  if (value instanceof ArrayBuffer) return { type: 'buffer', bytes: [...new Uint8Array(value)] };
  if (Array.isArray(value)) return Promise.all(value.map(encoded));
  if (value && typeof value === 'object') return Object.fromEntries(await Promise.all(Object.keys(value).sort().map(async key => [key, await encoded(value[key])])));
  return value;
}
async function raw(database, mutate) {
  const db = await request(indexedDB.open(database));
  try {
    const stores = [...db.objectStoreNames], tx = db.transaction(stores, mutate ? 'readwrite' : 'readonly'), committed = done(tx);
    if (mutate) { await mutate(tx); await committed; return; }
    const tables = await Promise.all(stores.map(async name => {
      const table = tx.objectStore(name), values = request(table.getAll()), keys = request(table.getAllKeys());
      return { name, keyPath: table.keyPath, autoIncrement: table.autoIncrement, indexes: [...table.indexNames].map(name => {
        const index = table.index(name); return { name, keyPath: index.keyPath, unique: index.unique, multiEntry: index.multiEntry };
      }), keys: await keys, values: await values };
    }));
    await committed; return encoded({ version: db.version, tables });
  } finally { db.close(); }
}
const intent = id => ({ id, createOperation: id + '-fixed-create', startOperation: id + '-fixed-start', resumed: false,
  fields: { observer: owner, target: '虚构蓝07', future: { kept: true } }, futureIntent: { kept: ['exact'] } });
const binding = id => ({ classId, localSessionId: id, contextVersion: 'fictional-v1', ruleHash: 'a'.repeat(64), dataClass: 'fictional', enabled: true });
const event = digit => 'fe-' + digit.repeat(64);
const context = () => ({ actor: owner, role: 'teacher', ended: false, subjects: [{ id: 'fictional-student' }], coverage: { syncCurrent: true, cells: [] } });
const schema = value => ({ ...value, tables: value.tables.map(({ values, keys, ...table }) => table) });
export async function remainingStorageCheckpoint() {
  return Object.fromEntries(await Promise.all([...Object.entries(names), ...Object.entries(newerNames).map(([kind, name]) => ['new-' + kind, name])].map(async ([kind, name]) => [kind, await raw(name)])));
}

export async function runRemainingStorageChecks() {
  checks.length = 0;
  try {
    let old = await oldPortal(); eq('old workbench empty result retains no revision field', await old.read(), { candidates: [], classes: [] });
    const original = { candidates: ['虚构蓝07'], classes: [{ id: 'local-a', observer: owner, title: '虚构课堂', selected: ['虚构蓝07'], createdAt: at }],
      devicePreferences: { bytes: new Uint8Array([0, 127, 255]), at: new Date(at), absent: undefined }, future: { count: 7n } };
    await old.save(original); const oldValue = await old.read(); close(old);
    const beforePortal = await raw(names.portal); let modern = await modernPortal();
    eq('new independent workbench reads all old fields and structured extensions', await encoded(await modern.read()), await encoded(oldValue));
    eq('workbench read-only access changes no rows keys or schema', await raw(names.portal), beforePortal);
    const peer = await modernPortal('fictional-peer'); eq('workbench owner keys isolate accounts', await peer.read(), { candidates: [], classes: [] });
    await peer.save({ candidates: ['虚构其他账户'], classes: [] }); close(peer);
    const scoped = await modernPortal('online:' + classId + ':' + owner); await scoped.read(); await scoped.save({ candidates: [], classes: [], online: { classId, memberId: owner, sessionId: 'online-source' }, captureContexts: [{ captureId: 'fixed-source', deviceId: 'fictional-device' }] }); close(scoped);
    eq('online source scope does not overwrite ordinary account workbench', await encoded(await modern.read()), await encoded(oldValue));
    const first = { ...oldValue, candidates: ['虚构红03'] }, next = { ...oldValue, candidates: ['虚构绿12'] };
    const saveFirst = modern.save(first), saveNext = modern.save(next); next.candidates.push('changed-after-command'); await Promise.all([saveFirst, saveNext]);
    const queued = await modern.read();
    eq('workbench same-instance save queue preserves command-time clones', queued.candidates, ['虚构绿12']);
    eq('workbench queued saves increment one revision per committed command', queued.revision, oldValue.revision + 2);
    old = await oldPortal(); eq('fixed-old reader sees new workbench writes unchanged', await encoded(await old.read()), await encoded(queued));
    await old.save({ ...queued, candidates: ['旧入口继续'] });
    await rejected('stale new workbench save rejects a concurrent old writer', () => modern.save({ ...queued, candidates: ['不得覆盖'] }), '工作台已在另一页面更新，请刷新后继续。');
    eq('failed workbench CAS retains the newer old-entry value', (await modern.read()).candidates, ['旧入口继续']);
    const beforeQuota = await raw(names.portal), nativePut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) { if (this.transaction.db.name === names.portal && this.name === 'accounts') throw new DOMException('fictional quota', 'QuotaExceededError'); return Reflect.apply(nativePut, this, args); };
    try { await rejected('real workbench transaction failure is reported', () => modern.save({ ...queued, candidates: ['不得出现'] }), 'QuotaExceededError'); }
    finally { IDBObjectStore.prototype.put = nativePut; }
    eq('failed workbench commit rolls back rows and revision', await raw(names.portal), beforeQuota);
    const known = await modern.read(), uncertain = { ...known, classes: [...known.classes, { id: 'fixed-uncertain-class', title: '虚构未知保存', observer: owner, selected: [], createdAt: at }] };
    await rejected('fictional caller can lose a reply after an actual workbench commit', async () => { await modern.save(uncertain); throw Error('fictional-lost-reply'); }, 'fictional-lost-reply');
    const recovered = await old.read();
    check('fresh old read recovers one original class identity without automatic replay', recovered.classes.filter(row => row.id === 'fixed-uncertain-class').length === 1 && recovered.revision === known.revision + 1);
    eq('fresh new workbench read reconciles the same committed unknown save', await encoded(await modern.read()), await encoded(recovered)); close(old); close(modern);
    modern = await modernPortal(owner, newerNames.portal); await modern.read(); await modern.save(original); close(modern);
    old = await oldPortal(owner, newerNames.portal); const newerPortal = await old.read(); eq('new-created workbench opens in fixed old entry', newerPortal.candidates, original.candidates);
    await old.save({ ...newerPortal, candidates: ['旧入口修改新库'] }); close(old); modern = await modernPortal(owner, newerNames.portal);
    eq('new workbench reopens old edits of a new-created database', (await modern.read()).candidates, ['旧入口修改新库']); close(modern);

    let oldNavigation = await oldNav(); eq('navigation retains original empty pointer shape', await oldNavigation.read(), { revision: 0, currentId: null, intent: null });
    const originalIntent = intent('original-source'); await oldNavigation.claim(0, originalIntent); const oldLocation = await oldNavigation.read(); close(oldNavigation);
    const beforeNav = await raw(names.navigation); let navigation = await modernNav();
    eq('new navigation reads original create/start IDs fields and extensions', await navigation.read(), oldLocation);
    eq('navigation reads never mark an unfinished create as created', await raw(names.navigation), beforeNav);
    const marked = await navigation.markCreated(originalIntent.id);
    check('markCreated retains source operations and adds one revision', marked.revision === 2 && marked.intent.created === true && marked.intent.createOperation === originalIntent.createOperation && marked.intent.startOperation === originalIntent.startOperation);
    oldNavigation = await oldNav(); eq('fixed-old markCreated is idempotent after new write', await oldNavigation.markCreated(originalIntent.id), marked);
    await rejected('navigation stale claims preserve LOCATION_CHANGED', () => navigation.claim(0, intent('must-not-exist')), 'LOCATION_CHANGED');
    await rejected('navigation cannot mark a different source created', () => navigation.markCreated('different-source'), 'LOCATION_CHANGED');
    const competed = await Promise.allSettled([navigation.claim(marked.revision, intent('new-race-source')), oldNavigation.claim(marked.revision, intent('old-race-source'))]);
    check('old/new concurrent navigation claim permits one transaction winner', competed.filter(row => row.status === 'fulfilled').length === 1 && competed.filter(row => row.status === 'rejected' && row.reason.code === 'LOCATION_CHANGED').length === 1);
    const winner = await navigation.read(); eq('both navigation entries recover identical winner source operations', await oldNavigation.read(), winner);
    const navPut = IDBObjectStore.prototype.put, beforeNavFault = await raw(names.navigation);
    IDBObjectStore.prototype.put = function (...args) { if (this.transaction.db.name === names.navigation && this.name === 'navigation') throw new DOMException('fictional quota', 'QuotaExceededError'); return Reflect.apply(navPut, this, args); };
    try { await rejected('navigation actual commit failure never acknowledges a new intent', () => navigation.claim(winner.revision, intent('aborted-source')), 'QuotaExceededError'); }
    finally { IDBObjectStore.prototype.put = navPut; }
    eq('navigation source pointer and operation IDs survive aborted write', await raw(names.navigation), beforeNavFault);
    await rejected('fictional lost navigation receipt follows a real committed claim', async () => { await navigation.claim(winner.revision, intent('fixed-unknown-source')); throw Error('fictional-lost-reply'); }, 'fictional-lost-reply');
    const recoveredIntent = await oldNavigation.read();
    check('navigation unknown receipt recovers the exact durable original operations', recoveredIntent.intent.createOperation === 'fixed-unknown-source-fixed-create' && recoveredIntent.intent.startOperation === 'fixed-unknown-source-fixed-start' && recoveredIntent.revision === winner.revision + 1);
    const originalCurrent = await navigation.read();
    await raw(names.navigation, tx => request(tx.objectStore('navigation').put({ revision: 99, currentId: 'missing', intent: null }, 'current')));
    await rejected('new navigation rejects corruption instead of creating empty classroom', () => navigation.read(), 'LOCATION_INVALID');
    await rejected('fixed-old navigation rejects identical corruption', () => oldNavigation.read(), 'LOCATION_INVALID');
    await raw(names.navigation, tx => request(tx.objectStore('navigation').put(originalCurrent, 'current'))); close(navigation); close(oldNavigation);
    navigation = await modernNav(newerNames.navigation); const newLocation = await navigation.claim(0, intent('new-created-source')); close(navigation);
    oldNavigation = await oldNav(newerNames.navigation); eq('fixed old navigation opens new-created database without conversion', await oldNavigation.read(), newLocation); await oldNavigation.markCreated(newLocation.currentId); close(oldNavigation);
    navigation = await modernNav(newerNames.navigation); check('new navigation reads old completion of new-created database', (await navigation.read()).intent.created === true); close(navigation);
    const observe = call => { try { return { value: call() }; } catch (error) { return { name: error.name, message: error.message, code: error.code }; } };
    const navigationCases = [null, undefined, false, 9, 'invalid', [], {}, { revision: 0, currentId: null, intent: null }, { revision: 1, currentId: null, intent: null },
      { revision: 1, currentId: 'x', intent: null }, { revision: 1, currentId: 'x', intent: { ...intent('x'), fields: { observer: '', target: 'x' } } },
      { revision: -1, currentId: 'x', intent: intent('x') }, { revision: 1.2, currentId: 'x', intent: intent('x') },
      { revision: 1, currentId: 'x', intent: { ...intent('x'), created: 'yes' } }, { revision: 1, currentId: 'x', intent: intent('x'), future: ['keep'] }];
    for (const [index, input] of navigationCases.entries()) eq('extracted pure navigation contract matches fixed-old case ' + index, observe(() => checkNavigation(structuredClone(input))), observe(() => legacyNavigation(structuredClone(input))));

    let oldFusion = await oldDerived(); const originalBinding = binding('original-source');
    eq('fixed old derived store creates an explicit fictional binding', await oldFusion.putBinding(originalBinding), true); await oldFusion.acknowledge(originalBinding.localSessionId, classId, [event('a')]); close(oldFusion);
    const beforeDerived = await raw(names.derived); let derived = await modernDerived();
    eq('new derived repository reads original binding without conversion', await derived.readBinding(originalBinding.localSessionId), originalBinding);
    eq('new derived acknowledgment lookup returns original Set identities', [...await derived.acknowledged([event('a'), event('b')])], [event('a')]);
    eq('derived read-only access changes no raw data', await raw(names.derived), beforeDerived);
    eq('same complete binding stays idempotent', await derived.putBinding(originalBinding), false);
    await rejected('derived binding rejects credential-shaped additional fields', () => derived.putBinding({ ...originalBinding, apiKey: 'fictional-forbidden-field' }), 'FUSION_BINDING_INVALID');
    await rejected('derived binding rejects real-data opt-in', () => derived.putBinding({ ...originalBinding, dataClass: 'real' }), 'FUSION_BINDING_INVALID');
    await rejected('derived existing source cannot be rebound to another class', () => derived.putBinding({ ...originalBinding, classId: 'different-class' }), 'FUSION_CLASS_ALREADY_BOUND');
    await derived.acknowledge(originalBinding.localSessionId, classId, [event('b')]); await derived.setEnabled(originalBinding.localSessionId, false);
    oldFusion = await oldDerived(); check('old reader preserves new pause and both acknowledged event IDs', (await oldFusion.readBinding(originalBinding.localSessionId)).enabled === false && (await oldFusion.acknowledged([event('a'), event('b')])).size === 2);
    await rejected('paused derived binding cannot acknowledge later events', () => derived.acknowledge(originalBinding.localSessionId, classId, [event('c')]), 'FUSION_NOT_ENABLED');
    await oldFusion.setEnabled(originalBinding.localSessionId, true);
    await rejected('derived receipt requires the matching source class', () => derived.acknowledge(originalBinding.localSessionId, 'wrong-class', [event('c')]), 'FUSION_NOT_ENABLED');
    await rejected('derived receipt rejects repeated event IDs within one command', () => derived.acknowledge(originalBinding.localSessionId, classId, [event('c'), event('c')]), 'FUSION_EVENT_IDS_INVALID');
    await rejected('derived receipt rejects empty batches', () => derived.acknowledge(originalBinding.localSessionId, classId, []), 'FUSION_EVENT_IDS_INVALID');
    await rejected('derived lookup rejects unknown event identity format', () => derived.acknowledged(['new-unchecked-id']), 'FUSION_EVENT_IDS_INVALID');
    const ackPut = IDBObjectStore.prototype.put, beforeAckFault = await raw(names.derived); let attempted = 0;
    IDBObjectStore.prototype.put = function (...args) { if (this.transaction.db.name === names.derived && this.name === 'acknowledgments' && ++attempted === 2) throw new DOMException('fictional quota', 'QuotaExceededError'); return Reflect.apply(ackPut, this, args); };
    try { await rejected('a later receipt write aborts the entire real acknowledgment transaction', () => derived.acknowledge(originalBinding.localSessionId, classId, [event('c'), event('d')]), 'QuotaExceededError'); }
    finally { IDBObjectStore.prototype.put = ackPut; }
    eq('partially scheduled receipt writes leave no acknowledged prefix', await raw(names.derived), beforeAckFault);
    await rejected('fictional acknowledgment response can be lost after actual commit', async () => { await derived.acknowledge(originalBinding.localSessionId, classId, [event('c')]); throw Error('fictional-lost-reply'); }, 'fictional-lost-reply');
    eq('old lookup reconciles the exact committed event ID after lost reply', [...await oldFusion.acknowledged([event('c')])], [event('c')]);
    const beforeAckReplay = await raw(names.derived); await derived.acknowledge(originalBinding.localSessionId, classId, [event('c')]); eq('replaying the same original acknowledgment is idempotent', await raw(names.derived), beforeAckReplay);
    await derived.putBinding({ ...binding('other-account-source'), classId: 'other-account-class' });
    eq('different original session IDs retain separate source bindings', (await derived.readBinding(originalBinding.localSessionId)).classId, classId);
    await raw(names.derived, tx => { const table = tx.objectStore('bindings'); return request(table.put({ ...originalBinding, futureMetadata: { preserve: new Uint8Array([3, 5, 8]) } })); });
    await derived.setEnabled(originalBinding.localSessionId, false);
    eq('historical binding extension survives toggle and fixed-old read', await encoded((await oldFusion.readBinding(originalBinding.localSessionId)).futureMetadata), await encoded({ preserve: new Uint8Array([3, 5, 8]) })); close(derived); close(oldFusion);
    derived = await modernDerived(newerNames.derived); await derived.putBinding(binding('new-source')); close(derived); oldFusion = await oldDerived(newerNames.derived);
    eq('fixed old derived store reads new-created format', await oldFusion.readBinding('new-source'), binding('new-source')); await oldFusion.acknowledge('new-source', classId, [event('f')]); close(oldFusion); derived = await modernDerived(newerNames.derived);
    eq('new derived reader sees old acknowledgment of new-created database', [...await derived.acknowledged([event('f')])], [event('f')]); close(derived);

    let oldSettings = await oldGuidance(); const empty = await oldSettings.read(classId); check('old guidance empty state uses original schema and revision', empty.schema === 'kdl.guidance.v1' && empty.revision === 0);
    eq('reading missing guidance does not create a settings row', (await raw(names.guidance)).tables[0].values, []);
    const firstSettings = await oldSettings.change(classId, { type: 'phase', phase: 'P3', expectedRevision: 0 }, context(), 1000); close(oldSettings);
    const beforeSettings = await raw(names.guidance); let settings = await modernGuidance();
    eq('new guidance reads original pure-rule state and history', await settings.read(classId), firstSettings);
    eq('guidance read-only access preserves exact raw rows', await raw(names.guidance), beforeSettings);
    const focused = await settings.change(classId, { type: 'focus', codes: ['U001'], expectedRevision: firstSettings.revision }, context(), 2000);
    oldSettings = await oldGuidance(); eq('fixed-old guidance reads new focus history and clock', await oldSettings.read(classId), focused);
    const paused = await oldSettings.change(classId, { type: 'pause', paused: true, expectedRevision: focused.revision }, context(), 3000);
    eq('new guidance reads old pause and active elapsed time unchanged', await settings.read(classId), paused);
    const otherOwner = await modernGuidance('fictional-other-owner'); eq('guidance original owner key isolates another account', (await otherOwner.read(classId)).revision, 0); close(otherOwner);
    eq('guidance original class key isolates another classroom', (await settings.read('other-class')).revision, 0);
    await rejected('guidance stale revision cannot overwrite committed settings', () => settings.change(classId, { type: 'focus', codes: [], expectedRevision: 0 }, context(), 4000), '观察设置已在其他页面更新，请重新打开后保存。');
    let latestContext = context(), contextCalls = 0;
    const changedContext = settings.change(classId, { type: 'focus', codes: [], expectedRevision: paused.revision }, () => { contextCalls++; return latestContext; }, 4000);
    latestContext = { ...context(), role: 'observer' };
    await rejected('guidance context callback checks the latest role inside the transaction', () => changedContext, '仅本课教师可保存观察设置。'); eq('guidance evaluates transaction context exactly once', contextCalls, 1);
    eq('rejected guidance changes preserve all original state and history', await settings.read(classId), paused);
    const preserved = { ...paused, futureSettings: { bytes: new Uint8Array([2, 4, 6]), at: new Date(at) }, dismissed: { 'old-task': paused.epoch }, lastSubject: 'fictional-student' };
    await raw(names.guidance, tx => request(tx.objectStore('classes').put({ key: JSON.stringify([owner, classId]), state: preserved })));
    const nextFocus = await settings.change(classId, { type: 'focus', codes: ['U002'], expectedRevision: paused.revision }, context(), 4000);
    eq('guidance unknown structured extension survives pure-rule change', await encoded(nextFocus.futureSettings), await encoded(preserved.futureSettings));
    eq('guidance optional dismissal and source rotation fields survive', [nextFocus.dismissed, nextFocus.lastSubject], [preserved.dismissed, preserved.lastSubject]);
    const settingsPut = IDBObjectStore.prototype.put, beforeSettingsFailure = await raw(names.guidance);
    IDBObjectStore.prototype.put = function (...args) { if (this.transaction.db.name === names.guidance && this.name === 'classes') throw new DOMException('fictional quota', 'QuotaExceededError'); return Reflect.apply(settingsPut, this, args); };
    try { await rejected('guidance actual quota failure cannot claim a saved history entry', () => settings.change(classId, { type: 'focus', codes: [], expectedRevision: nextFocus.revision }, context(), 5000), 'QuotaExceededError'); }
    finally { IDBObjectStore.prototype.put = settingsPut; }
    eq('failed guidance transaction preserves revision time and complete history', await raw(names.guidance), beforeSettingsFailure);
    await rejected('fictional guidance reply can be lost after actual commit', async () => { await settings.change(classId, { type: 'focus', codes: ['U003'], expectedRevision: nextFocus.revision }, context(), 5000); throw Error('fictional-lost-reply'); }, 'fictional-lost-reply');
    const reconciled = await oldSettings.read(classId);
    check('old guidance read reconciles one original history entry after unknown reply', reconciled.revision === nextFocus.revision + 1 && reconciled.history.length === nextFocus.history.length + 1 && reconciled.focus[0] === 'U003');
    await raw(names.guidance, tx => request(tx.objectStore('classes').put({ key: JSON.stringify([owner, classId]), state: { ...reconciled, schema: 'corrupt' } })));
    await rejected('new guidance rejects corrupt state without resetting history', () => settings.read(classId), '本机观察设置需要核对，原始记录仍保留。');
    await rejected('fixed-old guidance rejects identical corrupt state', () => oldSettings.read(classId), '本机观察设置需要核对，原始记录仍保留。');
    await raw(names.guidance, tx => request(tx.objectStore('classes').put({ key: JSON.stringify([owner, classId]), state: reconciled }))); close(settings); close(oldSettings);
    settings = await modernGuidance(owner, newerNames.guidance); const newSettings = await settings.change(classId, { type: 'focus', codes: ['U001'], expectedRevision: 0 }, context(), 1000); close(settings);
    oldSettings = await oldGuidance(owner, newerNames.guidance); eq('fixed old guidance opens new-created schema and state', await oldSettings.read(classId), newSettings);
    await oldSettings.change(classId, { type: 'focus', codes: ['U002'], expectedRevision: newSettings.revision }, context(), 2000); close(oldSettings); settings = await modernGuidance(owner, newerNames.guidance);
    eq('new guidance reads old continued writes to new-created database', (await settings.read(classId)).focus, ['U002']); close(settings);

    const expectedSchemas = {
      portal: [{ name: 'accounts', keyPath: null, autoIncrement: false, indexes: [] }],
      navigation: [{ name: 'navigation', keyPath: null, autoIncrement: false, indexes: [] }],
      derived: [{ name: 'acknowledgments', keyPath: 'eventId', autoIncrement: false, indexes: [] }, { name: 'bindings', keyPath: 'localSessionId', autoIncrement: false, indexes: [] }],
      guidance: [{ name: 'classes', keyPath: 'key', autoIncrement: false, indexes: [] }],
    };
    for (const kind of Object.keys(names)) {
      eq('fixed-old ' + kind + ' schema remains exact version-one keys and indexes', schema(await raw(names[kind])), { version: 1, tables: expectedSchemas[kind] });
      eq('new-created ' + kind + ' schema matches fixed old without conversion', schema(await raw(newerNames[kind])), schema(await raw(names[kind])));
    }
    return { checks: [...checks], databases: [...Object.values(names), ...Object.values(newerNames)],
      boundary: 'Fictional isolated real IndexedDB; fixed before-source oracle and independent TypeScript requests. No real account profile, source audio, microphone, provider, cloud, paid work or user acceptance.' };
  } finally { for (const store of live) { store.close(); live.delete(store); } }
}
