import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { runNuxtFoundationChecks } from './nuxt-foundation-checks.mjs';

/** Real UI journeys against open-frontend-pilot's fictional, cloud-disabled
 * HTTPS/SQLite fixture. Neither capabilities nor production settings are inputs. */
export async function runNuxtWorkspaceChecks({ frame, adminFrame, output, check, fixture }) {
  assert.equal(typeof check, 'function', 'NUXT_WORKSPACE_CHECK_CALLBACK_REQUIRED');
  assert.equal(typeof fixture.reconnectPeer, 'function', 'NUXT_WORKSPACE_RECONNECT_CALLBACK_REQUIRED');
  const { online, account, peer, classroom } = fixture;
  assert.ok(classroom?.id && account && peer && account !== peer, 'NUXT_WORKSPACE_FICTIONAL_ACTORS_REQUIRED');
  const origin = new URL(frame.url()).origin;
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname), 'NUXT_WORKSPACE_LOOPBACK_ONLY');
  assert.equal(new URL(adminFrame.url()).origin, origin, 'NUXT_WORKSPACE_SAME_FIXTURE_REQUIRED');
  const directory = resolve(output, 'nuxt-workspace');
  await mkdir(directory, { recursive: true });
  const checks = [], requests = [], errors = [], screenshots = [], pages = [...new Set([frame.page(), adminFrame.page()])];
  const recordCheck = (name, passed, detail) => {
    checks.push({ name, passed: Boolean(passed), ...(detail === undefined ? {} : { detail }) });
    check(name, passed); assert.ok(passed, name);
  };
  const safeMessage = value => String(value).replace(/([#?&]member=)[^\s)]+/g, '$1[redacted]')
    .replace(/kdl_team=[^\s;]+/g, 'kdl_team=[redacted]');
  const onError = error => errors.push(safeMessage(error.message));
  const onRequest = request => {
    const url = new URL(request.url());
    if (url.origin !== origin || !(url.pathname.startsWith('/api/') || url.pathname.startsWith('/app/api/'))) return;
    const row = { method: request.method(), path: url.pathname };
    if (row.path === '/api/online/commands' && row.method === 'POST') {
      try { const value = request.postDataJSON(); row.command = value.command; row.operationId = value.operationId; } catch {}
    }
    requests.push(row);
  };
  for (const page of pages) { page.on('pageerror', onError); page.on('request', onRequest); }
  const route = path => '/app' + path;
  const currentPath = current => new URL(current.url()).pathname;
  const settled = current => current.waitForFunction(() => !document.querySelector('[data-kdl-page-transition],[data-kdl-page-entry],[data-kdl-page-return]') && document.getAnimations()
    .filter(animation => animation.effect?.getTiming().iterations !== Infinity)
    .every(animation => animation.playState !== 'running'));
  async function at(current, path) {
    await current.waitForFunction(expected => location.pathname === expected, route(path));
    recordCheck('workspace route ' + path + ' is selected by the actual Nuxt router', currentPath(current) === route(path));
  }
  async function instantTab(current, action, path, ready) {
    await settled(current);
    await current.evaluate(() => {
      const probe = window.__kdlTabSwitch = { layers: [], observer: null };
      probe.observer = new MutationObserver(records => {
        for (const record of records) for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          const selector = '[data-kdl-page-transition],[data-kdl-page-entry],[data-kdl-page-return]';
          if (node.matches(selector) || node.querySelector(selector)) probe.layers.push(node.outerHTML.slice(0, 200));
        }
      });
      probe.observer.observe(document.body, { childList: true, subtree: true });
    });
    await action(); await at(current, path); await current.getByTestId(ready).waitFor({ state: 'visible' }); await settled(current);
    const layers = await current.evaluate(() => { const probe = window.__kdlTabSwitch; probe.observer.disconnect(); delete window.__kdlTabSwitch; return probe.layers; });
    recordCheck('peer tab changes content without a page animation: ' + path, layers.length === 0, layers);
  }
  async function visit(current, path, ready) {
    await current.goto(origin + route(path));
    if (ready) await current.getByTestId(ready).waitFor({ state: 'visible' });
    await settled(current);
  }
  async function fixtureListReady(current, prefix, ids) {
    // The scroll region mounts before the asynchronous workspace response.
    // Wait for the known fixture rows, without waiting for the scroll assertion
    // itself to pass or changing the application's layout or response timing.
    await current.waitForFunction(({ prefix, ids }) => {
      const list = document.querySelector('[data-testid="pilot-class-list"]');
      return list && ids.every(id => list.querySelector('[data-testid="' + prefix + id + '"]'));
    }, { prefix, ids });
    await settled(current);
  }
  async function saveSteps(current, count, closedTestId) {
    for (let step = 0; step < count; step++) await current.getByTestId('online-dialog-save').click();
    await current.getByTestId(closedTestId).waitFor({ state: 'detached' });
  }
  async function screenshot(current, name) {
    const file = name + '.png'; await current.page().screenshot({ path: resolve(directory, file) }); screenshots.push(file);
  }
  async function fit(current, width, controls, label, height = 844) {
    await current.page().setViewportSize({ width, height }); await settled(current);
    const result = await current.evaluate(ids => {
      const root = document.querySelector('#app');
      if (!root) return { fits: false, controls: false };
      const box = root.getBoundingClientRect();
      const describe = node => {
        const rect = node.getBoundingClientRect(), css = getComputedStyle(node);
        return { tag: node.tagName, className: node.className, rect: rect.toJSON(), scrollLeft: node.scrollLeft,
          scrollTop: node.scrollTop, width: css.width, padding: css.padding, transform: css.transform,
          overflowX: css.overflowX, overflowY: css.overflowY };
      };
      return {
        fits: document.documentElement.scrollHeight <= innerHeight + 1 && document.documentElement.scrollWidth <= innerWidth + 1
          && box.left >= -1 && box.right <= innerWidth + 1 && box.top >= -1 && box.bottom <= innerHeight + 1,
        controls: ids.every(id => {
          const node = document.querySelector('[data-testid="' + id + '"]');
          if (!node) return false;
          const rect = node.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.right <= innerWidth + 1 && rect.top >= 0 && rect.bottom <= innerHeight + 1;
        }),
        geometry: ids.map(id => {
          const node = document.querySelector('[data-testid="' + id + '"]');
          const ancestors = []; let parent = node?.parentElement;
          while (parent && ancestors.length < 9) { ancestors.push(describe(parent)); parent = parent.parentElement; }
          return { id, node: node && describe(node), ancestors };
        }),
      };
    }, controls);
    recordCheck(label + ' remains one screen at ' + width, result.fits && result.controls, result);
  }
  async function apiStatus(current, id) {
    return current.evaluate(async value => {
      const response = await fetch('/api/online/classes/' + value, {
        credentials: 'same-origin', cache: 'no-store', headers: { 'x-kdl-request': '1' },
      });
      return response.status;
    }, id);
  }
  async function accountEditor() {
    const name = online.workspace(account).members.find(item => item.id === peer)?.displayName;
    assert.ok(name, 'NUXT_WORKSPACE_OBSERVER_PROFILE_REQUIRED');
    const byId = adminFrame.getByTestId('online-account-' + peer);
    await byId.waitFor({ state: 'visible' });
    await byId.click();
    const profileEntry = adminFrame.getByTestId('teacher-account-edit-profile');
    await profileEntry.waitFor({ state: 'visible' });
    await profileEntry.click();
    await adminFrame.getByTestId('online-account-role').waitFor();
  }

  let createdClassId = '', localClassId = '', rolePromoted = false;
  const listFixtureClassIds = [];
  try {
    await visit(adminFrame, '/', 'pilot-class-list');
    await visit(frame, '/', 'pilot-class-list');
    recordCheck('administrator has both workspace destinations and observer has no management destination',
      await adminFrame.getByTestId('online-tab-classes').isVisible() && await frame.getByTestId('online-tab-classes').count() === 0);
    await adminFrame.evaluate(() => {
      window.__nuxtWorkspaceDocument = document;
      window.__nuxtWorkspaceRecorderHost = document.querySelector('[data-testid="pilot-recorder-host"]');
    });
    await instantTab(adminFrame, () => adminFrame.getByTestId('online-tab-classes').click(), '/management', 'online-create-class');
    await instantTab(adminFrame, () => adminFrame.getByTestId('online-tab-local').click(), '/', 'pilot-create-local');
    await instantTab(adminFrame, () => adminFrame.getByTestId('online-tab-classes').press('Enter'), '/management', 'online-create-class');
    await instantTab(adminFrame, () => adminFrame.page().goBack(), '/', 'pilot-create-local');
    await instantTab(adminFrame, () => adminFrame.page().goForward(), '/management', 'online-create-class');
    await screenshot(adminFrame, 'management-spacious');
    await adminFrame.getByTestId('online-create-class').waitFor();
    recordCheck('management is a real route with its own creation controls',
      await adminFrame.getByTestId('online-create-class').isVisible() && await adminFrame.getByTestId('pilot-create-local').count() === 0);
    await adminFrame.getByTestId('online-rosters').click(); await at(adminFrame, '/rosters');
    await adminFrame.getByTestId('online-new-roster').click();
    await adminFrame.getByTestId('online-school').fill('Nuxt虚构验证学校');
    await adminFrame.getByTestId('online-class-name').fill('Nuxt第1批验证班');
    await adminFrame.getByTestId('online-student-number').first().fill('31');
    await adminFrame.getByTestId('online-student-name').first().fill('虚构新甲');
    await adminFrame.getByTestId('online-add-student').click();
    await adminFrame.getByTestId('online-student-number').nth(1).fill('32');
    await adminFrame.getByTestId('online-student-name').nth(1).fill('虚构新乙');
    for (const width of [320, 390, 430]) await fit(adminFrame, width, ['online-dialog-save', 'online-add-student'], 'roster editor');
    await fit(adminFrame, 320, ['online-dialog-save', 'online-add-student'], 'roster editor short phone', 568);
    await adminFrame.page().setViewportSize({ width: 390, height: 844 });
    await adminFrame.getByTestId('online-dialog-save').click();
    await adminFrame.getByTestId('pilot-roster-editor').waitFor({ state: 'detached' });
    const roster = online.workspace(account).rosters.find(item => item.schoolName === 'Nuxt虚构验证学校');
    recordCheck('roster UI writes both names and numbers into the actual SQLite store',
      roster?.students.length === 2 && roster.students[0].number === '31' && roster.students[1].name === '虚构新乙');
    for (const width of [320, 390, 430]) {
      await fit(adminFrame, width, ['online-new-roster', 'online-roster-' + roster.id], 'roster list');
      const spacing = await adminFrame.evaluate(() => {
        const root = document.querySelector('[data-testid="pilot-shell"]').getBoundingClientRect();
        const main = document.querySelector('.kdl-roster-content'), css = getComputedStyle(main);
        const button = document.querySelector('[data-testid="online-new-roster"]').getBoundingClientRect();
        return { left: button.left - root.left, right: root.right - button.right, padding: parseFloat(css.paddingLeft), gap: parseFloat(css.gap) };
      });
      recordCheck('roster actions and cards have breathing room at ' + width, spacing.left >= 16 && spacing.right >= 16 && spacing.padding >= 16 && spacing.gap >= 12, spacing);
      await screenshot(adminFrame, 'roster-spacious-' + width);
    }
    await adminFrame.page().setViewportSize({ width: 390, height: 844 });
    await adminFrame.getByTestId('online-roster-' + roster.id).click();
    await adminFrame.getByTestId('online-student-number').nth(1).fill('33');
    await adminFrame.getByTestId('online-student-name').nth(1).fill('虚构新乙修订');
    await adminFrame.getByTestId('online-dialog-save').click();
    await adminFrame.getByTestId('pilot-roster-editor').waitFor({ state: 'detached' });
    const revisedRoster = online.workspace(account).rosters.find(item => item.id === roster.id);
    recordCheck('editing a roster preserves student IDs and advances its existing version',
      revisedRoster.version === roster.version + 1 && revisedRoster.students[1].number === '33'
      && revisedRoster.students[1].name === '虚构新乙修订'
      && revisedRoster.students.every((item, index) => item.id === roster.students[index].id));
    recordCheck('workspace page changes preserve the document and stable recorder host', await adminFrame.evaluate(() =>
      window.__nuxtWorkspaceDocument === document && window.__nuxtWorkspaceRecorderHost?.isConnected === true
      && window.__nuxtWorkspaceRecorderHost === document.querySelector('[data-testid="pilot-recorder-host"]')));
    await adminFrame.page().reload(); await adminFrame.getByTestId('online-roster-' + roster.id).waitFor();
    recordCheck('roster deep-link refresh restores the saved roster and route', currentPath(adminFrame) === route('/rosters'));
    await adminFrame.getByTestId('online-roster-' + roster.id).click();
    recordCheck('refreshed roster editor reads the exact persisted name and number',
      await adminFrame.getByTestId('online-student-number').nth(1).inputValue() === '33'
      && await adminFrame.getByTestId('online-student-name').nth(1).inputValue() === '虚构新乙修订');
    await adminFrame.getByTestId('pilot-roster-editor').getByRole('button', { name: '返回', exact: true }).click();
    await adminFrame.getByTestId('pilot-roster-editor').waitFor({ state: 'detached' });
    await adminFrame.getByTestId('online-back-list').click(); await at(adminFrame, '/management');
    await adminFrame.getByTestId('online-create-class').click();
    const title = 'Nuxt第1批私密验证课堂';
    await adminFrame.getByTestId('online-class-title').fill(title);
    await adminFrame.getByTestId('online-visibility').selectOption('private');
    await adminFrame.getByTestId('online-dialog-save').click();
    await adminFrame.getByTestId('online-roster-select').selectOption(roster.id);
    recordCheck('new classroom selects the two students from the chosen roster', await adminFrame.locator('.pilot-checks input:checked').count() === 2);
    await adminFrame.getByTestId('online-dialog-save').click();
    recordCheck('new classroom keeps the full default indicator plan', await adminFrame.getByTestId('online-indicators').locator('input:checked').count() === online.workspace(account).indicators.length);
    await saveSteps(adminFrame, 1, 'pilot-class-editor');
    const created = online.workspace(account).classes.find(item => item.title === title);
    assert.ok(created, 'NUXT_WORKSPACE_CREATED_CLASS_MISSING'); createdClassId = created.id;
    recordCheck('classroom UI persists private visibility and the complete roster',
      online.classDetails(account, createdClassId).classroom.visibility === 'private' && created.studentCount === 2);
    await at(adminFrame, '/classes/' + createdClassId + '/manage');
    await adminFrame.getByTestId('online-management-detail').waitFor();
    await adminFrame.page().reload(); await adminFrame.getByTestId('online-management-detail').waitFor();
    recordCheck('class management deep-link refresh retains the exact created classroom',
      currentPath(adminFrame) === route('/classes/' + createdClassId + '/manage') && await adminFrame.locator('h1').textContent() === title);

    // The unauthorized route receives the ordinary public shell, never private
    // class data. These status probes use the actual authenticated HTTP API.
    await visit(frame, '/classes/' + createdClassId);
    await frame.waitForLoadState('networkidle');
    recordCheck('an uninvited observer receives the original concealment 404 for private classroom data', await apiStatus(frame, createdClassId) === 404);
    recordCheck('private deep links cannot retain another classroom or expose management controls',
      await frame.getByTestId('online-own-deck').count() === 0 && await frame.getByTestId('online-class-settings').count() === 0
      && !(await frame.locator('#app').textContent()).includes(title));
    recordCheck('private classroom unavailable state retains an operable return control', await frame.getByTestId('online-back-list').isVisible());
    for (const width of [320, 390, 430]) await fit(frame, width, [], 'private classroom unavailable state');
    await screenshot(frame, 'private-class-unavailable');
    await visit(frame, '/classes/fictional-nuxt-absent-class'); await frame.waitForLoadState('networkidle');
    recordCheck('a missing classroom returns the original real API 404', await apiStatus(frame, 'fictional-nuxt-absent-class') === 404);
    recordCheck('missing classroom deep links show no stale student deck or management action',
      await frame.getByTestId('online-own-deck').count() === 0 && await frame.getByTestId('online-class-settings').count() === 0);
    recordCheck('missing classroom state retains an operable return control', await frame.getByTestId('online-back-list').isVisible());
    for (const width of [320, 390, 430]) await fit(frame, width, [], 'missing classroom state');

    await adminFrame.getByTestId('online-invite').click();
    await adminFrame.getByTestId('online-invite-member').selectOption(peer);
    await saveSteps(adminFrame, 1, 'pilot-dialog');
    recordCheck('invitation UI creates one pending invitation without joining on behalf of its recipient',
      online.workspace(peer).invitations.some(item => item.classId === createdClassId && item.status === 'pending')
      && !online.classDetails(account, createdClassId).classroom.members.some(item => item.memberId === peer));
    await visit(frame, '/', 'pilot-class-list');
    await frame.getByTestId('online-tab-notifications').click();
    const invitation = frame.getByTestId('pilot-messages').locator('article').filter({ has: frame.getByRole('heading', { name: title, exact: true }) });
    await invitation.getByRole('button', { name: '接受并加入', exact: true }).click();
    await invitation.waitFor({ state: 'detached' });
    recordCheck('recipient explicitly accepts and joins through the real invitation command',
      online.classDetails(account, createdClassId).classroom.members.some(item => item.memberId === peer));
    await frame.getByTestId('pilot-messages').getByRole('button', { name: '返回', exact: true }).click();
    await frame.getByTestId('pilot-messages').waitFor({ state: 'detached' });

    // Extra rows are explicit fixture setup, not claimed UI-created classrooms.
    // Their earlier schedule keeps the original assigned classroom first for
    // the independent recording journey later in this same run.
    for (let index = 0; index < 8; index++) {
      const start = Date.parse(classroom.plannedStartAt) - (index + 1) * 10000;
      const result = online.execute(account, { operationId: randomUUID(), expectedRevision: online.workspace(account).revision,
        command: 'createClass', payload: { title: 'Nuxt列表滚动夹具' + (index + 1), rosterId: roster.id,
          studentIds: roster.students.map(item => item.id), visibility: 'public', indicatorIds: [online.workspace(account).indicators[0].id],
          plannedStartAt: new Date(start).toISOString(), plannedEndAt: new Date(start + 3600000).toISOString() } });
      listFixtureClassIds.push(result.result.id);
    }
    await visit(adminFrame, '/management', 'pilot-class-list');
    await fixtureListReady(adminFrame, 'online-open-', listFixtureClassIds);
    const list = adminFrame.getByTestId('pilot-class-list');
    const scroll = await list.evaluate(node => { node.scrollTop = node.scrollHeight; return { top: node.scrollTop, height: node.clientHeight, scrollHeight: node.scrollHeight, overflow: node.scrollHeight > node.clientHeight + 1 }; });
    recordCheck('long management lists scroll inside their task region', scroll.overflow && scroll.top > 0, scroll);
    const bottomClass = list.locator('[data-testid^="online-open-"]').last();
    const bottomTestId = await bottomClass.getAttribute('data-testid');
    const positionBeforeLeaving = await list.evaluate(node => node.scrollTop);
    await bottomClass.click(); await adminFrame.getByTestId('online-management-detail').waitFor();
    recordCheck('management list selection navigates to the selected classroom',
      currentPath(adminFrame) === route('/classes/' + bottomTestId.slice('online-open-'.length) + '/manage'));
    await adminFrame.getByTestId('online-back-list').click(); await at(adminFrame, '/management');
    await adminFrame.waitForFunction(previous => Math.abs(document.querySelector('[data-testid="pilot-class-list"]').scrollTop - previous) <= 1, positionBeforeLeaving);
    recordCheck('returning from management retains the exact internal list position',
      Math.abs(await adminFrame.getByTestId('pilot-class-list').evaluate(node => node.scrollTop) - positionBeforeLeaving) <= 1);

    await visit(frame, '/', 'pilot-class-list');
    await fixtureListReady(frame, 'online-card-', listFixtureClassIds);
    const homeList = frame.getByTestId('pilot-class-list');
    const homeScroll = await homeList.evaluate(node => { node.scrollTop = node.scrollHeight; return { top: node.scrollTop, height: node.clientHeight, scrollHeight: node.scrollHeight, overflow: node.scrollHeight > node.clientHeight + 1 }; });
    recordCheck('long workbench lists scroll inside their task region', homeScroll.overflow && homeScroll.top > 0, homeScroll);
    const homeBottom = homeList.locator('[data-testid^="online-card-"]').last();
    const homeBottomId = (await homeBottom.getAttribute('data-testid')).slice('online-card-'.length);
    const homePositionBeforeLeaving = await homeList.evaluate(node => node.scrollTop);
    await homeBottom.click(); await at(frame, '/classes/' + homeBottomId);
    await frame.getByTestId('online-back-list').waitFor();
    await frame.getByTestId('online-back-list').click(); await at(frame, '/');
    await frame.waitForFunction(previous => Math.abs(document.querySelector('[data-testid="pilot-class-list"]').scrollTop - previous) <= 1, homePositionBeforeLeaving);
    recordCheck('returning from a classroom retains the workbench internal list position',
      Math.abs(await frame.getByTestId('pilot-class-list').evaluate(node => node.scrollTop) - homePositionBeforeLeaving) <= 1);

    await visit(adminFrame, '/classes/' + classroom.id + '/manage', 'online-management-detail');
    await adminFrame.getByTestId('online-class-settings').click();
    await adminFrame.getByTestId('online-class-title').fill('传接球与同伴配合（Nuxt已保存）');
    await saveSteps(adminFrame, 2, 'pilot-class-editor');
    recordCheck('management setting saves against the original main classroom', online.classDetails(account, classroom.id).classroom.title.endsWith('（Nuxt已保存）'));
    await visit(frame, '/classes/' + classroom.id, 'online-own-deck');
    recordCheck('direct observer route loads the requested classroom and administrator change',
      currentPath(frame) === route('/classes/' + classroom.id) && (await frame.locator('h1').textContent()).includes('Nuxt已保存'));
    await frame.page().reload(); await frame.getByTestId('online-own-deck').waitFor();
    await frame.waitForFunction(() => {
      const deck = document.querySelector('[data-testid="online-own-deck"]');
      return deck?.dataset.motionState === 'idle' && document.getAnimations()
        .filter(animation => animation.effect?.getTiming().iterations !== Infinity)
        .every(animation => animation.playState !== 'running');
    });
    const persistedClassroom = online.classDetails(peer, classroom.id).classroom;
    const assignedIds = new Set(persistedClassroom.assignments.filter(item => item.memberId === peer).map(item => item.studentId));
    const expectedPageIds = persistedClassroom.students.filter(item => assignedIds.has(item.id)).slice(0, 5).map(item => item.id);
    const restoredDeck = await frame.getByTestId('online-own-deck').evaluate(deck => {
      const slots = [...deck.querySelectorAll('.online-student-fan > .candidate-card')];
      return { page: deck.dataset.page, slotCount: slots.length,
        visibleIds: slots.filter(node => !node.hidden).map(node => node.dataset.studentId),
        faceIds: slots.flatMap(node => [node.dataset.front, node.dataset.back]).filter(Boolean),
        range: deck.querySelector('.candidate-range')?.textContent ?? '' };
    });
    recordCheck('observer deep-link refresh retains the requested student assignment',
      restoredDeck.page === '0' && restoredDeck.slotCount === Math.min(5, assignedIds.size)
      && restoredDeck.visibleIds.length === expectedPageIds.length
      && expectedPageIds.every(id => restoredDeck.visibleIds.includes(id))
      && restoredDeck.faceIds.every(id => assignedIds.has(id))
      && new RegExp('/\\s*' + assignedIds.size + '$').test(restoredDeck.range.trim()),
      { expectedPageIds, assignedCount: assignedIds.size, ...restoredDeck });
    await instantTab(frame, () => frame.getByTestId('online-section-handoff').click(), '/classes/' + classroom.id + '/handoff', 'online-handoff-stage');
    await frame.getByTestId('online-handoff-stage').waitFor();
    await frame.evaluate(() => history.back()); await frame.getByTestId('online-go').waitFor();
    recordCheck('browser Back returns to the same classroom observation route', currentPath(frame) === route('/classes/' + classroom.id));
    await frame.evaluate(() => history.forward()); await frame.getByTestId('online-handoff-stage').waitFor();
    recordCheck('browser Forward restores the real handoff route', currentPath(frame) === route('/classes/' + classroom.id + '/handoff'));
    await instantTab(frame, () => frame.getByTestId('online-section-observe').click(), '/classes/' + classroom.id, 'online-own-deck');

    await visit(adminFrame, '/accounts'); await accountEditor();
    await adminFrame.getByTestId('online-account-role').selectOption('admin');
    await saveSteps(adminFrame, 1, 'pilot-dialog'); rolePromoted = true;
    recordCheck('account UI promotes the existing observer without changing identity', online.workspace(peer).member.role === 'admin');
    await visit(frame, '/', 'pilot-class-list'); await frame.getByTestId('online-tab-classes').waitFor();
    await frame.getByTestId('online-tab-classes').click(); await at(frame, '/management');
    await frame.getByTestId('online-create-class').click(); await frame.getByTestId('pilot-class-editor').waitFor();
    await accountEditor(); await adminFrame.getByTestId('online-account-role').selectOption('observer');
    await saveSteps(adminFrame, 1, 'pilot-dialog'); rolePromoted = false;
    // A real refresh arriving while a form is open must run the production role
    // watcher. Invoke only its public readonly refresh; do not patch store state.
    await frame.evaluate(async () => {
      const app = document.querySelector('#__nuxt')?.__vue_app__;
      const store = app?.config.globalProperties.$pinia?._s.get('classrooms');
      if (!store) throw Error('NUXT_WORKSPACE_PINIA_REFRESH_UNAVAILABLE');
      await store.refresh();
    });
    await frame.getByTestId('pilot-class-editor').waitFor({ state: 'detached' });
    await frame.waitForFunction(() => !document.querySelector('[data-testid="online-tab-classes"]'));
    recordCheck('role demotion removes management destinations and its active privileged form',
      online.workspace(peer).member.role === 'observer' && await frame.getByTestId('online-tab-classes').count() === 0
      && await frame.getByTestId('pilot-class-editor').count() === 0 && await frame.getByTestId('online-create-class').count() === 0);
    const deniedManagement = await frame.evaluate(async ({ memberId, displayName }) => {
      const headers = { 'x-kdl-request': '1' };
      const session = await (await fetch('/api/online/session', { credentials: 'same-origin', headers })).json();
      const workspace = await (await fetch('/api/online/workspace', { credentials: 'same-origin', headers })).json();
      const response = await fetch('/api/online/commands', { method: 'POST', credentials: 'same-origin',
        headers: { ...headers, 'content-type': 'application/json', 'x-csrf-token': session.csrfToken },
        body: JSON.stringify({ operationId: crypto.randomUUID(), expectedRevision: workspace.revision,
          command: 'setRole', payload: { memberId, displayName, role: 'admin' } }),
      });
      return response.status;
    }, { memberId: peer, displayName: online.workspace(peer).member.displayName });
    recordCheck('the actual API rejects a demoted account management command with 403',
      deniedManagement === 403 && online.workspace(peer).member.role === 'observer');
    await visit(frame, '/classes/' + classroom.id + '/manage'); await frame.waitForLoadState('networkidle');
    recordCheck('a demoted account cannot reopen class management through its URL',
      await frame.getByTestId('online-management-detail').count() === 0 && await frame.getByTestId('online-class-settings').count() === 0);

    await visit(frame, '/', 'pilot-class-list');
    await frame.getByTestId('pilot-candidates').click(); await frame.getByTestId('pilot-candidate-names').fill('蓝07、红03、绿12');
    await frame.getByTestId('pilot-candidate-save').click(); await frame.getByTestId('pilot-candidate-editor').waitFor({ state: 'detached' });
    await frame.getByTestId('pilot-create-local').click(); await frame.getByTestId('pilot-local-title').fill('Nuxt第1批本地准备');
    await frame.getByTestId('pilot-local-save').click(); await frame.getByTestId('pilot-local-editor').waitFor({ state: 'detached' });
    await frame.waitForFunction(() => location.pathname.startsWith('/app/local/')); localClassId = currentPath(frame).split('/').at(-1);
    recordCheck('local creation selects an actual account-scoped Nuxt route', Boolean(localClassId) && await frame.getByTestId('workbench').locator('.class-heading h2').textContent() === 'Nuxt第1批本地准备');
    await frame.page().reload(); await frame.getByTestId('workbench').locator('.class-heading h2').waitFor();
    await frame.waitForFunction(() => document.querySelectorAll('.candidate-card[data-mode="select"]').length === 3);
    recordCheck('local deep-link refresh retains the original prepared class and objects',
      currentPath(frame) === route('/local/' + localClassId) && await frame.locator('.candidate-card[data-mode="select"]').count() === 3);
    await frame.getByTestId('pilot-local-back').click(); await at(frame, '/');
    await frame.getByTestId('pilot-local-' + localClassId).waitFor({ state: 'visible' }); await settled(frame);
    recordCheck('returning from local preparation preserves the new class in the original workbench list', await frame.getByTestId('pilot-local-' + localClassId).isVisible());
    const { runNuxtLocalCardChecks } = await import('./nuxt-local-card-checks.mjs');
    await runNuxtLocalCardChecks({ frame, output, check: recordCheck, localClassId });

    for (const [current, path, controls, label] of [
      [adminFrame, '/management', ['online-create-class', 'online-rosters', 'online-accounts'], 'administrator management'],
      [frame, '/classes/' + classroom.id, ['online-go', 'online-section-observe', 'online-section-handoff'], 'observer classroom'],
    ]) {
      await visit(current, path, controls[0]);
      for (const width of [320, 390, 430]) { await fit(current, width, controls, label); await screenshot(current, label.replaceAll(' ', '-') + '-' + width); }
      await current.page().setViewportSize({ width: 390, height: 844 });
    }

    await visit(frame, '/', 'pilot-class-list');
    await frame.page().context().clearCookies({ name: 'kdl_team' });
    // The authenticated workspace poll also detects cookie loss. Its 401 now
    // replaces the old workbench with the shared password form, so do not race
    // a click against an already-disappearing refresh button.
    await frame.getByTestId('teacher-login-page').waitFor({ state: 'visible', timeout: 20000 });
    await frame.waitForFunction(() => document.querySelectorAll('[data-testid^="online-card-"]').length === 0);
    recordCheck('actual 401 after cookie loss clears cached online classes and management actions',
      await frame.locator('[data-testid^="online-card-"]').count() === 0 && await frame.getByTestId('online-tab-classes').count() === 0);
    recordCheck('cookie loss presents the shared account and password login inputs',
      await frame.getByTestId('teacher-login-username').isVisible() && await frame.getByTestId('teacher-login-password').isVisible()
      && await frame.getByTestId('teacher-login-password').getAttribute('type') === 'password');
    await fixture.reconnectPeer(); await frame.getByTestId('pilot-class-list').waitFor();
    await frame.getByTestId('pilot-local-' + localClassId).waitFor();
    recordCheck('explicit fixture re-pair restores the same observer and preserves local preparation',
      online.workspace(peer).member.role === 'observer' && await frame.getByTestId('pilot-local-' + localClassId).isVisible());

    await visit(frame, '/classes/' + classroom.id, 'online-own-deck');
    await visit(adminFrame, '/classes/' + classroom.id + '/manage', 'online-management-detail');
    const { runNuxtStudentCardChecks } = await import('./nuxt-student-card-checks.mjs');
    await runNuxtStudentCardChecks({ frame, adminFrame, output, check: recordCheck, fixture });
    await runNuxtFoundationChecks({ frame, adminFrame, output, check: recordCheck });
    recordCheck('workspace navigation and all specialized journeys retain the root API namespace',
      requests.some(row => row.path === '/api/online/session') && requests.some(row => row.path === '/api/online/commands')
      && requests.every(row => !row.path.startsWith('/app/api/')));
    recordCheck('workspace journeys issue no ASR reservation or paid derivative command', !requests.some(row =>
      row.method === 'POST' && (row.path === '/api/v1/asr/jobs' || row.path.endsWith('/classification'))));
    recordCheck('workspace journeys produce no browser script errors', errors.length === 0);
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: true, checks, requests, errors, screenshots,
      createdClassId, localClassId, listFixtureClassIds, environment: 'Actual isolated Node HTTPS/SQLite and browser IndexedDB; fictional profiles and manual data; eight auxiliary class rows are explicit direct-store fixture setup for list scrolling, not UI-created claims; specialized foundation uses a synthetic microphone; providers disabled.',
      boundary: 'Batch 1 routing, management and cards; historical recording/storage adapters remain active. No real device, cloud result, production activation or user acceptance.' }, null, 2));
    return { checks, evidence: directory };
  } catch (failure) {
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: false, checks, requests, errors, screenshots,
      createdClassId, localClassId, rolePromoted, error: safeMessage(failure instanceof Error ? failure.message : 'NUXT_WORKSPACE_FAILED') }, null, 2));
    throw failure;
  } finally {
    for (const page of pages) { page.off('pageerror', onError); page.off('request', onRequest); }
  }
}
