// Top-down course editor. The map itself is drawn by the shared WebGL renderer through
// `camera`; everything editable sits on a 2D canvas above it, where icons keep a usable
// size at every zoom and signs can be read from above.
import {
  ACTOR_TYPES, COURSE_LIMITS, CROSSING, RAMP_TYPES, SCREEN_LIMITS, SCREEN_TYPES, SIGNAL_DEFAULTS, SIGN_KINDS, STOP_LINE, WALL_TYPES,
  emptyCourse, getRouteStartPose, nearestSample, rampSize, routeLength, sampleRoute, sanitizeCourse, scaleCourse, screenFromCorner, screenPath, screenPoint, simplifyStroke,
} from './course-data.js';
import { drawSignFace } from './course-objects.js';

const TOOLS = ['select', 'route', 'start', 'sign', 'signal', 'cone', 'pole', 'fence', 'block', 'highwall', 'hedge', 'bridge', 'slope', 'overpass', 'railway', 'pedestrian', 'erase'];
const TOOL_ICONS = {
  select: '<path d="M5 3l14 8-6 1.6L10 19z"/>',
  route: '<path d="M6 20c0-7 12-5 12-12" fill="none"/><circle cx="6" cy="20" r="2"/><circle cx="18" cy="5" r="2.6"/>',
  start: '<path d="M8 3h8l2 5v11H6V8z"/><path d="M8.5 9h7" stroke="#101c29"/>',
  bridge: '<path d="M9 2h6v20H9z"/><path d="M4 6v12M20 6v12" stroke-dasharray="2 3"/>',
  slope: '<path d="M2 19 9 8h6l7 11z"/>',
  highwall: '<path d="M4 21V9a5 5 0 0 1 5-5h12" fill="none" stroke-width="4.5" stroke-linecap="butt"/>',
  hedge: '<path d="M5 21V10a5 5 0 0 1 5-5h11" fill="none" stroke-width="6" stroke-dasharray="2.6 1.4" stroke-linecap="butt"/>',
  overpass: '<path d="M2 9h20M5 9v11M19 9v11"/><path d="M12 13v3M12 18v3" fill="none"/>',
  railway: '<path d="M4 4l16 9M20 4L4 13"/><circle cx="8" cy="18" r="2"/><circle cx="16" cy="18" r="2"/>',
  pedestrian: '<circle cx="12" cy="4" r="2"/><path d="M12 8v6l-4 7M12 14l4 7M7 12l5-4 5 4" fill="none"/>',
  sign: '<path d="M3 4h18l-9 14z"/><path d="M12 18v4"/>',
  signal: '<rect x="2" y="7" width="20" height="9" rx="4.5" fill="none"/><circle cx="7" cy="11.5" r="1.7"/><circle cx="12" cy="11.5" r="1.7"/><circle cx="17" cy="11.5" r="1.7"/>',
  cone: '<path d="M10.5 3h3L18 19H6z"/><path d="M3 21h18"/>',
  pole: '<path d="M12 2v17" stroke-width="3"/><path d="M8 21h8"/>',
  fence: '<path d="M2 8h20M2 13h20" stroke-width="3"/><path d="M5 5v15M19 5v15"/>',
  block: '<path d="M8 5h8l1 8 3 6H4l3-6z"/>',
  erase: '<path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13" fill="none"/>',
};
const ACCENT = '#5fe0b4';
// From a sign to the little car that shows, and sets, where its traffic comes from.
const HANDLE_DISTANCE = 62;
const START_HANDLE = 50; // from the start car to the knob that turns it
const MAX_HISTORY = 60;

