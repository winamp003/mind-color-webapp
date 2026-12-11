// Rendered-output check for formatting-only changes: open the DEV demo (memory only, synthetic
// data, no Firebase or API) at 1440px and 360px, visit the student, teacher and administrator
// screens, and record #app innerHTML of each. The clock is fixed so demo timestamps repeat.
// External and API requests are blocked and counted. Nothing but synthetic demo HTML is stored.
// Vite allows one dev server per project: stop `npm run dev` and Playwright runs first.
// Usage: node scripts/readability/demo-dom-snapshot.mjs <out.json> [before.json]
// Keep snapshots in output/readability/ (ignored by Git and not cleaned by Playwright).
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [outFile, beforeFile] = process.argv.slice(2);
if (!outFile) {
  console.error('Usage: node scripts/readability/demo-dom-snapshot.mjs <out.json> [before.json]');
  process.exit(2);
}
// The project folder is found from this file, so running from another folder serves the same app.
const root = fileURLToPath(new URL('../..', import.meta.url));
const require = createRequire(join(root, 'package.json'));
const playwright = await import(pathToFileURL(require.resolve('@playwright/test')).href);
const chromium = playwright.chromium ?? playwright.default.chromium;
const PORT = 5177;
const BASE = `http://127.0.0.1:${PORT}`;
const FIXED_TIME = new Date('2026-12-10T00:30:00Z');

const vite = join(root, 'node_modules/vite/bin/vite.js');
const server = spawn(
  process.execPath,
  [vite, '--mode', 'test', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
  { cwd: root, stdio: ['ignore', 'ignore', 'ignore'] },
);

async function waitForServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      if ((await fetch(BASE)).ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error('The Vite dev server did not start on port ' + PORT);
}

const captures = {};
let blocked = 0;

async function capture(page, key) {
  await page.waitForFunction(() => (document.querySelector('#app')?.innerHTML || '').length > 0);
  await page.waitForTimeout(250);
  captures[key] = await page.evaluate(() => document.querySelector('#app')?.innerHTML ?? '');
}

async function startDemo(page, role) {
  const label = { student: '학생으로 시작', teacher: '교사로 시작', admin: '관리자로 시작' }[role];
  await page.goto(`${BASE}/?demo=${role}`);
  await page.getByRole('button', { name: label, exact: true }).click();
  await page.locator('.account-role').waitFor();
}

async function go(page, hash) {
  await page.evaluate(next => (location.hash = next), hash);
  await page.waitForTimeout(150);
}

try {
  await waitForServer();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  for (const width of [1440, 360]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 } });
    await context.clock.setFixedTime(FIXED_TIME);
    const page = await context.newPage();
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      const local = ['127.0.0.1', 'localhost'].includes(url.hostname);
      if (!local || /^\/(?:\.netlify\/functions|api)\//.test(url.pathname)) {
        blocked += 1;
        return route.abort('blockedbyclient');
      }
      return route.continue();
    });
    let pageErrors = 0;
    page.on('pageerror', () => (pageErrors += 1));
    const at = '@' + width;

    await page.goto(`${BASE}/?demo=login`);
    await capture(page, 'login' + at);
    await page.goto(`${BASE}/?demo=student`);
    await capture(page, 'demo-entry' + at);

    await startDemo(page, 'student');
    await capture(page, 'student/home' + at);
    const activities = await page
      .locator('.activity-card[data-activity]')
      .evaluateAll(cards => cards.map(card => card.dataset.activity));
    for (const activity of activities) {
      await go(page, '#/student/home');
      await page.locator(`.activity-card[data-activity="${activity}"]`).first().click();
      await capture(page, `student/activity:${activity}` + at);
    }
    for (const route of ['records', 'sharing', 'settings', 'chat', 'learning', 'home']) {
      await go(page, '#/student/' + route);
      await capture(page, `student/${route}` + at);
    }

    await startDemo(page, 'teacher');
    for (const route of [
      'overview',
      'shared',
      'submissions',
      'feedback',
      'alerts',
      'student',
      'learning',
    ]) {
      await go(page, '#/teacher/' + route);
      await capture(page, `teacher/${route}` + at);
    }

    await startDemo(page, 'admin');
    await capture(page, 'admin/start' + at);
    for (const route of ['users', 'classes', 'research', '']) {
      await go(page, '#/admin' + (route ? '/' + route : ''));
      await capture(page, `admin/${route || 'today'}` + at);
    }
    captures['pageErrors' + at] = String(pageErrors);
    await context.close();
  }
  await browser.close();
} finally {
  server.kill();
}

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify(captures));
const keys = Object.keys(captures);
const chars = keys.reduce((sum, key) => sum + captures[key].length, 0);
const distinct = new Set(
  keys.filter(key => !key.startsWith('pageErrors')).map(key => captures[key]),
).size;
console.log(
  `captured ${keys.length} entries (${distinct} distinct screens, ${chars} chars); blocked requests ${blocked}`,
);
for (const key of keys)
  if (key.startsWith('pageErrors') && captures[key] !== '0')
    console.log('PAGE_ERRORS', key, captures[key]);
if (blocked) process.exitCode = 1;
if (beforeFile) {
  const before = JSON.parse(readFileSync(beforeFile, 'utf8'));
  const changed = keys.filter(key => before[key] !== captures[key]);
  const missing = Object.keys(before).filter(key => !(key in captures));
  console.log(
    `compared ${Object.keys(before).length} entries; different ${changed.length}; missing ${missing.length}`,
  );
  for (const key of changed) console.log('DOM_DIFFERENT', key);
  if (changed.length || missing.length) process.exitCode = 1;
}
