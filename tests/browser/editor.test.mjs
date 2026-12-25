import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { dragOnMap, editorPoint, launch, openEditor, openSimulator, position, readDraft, serve, testDrive, until } from './helpers.mjs';

const EAST = Math.PI / 2;
let server, browser;
before(async () => { [server, browser] = await Promise.all([serve(), launch()]); });
after(async () => { await browser?.close(); server?.close(); });

const pickTool = (page, name) => page.locator('.toolBtn', { hasText: name }).click();

test('every tool places its object; undo and redo work', async () => {
  const { page, context, errors } = await openSimulator(browser, server);
  await openEditor(page);
  await page.mouse.click(...await editorPoint(page, -60, 0));
  await page.mouse.click(...await editorPoint(page, 60, 0));
  for (const [i, name] of ['路标', '信号灯', '锥桶', '标杆'].entries()) {
    await pickTool(page, name);
    await page.mouse.click(...await editorPoint(page, -45 + i * 22, -20));
  }
  const spans = [['围挡', [-60, 25], [-50, 25]], ['水泥墩', [-40, 25], [-30, 25]], ['高墙', [70, 40], [85, 25]], ['高树篱', [70, 0], [70, 15]], ['一本桥', [-20, 20], [-5, 20]], ['坡道', [5, 25], [35, 25]], ['高架桥', [-50, 42], [40, 42]], ['铁路道口', [-40, -40], [0, -40]], ['行人', [15, -40], [28, -40]]];
  for (const [name, from, to] of spans) {
    await pickTool(page, name);
    await dragOnMap(page, from, to);
  }
  const types = ['sign', 'signal', 'cone', 'pole', 'fence', 'block', 'highwall', 'hedge', 'bridge', 'slope', 'overpass', 'railway', 'pedestrian'];
  assert.deepEqual((await readDraft(page)).objects.map(({ type }) => type), types);
  assert.equal((await readDraft(page)).route.length, 2);
  const [wall, hedge] = (await readDraft(page)).objects.filter(({ type }) => type === 'highwall' || type === 'hedge');
  assert.ok(Math.abs(wall.len - 15) < 1.5 && Math.abs(wall.len2 - 15) < 1.5, 'a diagonal drag makes an L');
  assert.equal(hedge.len2, 0, 'a straight drag stays straight');
  await page.keyboard.press('Control+z');
  assert.equal((await readDraft(page)).objects.length, types.length - 1);
  await page.keyboard.press('Control+y');
  assert.equal((await readDraft(page)).objects.length, types.length);
  await testDrive(page);
  await page.locator('#courseHud').waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test('dragging handles turns a sign and widens a slope', async () => {
  const { page, context } = await openSimulator(browser, server, { course: { objects: [{ type: 'sign', kind: 'stop', x: -30, z: 0, r: EAST }, { type: 'slope', x: 40, z: 0, r: EAST, len: 36, width: 7, height: 1.5 }] } });
  await openEditor(page);
  const [x, y] = await editorPoint(page, -30, 0);
  await page.mouse.click(x, y);
  // The little car stands 62 px on the side the traffic comes from.
  await page.mouse.move(x - 62, y);
  await page.mouse.down();
  await page.mouse.move(x + 62, y, { steps: 8 });
  await page.mouse.up();
  assert.ok(Math.abs(Math.sin((await readDraft(page)).objects[0].r) + 1) < 0.05, 'now faces west-bound traffic');

  await page.mouse.click(...await editorPoint(page, 40, 0));
  await dragOnMap(page, [40, 3.5], [40, 7]);
  assert.ok(Math.abs((await readDraft(page)).objects[1].width - 14) <= 1.5);
  await context.close();
});

test('a test drive starts anywhere and resumes where it stopped', async () => {
  const { page, context } = await openSimulator(browser, server, { course: { route: [[-60, 0], [60, 0]] } });
  await openEditor(page);
  await pickTool(page, '试驾起点');
  await page.mouse.click(...await editorPoint(page, 20, 1));
  await testDrive(page);
  await until(async () => Math.abs((await position(page)).x - 20) < 2, 'starts at the chosen point');
  assert.ok(parseInt(await page.locator('.courseHudBar i').evaluate((bar) => bar.style.width), 10) > 55, 'joins the route there');
  await page.keyboard.down('w');
  await until(async () => (await position(page)).x > 25, 'drives on');
  await page.keyboard.up('w');
  await page.locator('#courseHud .editorBtn', { hasText: '编辑' }).click();
  await testDrive(page);
  await until(async () => (await position(page)).x > 24, 'resumes there');
  await context.close();
});
