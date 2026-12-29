// Shared layout for all three entry points. Existing controls retain their IDs/events.
export function setupDrivingLayout() {
  const copy = {
    zh: { setup: '今天练哪儿？', start: '上车出发', more: '设置和说明', picture: '画质', tuning: '手感与声音', phone: '手机操作与震动', map: '自定义地图与起点', help: '操作指南', about: '关于与常见问题', data: '坐标与导出', reset: '重置', rewind: '快退 3 秒', hint: '点击小地图可展开，拖动和滚轮可调整视野。',
      keyboard: '键盘', gamepad: '手柄', touch: '触屏',
      keys: [[['W', 'A', 'S', 'D'], '驾驶（方向键也可以）'], [['空格'], '刹车'], [['Q', 'E'], '左 / 右转向灯'], [['V'], '切换视角'], [['R'], '快退 3 秒（可连按）'], [['O'], '重置车辆']],
      pad: [[['左摇杆'], '转向'], [['RT', 'LT'], '油门 / 刹车'], [['A'], '倒车'], [['LB', 'RB'], '左 / 右转向灯'], [['Y'], '切换视角'], [['B'], '快退 3 秒'], [['Start'], '重置车辆']],
      taps: [[['左下滑动区'], '左右滑动转向'], [['右下按钮'], '油门、刹车、后退'], [['右侧拨杆'], '上拨左灯，下拨右灯'], [['拖动画面'], '环顾四周'], [['左上图标'], '菜单、切换视角、快退 3 秒、重置']] },
    en: { setup: 'Where to today?', start: 'Get in and go', more: 'Settings & help', picture: 'Picture', tuning: 'Handling & sound', phone: 'Phone controls & vibration', map: 'Custom map & start point', help: 'How to drive', about: 'About & FAQ', data: 'Coordinates & export', reset: 'Reset', rewind: 'Back 3 s', hint: 'Click the mini map to expand. Drag and scroll to explore.',
      keyboard: 'Keyboard', gamepad: 'Gamepad', touch: 'Touch',
      keys: [[['W', 'A', 'S', 'D'], 'Drive (arrow keys work too)'], [['Space'], 'Brake'], [['Q', 'E'], 'Left / right signal'], [['V'], 'Change view'], [['R'], 'Go back 3 seconds (press again for more)'], [['O'], 'Reset vehicle']],
      pad: [[['Left stick'], 'Steer'], [['RT', 'LT'], 'Throttle / brake'], [['A'], 'Reverse'], [['LB', 'RB'], 'Left / right signal'], [['Y'], 'Change view'], [['B'], 'Go back 3 seconds'], [['Start'], 'Reset vehicle']],
      taps: [[['Pad, lower left'], 'Swipe to steer'], [['Buttons, lower right'], 'Throttle, brake, reverse'], [['Lever, right'], 'Up for left signal, down for right'], [['Drag the picture'], 'Look around'], [['Icons, top left'], 'Menu, change view, back 3 seconds, reset']] },
    ja: { setup: '今日はどこを走る？', start: '乗って出発', more: '設定・使い方', picture: '画質', tuning: '操作感とサウンド', phone: 'スマホ操作と振動', map: 'マップの追加・開始位置', help: '操作ガイド', about: '概要・よくある質問', data: '座標と書き出し', reset: 'リセット', rewind: '3秒戻る', hint: 'ミニマップをクリックで拡大。ドラッグとホイールで表示を調整できます。',
      keyboard: 'キーボード', gamepad: 'ゲームパッド', touch: 'タッチ',
      keys: [[['W', 'A', 'S', 'D'], '運転（矢印キーも可）'], [['Space'], 'ブレーキ'], [['Q', 'E'], '左 / 右ウインカー'], [['V'], '視点切替'], [['R'], '3秒戻る（続けて押せます）'], [['O'], '車両をリセット']],
      pad: [[['左スティック'], 'ハンドル'], [['RT', 'LT'], 'アクセル / ブレーキ'], [['A'], '後退'], [['LB', 'RB'], '左 / 右ウインカー'], [['Y'], '視点切替'], [['B'], '3秒戻る'], [['Start'], '車両をリセット']],
      taps: [[['左下のパッド'], 'スワイプで操舵'], [['右下のボタン'], 'アクセル・ブレーキ・後退'], [['右のレバー'], '上で左、下で右ウインカー'], [['画面をドラッグ'], '周りを見る'], [['左上のアイコン'], 'メニュー・視点・3秒戻る・リセット']] },
  }[document.documentElement.lang.slice(0, 2)] || null;
  if (!copy) return;
  const isTouch = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  const byId = id => document.getElementById(id);
  const make = (tag, className, textContent = '') => Object.assign(document.createElement(tag), { className, textContent });
  // The card or toggle a control sits in, as written in the page.
  const field = id => byId(id).closest('.control-field, .control-range, .toggle-card') ?? byId(id);
  const panel = document.querySelector('.panel');
  const section = panel.querySelector('.controlsSection');

  const fold = (title, nodes) => {
    const details = make('details', 'settingsFold');
    const body = make('div', 'settingsFoldBody'); body.append(...nodes.filter(Boolean));
    details.append(make('summary', '', title), body);
    // One section at a time keeps the menu short.
    details.addEventListener('toggle', () => {
      if (details.open) panel.querySelectorAll('.settingsFold[open]').forEach(other => { if (other !== details) other.open = false; });
    });
    return details;
  };
  const guide = (title, rows) => {
    const list = make('dl', 'keyGuide');
    for (const [keys, meaning] of rows) {
      const term = make('dt', ''); term.append(...keys.map(key => make('kbd', '', key)));
      list.append(term, make('dd', '', meaning));
    }
    return [make('h3', '', title), list];
  };

  const hero = panel.querySelector('h1'); hero.classList.add('appBrand');
  panel.querySelector(':scope > p').hidden = true;
  hero.after(make('h2', 'setupTitle', copy.setup));
  panel.querySelector('.tips').hidden = true;

  const actions = make('div', 'driveActions');
  const start = make('button', 'startDriving', copy.start); start.type = 'button';
  start.addEventListener('click', () => {
    byId('uiToggle').click();
    byId('app').focus({ preventScroll: true });
  });
  byId('app').tabIndex = -1;
  actions.append(start, byId('resetBtn'));

  const row = (...nodes) => { const node = make('div', 'actionRow'); node.append(...nodes); return node; };
  const scale = field('mapScale'), width = byId('mapWidth');
  // One card for the map's size: the slider, with the exact number to type beside it.
  const widthLabel = field('mapWidth').querySelector('span');
  scale.querySelector('span').replaceWith(widthLabel);
  byId('mapScaleValue').hidden = true;
  scale.append(width);

  const viewButton = byId('viewBtn');
  const primary = make('div', 'setupMain'); primary.append(field('mapPreset'), field('vehicleType'), field('timeOfDay'));
  const courseEntry = make('div', ''); courseEntry.id = 'courseEntry';
  const help = isTouch
    ? [...guide(copy.touch, copy.taps), ...guide(copy.gamepad, copy.pad)]
    : [...guide(copy.keyboard, copy.keys), ...guide(copy.gamepad, copy.pad), make('p', '', copy.hint)];
  const about = panel.querySelector('.aboutSection');
  // Twenty-seven links are for search engines and the curious; the picker is for driving.
  const courseList = about.querySelector('.courseList'), courseFold = make('details', 'faqItem');
  const courseTitle = courseList.previousElementSibling.previousElementSibling;
  courseFold.append(make('summary', '', courseTitle.textContent));
  courseTitle.replaceWith(courseFold);
  courseFold.append(courseFold.nextElementSibling, courseList);
  const folds = [
    fold(copy.picture, [field('renderQuality')]),
    fold(copy.tuning, [field('maxSpeed'), field('steeringSensitivity'), field('autoCenterSteering'), field('masterVolume'), panel.querySelector('.curveCard')]),
    fold(copy.phone, [field('mobileLinearThrottle'), field('mobileLinearThrottleInvert'), field('hapticEnabled'), byId('hapticHelp'), byId('hapticTest')]),
    fold(copy.map, [row(byId('mapInput').closest('label'), byId('setSpawnBtn')), scale]),
    fold(copy.help, help),
    fold(copy.about, [about]),
    fold(copy.data, [...[...document.querySelector('#hud .status').children].slice(2, 6), panel.querySelector('.panelUtility')]),
  ];
  folds[2].hidden = !isTouch;
  section.replaceChildren(primary);
  // Everything that is not needed to set off sits behind one line.
  const more = make('details', 'moreFold');
  more.append(make('summary', '', copy.more), ...folds);
  section.after(courseEntry, more);
  // Everything scrolls except the start bar, so "Start driving" stays reachable
  // on short phone screens no matter how far the settings folds are opened.
  const scroll = make('div', 'panelScroll');
  scroll.append(...panel.childNodes);
  panel.append(scroll, actions);
  const quick = document.getElementById('collapsedQuickActions');
  // Keep the original cycle button available alongside direct view selection.
  viewButton.className = 'quickViewBtn cycleView'; viewButton.setAttribute('aria-label', viewButton.textContent); quick.append(viewButton);
  const rewind = make('button', 'quickViewBtn quickRewind', copy.rewind); rewind.type = 'button'; rewind.id = 'rewindBtn'; rewind.setAttribute('aria-label', copy.rewind); quick.append(rewind);
  const reset = document.createElement('button'); reset.type = 'button'; reset.className = 'quickViewBtn quickReset'; reset.textContent = copy.reset; reset.setAttribute('aria-label', copy.reset);
  reset.addEventListener('click', () => document.getElementById('resetBtn').click()); quick.append(reset);
  const status = document.querySelector('#hud .status');
  status.children[0].classList.add('speedCard'); status.children[1].classList.add('gearCard');
  document.getElementById('miniMap').removeAttribute('aria-hidden');
  document.getElementById('miniMap').tabIndex = 0;
  document.getElementById('miniMap').setAttribute('role', 'button');
  document.getElementById('miniMap').setAttribute('aria-label', copy.hint);
  document.getElementById('miniMap').addEventListener('keydown', e => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!e.currentTarget.classList.contains('expanded')) e.currentTarget.click(); }
    if (e.key === 'Escape') document.getElementById('miniMapClose').click();
  });
}

