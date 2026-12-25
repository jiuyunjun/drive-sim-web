// Course documents: what the editor writes, the community shares and the simulator drives.
// Pure data and geometry, no DOM or three.js, so it can be tested in Node.
//
// Coordinates are metres on the ground plane, origin at the map centre, at `mapWidth`.
// `r` is a heading like the vehicle's: forward is (sin r, cos r), the driver's right is
// (-cos r, sin r). A sign or signal's heading is the direction of the traffic it faces.

export const COURSE_VERSION = 1;
export const COURSE_LIMITS = Object.freeze({
  routePoints: 200,
  objects: 150,
  name: 40,
  author: 20,
  message: 200,
  dataChars: 24000,
});

export const SIGN_KINDS = Object.freeze([
  'stop', 'slow', 'speed20', 'speed30', 'speed40', 'noEntry', 'left', 'right', 'straight', 'crosswalk',
]);
// Point obstacles fall over when touched; walls stop the vehicle.
export const POINT_TYPES = Object.freeze(['cone', 'pole']);
export const WALL_TYPES = Object.freeze({ fence: { depth: 0.4 }, block: { depth: 0.6 } });
// Tall enough to hide what is coming, for blind junctions. An arm of `len` runs from the
// corner along the heading, a second one of `len2` to its right (0 for a straight one), and
// `radius` rounds the corner off.
export const SCREEN_TYPES = Object.freeze({
  highwall: { depth: 0.2, len: 8, len2: 8, radius: 2, height: 2.2 },
  hedge: { depth: 0.9, len: 8, len2: 8, radius: 3, height: 2.2 },
});
export const SCREEN_LIMITS = Object.freeze({ minLen: 1, maxLen: 60, maxRadius: 20, minHeight: 1, maxHeight: 4 });
// Things to drive over. The course stays a flat drawing; these add a height to part of it.
// `run` is how much of each end is taken up by the climb.
export const RAMP_TYPES = Object.freeze({
  bridge: { len: 15, minLen: 5, maxLen: 30 }, // 一本橋: 30 cm wide, 5 cm high, as in the test
  slope: { len: 36, minLen: 12, maxLen: 80, width: 7, minWidth: 3, maxWidth: 20, height: 1.5, minHeight: 0.3, maxHeight: 3, top: 0.17, grade: 0.18 },
  // Open underneath: the course can pass over it and below it.
  overpass: { len: 110, minLen: 70, maxLen: 250, width: 7, minWidth: 3, maxWidth: 20, height: 4.5, minHeight: 3, maxHeight: 8, top: 0.34, grade: 0.14 },
});
// Things that move by themselves. `cycle` fields are seconds.
export const ACTOR_TYPES = Object.freeze({
  railway: { len: 40, minLen: 10, maxLen: 120, width: 7, minWidth: 3, maxWidth: 16, open: 20, closed: 16, offset: 0 },
  pedestrian: { len: 9, minLen: 3, maxLen: 40, wait: 5 },
});
const DECK_THICKNESS = 0.6;
const BRIDGE = Object.freeze({ width: 0.3, height: 0.05, run: 0.6 });
const STEP_UP = 0.6; // surfaces this far above the tyres still count as the same road
const HEADROOM = 1.9; // what a vehicle needs to fit under a deck
export const OBJECT_TYPES = Object.freeze(['sign', 'signal', ...POINT_TYPES, ...Object.keys(WALL_TYPES), ...Object.keys(SCREEN_TYPES), ...Object.keys(RAMP_TYPES), ...Object.keys(ACTOR_TYPES)]);

export const SIGNAL_DEFAULTS = Object.freeze({ green: 12, yellow: 3, red: 12, offset: 0 });
// Stop line painted beside a stop sign or signal: metres to the right of the post.
export const STOP_LINE = Object.freeze({ near: 0.5, far: 4.5 });

const round = (value) => Math.round(value * 100) / 100;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

export function emptyCourse(mapId = '', mapWidth = 80) {
  return { v: COURSE_VERSION, mapId, mapWidth, route: [], objects: [] };
}

export function isCourseEmpty(course) {
  return course.route.length < 2 && course.objects.length === 0;
}

