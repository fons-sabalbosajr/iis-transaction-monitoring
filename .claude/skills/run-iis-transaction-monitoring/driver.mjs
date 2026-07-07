#!/usr/bin/env node
// Playwright driver for the EMBR3 IIS Monitoring web app.
//
// Drives the running Vite frontend (which talks to the Express API) in a real
// Chromium instance: signs in via the "Continue as Guest" button (no real
// credentials needed) and screenshots the routes you ask for.
//
// Playwright is NOT a dependency of this skill — it is already installed in
// server/node_modules (server depends on playwright, and the chromium browser
// is in the ms-playwright cache). We resolve it from there via createRequire so
// this script has zero install cost.
//
// Usage (run from the repo root):
//   node .claude/skills/run-iis-transaction-monitoring/driver.mjs smoke
//   node .claude/skills/run-iis-transaction-monitoring/driver.mjs shot /login /dashboard-public
//   node .claude/skills/run-iis-transaction-monitoring/driver.mjs guest /dashboard
//
// Env overrides:
//   BASE_URL   frontend origin        (default http://10.14.77.183:5173)
//   SHOT_DIR   screenshot output dir  (default <os-temp>/iis-driver-shots)
//   HEADED=1   show the browser window (default headless)

import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..', '..', '..');

// Resolve playwright from server/node_modules (its main entry is CommonJS).
const requireFromServer = createRequire(join(repoRoot, 'server', 'package.json'));
const { chromium } = requireFromServer('playwright');

const BASE_URL = (process.env.BASE_URL || 'http://10.14.77.183:5173').replace(/\/$/, '');
const SHOT_DIR = process.env.SHOT_DIR || join(tmpdir(), 'iis-driver-shots');
const HEADED = process.env.HEADED === '1';

mkdirSync(SHOT_DIR, { recursive: true });

const slug = (s) => s.replace(/^\/+/, '').replace(/[^\w.-]+/g, '_') || 'root';

async function shot(page, route, label) {
  const name = `${String(label).padStart(2, '0')}-${slug(route)}.png`;
  const path = join(SHOT_DIR, name);
  // animations:'disabled' freezes framer-motion so fullPage capture can't hang
  // waiting for an entrance animation that never settles (the /login page does
  // this). Fall back to a viewport-only shot if fullPage still times out.
  try {
    await page.screenshot({ path, fullPage: true, animations: 'disabled', timeout: 15000 });
  } catch {
    await page.screenshot({ path, animations: 'disabled', timeout: 15000 });
  }
  console.log(`  screenshot -> ${path}`);
  return path;
}

async function goto(page, route) {
  const url = route.startsWith('http') ? route : `${BASE_URL}${route.startsWith('/') ? '' : '/'}${route}`;
  console.log(`  goto ${url}`);
  await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 }).catch(async () => {
    // networkidle can hang on apps with polling; fall back to domcontentloaded.
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  });
  await page.waitForTimeout(1500); // let React/AntD paint
}

async function guestLogin(page) {
  console.log('guest login...');
  await goto(page, '/login');
  const btn = page.getByRole('button', { name: /continue as guest/i });
  await btn.waitFor({ state: 'visible', timeout: 15000 });
  await btn.click();
  // Guest login POSTs /auth/guest, sets an httpOnly cookie, then routes to /dashboard.
  await page.waitForURL(/\/dashboard/, { timeout: 20000 }).catch(() => {
    console.log('  (no /dashboard redirect — continuing anyway)');
  });
  await page.waitForTimeout(2000);
  console.log(`  landed on ${page.url()}`);
}

async function main() {
  const [cmd = 'smoke', ...rest] = process.argv.slice(2);
  console.log(`driver: cmd=${cmd} base=${BASE_URL} shots=${SHOT_DIR} headed=${HEADED}`);

  const browser = await chromium.launch({ headless: !HEADED });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`  [pageerror] ${e.message}`));

  let i = 1;
  try {
    if (cmd === 'smoke') {
      // No-auth public dashboard, then guest-authenticated app.
      await goto(page, '/dashboard-public');
      await shot(page, '/dashboard-public', i++);
      await goto(page, '/login');
      await shot(page, '/login', i++);
      await guestLogin(page);
      await shot(page, page.url().replace(BASE_URL, '') || '/dashboard', i++);
    } else if (cmd === 'guest') {
      await guestLogin(page);
      for (const route of rest.length ? rest : ['/dashboard']) {
        await goto(page, route);
        await shot(page, route, i++);
      }
    } else if (cmd === 'shot') {
      for (const route of rest.length ? rest : ['/dashboard-public']) {
        await goto(page, route);
        await shot(page, route, i++);
      }
    } else {
      console.error(`unknown command: ${cmd} (use: smoke | guest | shot)`);
      process.exitCode = 2;
    }
    console.log('OK');
  } catch (err) {
    console.error('DRIVER FAILED:', err.message);
    await shot(page, 'error', 99).catch(() => {});
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main();
