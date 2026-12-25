import assert from 'node:assert/strict';
import {
  COURSE_LIMITS, advanceRoute, boxesOverlap, circleHitsBox, diffCourses, emptyCourse, getRouteStartPose, isCourseEmpty,
  parseCourse, routeLength, sampleRoute, sanitizeCourse, scaleCourse, signalPhase, simplifyStroke, wallBox,
} from '../public/assets/course-data.js';
import { selectTiles, tileRect } from '../public/assets/ground-tiles.js';

const near = (a, b, tolerance = 0.05) => assert.ok(Math.abs(a - b) <= tolerance, `${a} is not within ${tolerance} of ${b}`);

// Untrusted input
assert.equal(sanitizeCourse(null), null);
assert.equal(sanitizeCourse({ v: 99, mapId: 'a', mapWidth: 100 }), null);
assert.equal(parseCourse('{broken'), null);
assert.equal(parseCourse('x'.repeat(COURSE_LIMITS.dataChars + 1)), null);
const dirty = sanitizeCourse({
  v: 1, mapId: 'm', mapWidth: 1e9, extra: 'dropped',
  route: [[0, 0], [NaN, 1], 'no', [5, 1e7], [3.14159, 2]],
  objects: [
    { type: 'script', x: 0, z: 0 }, { type: 'toString', x: 0, z: 0 }, null, { type: 'sign', kind: '<img>', x: 1, z: 2 },
    { type: 'signal', x: 0, z: 0, green: -5, red: 1e9 }, { type: 'fence', x: 0, z: 0, len: 1e9, html: '<b>' },
  ],
});
assert.equal(dirty.mapWidth, 1000);
assert.deepEqual(dirty.route, [[0, 0], [3.14, 2]]);
assert.deepEqual(dirty.objects.map((o) => o.type), ['sign', 'signal', 'fence']);
assert.equal(dirty.objects[0].kind, 'stop');
assert.deepEqual([dirty.objects[1].green, dirty.objects[1].yellow, dirty.objects[1].red], [3, 3, 90]);
assert.deepEqual(Object.keys(dirty.objects[2]).sort(), ['len', 'r', 'type', 'x', 'z']);
assert.deepEqual(parseCourse(JSON.stringify(dirty)), dirty, 'sanitising is stable across a round trip');

// A course filled to its limits still fits in one document.
const full = sanitizeCourse({
  v: 1, mapId: 'm'.repeat(80), mapWidth: 1000,
  route: Array.from({ length: 999 }, () => [-999.99, -999.99]),
  objects: Array.from({ length: 999 }, () => ({ type: 'signal', x: -999.99, z: -999.99, r: -6.28, green: 90, yellow: 10, red: 90, offset: 190 })),
});
assert.equal(full.route.length, COURSE_LIMITS.routePoints);
assert.equal(full.objects.length, COURSE_LIMITS.objects);
assert.ok(JSON.stringify(full).length <= COURSE_LIMITS.dataChars, `full course is ${JSON.stringify(full).length} chars`);

// Scaling with the map
const scaled = scaleCourse({ ...emptyCourse('m', 100), route: [[10, 20]], objects: [{ type: 'fence', x: 1, z: 2, r: 0, len: 4 }] }, 200);
assert.deepEqual(scaled.route, [[20, 40]]);
assert.equal(scaled.objects[0].len, 8);
assert.ok(isCourseEmpty(emptyCourse()));

// Signal cycle
const signal = { green: 10, yellow: 3, red: 7, offset: 0 };
assert.deepEqual(
  [0, 9.9, 10, 12.9, 13, 19.9, 20].map((s) => signalPhase(signal, s)),
  ['green', 'green', 'yellow', 'yellow', 'red', 'red', 'green']
);
assert.equal(signalPhase({ ...signal, offset: 13 }, 0), 'red');

