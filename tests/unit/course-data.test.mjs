import assert from 'node:assert/strict';
import {
  COURSE_LIMITS, advanceRoute, boxesOverlap, ceilingAt, circleHitsBox, crossingObstacles, crossingState, diffCourses, emptyCourse, groundHeight, nearestSample, overpassColumns, pedestrianState, rampProfile, restingLevel, routeLevels, screenBoxes, screenFromCorner, screenPath, surfaceAt, getRouteStartPose, isCourseEmpty,
  parseCourse, routeLength, sampleRoute, sanitizeCourse, scaleCourse, signalPhase, simplifyStroke, wallBox,
} from '../../public/assets/course-data.js';
import { readFileSync } from 'node:fs';
import { MAP_PLACES, PREFECTURES, REGIONS, MERGED_MAPS, currentMapId, filterMaps } from '../../public/assets/map-regions.js';
import { selectTiles, tileRect } from '../../public/assets/ground-tiles.js';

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

for (const extra of [{ type: 'highwall', len: 59.99, len2: 59.99, radius: 19.99, height: 3.99 }, { type: 'railway', len: 119.99, width: 15.99, open: 90, closed: 60, offset: 150 }, { type: 'overpass', len: 249.99, width: 19.99, height: 7.99 }]) {
  const busy = sanitizeCourse({ v: 1, mapId: 'm'.repeat(80), mapWidth: 1000, route: full.route, objects: Array.from({ length: 150 }, () => ({ x: -999.99, z: -999.99, r: -6.28, ...extra })) });
  assert.equal(busy.objects.length, 150);
  assert.ok(JSON.stringify(busy).length <= COURSE_LIMITS.dataChars, `${extra.type}: ${JSON.stringify(busy).length} chars`);
}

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

// Bridges and slopes
const [bridge, slope, steep] = sanitizeCourse({ v: 1, mapId: 'm', mapWidth: 100, objects: [{ type: 'bridge', x: 0, z: 0, r: 0 }, { type: 'slope', x: 50, z: 0, r: Math.PI / 2 }, { type: 'slope', x: 0, z: 0, len: 12, height: 99 }] }).objects;
assert.equal(groundHeight([bridge], 0, 0), 0.05);
assert.equal(groundHeight([bridge], 0.2, 0), 0, 'the bridge is 30 cm wide');
assert.equal(groundHeight([bridge], 0, 8), 0);
near(groundHeight([slope], 50, 0), 1.5, 1e-9);
assert.equal(groundHeight([slope], 50, 4), 0, 'beside the slope');
assert.ok(groundHeight([slope], 40, 0) > 0.3 && groundHeight([slope], 40, 0) < 1.5, 'follows its heading');
assert.ok(steep.height <= 0.9);
let steepest = 0;
for (const ramp of [slope, steep]) for (let a = -ramp.len / 2; a < ramp.len / 2; a += 0.05) steepest = Math.max(steepest, Math.abs(rampProfile(ramp, a + 0.05) - rampProfile(ramp, a)) / 0.05);
assert.ok(steepest < 0.23, `grade ${steepest}`);
assert.equal(scaleCourse({ ...emptyCourse('m', 100), objects: [bridge] }, 200).objects[0].len, 15);
assert.equal(nearestSample(sampleRoute([[0, 0], [0, 100]], 1), 2, 40).index, 40);

