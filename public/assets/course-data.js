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
  dataChars: 20000,
});

export const SIGN_KINDS = Object.freeze([
  'stop', 'slow', 'speed20', 'speed30', 'speed40', 'noEntry', 'left', 'right', 'straight', 'crosswalk',
]);
// Point obstacles fall over when touched; walls stop the vehicle.
export const POINT_TYPES = Object.freeze(['cone', 'pole']);
export const WALL_TYPES = Object.freeze({ fence: { depth: 0.4 }, block: { depth: 0.6 } });
// Things to drive over. The course stays a flat drawing; these add a height to part of it.
// `run` is how much of each end is taken up by the climb.
export const RAMP_TYPES = Object.freeze({
  bridge: { len: 15, minLen: 5, maxLen: 30 }, // 一本橋: 30 cm wide, 5 cm high, as in the test
  slope: { len: 36, minLen: 12, maxLen: 80, width: 7, minWidth: 3, maxWidth: 20, height: 1.5 },
});
const BRIDGE = Object.freeze({ width: 0.3, height: 0.05, run: 0.6 });
const SLOPE_TOP_SHARE = 0.17;
const MAX_GRADE = 0.18;
export const OBJECT_TYPES = Object.freeze(['sign', 'signal', ...POINT_TYPES, ...Object.keys(WALL_TYPES), ...Object.keys(RAMP_TYPES)]);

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
    if (Object.hasOwn(RAMP_TYPES, raw.type)) {
      const { len, minLen, maxLen, width, minWidth, maxWidth, height } = RAMP_TYPES[raw.type];
      object.len = round(clamp(isNumber(raw.len) ? raw.len : len, minLen, maxLen));
      if (raw.type === 'slope') {
        object.width = round(clamp(isNumber(raw.width) ? raw.width : width, minWidth, maxWidth));
        // A short slope cannot be a high one: nothing steeper than a car could climb.
        const highest = object.len * (1 - SLOPE_TOP_SHARE) / 2 * MAX_GRADE;
        object.height = Math.floor(clamp(isNumber(raw.height) ? raw.height : height, 0.3, Math.min(3, highest)) * 100) / 100;
      }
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
    })),
  };
}

// What changed between two versions, for the edit history. Counts are per object type.
export function diffCourses(before, after) {
  const next = scaleCourse(after, before.mapWidth);
  const isSame = (a, b) => ['kind', 'green', 'yellow', 'red', 'offset', 'height'].every((key) => a[key] === b[key])
    && Math.hypot(a.x - b.x, a.z - b.z) < 0.05 && Math.abs(a.r - b.r) < 0.02 && Math.abs((a.len ?? 0) - (b.len ?? 0)) < 0.05;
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
  return { width: object.width, height: object.height, len: object.len, run: object.len * (1 - SLOPE_TOP_SHARE) / 2 };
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

// Closest point of a sampled route, for joining it part-way.
export function nearestSample(samples, x, z) {
  let best = Infinity, index = -1;
  samples.forEach((p, i) => {
    const distance = Math.hypot(p.x - x, p.z - z);
    if (distance < best) { best = distance; index = i; }
  });
  return { index, distance: best };
}

// A wall runs along the right-hand axis of its heading, centred on x, z.
export function wallBox(object) {
  return { x: object.x, z: object.z, r: object.r, halfLength: WALL_TYPES[object.type].depth / 2, halfWidth: object.len / 2 };
}
