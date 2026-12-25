// Generates the indexable course pages and the sitemap:
//   public/{ja,en,zh}/courses/index.html, public/{ja,en,zh}/courses/<slug>/index.html, public/sitemap.xml
// Course names come from the course lists in public/{lang}/index.html, sizes from the map JSON.
// Run `node scripts/build-course-pages.mjs` after adding a map (add its slug below first).
//
// With --community it also writes in what visitors have shared, so search engines can read
// it. The deploy workflow does that daily; those pages are not meant to be committed.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const SITE = 'https://drive.lazydoglab.com';
const PUBLIC = new URL('../public/', import.meta.url);
const LANGS = ['ja', 'en', 'zh'];
const HTML_LANG = { ja: 'ja', en: 'en', zh: 'zh-CN' };
const LANG_NAMES = { ja: '日本語', en: 'English', zh: '中文' };

// map id: [slug, region]. Slugs are public URLs: do not change them once deployed.
const COURSES = {
  神奈川県免許センター四輪: ['kanagawa-car', 'kanto'],
  神奈川県免許センターバイク: ['kanagawa-motorcycle', 'kanto'],
  三重県運転免許センター: ['mie', 'chubu'],
  京都ニュードライバー: ['kyoto-new-driver', 'kansai'],
  東京府中運転免許試験場: ['fuchu', 'kanto'],
  東京都鮫洲運転免許試験場: ['samezu', 'kanto'],
  大阪門真運転免許試験場: ['kadoma', 'kansai'],
  沖縄運転免許試験場: ['okinawa', 'kyushu'],
  札幌運転免許センター: ['sapporo', 'north'],
  岐阜市三田洞: ['gifu-mitahora', 'chubu'],
  埼玉県警察運転免許センター: ['saitama', 'kanto'],
  千葉幕張免許センター四輪: ['makuhari-car', 'kanto'],
  千葉幕張免許センター二輪: ['makuhari-motorcycle', 'kanto'],
  広島県免許センター: ['hiroshima', 'west'],
  香川県高松市免許センター: ['takamatsu', 'west'],
  徳島県免許センター: ['tokushima', 'west'],
  大阪光明池運転免許試験場: ['komyoike', 'kansai'],
  福岡県自動車運転免許試験場: ['fukuoka', 'kyushu'],
  岐阜県長良川自動車運転免許試験場: ['gifu-nagaragawa', 'chubu'],
  京都府自動車運転免許試験場: ['kyoto', 'kansai'],
  宮城県警察運転免許センター: ['miyagi', 'north'],
  愛知県名古屋市平針運転免許試験場: ['hirabari', 'chubu'],
  長崎県大村市運転免許試験場: ['nagasaki-omura', 'kyushu'],
  鹿児島県運転免許試験場: ['kagoshima', 'kyushu'],
  福岡県筑豊自動車運転免許試験場: ['chikuho', 'kyushu'],
  静岡県はいなん自動車学校: ['shizuoka-hainan', 'chubu'],
  新潟県運転免許センター長岡支所: ['nagaoka', 'chubu'],
};
const REGIONS = ['north', 'kanto', 'chubu', 'kansai', 'west', 'kyushu'];

