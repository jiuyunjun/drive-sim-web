// Everything people share: courses with their edit history, and notes from real test days.
// Dialogs only; storage lives in course-service.js, which is loaded on first use.
import { ACTOR_TYPES, COURSE_LIMITS, RAMP_TYPES, SCREEN_TYPES, WALL_TYPES, diffCourses, sampleRoute, screenPath, screenPoint } from './course-data.js';
import { createMapPicker } from './map-picker.js';
import { getCurrentLocale, t } from './i18n.js';

const AUTHOR_KEY = 'driveSimCourseAuthorV1';
export const EXAM_KINDS = Object.freeze(['gaimen', 'provisional', 'full', 'motorcycle', 'school', 'other']);

export const text = (key, values = {}) => Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, () => v), t(`course.${key}`));

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== null && child !== undefined));
  return node;
}

export const button = (className, label, onclick) => el('button', { type: 'button', className, textContent: label, onclick });

const option = (value, label) => el('option', { value, textContent: label });
const statusLine = () => {
  const node = el('p', { className: 'courseStatus' });
  node.setAttribute('role', 'status');
  return node;
};
const field = (label, node, isRequired = false) => el('label', { className: 'courseField' }, el('span', { textContent: label + (isRequired ? ' *' : '') }), node);

function readAuthor() {
  try { return localStorage.getItem(AUTHOR_KEY) ?? ''; } catch { return ''; }
}
function rememberAuthor(name) {
  try { localStorage.setItem(AUTHOR_KEY, name.trim()); } catch { /* not remembered, nothing lost */ }
}

function createDialog(className, heading) {
  const body = el('div', { className: 'courseDialogBody' });
  const dialog = el('dialog', { className: `courseDialog ${className}` });
  const close = button('courseDialogClose', '×', () => dialog.close());
  close.setAttribute('aria-label', text('close'));
  dialog.setAttribute('aria-label', heading);
  dialog.append(el('header', {}, el('h2', { textContent: heading }), close), body);
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  document.body.append(dialog);
  return { dialog, body, show() { if (!dialog.open) dialog.showModal(); } };
}

// Phones go fullscreen on the first tap. The page then joins the browser's top layer above
// a dialog that tap has just opened and hides it, so put open dialogs back on top.
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) return;
  document.querySelectorAll('dialog[open]').forEach((dialog) => {
    const focused = dialog.contains(document.activeElement) ? document.activeElement : null;
    const body = dialog.querySelector('.courseDialogBody');
    const { scrollTop } = body;
    dialog.close();
    dialog.showModal();
    body.scrollTop = scrollTop;
    focused?.focus({ preventScroll: true });
  });
});