// Two levels: an overpass along z with a road under it along x
const [overpass, short] = sanitizeCourse({ v: 1, mapId: 'm', mapWidth: 400, objects: [{ type: 'overpass', x: 0, z: 0, r: 0 }, { type: 'overpass', x: 0, z: 0, len: 1, height: 99 }] }).objects;
assert.equal(overpass.height, 4.5);
assert.ok(short.len === 70 && short.height >= 3 && short.height < 3.4, 'a short one is lower');
assert.deepEqual(surfaceAt([overpass], 0, 0, 0), { y: 0, blocked: false }, 'room to pass underneath');
assert.deepEqual(surfaceAt([overpass], 0, 0, 4.4), { y: 4.5, blocked: false }, 'on the deck');
assert.equal(surfaceAt([overpass], 0, 38, 0).blocked, true, 'the low end of the ramp is solid');
assert.equal(surfaceAt([slope], 50, 0, 0).blocked, true, 'nobody drives under a slope');
near(restingLevel([slope], 50, 0), 1.5, 1e-9);
assert.equal(restingLevel([overpass], 0, 0), 0);
assert.ok(ceilingAt([overpass], 0, 0, 0) < 4.5 && ceilingAt([overpass], 0, 0, 4.5) === Infinity);
const over = routeLevels([overpass], sampleRoute([[0, -70], [0, 70]], 1)), under = routeLevels([overpass], sampleRoute([[-40, 0], [40, 0]], 1));
near(Math.max(...over), 4.5, 1e-9);
assert.equal(over.at(-1), 0);
assert.ok(under.every((y) => y === 0));
// One route that goes over and then loops back underneath
const loop = sampleRoute([[0, -70], [0, 0], [0, 70], [40, 70], [40, 0], [-40, 0]], 1), levels = routeLevels([overpass], loop);
near(Math.max(...levels), 4.5, 1e-9);
assert.equal(levels[nearestSample(loop.slice(-60), 0, 0).index + loop.length - 60], 0, 'second pass is below');
assert.ok(overpassColumns(overpass).length >= 4 && overpassColumns(overpass).every((c) => Math.abs(Math.abs(c.x) - 3.05) < 0.01 && c.height > 1.9));
assert.ok(overpassColumns(overpass, [{ x: 3, z: 8, level: 0 }]).length === overpassColumns(overpass).length - 1, 'keeps clear of the road below');
assert.equal(overpassColumns(overpass, [{ x: 3, z: 8, level: 4.5 }]).length, overpassColumns(overpass).length, 'the road on top does not matter');

// Level crossing: bells, arms, train, open again
const [railway, walker] = sanitizeCourse({ v: 1, mapId: 'm', mapWidth: 100, objects: [{ type: 'railway', x: 0, z: 0, r: 0 }, { type: 'pedestrian', x: 0, z: 0, r: 0 }] }).objects;
const during = (t) => crossingState(railway, t);
assert.deepEqual(during(10), { warning: false, lowered: 0, train: null });
assert.ok(during(21).warning && during(21).lowered === 0);
assert.ok(during(26).lowered === 1 && during(26).train !== null);
assert.ok(!during(35.5).warning && during(36.5).lowered === 0);
assert.equal(crossingObstacles(railway, during(24.9), 1).length, 1, 'only the arm ahead');
near(crossingObstacles(railway, during(24.9), 1)[0].z, -3.4);
assert.equal(crossingObstacles(railway, during(10), 1).length, 0);
let previous = null;
for (let t = 0; t < 60; t += 0.05) {
  const person = pedestrianState(walker, t);
  assert.ok(Math.abs(person.along) <= walker.len / 2 + 1e-9);
  if (previous) assert.ok(Math.abs(person.along - previous.along) < 0.07, 'never jumps');
  previous = person;
}

// High walls and hedges with a rounded corner
const [corner, plain] = sanitizeCourse({ v: 1, mapId: 'm', mapWidth: 100, objects: [{ type: 'highwall', x: 0, z: 0, r: 0, len: 10, len2: 6, radius: 3 }, { type: 'hedge', x: 0, z: 0, r: 0, len: 5, len2: 0.2, radius: 99 }] }).objects;
assert.deepEqual([screenPath(corner)[0], screenPath(corner).at(-1)], [[10, 0], [0, 6]]);
assert.deepEqual(screenPath(plain), [[5, 0], [0, 0]], 'a tiny second arm means straight');
const hits = (object, x, z) => screenBoxes(object).some((box) => circleHitsBox(x, z, 0.2, box));
assert.ok(hits(corner, 0, 8) && hits(corner, -5, 0), 'one arm ahead, one to the right (-x)');
assert.ok(!hits(corner, 0, 0), 'the corner itself is cut off');
assert.ok(hits(corner, -(3 - 3 / Math.SQRT2), 3 - 3 / Math.SQRT2), 'by an arc');
for (let i = 1; i < screenBoxes(corner).length; i += 1) assert.ok(screenBoxes(corner)[i].halfLength > 0);
for (const [a, b] of [[{ x: 0, z: 10 }, { x: -6, z: 0 }], [{ x: -6, z: 0 }, { x: 0, z: 10 }]]) {
  const made = screenFromCorner(a, b, { x: 0, z: 0 });
  near(made.r, 0, 1e-9);
  assert.deepEqual([made.len, made.len2], [10, 6], 'the same whichever end comes first');
}

