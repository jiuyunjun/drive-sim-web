// Top-down course editor. The map itself is drawn by the shared WebGL renderer through
// `camera`; everything editable sits on a 2D canvas above it, where icons keep a usable
// size at every zoom and signs can be read from above.
import {
  COURSE_LIMITS, SIGNAL_DEFAULTS, SIGN_KINDS, STOP_LINE, WALL_TYPES,
  emptyCourse, routeLength, sampleRoute, sanitizeCourse, scaleCourse, simplifyStroke,
} from './course-data.js';
import { drawSignFace } from './course-objects.js';

const TOOLS = ['select', 'route', 'sign', 'signal', 'cone', 'pole', 'fence', 'block', 'erase'];
const TOOL_ICONS = {
  select: '<path d="M5 3l14 8-6 1.6L10 19z"/>',
  route: '<path d="M6 20c0-7 12-5 12-12" fill="none"/><circle cx="6" cy="20" r="2"/><circle cx="18" cy="5" r="2.6"/>',
  sign: '<path d="M3 4h18l-9 14z"/><path d="M12 18v4"/>',
  signal: '<rect x="2" y="7" width="20" height="9" rx="4.5" fill="none"/><circle cx="7" cy="11.5" r="1.7"/><circle cx="12" cy="11.5" r="1.7"/><circle cx="17" cy="11.5" r="1.7"/>',
  cone: '<path d="M10.5 3h3L18 19H6z"/><path d="M3 21h18"/>',
  pole: '<path d="M12 2v17" stroke-width="3"/><path d="M8 21h8"/>',
  fence: '<path d="M2 8h20M2 13h20" stroke-width="3"/><path d="M5 5v15M19 5v15"/>',
  block: '<path d="M8 5h8l1 8 3 6H4l3-6z"/>',
  erase: '<path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13" fill="none"/>',
};
const ACCENT = '#5fe0b4';
const HANDLE_DISTANCE = 46;
const MAX_HISTORY = 60;

const headingFrom = (dx, dz) => Math.atan2(dx, dz);
// A wall runs along the right-hand axis of its heading.
const wallEnds = (o) => {
  const dx = -Math.cos(o.r) * o.len / 2, dz = Math.sin(o.r) * o.len / 2;
  return [{ x: o.x - dx, z: o.z - dz }, { x: o.x + dx, z: o.z + dz }];
};
const wallFromEnds = (a, b) => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, r: Math.atan2(b.z - a.z, a.x - b.x), len: Math.hypot(b.x - a.x, b.z - a.z) });

