// Ties the course pieces to the simulator: opens the editor, drives a course (collisions,
// signals, stop lines, progress), and hosts the publish and community dialogs.
import {
  COURSE_LIMITS, WALL_TYPES,
  advanceRoute, boxesOverlap, circleHitsBox, crossesStopLine, emptyCourse, getRouteStartPose, isCourseEmpty,
  parseCourse, sampleRoute, sanitizeCourse, scaleCourse, signalPhase, stopLinePosition, wallBox,
} from './course-data.js';
import { createCourseObjects } from './course-objects.js';
import { createCourseEditor } from './course-editor.js';
import { getCurrentLocale, t } from './i18n.js';

const DRAFT_PREFIX = 'driveSimCourseDraftV1:';
const AUTHOR_KEY = 'driveSimCourseAuthorV1';
const FAULT_COOLDOWN_S = 1;
const VEHICLE_BOX = {
  sedan: { halfLength: 2.25, halfWidth: 0.9 },
  motorcycle: { halfLength: 1.05, halfWidth: 0.34 },
};

const text = (key, values = {}) => Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, v), t(`course.${key}`));

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== null));
  return node;
}

const button = (className, label, onclick) => el('button', { type: 'button', className, textContent: label, onclick });

function formatTime(seconds) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

// host: what the simulator lends to courses.
//   scene, getMap(), getVehicle(), setVehicle(pose, speed), setStartPose(pose), resetVehicle(),
//   loadMap(id), setMapWidth(width), mapLabel(id), mapIds(), thumbnailUrl(id), pause(), closeMenu(),
//   onFault(), copyText(text), track(name, params), and the elements hudParent, menuParent, quickParent
export function createCourseMode(THREE, mergeGeometries, host) {
  const objects = createCourseObjects(THREE, mergeGeometries);
  host.scene.add(objects.group);

  // The course being driven, its community entry when it came from there, and the run so far.
  let active = null;
  let entry = null;
  let run = null;
  let clock = 0;
  let service = null;
  const loadService = async () => (service ??= await import('./course-service.js'));

  /* ---------- Drafts ---------- */

  function readDraft(mapId) {
    try {
      return parseCourse(localStorage.getItem(DRAFT_PREFIX + mapId));
    } catch {
      return null;
    }
  }

  function saveDraft(course) {
    try {
      if (isCourseEmpty(course)) localStorage.removeItem(DRAFT_PREFIX + course.mapId);
      else localStorage.setItem(DRAFT_PREFIX + course.mapId, JSON.stringify(course));
    } catch (error) {
      console.warn('Failed to save course draft:', error);
    }
  }

  const editor = createCourseEditor(THREE, {
    t,
    onChange: saveDraft,
    onDrive: (course) => { closeEditor(); drive(course); },
    onPublish: (course) => openPublish(course),
    onExit: () => { closeEditor(); stop(); },
  });

  function openEditor(source = null) {
    const map = host.getMap();
    const draft = readDraft(map.id);
    if (source && draft && !isCourseEmpty(draft) && JSON.stringify(draft) !== JSON.stringify(sanitizeCourse(source))
      && !window.confirm(text('editor.replaceDraft'))) return;
    host.pause();
    host.closeMenu();
    objects.group.visible = false;
    hud.hidden = true;
    editor.open(map, source ?? draft ?? emptyCourse(map.id, map.width), map.isBuiltIn);
    if (source) saveDraft(editor.course);
    host.track('course_edit', { map_id: map.id, remix: Boolean(entry) });
  }

  function closeEditor() {
    editor.close();
    objects.group.visible = true;
  }

  /* ---------- Driving a course ---------- */

  function drive(course, sharedEntry = null) {
    active = scaleCourse(course, host.getMap().width);
    entry = sharedEntry;
    objects.build(active);
    host.setStartPose(getRouteStartPose(active));
    host.closeMenu();
    host.resetVehicle();
    restart();
    host.track('course_drive', { map_id: active.mapId, shared: Boolean(entry) });
  }

  function stop() {
    if (!active) return;
    active = null;
    entry = null;
    run = null;
    objects.clear();
    host.setStartPose(null);
    syncHud();
  }

  function restart() {
    if (!active) return;
    objects.standUp();
    objects.setProgress(0);
    run = {
      index: 0, time: 0, started: false, finished: false,
      faults: { hit: 0, cone: 0, red: 0, stop: 0 },
      lastFault: '', noticeUntil: 0, wallAt: -Infinity,
      lines: new Map(),
    };
    syncHud();
  }

  function addFault(kind) {
    if (run.finished) return;
    run.faults[kind] += 1;
    run.lastFault = text(`faults.${kind}`);
    run.noticeUntil = clock + 2.6;
    host.onFault();
  }

  // After the vehicle moved; `before` is its pose from the previous frame.
  function step(dt, before) {
    if (!active || editor.isOpen) return false;
    clock += dt;
    const shadowsMoved = objects.update(clock, dt);
    if (!(dt > 0)) return shadowsMoved;

    let vehicle = host.getVehicle();
    const size = VEHICLE_BOX[vehicle.type];
    const boxAt = (pose) => ({ x: pose.x, z: pose.z, r: pose.heading, ...size });
    const now = boxAt(vehicle), earlier = boxAt(before);

    const blockedBy = (item, box) => (item.object.type in WALL_TYPES
      ? boxesOverlap(box, wallBox(item.object))
      : circleHitsBox(item.object.x, item.object.z, 0.1, box));
    for (const item of objects.entries) {
      if (item.knocked || Math.hypot(item.object.x - now.x, item.object.z - now.z) > 6 + (item.object.len ?? 0) / 2) continue;
      if (item.object.type === 'cone' || item.object.type === 'pole') {
        if (!circleHitsBox(item.object.x, item.object.z, 0.15, now)) continue;
        const sign = Math.sign(vehicle.speed) || 1;
        objects.knock(item, Math.sin(vehicle.heading) * sign, Math.cos(vehicle.heading) * sign, vehicle.speed);
        addFault('cone');
      } else if (blockedBy(item, now) && !blockedBy(item, earlier)) {
        // Already overlapping before this frame means the vehicle was put there: let it out.
        if (clock - run.wallAt > FAULT_COOLDOWN_S && Math.abs(vehicle.speed) > 0.4) addFault('hit');
        run.wallAt = clock;
        host.setVehicle(before, -vehicle.speed * 0.12);
        vehicle = host.getVehicle();
        break;
      }
    }

    const nose = (pose) => ({ x: pose.x + Math.sin(pose.heading) * size.halfLength, z: pose.z + Math.cos(pose.heading) * size.halfLength });
    const noseNow = nose(vehicle);
    for (const { object } of objects.entries) {
      if (object.type !== 'signal' && object.kind !== 'stop') continue;
      const memory = run.lines.get(object) ?? { at: null, stopped: false };
      const at = stopLinePosition(object, noseNow.x, noseNow.z, vehicle.heading);
      if (memory.at && crossesStopLine(memory.at, at)) {
        if (object.type === 'signal') {
          if (signalPhase(object, clock) === 'red') addFault('red');
        } else if (!memory.stopped) addFault('stop');
        memory.stopped = false;
      }
      if (at.inLane && at.along < 0 && at.along > -5 && Math.abs(vehicle.speed) < 0.1) memory.stopped = true;
      if (at.along < -12) memory.stopped = false;
      memory.at = at;
      run.lines.set(object, memory);
    }

    if (!run.started && Math.abs(vehicle.speed) > 0.3) run.started = true;
    if (run.started && !run.finished) run.time += dt;
    const { samples } = objects;
    if (samples.length > 1 && !run.finished) {
      const index = advanceRoute(samples, run.index, vehicle.x, vehicle.z);
      if (index !== run.index) {
        run.index = index;
        objects.setProgress(index);
        if (index >= samples.length - 1) {
          run.finished = true;
          host.track('course_finish', { map_id: active.mapId, value: Math.round(run.time), faults: countFaults() });
        }
      }
    }
    updateHud();
    return shadowsMoved;
  }

  const countFaults = () => Object.values(run.faults).reduce((sum, n) => sum + n, 0);

  /* ---------- HUD ---------- */

  const hudName = el('strong');
  const hudStatus = el('span', { className: 'courseHudStatus' });
  hudStatus.setAttribute('role', 'status');
  const hudNumbers = el('span', { className: 'courseHudNumbers' });
  const hudBar = el('i');
  const hudLike = button('courseLike', '', () => { if (entry) void toggleLike(entry, hudLike); });
  const hudEdit = button('editorBtn', '', () => openEditor(active));
  const hud = el('section', { id: 'courseHud', hidden: true },
    el('div', { className: 'courseHudTop' }, hudName, hudNumbers),
    el('div', { className: 'courseHudBar' }, hudBar),
    hudStatus,
    el('div', { className: 'editorGroup' }, hudLike, hudEdit, button('editorBtn', text('hud.stop'), stop)));
  host.hudParent.append(hud);

  const setText = (node, value) => { if (node.textContent !== value) node.textContent = value; };

  function syncHud() {
    hud.hidden = !active;
    if (!active) return;
    hudName.textContent = entry?.name || text('hud.draft');
    hudEdit.textContent = text(entry && !entry.isMine ? 'hud.remix' : 'hud.edit');
    hudLike.hidden = !entry;
    if (entry) paintLike(hudLike, entry);
    updateHud();
  }

  function updateHud() {
    const { samples } = objects;
    const hasRoute = samples.length > 1;
    const progress = hasRoute ? Math.round(run.index / (samples.length - 1) * 100) : 0;
    setText(hudNumbers, [hasRoute ? `${progress}%` : '', formatTime(run.time), text('hud.faults', { n: countFaults() })].filter(Boolean).join(' · '));
    const width = `${progress}%`;
    if (hudBar.style.width !== width) hudBar.style.width = width;
    hudBar.parentElement.hidden = !hasRoute;
    hud.dataset.state = run.finished ? 'finished' : clock < run.noticeUntil ? 'fault' : '';
    let status = '';
    if (run.finished) status = countFaults() ? text('hud.finished', { time: formatTime(run.time), n: countFaults() }) : text('hud.perfect', { time: formatTime(run.time) });
    else if (clock < run.noticeUntil) status = run.lastFault;
    else if (!run.started) status = entry?.message || text(hasRoute ? 'hud.followRoute' : 'hud.freeDrive');
    setText(hudStatus, status);
  }

  /* ---------- Dialogs ---------- */

  function createDialog(className, heading) {
    const body = el('div', { className: 'courseDialogBody' });
    const dialog = el('dialog', { className: `courseDialog ${className}` });
    const close = button('courseDialogClose', '×', () => dialog.close());
    close.setAttribute('aria-label', text('close'));
    dialog.setAttribute('aria-label', heading);
    dialog.append(el('header', {}, el('h2', { textContent: heading }), close), body);
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
    document.body.append(dialog);
    return { dialog, body };
  }

  const explain = (error) => {
    console.warn('Course sharing failed:', error, error?.cause ?? '');
    return text(`errors.${['offline', 'notReady', 'denied', 'missing'].includes(error?.reason) ? error.reason : 'offline'}`);
  };

  const shareUrl = (id) => {
    const url = new URL(window.location.pathname, window.location.origin);
    url.searchParams.set('course', id);
    return url.href;
  };

  async function copyLink(id, node) {
    const label = node.textContent;
    try {
      await host.copyText(shareUrl(id));
      node.textContent = text('community.copied');
    } catch {
      node.textContent = text('community.copyFailed');
    }
    setTimeout(() => { node.textContent = label; }, 1600);
  }

  let publishUi = null;
  function openPublish(course) {
    publishUi ??= createDialog('is-narrow', text('publish.title'));
    const { dialog, body } = publishUi;
    const field = (key, node, isRequired) => el('label', { className: 'courseField' }, el('span', { textContent: text(`publish.${key}`) + (isRequired ? ' *' : '') }), node);
    const name = el('input', { type: 'text', maxLength: COURSE_LIMITS.name, required: true, placeholder: text('publish.namePlaceholder') });
    const author = el('input', { type: 'text', maxLength: COURSE_LIMITS.author, placeholder: text('publish.authorPlaceholder') });
    try { author.value = localStorage.getItem(AUTHOR_KEY) ?? ''; } catch { /* storage blocked: just start empty */ }
    const message = el('textarea', { maxLength: COURSE_LIMITS.message, rows: 3, placeholder: text('publish.messagePlaceholder') });
    const status = el('p', { className: 'courseStatus' });
    status.setAttribute('role', 'status');
    const submit = el('button', { type: 'submit', className: 'editorBtn is-primary', textContent: text('publish.submit') });
    const form = el('form', { className: 'courseForm' },
      createPreview(course), field('name', name, true), field('author', author), field('message', message),
      el('p', { className: 'courseNote', textContent: text('publish.notice') }), status, submit);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!name.value.trim()) { name.value = ''; name.reportValidity(); return; }
      submit.disabled = true;
      status.textContent = text('publish.sending');
      try {
        const { publishCourse } = await loadService();
        const id = await publishCourse({ name: name.value, author: author.value, message: message.value, course });
        try { localStorage.setItem(AUTHOR_KEY, author.value.trim()); } catch { /* not remembered, nothing lost */ }
        host.track('course_publish', { map_id: course.mapId });
        const link = el('input', { type: 'text', readOnly: true, value: shareUrl(id), onfocus: () => link.select() });
        const copy = button('editorBtn is-primary', text('community.copyLink'), () => copyLink(id, copy));
        body.replaceChildren(el('div', { className: 'courseForm' },
          el('p', { className: 'courseSuccess', textContent: text('publish.done') }), link,
          el('div', { className: 'editorGroup' }, copy, button('editorBtn', text('publish.viewCommunity'), () => { dialog.close(); openCommunity('newest'); }))));
      } catch (error) {
        status.textContent = error?.reason === 'denied' ? text('publish.tooSoon') : explain(error);
        submit.disabled = false;
      }
    });
    body.replaceChildren(form);
    dialog.showModal();
    name.focus();
  }

  // The course drawn over a small picture of its map.
  function createPreview(course) {
    const canvas = el('canvas', { className: 'coursePreview', width: 480, height: 273 });
    const image = new Image();
    const draw = () => {
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#22313b';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (image.naturalWidth) ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(8, 18, 26, 0.25)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const k = canvas.width / course.mapWidth;
      const at = (x, z) => [canvas.width / 2 + x * k, canvas.height / 2 + z * k];
      ctx.lineJoin = ctx.lineCap = 'round';
      for (const [color, width] of [['rgba(4, 24, 18, 0.8)', 7], ['#5fe0b4', 4]]) {
        ctx.beginPath();
        sampleRoute(course.route, Math.max(1, course.mapWidth / 200)).forEach((p) => ctx.lineTo(...at(p.x, p.z)));
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
      }
      const colors = { sign: '#ffffff', signal: '#ff5548', cone: '#ff7a2e', pole: '#ff7a2e' };
      course.objects.forEach((o) => {
        const [x, y] = at(o.x, o.z);
        ctx.beginPath();
        if (o.type in WALL_TYPES) {
          const dx = Math.cos(o.r) * o.len / 2 * k, dy = Math.sin(o.r) * o.len / 2 * k;
          ctx.moveTo(x - dx, y + dy);
          ctx.lineTo(x + dx, y - dy);
          ctx.strokeStyle = '#ffb35c';
          ctx.lineWidth = 3;
          ctx.stroke();
          return;
        }
        ctx.arc(x, y, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = colors[o.type];
        ctx.fill();
      });
    };
    image.onload = draw;
    image.src = host.thumbnailUrl(course.mapId);
    draw();
    return canvas;
  }

  /* ---------- Likes ---------- */

  function paintLike(node, item) {
    const liked = service?.isLiked(item.id) ?? false;
    node.textContent = `${liked ? '♥' : '♡'} ${item.likes}`;
    node.setAttribute('aria-pressed', String(liked));
    node.setAttribute('aria-label', text('community.like', { n: item.likes }));
  }

  async function toggleLike(item, node, onError = () => {}) {
    const { isLiked, setLiked } = await loadService();
    const next = !isLiked(item.id);
    node.disabled = true;
    try {
      const changed = await setLiked(item.id, next);
      if (changed) item.likes += next ? 1 : -1;
    } catch (error) {
      onError(explain(error));
    }
    node.disabled = false;
    paintLike(node, item);
  }

  /* ---------- Community ---------- */

  let communityUi = null;
  function buildCommunity() {
    const { dialog, body } = createDialog('is-wide', text('community.title'));
    const tabs = el('div', { className: 'courseTabs' });
    tabs.setAttribute('role', 'group');
    const tabButtons = ['likes', 'newest', 'mine'].map((sort) => {
      const node = button('editorBtn', text(`community.${sort}`), () => show(sort));
      node.dataset.sort = sort;
      tabs.append(node);
      return node;
    });
    const filter = el('select', { onchange: () => show(state.sort) });
    filter.setAttribute('aria-label', text('community.filter'));
    filter.append(el('option', { value: '', textContent: text('community.allMaps') }),
      ...host.mapIds().map((id) => el('option', { value: id, textContent: host.mapLabel(id) })));
    const list = el('ol', { className: 'courseCards' });
    const status = el('p', { className: 'courseStatus' });
    status.setAttribute('role', 'status');
    const more = button('editorBtn', text('community.more'), () => loadPage());
    body.append(el('div', { className: 'courseFilters' }, tabs, filter), status, list, more);

    const state = { sort: 'likes', next: null, request: 0 };
    const dates = new Intl.DateTimeFormat(getCurrentLocale() === 'zh' ? 'zh-CN' : getCurrentLocale(), { dateStyle: 'medium' });

    function createCard(item, rank) {
      const like = button('courseLike', '', () => void toggleLike(item, like, (message) => { status.textContent = message; }));
      paintLike(like, item);
      const share = button('editorBtn', text('community.copyLink'), () => copyLink(item.id, share));
      const card = el('li', { className: 'courseCard' },
        createPreview(item.course),
        el('div', { className: 'courseCardText' },
          el('strong', { textContent: rank ? `${rank}. ${item.name}` : item.name }),
          el('span', { className: 'courseMeta', textContent: [item.author || text('community.anonymous'), host.mapLabel(item.course.mapId), item.createdAt ? dates.format(item.createdAt) : ''].filter(Boolean).join(' · ') }),
          item.message ? el('p', { textContent: item.message }) : null),
        el('div', { className: 'editorGroup' },
          button('editorBtn is-primary', text('community.drive'), () => { dialog.close(); void driveShared(item); }),
          like, share,
          item.isMine ? button('editorBtn is-danger', text('editor.delete'), async (event) => {
            if (!window.confirm(text('community.confirmDelete', { name: item.name }))) return;
            event.target.disabled = true;
            try {
              await service.deleteCourse(item.id);
              card.remove();
            } catch (error) {
              event.target.disabled = false;
              status.textContent = explain(error);
            }
          }) : null));
      return card;
    }

    async function loadPage() {
      const request = ++state.request;
      more.hidden = true;
      status.textContent = text('community.loading');
      try {
        const { listCourses } = await loadService();
        const page = await listCourses({ sort: state.sort, mapId: filter.value, after: state.next });
        if (request !== state.request) return;
        state.next = page.next;
        const shown = list.childElementCount;
        list.append(...page.entries.map((item, i) => createCard(item, state.sort === 'likes' ? shown + i + 1 : 0)));
        status.textContent = list.childElementCount ? '' : text(state.sort === 'mine' ? 'community.emptyMine' : 'community.empty');
        more.hidden = !page.next;
      } catch (error) {
        if (request !== state.request) return;
        status.textContent = explain(error);
        more.hidden = false;
      }
    }

    function show(sort) {
      state.sort = sort;
      state.next = null;
      tabButtons.forEach((node) => node.setAttribute('aria-pressed', String(node.dataset.sort === sort)));
      filter.hidden = sort === 'mine';
      list.replaceChildren();
      void loadPage();
    }
    return { dialog, show };
  }

  function openCommunity(sort = 'likes') {
    host.pause();
    communityUi ??= buildCommunity();
    if (!communityUi.dialog.open) communityUi.dialog.showModal();
    communityUi.show(sort);
    host.track('course_community_open');
  }

  async function driveShared(item) {
    if (editor.isOpen) closeEditor();
    if (host.getMap().id !== item.course.mapId) await host.loadMap(item.course.mapId);
    if (host.getMap().id !== item.course.mapId) return;
    host.setMapWidth(item.course.mapWidth);
    drive(item.course, item);
  }

  /* ---------- Entry points ---------- */

  host.menuParent.append(
    button('courseEntryBtn', text('entry.edit'), () => openEditor()),
    button('courseEntryBtn', text('entry.community'), () => openCommunity()));
  host.quickParent.append(
    button('quickViewBtn', text('entry.editShort'), () => openEditor(entry ? null : active)),
    button('quickViewBtn', text('entry.communityShort'), () => openCommunity()));

  return {
    editor,
    step,
    restart,
    openEditor,
    openCommunity,
    driveShared,
    get hasCourse() { return Boolean(active); },
    // For ?course=<id>: null when it does not exist or cannot be reached.
    async fetchShared(id) {
      try {
        return await (await loadService()).getCourse(id);
      } catch (error) {
        explain(error);
        return null;
      }
    },
    onMapChanged(mapId) { if (active && active.mapId !== mapId) stop(); },
    onMapResized(width) {
      if (!active || Math.abs(active.mapWidth - width) < 0.01) return;
      active = scaleCourse(active, width);
      objects.build(active);
      host.setStartPose(getRouteStartPose(active));
      restart();
    },
  };
}