const COPY = {
  ja: {
    brand: '免許コース練習 3Dシミュレーター',
    home: 'シミュレーター', courses: 'コース一覧',
    regions: { north: '北海道・東北', kanto: '関東', chubu: '中部', kansai: '近畿', west: '中国・四国', kyushu: '九州・沖縄' },
    title: (c) => `${c.name}のコースを3Dで練習｜外免切替・技能試験対策（無料）`,
    description: (c) => `${c.name}のコースをブラウザで走れる無料の3D運転シミュレーター。外免切替の技能確認や一発試験の前に、曲がる位置と進路変更を覚えられます。${c.isBike ? 'バイク' : '四輪・バイク'}対応、時間制限・インストールなし。`,
    heading: (c) => `${c.name}のコースを3Dで練習`,
    lead: (c) => `上空から見た${c.name}のコースを地面に再現し、運転席や車の後方からの視点で走れます。外免切替（外国免許の切り替え）の技能確認、仮免・本免の技能試験、教習の復習に。会員登録もインストールも時間制限もなく、スマホでもPCでも無料です。`,
    drive: 'このコースを運転する', driveBike: 'バイクで走る',
    alt: (c) => `${c.name}のコースを上空から見た図`,
    facts: 'コースデータ', width: '収録範囲（横）', depth: '収録範囲（縦）', vehicles: '車種', vehicleList: 'セダン・バイク', views: '視点', viewList: '追従・車内（ミラー付き）・自由視点',
    about: (n) => `約 ${n} m`,
    guideTitle: 'おすすめの練習手順',
    guide: [
      ['コース全体をつかむ', '「自由」視点とミニマップで、外周路、交差点、S字・クランクの位置関係を確認します。'],
      ['低速で走ってみる', '車内視点に切り替え、ウインカー（Q / E）とミラーを使いながら、進路変更と右左折の位置を覚えます。'],
      ['自分の課題をコースにする', '「コース作成」でルートを描き、一時停止の標識、信号機、コーンを置くと、苦手な場所を何度でも走れます。ほかの人のコースをもとに作り変えることもできます。'],
    ],
    communityTitle: 'みんなのコース',
    community: '作ったコースには名前とメッセージを付けて公開できます。ほかの人のコースを走り、「いいね」を送ることもできます。',
    reportsTitle: '受験した人のホンネ', reportsEmpty: 'この試験場の投稿はまだありません。受験した方は、当たったコースや当日の様子を教えてください。', reportsCta: '投稿を読む・書く',
    exams: { gaimen: '外免切替', provisional: '仮免技能試験', full: '本免技能試験（一発）', motorcycle: '二輪技能試験', school: '教習所の検定', other: 'その他' },
    results: { pass: '合格', fail: '不合格' }, anonymous: '匿名',
    relatedTitle: (r) => `${r}のほかのコース`,
    note: '本サイトは個人が運営する非公式の練習ツールで、試験場・警察とは関係ありません。画像の撮影後にコースが変更されている場合があります。受験の際は、必ず現地の案内と最新の公式情報に従ってください。',
    indexTitle: (n) => `運転免許試験場・免許センターのコース一覧（全${n}か所）｜3Dで無料練習`,
    indexDescription: (n) => `鮫洲・府中・門真・平針など、全国${n}か所の運転免許試験場・免許センター・教習所のコースを一覧で紹介。気になるコースを選ぶと、ブラウザの3Dシミュレーターですぐに運転できます。`,
    indexHeading: '試験場・免許センターのコース一覧',
    indexLead: (n) => `収録している${n}か所のコースを地域別にまとめました。どのコースも無料で、インストールなしで走れます。`,
  },
  en: {
    brand: 'Japan Driving Test Course Simulator',
    home: 'Simulator', courses: 'All courses',
    regions: { north: 'Hokkaido & Tohoku', kanto: 'Kanto', chubu: 'Chubu', kansai: 'Kansai', west: 'Chugoku & Shikoku', kyushu: 'Kyushu & Okinawa' },
    title: (c) => `${c.name} Course: Free 3D Gaimen Kirikae Practice`,
    description: (c) => `Drive the ${c.name} (${c.ja}) course in a free 3D browser simulator. Learn the turns before your gaimen kirikae (license conversion) or practical test. ${c.isBike ? 'Motorcycle' : 'Car and motorcycle'}, no time limit, no install.`,
    heading: (c) => `Practise the ${c.name} course in 3D`,
    lead: (c) => `The course at ${c.name} (${c.ja}), laid out from an aerial view so you can drive it from behind the car or from the driver's seat. Use it to prepare for the practical part of gaimen kirikae (外免切替, foreign license conversion) or a regular Japanese driving test. Free on phone and PC, with no time limit, nothing to install and no account.`,
    drive: 'Drive this course', driveBike: 'Ride it by motorcycle',
    alt: (c) => `Aerial view of the ${c.name} course`,
    facts: 'Course data', width: 'Area covered (width)', depth: 'Area covered (depth)', vehicles: 'Vehicles', vehicleList: 'Sedan and motorcycle', views: 'Views', viewList: 'Chase, cockpit with mirrors, free camera',
    about: (n) => `about ${n} m`,
    guideTitle: 'How to practise',
    guide: [
      ['Get the overall layout', 'Use the free camera and the mini map to see how the outer loop, junctions, S-bend and crank connect.'],
      ['Drive it slowly', 'Switch to the cockpit view and use the signals (Q / E) and mirrors. Memorise where to change lanes and where to turn.'],
      ['Turn your weak points into a course', 'Open the course editor, draw a route and place stop signs, signals and cones, then repeat the parts you find hard. You can also build on a course someone else has shared.'],
    ],
    communityTitle: 'Community courses',
    community: 'Give your course a name and a message and publish it. You can also drive courses made by others and like the ones that help.',
    reportsTitle: 'From people who took the test here', reportsEmpty: 'No stories about this test center yet. If you have taken the test here, tell others which route you were given and how it went.', reportsCta: 'Read or share test-day stories',
    exams: { gaimen: 'License conversion (gaimen kirikae)', provisional: 'Provisional license test', full: 'Full license test (direct)', motorcycle: 'Motorcycle test', school: 'Driving school test', other: 'Other' },
    results: { pass: 'Passed', fail: 'Not this time' }, anonymous: 'Anonymous',
    relatedTitle: (r) => `More courses in ${r}`,
    note: 'This is an unofficial practice tool run by an individual, not affiliated with any test center or the police. The course may have changed since the image was taken. On test day, always follow the instructions on site and the latest official information.',
    indexTitle: (n) => `${n} Japanese Driving Test Center Courses in 3D, Free`,
    indexDescription: (n) => `Browse ${n} Japanese driving test centers, license centers and driving schools, including Samezu, Fuchu, Kadoma and Hirabari. Pick a course and drive it in a free 3D browser simulator.`,
    indexHeading: 'Japanese driving test center courses',
    indexLead: (n) => `All ${n} courses in the simulator, by region. Every one is free to drive in your browser.`,
  },
  zh: {
    brand: '日本驾照考场 3D 模拟练习',
    home: '模拟器', courses: '全部考场路线',
    regions: { north: '北海道・东北', kanto: '关东', chubu: '中部', kansai: '近畿', west: '中国・四国地区', kyushu: '九州・冲绳' },
    title: (c) => `${c.name}路线 3D 练习｜外免切替路考（免费不限时）`,
    description: (c) => `在浏览器里免费驾驶${c.name}（${c.ja}）的考试路线。外免切替（外国驾照换日本驾照）路考或技能考试之前，先记住转弯和变道位置。支持${c.isBike ? '摩托车' : '轿车和摩托车'}，不限时，无需安装。`,
    heading: (c) => `用 3D 练习${c.name}路线`,
    lead: (c) => `按俯视图还原${c.name}（${c.ja}）的场地，可以从车后或驾驶座视角行驶。适合准备外免切替的技能确认（路考）、仮免和本免技能考试。手机和电脑都能玩，免费、不限时，无需注册和安装。`,
    drive: '驾驶这条路线', driveBike: '骑摩托车练习',
    alt: (c) => `${c.name}场地俯视图`,
    facts: '场地数据', width: '收录范围（横向）', depth: '收录范围（纵向）', vehicles: '车型', vehicleList: '轿车、摩托车', views: '视角', viewList: '跟车、车内（带后视镜）、自由视角',
    about: (n) => `约 ${n} 米`,
    guideTitle: '建议的练习步骤',
    guide: [
      ['先看清整体布局', '用“自由”视角和小地图，确认外圈、路口、S 弯和直角弯之间的位置关系。'],
      ['低速走一遍', '切换到车内视角，配合转向灯（Q / E）和后视镜，记住变道和转弯的位置。'],
      ['把薄弱环节做成路线', '打开“画路线”，画出行驶路线，放上停止标志、信号灯和锥桶，反复练不熟的地方；也可以在别人的路线上接着改。'],
    ],
    communityTitle: '大家的路线',
    community: '做好的路线可以命名、写上留言并发布，也可以驾驶别人的路线，给喜欢的路线点赞。',
    reportsTitle: '考过的人怎么说', reportsEmpty: '这个考场还没有人留言。如果你在这里考过，来说说抽到哪条路线、现场怎么样吧。', reportsCta: '看考后吐槽 / 我来说两句',
    exams: { gaimen: '外免切替', provisional: '仮免技能考试', full: '本免技能考试（一发）', motorcycle: '摩托车技能考试', school: '驾校检定', other: '其他' },
    results: { pass: '合格', fail: '没过' }, anonymous: '匿名',
    relatedTitle: (r) => `${r}的其他考场`,
    note: '本站是个人运营的非官方练习工具，与各考场及警方无关。图片拍摄之后场地可能已有调整，考试当天请以现场指示和最新官方信息为准。',
    indexTitle: (n) => `日本驾照考场路线大全（${n} 个考场）｜3D 免费练习`,
    indexDescription: (n) => `汇总鲛洲、府中、门真、平针等 ${n} 个日本驾照考试场、驾照中心和驾校的场地路线，选一个即可在浏览器里用 3D 模拟器直接驾驶。`,
    indexHeading: '日本驾照考场路线大全',
    indexLead: (n) => `模拟器收录的全部 ${n} 条路线，按地区整理。每一条都可以免费在浏览器里驾驶。`,
  },
};

