import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Serialized into the isolated fixture's browser. Every invocation opens a new
// readonly transaction; it never generates or repairs source data.
async function readSavedRecord(firstText) {
  const store = await (await import('/data/indexeddb-store.mjs')).openObservationStore();
  try {
    for (const sessionId of (await store.listSessionIds()).filter(id => id.startsWith('online-'))) {
      const saved = await store.read(sessionId), snapshot = saved.envelope?.snapshot;
      const record = snapshot?.records.find(row => row.rawText === firstText);
      if (!record) continue;
      const asset = snapshot.audioAssets.find(row => row.audioId === record.audioId);
      const blob = asset && saved.blobs.get(asset.storageKey);
      if (!asset || !blob || !(blob.bytes instanceof Uint8Array)) throw Error('NUXT_FIXTURE_SAVED_AUDIO_MISSING');
      const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', blob.bytes))].map(value => value.toString(16).padStart(2, '0')).join('');
      return {
        sessionId, protocolVersion: snapshot.protocolVersion, schemaVersion: snapshot.schemaVersion,
        record, asset, audio: { byteLength: blob.bytes.byteLength, sha256,
          checksumMatches: sha256 === asset.checksum.value && sha256 === blob.checksum.value && blob.bytes.byteLength === asset.byteLength },
      };
    }
    return null;
  } finally { store.close(); }
}

function installRecordingProbe() {
  const NativeMediaRecorder = window.MediaRecorder;
  const nativeGetUserMedia = navigator.mediaDevices.getUserMedia;
  const probe = {
    document, host: document.querySelector('[data-testid="nuxt-stable-workspace"]'),
    recorderHost: document.querySelector('[data-testid="pilot-recorder-host"]'),
    workspace: null, button: null, recorders: [], microphoneCalls: 0, stopped: 0,
    restore() { window.MediaRecorder = NativeMediaRecorder; navigator.mediaDevices.getUserMedia = nativeGetUserMedia; },
  };
  window.__nuxtFoundationProbe = probe;
  window.MediaRecorder = new Proxy(NativeMediaRecorder, {
    construct(target, args, newTarget) {
      const recorder = Reflect.construct(target, args, newTarget);
      probe.recorders.push(recorder);
      recorder.addEventListener('stop', () => { probe.stopped++; });
      return recorder;
    },
  });
  navigator.mediaDevices.getUserMedia = function (...args) {
    probe.microphoneCalls++;
    return Reflect.apply(nativeGetUserMedia, this, args);
  };
}

function probeState() {
  const probe = window.__nuxtFoundationProbe;
  if (!probe) throw Error('NUXT_FIXTURE_PROBE_MISSING');
  return {
    sameDocument: probe.document === document,
    sameHost: probe.host === document.querySelector('[data-testid="nuxt-stable-workspace"]') && probe.host.isConnected,
    sameRecorderHost: probe.recorderHost === document.querySelector('[data-testid="pilot-recorder-host"]') && probe.recorderHost.isConnected,
    sameWorkspace: probe.workspace === document.querySelector('[data-testid="fusion-workspace"]') && probe.workspace?.isConnected === true,
    sameButton: probe.button === document.querySelector('[data-testid="record-button"]') && probe.button?.isConnected === true,
    activeRecorders: probe.recorders.filter(recorder => recorder.state === 'recording').length,
    recorderCount: probe.recorders.length, microphoneCalls: probe.microphoneCalls, stopped: probe.stopped,
  };
}

/** Actual Nuxt routes and real IndexedDB in open-frontend-pilot's fictional,
 * disabled-cloud HTTPS fixture. The fixture must launch the observer browser
 * with its synthetic microphone flags before calling this function. */
