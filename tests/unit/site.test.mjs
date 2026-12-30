// The static site as search engines and the service worker see it.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const PUBLIC = fileURLToPath(new URL('../../public/', import.meta.url));
const SITE = 'https://drive.lazydoglab.com/';
const read = (path) => readFileSync(PUBLIC + path, 'utf8');
const toFile = (url) => { const path = decodeURIComponent(url.replace(SITE, '').split(/[?#]/)[0]); return path === '' || path.endsWith('/') ? `${path}index.html` : path; };

test('every page in the sitemap is complete and consistent', () => {
  const urls = [...read('sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map(([, url]) => url);
  assert.ok(urls.length > 80);
  const seen = new Set();
  for (const url of urls) {
    const html = read(toFile(url));
    assert.equal(html.match(/rel="canonical" href="(.*?)"/)[1], url);
    const alternates = [...html.matchAll(/hreflang="[\w-]+" href="(https.*?)"/g)].map(([, href]) => href);
    assert.equal(alternates.length, 4, url);
    for (const href of alternates) assert.ok(existsSync(PUBLIC + toFile(href)), href);
    for (const [, json] of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(json);
    // Search results show the front page's icon; browsers show each page's own.
    const icons = [...html.matchAll(/rel="(?:icon|apple-touch-icon)"[^>]*href="\/(.*?)"/g)].map(([, path]) => path);
    assert.equal(icons.length, 3, url);
    for (const path of icons) assert.ok(existsSync(PUBLIC + path), path);
    assert.equal(html.match(/<h1/g).length, 1, url);
    for (const text of [html.match(/<title>(.*?)</)[1], html.match(/name="description" content="(.*?)"/)[1]]) {
      assert.ok(!seen.has(text), `used twice: ${text}`);
      seen.add(text);
    }
    if (!url.includes('/courses/')) continue;
    for (const [, path] of html.matchAll(/(?:href|src)="\/([^"]*)"/g)) assert.ok(existsSync(PUBLIC + toFile(SITE + path)), `${url} links to /${path}`);
  }
});

test('what search engines read first is in the page itself, in its own language', () => {
  for (const [lang, word] of [['ja', /シミュレーター/], ['zh', /模拟/], ['en', /Simulator/]]) assert.match(read(`${lang}/index.html`).match(/<h1[^>]*>(.*?)<\/h1>/)[1], word);
  const front = read('index.html');
  for (const word of ['外免切替', '試験場', '免許センター', '運転シミュレーター']) assert.ok(front.slice(front.indexOf('<body>')).includes(word), word);
});

test('the front page stays Japanese in an English browser, which is what search engines use', () => {
  const front = read('index.html');
  assert.ok(!/document\.title\s*=|documentElement\.lang\s*=/.test(front));
});

test('every page moves visitors from the former addresses', () => {
  const urls = [...read('sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map(([, url]) => url);
  for (const url of urls) assert.ok(read(toFile(url)).includes("location.replace('https://drive.lazydoglab.com'"), url);
});

test('the service worker caches every script and style, and nothing that is gone', () => {
  const list = [...read('sw.js').split('];')[0].matchAll(/'\/([^']+)'/g)].map(([, path]) => path);
  for (const path of list) assert.ok(existsSync(PUBLIC + path), path);
  // pages.css belongs to the course pages, which do not use the worker's shell.
  const assets = readdirSync(`${PUBLIC}assets`).filter((name) => /\.(js|css)$/.test(name) && name !== 'pages.css');
  assert.deepEqual(assets.filter((name) => !list.includes(`assets/${name}`)), []);
});

test('the three languages have the same texts', () => {
  const source = read('assets/i18n.js');
  const keysOf = (locale) => {
    const start = source.search(new RegExp(`^  ${locale}: \\{`, 'm')), end = source.indexOf('\n  }', start);
    // The first match is the locale's own name.
    return [...source.slice(start, end).matchAll(/^ +(\w+): ['{"]/gm)].map(([, key]) => key).slice(1);
  };
  assert.ok(keysOf('zh').length > 250);
  assert.deepEqual(keysOf('en'), keysOf('zh'));
  assert.deepEqual(keysOf('ja'), keysOf('zh'));
});