const escape = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const json = (value) => JSON.stringify(value).replace(/</g, '\\u003c');
const read = (path) => readFileSync(new URL(path, PUBLIC), 'utf8');

// Keep the working tree's line endings stable: only write when the content really changed.
function write(path, content) {
  const url = new URL(path, PUBLIC);
  mkdirSync(new URL('.', url), { recursive: true });
  let current = null;
  try { current = readFileSync(url, 'utf8').replace(/\r\n/g, '\n'); } catch { /* new file */ }
  if (current !== content) writeFileSync(url, content, 'utf8');
}

function readNames(lang) {
  const names = new Map();
  for (const [, query, label] of read(`${lang}/index.html`).matchAll(/<li><a href="\?map=([^"]+)">([^<]+)/g)) {
    names.set(decodeURIComponent(query), label.trim().replace(/&amp;/g, '&'));
  }
  return names;
}

const mapIds = JSON.parse(read('assets/maps/index.json')).maps;
const names = Object.fromEntries(LANGS.map((lang) => [lang, readNames(lang)]));
const courses = mapIds.map((id) => {
  if (!COURSES[id]) throw new Error(`Add a slug for "${id}" to scripts/build-course-pages.mjs`);
  const config = JSON.parse(read(`assets/maps/${encodeURIComponent(id)}.json`));
  const [slug, region] = COURSES[id];
  for (const lang of LANGS) if (!names[lang].has(id)) throw new Error(`"${id}" is missing from the course list in public/${lang}/index.html`);
  return {
    id, slug, region,
    isBike: slug.endsWith('-motorcycle'),
    width: config.mapWidth,
    // Every built-in map image is 8192 x 4665.
    depth: Math.round(config.mapWidth * 4665 / 8192),
    image: `/assets/maps/${encodeURIComponent(id)}.thumb.webp`,
  };
});
if (new Set(courses.map((c) => c.slug)).size !== courses.length) throw new Error('Duplicate slug');