// Anything can come out of the database or localStorage: keep only what is understood,
// clamped to sane ranges. Returns null when it is not a course at all.
export function sanitizeCourse(input) {
  if (!input || typeof input !== 'object' || input.v !== COURSE_VERSION) return null;
  if (typeof input.mapId !== 'string' || !isNumber(input.mapWidth)) return null;
  const mapWidth = clamp(input.mapWidth, 10, 1000);
  const inRange = (value) => isNumber(value) && Math.abs(value) <= 1000;

  const route = (Array.isArray(input.route) ? input.route : [])
    .filter((p) => Array.isArray(p) && inRange(p[0]) && inRange(p[1]))
    .slice(0, COURSE_LIMITS.routePoints)
    .map((p) => [round(p[0]), round(p[1])]);

  const objects = [];
  for (const raw of Array.isArray(input.objects) ? input.objects : []) {
    if (objects.length >= COURSE_LIMITS.objects) break;
    if (!raw || !OBJECT_TYPES.includes(raw.type) || !inRange(raw.x) || !inRange(raw.z)) continue;
    const object = { type: raw.type, x: round(raw.x), z: round(raw.z), r: round(isNumber(raw.r) ? raw.r % (Math.PI * 2) : 0) };
    if (raw.type === 'sign') object.kind = SIGN_KINDS.includes(raw.kind) ? raw.kind : 'stop';
    if (raw.type === 'signal') {
      const seconds = (key, min, max) => Math.round(clamp(isNumber(raw[key]) ? raw[key] : SIGNAL_DEFAULTS[key], min, max));
      object.green = seconds('green', 3, 90);
      object.yellow = seconds('yellow', 1, 10);
      object.red = seconds('red', 3, 90);
      object.offset = seconds('offset', 0, 190);
    }
    if (Object.hasOwn(WALL_TYPES, raw.type)) object.len = round(clamp(isNumber(raw.len) ? raw.len : 2, 1, 80));
    if (Object.hasOwn(SCREEN_TYPES, raw.type)) {
      const spec = SCREEN_TYPES[raw.type], { minLen, maxLen, maxRadius, minHeight, maxHeight } = SCREEN_LIMITS;
      const value = (key) => (isNumber(raw[key]) ? raw[key] : spec[key]);
      object.len = round(clamp(value('len'), minLen, maxLen));
      object.len2 = value('len2') < minLen ? 0 : round(clamp(value('len2'), minLen, maxLen));
      object.radius = round(clamp(value('radius'), 0, maxRadius));
      object.height = round(clamp(value('height'), minHeight, maxHeight));
    }
    if (Object.hasOwn(RAMP_TYPES, raw.type)) {
      const { len, minLen, maxLen, width, minWidth, maxWidth, height, minHeight, maxHeight, top, grade } = RAMP_TYPES[raw.type];
      object.len = round(clamp(isNumber(raw.len) ? raw.len : len, minLen, maxLen));
      if (width) {
        object.width = round(clamp(isNumber(raw.width) ? raw.width : width, minWidth, maxWidth));
        // A short slope cannot be a high one: nothing steeper than a car could climb.
        const highest = object.len * (1 - top) / 2 * grade;
        object.height = Math.floor(clamp(isNumber(raw.height) ? raw.height : height, minHeight, Math.min(maxHeight, highest)) * 100) / 100;
      }
    }
    if (Object.hasOwn(ACTOR_TYPES, raw.type)) {
      const spec = ACTOR_TYPES[raw.type];
      const within = (key, min, max) => round(clamp(isNumber(raw[key]) ? raw[key] : spec[key], min, max));
      object.len = within('len', spec.minLen, spec.maxLen);
      if (raw.type === 'railway') {
        object.width = within('width', spec.minWidth, spec.maxWidth);
        object.open = Math.round(within('open', 5, 90));
        object.closed = Math.round(within('closed', 12, 60));
        object.offset = Math.round(within('offset', 0, 150));
      } else object.wait = Math.round(within('wait', 0, 60));
    }
    objects.push(object);
  }
  const course = { v: COURSE_VERSION, mapId: input.mapId.slice(0, 80), mapWidth, route, objects };
  // The published course a draft was started from; publishing it extends that course's history.
  if (/^[\w-]{1,64}$/.test(input.base?.id ?? '')) course.base = { id: input.base.id, name: String(input.base.name ?? '').slice(0, COURSE_LIMITS.name) };
  return course;
}

export function parseCourse(json) {
  if (typeof json !== 'string' || json.length > COURSE_LIMITS.dataChars) return null;
  try {
    return sanitizeCourse(JSON.parse(json));
  } catch {
    return null;
  }
}

