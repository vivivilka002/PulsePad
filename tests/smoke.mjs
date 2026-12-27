// Smoke test: boots the real Electron app in an isolated profile and checks
// that the main views render without console errors.
// Run with: npm test
// Optional env: PULSEPAD_EXE=dist/win-unpacked/PulsePad.exe tests a packaged build,
//                PULSEPAD_KEEP_OPEN=1 leaves the window open for inspection.

import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'pulsepad-smoke-'));

let app;
try {
  const packagedExe = process.env.PULSEPAD_EXE ? path.resolve(ROOT, process.env.PULSEPAD_EXE) : '';
  app = await electron.launch({
    ...(packagedExe ? { executablePath: packagedExe } : { cwd: ROOT }),
    args: packagedExe ? [`--user-data-dir=${profile}`] : ['.', `--user-data-dir=${profile}`],
    env: { ...process.env, PULSEPAD_TEST: '1' },
  });

  const page = await app.firstWindow();
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));

  await page.waitForSelector('#btnAddSound', { timeout: 30000 });
  await page.waitForFunction(() => document.querySelectorAll('.pad').length === 16);

  assert.equal(await page.title(), 'PulsePad');
  assert.equal(await page.getAttribute('html', 'lang'), 'en');

  // Studio view.
  assert.equal((await page.locator('.page-title').first().textContent()).trim(), 'Soundpad');
  assert.equal(await page.locator('.pad').count(), 16);
  assert.equal((await page.locator('#studioCount').textContent()).trim(), '0 sounds');
  assert.match(await page.locator('#onbTitle').textContent(), /Build your own soundpad/);
  assert.equal((await page.locator('#btnSelfHear .self-hear-label').textContent()).trim(), 'Hear yourself');

  // Pad editor: an empty pad opens the editor, which can enable global hotkeys.
  await page.locator('.pad-hit').first().click();
  await page.waitForSelector('#modalLayer:not([hidden]) #peSave');
  assert.match(await page.locator('#peHotkeyScope').innerText(), /Only works inside the PulsePad window/);
  await page.locator('#peHotkeyGlobal').click();
  await page.waitForFunction(() => document.querySelector('#globalStudioLabel')?.textContent.includes('on'));
  assert.equal(await page.locator('#peHotkeyGlobal').evaluate((el) => el.hidden), true);
  assert.match(await page.locator('#peHotkeyScope').innerText(), /global hotkeys are on/);
  await page.locator('#peSave').click();
  await page.waitForSelector('#modalLayer', { state: 'hidden' });

  // Library and Settings views.
  await page.locator('.rail-item[data-view="library"]').click();
  await page.waitForSelector('#view-library.is-active');
  assert.equal((await page.locator('#view-library .page-title').textContent()).trim(), 'Library');

  await page.locator('.rail-item[data-view="settings"]').click();
  await page.waitForSelector('#view-settings.is-active');
  assert.equal(await page.locator('.theme-preset').count(), 10);
  assert.match(await page.locator('#view-settings').textContent(), /Enhanced noise reduction/);
  assert.match(await page.locator('#view-settings').textContent(), /Install cable automatically/);

  // Back to the studio and make sure no runtime errors were logged.
  await page.locator('.rail-item[data-view="studio"]').click();
  await page.waitForSelector('#view-studio.is-active');
  await page.waitForTimeout(500);
  assert.deepEqual(errors, [], `Console errors: ${errors.join(' | ')}`);

  console.log('Smoke test passed: 16 pads, 3 views, no console errors.');
  if (process.env.PULSEPAD_KEEP_OPEN === '1') {
    console.log('PULSEPAD_KEEP_OPEN=1 — close the window manually to finish.');
    await app.waitForEvent('close');
  }
} finally {
  if (app) await app.close().catch(() => {});
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
}
