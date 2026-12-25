// Sharing end to end, with two visitors, against the emulators.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { SAMEZU, editorPoint, launch, openEditor, openSimulator, serve, until } from '../browser/helpers.mjs';

let server, browser;
before(async () => { [server, browser] = await Promise.all([serve(), launch()]); });
after(async () => { await browser?.close(); server?.close(); });

const dialog = (page) => page.locator('dialog[open]').last();
const tab = (page, name) => dialog(page).locator('.courseTabs button', { hasText: name }).click();

async function publish(page, name) {
  await page.locator('.editorTop .editorBtn', { hasText: '发布' }).click();
  await dialog(page).locator('input').first().fill(name);
  await dialog(page).locator('button[type=submit]').click();
  await page.locator('.courseSuccess').waitFor();
  return new URL(await dialog(page).locator('input[readonly]').inputValue()).searchParams.get('course');
}

test('publish, open the link, like, build on it, read the history, delete', async () => {
  const author = await openSimulator(browser, server, { query: '&emulator', course: { route: [[-60, 0], [20, 5]] } });
  await openEditor(author.page);
  // "$&" is special in String.replace; vow O contains driving keys.
  const id = await publish(author.page, 'vow O $& <b>x</b>');

  const visitor = await openSimulator(browser, server, { query: `&emulator&course=${id}` });
  const { page } = visitor;
  page.on('dialog', (prompt) => prompt.accept());
  await page.locator('#courseHud strong', { hasText: 'vow O $& <b>x</b>' }).waitFor();
  assert.equal(await page.locator('#courseHud strong b').count(), 0, 'names are text, not HTML');
  await page.locator('#courseHud .courseLike').click();
  await page.locator('#courseHud .courseLike', { hasText: '1' }).waitFor();

  await page.locator('#courseHud .editorBtn', { hasText: '改编' }).click();
  await page.locator('.toolBtn', { hasText: '锥桶' }).click();
  await page.mouse.click(...await editorPoint(page, 0, 20));
  await publish(page, '第二版');
  await dialog(page).locator('.courseDialogClose').click();
  await page.locator('.editorTop .editorBtn', { hasText: '用别人的底子' }).click();
  await tab(page, '最新');
  await page.locator('.courseCard', { hasText: '第二版' }).locator('button', { hasText: '修改链' }).click();
  await page.locator('.historyChange', { hasText: '新增 锥桶 ×1' }).waitFor();
  assert.equal(await page.locator('.historyChain li').count(), 2);

  await author.page.locator('dialog[open] button', { hasText: '去看看大家的路线' }).click();
  author.page.on('dialog', (prompt) => prompt.accept());
  await author.page.locator('.courseCard', { hasText: 'vow O' }).locator('.is-danger').click();
  await until(async () => await author.page.locator('.courseCard', { hasText: 'vow O' }).count() === 0, 'the author can delete it');
  assert.deepEqual([...author.errors, ...visitor.errors], []);
  await Promise.all([author.context.close(), visitor.context.close()]);
});

test('test-day stories keep the date, the exam and plain text', async () => {
  const { page, context, errors } = await openSimulator(browser, server, { query: '&emulator&reports=1' });
  await dialog(page).locator('button', { hasText: '我来说两句' }).click();
  const form = page.locator('.reportForm');
  await form.locator('label', { hasText: '考试种类' }).locator('select').selectOption('gaimen');
  await form.locator('input[type=date]').fill('2025-12-24');
  await form.locator('textarea').fill('<img src=x onerror=alert(1)> 考官很严');
  await form.locator('button[type=submit]').click();
  const card = page.locator('.reportCard').first();
  await card.waitFor();
  assert.match(await card.innerText(), /外免切替[\s\S]*考官很严[\s\S]*2025年12月24日考/);
  assert.equal(await card.locator('img').count(), 0);
  assert.equal(await page.locator('dialog[open] .mapPicker').last().innerText().then((text) => text.includes('鲛洲')), true, `filtered to ${SAMEZU}`);
  assert.deepEqual(errors, []);
  await context.close();
});
