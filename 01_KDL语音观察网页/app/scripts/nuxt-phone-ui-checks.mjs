import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { runPresenceRecoveryChecks } from './nuxt-presence-recovery-checks.mjs';

const settled = frame => frame.waitForFunction(() => !document.querySelector('[data-kdl-page-transition],[data-kdl-page-entry],[data-kdl-page-return]') && document.getAnimations()
  .filter(animation => animation.effect?.getTiming().iterations !== Infinity).every(animation => animation.playState !== 'running')
  && [...document.querySelectorAll('.online-student-deck')].every(node => node.dataset.motionState === 'idle'));

function layout() {
  const root = document.querySelector('[data-testid="fusion-workspace"]'), strip = root.querySelector('[data-testid="observation-player-strip"]');
  const context = root.querySelector('.observation-context'), interview = context.querySelector('.context-interview'), phase = context.querySelector('.context-phase'), todos = root.querySelector('.observation-todos');
  const list = root.querySelector('[data-testid="observation-records"]'), card = list.querySelector('[data-record-id]'), recorder = root.querySelector('[data-testid="record-button"]');
  const box = node => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const bounds = box(root), rows = [...strip.querySelectorAll('[data-player]')].map(box);
  const buttons = [...card.querySelectorAll('.record-action')].map(node => ({ ...box(node), border: getComputedStyle(node).borderTopWidth,
    background: getComputedStyle(node).backgroundColor, color: getComputedStyle(node).color, id: node.dataset.testid }));
  const visibleInside = node => {
    if (!node) return false; const r = box(node);
    for (let at = node.parentElement; at; at = at.parentElement) {
      const css = getComputedStyle(at), p = box(at);
      if (['hidden', 'clip', 'auto', 'scroll'].includes(css.overflowY) && (r.top < p.top - 1 || r.bottom > p.bottom + 1)) return false;
    }
    return r.width > 0 && r.height > 0;
  };
  const colors = [...strip.querySelectorAll('[data-player]')].map(node => ({ id: node.dataset.player,
    color: getComputedStyle(node.querySelector('.observation-player-face')).color,
    background: getComputedStyle(node.querySelector('.observation-player-face')).backgroundColor }));
  return { bounds, card: box(card), recorder: box(recorder), list: box(list), rows, colors, buttons,
    pageScroll: document.documentElement.scrollHeight > innerHeight + 1,
    contextVisible: visibleInside(interview) && visibleInside(phase), context: box(context),
    todosAligned: !todos || box(strip).bottom <= box(todos).top + 1 && box(todos).bottom <= box(list).top + 1,
    strip: { ...box(strip), width: strip.clientWidth, scrollWidth: strip.scrollWidth, wrap: getComputedStyle(strip).flexWrap },
    messages: box(root.querySelector('[data-message-button]')) };
}

function startMotionProbe(testId) {
  const probe = window.__phoneUiMotion = { rows: [], running: true };
  const sample = () => {
    const panel = document.querySelector('[data-testid="' + testId + '"]');
    if (panel) {
      const body = panel.querySelector('[data-task-motion-body]'), r = panel.getBoundingClientRect(), b = body.getBoundingClientRect(), css = getComputedStyle(body), matrix = new DOMMatrixReadOnly(css.transform);
      probe.rows.push({ phase: panel.dataset.dialogPhase, mode: panel.dataset.taskMotion, x: r.x + r.width / 2,
        y: r.y + r.height / 2, width: r.width, height: r.height, bodyWidth: b.width, bodyX: b.x,
        transform: css.transform, textScale: [matrix.a, matrix.b, matrix.c, matrix.d], panelTransform: getComputedStyle(panel).transform,
        filter: css.filter, opacity: Number(getComputedStyle(panel).opacity), review: !!panel.querySelector('[data-testid="pilot-local-record-review"]'), textDetail: !!panel.querySelector('[data-testid="pilot-local-current-text"]'), editor: !!panel.querySelector('[data-testid="pilot-local-edit-text"]') });
    }
    if (probe.running) requestAnimationFrame(sample);
  }; requestAnimationFrame(sample);
}