// Copy each auxiliary view into a canvas INSIDE its clipping element. The shared
// WebGL renderer is reused; CSS now clips the actual image, including during resize.
export function createInsetRenderer(renderer) {
  const surfaces = new WeakMap();
  return function renderInset(container, scene, camera) {
    const width = container.clientWidth, height = container.clientHeight;
    if (width < 2 || height < 2) return;
    let surface = surfaces.get(container);
    if (!surface) {
      const canvas = document.createElement('canvas'); canvas.className = 'insetCanvas'; canvas.setAttribute('aria-hidden', 'true');
      container.prepend(canvas); surface = { canvas, ctx: canvas.getContext('2d', { alpha: false }) }; surfaces.set(container, surface);
    }
    const ratio = renderer.getPixelRatio();
    const w = Math.min(Math.floor(width * ratio), renderer.domElement.width);
    const h = Math.min(Math.floor(height * ratio), renderer.domElement.height);
    if (surface.canvas.width !== w || surface.canvas.height !== h) { surface.canvas.width = w; surface.canvas.height = h; }
    renderer.setScissorTest(true); renderer.setViewport(0, 0, w / ratio, h / ratio); renderer.setScissor(0, 0, w / ratio, h / ratio);
    renderer.render(scene, camera);
    surface.ctx.drawImage(renderer.domElement, 0, renderer.domElement.height - h, w, h, 0, 0, w, h);
    renderer.setScissorTest(false);
  };
}
