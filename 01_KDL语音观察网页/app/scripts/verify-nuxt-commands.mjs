import assert from 'node:assert/strict';
import { fetchFixtureRoute } from './fixture-route-fetch.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

// Independent readonly IDB inspection: no app imports, synthetic commands, or
// modifications to the journal. The product's actual Pinia actions create it.
async function readJournal() {
  const name = 'kdl-command-journal-v1', known = (await indexedDB.databases()).find(item => item.name === name);
  if (!known) return [];
  const db = await new Promise((resolve, reject) => { const open = indexedDB.open(name, known.version); open.onupgradeneeded = () => open.transaction.abort(); open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
  try { return await new Promise((resolve, reject) => { const tx = db.transaction('commands', 'readonly'), request = tx.objectStore('commands').getAll(); tx.oncomplete = () => resolve(request.result); tx.onabort = () => reject(tx.error); tx.onerror = () => {}; }); }
  finally { db.close(); }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Only the real built Nuxt, a temporary authenticated Node/SQLite server and
 * a new fictional browser profile are accepted. No provider is enabled. */
export async function runNuxtCommandChecks({ frame, adminFrame, output, check, fixture }) {
  const origin = new URL(frame.url()).origin;
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname), 'NUXT_COMMANDS_LOOPBACK_ONLY');
  assert.equal(new URL(adminFrame.url()).origin, origin); assert.equal(typeof check, 'function');
  const { online, materials, interviews, account, peer, classroom } = fixture;
  assert.ok(classroom?.id && account !== peer && online && materials && interviews);
  const directory = resolve(output, 'nuxt-commands'); await mkdir(directory, { recursive: true });
  const checks = [], requests = [], screenshots = [], errors = [], httpFailures = [], pages = new Set([frame.page(), adminFrame.page()]);
  const routes = [], children = []; let sequence = 0, releaseGate = () => {};
  const verify = (name, passed, detail) => { checks.push({ name, passed: !!passed, ...(detail === undefined ? {} : { detail }) }); check(name, passed); assert.ok(passed, name); };
  const onRequest = request => { const url = new URL(request.url()); if (url.origin !== origin || !url.pathname.startsWith('/api/')) return;
    const row = { sequence: ++sequence, method: request.method(), path: url.pathname };
    if (['POST', 'PUT', 'DELETE'].includes(row.method) && request.headers()['content-type']?.includes('application/json')) {
      try { row.body = request.postDataJSON(); } catch {}
    }
    requests.push(row);
  };
  const onError = error => errors.push(String(error.message).replace(/#member=[A-Za-z0-9_-]+/g, '#member=[redacted]'));
  for (const page of pages) { page.on('request', onRequest); page.on('pageerror', onError); }
  const writes = predicate => requests.filter(row => row.method !== 'GET' && row.method !== 'HEAD' && (!predicate || predicate(row)));
  const ordinary = row => row.path === '/api/online/commands';
  const materialId = 'preview-short-0', interviewId = 'preview-interview-example', turnId = 'preview-turn';
  const materialPath = '/api/online/materials/' + materialId + '/revisions';
  const stableRow = row => ({ actorId: row.actorId, role: row.role, family: row.family, resource: row.resource, slot: row.slot, operationId: row.operationId, path: row.path, method: row.method, body: row.body, policy: row.policy, fingerprint: row.fingerprint });
  async function journal(current, predicate) { return (await current.evaluate(readJournal)).filter(predicate); }
  async function waitRow(current, operationId, status) {
    for (let attempt = 0; attempt < 400; attempt++) { const row = (await current.evaluate(readJournal)).find(row => row.operationId === operationId); if (row && (Array.isArray(status) ? status.includes(row.status) : row.status === status)) return row; await current.waitForTimeout(25); }
    throw Error('COMMAND_JOURNAL_STATE_NOT_REACHED:' + operationId + ':' + status);
  }
  async function settled(current) { await current.waitForFunction(() => document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).every(animation => animation.playState !== 'running')); }
  async function visit(current, path, ready) { await current.goto(origin + '/app' + path); if (ready) await current.getByTestId(ready).waitFor(); await settled(current); }
  async function screenshot(current, name) { const file = name + '.png'; await current.page().screenshot({ path: resolve(directory, file) }); screenshots.push(file); }
  async function openMessages(current, operationId) { await current.locator('[data-message-button="true"]:visible').first().click(); await current.getByTestId('pilot-messages').waitFor(); await current.getByTestId('command-recovery-list').waitFor();
    if (operationId) await current.locator('[data-testid="command-recovery-resume"][data-operation-id="' + operationId + '"]').waitFor(); await settled(current); }
  async function closeMessages(current) { const dialog = current.getByTestId('pilot-messages'); if (await dialog.count()) { await dialog.getByRole('button', { name: '返回', exact: true }).click(); await dialog.waitFor({ state: 'detached' }); await settled(current); } }
  async function createClass(current, title, inspectLongRoster = false) {
    await current.getByTestId('online-create-class').click(); await current.getByTestId('online-class-title').fill(title);
    const save = current.getByTestId('online-dialog-save');
    if (inspectLongRoster) {
      const viewport = current.page().viewportSize(), before = writes().length;
      await save.click(); await current.getByTestId('online-roster-select').waitFor();
      try {
        for (const width of [320, 390, 430]) {
          await current.page().setViewportSize({ width, height: 844 }); await settled(current);
          const fields = current.getByTestId('pilot-class-editor').locator('.online-check-items input[type="checkbox"]');
          assert.equal(await fields.count(), 18, 'the long-roster check needs all eighteen real fictional students');
          const geometry = await save.evaluate(button => {
            const rect = button.getBoundingClientRect(), hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
            return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, viewportWidth: innerWidth, viewportHeight: innerHeight,
              documentWidth: document.documentElement.scrollWidth, documentHeight: document.documentElement.scrollHeight, reachable: hit === button || button.contains(hit), disabled: button.disabled };
          });
          verify('eighteen-student class wizard keeps its footer within the ' + width + 'px viewport and directly reachable', geometry.left >= 0 && geometry.right <= width + 1 && geometry.top >= 0 && geometry.bottom <= 845
            && geometry.documentWidth <= width + 1 && geometry.documentHeight <= 845 && geometry.reachable && !geometry.disabled, geometry);
          await screenshot(current, 'class-wizard-eighteen-students-' + width);
          await save.click(); await current.getByTestId('online-indicators').waitFor();
          await current.getByTestId('pilot-class-editor').getByRole('button', { name: '上一步', exact: true }).click();
          await current.getByTestId('online-roster-select').waitFor();
          verify('real footer clicks advance and return at ' + width + 'px without losing eighteen selected students or writing a command', await fields.count() === 18
            && await fields.evaluateAll(inputs => inputs.every(input => input.checked)) && writes().length === before);
        }
      } finally { if (viewport) await current.page().setViewportSize(viewport); }
    }
    for (let step = 0; step < 6 && await save.getByText('下一步', { exact: true }).isVisible(); step++) await save.click();
    assert.ok(await save.getByText('创建并开放', { exact: true }).isVisible(), 'reach the real final wizard step before injecting the lost reply');
  }
  async function material(current, id, edit = false) { await visit(current, '/classes/' + classroom.id + '/materials', 'pilot-materials'); await current.getByTestId('pilot-material-' + id).waitFor(); await current.getByTestId('pilot-material-' + id).click(); await current.getByTestId(id === interviewId ? 'pilot-interview-detail' : 'online-material-' + id).waitFor(); await settled(current);
    if (edit) { await current.getByTestId(id === interviewId ? 'pilot-interview-edit-' + turnId : 'online-material-edit-' + id).click(); await current.getByTestId(id === interviewId ? 'pilot-interview-edit-text' : 'online-material-edit-text').waitFor(); } }
  async function loseCommitted(current, path, match) {
    let resolveCommitted; const committed = new Promise(resolve => { resolveCommitted = resolve; });
    let used = false;
    const handler = async route => {
      const request = route.request(); if (used || request.method() !== 'POST' || !match(request.postDataJSON())) return route.continue();
      used = true;
      try {
        const response = await fetchFixtureRoute(route, origin, { ...await request.allHeaders(), origin, 'sec-fetch-site': 'same-origin' }), responseText = await response.text(); let receipt;
        try { receipt = JSON.parse(responseText); } catch { receipt = null; }
        if (!response.ok()) {
          const failure = { path, status: response.status(), errorCode: receipt?.error?.code ?? null, responseText, requestBody: request.postDataJSON() };
          httpFailures.push(failure);
          await route.fulfill({ response, body: responseText }).catch(() => {});
          resolveCommitted({ failure }); return;
        }
        await route.abort('failed'); resolveCommitted({ body: request.postDataJSON(), receipt, status: response.status() });
      } catch (error) {
        const failure = { path, status: 0, errorCode: 'DRIVER_ROUTE_FAILED', message: String(error.message).split('\n')[0] };
        httpFailures.push(failure); await route.abort('failed').catch(() => {}); resolveCommitted({ failure });
      }
    };
    await current.page().route(origin + path, handler); routes.push([current.page(), origin + path, handler]); return { committed };
  }
  function requireCommit(value) {
    assert.ok(!value.failure, 'injected loss must follow an actual server commit: ' + JSON.stringify(value.failure));
    assert.ok(value.status >= 200 && value.status < 300, 'real successful commit response required'); return value;
  }
  try {
    await visit(adminFrame, '/management', 'online-create-class');
    const title = 'Nuxt第3B原操作刷新恢复-' + randomUUID().slice(0, 6);
    await createClass(adminFrame, title, true);
    const { committed: lost } = await loseCommitted(adminFrame, '/api/online/commands', value => value.command === 'createClass' && value.payload.title === title);
    await adminFrame.getByTestId('online-dialog-save').click(); const first = requireCommit(await lost);
    const original = await waitRow(adminFrame, first.body.operationId, ['unknown', 'attempted']);
    verify('real Pinia class creation commits once before its HTTP response is lost', online.workspace(account).classes.filter(row => row.title === title).length === 1 && original.actorId === account
      && original.body.expectedRevision === first.body.expectedRevision && same(original.body, first.body));
    verify('ordinary command intent is durable before its first network dispatch', original.family === 'classroom' && original.operationId === first.body.operationId && original.status !== 'confirmed');
    // Advance the real server independently. A replayed historical receipt must
    // cause a new GET, rather than restoring its earlier workspace revision.
    online.execute(account, { operationId: randomUUID(), expectedRevision: online.workspace(account).revision, command: 'saveRoster', payload: { schoolName: '虚构版本推进学校', className: '3B版本推进班', students: [{ name: '虚构版本推进学生', number: '901' }] } });
    const freshRevision = online.workspace(account).revision, beforeReload = writes().length;
    await adminFrame.page().reload(); await adminFrame.getByTestId('online-create-class').waitFor(); await openMessages(adminFrame, original.operationId);
    const recovered = (await journal(adminFrame, row => row.operationId === original.operationId))[0];
    verify('actual document reload restores the exact actor, operation, expected revision and original JSON without automatic POST', writes().length === beforeReload && same(stableRow(recovered), stableRow(original)));
    await screenshot(adminFrame, 'ordinary-original-intent-after-reload');

    // The second tab uses the same isolated profile, cookies and actual IDB.
    const secondPage = await adminFrame.page().context().newPage(); children.push(secondPage); pages.add(secondPage); secondPage.on('request', onRequest); secondPage.on('pageerror', onError);
    const second = secondPage.mainFrame(); await visit(second, '/management', 'online-create-class'); await openMessages(second, original.operationId);
    let holdResolve, heldResolve; const hold = new Promise(resolve => { holdResolve = resolve; }), held = new Promise(resolve => { heldResolve = resolve; });
    releaseGate = () => holdResolve();
    const gate = async route => { const request = route.request(), body = request.postDataJSON(); if (body.operationId !== original.operationId) return route.continue(); const response = await fetchFixtureRoute(route, origin, { ...await request.allHeaders(), origin, 'sec-fetch-site': 'same-origin' }); heldResolve(); await hold; await route.fulfill({ response }); };
    await adminFrame.page().route(origin + '/api/online/commands', gate); routes.push([adminFrame.page(), origin + '/api/online/commands', gate]);
    const resume = current => current.locator('[data-testid="command-recovery-resume"][data-operation-id="' + original.operationId + '"]');
    const recoveryStart = requests.length;
    await resume(adminFrame).click(); await held; await resume(second).click(); holdResolve();
    await waitRow(adminFrame, original.operationId, 'confirmed'); await adminFrame.page().unroute(origin + '/api/online/commands', gate);
    await adminFrame.waitForFunction(operationId => !document.querySelector('[data-testid="command-recovery-resume"][data-operation-id="' + operationId + '"]'), original.operationId);
    verify('two real tabs recovering one scope dispatch at most one exact original replay and never create a replacement operation', writes(row => ordinary(row) && row.body?.command === 'createClass' && row.body.payload.title === title).length === 2
      && writes(row => ordinary(row) && row.body?.command === 'createClass' && row.body.payload.title === title).every(row => same(row.body, first.body)));
    verify('replayed historical receipt is followed by a fresh authenticated workspace GET', requests.slice(recoveryStart).some(row => row.method === 'GET' && row.path === '/api/online/workspace')
      && online.workspace(account).revision === freshRevision && online.workspace(account).classes.filter(row => row.title === title).length === 1);
    await secondPage.close(); await closeMessages(adminFrame);

    // A quota failure only in the new command table must stop before POST.
    const quotaTitle = 'Nuxt第3B存储失败零请求'; await createClass(adminFrame, quotaTitle);
    const quotaBefore = writes().length;
    await adminFrame.evaluate(() => { window.__nuxtCommandsPut = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (...args) { if (this.name === 'commands' && this.transaction.db.name === 'kdl-command-journal-v1') throw new DOMException('fictional quota failure', 'QuotaExceededError'); return window.__nuxtCommandsPut.apply(this, args); }; });
    try { await adminFrame.getByTestId('online-dialog-save').click(); await adminFrame.getByTestId('pilot-class-editor').getByRole('alert').waitFor(); await adminFrame.waitForFunction(() => !document.querySelector('[data-testid="online-dialog-save"]')?.disabled);
      for (let step = 0; step < 6 && !await adminFrame.getByTestId('online-class-title').isVisible(); step++) await adminFrame.getByTestId('pilot-class-editor').getByRole('button', { name: '上一步', exact: true }).click();
      verify('failed real IDB intent commit produces zero HTTP POSTs and retains the form input', writes().length === quotaBefore && await adminFrame.getByTestId('online-class-title').inputValue() === quotaTitle
        && !online.workspace(account).classes.some(row => row.title === quotaTitle) && !(await journal(adminFrame, row => row.body?.payload?.title === quotaTitle)).length); }
    finally { await adminFrame.evaluate(() => { IDBObjectStore.prototype.put = window.__nuxtCommandsPut; delete window.__nuxtCommandsPut; }); }
    await adminFrame.getByTestId('pilot-class-editor').getByRole('button', { name: '返回', exact: true }).click(); await adminFrame.getByTestId('pilot-class-editor').waitFor({ state: 'detached' });

    const sourceMaterial = structuredClone(materials.material(account, materialId)), revisedText = 'Nuxt第3B原资料修订😀，首次原文保留。';
    await material(adminFrame, materialId, true); await adminFrame.getByTestId('online-material-edit-text').fill(revisedText);
    const { committed: materialLost } = await loseCommitted(adminFrame, materialPath, value => value.text === revisedText);
    await adminFrame.getByTestId('online-material-edit-save').click(); const changed = requireCommit(await materialLost); const originalRevision = await waitRow(adminFrame, changed.body.operationId, ['unknown', 'attempted']);
    verify('actual material component saves one revision while keeping original source audio and first transcript', materials.material(account, materialId).version === sourceMaterial.version + 1
      && same(materials.material(account, materialId).firstTranscript, sourceMaterial.firstTranscript) && same(materials.material(account, materialId).source.audio, sourceMaterial.source.audio));
    const materialWrites = writes(row => row.path === materialPath).length;
    await adminFrame.page().reload(); await material(adminFrame, materialId, true);
    await adminFrame.waitForFunction(expected => document.querySelector('[data-testid="online-material-edit-text"]')?.value === expected, revisedText);
    verify('material editor remount restores its original persisted text and expected version without resubmitting', writes(row => row.path === materialPath).length === materialWrites
      && same(stableRow((await journal(adminFrame, row => row.operationId === originalRevision.operationId))[0]), stableRow(originalRevision)));
    await adminFrame.getByTestId('online-material-edit-save').click(); await waitRow(adminFrame, changed.body.operationId, 'confirmed');
    await adminFrame.getByTestId('online-material-text-' + materialId).waitFor();
    verify('explicit material recovery reads its committed version and creates no second revision POST', writes(row => row.path === materialPath).length === materialWrites
      && (materials.material(account, materialId).revisions?.length ?? 0) === (sourceMaterial.revisions?.length ?? 0) + 1 && (await adminFrame.getByTestId('online-material-text-' + materialId).textContent()).includes(revisedText));
    await screenshot(adminFrame, 'material-revision-confirmed-by-read');

    const sourceInterview = structuredClone(interviews.interview(account, classroom.id, interviewId)), originalTurn = sourceInterview.turns.find(row => row.id === turnId), revisedTurn = 'Nuxt第3B访谈修订😀，首次原话保留。';
    await material(adminFrame, interviewId, true); await adminFrame.getByTestId('pilot-interview-edit-text').fill(revisedTurn);
    const { committed: interviewLost } = await loseCommitted(adminFrame, '/api/online/interviews', value => value.action === 'reviseTurn' && value.payload.turnId === turnId && value.payload.text === revisedTurn);
    await adminFrame.getByTestId('pilot-interview-edit-save').click(); const changedInterview = requireCommit(await interviewLost); const originalInterview = await waitRow(adminFrame, changedInterview.body.operationId, ['unknown', 'attempted']);
    const interviewWrites = writes(row => row.path === '/api/online/interviews').length;
    await adminFrame.page().reload(); await material(adminFrame, interviewId, true);
    await adminFrame.waitForFunction(expected => document.querySelector('[data-testid="pilot-interview-edit-text"]')?.value === expected, revisedTurn);
    verify('actual interview component remount restores the original turn intent with its original operation and expected version', writes(row => row.path === '/api/online/interviews').length === interviewWrites
      && same(stableRow((await journal(adminFrame, row => row.operationId === originalInterview.operationId))[0]), stableRow(originalInterview)));
    await adminFrame.getByTestId('pilot-interview-edit-save').click(); await waitRow(adminFrame, changedInterview.body.operationId, 'confirmed');
    await adminFrame.getByTestId('pilot-interview-edit-' + turnId).waitFor();
    const finalInterview = interviews.interview(account, classroom.id, interviewId), finalTurn = finalInterview.turns.find(row => row.id === turnId);
    verify('explicit interview recovery uses GET reconciliation without duplicate revision or audio uploads', writes(row => row.path === '/api/online/interviews').length === interviewWrites
      && finalTurn.version === originalTurn.version + 1 && finalTurn.effectiveText === revisedTurn && same(finalTurn.manualOriginal, originalTurn.manualOriginal)
      && same(finalInterview.chunks, sourceInterview.chunks) && !writes(row => row.method === 'PUT' && /audio/.test(row.path)).length);
    await screenshot(adminFrame, 'interview-revision-confirmed-by-read');
    // Exercise the actual Pinia generation guard with a delayed real HTTP
    // response. Only the identity fault is injected into this fictional client;
    // cookies, server authentication and server records are never fabricated.
    const createdId = online.workspace(account).classes.find(row => row.title === title).id;
    for (const change of ['actor', 'role']) {
      await visit(adminFrame, '/management', 'online-create-class');
      let releaseRead, notifyRead;
      const readGate = new Promise(resolve => { releaseRead = resolve; }), reading = new Promise(resolve => { notifyRead = resolve; });
      releaseGate = () => releaseRead();
      const delayed = async route => { const response = await fetchFixtureRoute(route, origin, { ...await route.request().allHeaders(), origin, 'sec-fetch-site': 'same-origin' }); notifyRead(); await readGate; await route.fulfill({ response }).catch(() => {}); };
      const path = origin + '/api/online/classes/' + createdId;
      await adminFrame.page().route(path, delayed); routes.push([adminFrame.page(), path, delayed]);
      await adminFrame.evaluate(id => {
        const app = document.querySelector('#__nuxt')?.__vue_app__ ?? document.querySelector('#app')?.__vue_app__;
        const store = app?.config.globalProperties.$pinia?._s.get('classrooms'); if (!store) throw Error('ACTUAL_NUXT_PINIA_REQUIRED');
        store.invalidateClass(id); window.__nuxtCommandRead = store.getClass(id).then(() => 'applied', () => 'discarded');
      }, createdId);
      await reading;
      const beforeIdentity = writes().length;
      await adminFrame.evaluate(({ change, peer }) => {
        const app = document.querySelector('#__nuxt')?.__vue_app__ ?? document.querySelector('#app')?.__vue_app__;
        const store = app.config.globalProperties.$pinia._s.get('classrooms');
        if (change === 'actor') store.workspace.member.id = peer; else store.workspace.member.role = 'observer';
      }, { change, peer });
      releaseRead();
      const invalidated = await adminFrame.evaluate(async id => {
        const outcome = await window.__nuxtCommandRead; delete window.__nuxtCommandRead;
        const app = document.querySelector('#__nuxt')?.__vue_app__ ?? document.querySelector('#app')?.__vue_app__;
        const store = app.config.globalProperties.$pinia._s.get('classrooms'); return { outcome, missing: !store.details[id] };
      }, createdId);
      await adminFrame.page().unroute(path, delayed);
      verify('actual Pinia rejects the late classroom response after a client ' + change + ' scope change without another write', invalidated.outcome === 'discarded' && invalidated.missing && writes().length === beforeIdentity, invalidated);
    }
    await visit(adminFrame, '/management', 'online-create-class');
    const rows = await adminFrame.evaluate(readJournal);
    verify('persisted browser command records contain fictional data and no credentials', rows.length >= 3 && !rows.some(row => /"(?:csrfToken|cookie|authorization|pageNonce|apiKey|accessToken|password)"\s*:/i.test(JSON.stringify(row))));
    verify('the command journey made no ASR, classification, followup or guidance provider request', !writes(row => /\/api\/(?:v1\/asr|m014)|\/(?:classification|classify|followup|guidance)$/.test(row.path) || ['classify', 'followup', 'voiceprint'].includes(row.body?.action)).length);
    verify('both actual command recovery tabs complete without a page script error', errors.length === 0, errors);
    await visit(frame, '/', 'pilot-class-list'); await visit(adminFrame, '/management', 'online-create-class');
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: true, scope: 'actual built Nuxt / Pinia / real loopback HTTP / SQLite commits / native IDB / original IDs and versions / no providers', checks, requests, screenshots, errors, httpFailures, originalOrdinary: stableRow(original), originalMaterial: stableRow(originalRevision), originalInterview: stableRow(originalInterview), notes: ['Synthetic fixture only; no real device, data, fees or user acceptance.', 'Actor and role fault cases mutate the actual isolated client Pinia identity while a real HTTP read is held; they do not emulate a real login or server role change.'] }, null, 2));
    return { checks };
  } catch (error) {
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: false, checks, requests, screenshots, errors, httpFailures, error: String(error.message) }, null, 2));
    await adminFrame.page().screenshot({ path: resolve(directory, 'failure.png') }).catch(() => {}); throw error;
  } finally {
    releaseGate();
    for (const [page, pattern, handler] of routes) await page.unroute(pattern, handler).catch(() => {});
    for (const page of pages) { page.off('request', onRequest); page.off('pageerror', onError); }
    for (const page of children) await page.close().catch(() => {});
  }
}