// Resizing the map moves everything drawn on it; wall lengths follow, posts keep their size.
export function scaleCourse(course, mapWidth) {
  const k = mapWidth / course.mapWidth;
  if (!(k > 0) || k === 1) return course;
  return {
    ...course,
    mapWidth,
    route: course.route.map(([x, z]) => [x * k, z * k]),
    objects: course.objects.map((o) => ({
      ...o, x: o.x * k, z: o.z * k,
      // The narrow bridge has a standard size; everything else covers the same part of the map.
      ...(o.len && o.type !== 'bridge' ? { len: o.len * k } : {}),
      ...(o.width ? { width: o.width * k } : {}),
      ...(o.type in SCREEN_TYPES ? { len2: o.len2 * k, radius: o.radius * k } : {}),
    })),
  };
}

// What changed between two versions, for the edit history. Counts are per object type.
export function diffCourses(before, after) {
  const next = scaleCourse(after, before.mapWidth);
  const isSame = (a, b) => ['kind', 'green', 'yellow', 'red', 'offset', 'height', 'open', 'closed', 'wait'].every((key) => a[key] === b[key])
    && Math.hypot(a.x - b.x, a.z - b.z) < 0.05 && Math.abs(a.r - b.r) < 0.02 && ['len', 'len2', 'radius', 'width'].every((key) => Math.abs((a[key] ?? 0) - (b[key] ?? 0)) < 0.05);
  const left = before.objects.slice();
  const take = (object, matches) => {
    const index = left.findIndex((candidate) => candidate.type === object.type && matches(candidate));
    if (index >= 0) left.splice(index, 1);
    return index >= 0;
  };
  const changed = next.objects.filter((object) => !take(object, (candidate) => isSame(candidate, object)));
  // Same type but not identical: it was moved or adjusted rather than replaced.
  const added = changed.filter((object) => !take(object, () => true));
  const count = (objects) => objects.reduce((counts, { type }) => ({ ...counts, [type]: (counts[type] ?? 0) + 1 }), {});
  return {
    added: count(added),
    removed: count(left),
    moved: changed.length - added.length,
    routeChanged: before.route.length !== next.route.length
      || before.route.some(([x, z], i) => Math.hypot(x - next.route[i][0], z - next.route[i][1]) > 0.05),
  };
}

export function signalPhase(signal, seconds) {
  const cycle = signal.green + signal.yellow + signal.red;
  const at = (((seconds + signal.offset) % cycle) + cycle) % cycle;
  if (at < signal.green) return 'green';
  return at < signal.green + signal.yellow ? 'yellow' : 'red';
}

/* ---------- Route ---------- */

// Smooth curve through the waypoints, resampled at an even spacing.
export function sampleRoute(points, step = 1) {
  if (points.length < 2) return points.map(([x, z]) => ({ x, z }));
  const dense = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const p1 = points[i], p2 = points[i + 1];
    const p0 = points[i - 1] ?? p1, p3 = points[i + 2] ?? p2;
    // Tangents limited by the segment itself keep uneven spacing from overshooting.
    const length = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const tangent = (a, b) => {
      const dx = b[0] - a[0], dz = b[1] - a[1], d = Math.hypot(dx, dz) || 1;
      return [dx / d * length, dz / d * length];
    };
    const m1 = tangent(p0, p2), m2 = tangent(p1, p3);
    const pieces = Math.max(2, Math.ceil(length / (step * 0.5)));
    for (let k = 0; k < pieces; k += 1) {
      const t = k / pieces, t2 = t * t, t3 = t2 * t;
      const a = 2 * t3 - 3 * t2 + 1, b = t3 - 2 * t2 + t, c = -2 * t3 + 3 * t2, d = t3 - t2;
      dense.push({
        x: a * p1[0] + b * m1[0] + c * p2[0] + d * m2[0],
        z: a * p1[1] + b * m1[1] + c * p2[1] + d * m2[1],
      });
    }
  }
  const last = points[points.length - 1];
  dense.push({ x: last[0], z: last[1] });

  const samples = [dense[0]];
  let carried = 0;
  for (let i = 1; i < dense.length; i += 1) {
    const a = dense[i - 1], b = dense[i];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    let at = step - carried;
    while (at <= length) {
      samples.push({ x: a.x + (b.x - a.x) * at / length, z: a.z + (b.z - a.z) * at / length });
      at += step;
    }
    carried = length - (at - step);
  }
  const end = samples[samples.length - 1];
  if (Math.hypot(end.x - last[0], end.z - last[1]) > step * 0.25) samples.push({ x: last[0], z: last[1] });
  return samples;
}