// Edit history
const base = { ...emptyCourse('m', 100), route: [[0, 0], [10, 0]], objects: [{ type: 'cone', x: 1, z: 1, r: 0 }, { type: 'cone', x: 2, z: 2, r: 0 }, { type: 'sign', kind: 'stop', x: 5, z: 5, r: 0 }] };
assert.deepEqual(diffCourses(base, base), { added: {}, removed: {}, moved: 0, routeChanged: false });
const same = diffCourses(base, scaleCourse(base, 200));
assert.deepEqual([same.moved, same.routeChanged], [0, false], 'a different map width alone is no change');
const edited = { ...base, route: [[0, 0], [10, 5]], objects: [base.objects[1], { ...base.objects[2], kind: 'slow' }, { type: 'fence', x: 0, z: 0, r: 0, len: 3 }, { type: 'fence', x: 9, z: 0, r: 0, len: 3 }] };
assert.deepEqual(diffCourses(base, edited), { added: { fence: 2 }, removed: { cone: 1 }, moved: 1, routeChanged: true });
assert.deepEqual(sanitizeCourse({ ...base, base: { id: 'abc', name: 'x'.repeat(99), html: 1 } }).base, { id: 'abc', name: 'x'.repeat(COURSE_LIMITS.name) });
assert.equal(sanitizeCourse({ ...base, base: { id: '../x' } }).base, undefined);

// Map picker: every built-in map has a place, and can be found in any language.
const maps = JSON.parse(readFileSync(new URL('../../public/assets/maps/index.json', import.meta.url), 'utf8')).maps;
assert.deepEqual(Object.keys(MAP_PLACES).sort(), [...maps].sort());
assert.ok(Object.values(MAP_PLACES).every(({ prefecture }) => REGIONS[PREFECTURES[prefecture].region]));
assert.equal(filterMaps(maps, { prefecture: 'tokyo' }).length, 2);
for (const query of ['samezu', '鮫洲', 'tokyo samezu']) assert.deepEqual(filterMaps(maps, { query }), ['東京都鮫洲運転免許試験場'], query);
assert.equal(filterMaps(maps, { query: '关东' }).length, 8);
for (const query of ['水戸', '水户', 'mito', '茨城', 'ibaraki']) assert.deepEqual(filterMaps(maps, { query }), ['茨城県警察運転免許センター'], query);
assert.equal(filterMaps(maps, { query: 'xyz' }).length, 0);
for (const [from, to] of Object.entries(MERGED_MAPS)) assert.ok(!maps.includes(from) && maps.includes(to) && currentMapId(from) === to);
assert.equal(currentMapId(null), null);

// Map tiles
const meta = { width: 8192, height: 4665, size: 1024, gutter: 8 };
assert.deepEqual(tileRect(meta, 7, 4), { left: 7168, top: 4096, right: 8192, bottom: 4665 });
const nearest = selectTiles(meta, 550, 0, 0, 100, 12);
assert.ok(nearest.length <= 12 && nearest.slice(0, 2).every((tile) => tile.row === 2 && [3, 4].includes(tile.col)), 'starts under the vehicle');
assert.equal(selectTiles(meta, 550, -275, -156, 1, 12)[0].key, '0_0');
assert.equal(selectTiles(meta, 550, 0, 0, 1e4, 99).length, 40);
assert.equal(selectTiles(meta, 550, 5000, 0, 50, 12).length, 0);
console.log('Course sanitising, scaling, history, signals, route sampling, collisions and map tiles passed.');