const headingFrom = (dx, dz) => Math.atan2(dx, dz);
// Objects with two ends: walls stand across their heading, ramps lie along it.
const SPANS = { ...WALL_TYPES, ...RAMP_TYPES, ...ACTOR_TYPES };
const LIES_ACROSS = { ...WALL_TYPES, railway: true };
const spanAngle = (o) => (o.type in LIES_ACROSS ? Math.atan2(-Math.cos(o.r), Math.sin(o.r)) : o.r);
const spanEnds = (o) => {
  const angle = spanAngle(o), dx = Math.sin(angle) * o.len / 2, dz = Math.cos(angle) * o.len / 2;
  return [{ x: o.x - dx, z: o.z - dz }, { x: o.x + dx, z: o.z + dz }];
};
// Null when the two points are too close or too far apart for this type.
const spanFromEnds = (type, a, b) => {
  const { minLen = 1, maxLen = 80 } = SPANS[type];
  const len = Math.hypot(b.x - a.x, b.z - a.z), angle = headingFrom(b.x - a.x, b.z - a.z);
  if (len < 0.5) return null;
  const used = Math.min(maxLen, Math.max(minLen, len)), k = used / len / 2;
  return {
    x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, len: used,
    r: type in LIES_ACROSS ? Math.atan2(b.z - a.z, a.x - b.x) : angle,
  };
};

