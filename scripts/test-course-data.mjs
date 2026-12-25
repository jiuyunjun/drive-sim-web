import assert from 'node:assert/strict';
import {
  COURSE_LIMITS, advanceRoute, boxesOverlap, circleHitsBox, crossesStopLine, emptyCourse, getRouteStartPose, isCourseEmpty,
  parseCourse, routeLength, sampleRoute, sanitizeCourse, scaleCourse, signalPhase, simplifyStroke, stopLinePosition, wallBox,
} from '../public/assets/course-data.js';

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

// Stop lines: heading 0 drives toward +z and the lane is on the driver's right (-x).
const stop = { x: 0, z: 0, r: 0 };
const at = (x, z, heading = 0) => stopLinePosition(stop, x, z, heading);
assert.ok(crossesStopLine(at(-2, -0.2), at(-2, 0.1)));
assert.ok(!crossesStopLine(at(2, -0.2), at(2, 0.1)), 'wrong side of the post');
assert.ok(!crossesStopLine(at(-2, 0.2, Math.PI), at(-2, -0.1, Math.PI)), 'oncoming traffic is not bound by it');
assert.ok(!crossesStopLine(at(-2, -40), at(-2, 5)), 'a teleport is not a violation');
console.log('Course sanitising, scaling, signals, route sampling, collisions and stop lines passed.');