/* ---------- What visitors have shared ---------- */

const HIDE_AT_FLAGS = 3; // as in public/assets/course-service.js
const emulator = process.env.FIRESTORE_EMULATOR_HOST;
const DOCUMENTS = `${emulator ? `http://${emulator}` : 'https://firestore.googleapis.com'}/v1/projects/drive-sim-web/databases/(default)/documents`;

async function query(collection, mapId, order, limit) {
  const response = await fetch(`${DOCUMENTS}:runQuery`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: collection }],
      where: { fieldFilter: { field: { fieldPath: 'mapId' }, op: 'EQUAL', value: { stringValue: mapId } } },
      orderBy: order.map((fieldPath) => ({ field: { fieldPath }, direction: 'DESCENDING' })),
      limit,
    } }),
  });
  if (!response.ok) throw new Error(`${collection}: HTTP ${response.status}`);
  return (await response.json()).filter((row) => row.document).map(({ document }) => ({
    id: document.name.split('/').pop(),
    ...Object.fromEntries(Object.entries(document.fields).map(([key, value]) => [key, value.integerValue !== undefined ? Number(value.integerValue) : Object.values(value)[0]])),
  })).filter((entry) => entry.flags < HIDE_AT_FLAGS);
}

const community = new Map();
if (process.argv.includes('--community')) {
  try {
    await Promise.all(courses.map(async ({ id }) => {
      const [reports, shared] = await Promise.all([query('reports', id, ['createdAt'], 30), query('courses', id, ['likes', 'createdAt'], 8)]);
      community.set(id, { reports, shared });
    }));
  } catch (error) {
    // Deploying yesterday's site without the new posts beats not deploying at all.
    community.clear();
    console.warn('::warning::Community content left out:', error.message);
  }
}