// host: the simulator's helpers (see course-mode.js) plus driveShared(entry), remix(entry),
// currentEntry(), onLikeChanged(), onBaseRemoved(), onPublished(id, name).
export function createCommunity(host) {
  let service = null;
  const loadService = async () => (service ??= await import('./course-service.js'));
  const locale = getCurrentLocale() === 'zh' ? 'zh-CN' : getCurrentLocale();
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });

  const explain = (error) => {
    console.warn('Course sharing failed:', error, error?.cause ?? '');
    return text(`errors.${['offline', 'notReady', 'denied', 'missing'].includes(error?.reason) ? error.reason : 'offline'}`);
  };

  /* ---------- Links ---------- */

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

  /* ---------- Likes and flags, the same for courses and reports ---------- */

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
      if (await setLiked(item, next)) item.likes += next ? 1 : -1;
    } catch (error) {
      onError(explain(error));
    }
    node.disabled = false;
    paintLike(node, item);
    host.onLikeChanged();
  }

  const likeButton = (item, status) => {
    const node = button('courseLike', '', () => void toggleLike(item, node, (message) => { status.textContent = message; }));
    paintLike(node, item);
    return node;
  };

  // Your own entries can be deleted, everyone else's reported.
  function ownerButton(item, name, card, status) {
    const act = async (node, task, done) => {
      node.disabled = true;
      try {
        await task(await loadService());
        done();
      } catch (error) {
        node.disabled = false;
        status.textContent = explain(error);
      }
    };
    if (item.isMine) {
      const node = button('editorBtn is-danger', text('editor.delete'), () => {
        if (window.confirm(text('community.confirmDelete', { name }))) void act(node, (s) => s.deleteEntry(item), () => card.remove());
      });
      return node;
    }
    const node = button('courseFlag', text('community.flag'), () => {
      if (window.confirm(text('community.confirmFlag'))) void act(node, (s) => s.flagEntry(item), () => { node.textContent = text('community.flagged'); });
    });
    return node;
  }

  /* ---------- Course preview: the route over a small picture of its map ---------- */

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
        if (o.type in SCREEN_TYPES) {
          screenPath(o).map((point) => screenPoint(o, point)).forEach((p) => ctx.lineTo(...at(p.x, p.z)));
          ctx.strokeStyle = o.type === 'hedge' ? '#8fc25a' : '#ffb35c';
          ctx.lineWidth = 3;
          ctx.stroke();
          return;
        }
        if (o.type in WALL_TYPES || o.type in RAMP_TYPES || o.type in ACTOR_TYPES) {
          // Walls and tracks run across their heading, ramps and walkers along it.
          const angle = o.type in WALL_TYPES || o.type === 'railway' ? o.r : o.r + Math.PI / 2;
          const dx = Math.cos(angle) * o.len / 2 * k, dy = Math.sin(angle) * o.len / 2 * k;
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

  const credit = (item) => [item.author || text('community.anonymous'), item.createdAt ? dates.format(item.createdAt) : ''].filter(Boolean).join(' · ');

  /* ---------- Publishing a course ---------- */

  let publishUi = null;
  function openPublish(course) {
    publishUi ??= createDialog('is-narrow', text('publish.title'));
    const { dialog, body } = publishUi;
    const name = el('input', { type: 'text', maxLength: COURSE_LIMITS.name, required: true, placeholder: text('publish.namePlaceholder') });
    const author = el('input', { type: 'text', maxLength: COURSE_LIMITS.author, placeholder: text('publish.authorPlaceholder'), value: readAuthor() });
    const message = el('textarea', { maxLength: COURSE_LIMITS.message, rows: 3, placeholder: text(course.base ? 'publish.changePlaceholder' : 'publish.messagePlaceholder') });
    const status = statusLine();
    const submit = el('button', { type: 'submit', className: 'editorBtn is-primary', textContent: text('publish.submit') });
    let { base } = course;
    const baseLine = base ? el('p', { className: 'courseBase' },
      el('span', { textContent: text('publish.basedOn', { name: base.name }) }),
      button('courseFlag', text('publish.detach'), () => {
        base = undefined;
        host.onBaseRemoved();
        baseLine.remove();
      })) : null;
    const form = el('form', { className: 'courseForm' },
      createPreview(course), baseLine,
      field(text('publish.name'), name, true), field(text('publish.author'), author), field(text('publish.message'), message),
      el('p', { className: 'courseNote', textContent: text('publish.notice') }), status, submit);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!name.value.trim()) { name.value = ''; name.reportValidity(); return; }
      submit.disabled = true;
      status.textContent = text('publish.sending');
      try {
        const { publishCourse } = await loadService();
        const id = await publishCourse({ name: name.value, author: author.value, message: message.value, course: { ...course, base } });
        rememberAuthor(author.value);
        host.onPublished(id, name.value.trim());
        host.track('course_publish', { map_id: course.mapId, remix: Boolean(base) });
        const link = el('input', { type: 'text', readOnly: true, value: shareUrl(id), onfocus: () => link.select() });
        const copy = button('editorBtn is-primary', text('community.copyLink'), () => copyLink(id, copy));
        body.replaceChildren(el('div', { className: 'courseForm' },
          el('p', { className: 'courseSuccess', textContent: text('publish.done') }), link,
          el('div', { className: 'editorGroup' }, copy, button('editorBtn', text('publish.viewCommunity'), () => { dialog.close(); openCourses({ sort: 'newest' }); }))));
      } catch (error) {
        status.textContent = error?.reason === 'denied' ? text('publish.tooSoon') : explain(error);
        submit.disabled = false;
      }
    });
    body.replaceChildren(form);
    publishUi.show();
    name.focus();
  }

  /* ---------- A filtered, paged list, shared by courses and reports ---------- */

  function buildList({ filters, sorts, load, createCard, emptyKey, listClass }) {
    const state = { sort: sorts[0], next: null, request: 0 };
    const tabs = el('div', { className: 'courseTabs' });
    tabs.setAttribute('role', 'group');
    const tabButtons = sorts.map((sort) => {
      const node = button('editorBtn', text(`community.${sort}`), () => show(sort));
      node.dataset.sort = sort;
      tabs.append(node);
      return node;
    });
    filters.forEach((node) => node.addEventListener('change', () => show()));
    const faces = filters.map((node) => node.pickerButton ?? node);
    const list = el('ol', { className: listClass });
    const status = statusLine();
    const more = button('editorBtn', text('community.more'), () => loadPage());

    async function loadPage() {
      const request = ++state.request;
      more.hidden = true;
      status.textContent = text('community.loading');
      try {
        const page = await load(await loadService(), { sort: state.sort, after: state.next });
        if (request !== state.request) return;
        state.next = page.next;
        list.append(...page.entries.map((item) => createCard(item, status)));
        status.textContent = list.childElementCount ? '' : text(state.sort === 'mine' ? 'community.emptyMine' : emptyKey);
        more.hidden = !page.next;
      } catch (error) {
        if (request !== state.request) return;
        status.textContent = explain(error);
        more.hidden = false;
      }
    }

    function show(sort = state.sort) {
      state.sort = sort;
      state.next = null;
      tabButtons.forEach((node) => node.setAttribute('aria-pressed', String(node.dataset.sort === sort)));
      faces.forEach((node) => { node.hidden = sort === 'mine'; });
      list.replaceChildren();
      void loadPage();
    }
    return { nodes: [el('div', { className: 'courseFilters' }, tabs, el('div', { className: 'editorGroup' }, ...faces)), status, list, more], show };
  }

  function mapFilter() {
    const node = el('select', {}, option('', text('community.allMaps')), ...host.mapIds().map((id) => option(id, host.mapLabel(id))));
    node.setAttribute('aria-label', text('community.filter'));
    // The picker's button goes next to the select, so both need a parent first.
    el('span', {}, node);
    createMapPicker(node, { label: host.mapLabel });
    return node;
  }

  /* ---------- Community courses ---------- */

  let coursesUi = null;
  function buildCourses() {
    const ui = createDialog('is-wide', text('community.title'));
    const map = mapFilter();
    const list = buildList({
      filters: [map], sorts: ['likes', 'newest', 'mine'], emptyKey: 'community.empty', listClass: 'courseCards',
      load: (api, query) => api.listCourses({ ...query, mapId: map.value }),
      createCard(item, status) {
        const share = button('editorBtn', text('community.copyLink'), () => copyLink(item.id, share));
        const card = el('li', { className: 'courseCard' });
        card.append(
          createPreview(item.course),
          el('div', { className: 'courseCardText' },
            el('strong', { textContent: item.name }),
            el('span', { className: 'courseMeta', textContent: `${host.mapLabel(item.course.mapId)} · ${credit(item)}` }),
            item.message ? el('p', { textContent: item.message }) : null),
          el('div', { className: 'editorGroup' },
            button('editorBtn is-primary', text('community.drive'), () => { ui.dialog.close(); void host.driveShared(item); }),
            button('editorBtn', text('community.remix'), () => { ui.dialog.close(); void host.remix(item); }),
            likeButton(item, status)),
          el('div', { className: 'editorGroup courseCardMinor' },
            button('editorBtn', text('history.open'), () => void openHistory(item)), share,
            ownerButton(item, item.name, card, status)));
        return card;
      },
    });
    ui.body.append(el('p', { className: 'courseNote', textContent: text('community.lead') }), ...list.nodes);
    return { ...ui, map, list };
  }

  function openCourses({ sort = 'likes', mapId = '' } = {}) {
    host.pause();
    coursesUi ??= buildCourses();
    coursesUi.map.value = mapId;
    coursesUi.show();
    coursesUi.list.show(sort);
    host.track('course_community_open');
  }

  /* ---------- Edit history ---------- */

  function describeChange(before, after) {
    const { added, removed, moved, routeChanged } = diffCourses(before, after);
    const names = (counts) => Object.entries(counts).map(([type, n]) => `${text(`tools.${type}`)} ×${n}`).join(text('history.comma'));
    const parts = [];
    if (Object.keys(added).length) parts.push(text('history.added', { list: names(added) }));
    if (Object.keys(removed).length) parts.push(text('history.removed', { list: names(removed) }));
    if (moved) parts.push(text('history.moved', { n: moved }));
    if (routeChanged) parts.push(text('history.route'));
    return parts.join(' · ') || text('history.same');
  }

  let historyUi = null;
  async function openHistory(item) {
    host.pause();
    historyUi ??= createDialog('is-narrow', text('history.title'));
    const { dialog, body } = historyUi;
    const status = statusLine();
    status.textContent = text('community.loading');
    body.replaceChildren(status);
    historyUi.show();
    try {
      const { chain, forks } = await (await loadService()).getHistory(item);
      const leave = (task) => () => {
        dialog.close();
        coursesUi?.dialog.close();
        reportsUi?.dialog.close();
        void task();
      };
      const row = (version, previous) => (version.course ? el('li', { className: version.id === item.id ? 'is-current' : '' },
        createPreview(version.course),
        el('div', { className: 'courseCardText' },
          el('strong', { textContent: version.name }),
          el('span', { className: 'courseMeta', textContent: `${credit(version)} · ♥ ${version.likes}` }),
          version.message ? el('p', { textContent: version.message }) : null,
          el('span', { className: 'historyChange', textContent: previous === null ? text('history.first') : previous?.course ? describeChange(previous.course, version.course) : '' }),
          el('div', { className: 'editorGroup' },
            button('editorBtn', text('community.drive'), leave(() => host.driveShared(version))),
            button('editorBtn', text('community.remix'), leave(() => host.remix(version))))))
        : el('li', { className: 'is-missing', textContent: text('history.deleted') }));
      body.replaceChildren(
        el('p', { className: 'courseNote', textContent: text('history.lead') }),
        el('ol', { className: 'historyChain' }, ...chain.map((version, i) => row(version, i ? chain[i - 1] : null))),
        ...(forks.length ? [
          el('h3', { textContent: text('history.forks', { n: forks.length }) }),
          el('ol', { className: 'historyChain is-forks' }, ...forks.map((fork) => row(fork, item))),
        ] : []));
      body.querySelector('.is-current')?.scrollIntoView({ block: 'nearest' });
    } catch (error) {
      status.textContent = explain(error);
    }
  }

  /* ---------- Notes from the test day ---------- */

  let reportsUi = null;
  function buildReports() {
    const ui = createDialog('is-reports', text('reports.title'));
    const map = mapFilter();
    const examOptions = () => EXAM_KINDS.map((kind) => option(kind, text(`exams.${kind}`)));
    const exam = el('select', {}, option('', text('reports.allExams')), ...examOptions());
    exam.setAttribute('aria-label', text('reports.exam'));

    const list = buildList({
      filters: [map, exam], sorts: ['newest', 'likes', 'mine'], emptyKey: 'reports.empty', listClass: 'reportList',
      load: (api, query) => api.listReports({ ...query, mapId: map.value, exam: exam.value }),
      createCard(item, status) {
        const card = el('li', { className: 'reportCard' });
        const tags = [
          [host.mapLabel(item.mapId)], [text(`exams.${item.exam}`)],
          item.route ? [item.route, 'is-route'] : null,
          item.result ? [text(`reports.${item.result}`), `is-${item.result}`] : null,
        ].filter(Boolean);
        card.append(
          el('div', { className: 'reportTags' }, ...tags.map(([label, kind = '']) => el('span', { className: kind, textContent: label }))),
          el('p', { textContent: item.body }),
          el('span', { className: 'courseMeta', textContent: [credit(item), item.date ? text('reports.takenOn', { date: dates.format(new Date(`${item.date}T12:00`)) }) : ''].filter(Boolean).join(' · ') }),
          el('div', { className: 'editorGroup' }, likeButton(item, status),
            item.courseId ? button('editorBtn', text('reports.openCourse'), async () => {
              const course = await fetchShared(item.courseId);
              if (!course) { status.textContent = text('errors.missing'); return; }
              ui.dialog.close();
              void host.driveShared(course);
            }) : null,
            ownerButton(item, text('reports.thisNote'), card, status)));
        return card;
      },
    });

    /* Writing one */
    const form = el('form', { className: 'courseForm reportForm', hidden: true });
    const write = button('editorBtn is-primary', text('reports.write'), () => {
      if (form.hidden) fillForm();
      form.hidden = !form.hidden;
    });
    function fillForm() {
      const where = el('select', {}, ...host.mapIds().map((id) => option(id, host.mapLabel(id))));
      if (map.value) where.value = map.value;
      el('span', {}, where);
      createMapPicker(where, { label: host.mapLabel });
      const kind = el('select', { required: true }, option('', text('reports.choose')), ...examOptions());
      kind.value = exam.value;
      const route = el('input', { type: 'text', maxLength: 30, placeholder: text('reports.routePlaceholder') });
      const now = new Date();
      const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
      const date = el('input', { type: 'date', max: today, min: '2000-01-01', value: today });
      const result = el('select', {}, option('', text('reports.resultNone')), option('pass', text('reports.pass')), option('fail', text('reports.fail')));
      const body = el('textarea', { required: true, maxLength: 500, rows: 5, placeholder: text('reports.bodyPlaceholder') });
      const author = el('input', { type: 'text', maxLength: COURSE_LIMITS.author, placeholder: text('publish.authorPlaceholder'), value: readAuthor() });
      const driven = host.currentEntry();
      const attach = driven ? el('input', { type: 'checkbox' }) : null;
      const status = statusLine();
      const submit = el('button', { type: 'submit', className: 'editorBtn is-primary', textContent: text('reports.submit') });
      form.replaceChildren(
        el('div', { className: 'reportGrid' },
          field(text('reports.where'), where.pickerButton, true), field(text('reports.exam'), kind, true),
          field(text('reports.route'), route), field(text('reports.date'), date), field(text('reports.result'), result), field(text('publish.author'), author)),
        field(text('reports.body'), body, true),
        driven ? el('label', { className: 'courseCheck' }, attach, el('span', { textContent: text('reports.attach', { name: driven.name }) })) : '',
        el('p', { className: 'courseNote', textContent: text('reports.notice') }), status, submit);
      form.onsubmit = async (event) => {
        event.preventDefault();
        if (!body.value.trim()) { body.value = ''; body.reportValidity(); return; }
        submit.disabled = true;
        status.textContent = text('publish.sending');
        try {
          await (await loadService()).publishReport({
            mapId: where.value, exam: kind.value, route: route.value, date: date.value, result: result.value,
            body: body.value, author: author.value, courseId: attach?.checked ? driven.id : '',
          });
          rememberAuthor(author.value);
          host.track('report_publish', { map_id: where.value, exam: kind.value });
          form.hidden = true;
          map.value = where.value;
          exam.value = '';
          list.show('newest');
        } catch (error) {
          status.textContent = error?.reason === 'denied' ? text('publish.tooSoon') : explain(error);
          submit.disabled = false;
        }
      };
    }
    ui.body.append(el('div', { className: 'reportIntro' }, el('p', { className: 'courseNote', textContent: text('reports.lead') }), write), form, ...list.nodes);
    return { ...ui, map, exam, form, list };
  }

  function openReports({ mapId = '' } = {}) {
    host.pause();
    reportsUi ??= buildReports();
    reportsUi.map.value = mapId;
    // A custom map is not in the list; fall back to all of them.
    if (reportsUi.map.selectedIndex < 0) reportsUi.map.value = '';
    reportsUi.exam.value = '';
    reportsUi.form.hidden = true;
    reportsUi.show();
    reportsUi.list.show('newest');
    host.track('reports_open');
  }

  // Null when it does not exist or cannot be reached.
  async function fetchShared(id) {
    try {
      return await (await loadService()).getCourse(id);
    } catch (error) {
      explain(error);
      return null;
    }
  }

  return { openPublish, openCourses, openHistory, openReports, fetchShared, toggleLike, paintLike };
}