// Route sampling
const straight = sampleRoute([[0, 0], [0, 10]], 1);
near(routeLength(straight), 10);
assert.equal(straight.length, 11);
const bend = sampleRoute([[0, 0], [0, 50], [50, 50]], 1);
for (let i = 1; i < bend.length - 1; i += 1) near(Math.hypot(bend[i].x - bend[i - 1].x, bend[i].z - bend[i - 1].z), 1, 0.06);
assert.ok(bend.every((p) => p.x > -8 && p.z < 58), 'the curve stays close to its waypoints');
assert.deepEqual([bend.at(-1).x, bend.at(-1).z], [50, 50]);
assert.ok(sampleRoute([[1, 1], [1, 1], [1, 1]], 1).every((p) => Number.isFinite(p.x)), 'repeated points');
near(getRouteStartPose({ route: [[0, 0], [10, 0]] }).heading, Math.PI / 2);
assert.equal(getRouteStartPose({ route: [[0, 0]] }), null);
const stroke = Array.from({ length: 101 }, (_, i) => (i <= 50 ? [0, i] : [i - 50, 50]));
assert.deepEqual(simplifyStroke(stroke, 0.5), [[0, 0], [0, 50], [50, 50]]);

// Progress cannot be skipped by cutting across to a later part of the route.
const line = sampleRoute([[0, 0], [0, 100]], 1);
assert.equal(advanceRoute(line, 0, 0, 80), 0);
let progress = 0;
for (let z = 0; z <= 100; z += 1) progress = advanceRoute(line, progress, 1, z);
assert.equal(progress, line.length - 1);

// Collisions
const car = { x: 0, z: 0, r: 0, halfLength: 2.2, halfWidth: 0.9 };
assert.ok(circleHitsBox(0, 2.3, 0.2, car));
assert.ok(!circleHitsBox(0, 2.5, 0.2, car));
assert.ok(!circleHitsBox(1.2, 0, 0.2, car));
assert.ok(circleHitsBox(2.3, 0, 0.2, { ...car, r: Math.PI / 2 }), 'follows the heading');
const fence = (x, z, r, len) => wallBox({ type: 'fence', x, z, r, len });
assert.ok(boxesOverlap(car, fence(0, 2.3, 0, 6)));
assert.ok(!boxesOverlap(car, fence(0, 2.6, 0, 6)));
assert.ok(!boxesOverlap(car, fence(1.5, 0, Math.PI / 2, 6)));
assert.ok(boxesOverlap(car, fence(1.0, 0, Math.PI / 2, 6)));

// Edit history
const base = { ...emptyCourse('m', 100), route: [[0, 0], [10, 0]], objects: [{ type: 'cone', x: 1, z: 1, r: 0 }, { type: 'cone', x: 2, z: 2, r: 0 }, { type: 'sign', kind: 'stop', x: 5, z: 5, r: 0 }] };
assert.deepEqual(diffCourses(base, base), { added: {}, removed: {}, moved: 0, routeChanged: false });
const same = diffCourses(base, scaleCourse(base, 200));
assert.deepEqual([same.moved, same.routeChanged], [0, false], 'a different map width alone is no change');
const edited = { ...base, route: [[0, 0], [10, 5]], objects: [base.objects[1], { ...base.objects[2], kind: 'slow' }, { type: 'fence', x: 0, z: 0, r: 0, len: 3 }, { type: 'fence', x: 9, z: 0, r: 0, len: 3 }] };
assert.deepEqual(diffCourses(base, edited), { added: { fence: 2 }, removed: { cone: 1 }, moved: 1, routeChanged: true });
assert.deepEqual(sanitizeCourse({ ...base, base: { id: 'abc', name: 'x'.repeat(99), html: 1 } }).base, { id: 'abc', name: 'x'.repeat(COURSE_LIMITS.name) });
assert.equal(sanitizeCourse({ ...base, base: { id: '../x' } }).base, undefined);

// Map tiles
const meta = { width: 8192, height: 4665, size: 1024, gutter: 8 };
assert.deepEqual(tileRect(meta, 7, 4), { left: 7168, top: 4096, right: 8192, bottom: 4665 });
const nearest = selectTiles(meta, 550, 0, 0, 100, 12);
assert.ok(nearest.length <= 12 && nearest.slice(0, 2).every((tile) => tile.row === 2 && [3, 4].includes(tile.col)), 'starts under the vehicle');
assert.equal(selectTiles(meta, 550, -275, -156, 1, 12)[0].key, '0_0');
assert.equal(selectTiles(meta, 550, 0, 0, 1e4, 99).length, 40);
assert.equal(selectTiles(meta, 550, 5000, 0, 50, 12).length, 0);
console.log('Course sanitising, scaling, history, signals, route sampling, collisions and map tiles passed.');