function reportList(copy, reports) {
  return `      <ul class="reports">
${reports.map((report) => `        <li>
          <p class="tags">${[copy.exams[report.exam] ?? copy.exams.other, report.route, copy.results[report.result]].filter(Boolean).map((tag) => `<span>${escape(tag)}</span>`).join('')}</p>
          <p>${escape(report.body).replace(/\n/g, '<br />')}</p>
          <p class="by">${escape(report.author || copy.anonymous)} · <time datetime="${escape(report.createdAt)}">${escape(report.createdAt.slice(0, 10))}</time></p>
        </li>`).join('\n')}
      </ul>
`;
}

const pageUrl = (lang, slug = '') => `/${lang}/courses/${slug ? `${slug}/` : ''}`;
const localize = (course, lang) => ({ ...course, name: names[lang].get(course.id), ja: course.id });
const driveUrl = (lang, course, vehicle = '') => `/${lang}/index.html?map=${encodeURIComponent(course.id)}${vehicle ? `&amp;vehicle=${vehicle}` : ''}`;
const alternates = (slug) => LANGS.map((lang) => [HTML_LANG[lang], SITE + pageUrl(lang, slug)]).concat([['x-default', SITE + pageUrl('ja', slug)]]);

function layout(lang, slug, { title, description, image, breadcrumb, structured, body }) {
  const copy = COPY[lang];
  const url = SITE + pageUrl(lang, slug);
  const crumbs = [[copy.home, `${SITE}/${lang}/index.html`], [copy.courses, SITE + pageUrl(lang)], ...breadcrumb];
  const graph = [
    { '@type': 'BreadcrumbList', itemListElement: crumbs.map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })) },
    ...structured,
  ];
  return `<!DOCTYPE html>
<html lang="${HTML_LANG[lang]}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="theme-color" content="#091118" />
  <title>${escape(title)}</title>
  <meta name="description" content="${escape(description)}" />
  <meta name="robots" content="index,follow,max-image-preview:large" />
  <link rel="canonical" href="${url}" />
${alternates(slug).map(([code, href]) => `  <link rel="alternate" hreflang="${code}" href="${href}" />`).join('\n')}
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Drive Sim Web" />
  <meta property="og:title" content="${escape(title)}" />
  <meta property="og:description" content="${escape(description)}" />
  <meta property="og:url" content="${url}" />
  <meta property="og:image" content="${SITE}${image}" />
  <meta name="twitter:card" content="summary_large_image" />
  <link rel="icon" type="image/png" sizes="192x192" href="/assets/icons/icon-192.png" />
  <link rel="stylesheet" href="/assets/pages.css" />
  <script type="application/ld+json">${json({ '@context': 'https://schema.org', '@graph': graph })}</script>
  <script async src="https://www.googletagmanager.com/gtag/js?id=G-03R8H6QX5F"></script>
  <script>
    window.dataLayer = window.dataLayer || [];
    function gtag(){dataLayer.push(arguments);}
    gtag('js', new Date());
    gtag('config', 'G-03R8H6QX5F');
  </script>
</head>
<body>
  <header class="siteHeader">
    <a class="siteBrand" href="/${lang}/index.html">${escape(copy.brand)}</a>
    <nav>${LANGS.map((other) => (other === lang ? `<span aria-current="page">${LANG_NAMES[other]}</span>` : `<a href="${pageUrl(other, slug)}" hreflang="${HTML_LANG[other]}" lang="${HTML_LANG[other]}">${LANG_NAMES[other]}</a>`)).join('')}</nav>
  </header>
  <main>
    <nav class="crumbs">${crumbs.map(([name, href], i) => (i === crumbs.length - 1 ? `<span aria-current="page">${escape(name)}</span>` : `<a href="${href.replace(SITE, '')}">${escape(name)}</a>`)).join(' › ')}</nav>
${body}
    <p class="note">${escape(copy.note)}</p>
  </main>
</body>
</html>
`;
}

