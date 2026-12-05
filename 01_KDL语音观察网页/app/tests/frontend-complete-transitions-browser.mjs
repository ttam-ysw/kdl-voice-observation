import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

/** Run against the authorized helper's fictional profiles and preview-only routes. */
export async function runCompleteTransitionsChecks({ adminFrame, observerFrame, output }) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-'), directory = resolve(output, 'complete-transitions-' + stamp);
  await mkdir(directory, { recursive: true });
  const checks = [], traces = [], screenshots = [], errors = [];
  const report = { mode: 'ACTUAL_VUE_COMPLETE_BUTTON_TRANSITIONS', verified: false, checks, traces, screenshots, errors,
    widths: [320, 390, 430], paths: ['administrator workbench and online management', 'local creation dialog', 'candidate dialog', 'messages dialog', 'local review indicator page', 'local settings dialog', 'local processing -> Vue record -> Vue review'],
    environment: 'Existing isolated fictional Node/SQLite preview and browser profiles; no microphone controls, exports, edits or model operations are invoked.' };
  const onError = error => errors.push(error.message);
  const pages = [...new Set([adminFrame.page(), observerFrame.page()])];
  pages.forEach(page => page.on('pageerror', onError));
  const check = (name, passed, detail) => { checks.push({ name, passed: !!passed, ...(detail === undefined ? {} : { detail }) }); assert.ok(passed, name); };
  const settled = frame => frame.waitForFunction(() => document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).every(animation => animation.playState !== 'running'));
  const size = (frame, width) => frame.evaluate(value => { if (!window.frameElement) throw Error('Expected the helper phone frame.'); window.frameElement.style.width = value + 'px'; }, width);
  const screenshot = async (frame, name) => { const file = name + '.png'; await frame.page().screenshot({ path: resolve(directory, file) }); screenshots.push(file); };
  const noCopies = frame => frame.evaluate(() => !document.querySelector('.press-copy'));
  const noExternalCopies = (frame, testId) => frame.evaluate(id => {
    const dialog = document.querySelector('[data-testid="' + id + '"]');
    return !!dialog && [...document.querySelectorAll('.press-copy')].every(copy => dialog.contains(copy));
  }, testId);
  const sameBoxes = (left, right) => left.length === right.length && left.every((box, index) => ['x', 'y', 'width', 'height'].every(key => Math.abs(box[key] - right[index][key]) <= .75));
  const boxes = frame => frame.evaluate(() => ['online-tab-local', 'online-tab-classes'].map(id => {
    const element = document.querySelector('[data-testid="' + id + '"]'); if (!element) return null;
    const rect = element.getBoundingClientRect(); return { id, x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }));
  async function tabJourney(frame, target, baseline, label, rapid = false) {
    await frame.evaluate(() => {
      const trace = { running: true, samples: [] }; window.__kdlTransitionAudit = trace;
      const sample = () => {
        if (!trace.running) return;
        const tabs = ['online-tab-local', 'online-tab-classes'].map(id => {
          const node = document.querySelector('[data-testid="' + id + '"]'); if (!node) return null;
          const rect = node.getBoundingClientRect(); return { id, x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        });
        const ghosts = [...document.querySelectorAll('[data-page-ghost]')];
        const visibleOldControls = ghosts.flatMap(ghost => [...ghost.querySelectorAll('button,a,input,select,textarea,[role="button"]')]).filter(node => {
          const style = getComputedStyle(node), rect = node.getBoundingClientRect();
          return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > .01 && rect.width > 1 && rect.height > 1;
        }).length;
        trace.samples.push({ at: performance.now(), tabs, ghosts: ghosts.length, visibleOldControls }); requestAnimationFrame(sample);
      }; requestAnimationFrame(sample);
    });
    if (rapid) await frame.evaluate(async () => {
      for (let index = 0; index < 10; index++) {
        const button = document.querySelector('[data-testid="' + (index % 2 ? 'online-tab-local' : 'online-tab-classes') + '"]');
        button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
        button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 })); button.click();
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    });
    else await frame.getByTestId(target).click();
    await settled(frame);
    const trace = await frame.evaluate(() => { const value = window.__kdlTransitionAudit; value.running = false; delete window.__kdlTransitionAudit; return value.samples; });
    traces.push({ label, samples: trace });
    check(label + ': samples include the animation', trace.length >= (rapid ? 10 : 3), { frames: trace.length });
    check(label + ': both tabs stay fixed through every sampled frame', trace.every(sample => sample.tabs.every(Boolean) && sameBoxes(baseline, sample.tabs)) && sameBoxes(baseline, await boxes(frame)));
    check(label + ': at most one departing copy and no visible old controls', trace.every(sample => sample.ghosts <= 1 && sample.visibleOldControls === 0), { maxGhosts: Math.max(...trace.map(sample => sample.ghosts)) });
    check(label + ': settled page has no press or page copies', await frame.evaluate(() => !document.querySelector('.press-copy,[data-page-ghost]')));
  }
  async function taskDialog(frame, triggerId, modalId, label) {
    const trigger = frame.getByTestId(triggerId); await trigger.click();
    const modal = frame.getByTestId(modalId); await modal.waitFor({ state: 'visible' });
    check(label + ': opening clears external press copies immediately', await noExternalCopies(frame, modalId));
    await settled(frame); await modal.getByRole('button', { name: '返回', exact: true }).click();
    await modal.waitFor({ state: 'detached' }); await settled(frame);
    check(label + ': return restores the real trigger and leaves no copy', await noCopies(frame) && await trigger.evaluate(node => !node.classList.contains('press-hidden') && node.dataset.pressing === undefined && getComputedStyle(node).visibility !== 'hidden'));
  }
  try {
    for (const page of pages) await page.emulateMedia({ reducedMotion: 'no-preference' });
    await adminFrame.getByTestId('pilot-create-local').waitFor({ state: 'visible' });
    await observerFrame.getByTestId('coverage-dialog').waitFor({ state: 'visible' });
    for (const width of report.widths) {
      await size(adminFrame, width); await settled(adminFrame);
      const baseline = await boxes(adminFrame); check('administrator ' + width + ': both destinations are visible', baseline.every(Boolean));
      await tabJourney(adminFrame, 'online-tab-classes', baseline, 'administrator ' + width + ' to online management');
      await screenshot(adminFrame, 'administrator-' + width + '-online-management');
      await tabJourney(adminFrame, 'online-tab-local', baseline, 'administrator ' + width + ' to workbench');
      await tabJourney(adminFrame, '', baseline, 'administrator ' + width + ' rapid destination changes', true);
      await taskDialog(adminFrame, 'pilot-create-local', 'pilot-local-editor', 'administrator ' + width + ' local creation');
      await taskDialog(adminFrame, 'pilot-candidates', 'pilot-candidate-editor', 'administrator ' + width + ' candidate objects');
      await taskDialog(adminFrame, 'online-tab-notifications', 'pilot-messages', 'administrator ' + width + ' messages');
      await screenshot(adminFrame, 'administrator-' + width + '-workbench');
    }
    for (const width of report.widths) {
      await size(observerFrame, width); await settled(observerFrame);
      const subject = await observerFrame.getByTestId('coverage-subject').inputValue(), filter = await observerFrame.getByTestId('coverage-filter').inputValue();
      await observerFrame.locator('[data-testid^="coverage-cell-"]').first().click(); await observerFrame.getByTestId('coverage-back').waitFor();
      check('observer review ' + width + ': replaced indicator button leaves no press copy', await noCopies(observerFrame));
      await observerFrame.getByTestId('coverage-back').click(); await observerFrame.getByTestId('coverage-subject').waitFor(); await settled(observerFrame);
      check('observer review ' + width + ': return retains object and range without copied controls', await noCopies(observerFrame) && await observerFrame.getByTestId('coverage-subject').inputValue() === subject && await observerFrame.getByTestId('coverage-filter').inputValue() === filter);
      await screenshot(observerFrame, 'observer-' + width + '-review');
      await observerFrame.getByTestId('coverage-close').click(); await observerFrame.getByTestId('coverage-dialog').waitFor({ state: 'detached' });
      check('observer review ' + width + ': closing removes copies from the original trigger', await noCopies(observerFrame));
      await observerFrame.locator('[data-action="export"]:visible').click(); await observerFrame.locator('[data-pilot-surface="local-settings"]').waitFor();
      check('observer settings ' + width + ': original setting entry leaves no external press copy', await noExternalCopies(observerFrame, 'fusion-dialog'));
      await settled(observerFrame); await screenshot(observerFrame, 'observer-' + width + '-settings');
      await observerFrame.getByTestId('detail-close').click(); await observerFrame.getByTestId('fusion-dialog').waitFor({ state: 'detached' });
      check('observer settings ' + width + ': return removes all copied controls', await noCopies(observerFrame));
      await observerFrame.locator('[data-action="progress"]:visible').click(); await observerFrame.getByTestId('processing-dialog').waitFor();
      check('observer progress ' + width + ': original progress entry leaves no external press copy', await noExternalCopies(observerFrame, 'processing-dialog'));
      await settled(observerFrame); await observerFrame.getByTestId('processing-filter-all').click();
      const record = observerFrame.getByTestId('processing-list').locator('button').first(); await record.waitFor(); await record.click();
      await observerFrame.getByTestId('pilot-local-record-detail').waitFor();
      check('observer progress child ' + width + ': parent is inert and no source-button copy remains outside child', await observerFrame.getByTestId('processing-dialog').evaluate(node => node.inert) && await noExternalCopies(observerFrame, 'pilot-local-record-detail'));
      await settled(observerFrame); await observerFrame.getByTestId('pilot-local-review').click();
      try { await observerFrame.getByTestId('pilot-local-record-review').waitFor({ timeout: 7000 }); }
      catch (error) {
        const diagnostic = await observerFrame.evaluate(() => [...document.querySelectorAll('dialog')].map(node => {
          const rect = node.getBoundingClientRect(); return { testId: node.dataset.testid, classes: node.className, open: node.open, inert: node.inert,
            rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, text: node.textContent?.slice(0, 1600) };
        }));
        await writeFile(resolve(directory, 'observer-' + width + '-vue-review-diagnostic.json'), JSON.stringify(diagnostic, null, 2));
        throw error;
      }
      check('observer Vue review child ' + width + ': inner review opens without external press copy', await noExternalCopies(observerFrame, 'pilot-local-record-detail'));
      await settled(observerFrame);
      check('observer Vue review child ' + width + ': actual Vue review content is visible in the existing detail dialog', await observerFrame.getByTestId('analysis-status').isVisible() && await observerFrame.locator('[data-pilot-surface="local-record-review"]').isVisible() && await observerFrame.getByTestId('fusion-dialog').count() === 0 && await observerFrame.locator('dialog[open]').count() === 2);
      await settled(observerFrame); await observerFrame.getByTestId('return-record').click(); await observerFrame.getByTestId('pilot-local-record-review').waitFor({ state: 'detached' });
      await observerFrame.waitForFunction(()=>document.activeElement?.getAttribute('data-testid')==='pilot-local-review');
      check('observer Vue review child ' + width + ': returning restores the original detail content and focus with no departing controls',await observerFrame.getByTestId('pilot-local-review').isVisible() && await noCopies(observerFrame) && await observerFrame.getByTestId('processing-dialog').evaluate(node=>node.inert)&&await observerFrame.getByTestId('pilot-local-review').evaluate(node=>document.activeElement===node));
      await observerFrame.getByRole('button', { name: '返回学生记录', exact: true }).click(); await observerFrame.getByTestId('pilot-local-record-detail').waitFor({ state: 'detached' });
      await settled(observerFrame);
      check('observer progress child ' + width + ': return restores filter, focus ownership and real row', await observerFrame.getByTestId('processing-filter-all').getAttribute('aria-pressed') === 'true' && await observerFrame.getByTestId('processing-dialog').evaluate(node => !node.inert) && await noCopies(observerFrame) && await record.evaluate(node => !node.classList.contains('press-hidden')));
      await screenshot(observerFrame, 'observer-' + width + '-progress');
      await observerFrame.getByTestId('processing-close').click(); await observerFrame.getByTestId('processing-dialog').waitFor({ state: 'detached' });
      check('observer progress ' + width + ': final return leaves no old press copy', await noCopies(observerFrame));
      await observerFrame.locator('[data-action="coverage"]:visible').click(); await observerFrame.getByTestId('coverage-dialog').waitFor(); await settled(observerFrame);
    }
    await size(adminFrame, 390); await size(observerFrame, 390);
    await adminFrame.page().emulateMedia({ reducedMotion: 'reduce' });
    await tabJourney(adminFrame, '', await boxes(adminFrame), 'administrator reduced motion rapid destinations', true);
    await taskDialog(adminFrame, 'pilot-create-local', 'pilot-local-editor', 'administrator reduced motion local creation');
    check('complete transition checks restore administrator workbench and observer local review',await adminFrame.getByTestId('pilot-create-local').isVisible()&&await observerFrame.getByTestId('coverage-dialog').isVisible()&&await observerFrame.locator('[data-pilot-surface="local-review"]').isVisible());
    check('actual preview has no page script errors', errors.length === 0);
    report.verified = true; return checks;
  } catch (error) { report.failure = error.message; error.message += ' | Evidence: ' + directory; throw error; }
  finally {
    for (const page of pages) { page.off('pageerror', onError); await page.emulateMedia({ reducedMotion: 'no-preference' }).catch(() => {}); }
    await size(adminFrame, 390).catch(() => {}); await size(observerFrame, 390).catch(() => {});
    await writeFile(resolve(directory, 'transition-report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ mode: report.mode, verified: report.verified, checks: checks.length, evidence: directory, screenshots: screenshots.length }));
  }
}
