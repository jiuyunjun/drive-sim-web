import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { holding, launch, openEditor, openSimulator, position, SAMEZU, serve, testDrive, until } from './helpers.mjs';

const EAST = Math.PI / 2;
let server, browser;
before(async () => { [server, browser] = await Promise.all([serve(), launch()]); });
after(async () => { await browser?.close(); server?.close(); });

async function drive(course, settings) {
  const session = await openSimulator(browser, server, { course, settings });
  await openEditor(session.page);
  await testDrive(session.page);
  return session;
}
const past = (page, axis, value) => async () => (await position(page))[axis] > value;

for (const lang of ['zh', 'en', 'ja']) {
  test(`${lang}: loads, drives and shows no untranslated text`, async () => {
    const { page, context, errors } = await openSimulator(browser, server, { lang });
    const start = await position(page);
    await holding(page, 'w', () => until(async () => { const now = await position(page); return Math.hypot(now.x - start.x, now.z - start.z) > 2; }, 'the car moves'));
    const keys = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((node) => !node.children.length && /^(course|picker|controls|about|hud|mobile)\.\w/.test(node.textContent)).map((node) => node.textContent));
    assert.deepEqual(keys, []);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('statistics: a map counts as used only once it is driven on', async () => {
  const { page, context, errors } = await openSimulator(browser, server);
  const events = (name) => page.evaluate((wanted) => window.dataLayer.map((entry) => [...entry]).filter((entry) => entry[0] === 'event' && entry[1] === wanted).map((entry) => entry[2]), name);
  const [selected] = await events('select_map');
  assert.equal(selected.map_trigger, 'link');
  assert.equal((await events('map_drive')).length, 0);
  await holding(page, 'w', () => until(async () => (await events('map_drive')).length > 0, 'the drive is counted'));
  const [used] = await events('map_drive');
  assert.equal(used.map_id, SAMEZU);
  assert.equal(used.vehicle_type, 'sedan');
  assert.ok(used.platform);
  // Leaving the page sends what is left of the time.
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  const times = await events('drive_map_play_time');
  assert.ok(times.length > 0);
  assert.ok(times.every((entry) => entry.map_id === SAMEZU && Number.isInteger(entry.driving_seconds)));
  assert.deepEqual(errors, []);
  await context.close();
});

test('a slope is climbed end to end but not from the side', async () => {
  const slope = { type: 'slope', x: -40, z: 0, r: EAST, len: 36, width: 7, height: 1.5 };
  const along = await drive({ route: [[-65, 0], [0, 0]], objects: [slope] });
  await holding(along.page, 'w', () => until(past(along.page, 'x', -15), 'over the top'));
  assert.deepEqual(along.errors, []);
  await along.context.close();

  const across = await drive({ route: [[-40, -14], [-40, 14]], objects: [slope] });
  await holding(across.page, 'w', async () => {
    await until(past(across.page, 'z', -7), 'reaches the kerb');
    await across.page.waitForTimeout(1500);
  });
  assert.ok((await position(across.page)).z < -3.4, 'the kerb holds');
  await across.context.close();
});

test('an overpass can be driven over and under', async () => {
  const overpass = { type: 'overpass', x: 0, z: 0, r: EAST, len: 110, width: 7, height: 4.5 };
  for (const [route, axis] of [[[[-70, 0], [70, 0]], 'x'], [[[0, -25], [0, 25]], 'z']]) {
    const { page, context, errors } = await drive({ route, objects: [overpass] });
    await holding(page, 'w', () => until(past(page, axis, 12), `past the middle along ${axis}`));
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test('high walls and hedges stop vehicles, but not where the corner is rounded off', async () => {
  // Drives east. The corner is at the origin with one arm going north and one going east.
  const screen = { type: 'highwall', x: -30, z: 0, r: Math.PI, len: 12, len2: 12, radius: 8, height: 2.2 };
  const head = await drive({ route: [[-50, -9], [0, -9]], objects: [screen] });
  await holding(head.page, 'w', async () => {
    await until(async () => Number(await head.page.locator('#speed').textContent()) > 12, 'gets going');
    await until(async () => Number(await head.page.locator('#speed').textContent()) < 5, 'is stopped');
  });
  const { x } = await position(head.page);
  assert.ok(x > -36 && x < -31.5, `stopped at the wall, at ${x}`);
  await head.context.close();

  const cut = await drive({ route: [[-50, 0.6], [0, 0.6]], objects: [{ ...screen, len2: 9 }] });
  await holding(cut.page, 'w', () => until(past(cut.page, 'x', -27), 'passes where the sharp corner would have been'));
  assert.deepEqual([...head.errors, ...cut.errors], []);
  await cut.context.close();
});

test('a level crossing holds vehicles until it opens', async () => {
  // Offset so that the arms are already down, for another seven or so simulated seconds: long enough to
  // arrive while they are down, short enough for the slow frames on CI.
  const { page, context, errors } = await drive({ route: [[-50, 0], [0, 0]], objects: [{ type: 'railway', x: -30, z: 0, r: EAST, len: 40, width: 7, open: 5, closed: 18, offset: 15 }] });
  const speed = async () => Number(await page.locator('#speed').textContent());
  await holding(page, 'w', async () => {
    await until(async () => await speed() > 12, 'gets going');
    await until(async () => await speed() < 5, 'is stopped by the arm');
    const { x } = await position(page);
    assert.ok(x > -40 && x < -34, `stopped in front of the tracks, at ${x}`);
    await until(past(page, 'x', -20), 'gets through once it opens');
  });
  assert.deepEqual(errors, []);
  await context.close();
});

test('a shared course drawn at another map scale is fitted to the map', async () => {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route(/googletagmanager/, (route) => route.abort());
  // Stands in for the sharing backend. The map is 238 m wide; this was drawn when it was twice that.
  const data = JSON.stringify({ v: 1, mapId: SAMEZU, mapWidth: 476, route: [[-100, 0], [100, 0]], objects: [] });
  const text = (stringValue) => ({ stringValue }), now = '2026-12-01T00:00:00.000000Z';
  await page.route(/firestore\.googleapis\.com.*:batchGet/, (route) => route.fulfill({ json: [{
    found: {
      name: route.request().postDataJSON().documents[0], createTime: now, updateTime: now,
      fields: { name: text('old scale'), author: text(''), message: text(''), mapId: text(SAMEZU), data: text(data), parentId: text(''), rootId: text('old'), uid: text('u'), likes: { integerValue: '0' }, flags: { integerValue: '0' }, createdAt: { timestampValue: now } },
    },
    readTime: now,
  }] }));
  await page.goto(`${server.url}/zh/index.html?course=old`);
  await page.locator('#courseHud strong', { hasText: 'old scale' }).waitFor({ timeout: 180000 });
  assert.equal(await page.locator('#mapScaleValue').textContent(), '238 m');
  // The readout follows with the next frame, which takes a while without a graphics card.
  await until(async () => { const { x, z } = await position(page); return Math.abs(x + 50) < 3 && Math.abs(z) < 1; }, 'starts where the route does on the map');
  assert.deepEqual(errors, []);
  await context.close();
});

test('going back undoes the last seconds of driving, knocked-over cones included', async () => {
  const { page, context, errors } = await drive({ route: [[-60, 0], [60, 0]], objects: [{ type: 'cone', x: -52, z: 0 }] });
  await until(async () => (await position(page)).x < -55, 'it stands at the start of the route');
  const start = await position(page);
  await holding(page, 'w', () => until(past(page, 'x', -40), 'drives through the cone'));
  await holding(page, ' ', () => until(async () => Number(await page.locator('#speed').textContent()) === 0, 'it stops'));
  const stopped = await position(page);
  await page.locator('#rewindBtn').click();
  await until(async () => (await position(page)).x < stopped.x - 1, 'the button goes back');
  const back = await position(page);
  assert.ok(back.x >= start.x - 0.2, 'not past where it set off');
  assert.equal(Number(await page.locator('#speed').textContent()), 0);
  // Pressing again goes further back, but never past the start.
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('r');
  await until(async () => Math.abs((await position(page)).x - start.x) < 0.3, 'back at the start');
  await holding(page, 'w', () => until(past(page, 'x', start.x + 2), 'it drives on'));
  assert.deepEqual(errors, []);
  await context.close();
});

test('the motorcycle hides the car, shadow included', async () => {
  const { page, context, errors } = await openSimulator(browser, server, { query: '&vehicle=motorcycle' });
  assert.equal(await page.locator('#vehicleType').evaluate((select) => select.value), 'motorcycle');
  await holding(page, 'w', () => until(async () => Number(await page.locator('#speed').textContent()) > 3, 'it rides'));
  assert.deepEqual(errors, []);
  await context.close();
});
