// Current driver adapted from the immutable 2026-10-15 contract-browser evidence.
import { fetchFixtureRoute } from './fixture-route-fetch.mjs';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

/** Existing helper contexts contain only isolated fictional accounts and databases. */
export async function runContractBrowserChecks({ adminFrame, observerFrame, output }) {
  const directory = resolve(output, 'contract-browser-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(directory, { recursive: true });
  const checks = [], screenshots = [], writes = [], originals = [], errors = [], routeErrors = [], installed = [];
  const report = { mode: 'ACTUAL_VUE_COLLECTION_CONTRACT_BOUNDARIES', verified: false, checks, screenshots, writes, originals, errors, routeErrors,
    environment: 'Actual isolated fictional HTTPS/SQLite server and Vue application. Two explicitly permitted fictional manual revisions test lost replies; UI completeness and class B are route-only response fixtures. No microphone, ASR or paid analysis.' };
  const check = (name, value) => { checks.push({ name, passed: !!value }); assert.ok(value, name); };
  const settled = frame => frame.waitForFunction(() => document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).every(animation => animation.playState !== 'running'));
  const size = (frame, width) => frame.evaluate(value => { window.frameElement.style.width = value + 'px'; }, width);
  const capture = async (frame, name) => { const file = name + '.png'; await frame.page().screenshot({ path: resolve(directory, file) }); screenshots.push(file); };
  const appState = frame => frame.evaluate(() => {
    const classes = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('classrooms');
    return { id: classes.selectedId || classes.workspace.classes.find(c => c.joined).id, owner: classes.member.id };
  });
  const readJson = (frame, path) => frame.evaluate(async target => { const response = await fetch(target, { credentials: 'same-origin', headers: { 'x-kdl-request': '1' } }); if (!response.ok) throw Error('Fictional read failed: ' + response.status); return response.json(); }, path);
  const original = (frame, id = 'preview-short-0') => frame.evaluate(async source => {
    const get = async path => { const response = await fetch(path, { credentials: 'same-origin', headers: { 'x-kdl-request': '1' } }); if (!response.ok) throw Error('Original read failed: ' + response.status); return response; };
    const material = (await (await get('/api/online/materials/' + source)).json()).material;
    const bytes = await (await get('/api/online/materials/' + source + '/audio')).arrayBuffer();
    const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('');
    return { id: material.id, version: material.version, text: material.effectiveText, firstTranscript: material.firstTranscript, source: material.source, revisions: material.revisions, audio: { sha256, byteLength: bytes.byteLength } };
  }, id);
  const pages = [...new Set([adminFrame.page(), observerFrame.page()])], onError = error => errors.push(error.message);
  pages.forEach(page => page.on('pageerror', onError));
  let held = null;
  // APIRequestContext replays do not supply browser-controlled Fetch Metadata.
  // Keep the intercepted origin/body/auth and restore only same-origin transport metadata.
  async function replayHeaders(request) {
    const headers = await request.allHeaders(), bytes = request.postDataBuffer();
    return { ...headers, 'sec-fetch-site': 'same-origin', ...(bytes ? { 'content-length': String(bytes.length) } : {}) };
  }
  async function openMaterials(frame, id) {
    if (await frame.getByTestId('online-tab-local').isVisible().catch(() => false)) await frame.getByTestId('online-tab-local').click();
    if (await frame.getByTestId('online-card-' + id).isVisible().catch(() => false)) await frame.getByTestId('online-card-' + id).click();
    await frame.getByTestId('online-section-materials').click(); await frame.getByTestId('pilot-material-list').waitFor();
    await frame.waitForFunction(() => !document.querySelector('[data-testid="pilot-materials"]')?.getAttribute('aria-busy')?.includes('true'));
  }
  async function returnToClassList(frame, targetId) {
    // Current navigation closes the materials section before leaving its class.
    // Exercise both real back controls instead of assuming the 2026-10-15 depth.
    for (let step = 0; step < 2; step++) {
      if (await frame.getByTestId('online-card-' + targetId).isVisible().catch(() => false)) return;
      await frame.getByTestId('online-back-list').click();
      await settled(frame);
    }
    await frame.getByTestId('online-card-' + targetId).waitFor();
  }
  async function editWithLostReply(mode) {
    const frame = adminFrame, id = 'preview-short-0', before = await original(frame, id), path = '**/api/online/materials/' + id + '/revisions', posts = [], transport = [];
    const audit = { mode, posts, transport, beforeVersion: before.version }; writes.push(audit);
    let first = true, firstTransportDone;
    const firstTransport = new Promise(done => { firstTransportDone = done; });
    const handler = async route => {
      const request = route.request();
      try {
        posts.push(request.postDataJSON());
        const browserHeaders = await request.allHeaders(), headers = await replayHeaders(request), meta = { origin: browserHeaders.origin, secFetchSite: browserHeaders['sec-fetch-site'] ?? null, contentLength: browserHeaders['content-length'] ?? null, contentType: browserHeaders['content-type'], cookiePresent: !!browserHeaders.cookie, csrfPresent: !!browserHeaders['x-csrf-token'], replaySecFetchSite: headers['sec-fetch-site'], replayContentLength: headers['content-length'] ?? null };
        if (first && mode !== 'committed') { first = false; transport.push({ ...meta, deliberatelyAbortedBeforeBackend: true }); await route.abort('failed'); firstTransportDone(); return; }
        const response = await fetchFixtureRoute(route, new URL(request.frame().url()).origin, headers);
        const text = await response.text(); let value; try { value = JSON.parse(text); } catch { value = null; }
        const result = { ...meta, status: response.status(), ok: response.ok(), expectedVersion: posts.at(-1)?.expectedVersion, responseVersion: value?.material?.version, code: value?.error?.code, automaticRetry: value?.error?.automaticRetry };
        transport.push(result); await writeFile(resolve(directory, mode + '-revision-transport.json'), JSON.stringify({ ...audit, responseText: text.slice(0, 12000) }, null, 2));
        if (first) { first = false; if (response.ok()) await route.abort('failed'); else await route.fulfill({ response }); firstTransportDone(); return; }
        await route.fulfill({ response });
      } catch (error) {
        transport.push({ routeFailure: error.message });
        await writeFile(resolve(directory, mode + '-revision-transport-error.json'), JSON.stringify(audit, null, 2)).catch(() => {});
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'BROWSER_TEST_TRANSPORT_FAILED', automaticRetry: false } }) }).catch(() => {});
        firstTransportDone();
      }
    };
    await frame.page().route(path, handler); installed.push({ page: frame.page(), pattern: path, handler });
    await settled(frame);
    await frame.getByTestId('pilot-material-' + id).click(); await frame.getByTestId('online-material-edit-' + id).waitFor();
    await settled(frame);
    await frame.getByTestId('online-material-edit-' + id).click();
    const text = before.text + (mode === 'committed' ? '（虚构接口检查：已提交但回执丢失）' : '（虚构接口检查：未提交后核对重放）');
    await frame.getByTestId('online-material-edit-text').fill(text); await frame.getByTestId('online-material-edit-save').click();
    await firstTransport;
    const rejectedTransport = transport.find(item => item.routeFailure || item.ok === false);
    check(mode + ' browser replay transport preserves the authenticated same-origin request' + (rejectedTransport ? ': ' + (rejectedTransport.code || rejectedTransport.routeFailure || rejectedTransport.status) : ''), !rejectedTransport);
    await frame.getByTestId('online-material-' + id).getByRole('alert').waitFor();
    check(mode + ' lost reply retains the exact typed draft', await frame.getByTestId('online-material-edit-text').inputValue() === text);
    const firstRead = await original(frame, id);
    check(mode + ' first request has the expected real backend outcome', firstRead.version === before.version + (mode === 'committed' ? 1 : 0));
    await frame.getByTestId('online-material-edit-save').click(); await frame.getByTestId('online-material-edit-text').waitFor({ state: 'detached' });
    const after = await original(frame, id);
    check(mode + ' readback and explicit retry append only one manual revision', after.version === before.version + 1 && after.revisions.length === before.revisions.length + 1 && after.text === text);
    check(mode + ' preserves first text, immutable source and original audio', JSON.stringify(after.firstTranscript) === JSON.stringify(before.firstTranscript) && JSON.stringify(after.source) === JSON.stringify(before.source) && JSON.stringify(after.audio) === JSON.stringify(before.audio));
    check(mode + ' sends only the required original request', mode === 'committed' ? posts.length === 1 : posts.length === 2 && JSON.stringify(posts[0]) === JSON.stringify(posts[1]));
    audit.afterVersion = after.version;
    await frame.getByTestId('online-materials-close').click(); await frame.getByTestId('online-materials-dialog').waitFor({ state: 'detached' });
    await frame.page().unroute(path, handler); installed.splice(installed.findIndex(entry => entry.handler === handler), 1);
  }
  try {
    const observer = await appState(observerFrame), administrator = await appState(adminFrame);
    await openMaterials(adminFrame, observer.id);
    await editWithLostReply('committed'); await editWithLostReply('not-committed');
    const stableOriginal = await original(adminFrame); originals.push({ phase: 'after-authorized-fictional-revisions', ...stableOriginal });
    const fixtures = [];
    for (const [role, frame] of [['administrator', adminFrame], ['observer', observerFrame]]) {
      const id = observer.id;
      const [classResponse, materialResponse, interviewResponse] = await Promise.all([
        readJson(frame, '/api/online/classes/' + id), readJson(frame, '/api/online/classes/' + id + '/materials'), readJson(frame, '/api/online/interviews?classId=' + id)
      ]);
      assert.ok(interviewResponse.interviews.length, 'The fictional helper must provide an interview.');
      const list = structuredClone(materialResponse), talks = structuredClone(interviewResponse), b = 'contract-browser-class-b';
      list.state = { ...list.state, asOf: new Date().toISOString(), incomplete: true, missingAudio: 0, missingTranscript: 0,
        unknownMemberIds: list.state.members.map(member => member.memberId), members: list.state.members.map(member => ({ ...member, reportedAt: null, recording: null, pendingUploads: null, pendingProcessing: null })) };
      const interview = talks.interviews[0]; interview.state = 'completed'; interview.completeAudio = false; interview.lastSequence = 2002;
      interview.missingSequenceCount = 2001; interview.missingSequenceRanges = [{ start: 2, end: 2002 }];
      interview.pendingAudioChunkIds = [interview.chunks?.[0]?.id || 'fictional-pending-chunk'];
      const bClass = { ...structuredClone(classResponse), classroom: { ...structuredClone(classResponse.classroom), id: b, title: '虚构接口 B · 只读检查' } };
      const bList = { ...structuredClone(list), classId: b, materials: list.materials.map(item => ({ ...structuredClone(item), classId: b, id: 'contract-b-' + item.id })) };
      const bTalks = { ...structuredClone(talks), interviews: talks.interviews.map(item => ({ ...structuredClone(item), classId: b, id: 'contract-b-' + item.id })) };
      let mode = 'incomplete';
      const handler = async route => {
        const request = route.request(), url = new URL(request.url()), path = url.pathname;
        try {
          if (request.method() !== 'GET') { await route.fallback(); return; }
          const send = value => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
          if (path === '/api/online/workspace') {
            const response = await fetchFixtureRoute(route, new URL(request.frame().url()).origin, await replayHeaders(request));
            if (!response.ok()) { routeErrors.push({ role, path, status: response.status(), body: (await response.text()).slice(0, 12000) }); await route.fulfill({ response }); return; }
            const value = await response.json(), summary = value.classes.find(item => item.id === id);
            value.classes.push({ ...summary, id: b, title: bClass.classroom.title, joined: true, canJoin: false }); await send(value); return;
          }
          if (path === '/api/online/classes/' + b) { await send(bClass); return; }
          if (path === '/api/online/classes/' + b + '/materials') { await send(bList); return; }
          if (path === '/api/online/classes/' + b + '/evidence') { await send({ protocol: 'kdl.evidence.v1', classId: b, bundles: [] }); return; }
          if (path === '/api/online/classes/' + id + '/materials') { await send(mode === 'legacy-unknown' ? { protocol: list.protocol, classId: id, materials: list.materials } : list); return; }
          if (path === '/api/online/interviews' && url.searchParams.get('classId') === id) { await send(talks); return; }
          if (path === '/api/online/interviews' && url.searchParams.get('classId') === b) { await send(bTalks); return; }
          if (mode === 'hold-audio' && path === '/api/online/materials/preview-short-0/audio') { held = route; return; }
          await route.fallback();
        } catch (error) {
          routeErrors.push({ role, path, error: error.message });
          await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'BROWSER_TEST_READ_TRANSPORT_FAILED', automaticRetry: false } }) }).catch(() => {});
        }
      };
      await frame.page().route('**/api/online/**', handler); installed.push({ page: frame.page(), pattern: '**/api/online/**', handler });
      fixtures.push({ role, frame, id, b, interviewId: interview.id, handler, setMode: value => { mode = value; } });
      await openMaterials(frame, id); await frame.getByTestId('pilot-material-refresh').click();
      await frame.waitForFunction(() => { const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('materials'); return !s.loading && s.snapshot?.interviews[0]?.missingSequenceCount === 2001; });
      check(role + ' keeps all nullable member-presence fields unknown', await frame.evaluate(() => { const state = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('materials').snapshot.state; return state.members.every(member => member.recording === null && member.pendingUploads === null && member.pendingProcessing === null); }));
      for (const width of [320, 390, 430]) {
        await size(frame, width); await settled(frame);
        const integrity = frame.getByTestId('pilot-material-integrity'), row = frame.getByTestId('pilot-material-' + interview.id);
        check(role + ' ' + width + ' shows unknown completeness and completed interview missing the full 2001 chunks', await integrity.textContent().then(text => text.includes('状态待核对')) && await row.textContent().then(text => text.includes('缺 2001 段原音') && !text.includes('原音已齐')));
        await row.scrollIntoViewIfNeeded();
        check(role + ' ' + width + ' keeps the status, scrollable records and controls within one screen', await frame.evaluate(() => {
          const status = document.querySelector('[data-testid="pilot-material-integrity"]'), list = document.querySelector('[data-testid="pilot-material-list"]'), controls = document.querySelector('.pilot-material-actions');
          return document.documentElement.scrollHeight <= innerHeight + 1 && [status, list, controls].every(node => { const rect = node.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1; });
        }));
        await row.click(); await frame.getByTestId('pilot-interview-detail').waitFor(); await settled(frame);
        check(role + ' ' + width + ' interview detail distinguishes completed from saved original audio', await frame.getByTestId('pilot-interview-detail').textContent().then(text => text.includes('原音尚未齐全') && text.includes('2001') && !text.includes('原音已保存')));
        await capture(frame, role + '-' + width + '-incomplete-interview');
        await frame.getByTestId('online-materials-close').click(); await frame.getByTestId('online-materials-dialog').waitFor({ state: 'detached' });
      }
      mode = 'legacy-unknown'; await frame.getByTestId('pilot-material-refresh').click();
      await frame.waitForFunction(() => { const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('materials'); return !s.loading && s.snapshot?.state === null; });
      check(role + ' explicitly shows unknown when the old service omits completeness', await frame.getByTestId('pilot-material-integrity').textContent().then(text => text.includes('待核对') && !text.includes('缺原音 0')));
      mode = 'incomplete'; await frame.getByTestId('pilot-material-refresh').click(); await settled(frame);
    }
    const target = fixtures.find(item => item.role === 'observer'); target.setMode('hold-audio');
    await observerFrame.evaluate(id => {
      const materials = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('materials'); window.__contractLateRead = { settled: false };
      void materials.detailRequest(id, '/api/online/materials/preview-short-0/audio', { binary: true }).then(() => { window.__contractLateRead = { settled: true, outcome: 'unexpected success' }; }).catch(error => { window.__contractLateRead = { settled: true, outcome: error.name }; });
    }, target.id);
    for (let index = 0; !held && index < 100; index++) await new Promise(done => setTimeout(done, 10)); assert.ok(held, 'late protected read has reached the browser route');
    await observerFrame.evaluate(async () => { await document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('classrooms').readWorkspace(); });
    await returnToClassList(observerFrame, target.b); await observerFrame.getByTestId('online-card-' + target.b).click(); await observerFrame.getByTestId('online-section-materials').click();
    await observerFrame.getByTestId('pilot-material-contract-b-preview-short-0').waitFor();
    await held.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'ONLINE_MATERIAL_FORBIDDEN', automaticRetry: false } }) }); held = null;
    await observerFrame.waitForFunction(() => window.__contractLateRead?.settled);
    check('late real browser 403 for A cannot clear visible readonly class B', await observerFrame.evaluate(b => {
      const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
      return window.__contractLateRead.outcome === 'AbortError' && pinia._s.get('classrooms').selectedId === b && pinia._s.get('materials').snapshot?.classroom.id === b && !pinia._s.get('materials').error;
    }, target.b) && await observerFrame.getByTestId('pilot-material-contract-b-preview-short-0').isVisible());
    await capture(observerFrame, 'observer-late-403-class-b');
    for (const item of fixtures) {
      await returnToClassList(item.frame, item.id); await item.frame.page().unroute('**/api/online/**', item.handler); installed.splice(installed.findIndex(entry => entry.handler === item.handler), 1);
      await item.frame.evaluate(async () => { await document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('classrooms').readWorkspace(); });
      if (item.role === 'observer') { await item.frame.getByTestId('online-card-' + item.id).click(); await item.frame.getByTestId('online-own-deck').waitFor(); }
    }
    const finalOriginal = await original(adminFrame); originals.push({ phase: 'after-readonly-response-fixtures', ...finalOriginal });
    check('readonly response fixtures change no backend originals or confirmed manual revision', JSON.stringify(finalOriginal) === JSON.stringify(stableOriginal));
    check('browser response fixtures have no unhandled transport failures', routeErrors.length === 0);
    check('no browser page script errors', errors.length === 0);
    check('same fictional administrator retains management identity', (await appState(adminFrame)).owner === administrator.owner);
    report.verified = true; return checks;
  } catch (error) { report.failure = error.message; await capture(observerFrame, 'failure').catch(() => {}); await capture(adminFrame, 'administrator-failure').catch(() => {}); error.message += ' | Contract evidence: ' + directory; throw error; }
  finally {
    if (held) await held.abort().catch(() => {});
    for (const entry of installed) await entry.page.unroute(entry.pattern, entry.handler).catch(() => {});
    for (const page of pages) page.off('pageerror', onError);
    for (const frame of [adminFrame, observerFrame]) await size(frame, 390).catch(() => {});
    await writeFile(resolve(directory, 'contract-browser-report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ mode: report.mode, verified: report.verified, checks: checks.length, evidence: directory, screenshots: screenshots.length }));
  }
}
