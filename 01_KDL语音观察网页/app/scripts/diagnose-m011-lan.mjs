import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const report = { origin: 'http://192.168.1.24:4180', errors: [] };
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  page.on('pageerror', error => report.errors.push(error.message));
  await page.goto(report.origin + '/?scenario=empty');
  await page.waitForFunction(() => document.querySelector('.page-viewport')?.dataset.phase === 'empty');
  report.capability = await page.evaluate(() => ({ secure: isSecureContext, uuid: typeof crypto.randomUUID, randomValues: typeof crypto.getRandomValues }));
  await page.getByTestId('observer-input').fill('虚构观察者'); await page.getByTestId('target-input').fill('虚构蓝3');
  await page.getByTestId('start-button').click(); await page.waitForTimeout(900);
  report.phase = await page.locator('.page-viewport').getAttribute('data-phase');
  report.goDisabled = await page.getByTestId('start-button').isDisabled();
} finally { await browser.close(); }
await mkdir(resolve(appRoot, 'evidence/m011-r3'), { recursive: true });
await writeFile(resolve(appRoot, 'evidence/m011-r3/previous-lan-go-failure.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report));