function el(tag, props = {}, ...children) {
  const { dataset, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  if (dataset) Object.assign(node.dataset, dataset);
  node.append(...children);
  return node;
}

export function createCourseEditor(THREE, { t, onDrive, onPublish, onImport, onExit, onChange }) {
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 300);
  camera.up.set(0, 0, -1);
  const text = (key, values = {}) => Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, () => v), t(`course.${key}`));

  let isOpen = false, dirty = true;
  let map = { width: 80, height: 45, label: '' };
  let course = emptyCourse();
  let samples = [];
  let tool = 'route';
  let signKind = 'stop';
  let selection = null; // { kind: 'object' | 'point', index }
  let hover = null;
  let history = [], future = [];
  let view = { x: 0, z: 0, scale: 5 }; // scale: CSS pixels per metre
  let drag = null;
  const pointers = new Map();
  let pinch = null;

  /* ---------- DOM ---------- */

  const root = el('div', { id: 'courseEditor', hidden: true });
  const overlay = el('canvas', { className: 'editorCanvas', tabIndex: 0 });
  overlay.setAttribute('aria-label', text('editor.canvasLabel'));
  const ctx = overlay.getContext('2d');

  const button = (className, label, action) => el('button', { type: 'button', className, textContent: label, onclick: action });
  const undoButton = button('editorBtn', text('editor.undo'), () => undo());
  const redoButton = button('editorBtn', text('editor.redo'), () => redo());
  const clearButton = button('editorBtn', text('editor.clear'), () => {
    if (!course.route.length && !course.objects.length) return;
    change(() => { course.route = []; course.objects = []; });
    setSelection(null);
  });
  const driveButton = button('editorBtn is-primary', text('editor.drive'), () => onDrive(getCourse()));
  const publishButton = button('editorBtn', text('editor.publish'), () => onPublish(getCourse()));
  const importButton = button('editorBtn', text('editor.import'), () => onImport());
  const exitButton = button('editorBtn', text('editor.exit'), () => onExit());
  const title = el('strong', { textContent: text('editor.title') });
  const mapLabel = el('span');
  const topBar = el('div', { className: 'editorTop' },
    el('div', { className: 'editorHeading' }, title, mapLabel),
    el('div', { className: 'editorGroup' }, undoButton, redoButton, clearButton, importButton),
    el('div', { className: 'editorGroup' }, exitButton, publishButton, driveButton));

  const toolBar = el('div', { className: 'editorTools' });
  toolBar.setAttribute('role', 'toolbar');
  const toolButtons = Object.fromEntries(TOOLS.map((name) => {
    const node = el('button', { type: 'button', className: 'toolBtn', onclick: () => setTool(name) });
    node.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${TOOL_ICONS[name]}</svg>`;
    node.append(el('span', { textContent: text(`tools.${name}`) }));
    toolBar.append(node);
    return [name, node];
  }));

  const properties = el('div', { className: 'editorProps' });
  const hint = el('div', { className: 'editorHint' });
  hint.setAttribute('role', 'status');
  root.append(overlay, topBar, toolBar, properties, hint);
  document.body.append(root);

  /* ---------- State ---------- */

  const getCourse = () => sanitizeCourse(course);
  const snapshot = () => JSON.stringify({ route: course.route, objects: course.objects });

  function refresh() {
    samples = sampleRoute(course.route, 1);
    dirty = true;
  }

  let pending = null;
  function begin() { pending ??= snapshot(); }
  function commit() {
    if (pending === null) return;
    const before = pending;
    pending = null;
    if (before === snapshot()) return;
    history.push(before);
    if (history.length > MAX_HISTORY) history.shift();
    future = [];
    refresh();
    syncUi();
    onChange(getCourse());
  }
  function change(edit) { begin(); edit(); commit(); }

  function travel(from, to) {
    if (!from.length || drag) return;
    to.push(snapshot());
    Object.assign(course, JSON.parse(from.pop()));
    setSelection(null);
    refresh();
    syncUi();
    onChange(getCourse());
  }
  const undo = () => travel(history, future);
  const redo = () => travel(future, history);

  function setSelection(next) {
    selection = next;
    dirty = true;
    syncProperties();
  }

  function setTool(name) {
    tool = name;
    selection = null;
    dirty = true;
    syncUi();
  }

  function removeSelected() {
    if (!selection) return;
    const { kind, index } = selection;
    change(() => { (kind === 'point' ? course.route : course.objects).splice(index, 1); });
    setSelection(null);
  }

  function rotateSelected(step) {
    const object = selectedObject();
    if (!object) return;
    change(() => { object.r += step; });
  }

  const selectedObject = () => (selection?.kind === 'object' ? course.objects[selection.index] : null);

  /* ---------- Toolbar and properties ---------- */

  function signPicker(current, pick) {
    const grid = el('div', { className: 'signGrid' });
    for (const kind of SIGN_KINDS) {
      const icon = el('canvas', { width: 80, height: 80 });
      drawSignFace(icon.getContext('2d'), kind, 80);
      const node = el('button', { type: 'button', className: 'signBtn', title: text(`signs.${kind}`), onclick: () => pick(kind) }, icon);
      node.setAttribute('aria-label', text(`signs.${kind}`));
      node.setAttribute('aria-pressed', String(kind === current));
      grid.append(node);
    }
    return grid;
  }

  function slider(key, object, min, max) {
    const value = el('output', { textContent: `${object[key]} s` });
    const input = el('input', { type: 'range', min, max, step: 1, value: object[key] });
    input.addEventListener('input', () => {
      begin();
      object[key] = Number(input.value);
      value.textContent = `${object[key]} s`;
      dirty = true;
    });
    input.addEventListener('change', commit);
    return el('label', { className: 'propRow' }, el('span', { textContent: text(`props.${key}`) }), input, value);
  }

  function syncProperties() {
    properties.replaceChildren();
    const object = selectedObject();
    const actions = el('div', { className: 'editorGroup' });
    if (object) {
      const name = object.type === 'sign' ? text(`signs.${object.kind}`) : text(`tools.${object.type}`);
      properties.append(el('strong', { textContent: name }));
      if (object.type === 'sign') {
        properties.append(signPicker(object.kind, (kind) => {
          signKind = kind;
          change(() => { object.kind = kind; });
          syncProperties();
        }));
      }
      if (object.type === 'signal') {
        properties.append(slider('green', object, 3, 90), slider('yellow', object, 1, 10), slider('red', object, 3, 90), slider('offset', object, 0, 190));
      }
      if (object.type !== 'cone' && object.type !== 'pole') {
        actions.append(
          button('editorBtn', '⟲ 15°', () => rotateSelected(Math.PI / 12)),
          button('editorBtn', '⟳ 15°', () => rotateSelected(-Math.PI / 12)));
      }
      actions.append(button('editorBtn is-danger', text('editor.delete'), removeSelected));
      properties.append(actions);
    } else if (selection?.kind === 'point') {
      properties.append(
        el('strong', { textContent: text('props.waypoint', { n: selection.index + 1 }) }),
        button('editorBtn is-danger', text('editor.delete'), removeSelected));
    } else if (tool === 'sign') {
      properties.append(el('strong', { textContent: text('props.pickSign') }), signPicker(signKind, (kind) => {
        signKind = kind;
        syncProperties();
      }));
    } else if (course.route.length > 1 && (tool === 'route' || tool === 'select')) {
      properties.append(
        el('strong', { textContent: text('props.routeLength', { n: Math.round(routeLength(samples)) }) }),
        el('div', { className: 'editorGroup' },
          button('editorBtn', text('props.reverse'), () => change(() => { course.route.reverse(); })),
          button('editorBtn is-danger', text('props.clearRoute'), () => change(() => { course.route = []; }))));
    }
    properties.hidden = !properties.childElementCount;
  }

  function syncLabel() {
    mapLabel.textContent = course.base ? `${map.label} · ${text('publish.basedOn', { name: course.base.name })}` : map.label;
  }

  function syncUi() {
    for (const name of TOOLS) toolButtons[name].setAttribute('aria-pressed', String(name === tool));
    undoButton.disabled = !history.length;
    redoButton.disabled = !future.length;
    clearButton.disabled = !course.route.length && !course.objects.length;
    const canDrive = course.route.length > 1 || course.objects.length > 0;
    driveButton.disabled = !canDrive;
    publishButton.disabled = !canDrive;
    hint.textContent = text(`hints.${tool}`);
    overlay.dataset.tool = tool;
    syncProperties();
  }

  function warnLimit() { hint.textContent = text('editor.limit'); }

  /* ---------- View ---------- */

  const toScreen = (x, z) => ({ x: (x - view.x) * view.scale + overlay.clientWidth / 2, y: (z - view.z) * view.scale + overlay.clientHeight / 2 });
  const toWorld = (px, py) => ({ x: (px - overlay.clientWidth / 2) / view.scale + view.x, z: (py - overlay.clientHeight / 2) / view.scale + view.z });

  function clampView() {
    const fit = Math.min(overlay.clientWidth / map.width, overlay.clientHeight / map.height);
    view.scale = Math.min(Math.max(view.scale, fit * 0.7), 60);
    view.x = Math.min(Math.max(view.x, -map.width / 2), map.width / 2);
    view.z = Math.min(Math.max(view.z, -map.height / 2), map.height / 2);
    dirty = true;
  }

  function zoomAt(px, py, factor) {
    const before = toWorld(px, py);
    view.scale *= factor;
    clampView();
    const after = toWorld(px, py);
    view.x += before.x - after.x;
    view.z += before.z - after.z;
    clampView();
  }

  function clampToMap(point) {
    return {
      x: Math.min(Math.max(point.x, -map.width / 2), map.width / 2),
      z: Math.min(Math.max(point.z, -map.height / 2), map.height / 2),
    };
  }

  function resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(overlay.clientWidth * ratio), height = Math.round(overlay.clientHeight * ratio);
    if (overlay.width !== width || overlay.height !== height) {
      overlay.width = width;
      overlay.height = height;
      dirty = true;
    }
    return ratio;
  }

  /* ---------- Hit testing ---------- */

  const isTouchPointer = (event) => event.pointerType === 'touch';

  function hitTest(px, py, reach) {
    const near = (p, r = reach) => Math.hypot(p.x - px, p.y - py) <= r;
    const object = selectedObject();
    if (object && tool !== 'erase') {
      if (WALL_TYPES[object.type]) {
        const end = wallEnds(object).findIndex((p) => near(toScreen(p.x, p.z)));
        if (end >= 0) return { kind: 'end', index: selection.index, end };
      } else if (object.type === 'sign' || object.type === 'signal') {
        const at = toScreen(object.x, object.z);
        if (near({ x: at.x + Math.sin(object.r) * HANDLE_DISTANCE, y: at.y + Math.cos(object.r) * HANDLE_DISTANCE })) return { kind: 'rotate', index: selection.index };
      }
    }
    for (let i = course.objects.length - 1; i >= 0; i -= 1) {
      const o = course.objects[i];
      if (WALL_TYPES[o.type]) {
        const [a, b] = wallEnds(o).map((p) => toScreen(p.x, p.z));
        if (distanceToSegment(px, py, a, b) <= reach * 0.7) return { kind: 'object', index: i };
      } else if (near(toScreen(o.x, o.z), o.type === 'sign' || o.type === 'signal' ? reach + 4 : reach * 0.75)) return { kind: 'object', index: i };
    }
    for (let i = course.route.length - 1; i >= 0; i -= 1) {
      if (near(toScreen(...course.route[i]))) return { kind: 'point', index: i };
    }
    return null;
  }

  function distanceToSegment(px, py, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, lengthSq = dx * dx + dy * dy;
    const k = lengthSq ? Math.min(1, Math.max(0, ((px - a.x) * dx + (py - a.y) * dy) / lengthSq)) : 0;
    return Math.hypot(px - a.x - k * dx, py - a.y - k * dy);
  }

  // Index at which a waypoint dropped on the route line belongs, or -1 when off the line.
  function routeInsertIndex(px, py, reach) {
    if (samples.length < 2 || !samples.some((p) => { const s = toScreen(p.x, p.z); return Math.hypot(s.x - px, s.y - py) <= reach; })) return -1;
    let best = Infinity, index = -1;
    for (let i = 1; i < course.route.length; i += 1) {
      const distance = distanceToSegment(px, py, toScreen(...course.route[i - 1]), toScreen(...course.route[i]));
      if (distance < best) { best = distance; index = i; }
    }
    return index;
  }

  // New signs face traffic following the route when one passes close by.
  function defaultHeading(point) {
    let best = 9, heading = null;
    for (let i = 1; i < samples.length; i += 1) {
      const distance = Math.hypot(samples[i].x - point.x, samples[i].z - point.z);
      if (distance < best) {
        best = distance;
        heading = headingFrom(samples[i].x - samples[i - 1].x, samples[i].z - samples[i - 1].z);
      }
    }
    return heading ?? Math.PI;
  }

  /* ---------- Pointer input ---------- */

  function localPoint(event) {
    const rect = overlay.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function cancelDrag() {
    if (!drag) return;
    drag = null;
    if (pending !== null) {
      Object.assign(course, JSON.parse(pending));
      pending = null;
      setSelection(null);
      refresh();
    }
  }

  overlay.addEventListener('contextmenu', (event) => event.preventDefault());
  overlay.addEventListener('wheel', (event) => {
    event.preventDefault();
    const at = localPoint(event);
    const pixels = event.deltaMode === 1 ? event.deltaY * 33 : event.deltaY;
    zoomAt(at.x, at.y, Math.exp(-Math.max(-240, Math.min(240, pixels)) * 0.0016));
  }, { passive: false });

  overlay.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    overlay.focus({ preventScroll: true });
    overlay.setPointerCapture(event.pointerId);
    const at = localPoint(event);
    pointers.set(event.pointerId, at);
    if (pointers.size === 2) {
      // A second finger means pan and zoom; whatever the first one started is undone.
      cancelDrag();
      const [a, b] = [...pointers.values()];
      pinch = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) };
      return;
    }
    if (pointers.size > 2) return;

    const start = clampToMap(toWorld(at.x, at.y));
    const reach = isTouchPointer(event) ? 24 : 13;
    if (event.button === 1 || event.button === 2) {
      drag = { mode: 'pan', last: at };
      return;
    }
    const hit = hitTest(at.x, at.y, reach);

    if (tool === 'erase') {
      if (hit) change(() => { (hit.kind === 'point' ? course.route : course.objects).splice(hit.index, 1); });
      return;
    }
    if (hit) {
      begin();
      if (hit.kind === 'object' || hit.kind === 'point') setSelection({ kind: hit.kind, index: hit.index });
      const origin = hit.kind === 'point' ? { x: course.route[hit.index][0], z: course.route[hit.index][1] } : course.objects[hit.index];
      drag = { mode: hit.kind, index: hit.index, end: hit.end, dx: origin.x - start.x, dz: origin.z - start.z };
      return;
    }
    if (tool === 'select') {
      const insert = routeInsertIndex(at.x, at.y, reach);
      if (insert > 0 && course.route.length < COURSE_LIMITS.routePoints) {
        begin();
        course.route.splice(insert, 0, [start.x, start.z]);
        setSelection({ kind: 'point', index: insert });
        refresh();
        drag = { mode: 'point', index: insert, dx: 0, dz: 0 };
        return;
      }
      setSelection(null);
      drag = { mode: 'pan', last: at };
      return;
    }
    if (tool === 'route') {
      setSelection(null);
      drag = { mode: 'stroke', start: at, points: [[start.x, start.z]], moved: false };
      return;
    }
    if (course.objects.length >= COURSE_LIMITS.objects) { warnLimit(); return; }
    begin();
    const object = { type: tool, x: start.x, z: start.z, r: 0 };
    if (tool === 'sign') object.kind = signKind;
    if (tool === 'signal') Object.assign(object, SIGNAL_DEFAULTS);
    if (tool === 'sign' || tool === 'signal') object.r = defaultHeading(start);
    if (WALL_TYPES[tool]) Object.assign(object, { len: 4, r: defaultHeading(start) });
    course.objects.push(object);
    const index = course.objects.length - 1;
    // Cones and poles are usually laid in rows, so placing one leaves nothing selected.
    setSelection(tool === 'cone' || tool === 'pole' ? null : { kind: 'object', index });
    drag = { mode: WALL_TYPES[tool] ? 'wall' : 'place', index, start: at, from: start };
  });

  overlay.addEventListener('pointermove', (event) => {
    const at = localPoint(event);
    if (!pointers.has(event.pointerId)) {
      hover = isTouchPointer(event) ? null : at;
      if (!hitTest(at.x, at.y, 13)) delete overlay.dataset.hit; else overlay.dataset.hit = '';
      if (tool === 'route' && course.route.length) dirty = true;
      return;
    }
    pointers.set(event.pointerId, at);
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const next = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) };
      view.x -= (next.x - pinch.x) / view.scale;
      view.z -= (next.y - pinch.y) / view.scale;
      if (pinch.distance > 10) zoomAt(next.x, next.y, next.distance / pinch.distance);
      clampView();
      pinch = next;
      return;
    }
    if (!drag) return;
    const world = clampToMap(toWorld(at.x, at.y));
    dirty = true;
    if (drag.mode === 'pan') {
      view.x -= (at.x - drag.last.x) / view.scale;
      view.z -= (at.y - drag.last.y) / view.scale;
      drag.last = at;
      clampView();
    } else if (drag.mode === 'point') {
      const point = clampToMap({ x: world.x + drag.dx, z: world.z + drag.dz });
      course.route[drag.index] = [point.x, point.z];
      refresh();
    } else if (drag.mode === 'object') {
      Object.assign(course.objects[drag.index], clampToMap({ x: world.x + drag.dx, z: world.z + drag.dz }));
    } else if (drag.mode === 'rotate') {
      const object = course.objects[drag.index];
      object.r = headingFrom(world.x - object.x, world.z - object.z);
    } else if (drag.mode === 'end') {
      const object = course.objects[drag.index];
      const ends = wallEnds(object);
      ends[drag.end] = world;
      const next = wallFromEnds(...ends);
      if (next.len >= 1 && next.len <= 80) Object.assign(object, next);
    } else if (drag.mode === 'stroke') {
      if (Math.hypot(at.x - drag.start.x, at.y - drag.start.y) > 8) drag.moved = true;
      if (drag.moved) drag.points.push([world.x, world.z]);
    } else if (Math.hypot(at.x - drag.start.x, at.y - drag.start.y) > 12) {
      const object = course.objects[drag.index];
      if (drag.mode === 'wall') {
        const next = wallFromEnds(drag.from, world);
        if (next.len >= 1 && next.len <= 80) Object.assign(object, next);
      } else object.r = headingFrom(world.x - drag.from.x, world.z - drag.from.z);
    }
  });

  function endPointer(event) {
    if (!pointers.delete(event.pointerId)) return;
    if (pinch) {
      if (pointers.size < 2) pinch = null;
      drag = null;
      return;
    }
    const finished = drag;
    drag = null;
    if (event.type === 'pointercancel') {
      drag = finished;
      cancelDrag();
      return;
    }
    if (finished?.mode === 'stroke') {
      const points = finished.moved ? simplifyStroke(finished.points, Math.max(0.35, Math.min(3, 4 / view.scale))) : finished.points;
      const room = COURSE_LIMITS.routePoints - course.route.length;
      change(() => { course.route.push(...points.slice(0, Math.max(0, room))); });
      if (points.length > room) warnLimit();
      return;
    }
    commit();
  }
  overlay.addEventListener('pointerup', endPointer);
  overlay.addEventListener('pointercancel', endPointer);
  overlay.addEventListener('pointerleave', () => { hover = null; dirty = true; });

  window.addEventListener('keydown', (event) => {
    if (!isOpen || document.querySelector('dialog[open]')) return;
    const key = event.key.toLowerCase();
    const command = event.ctrlKey || event.metaKey;
    if (command && key === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
    else if (command && key === 'y') { event.preventDefault(); redo(); }
    else if (command) return;
    else if (key === 'delete' || key === 'backspace') { event.preventDefault(); removeSelected(); }
    else if (key === 'r') rotateSelected(event.shiftKey ? -Math.PI / 12 : Math.PI / 12);
    else if (key === 'escape') { if (selection) setSelection(null); else setTool('select'); }
  });

  /* ---------- Drawing ---------- */

  const signIcons = new Map();
  function signIcon(kind) {
    if (!signIcons.has(kind)) {
      const icon = el('canvas', { width: 96, height: 96 });
      drawSignFace(icon.getContext('2d'), kind, 96);
      signIcons.set(kind, icon);
    }
    return signIcons.get(kind);
  }

  function dot(x, y, radius, fill, stroke, width = 2) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
  }

  function strokePath(points, color, width) {
    ctx.beginPath();
    points.forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function drawRoute() {
    const points = samples.map((p) => toScreen(p.x, p.z));
    ctx.lineCap = ctx.lineJoin = 'round';
    if (points.length > 1) {
      strokePath(points, 'rgba(6, 28, 22, 0.75)', 8);
      strokePath(points, ACCENT, 4.5);
      // One arrow head roughly every 70 px, whatever the zoom.
      const every = Math.max(2, Math.round(70 / view.scale));
      for (let i = Math.min(every, points.length - 1); i < points.length; i += every) {
        const a = points[i - 1], b = points[i], angle = Math.atan2(b.y - a.y, b.x - a.x);
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(angle);
        ctx.beginPath();
        ctx.moveTo(8, 0); ctx.lineTo(-5, -7); ctx.lineTo(-2, 0); ctx.lineTo(-5, 7);
        ctx.closePath();
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = '#0a2b22';
        ctx.lineWidth = 1.5;
        ctx.fill(); ctx.stroke();
        ctx.restore();
      }
    }
    if (tool === 'route' && hover && !drag && course.route.length) {
      ctx.setLineDash([6, 7]);
      strokePath([toScreen(...course.route.at(-1)), hover], 'rgba(255, 255, 255, 0.75)', 2);
      ctx.setLineDash([]);
    }
    if (drag?.mode === 'stroke' && drag.moved) strokePath(drag.points.map(([x, z]) => toScreen(x, z)), ACCENT, 4);
    course.route.forEach((p, i) => {
      const at = toScreen(...p);
      const isEnd = i === 0 || (i === course.route.length - 1 && i > 0);
      const isSelected = selection?.kind === 'point' && selection.index === i;
      dot(at.x, at.y, isEnd ? 10 : 6, i === 0 ? '#1f9d74' : isEnd ? '#17202a' : '#fff', isSelected ? '#ffd35c' : '#fff', isSelected ? 4 : 2);
      if (isEnd) {
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 11px Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(i === 0 ? 'S' : 'G', at.x, at.y + 0.5);
      }
    });
  }

  function drawObject(o, isSelected) {
    const at = toScreen(o.x, o.z);
    const forward = { x: Math.sin(o.r), y: Math.cos(o.r) };
    const right = { x: -Math.cos(o.r), y: Math.sin(o.r) };
    if (WALL_TYPES[o.type]) {
      const ends = wallEnds(o).map((p) => toScreen(p.x, p.z));
      const width = Math.max(6, WALL_TYPES[o.type].depth * view.scale);
      ctx.lineCap = 'butt';
      strokePath(ends, isSelected ? '#ffd35c' : 'rgba(0, 0, 0, 0.7)', width + (isSelected ? 6 : 3));
      strokePath(ends, o.type === 'fence' ? '#ee6a1f' : '#d6d5cf', width);
      if (o.type === 'fence') { ctx.setLineDash([7, 7]); strokePath(ends, '#fff', width); ctx.setLineDash([]); }
      if (isSelected) ends.forEach((p) => dot(p.x, p.y, 8, '#fff', '#ffa826', 3));
      return;
    }
    if (o.type === 'cone' || o.type === 'pole') {
      const radius = Math.max(6, 0.2 * view.scale);
      dot(at.x, at.y, radius, o.type === 'cone' ? '#f0591c' : '#fff', isSelected ? '#ffd35c' : o.type === 'cone' ? '#fff' : '#d42a2a', isSelected ? 4 : 2.5);
      dot(at.x, at.y, radius * 0.4, o.type === 'cone' ? '#fff' : '#d42a2a');
      return;
    }
    // The lane it controls: a stop line to the right of the post, and a travel arrow.
    if (o.type === 'signal' || o.kind === 'stop') {
      const line = [STOP_LINE.near, STOP_LINE.far].map((d) => ({ x: at.x + right.x * d * view.scale, y: at.y + right.y * d * view.scale }));
      strokePath(line, 'rgba(0, 0, 0, 0.6)', 6);
      strokePath(line, '#fff', 3.5);
    }
    const tip = { x: at.x + forward.x * HANDLE_DISTANCE, y: at.y + forward.y * HANDLE_DISTANCE };
    strokePath([at, tip], isSelected ? '#ffd35c' : 'rgba(255, 255, 255, 0.8)', isSelected ? 3 : 2);
    if (isSelected) dot(tip.x, tip.y, 8, '#fff', '#ffa826', 3);
    else {
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y);
      ctx.lineTo(tip.x - forward.x * 9 + right.x * 6, tip.y - forward.y * 9 + right.y * 6);
      ctx.lineTo(tip.x - forward.x * 9 - right.x * 6, tip.y - forward.y * 9 - right.y * 6);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.fill();
    }
    if (o.type === 'sign') {
      if (isSelected) dot(at.x, at.y, 21, 'rgba(255, 211, 92, 0.35)', '#ffd35c', 2);
      ctx.drawImage(signIcon(o.kind), at.x - 16, at.y - 16, 32, 32);
      return;
    }
    ctx.beginPath();
    ctx.roundRect(at.x - 22, at.y - 9, 44, 18, 9);
    ctx.fillStyle = '#1b2228';
    ctx.strokeStyle = isSelected ? '#ffd35c' : '#fff';
    ctx.lineWidth = isSelected ? 3 : 1.5;
    ctx.fill(); ctx.stroke();
    ['#18f0b0', '#ffc21a', '#ff3526'].forEach((color, i) => dot(at.x - 13 + i * 13, at.y, 4.5, color));
  }

  function draw(ratio) {
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, overlay.clientWidth, overlay.clientHeight);
    const a = toScreen(-map.width / 2, -map.height / 2), b = toScreen(map.width / 2, map.height / 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    drawRoute();
    course.objects.forEach((o, i) => drawObject(o, selection?.kind === 'object' && selection.index === i));
  }

  /* ---------- Public API ---------- */

  return {
    camera,
    get isOpen() { return isOpen; },
    get course() { return getCourse(); },
    open(nextMap, initial, canPublish = true) {
      map = nextMap;
      course = scaleCourse(structuredClone(initial ?? emptyCourse(map.id, map.width)), map.width);
      course = { ...course, mapId: map.id, mapWidth: map.width };
      history = [];
      future = [];
      pending = null;
      drag = null;
      pointers.clear();
      pinch = null;
      selection = null;
      isOpen = true;
      root.hidden = false;
      document.body.classList.add('course-editing');
      syncLabel();
      publishButton.hidden = importButton.hidden = !canPublish;
      view = { x: 0, z: 0, scale: Math.min(overlay.clientWidth / map.width, overlay.clientHeight / map.height) * 0.94 };
      tool = course.route.length || course.objects.length ? 'select' : 'route';
      refresh();
      syncUi();
      overlay.focus({ preventScroll: true });
    },
    // Which published course this draft continues.
    setBase(base) {
      course.base = base;
      syncLabel();
      onChange(getCourse());
    },
    detachBase() {
      delete course.base;
      syncLabel();
      onChange(getCourse());
    },
    // The ground being looked at, for loading map detail.
    get focus() {
      return { x: view.x, z: view.z, radius: Math.hypot(overlay.clientWidth, overlay.clientHeight) / 2 / view.scale, scale: view.scale };
    },
    close() {
      cancelDrag();
      isOpen = false;
      root.hidden = true;
      document.body.classList.remove('course-editing');
    },
    // Called once per displayed frame while open.
    frame() {
      const ratio = resize();
      const halfWidth = overlay.clientWidth / 2 / view.scale, halfHeight = overlay.clientHeight / 2 / view.scale;
      camera.left = -halfWidth; camera.right = halfWidth; camera.top = halfHeight; camera.bottom = -halfHeight;
      camera.position.set(view.x, 80, view.z);
      camera.lookAt(view.x, 0, view.z);
      camera.updateProjectionMatrix();
      if (!dirty) return;
      dirty = false;
      draw(ratio);
    },
  };
}
