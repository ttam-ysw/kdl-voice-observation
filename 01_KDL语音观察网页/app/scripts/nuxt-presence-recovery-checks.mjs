// Only called by the isolated fictional phone harness; never user LAN data.
export async function runPresenceRecoveryChecks({ frame, fixture, record, settled, evidence, readGuidanceReadiness }) {
  const page = frame.page(), origin = new URL(frame.url()).origin;
  if (new URL(origin).hostname !== '127.0.0.1') throw Error('FICTIONAL_RECOVERY_ONLY');
  const writes = [], reconciliations = []; let fault = null;
  const message = '虚构连接中断，旧请求待核对。';
  let reloadUrl = '', reloadStarted = false;
  const reloadRequests = new Set();
  const onRequest = request => {
    if (request.isNavigationRequest() && request.url() === reloadUrl) reloadStarted = true;
    if (request.url() === origin + '/api/online/commands/reconcile') {
      reconciliations.push(request.postDataJSON());
      if (reloadStarted) reloadRequests.add(request);
    }
  };
  page.on('request', onRequest);
  const intercept = async route => {
    const body = route.request().postDataJSON(); writes.push(body);
    if (body.command === 'reportPresence' && body.payload.stage && fault) {
      const mode = fault; fault = null;
      if (mode === 'committed') {
        const received = await page.request.fetch(route.request(), { ignoreHTTPSErrors: true, headers: { ...await route.request().allHeaders(), 'sec-fetch-site': 'same-origin' } });
        if (received.status() !== 200) throw Error('FICTIONAL_PHASE_NOT_COMMITTED:' + received.status());
      }
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'FICTIONAL_RESPONSE_LOST', message } }) }); return;
    }
    await route.continue();
  };
  await page.route(origin + '/api/online/commands', intercept);
  const errorNotice = frame.getByTestId('online-guidance-error');
  const openPhases = async () => {
    await page.bringToFront(); await frame.waitForFunction(readGuidanceReadiness, true);
    await frame.getByTestId('online-guidance-phase').click(); await frame.getByRole('dialog', { name: '课堂阶段' }).waitFor(); await settled(frame);
  };
  try {
    await openPhases(); fault = 'committed'; await frame.locator('.context-phases [data-phase="P1"]').click();
    await frame.waitForFunction(message => document.querySelector('[data-testid="online-guidance-error"]')?.textContent.includes(message), message);
    record('lost stage receipt displays the error once in the stage menu', (await errorNotice.textContent()).split(message).length - 1 === 1);
    await frame.locator('.context-phases [data-phase="P3"]').click(); await frame.getByRole('dialog', { name: '课堂阶段' }).waitFor({ state: 'detached' });
    record('next phase reconciles original receipt and clears the resolved error', reconciliations.some(row => row.payload.stage === 'P1') && !(await errorNotice.allTextContents()).join('').includes(message));
    const original = writes.find(row => row.payload.stage === 'P1');
    record('reconciliation never resends the original phase operation', writes.filter(row => row.operationId === original.operationId).length === 1);
    await openPhases(); fault = 'missing'; await frame.locator('.context-phases [data-phase="P2"]').click();
    await frame.waitForFunction(message => document.querySelector('[data-testid="online-guidance-error"]')?.textContent.includes(message), message);
    const missing = writes.find(row => row.payload.stage === 'P2');
    await page.keyboard.press('Escape'); await frame.getByRole('dialog', { name: '课堂阶段' }).waitFor({ state: 'detached' });
    // A real document reload keeps the actual IndexedDB journal. Opening the
    // same classroom reports current presence, safely fencing the absent phase.
    // Only requests from the reloaded document prove journal recovery. An old
    // in-flight response may lose its Chromium buffer when that document leaves.
    reloadUrl = origin + '/app/classes/' + fixture.classroom.id;
    const recovered = page.waitForResponse(response => reloadRequests.has(response.request()) && response.request().postDataJSON().operationId === missing.operationId)
      .then(async response => ({ status: response.status(), value: await response.json() }));
    void recovered.catch(() => {}); // The awaited result below still fails the check.
    await frame.goto(reloadUrl); await frame.getByTestId('online-own-deck').waitFor(); await settled(frame);
    await frame.getByTestId('online-go').click(); await frame.getByTestId('fusion-workspace').waitFor({ state: 'visible' });
    await frame.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'ready');
    const resolution = await recovered; record('reloaded missing phase receives a durable server fence', resolution.status === 200 && resolution.value.outcome === 'retired');
    await page.waitForFunction(() => !document.body.textContent.includes('虚构连接中断，旧请求待核对。'));
    record('reload reconciles the original persisted request without replaying the stale phase', reconciliations.some(row => row.operationId === missing.operationId) && writes.filter(row => row.operationId === missing.operationId).length === 1);
    await openPhases(); await frame.locator('.context-phases [data-phase="P4"]').click(); await frame.getByRole('dialog', { name: '课堂阶段' }).waitFor({ state: 'detached' });
    record('phase switching remains usable after real IndexedDB recovery', writes.some(row => row.payload.stage === 'P4') && !(await errorNotice.allTextContents()).join('').includes(message));
  } finally {
    evidence.push({ presenceRecovery: { writes, reconciliations, readiness: await frame.evaluate(readGuidanceReadiness).catch(() => null) } });
    await page.unroute(origin + '/api/online/commands', intercept); page.off('request', onRequest);
  }
}