function card(lang, course) {
  const c = localize(course, lang);
  return `        <li><a href="${pageUrl(lang, c.slug)}"><img src="${c.image}" alt="${escape(COPY[lang].alt(c))}" width="1200" height="683" loading="lazy" decoding="async" /><span>${escape(c.name)}</span>${lang === 'ja' ? '' : `<small lang="ja">${escape(c.ja)}</small>`}</a></li>`;
}

for (const lang of LANGS) {
  const copy = COPY[lang];
  const count = courses.length;
  write(`${lang}/courses/index.html`, layout(lang, '', {
    title: copy.indexTitle(count),
    description: copy.indexDescription(count),
    image: '/assets/og-image.jpg',
    breadcrumb: [],
    structured: [{ '@type': 'ItemList', itemListElement: courses.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: names[lang].get(c.id), url: SITE + pageUrl(lang, c.slug) })) }],
    body: `    <h1>${escape(copy.indexHeading)}</h1>
    <p class="lead">${escape(copy.indexLead(count))}</p>
${REGIONS.map((region) => `    <section>
      <h2>${escape(copy.regions[region])}</h2>
      <ul class="cards">
${courses.filter((c) => c.region === region).map((c) => card(lang, c)).join('\n')}
      </ul>
    </section>`).join('\n')}`,
  }));

  for (const course of courses) {
    const c = localize(course, lang);
    const shared = community.get(c.id) ?? { reports: [], shared: [] };
    const related = courses.filter((other) => other.region === c.region && other.slug !== c.slug);
    write(`${lang}/courses/${c.slug}/index.html`, layout(lang, c.slug, {
      title: copy.title(c),
      description: copy.description(c),
      image: c.image,
      breadcrumb: [[c.name, SITE + pageUrl(lang, c.slug)]],
      structured: [{
        '@type': 'WebPage', name: copy.title(c), description: copy.description(c), url: SITE + pageUrl(lang, c.slug), inLanguage: HTML_LANG[lang],
        primaryImageOfPage: { '@type': 'ImageObject', url: SITE + c.image, width: 1200, height: 683 },
        about: { '@type': 'Place', name: c.name, alternateName: c.ja },
      }],
      body: `    <h1>${escape(copy.heading(c))}</h1>
    <p class="lead">${escape(copy.lead(c))}</p>
    <p class="actions">${c.isBike
        ? `<a class="cta" href="${driveUrl(lang, c, 'motorcycle')}">${escape(copy.driveBike)}</a>`
        : `<a class="cta" href="${driveUrl(lang, c, 'sedan')}">${escape(copy.drive)}</a><a class="ghost" href="${driveUrl(lang, c, 'motorcycle')}">${escape(copy.driveBike)}</a>`}</p>
    <img class="hero" src="${c.image}" alt="${escape(copy.alt(c))}" width="1200" height="683" fetchpriority="high" />
    <section>
      <h2>${escape(copy.facts)}</h2>
      <dl class="facts">
        <div><dt>${escape(copy.width)}</dt><dd>${escape(copy.about(c.width))}</dd></div>
        <div><dt>${escape(copy.depth)}</dt><dd>${escape(copy.about(c.depth))}</dd></div>
        <div><dt>${escape(copy.vehicles)}</dt><dd>${escape(copy.vehicleList)}</dd></div>
        <div><dt>${escape(copy.views)}</dt><dd>${escape(copy.viewList)}</dd></div>
      </dl>
    </section>
    <section>
      <h2>${escape(copy.guideTitle)}</h2>
      <ol class="guide">
${copy.guide.map(([title, text]) => `        <li><strong>${escape(title)}</strong><p>${escape(text)}</p></li>`).join('\n')}
      </ol>
    </section>
    <section>
      <h2>${escape(copy.reportsTitle)}</h2>
${shared.reports.length ? reportList(copy, shared.reports) : `      <p>${escape(copy.reportsEmpty)}</p>\n`}      <p class="actions"><a class="ghost" href="${driveUrl(lang, c)}&amp;reports=1">${escape(copy.reportsCta)}</a></p>
    </section>
    <section>
      <h2>${escape(copy.communityTitle)}</h2>
      <p>${escape(copy.community)}</p>
${shared.shared.length ? `      <ul class="shared">
${shared.shared.map((entry) => `        <li><a href="/${lang}/index.html?course=${encodeURIComponent(entry.id)}">${escape(entry.name)}</a> <small>${escape(entry.author || copy.anonymous)} · ♥ ${entry.likes}</small>${entry.message ? `<br />${escape(entry.message)}` : ''}</li>`).join('\n')}
      </ul>\n` : ''}    </section>
    <section>
      <h2>${escape(copy.relatedTitle(copy.regions[c.region]))}</h2>
      <ul class="cards">
${related.map((other) => card(lang, other)).join('\n')}
      </ul>
    </section>`,
    }));
  }
}