// A high wall or hedge from one drag: nearly straight along an axis of the map stays
// straight, anything diagonal becomes an L with its corner to one side.
function screenFromDrag(a, b) {
  const dx = b.x - a.x, dz = b.z - a.z;
  if (Math.hypot(dx, dz) < 1) return null;
  if (Math.min(Math.abs(dx), Math.abs(dz)) < Math.max(1.5, 0.3 * Math.max(Math.abs(dx), Math.abs(dz)))) return { x: a.x, z: a.z, r: headingFrom(dx, dz), len: Math.hypot(dx, dz), len2: 0 };
  return screenFromCorner(a, b, { x: a.x, z: b.z });
}
const screenEnds = (o) => [screenPoint(o, [o.len, 0]), screenPoint(o, [0, o.len2])];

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
  let start = null; // where a test drive begins; null means the start of the route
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
  const driveButton = button('editorBtn is-primary', text('editor.drive'), () => onDrive(getCourse(), getStart()));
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
  const getStart = () => start ?? getRouteStartPose(course);
  // Dropped on the route, the car lines up with it.
  function placeStart(point, reach) {
    const { index, distance } = nearestSample(samples, point.x, point.z);
    if (samples.length > 1 && distance * view.scale <= reach) {
      const a = samples[Math.max(0, index - 1)], b = samples[Math.min(samples.length - 1, index + 1)];
      start = { x: samples[index].x, z: samples[index].z, heading: headingFrom(b.x - a.x, b.z - a.z) };
    } else start = { x: point.x, z: point.z, heading: getStart()?.heading ?? Math.PI };
    dirty = true;
  }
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
    // Round and limit in place, so open sliders keep editing the same objects.
    getCourse().objects.forEach((clean, i) => Object.assign(course.objects[i], clean));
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

  function rotateStart(step) {
    const pose = getStart();
    if (!pose) return;
    start = { ...pose, heading: pose.heading + step };
    dirty = true;
    syncProperties();
  }

  // Where the width can be dragged: the long edges of a ramp, the kerbs at a crossing.
  const hasWidth = (o) => Boolean(SPANS[o.type]?.minWidth);
  const widthHandles = (o) => (hasWidth(o) ? [-1, 1].map((side) => {
    const ahead = o.type === 'railway' ? CROSSING.arm * side : 0;
    return { x: o.x - Math.cos(o.r) * side * o.width / 2 + Math.sin(o.r) * ahead, z: o.z + Math.sin(o.r) * side * o.width / 2 + Math.cos(o.r) * ahead };
  }) : []);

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

  function slider(key, object, min, max, unit = 's', step = 1) {
    const show = () => `${Math.round(object[key] * 10) / 10} ${unit}`;
    const value = el('output', { textContent: show() });
    const input = el('input', { type: 'range', min, max, step, value: object[key] });
    input.addEventListener('input', () => {
      begin();
      object[key] = Number(input.value);
      value.textContent = show();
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
      if (object.type === 'bridge') properties.append(slider('len', object, RAMP_TYPES.bridge.minLen, RAMP_TYPES.bridge.maxLen, 'm'));
      if (object.type in SCREEN_TYPES) {
        const { minLen, maxLen, maxRadius, minHeight, maxHeight } = SCREEN_LIMITS;
        properties.append(slider('len', object, minLen, maxLen, 'm', 0.5), slider('len2', object, 0, maxLen, 'm', 0.5), slider('radius', object, 0, maxRadius, 'm', 0.5), slider('height', object, minHeight, maxHeight, 'm', 0.1));
        if (object.len2) {
          actions.append(button('editorBtn', text('props.flipCorner'), () => change(() => {
            const [a, b] = screenEnds(object);
            Object.assign(object, screenFromCorner(a, b, { x: a.x + b.x - object.x, z: a.z + b.z - object.z }));
          })));
        }
      }
      if (hasWidth(object)) {
        const { minLen, maxLen, minWidth, maxWidth, minHeight, maxHeight } = SPANS[object.type];
        properties.append(slider('len', object, minLen, maxLen, 'm'), slider('width', object, minWidth, maxWidth, 'm', 0.5));
        if (maxHeight) properties.append(slider('height', object, minHeight, maxHeight, 'm', 0.1), el('small', { textContent: text('props.slopeNote') }));
      }
      if (object.type === 'railway') properties.append(slider('open', object, 5, 90), slider('closed', object, 12, 60), slider('offset', object, 0, 150));
      if (object.type === 'pedestrian') properties.append(slider('wait', object, 0, 60));
      if (object.type === 'sign' || object.type === 'signal') {
        actions.append(button('editorBtn', text('props.flip'), () => rotateSelected(Math.PI)));
        if (routeHeading(object) !== null) actions.append(button('editorBtn', text('props.align'), () => change(() => { object.r = routeHeading(object); })));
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
    } else if (tool === 'start') {
      properties.append(el('strong', { textContent: text('props.start') }));
      if (getStart()) {
        properties.append(el('div', { className: 'editorGroup' },
          button('editorBtn', '⟲ 15°', () => rotateStart(Math.PI / 12)),
          button('editorBtn', '⟳ 15°', () => rotateStart(-Math.PI / 12)),
          button('editorBtn', text('props.flip'), () => rotateStart(Math.PI))));
      }
      if (start) properties.append(button('editorBtn', text('props.startReset'), () => { start = null; dirty = true; syncProperties(); }));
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
      if (object.type in SCREEN_TYPES) {
        const end = screenEnds(object).findIndex((p) => near(toScreen(p.x, p.z)));
        if (end >= 0) return { kind: 'arm', index: selection.index, end };
      } else if (SPANS[object.type]) {
        const end = spanEnds(object).findIndex((p) => near(toScreen(p.x, p.z)));
        if (end >= 0) return { kind: 'end', index: selection.index, end };
        if (widthHandles(object).some((p) => near(toScreen(p.x, p.z)))) return { kind: 'side', index: selection.index };
      } else if (object.type === 'sign' || object.type === 'signal') {
        const at = toScreen(object.x, object.z);
        if (near({ x: at.x - Math.sin(object.r) * HANDLE_DISTANCE, y: at.y - Math.cos(object.r) * HANDLE_DISTANCE })) return { kind: 'rotate', index: selection.index };
      }
    }
    if (tool === 'select' || tool === 'start') {
      const car = getStart();
      if (car && (start || tool === 'start')) {
        const at = toScreen(car.x, car.z);
        if (near({ x: at.x + Math.sin(car.heading) * START_HANDLE, y: at.y + Math.cos(car.heading) * START_HANDLE })) return { kind: 'turn' };
        if (near(at, reach + 4)) return { kind: 'start' };
      }
    }
    // Ramps are large and lie flat: whatever stands on them is picked first.
    const order = course.objects.map((_, i) => i).sort((a, b) => (course.objects[a].type in RAMP_TYPES) - (course.objects[b].type in RAMP_TYPES) || b - a);
    for (const i of order) {
      const o = course.objects[i];
      if (o.type in RAMP_TYPES) {
        const [a, b] = spanEnds(o).map((p) => toScreen(p.x, p.z));
        if (distanceToSegment(px, py, a, b) <= Math.max(reach * 0.7, rampSize(o).width / 2 * view.scale)) return hitWaypoint(near) ?? { kind: 'object', index: i };
      } else if (o.type in SCREEN_TYPES) {
        const path = screenPath(o).map((point) => screenPoint(o, point)).map((p) => toScreen(p.x, p.z));
        if (path.some((p, k) => k && distanceToSegment(px, py, path[k - 1], p) <= reach * 0.7)) return { kind: 'object', index: i };
      } else if (SPANS[o.type]) {
        const [a, b] = spanEnds(o).map((p) => toScreen(p.x, p.z));
        if (distanceToSegment(px, py, a, b) <= reach * 0.7) return { kind: 'object', index: i };
      } else if (near(toScreen(o.x, o.z), o.type === 'sign' || o.type === 'signal' ? reach + 4 : reach * 0.75)) return { kind: 'object', index: i };
    }
    return hitWaypoint(near);
  }

  function hitWaypoint(near) {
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
  const defaultHeading = (point) => routeHeading(point) ?? Math.PI;
  function routeHeading(point) {
    let best = 9, heading = null;
    for (let i = 1; i < samples.length; i += 1) {
      const distance = Math.hypot(samples[i].x - point.x, samples[i].z - point.z);
      if (distance < best) {
        best = distance;
        heading = headingFrom(samples[i].x - samples[i - 1].x, samples[i].z - samples[i - 1].z);
      }
    }
    return heading;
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

    const start0 = clampToMap(toWorld(at.x, at.y));
    const reach = isTouchPointer(event) ? 24 : 13;
    if (event.button === 1 || event.button === 2) {
      drag = { mode: 'pan', last: at };
      return;
    }
    const hit = hitTest(at.x, at.y, reach);

    const onStart = hit?.kind === 'start' || hit?.kind === 'turn';
    if (onStart || tool === 'start') {
      if (hit?.kind === 'turn') start = { ...getStart() };
      if (!onStart) placeStart(start0, reach);
      drag = { mode: onStart ? hit.kind : 'aim', start: at, reach };
      syncProperties();
      return;
    }
    if (tool === 'erase') {
      if (hit) change(() => { (hit.kind === 'point' ? course.route : course.objects).splice(hit.index, 1); });
      return;
    }
    if (hit) {
      begin();
      if (hit.kind === 'object' || hit.kind === 'point') setSelection({ kind: hit.kind, index: hit.index });
      const origin = hit.kind === 'point' ? { x: course.route[hit.index][0], z: course.route[hit.index][1] } : course.objects[hit.index];
      drag = { mode: hit.kind, index: hit.index, end: hit.end, dx: origin.x - start0.x, dz: origin.z - start0.z };
      return;
    }
    if (tool === 'select') {
      const insert = routeInsertIndex(at.x, at.y, reach);
      if (insert > 0 && course.route.length < COURSE_LIMITS.routePoints) {
        begin();
        course.route.splice(insert, 0, [start0.x, start0.z]);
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
      drag = { mode: 'stroke', start: at, points: [[start0.x, start0.z]], moved: false };
      return;
    }
    if (course.objects.length >= COURSE_LIMITS.objects) { warnLimit(); return; }
    begin();
    const object = { type: tool, x: start0.x, z: start0.z, r: 0 };
    if (tool === 'sign') object.kind = signKind;
    if (tool === 'signal') Object.assign(object, SIGNAL_DEFAULTS);
    if (tool === 'sign' || tool === 'signal') object.r = defaultHeading(start0);
    if (SPANS[tool]) Object.assign(object, { len: SPANS[tool].len ?? 4, r: defaultHeading(start0) });
    if (tool in SCREEN_TYPES) {
      const { depth, ...shape } = SCREEN_TYPES[tool];
      Object.assign(object, shape, { r: defaultHeading(start0) });
    }
    if (SPANS[tool]?.width) object.width = SPANS[tool].width;
    if (SPANS[tool]?.height) object.height = SPANS[tool].height;
    if (tool === 'railway') Object.assign(object, { open: ACTOR_TYPES.railway.open, closed: ACTOR_TYPES.railway.closed, offset: 0 });
    if (tool === 'pedestrian') object.wait = ACTOR_TYPES.pedestrian.wait;
    course.objects.push(object);
    const index = course.objects.length - 1;
    // Cones and poles are usually laid in rows, so placing one leaves nothing selected.
    setSelection(tool === 'cone' || tool === 'pole' ? null : { kind: 'object', index });
    drag = { mode: tool in SCREEN_TYPES ? 'screen' : SPANS[tool] ? 'span' : 'place', index, start: at, from: start0 };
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
      object.r = headingFrom(object.x - world.x, object.z - world.z);
    } else if (drag.mode === 'start') {
      placeStart(world, drag.reach);
    } else if (drag.mode === 'turn') {
      start.heading = headingFrom(world.x - start.x, world.z - start.z);
    } else if (drag.mode === 'arm') {
      const object = course.objects[drag.index], { minLen, maxLen } = SCREEN_LIMITS;
      const dx = world.x - object.x, dz = world.z - object.z;
      if (drag.end === 0) {
        // The first arm also turns the whole thing.
        if (Math.hypot(dx, dz) >= minLen) Object.assign(object, { len: Math.min(maxLen, Math.hypot(dx, dz)), r: headingFrom(dx, dz) });
      } else {
        const right = -dx * Math.cos(object.r) + dz * Math.sin(object.r);
        object.len2 = right < minLen ? 0 : Math.min(maxLen, right);
      }
    } else if (drag.mode === 'side') {
      const object = course.objects[drag.index], { minWidth, maxWidth } = SPANS[course.objects[drag.index].type];
      const across = Math.abs((object.x - world.x) * Math.cos(object.r) + (world.z - object.z) * Math.sin(object.r));
      object.width = Math.min(maxWidth, Math.max(minWidth, Math.round(across * 4) / 2));
    } else if (drag.mode === 'aim') {
      if (Math.hypot(at.x - drag.start.x, at.y - drag.start.y) > 14) start.heading = headingFrom(world.x - start.x, world.z - start.z);
    } else if (drag.mode === 'end') {
      const object = course.objects[drag.index];
      const ends = spanEnds(object);
      // The other end stays put.
      const next = spanFromEnds(object.type, ends[1 - drag.end], world);
      if (next) Object.assign(object, next, { r: drag.end === 1 ? next.r : next.r + Math.PI });
    } else if (drag.mode === 'stroke') {
      if (Math.hypot(at.x - drag.start.x, at.y - drag.start.y) > 8) drag.moved = true;
      if (drag.moved) drag.points.push([world.x, world.z]);
    } else if (Math.hypot(at.x - drag.start.x, at.y - drag.start.y) > 12) {
      const object = course.objects[drag.index];
      if (drag.mode === 'screen') {
        const next = screenFromDrag(drag.from, world);
        if (next) Object.assign(object, next, { len: Math.min(next.len, SCREEN_LIMITS.maxLen), len2: Math.min(next.len2, SCREEN_LIMITS.maxLen) });
      } else if (drag.mode === 'span') {
        const next = spanFromEnds(object.type, drag.from, world);
        if (next) Object.assign(object, next);
      } else object.r = headingFrom(drag.from.x - world.x, drag.from.z - world.z);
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
    else if (key === 'r') (tool === 'start' ? rotateStart : rotateSelected)(event.shiftKey ? -Math.PI / 12 : Math.PI / 12);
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

  // A car seen from above, nose toward `angle` (0 = down the screen, as headings are).
  function drawCar(x, y, angle, size, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-angle);
    ctx.scale(size / 40, size / 40);
    ctx.beginPath();
    ctx.roundRect(-10, -20, 20, 40, 7);
    ctx.fillStyle = color;
    ctx.strokeStyle = '#0c1720';
    ctx.lineWidth = 2.5;
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#0c1720';
    ctx.beginPath();
    ctx.moveTo(-7.5, 8); ctx.lineTo(7.5, 8); ctx.lineTo(6, 1); ctx.lineTo(-6, 1);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(-6, -13, 12, 5);
    ctx.fillStyle = '#ffe9a8';
    ctx.fillRect(-9, 16.5, 5, 3);
    ctx.fillRect(4, 16.5, 5, 3);
    ctx.restore();
  }

  function caption(label, x, y) {
    ctx.font = 'bold 12px Arial, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const width = ctx.measureText(label).width + 14;
    ctx.beginPath();
    ctx.roundRect(x - width / 2, y - 10, width, 20, 6);
    ctx.fillStyle = 'rgba(12, 23, 32, 0.88)';
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(label, x, y + 0.5);
  }

  function drawStart() {
    const pose = getStart();
    if (!pose || (!start && tool !== 'start')) return;
    const at = toScreen(pose.x, pose.z);
    dot(at.x, at.y, 25, 'rgba(117, 201, 237, 0.28)', '#75c9ed', 2);
    // The knob in front of the nose turns the car.
    const knob = { x: at.x + Math.sin(pose.heading) * START_HANDLE, y: at.y + Math.cos(pose.heading) * START_HANDLE };
    strokePath([at, knob], '#75c9ed', 3);
    drawCar(at.x, at.y, pose.heading, Math.min(64, Math.max(36, 4.4 * view.scale)), '#75c9ed');
    dot(knob.x, knob.y, 9, '#fff', '#2f9fd0', 3);
    caption(text('editor.startLabel'), at.x, at.y + (Math.cos(pose.heading) < -0.5 ? 40 : -40));
  }

  function drawRamp(o, isSelected) {
    const { width, len } = rampSize(o);
    const at = toScreen(o.x, o.z), w = Math.max(o.type === 'bridge' ? 7 : 10, width * view.scale), l = len * view.scale;
    ctx.save();
    ctx.translate(at.x, at.y);
    ctx.rotate(-o.r);
    ctx.beginPath();
    ctx.rect(-w / 2, -l / 2, w, l);
    if (o.type === 'bridge') ctx.fillStyle = '#aab3b9';
    else if (o.type === 'overpass') {
      // The bright middle is open underneath; the dark ends are solid ramps.
      const shade = ctx.createLinearGradient(0, -l / 2, 0, l / 2);
      [[0, '#33424e'], [0.28, '#5d7688'], [0.33, '#c5d6e2'], [0.67, '#c5d6e2'], [0.72, '#5d7688'], [1, '#33424e']].forEach((stop) => shade.addColorStop(...stop));
      ctx.fillStyle = shade;
    }
    else {
      // Light at the top, dark at the foot, with chevrons pointing uphill from both ends.
      const shade = ctx.createLinearGradient(0, -l / 2, 0, l / 2);
      [[0, '#3b4147'], [0.4, '#a9afb4'], [0.6, '#a9afb4'], [1, '#3b4147']].forEach((stop) => shade.addColorStop(...stop));
      ctx.fillStyle = shade;
    }
    ctx.globalAlpha = o.type === 'overpass' ? 0.82 : 0.92;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = isSelected ? '#ffd35c' : o.type === 'bridge' ? '#f2c22b' : '#fff';
    ctx.lineWidth = isSelected ? 3.5 : 2;
    ctx.stroke();
    if (o.type !== 'bridge') {
      const arm = Math.min(w * 0.3, 16);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2.5;
      for (const side of [-1, 1]) for (const share of [0.4, 0.31, 0.22]) {
        const y = side * l * share;
        ctx.beginPath();
        ctx.moveTo(-arm, y + side * arm * 0.45); ctx.lineTo(0, y - side * arm * 0.45); ctx.lineTo(arm, y + side * arm * 0.45);
        ctx.stroke();
      }
    }
    ctx.restore();
    if (isSelected) {
      if (hasWidth(o)) caption(text('props.sizeLabel', { w: o.width.toFixed(1), h: o.height.toFixed(1) }), at.x, at.y);
      widthHandles(o).map((p) => toScreen(p.x, p.z)).forEach((p) => dot(p.x, p.y, 7, '#fff', '#2f9fd0', 3));
      spanEnds(o).map((p) => toScreen(p.x, p.z)).forEach((p) => dot(p.x, p.y, 8, '#fff', '#ffa826', 3));
    }
  }

  function drawRailway(o, isSelected) {
    const at = toScreen(o.x, o.z), k = view.scale, l = o.len * k, w = o.width * k;
    ctx.save();
    ctx.translate(at.x, at.y);
    ctx.rotate(-o.r);
    // Sleepers, then rails.
    ctx.fillStyle = 'rgba(70, 60, 50, 0.85)';
    const pitch = Math.max(6, 0.65 * k), sleeper = Math.max(9, 2.1 * k);
    for (let x = -l / 2; x < l / 2; x += pitch) if (Math.abs(x) > w / 2) ctx.fillRect(x, -sleeper / 2, Math.max(2, 0.22 * k), sleeper);
    ctx.fillStyle = isSelected ? '#ffd35c' : '#e6ebee';
    for (const side of [-1, 1]) ctx.fillRect(-l / 2, side * Math.max(3, 0.53 * k) - 1, l, 2.2);
    // Arms and stop lines on both approaches.
    for (const side of [-1, 1]) {
      const y = side * Math.max(12, CROSSING.arm * k);
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 4.5;
      ctx.strokeStyle = '#1b1b1b';
      ctx.beginPath(); ctx.moveTo(-w / 2, y); ctx.lineTo(w / 2, y); ctx.stroke();
      ctx.lineDashOffset = 6;
      ctx.strokeStyle = '#f2c22b';
      ctx.stroke();
      ctx.lineDashOffset = 0;
      ctx.setLineDash([]);
    }
    ctx.restore();
    if (isSelected) {
      caption(text('tools.railway'), at.x, at.y);
      spanEnds(o).map((p) => toScreen(p.x, p.z)).forEach((p) => dot(p.x, p.y, 8, '#fff', '#ffa826', 3));
      widthHandles(o).map((p) => toScreen(p.x, p.z)).forEach((p) => dot(p.x, p.y, 7, '#fff', '#2f9fd0', 3));
    }
  }

  function drawScreen(o, isSelected) {
    const path = screenPath(o).map((point) => screenPoint(o, point)).map((p) => toScreen(p.x, p.z));
    const isHedge = o.type === 'hedge', width = Math.max(isHedge ? 9 : 6, SCREEN_TYPES[o.type].depth * view.scale);
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    strokePath(path, isSelected ? '#ffd35c' : 'rgba(0, 0, 0, 0.75)', width + (isSelected ? 6 : 3.5));
    strokePath(path, isHedge ? '#5d8a35' : '#c9c5bb', width);
    ctx.setLineDash(isHedge ? [3, 4] : [9, 2]);
    strokePath(path, isHedge ? '#86b554' : '#a39f95', width * (isHedge ? 0.55 : 0.4));
    ctx.setLineDash([]);
    if (!isSelected) return;
    const ends = screenEnds(o).map((p) => toScreen(p.x, p.z));
    dot(ends[0].x, ends[0].y, 8, '#fff', '#ffa826', 3);
    dot(ends[1].x, ends[1].y, 8, '#fff', '#2f9fd0', 3);
  }

  function drawPedestrian(o, isSelected) {
    const [a, b] = spanEnds(o).map((p) => toScreen(p.x, p.z)), at = toScreen(o.x, o.z);
    ctx.lineCap = 'round';
    ctx.setLineDash([2, 8]);
    strokePath([a, b], 'rgba(0, 0, 0, 0.7)', 7);
    strokePath([a, b], isSelected ? '#ffd35c' : '#fff', 4);
    ctx.setLineDash([]);
    dot(at.x, at.y, 11, '#2f5d8a', isSelected ? '#ffd35c' : '#fff', isSelected ? 3.5 : 2);
    dot(at.x, at.y - 4, 2.6, '#fff');
    strokePath([{ x: at.x, y: at.y - 1 }, { x: at.x, y: at.y + 3 }], '#fff', 2.4);
    strokePath([{ x: at.x - 3, y: at.y + 7 }, { x: at.x, y: at.y + 3 }, { x: at.x + 3, y: at.y + 7 }], '#fff', 2);
    if (isSelected) [a, b].forEach((p) => dot(p.x, p.y, 8, '#fff', '#ffa826', 3));
  }

  function drawObject(o, isSelected) {
    if (o.type === 'railway') { drawRailway(o, isSelected); return; }
    if (o.type === 'pedestrian') { drawPedestrian(o, isSelected); return; }
    if (o.type in SCREEN_TYPES) { drawScreen(o, isSelected); return; }
    if (o.type in RAMP_TYPES) { drawRamp(o, isSelected); return; }
    const at = toScreen(o.x, o.z);
    const forward = { x: Math.sin(o.r), y: Math.cos(o.r) };
    const right = { x: -Math.cos(o.r), y: Math.sin(o.r) };
    if (WALL_TYPES[o.type]) {
      const ends = spanEnds(o).map((p) => toScreen(p.x, p.z));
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
    // Who it is for: a beam falls on the drivers who can read it, and a car comes from there.
    const reach = isSelected ? HANDLE_DISTANCE : 44;
    const car = { x: at.x - forward.x * reach, y: at.y - forward.y * reach };
    const beam = ctx.createRadialGradient(at.x, at.y, 8, at.x, at.y, reach + 14);
    const tint = isSelected ? '255, 211, 92' : '255, 255, 255';
    beam.addColorStop(0, `rgba(${tint}, 0.75)`);
    beam.addColorStop(1, `rgba(${tint}, 0.08)`);
    const middle = Math.atan2(-forward.y, -forward.x);
    ctx.beginPath();
    ctx.moveTo(at.x, at.y);
    ctx.arc(at.x, at.y, reach + 14, middle - 0.36, middle + 0.36);
    ctx.closePath();
    ctx.fillStyle = beam;
    ctx.fill();
    if (isSelected) dot(car.x, car.y, 21, 'rgba(255, 168, 38, 0.3)', '#ffa826', 2);
    drawCar(car.x, car.y, o.r, isSelected ? 32 : 20, isSelected ? '#ffd35c' : '#e9f1f6');
    if (isSelected) caption(text('editor.trafficLabel'), car.x, car.y + (forward.y > 0.3 ? -32 : 32));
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
    const isSelected = (i) => selection?.kind === 'object' && selection.index === i;
    course.objects.forEach((o, i) => { if (o.type in RAMP_TYPES) drawObject(o, isSelected(i)); });
    drawRoute();
    course.objects.forEach((o, i) => { if (!(o.type in RAMP_TYPES)) drawObject(o, isSelected(i)); });
    drawStart();
  }

  /* ---------- Public API ---------- */

  return {
    camera,
    get isOpen() { return isOpen; },
    get course() { return getCourse(); },
    // `resumeAt`: where the vehicle is now, when coming back from a test drive.
    open(nextMap, initial, canPublish = true, resumeAt = null) {
      start = resumeAt;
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