export function routeLength(samples) {
  let total = 0;
  for (let i = 1; i < samples.length; i += 1) total += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].z - samples[i - 1].z);
  return total;
}

// Ramer-Douglas-Peucker: turns a freehand stroke into a handful of editable waypoints.
export function simplifyStroke(points, tolerance) {
  if (points.length < 3) return points.slice();
  const [ax, az] = points[0], [bx, bz] = points[points.length - 1];
  const dx = bx - ax, dz = bz - az, lengthSq = dx * dx + dz * dz;
  let worst = 0, index = 0;
  for (let i = 1; i < points.length - 1; i += 1) {
    const [px, pz] = points[i];
    const t = lengthSq ? clamp(((px - ax) * dx + (pz - az) * dz) / lengthSq, 0, 1) : 0;
    const distance = Math.hypot(px - ax - t * dx, pz - az - t * dz);
    if (distance > worst) { worst = distance; index = i; }
  }
  if (worst <= tolerance) return [points[0], points[points.length - 1]];
  return [
    ...simplifyStroke(points.slice(0, index + 1), tolerance).slice(0, -1),
    ...simplifyStroke(points.slice(index), tolerance),
  ];
}

export function getRouteStartPose(course) {
  if (course.route.length < 2) return null;
  const samples = sampleRoute(course.route, 1);
  const ahead = samples[Math.min(3, samples.length - 1)];
  return { x: samples[0].x, z: samples[0].z, heading: Math.atan2(ahead.x - samples[0].x, ahead.z - samples[0].z) };
}

// Progress only moves forward and only a little way ahead of where the driver has been,
// so crossing a later part of the route does not skip the middle.
export function advanceRoute(samples, index, x, z, { reach = 5, lookAhead = 12 } = {}) {
  let next = index;
  for (let i = index; i <= Math.min(index + lookAhead, samples.length - 1); i += 1) {
    if (Math.hypot(samples[i].x - x, samples[i].z - z) <= reach) next = i;
  }
  return next;
}

/* ---------- Collisions ---------- */

// Offset of a world point in an oriented frame: `along` its heading, `right` of it.
function toLocal(x, z, frame) {
  const dx = x - frame.x, dz = z - frame.z, sin = Math.sin(frame.r), cos = Math.cos(frame.r);
  return { along: dx * sin + dz * cos, right: -dx * cos + dz * sin };
}

// box: { x, z, r, halfLength, halfWidth }
export function circleHitsBox(x, z, radius, box) {
  const { along, right } = toLocal(x, z, box);
  return Math.hypot(Math.max(Math.abs(along) - box.halfLength, 0), Math.max(Math.abs(right) - box.halfWidth, 0)) < radius;
}

export function boxesOverlap(a, b) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const axesOf = (box) => [[Math.sin(box.r), Math.cos(box.r)], [-Math.cos(box.r), Math.sin(box.r)]];
  const [aF, aR] = axesOf(a), [bF, bR] = axesOf(b);
  const reach = (box, f, r, [x, z]) => (
    box.halfLength * Math.abs(f[0] * x + f[1] * z) + box.halfWidth * Math.abs(r[0] * x + r[1] * z)
  );
  return [aF, aR, bF, bR].every((axis) => (
    Math.abs(dx * axis[0] + dz * axis[1]) < reach(a, aF, aR, axis) + reach(b, bF, bR, axis)
  ));
}

/* ---------- Bridges and slopes ---------- */

export function rampSize(object) {
  if (object.type === 'bridge') return { ...BRIDGE, len: object.len };
  return { width: object.width, height: object.height, len: object.len, run: object.len * (1 - RAMP_TYPES[object.type].top) / 2 };
}

// Underside of a ramp where its surface is `height` up: the ground, unless it is open below.
export function rampUnderside(object, height) {
  return object.type === 'overpass' && height - DECK_THICKNESS > HEADROOM ? height - DECK_THICKNESS : 0;
}

