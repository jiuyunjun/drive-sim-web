import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { launch, openSimulator, SAMEZU, serve, until } from './helpers.mjs';

let server, browser;
before(async () => { [server, browser] = await Promise.all([serve(), launch()]); });
after(async () => { await browser?.close(); server?.close(); });

test('maps are found by prefecture and by name', async () => {
  const { page, context, errors } = await openSimulator(browser, server, { settings: { uiCollapsed: false } });
  await page.locator('.mapPicker.is-large').click();
  assert.equal(await page.locator('.mapCard').count(), 29);
  await page.locator('.pickerPlaces button', { hasText: '东京' }).click();
  assert.equal(await page.locator('.mapCard').count(), 2);
  await page.locator('.mapPickerDialog input[type=search]').fill('hirabari');
  await page.keyboard.press('Enter');
  await until(async () => /平針/.test(await page.locator('#mapPreset').evaluate((select) => select.value)), 'the map changes');
  assert.match(await page.locator('.mapPicker.is-large strong').innerText(), /平针/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('without a map in the address the visitor chooses one, and a reload keeps it', async () => {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(180000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route(/googletagmanager/, (route) => route.abort());
  const events = (name) => page.evaluate((wanted) => window.dataLayer.map((entry) => [...entry]).filter((entry) => entry[0] === 'event' && entry[1] === wanted).map((entry) => entry[2]), name);

  await page.goto(`${server.url}/zh/index.html`);
  await page.locator('.mapPickerDialog[open] .mapCard').first().waitFor();
  assert.equal(await page.locator('.mapPickerDialog .courseDialogClose').isVisible(), false);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.mapPickerDialog[open]').count(), 1);
  // Time spent choosing is not time on a map.
  await page.waitForTimeout(1500);
  assert.deepEqual(await events('select_map'), []);

  // Backing out of an upload asks again.
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.pickerExtras button').click()]);
  assert.ok(chooser);
  await page.locator('#mapInput').dispatchEvent('cancel');
  await page.locator('.mapPickerDialog[open]').waitFor();

  await page.locator('.mapCard', { hasText: '鲛洲' }).click();
  await until(async () => (await events('select_map')).length === 1, 'the map is opened');
  const [selected] = await events('select_map');
  assert.equal(selected.map_id, SAMEZU);
  assert.equal(selected.map_trigger, 'start');
  assert.deepEqual(await events('drive_map_play_time'), []);
  await until(() => page.evaluate((id) => JSON.parse(localStorage.getItem('driveSimSettingsV2'))?.selectedMapId === id, SAMEZU), 'the choice is saved');

  await page.reload();
  await until(async () => (await events('select_map')).length === 1, 'the map is opened again');
  assert.equal((await events('select_map'))[0].map_id, SAMEZU);
  assert.equal(await page.locator('.mapPickerDialog[open]').count(), 0);

  // Coming back later asks again.
  await page.goto('about:blank');
  await page.goto(`${server.url}/zh/index.html`);
  await page.locator('.mapPickerDialog[open]').waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test('phone: slim controls while driving, dialogs stay above fullscreen', async () => {
  const { page, context, errors } = await openSimulator(browser, server, { isPhone: true });
  const share = await page.evaluate(() => ['#uiToggle', '.cycleView', '.quickRewind', '.quickReset'].reduce((sum, selector) => {
    const { width, height } = document.querySelector(selector).getBoundingClientRect();
    return sum + width * height;
  }, 0) / (innerWidth * innerHeight));
  assert.ok(share > 0 && share < 0.06, `controls cover ${(share * 100).toFixed(1)}% of the screen`);
  await page.locator('#uiToggle').tap();
  await page.locator('.mapPicker.is-large').tap();
  await until(() => page.evaluate(() => {
    const dialog = document.querySelector('dialog[open]');
    if (!dialog) return false;
    const { left, top, width } = dialog.getBoundingClientRect();
    return dialog.contains(document.elementFromPoint(left + width / 2, top + 30));
  }), 'the dialog is on top');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the enlarged map redraws on every frame while dragged, on phones too', async () => {
  for (const isPhone of [false, true]) {
    const { page, context } = await openSimulator(browser, server, { isPhone });
    await page.locator('#miniMap').click();
    await page.locator('#miniMap.expanded').waitFor();
    // Compares with the page's own frame rate, which on CI is far below 60.
    const ratio = await page.evaluate(() => new Promise((resolve) => {
      const gl = document.getElementById('app').getContext('webgl2'), draw = gl.drawElements.bind(gl);
      let frames = 0, drawn = 0, isDrawn = false;
      gl.drawElements = (...args) => { isDrawn = true; draw(...args); };
      (function count() {
        frames += 1;
        if (isDrawn) drawn += 1;
        isDrawn = false;
        if (frames < 30) requestAnimationFrame(count); else resolve(drawn / frames);
      })();
    }));
    assert.ok(ratio > 0.8, `drew on ${Math.round(ratio * 100)}% of frames (phone: ${isPhone})`);
    await context.close();
  }
});

test('without the sharing backend the dialogs explain themselves', async () => {
  const { page, context } = await openSimulator(browser, server);
  await page.route(/firestore\.googleapis\.com|gstatic\.com\/firebasejs/, (route) => route.abort());
  await page.locator('#collapsedQuickActions .quickViewBtn', { hasText: '考后吐槽' }).click();
  await until(async () => /连接不上|尚未开放/.test(await page.locator('dialog[open] .courseStatus').last().innerText()), 'a message appears');
  await context.close();
});