function readGuidanceReadiness(readyOnly = false) {
  const button = document.querySelector('[data-testid="online-guidance-phase"]');
  const state = { found: !!button, disabled: button?.disabled, phaseDisabled: button?.dataset.phaseDisabled === 'true', hidden: document.hidden };
  return readyOnly ? state.found && !state.disabled && !state.phaseDisabled && !state.hidden : state;
}

export async function runNuxtPhoneUiChecks({ frame, adminFrame, output, check, fixture }) {
  const page = frame.page(), origin = new URL(frame.url()).origin, directory = resolve(output, 'phone-observation');
  assert.equal(new URL(origin).hostname, '127.0.0.1'); await mkdir(directory, { recursive: true });
  const checks = [], evidence = [], motion = [];
  const record = (name, passed, detail) => { checks.push({ name, passed: !!passed, ...(detail === undefined ? {} : { detail }) }); check('Phone observation: ' + name, !!passed); };
  const text = '虚构手机布局检查：学生先观察同伴位置，再完成传接球配合。这段文字为人工填写，合成原音只用于检查界面，不是真实课堂证据。';
  let holding = false;
  async function closeDialog(testId) {
    await frame.getByTestId(testId).locator('.kdl-back-button').first().click();
    await frame.getByTestId(testId).waitFor({ state: 'detached' }); await settled(frame);
  }
  async function verifyExpansion(label, trigger, testId, quick = false) {
    await frame.evaluate(startMotionProbe, testId); await trigger.click();
    await frame.getByTestId(testId).waitFor({ state: 'attached' });
    if (quick) { await page.waitForTimeout(65); await page.keyboard.press('Escape'); }
    else { await frame.getByTestId(testId).waitFor({ state: 'visible' }); await settled(frame);
      const style = await frame.getByTestId(testId).evaluate(node => ({ motion: node.dataset.taskMotion, bodyTransform: getComputedStyle(node.querySelector('[data-task-motion-body]')).transform }));
      record(label + ' restores the original button expansion with clear final text', style.motion === 'anchored-baseline' && style.bodyTransform === 'none');
      if (label === 'record-details') {
        const review = frame.getByTestId('pilot-local-record-review');
        record('record dots open indicators and review directly with one return header', await review.isVisible()
          && await frame.getByTestId('pilot-local-current-text').count() === 0 && await frame.getByTestId(testId).locator('.kdl-back-button').count() === 1);
        await review.getByText('原文与记录', { exact: true }).click();
        record('direct review still exposes the saved first text without another detail page', (await review.textContent()).includes(text));
      } else if (label === 'record-edit-entry') {
        record('the red pencil opens the text editor directly', await frame.getByTestId('pilot-local-edit-text').isVisible()
          && await frame.getByTestId('pilot-local-edit-text').inputValue() === text && await frame.getByTestId('pilot-local-current-text').count() === 0 && await frame.getByTestId('pilot-local-record-review').count() === 0);
      }
      await page.screenshot({ path: resolve(directory, label + '-open.png') }); await closeDialog(testId); }
    await frame.getByTestId(testId).waitFor({ state: 'detached' });
    const samples = await frame.evaluate(() => { window.__phoneUiMotion.running = false; return window.__phoneUiMotion.rows; }); motion.push({ label, samples });
    const widths = samples.map(row => row.bodyWidth), outlines = samples.map(row => row.width);
    if (label === 'record-edit-entry') record('the editor remains mounted throughout pencil expansion and retraction', samples.length > 0 && samples.every(row => row.editor && !row.textDetail && !row.review));
    if (label === 'record-details') record('no intermediate text detail flashes during review opening or closing', samples.length > 0 && samples.every(row => row.review && !row.textDetail));
    record(label + ' expands from button size and returns without page sliding or text scaling', samples.length >= 3
      && (quick || Math.min(...outlines) < Math.max(...outlines) * .4)
      && Math.max(...widths) - Math.min(...widths) < 1.5
      && samples.every(row => row.panelTransform === 'none' && row.filter === 'none'
        && row.textScale.every((value, index) => Math.abs(value - (index === 0 || index === 3 ? 1 : 0)) < .001)), { samples: samples.length });
    record(label + ' cleans up only after exit and restores its trigger', await trigger.isVisible()
      && await frame.locator('[data-dialog-relay]').count() === 0 && await frame.locator('[data-morph=active]').count() === 0);
  }
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await frame.goto(origin + '/app/classes/' + fixture.classroom.id); await frame.getByTestId('online-own-deck').waitFor(); await settled(frame);
    const prepColors = [];
    const readColors = () => frame.getByTestId('online-own-deck').evaluate(deck => [...deck.querySelectorAll('.candidate-card:not([hidden])')].map(node => {
      const face = node.querySelector('.card-face[aria-hidden=false]'); return { id: node.dataset.studentId, color: getComputedStyle(face).color, background: getComputedStyle(face).backgroundColor };
    }));
    prepColors.push(...await readColors());
    await frame.getByTestId('online-own-deck').locator('.online-deck-flip').click(); await settled(frame); prepColors.push(...await readColors());
    await frame.getByTestId('online-own-deck').locator('.online-deck-flip').click(); await settled(frame);
    await frame.getByTestId('online-go').click(); await frame.getByTestId('fusion-workspace').waitFor({ state: 'visible' });
    await frame.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.getAttribute('data-phase') === 'ready');
    const control = frame.getByTestId('record-button'), count = frame.getByTestId('observation-record-count');
    const initialCount = parseInt(await count.innerText(),10);
    record('the visible records heading reports only saved active cards', await frame.getByRole('heading',{name:'观察记录',exact:true}).isVisible() &&
      initialCount === await frame.locator('.obs-record-card[data-revoked="false"]').count());
    const initialTask = frame.locator('.todo-row').filter({hasText:'保存本机第一条课堂观察'});
    const firstTaskAvailable = await initialTask.isVisible();
    if (firstTaskAvailable) {
      await page.screenshot({path:resolve(directory,'online-observation-todos.png')});
      await initialTask.getByRole('button').click();
      record('a recording todo focuses the real hold button without opening the microphone for capture',
        await control.evaluate(node => node === document.activeElement && node.getAttribute('aria-pressed') === 'false'));
      await frame.evaluate(() => {
        window.__completedTasks = [];
        const observer = new MutationObserver(() => {
          for (const row of document.querySelectorAll('.todo-row[data-status="done"]')) {
            if (row.textContent.includes('✓') && row.textContent.includes('已完成')) window.__completedTasks.push(row.dataset.todo);
          }
        });
        observer.observe(document.querySelector('[data-testid="online-guidance"]'),{subtree:true,childList:true,attributes:true});
        window.__stopTodoProbe = () => observer.disconnect();
      });
    }
    await control.focus(); await page.keyboard.down(' '); holding = true;
    await frame.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.getAttribute('aria-pressed') === 'true');
    await page.waitForTimeout(1300); await page.keyboard.up(' '); holding = false;
    const manual = frame.locator('[data-testid^="manual-"]').last(); await manual.waitFor({ state: 'visible' }); await manual.click();
    record('an unfinished recording does not increment the visible record count', parseInt(await count.textContent(),10) === initialCount);
    await frame.getByTestId('record-text-input').fill(text); await frame.getByTestId('save-record-text').click(); await frame.getByTestId('m021-dialog').waitFor({ state: 'detached' });
    await frame.locator('.obs-record-card').last().waitFor(); await settled(frame);
    record('saving increments the count once', parseInt(await count.innerText(),10) === initialCount + 1);
    if (firstTaskAvailable) {
      await initialTask.waitFor({state:'detached'});
      record('saving the first real record ticks the todo and removes it after the completion animation', await frame.evaluate(() => {
        window.__stopTodoProbe(); return window.__completedTasks.some(id => JSON.parse(id).at(-1) === 'first');
      }));
    }
    const recordId = await frame.locator('.obs-record-card').last().getAttribute('data-record-id'), mainRecord = frame.locator('[data-record-id="'+recordId+'"]');
    record('native synthetic capture saves manual text through the real pending editor', !!recordId && (await mainRecord.textContent()).includes(text));
    for (const width of [320, 390, 430]) for (const height of [568, 700, 844]) {
      await page.setViewportSize({ width, height }); await settled(frame); const row = await frame.evaluate(layout); evidence.push({ width, height, ...row });
      record(width + 'x' + height + ' keeps page fixed and cards/recorder inside side gutters', !row.pageScroll && row.card.left - row.bounds.left >= 11.5
        && row.bounds.right - row.card.right >= 11.5 && row.recorder.left - row.bounds.left >= 11.5 && row.bounds.right - row.recorder.right >= 11.5
        && row.recorder.bottom <= row.bounds.bottom + 1);
      record(width + 'x' + height + ' shows the context above records with the todos below student cards', row.contextVisible && row.todosAligned && row.context.bottom <= row.list.top + 1);
      record(width + 'x' + height + ' retains all students in one horizontal strip', row.rows.length === 10 && row.strip.wrap === 'nowrap'
        && Math.max(...row.rows.map(r => r.top)) - Math.min(...row.rows.map(r => r.top)) < 1 && row.strip.scrollWidth > row.strip.width);
      record(width + 'x' + height + ' preserves each student color from the preceding card page', row.colors.every(color => prepColors.some(before => before.id === color.id && before.color === color.color && before.background === color.background)));
      record(width + 'x' + height + ' keeps three frameless touch targets with red edit and blue playback', row.buttons.length === 3
        && row.buttons.every(button => button.border === '0px' && button.width >= 43.5 && button.height >= 43.5)
        && row.buttons.find(button => button.id.startsWith('edit-'))?.color === 'rgb(201, 52, 48)'
        && row.buttons.find(button => button.id.startsWith('play-'))?.color === 'rgb(21, 94, 239)');
      record(width + 'x' + height + ' keeps the message control inside the phone', row.messages.left >= 0 && row.messages.right <= width + 1);
      if (height === 700) await page.screenshot({ path: resolve(directory, 'online-' + width + 'x' + height + '.png') });
    }
    const strip = frame.getByTestId('observation-player-strip'); await strip.focus(); await page.keyboard.press('End');
    await frame.waitForFunction(() => { const strip = document.querySelector('[data-testid="observation-player-strip"]'), last = strip.lastElementChild.getBoundingClientRect(); return last.right <= strip.getBoundingClientRect().right + 1; });
    record('horizontal scrolling reaches the last student without wrapping', await strip.evaluate(node => node.scrollLeft > 0));
    await page.keyboard.press('Home'); await page.setViewportSize({ width: 390, height: 700 }); await settled(frame);
    const play = mainRecord.getByTestId('play-' + recordId); await play.click();
    await frame.waitForFunction(id => document.querySelector('[data-testid="play-' + id + '"]')?.getAttribute('aria-pressed') === 'true', recordId);
    record('the blue playback control still plays the original', true);
    record('playback temporarily blocks capture preparation instead of competing for the microphone', await control.isDisabled());
    await play.click();
    await frame.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'ready');
    record('pausing the original reconnects the microphone without a manual check', await control.isEnabled());
    await play.click();
    await frame.waitForFunction(id => document.querySelector('[data-testid="play-' + id + '"]')?.getAttribute('aria-pressed') === 'true', recordId);
    await frame.waitForFunction(id => document.querySelector('[data-testid="play-' + id + '"]')?.getAttribute('aria-pressed') === 'false' && document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'ready', recordId);
    record('resuming then completing playback reconnects the microphone again', await control.isEnabled());
    const pendingBefore = await frame.locator('[data-testid^="manual-"]').count();
    await control.focus(); await page.keyboard.down(' '); holding = true;
    await frame.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'recording');
    await page.waitForTimeout(1300); await page.keyboard.up(' '); holding = false;
    await frame.waitForFunction(count => document.querySelectorAll('[data-testid^="manual-"]').length > count, pendingBefore);
    await frame.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'ready');
    record('a new native synthetic recording saves after listening without losing the original record', await mainRecord.isVisible() && (await mainRecord.textContent()).includes(text));
    await verifyExpansion('record-details', mainRecord.getByTestId('details-' + recordId), 'pilot-local-record-detail');
    await verifyExpansion('record-edit-entry', mainRecord.getByTestId('edit-' + recordId), 'pilot-local-record-detail');
    const pencil = mainRecord.getByTestId('edit-' + recordId);
    for (const action of ['cancel', 'save']) {
      await frame.evaluate(startMotionProbe, 'pilot-local-record-detail'); await pencil.click(); await settled(frame);
      const editor=frame.getByTestId('pilot-local-edit-text'); await editor.fill(action === 'cancel' ? '取消内容不能写入' : '人工修订：' + text);
      if(action === 'cancel') { await page.keyboard.press('Escape'); record('unsaved accidental dismissal retains the draft', await editor.isVisible() && await editor.inputValue() === '取消内容不能写入'); }
      await frame.getByTestId('pilot-local-edit-'+action).click(); await frame.getByTestId('pilot-local-record-detail').waitFor({state:'detached'});
      const samples=await frame.evaluate(()=>{window.__phoneUiMotion.running=false;return window.__phoneUiMotion.rows;}); motion.push({label:'direct-edit-'+action,samples});
      record('direct edit '+action+' retracts without a text-detail flash', samples.length >= 3 && samples.every(row=>row.editor&&!row.textDetail&&!row.review) && await pencil.isVisible());
      record('direct edit '+action+' returns the expected text to the original card', (await mainRecord.textContent()).includes(action==='cancel'?text:'人工修订：'+text) && !(await mainRecord.textContent()).includes('取消内容不能写入'));
    }
    await mainRecord.getByTestId('details-'+recordId).click(); await frame.getByTestId('pilot-local-record-review').waitFor(); await settled(frame);
    await frame.getByTestId('pilot-local-record-review').getByText('原文与记录',{exact:true}).click();
    record('revision preserves the first text in review', (await frame.getByTestId('pilot-local-record-review').textContent()).includes(text));
    await closeDialog('pilot-local-record-detail');
    await verifyExpansion('record-early-return', mainRecord.getByTestId('details-' + recordId), 'pilot-local-record-detail', true);
    evidence.push({ guidanceBeforeRead: await frame.evaluate(readGuidanceReadiness) });
    // Reading is guarded while the existing guidance model is refreshing. Wait
    // for that real state to settle instead of clicking a visually enabled cue
    // during its refresh and assuming the click was accepted.
    await frame.waitForFunction(readGuidanceReadiness, true);
    evidence.push({ guidanceReadyForRead: await frame.evaluate(readGuidanceReadiness) });
    await frame.getByTestId('online-guidance-phase').click(); await frame.getByTestId('online-guidance-details').click();
    await frame.getByTestId('online-guidance-dialog').waitFor(); await settled(frame);
    record('the stage menu opens full guidance with the original expansion', await frame.getByTestId('online-guidance-dialog').getAttribute('data-task-motion') === 'anchored-baseline');
    await closeDialog('online-guidance-dialog');
    for (const width of [320, 390, 430]) {
      await page.setViewportSize({ width, height: 700 }); await settled(frame);
      const phase = frame.getByTestId('online-guidance-phase');
      await phase.click(); const menu = frame.getByRole('dialog', { name: '课堂阶段' }); await menu.waitFor(); await settled(frame);
      const bounds = await menu.evaluate(node => { const box = node.getBoundingClientRect(); return { left:box.left, right:box.right, top:box.top, bottom:box.bottom, mode:node.dataset.taskMotion }; });
      const choices = menu.locator('[data-phase]');
      record('stage menu ' + width + ' expands from its button and fits the viewport', bounds.mode === 'anchored-baseline' && bounds.left >= 8 && bounds.right <= width - 8 && bounds.top >= 8 && bounds.bottom <= 692, bounds);
      record('stage menu ' + width + ' presents seven touch-sized phases and direct access to guidance', await choices.count() === 7 && await choices.evaluateAll(nodes=>nodes.every(node=>node.getBoundingClientRect().height >= 43.5)) && await frame.getByTestId('online-guidance-details').isVisible());
      await page.screenshot({path:resolve(directory, 'phase-menu-'+width+'.png')});
      await page.keyboard.press('Escape'); await menu.waitFor({state:'detached'}); await settled(frame);
      record('stage menu ' + width + ' returns to the same classroom controls', await phase.isVisible() && await frame.getByTestId('online-guidance-interview').isVisible());
    }
    await page.setViewportSize({width:390,height:700}); await settled(frame);
    await page.emulateMedia({ reducedMotion: 'reduce' }); await mainRecord.getByTestId('details-' + recordId).click(); await settled(frame);
    record('reduced motion keeps the same usable detail with clear text', await frame.getByTestId('pilot-local-record-detail').getAttribute('data-motion-state') === 'open');
    await closeDialog('pilot-local-record-detail'); await page.emulateMedia({ reducedMotion: 'no-preference' });
    await runPresenceRecoveryChecks({ frame, fixture, record, settled, evidence, readGuidanceReadiness });
    await frame.getByTestId('back-workbench').click(); await frame.getByTestId('online-own-deck').waitFor(); await settled(frame);
    await frame.goto(origin + '/app/'); await frame.getByTestId('pilot-class-list').waitFor();
    const localId = await fixture.seedLocal(); await frame.getByTestId('online-refresh-home').click(); await frame.getByTestId('pilot-local-' + localId).waitFor();
    await frame.getByTestId('pilot-local-' + localId).click(); await frame.getByTestId('workbench').locator('[data-action="continue"]').waitFor(); await settled(frame);
    await frame.getByTestId('workbench').locator('[data-action="continue"]').click(); await frame.getByTestId('observation-page').waitFor({ state: 'visible' }); await settled(frame);
    for (const width of [320, 390, 430]) {
      await page.setViewportSize({ width, height: 700 }); await settled(frame); const row = await frame.evaluate(layout); evidence.push({ mode: 'local', width, height: 700, ...row });
      record('local ' + width + ' uses the same gutters, visible interview, phase and icon colors', !row.pageScroll && row.card.left - row.bounds.left >= 11.5 && row.contextVisible && row.todosAligned
        && row.buttons.find(button => button.id.startsWith('edit-'))?.color === 'rgb(201, 52, 48)' && row.buttons.find(button => button.id.startsWith('play-'))?.color === 'rgb(21, 94, 239)');
      await page.screenshot({ path: resolve(directory, 'local-' + width + 'x700.png') });
      await frame.locator('[data-testid^="details-"]').first().click(); await frame.getByTestId('pilot-local-record-review').waitFor(); await settled(frame);
      record('local '+width+' also opens review directly and returns to the observation card', await frame.getByTestId('pilot-local-current-text').count() === 0
        && await frame.getByTestId('pilot-local-record-detail').locator('.kdl-back-button').count() === 1
        && await frame.getByRole('button', { name: '返回观察记录', exact: true }).isVisible());
      await page.screenshot({ path: resolve(directory, 'local-review-'+width+'.png') });
      await closeDialog('pilot-local-record-detail');
    }
    await frame.getByTestId('back-workbench').click(); await frame.getByTestId('workbench').locator('[data-action="continue"]').waitFor();
    await adminFrame.goto(origin + '/app/management'); await adminFrame.getByTestId('online-create-class').waitFor(); await settled(adminFrame);
    record('administrator management stays available alongside the observer changes', await adminFrame.getByTestId('online-rosters').isVisible());
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: true, checks, evidence, motion, localId, recordId,
      boundary: 'Actual fixed Nuxt/Nitro/HTTPS/SQLite/IndexedDB in a fictional loopback fixture. Native synthetic microphone, manual transcript, no real provider. Desktop Chromium dimensions and frames are not Android/iPhone hardware validation.' }, null, 2));
    return { checks, directory };
  } catch (error) {
    await page.screenshot({ path: resolve(directory, 'failure.png') }).catch(() => {});
    await writeFile(resolve(directory, 'failure.json'), JSON.stringify({ checks, evidence, motion, error: String(error) }, null, 2)); throw error;
  } finally { if (holding) await page.keyboard.up(' ').catch(() => {}); }
}