// Columns along both edges of an overpass, leaving out any that would stand in the way of
// the route passing underneath.
export function overpassColumns(object, route = []) {
  const columns = [];
  const { len, width } = object, side = width / 2 - 0.45, sin = Math.sin(object.r), cos = Math.cos(object.r);
  const spacing = 16, count = Math.floor(len / 2 / spacing + 0.5);
  for (let i = -count; i < count; i += 1) {
    const along = (i + 0.5) * spacing, underside = rampUnderside(object, rampProfile(object, along));
    if (!underside) continue;
    for (const right of [-side, side]) {
      const x = object.x + sin * along - cos * right, z = object.z + cos * along + sin * right;
      if (!route.some((p) => p.level < underside - 1 && Math.hypot(p.x - x, p.z - z) < 3)) columns.push({ x, z, height: underside });
    }
  }
  return columns;
}

// Height share at distance `t` (0..1) up the climb: a straight grade eased in and out.
function climb(t) {
  const ease = 0.18, grade = 1 / (1 - ease);
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  if (t < ease) return grade * t * t / (2 * ease);
  if (t > 1 - ease) return 1 - grade * (1 - t) ** 2 / (2 * ease);
  return grade * (t - ease / 2);
}

// `along` is measured from the middle, in the object's own heading.
export function rampProfile(object, along) {
  const { len, run, height } = rampSize(object);
  return height * climb((len / 2 - Math.abs(along)) / run);
}

export function groundHeight(ramps, x, z) {
  let height = 0;
  for (const ramp of ramps) {
    const { along, right } = toLocal(x, z, ramp);
    if (Math.abs(right) <= rampSize(ramp).width / 2 && Math.abs(along) < ramp.len / 2) height = Math.max(height, rampProfile(ramp, along));
  }
  return height;
}

// The road surface for a tyre that is now at height `level`. Where roads cross on two levels
// that decides which one it is on. `blocked`: something solid there is too low to pass under.
export function surfaceAt(ramps, x, z, level) {
  let y = 0, blocked = false;
  for (const ramp of ramps) {
    const { along, right } = toLocal(x, z, ramp);
    if (Math.abs(right) > rampSize(ramp).width / 2 || Math.abs(along) >= ramp.len / 2) continue;
    const height = rampProfile(ramp, along);
    if (height <= level + STEP_UP) y = Math.max(y, height);
    else if (rampUnderside(ramp, height) < level + HEADROOM) blocked = true;
  }
  return { y, blocked };
}

// Height of a vehicle put down here without having driven: the ground if there is room.
export function restingLevel(ramps, x, z) {
  const { y, blocked } = surfaceAt(ramps, x, z, 0);
  return blocked ? groundHeight(ramps, x, z) : y;
}

// Lowest thing overhead, or Infinity.
export function ceilingAt(ramps, x, z, level) {
  let ceiling = Infinity;
  for (const ramp of ramps) {
    const { along, right } = toLocal(x, z, ramp);
    if (Math.abs(right) > rampSize(ramp).width / 2 + 0.5 || Math.abs(along) >= ramp.len / 2) continue;
    const underside = rampUnderside(ramp, rampProfile(ramp, along));
    if (underside > level + HEADROOM * 0.9) ceiling = Math.min(ceiling, underside);
  }
  return ceiling;
}

// Follows a sampled route from its start, so that it climbs an overpass it enters by the
// ramp and stays on the ground where it goes underneath.
export function routeLevels(ramps, samples) {
  let level = null;
  return samples.map(({ x, z }) => {
    if (level === null) level = restingLevel(ramps, x, z);
    else {
      const { y, blocked } = surfaceAt(ramps, x, z, level);
      level = blocked ? groundHeight(ramps, x, z) : y;
    }
    return level;
  });
}

/* ---------- Level crossings and pedestrians ---------- */

export const CROSSING = Object.freeze({ arm: 3.4, stopLine: 5, trainLength: 34, trainWidth: 2.8 });
const LOWERING = 5, RAISING = 2;

// lowered: 0 (open) to 1 (down). train: metres along the track from the crossing, or null.
export function crossingState(object, seconds) {
  const cycle = object.open + object.closed;
  const at = (((seconds + object.offset) % cycle) + cycle) % cycle - object.open;
  if (at < 0) return { warning: false, lowered: 0, train: null };
  const passing = (at - LOWERING) / (object.closed - LOWERING - RAISING);
  const reach = object.len / 2 + CROSSING.trainLength / 2 + 20;
  return {
    warning: at < object.closed - RAISING,
    // Two seconds of bells before the arms move.
    lowered: clamp(Math.min((at - 2) / (LOWERING - 2), (object.closed - at) / RAISING), 0, 1),
    train: passing > 0 && passing < 1 ? (passing * 2 - 1) * reach : null,
  };
}