/* ---------- Sitemap ---------- */

const entry = (loc, links, image = '') => `  <url>
    <loc>${loc}</loc>
${links.map(([code, href]) => `    <xhtml:link rel="alternate" hreflang="${code}" href="${href}" />`).join('\n')}
${image ? `    <image:image><image:loc>${image}</image:loc></image:image>\n` : ''}  </url>`;
const appLinks = [['en', `${SITE}/en/index.html`], ['ja', `${SITE}/ja/index.html`], ['zh-CN', `${SITE}/zh/index.html`], ['x-default', `${SITE}/`]];
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${[`${SITE}/`, ...appLinks.slice(0, 3).map(([, href]) => href)].map((loc) => entry(loc, appLinks)).join('\n')}
${LANGS.map((lang) => entry(SITE + pageUrl(lang), alternates(''))).join('\n')}
${courses.flatMap((c) => LANGS.map((lang) => entry(SITE + pageUrl(lang, c.slug), alternates(c.slug), SITE + c.image))).join('\n')}
</urlset>
`);
const posts = [...community.values()].reduce((sum, { reports, shared }) => sum + reports.length + shared.length, 0);
console.log(`Wrote ${LANGS.length * (courses.length + 1)} course pages and the sitemap${community.size ? ` with ${posts} community posts` : ''}.`);