export async function runNuxtFoundationChecks({ frame, adminFrame, output, check }) {
  assert.equal(typeof check, 'function', 'NUXT_FOUNDATION_CHECK_CALLBACK_REQUIRED');
  const origin = new URL(frame.url()).origin;
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname), 'NUXT_FOUNDATION_LOOPBACK_ONLY');
  assert.equal(new URL(adminFrame.url()).origin, origin, 'NUXT_FOUNDATION_SAME_FIXTURE_REQUIRED');
  const checks = [], requests = [];
  const recordCheck = (name, passed, detail) => {
    checks.push({ name, passed: !!passed, ...(detail === undefined ? {} : { detail }) });
    check('Nuxt foundation: ' + name, passed);
    assert.ok(passed, name);
  };
  const observeRequest = request => {
    if (request.frame() !== frame && request.frame() !== adminFrame) return;
    const row = { method: request.method(), path: new URL(request.url()).pathname };
    if (row.method === 'POST' && row.path === '/api/online/commands') {
      try { row.command = request.postDataJSON()?.command; } catch {}
    }
    requests.push(row);
  };
  const pages = [...new Set([frame.page(), adminFrame.page()])];
  for (const page of pages) page.on('request', observeRequest);
  const directory = resolve(output, 'nuxt-foundation');
  await mkdir(directory, { recursive: true });
  let holding = false, saved, roleUnderCheck = null;
  try {
    for (const [role, current] of [['observer', frame], ['administrator', adminFrame]]) {
      roleUnderCheck = role;
      await current.goto(origin + '/app/?compatibility=1');
      await current.getByTestId('pilot-class-list').waitFor();
      // The home list mounts before the authenticated workspace has loaded.
      // Wait for the same usable controls a person needs, for both roles,
      // before asserting either the presence or absence of privileged UI.
      await current.waitForFunction(() => {
        const create = document.querySelector('[data-testid="pilot-create-local"]');
        const refresh = document.querySelector('[data-testid="online-refresh-home"]');
        return create instanceof HTMLButtonElement && refresh instanceof HTMLButtonElement && !create.disabled && !refresh.disabled;
      });
      const config = await current.evaluate(async () => {
        const response = await fetch('/api/fusion/config', { credentials: 'same-origin' });
        if (!response.ok) throw Error('NUXT_FOUNDATION_CONFIG_UNAVAILABLE');
        const value = await response.json();
        return { protocol: value.protocol, dataClass: value.dataClass, modelRoute: value.modelRoute, automated: navigator.webdriver };
      });
      recordCheck(role + ' uses isolated fictional configuration and browser automation', config.protocol === 'kdl.fusion.v1' && config.dataClass === 'fictional' && config.modelRoute === 'disabled' && config.automated === true);
      recordCheck(role + ' opens the actual Nuxt index route', await current.locator('#app').getAttribute('data-nuxt-route') === '/' && await current.getByTestId('nuxt-open-recovery').isVisible());
      recordCheck(role + ' preserves the current role boundary', role === 'administrator' ? await current.getByTestId('online-tab-classes').isVisible() : await current.getByTestId('online-tab-classes').count() === 0);
      for (const width of [320, 390, 430]) {
        await current.page().setViewportSize({ width, height: 844 });
        const geometry = await current.evaluate(() => {
          const root = document.querySelector('#app').getBoundingClientRect();
          const main = document.querySelector('[data-testid="pilot-create-local"]').getBoundingClientRect();
          return {
            noPageScroll: document.documentElement.scrollHeight <= innerHeight + 1 && document.documentElement.scrollWidth <= innerWidth + 1,
            rootFits: root.left >= -1 && root.right <= innerWidth + 1 && root.top >= -1 && root.bottom <= innerHeight + 1 && root.height >= innerHeight - 1,
            actionFits: main.width > 0 && main.left >= 0 && main.right <= innerWidth + 1 && main.top >= 0 && main.bottom <= innerHeight + 1,
          };
        });
        recordCheck(role + ' workbench stays one screen at ' + width, geometry.noPageScroll && geometry.rootFits && geometry.actionFits);
        await current.page().screenshot({ path: resolve(directory, role + '-' + width + '.png') });
      }
      await current.page().setViewportSize({ width: 390, height: 844 });
    }
    roleUnderCheck = null;

    // Exercise the second role and a direct deep link before opening a microphone.
    await adminFrame.getByTestId('nuxt-open-recovery').click();
    await adminFrame.getByTestId('nuxt-route-recovery').waitFor();
    recordCheck('administrator link selects the actual recovery route', new URL(adminFrame.url()).pathname === '/app/recovery' && await adminFrame.locator('#app').getAttribute('data-nuxt-route') === '/recovery');
    await adminFrame.getByTestId('nuxt-return-workspace').click();
    await adminFrame.getByTestId('pilot-class-list').waitFor({ state: 'visible' });
    await adminFrame.goto(origin + '/app/recovery');
    await adminFrame.getByTestId('nuxt-route-recovery').waitFor();
    recordCheck('direct recovery deep link mounts Nuxt without starting observation', await adminFrame.getByTestId('nuxt-capture-state').getAttribute('data-recording') === 'false' && await adminFrame.getByTestId('fusion-workspace').count() === 0);
    await adminFrame.getByTestId('nuxt-return-workspace').click();
    await adminFrame.getByTestId('pilot-class-list').waitFor({ state: 'visible' });

    await frame.evaluate(installRecordingProbe);
    const openingRequestIndex = requests.length;
    const classroom = frame.locator('[data-testid^="online-card-"]').first();
    const classroomTestId = await classroom.getAttribute('data-testid');
    assert.ok(classroomTestId, 'NUXT_FOUNDATION_FICTIONAL_CLASS_REQUIRED');
    await classroom.click();
    await frame.getByTestId('online-own-deck').waitFor();
    const recordingWorkspacePath = new URL(frame.url()).pathname;
    await frame.getByTestId('online-go').click();
    await frame.getByTestId('fusion-workspace').waitFor();
    await frame.evaluate(() => {
      window.__nuxtFoundationProbe.workspace = document.querySelector('[data-testid="fusion-workspace"]');
      window.__nuxtFoundationProbe.button = document.querySelector('[data-testid="record-button"]');
    });
    // DOC-03 permits automatic input preparation on a visible observation page.
    // Its one native recorder self-check must finish before the held recording
    // control is ready, without acquiring an observation lease or submitting ASR.
    await frame.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'ready');
    const prepared = await frame.evaluate(probeState);
    const openingBusinessWrites = requests.slice(openingRequestIndex).filter(row => row.method === 'POST'
      && (row.path === '/api/online/commands' && row.command === 'beginCapture'
        || /^\/api\/(?:m014|v1\/asr)(?:\/|$)/.test(row.path) && row.path !== '/api/m014/connect'));
    recordCheck('automatic input self-check finishes without starting observation capture or ASR',
      prepared.activeRecorders === 0 && prepared.recorderCount === 1 && prepared.stopped === 1
      && await frame.getByTestId('record-button').getAttribute('aria-pressed') === 'false'
      && openingBusinessWrites.length === 0, { prepared, openingBusinessWrites });
    const recordButton = frame.getByTestId('record-button');
    await frame.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.textContent.includes('按住'));
    await recordButton.focus();
    await frame.page().keyboard.down(' '); holding = true;
    await frame.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.getAttribute('aria-pressed') === 'true');
    await frame.waitForTimeout(1200);
    const duringCapture = await frame.evaluate(probeState);
    recordCheck('explicit held control starts the synthetic native recorder', duringCapture.activeRecorders === 1 && duringCapture.microphoneCalls > 0);

    await frame.getByTestId('nuxt-open-recovery').click();
    await frame.getByTestId('nuxt-route-recovery').waitFor();
    const onRecovery = await frame.evaluate(probeState);
    recordCheck('route switch keeps the document, workspace and recorder DOM identity', onRecovery.sameDocument && onRecovery.sameHost && onRecovery.sameRecorderHost && onRecovery.sameWorkspace && onRecovery.sameButton);
    recordCheck('the same native recorder remains active across the route switch', onRecovery.activeRecorders === 1 && onRecovery.recorderCount === duringCapture.recorderCount && onRecovery.stopped === duringCapture.stopped);
    recordCheck('recovery reads the existing runtime capture state without another microphone request', await frame.getByTestId('nuxt-capture-state').getAttribute('data-recording') === 'true' && onRecovery.microphoneCalls === duringCapture.microphoneCalls);
    recordCheck('recovery hides the recorder view while retaining the stable application host',
      await frame.getByTestId('pilot-recorder-host').getAttribute('hidden') !== null
      && await frame.getByTestId('pilot-recorder-host').getAttribute('inert') !== null
      && onRecovery.sameHost && onRecovery.sameRecorderHost);

    await frame.getByTestId('nuxt-return-workspace').click();
    await recordButton.waitFor({ state: 'visible' });
    const returned = await frame.evaluate(probeState);
    recordCheck('returning preserves the original live recorder, classroom route and runtime state', new URL(frame.url()).pathname === recordingWorkspacePath && returned.sameWorkspace && returned.sameButton && returned.sameRecorderHost && returned.activeRecorders === 1 && returned.microphoneCalls === duringCapture.microphoneCalls);
    await recordButton.focus(); await frame.page().keyboard.up(' '); holding = false;
    await frame.locator('[data-testid^="manual-"]').filter({ hasText: '手动输入' }).last().click();
    const firstText = '（Nuxt第0批合成录音）学生主动提醒同伴接应；这是人工输入的虚构说明，未调用转写。';
    await frame.getByTestId('record-text-input').fill(firstText);
    await frame.getByTestId('save-record-text').click();
    const savedHandle = await frame.waitForFunction(readSavedRecord, firstText, { timeout: 15000 });
    saved = await savedHandle.jsonValue(); await savedHandle.dispose();
    recordCheck('saved original has real bytes and matching independent readback hashes', saved.audio.byteLength > 0 && /^[a-f0-9]{64}$/.test(saved.audio.sha256) && saved.audio.checksumMatches);
    recordCheck('the first source text remains manual and unrevised', saved.record.rawText === firstText && saved.record.textSource === 'manual' && saved.record.editedText === null && saved.record.revisionHistory.length === 0 && saved.record.recordStorageStatus === 'saved' && saved.record.audioStorageStatus === 'saved');
    recordCheck('explicit release stops the one original recorder', (await frame.evaluate(probeState)).activeRecorders === 0 && (await frame.evaluate(probeState)).stopped === duringCapture.stopped + 1);
    await frame.page().screenshot({ path: resolve(directory, 'short-observation-after-route-return.png') });

    // Browser history navigation must also use Nuxt without replacing the host.
    await frame.evaluate(() => history.back());
    await frame.getByTestId('nuxt-route-recovery').waitFor();
    recordCheck('browser Back returns to the real recovery route', new URL(frame.url()).pathname === '/app/recovery' && (await frame.evaluate(probeState)).sameRecorderHost);
    recordCheck('saved state is not turned into an active recording by browser Back', await frame.getByTestId('nuxt-capture-state').getAttribute('data-recording') === 'false' && (await frame.evaluate(probeState)).activeRecorders === 0);
    for (const width of [320, 390, 430]) {
      await frame.page().setViewportSize({ width, height: 844 });
      recordCheck('recovery return control stays one screen at ' + width, await frame.getByTestId('nuxt-return-workspace').evaluate(node => {
        const box = node.getBoundingClientRect();
        return document.documentElement.scrollHeight <= innerHeight + 1 && document.documentElement.scrollWidth <= innerWidth + 1 && box.left >= 0 && box.right <= innerWidth + 1 && box.top >= 0 && box.bottom <= innerHeight + 1;
      }));
    }
    await frame.page().setViewportSize({ width: 390, height: 844 });
    await frame.evaluate(() => history.forward());
    await recordButton.waitFor({ state: 'visible' });
    const afterHistory = await frame.evaluate(probeState);
    recordCheck('browser Forward restores the same original recorder and classroom route without opening another microphone', new URL(frame.url()).pathname === recordingWorkspacePath && afterHistory.sameDocument && afterHistory.sameWorkspace && afterHistory.sameButton && afterHistory.microphoneCalls === duringCapture.microphoneCalls && afterHistory.activeRecorders === 0);
    recordCheck('a fresh readonly transaction retains the exact source and audio after history navigation', JSON.stringify(await frame.evaluate(readSavedRecord, firstText)) === JSON.stringify(saved));

    // Leave through the existing domain action before reloading. A reload is
    // allowed to replace the app; only already committed bytes are recoverable.
    await frame.getByTestId('back-workbench').click();
    await frame.getByTestId('online-go').waitFor({ state: 'visible' });
    await frame.evaluate(() => window.__nuxtFoundationProbe.restore());
    await frame.goto(origin + '/app/?compatibility=1');
    await frame.getByTestId('pilot-class-list').waitFor();
    recordCheck('reload restores identical committed audio, identity and first text', JSON.stringify(await frame.evaluate(readSavedRecord, firstText)) === JSON.stringify(saved));
    recordCheck('reload does not open the observation recorder automatically', await frame.getByTestId('fusion-workspace').count() === 0 && await frame.getByTestId('record-button').count() === 0);
    await frame.getByTestId(classroomTestId).click(); await frame.getByTestId('online-own-deck').waitFor();
    recordCheck('Nuxt API calls retain their original root namespace', requests.some(row => row.path === '/api/online/session') && requests.some(row => row.path === '/api/online/workspace') && requests.every(row => !row.path.startsWith('/app/api/')));

    await writeFile(resolve(directory, 'report.json'), JSON.stringify({
      passed: true, checks, source: saved, requests,
      scope: 'Nuxt CSR real routes, persistent native short-recorder host, committed IndexedDB originals, history and reload; fictional fixture and synthetic microphone only.',
      boundary: 'Compatibility journey only. Core ownership is documented by the selected release and its migration receipt; retained controllers, task and sync adapters are not declared fully migrated. No real device, provider or user acceptance is claimed.',
    }, null, 2));
    return { checks, evidence: directory };
  } catch (failure) {
    const diagnostics = [];
    for (const [role, current] of [['observer', frame], ['administrator', adminFrame]]) {
      if (roleUnderCheck && roleUnderCheck !== role) continue;
      const state = await current.evaluate(() => {
        const app = document.querySelector('#__nuxt')?.__vue_app__;
        const stores = app?.config.globalProperties.$pinia?._s;
        const classroom = stores?.get('classrooms'), local = stores?.get('local');
        const button = testId => {
          const node = document.querySelector('[data-testid="' + testId + '"]');
          return { exists: !!node, disabled: node instanceof HTMLButtonElement ? node.disabled : null,
            visible: !!node?.getClientRects().length && getComputedStyle(node).visibility !== 'hidden' };
        };
        return { pathname: location.pathname, nuxtRoute: document.querySelector('#app')?.getAttribute('data-nuxt-route'),
          memberPresent: !!classroom?.member, role: classroom?.member?.role ?? null,
          isAdmin: classroom?.isAdmin ?? null, workspaceLoading: classroom?.loading ?? null, localLoading: local?.loading ?? null,
          create: button('pilot-create-local'), refresh: button('online-refresh-home'), management: button('online-tab-classes') };
      }).catch(() => ({ unavailable: true }));
      diagnostics.push({ role, state });
      await current.page().screenshot({ path: resolve(directory, role + '-failure.png') }).catch(() => {});
    }
    await writeFile(resolve(directory, 'failure-diagnostics.json'), JSON.stringify({ roleUnderCheck, diagnostics, checks, requests }, null, 2));
    throw failure;
  } finally {
    if (holding) {
      await frame.evaluate(() => window.__nuxtFoundationProbe?.button?.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }))).catch(() => {});
      await frame.page().keyboard.up(' ').catch(() => {});
    }
    await frame.evaluate(() => window.__nuxtFoundationProbe?.restore()).catch(() => {});
    for (const page of pages) page.off('request', observeRequest);
  }
}