// What stands in the way at a crossing, for a vehicle going `travel` metres along its heading.
export function crossingObstacles(object, state, travel) {
  const boxes = [];
  const sin = Math.sin(object.r), cos = Math.cos(object.r);
  if (state.lowered > 0.5) {
    for (const side of [-1, 1]) {
      // An arm keeps you out but never traps you between the two.
      if (travel * side >= 0) continue;
      boxes.push({ x: object.x + sin * CROSSING.arm * side, z: object.z + cos * CROSSING.arm * side, r: object.r, halfLength: 0.1, halfWidth: object.width / 2 });
    }
  }
  if (state.train !== null) boxes.push({ x: object.x - cos * state.train, z: object.z + sin * state.train, r: object.r, halfLength: CROSSING.trainWidth / 2, halfWidth: CROSSING.trainLength / 2 });
  return boxes;
}

const WALKING_SPEED = 1.25;
// Someone who waits, crosses, waits and comes back. `along` is measured from the middle.
export function pedestrianState(object, seconds) {
  const crossing = object.len / WALKING_SPEED, half = crossing + object.wait;
  const at = ((seconds % (half * 2)) + half * 2) % (half * 2);
  const way = at < half ? 1 : -1, walked = clamp((at % half) - object.wait, 0, crossing);
  const along = way * (walked * WALKING_SPEED - object.len / 2);
  return { along, way, walking: (at % half) > object.wait, x: object.x + Math.sin(object.r) * along, z: object.z + Math.cos(object.r) * along };
}

// Closest point of a sampled route, for joining it part-way.
export function nearestSample(samples, x, z) {
  let best = Infinity, index = -1;
  samples.forEach((p, i) => {
    const distance = Math.hypot(p.x - x, p.z - z);
    if (distance < best) { best = distance; index = i; }
  });
  return { index, distance: best };
}

// Centre line of a high wall or hedge from the end of one arm to the end of the other, as
// [along the heading, to its right] from the corner. Round corners come out as short steps.
export function screenPath({ len, len2, radius }) {
  if (!len2) return [[len, 0], [0, 0]];
  const r = Math.min(radius, len, len2);
  if (r < 0.1) return [[len, 0], [0, 0], [0, len2]];
  const steps = Math.max(4, Math.ceil(r * Math.PI / 2 / 0.6));
  const arc = Array.from({ length: steps + 1 }, (_, i) => { const a = i / steps * Math.PI / 2; return [r - r * Math.sin(a), r - r * Math.cos(a)]; });
  return [...(len - r > 0.05 ? [[len, 0]] : []), ...arc, ...(len2 - r > 0.05 ? [[0, len2]] : [])];
}

export function screenPoint(object, [along, right]) {
  const sin = Math.sin(object.r), cos = Math.cos(object.r);
  return { x: object.x + sin * along - cos * right, z: object.z + cos * along + sin * right };
}

export function screenBoxes(object) {
  const points = screenPath(object).map((point) => screenPoint(object, point));
  return points.slice(1).map((b, i) => {
    const a = points[i];
    return { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, r: Math.atan2(b.x - a.x, b.z - a.z), halfLength: Math.hypot(b.x - a.x, b.z - a.z) / 2, halfWidth: SCREEN_TYPES[object.type].depth / 2 };
  });
}

// The corner, heading and arm lengths of a right-angled screen from its two ends and corner.
export function screenFromCorner(a, b, corner) {
  const heading = (p) => Math.atan2(p.x - corner.x, p.z - corner.z), reach = (p) => Math.hypot(p.x - corner.x, p.z - corner.z);
  // The second arm has to be on the right of the first; otherwise start from the other end.
  const r = heading(a), isRight = -(b.x - corner.x) * Math.cos(r) + (b.z - corner.z) * Math.sin(r) >= 0;
  const [first, second] = isRight ? [a, b] : [b, a];
  return { x: corner.x, z: corner.z, r: heading(first), len: reach(first), len2: reach(second) };
}

// A wall runs along the right-hand axis of its heading, centred on x, z.
export function wallBox(object) {
  return { x: object.x, z: object.z, r: object.r, halfLength: WALL_TYPES[object.type].depth / 2, halfWidth: object.len / 2 };
}
