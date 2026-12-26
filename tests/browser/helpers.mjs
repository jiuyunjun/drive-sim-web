// Shared by the browser tests: a static server, a browser and small driving helpers.
//
// CI has no graphics card, so frames take a long time there and the simulated clock runs
// slower than the real one. Tests therefore wait for something to happen (`until`) instead
// of sleeping for a fixed time.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

export const PUBLIC = fileURLToPath(new URL('../../public/', import.meta.url));
export const SAMEZU = '東京都鮫洲運転免許試験場';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.xml': 'application/xml' };

export async function serve() {
  const server = createServer((request, response) => {
    let path = join(PUBLIC, normalize(decodeURIComponent(new URL(request.url, 'http://x').pathname)));
    if (path.startsWith(PUBLIC) && existsSync(path) && statSync(path).isDirectory()) path = join(path, 'index.html');
    if (!path.startsWith(PUBLIC) || !existsSync(path)) { response.writeHead(404).end(); return; }
    response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'content-length': statSync(path).size });
    createReadStream(path).pipe(response);
  });
  await new Promise((resolve) => { server.listen(0, resolve); });
  // A browser that fails to start must not leave the test run waiting for this server.
  server.unref();
  return { url: `http://localhost:${server.address().port}`, close: () => server.close() };
}

const useSoftware = Boolean(process.env.CI || process.env.SOFTWARE_GL);
export async function launch() {
  return chromium.launch({
    // Set CHROMIUM_PATH to reuse a browser instead of `npx playwright install chromium`.
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: useSoftware ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] : ['--enable-gpu', '--ignore-gpu-blocklist'],
  });
}

const PATIENCE = useSoftware ? 180000 : 20000;

// Opens the simulator and waits for the map. `course`: { route, objects } to use as a draft.
export async function openSimulator(browser, server, { lang = 'zh', query = '', isPhone = false, course = null, settings = {} } = {}) {
  const context = await browser.newContext({
    locale: 'zh-CN', serviceWorkers: 'block',
    ...(isPhone ? { viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true } : { viewport: { width: 1000, height: 540 } }),
  });
  const page = await context.newPage();
  page.setDefaultTimeout(PATIENCE);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !/vibrate|ERR_FAILED|status of 404/.test(message.text())) errors.push(message.text()); });
  await page.route(/googletagmanager/, (route) => route.abort());
  await page.addInitScript(([storage]) => {
    for (const [key, value] of Object.entries(storage)) if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
  }, [{
    driveSimFirstRunHintDismissedV1: '1',
    driveSimSettingsV2: JSON.stringify({ uiCollapsed: true, renderQuality: 'low', ...settings }),
    ...(course ? { [`driveSimCourseDraftV1:${SAMEZU}`]: JSON.stringify({ v: 1, mapId: SAMEZU, mapWidth: 238, route: [], objects: [], ...course }) } : {}),
  }]);
  await page.goto(`${server.url}/${lang}/index.html?map=${encodeURIComponent(SAMEZU)}${query}`);
  await page.waitForFunction(() => document.querySelector('#mapPreset')?.options.length > 1 && !document.querySelector('#loadingOverlay').classList.contains('visible') && document.querySelector('#loadingProgressBar').style.width === '100%', null, { polling: 100 });
  return { page, context, errors };
}

export async function position(page) {
  const [x, z] = (await page.locator('#position').textContent()).split(',').map(Number);
  return { x, z };
}

// Polls until `test` is true; the message says what never happened.
export async function until(test, message, limit = PATIENCE) {
  const end = Date.now() + limit;
  while (Date.now() < end) {
    if (await test()) return;
    await new Promise((resolve) => { setTimeout(resolve, 25); });
  }
  throw new Error(`Timed out: ${message}`);
}

export async function holding(page, key, task) {
  await page.keyboard.down(key);
  try { await task(); } finally { await page.keyboard.up(key); }
}

export const openEditor = (page) => page.locator('#collapsedQuickActions .quickViewBtn', { hasText: '画路线' }).click();
export const testDrive = (page) => page.locator('.editorBtn.is-primary', { hasText: '试驾' }).click();
export const readDraft = (page) => page.evaluate((id) => JSON.parse(localStorage.getItem(`driveSimCourseDraftV1:${id}`)), SAMEZU);

// Screen position of a point on the map in the editor as it opens (whole map in view).
export function editorPoint(page, x, z) {
  return page.evaluate(([px, pz]) => {
    const canvas = document.querySelector('.editorCanvas');
    const scale = Math.min(canvas.clientWidth / 238, canvas.clientHeight / (238 * 4665 / 8192)) * 0.94;
    return [canvas.clientWidth / 2 + px * scale, canvas.clientHeight / 2 + pz * scale];
  }, [x, z]);
}

export async function dragOnMap(page, from, to) {
  await page.mouse.move(...await editorPoint(page, ...from));
  await page.mouse.down();
  await page.mouse.move(...await editorPoint(page, ...to), { steps: 6 });
  await page.mouse.up();
}
