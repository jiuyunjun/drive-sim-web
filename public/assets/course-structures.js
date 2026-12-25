// The larger pieces of a course: slopes, narrow bridges, overpasses, level crossings and
// the people who walk across. Geometry in the object's own frame: +Z is its heading.
import { CROSSING, RAMP_TYPES, SCREEN_TYPES, crossingState, pedestrianState, rampProfile, rampSize, rampUnderside, screenPath } from './course-data.js';
import { softBox } from './soft-shapes.js';

export function createStructures(THREE, mergeGeometries, { paint, mesh, solid, linePaint }) {
  // Boxes come with an index and texture coordinates, other shapes without: drop both.
  const bare = (geometry) => { const flat = geometry.index ? geometry.toNonIndexed() : geometry; flat.deleteAttribute('uv'); return flat; };
  const join = (list) => mergeGeometries(list.map(bare));
  const box = (w, h, d, x, y, z, color) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);

  /* ---------- Slopes, bridges, overpasses ---------- */

  // A strip that follows the climb: `from`..`to` across it (right of the heading), lifted by
  // `lift`, with walls down to the structure's underside where `skirt` is set.
  function strip(object, from, to, lift, color, skirt = false) {
    const { len } = rampSize(object);
    const steps = object.type === 'bridge' ? 24 : Math.ceil(len / 0.5);
    const position = [], index = [];
    for (let i = 0; i <= steps; i += 1) {
      const along = (i / steps - 0.5) * len, y = rampProfile(object, along), foot = rampUnderside(object, y);
      position.push(-from, y + lift, along, -to, y + lift, along, -from, foot, along, -to, foot, along);
      if (i === 0) continue;
      const a = i * 4 - 4, b = i * 4;
      index.push(a, a + 1, b + 1, a, b + 1, b);
      if (skirt) index.push(a, b, b + 2, a, b + 2, a + 2, a + 1, a + 3, b + 3, a + 1, b + 3, b + 1);
    }
    return finish(position, index, color);
  }
  function finish(position, index, color) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setIndex(index);
    const flat = geometry.toNonIndexed();
    flat.computeVertexNormals();
    return paint(flat, color);
  }

  // Underside of the open part, with the end walls where it meets the solid ramps.
  function soffit(object) {
    const { len, width } = rampSize(object), half = width / 2, steps = Math.ceil(len / 0.5), position = [], index = [];
    let last = 0;
    for (let i = 0; i <= steps; i += 1) {
      const along = (i / steps - 0.5) * len, foot = rampUnderside(object, rampProfile(object, along));
      if (Boolean(foot) !== Boolean(last)) {
        const n = position.length / 3, top = foot || last;
        position.push(-half, 0, along, half, 0, along, -half, top, along, half, top, along);
        index.push(n, n + 1, n + 3, n, n + 3, n + 2);
      }
      if (foot) {
        const n = position.length / 3;
        position.push(-half, foot, along, half, foot, along);
        if (last) index.push(n - 2, n - 1, n + 1, n - 2, n + 1, n);
      }
      last = foot;
    }
    return finish(position, index, '#8d8c87');
  }

  const rampMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  function buildRamp(object, columns) {
    const half = rampSize(object).width / 2;
    let parts;
    // Pieces meet edge to edge. Nothing lies in the same plane as something else, which
    // would flicker.
    if (object.type === 'bridge') {
      parts = [strip(object, -half + 0.035, half - 0.035, 0, '#8f979c'), strip(object, -half, -half + 0.035, 0, '#f2c22b', true), strip(object, half - 0.035, half, 0, '#f2c22b', true)];
    } else {
      const isHigh = object.type === 'overpass', kerb = isHigh ? 0.25 : 0.18;
      parts = [strip(object, -half + kerb, half - kerb, 0, '#55585b')];
      for (const side of [-1, 1]) {
        const [a, b] = [side * half, side * (half - kerb)].sort((x, y) => x - y), [c, d] = [side * (half - kerb - 0.27), side * (half - kerb - 0.42)].sort((x, y) => x - y);
        parts.push(strip(object, a, b, isHigh ? 0.85 : 0.14, '#c9c8c2', true), strip(object, c, d, 0.014, '#f1f1ec'));
      }
      if (isHigh) {
        parts.push(soffit(object));
        const sin = Math.sin(object.r), cos = Math.cos(object.r);
        for (const column of columns) {
          const dx = column.x - object.x, dz = column.z - object.z;
          parts.push(paint(new THREE.CylinderGeometry(0.32, 0.32, column.height, 16).translate(dx * cos - dz * sin, column.height / 2, dx * sin + dz * cos), '#b3b2ac'));
        }
      }
    }
    const item = mesh(join(parts), rampMaterial);
    item.userData.ownsGeometry = true;
    return item;
  }

  /* ---------- High walls and hedges ---------- */

  // Even steps along the centre line, with the direction across it at each: [x, z, nx, nz].
  function stations(object, step) {
    const path = screenPath(object).map(([along, right]) => [-right, along]), points = [];
    for (let i = 1; i < path.length; i += 1) {
      const [a, b] = [path[i - 1], path[i]], count = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
      for (let k = i === 1 ? 0 : 1; k <= count; k += 1) points.push([a[0] + (b[0] - a[0]) * k / count, a[1] + (b[1] - a[1]) * k / count]);
    }
    return points.map(([x, z], i) => {
      const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)], length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [x, z, (b[1] - a[1]) / length, -(b[0] - a[0]) / length];
    });
  }
  const scatter = (a, b = 0) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };

  function buildScreen(object) {
    const position = [], colors = [], tint = new THREE.Color();
    const quad = (a, b, c, d, color) => {
      position.push(...a, ...b, ...c, ...a, ...c, ...d);
      for (let i = 0; i < 6; i += 1) colors.push(color.r, color.g, color.b);
    };
    const half = SCREEN_TYPES[object.type].depth / 2;
    if (object.type === 'highwall') {
      // Concrete blocks, 40 x 20 cm, each a slightly different grey, under a coping.
      const line = stations(object, 0.4), rows = Math.max(1, Math.round(object.height / 0.2)), rise = object.height / rows;
      const at = ([x, z, nx, nz], offset, y) => [x + nx * offset, y, z + nz * offset];
      for (let i = 1; i < line.length; i += 1) {
        for (let row = 0; row < rows; row += 1) {
          tint.set('#b7b3aa').multiplyScalar(0.84 + scatter(i, row) * 0.2);
          for (const side of [1, -1]) {
            const [p, q] = side > 0 ? [line[i - 1], line[i]] : [line[i], line[i - 1]];
            quad(at(p, half * side, row * rise), at(q, half * side, row * rise), at(q, half * side, (row + 1) * rise), at(p, half * side, (row + 1) * rise), tint);
          }
        }
        tint.set('#8f8b83');
        const top = object.height + 0.06, wide = half + 0.05, [p, q] = [line[i - 1], line[i]];
        quad(at(p, wide, top), at(q, wide, top), at(q, -wide, top), at(p, -wide, top), tint);
        for (const side of [1, -1]) {
          const [a, b] = side > 0 ? [p, q] : [q, p];
          quad(at(a, wide * side, object.height - 0.03), at(b, wide * side, object.height - 0.03), at(b, wide * side, top), at(a, wide * side, top), tint);
        }
      }
      for (const [end, side] of [[line[0], -1], [line.at(-1), 1]]) quad(at(end, half * side, 0), at(end, -half * side, 0), at(end, -half * side, object.height), at(end, half * side, object.height), tint.set('#a5a199'));
    } else {
      // Clipped hedge: a rounded section with its surface roughened leaf by leaf.
      const line = stations(object, 0.3), around = 11;
      const ring = line.map(([x, z, nx, nz], i) => {
        const end = Math.min(i, line.length - 1 - i), narrow = end === 0 ? 0.55 : end === 1 ? 0.9 : 1;
        return Array.from({ length: around + 1 }, (_, j) => {
          const a = Math.PI * j / around, rough = 1 + (scatter(i * 1.3, j) - 0.5) * 0.16;
          const offset = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.4 * half * narrow * rough;
          return [x + nx * offset, Math.sin(a) ** 0.4 * object.height * (end === 0 ? 0.93 : 1) * (1 + (rough - 1) * 0.35), z + nz * offset];
        });
      });
      for (let i = 1; i < ring.length; i += 1) for (let j = 0; j < around; j += 1) {
        tint.set(j > 2 && j < 8 ? '#5f7a3c' : '#466030').multiplyScalar(0.72 + scatter(i, j * 7) * 0.5);
        quad(ring[i - 1][j], ring[i][j], ring[i][j + 1], ring[i - 1][j + 1], tint);
      }
      for (const [end, isFirst] of [[ring[0], true], [ring.at(-1), false]]) for (let j = 1; j < around; j += 1) {
        const [a, b] = isFirst ? [end[j], end[j + 1]] : [end[j + 1], end[j]];
        tint.set('#466030').multiplyScalar(0.8 + scatter(j, 3) * 0.3);
        quad(end[0], a, b, b, tint);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    const item = mesh(geometry, armMaterial);
    item.userData.ownsGeometry = true;
    return item;
  }

  /* ---------- Level crossing ---------- */

  const lampOn = new THREE.MeshBasicMaterial({ color: 0xff2a1c, toneMapped: false });
  const lampOff = new THREE.MeshBasicMaterial({ color: 0x3a0c0a });
  const steel = new THREE.MeshStandardMaterial({ color: 0x9aa0a4, roughness: 0.3, metalness: 0.85 });
  const lampGeometry = new THREE.CircleGeometry(0.13, 20);
  const windowMaterial = new THREE.MeshStandardMaterial({ color: 0x182229, roughness: 0.1, metalness: 0.4 });
  const armMaterial = solid.clone();
  armMaterial.side = THREE.DoubleSide;
  let shared = null;
  function sharedParts() {
    if (shared) return shared;
    const stripes = (length, count, y, size, colors) => Array.from({ length: count }, (_, i) => box(length / count, size, size, (i + 0.5) * length / count, y, 0, colors[i % 2]));
    // Post on the approaching driver's left (+X), facing back along the heading.
    const cross = [-1, 1].map((lean) => paint(new THREE.BoxGeometry(1.15, 0.17, 0.03).rotateZ(lean * 0.62).translate(0, 3.0, -0.07 + lean * 0.017), lean > 0 ? '#f2c22b' : '#1b1b1b'));
    const post = join([
      ...Array.from({ length: 11 }, (_, i) => paint(new THREE.CylinderGeometry(0.06, 0.06, 0.3, 14).translate(0, 0.15 + i * 0.3, 0), i % 2 ? '#1b1b1b' : '#f2c22b')),
      paint(new THREE.BoxGeometry(0.95, 0.36, 0.06).translate(0, 2.3, -0.06), '#16181a'),
      ...cross,
    ]);
    const arm = join([...stripes(1, 10, 0, 0.075, ['#f2c22b', '#1b1b1b'])]);
    const motor = box(0.34, 1.05, 0.34, 0, 0.525, 0, '#d8b321');
    const wagon = (nose) => join([
      paint(softBox(THREE, 16.6, 2.6, 2.7, 0.14, [32, 16]).translate(0, 2.25, 0), '#d9dee1'),
      box(16.7, 0.34, 2.74, 0, 1.55, 0, '#1f8a5b'),
      box(15.8, 0.7, 2.1, 0, 0.72, 0, '#2a2e31'),
      box(12, 0.25, 1.5, 0, 3.65, 0, '#9aa2a7'),
      box(0.12, 0.5, 1.9, nose * 8.32, 1.15, 0, '#1f8a5b'),
    ]);
    shared = { post, arm, motor, front: wagon(1), rear: wagon(-1), glass: join([-1, 1].flatMap((z) => [-6, -3.6, -1.2, 1.2, 3.6, 6].map((x) => new THREE.BoxGeometry(1.7, 0.85, 0.03).translate(x, 2.6, z * 1.345)))), windscreen: new THREE.BoxGeometry(0.04, 0.95, 2.0) };
    return shared;
  }

  function buildRailway(object) {
    const parts = sharedParts(), root = new THREE.Group(), { len, width } = object;
    // Track runs along X. Sleepers and ballast stop at the road, which is boarded level.
    const bed = [];
    for (const side of [-1, 1]) {
      const from = width / 2 + 0.3, length = len / 2 - from;
      if (length < 0.6) continue;
      bed.push(box(length, 0.1, 2.9, side * (from + length / 2), 0.05, 0, '#7d766d'));
      for (let x = from + 0.3; x < len / 2; x += 0.65) bed.push(box(0.22, 0.05, 2.1, side * x, 0.125, 0, '#4c433b'));
    }
    bed.push(box(width + 0.6, 0.03, 2.5, 0, 0.015, 0, '#6d6a64'));
    const ground = mesh(join(bed), solid);
    ground.userData.ownsGeometry = true;
    const rails = mesh(join([-0.5335, 0.5335].map((z) => new THREE.BoxGeometry(len, 0.13, 0.07).translate(0, 0.105, z))), steel);
    rails.userData.ownsGeometry = true;
    root.add(ground, rails);

    const lamps = [], arms = [];
    for (const side of [-1, 1]) {
      // The same set on both approaches, each on its own drivers' left.
      const gate = new THREE.Group();
      gate.position.z = side * CROSSING.arm;
      gate.rotation.y = side > 0 ? Math.PI : 0;
      const post = mesh(parts.post, solid);
      post.position.set(width / 2 + 0.75, 0, -0.3);
      const motor = mesh(parts.motor, solid);
      motor.position.set(width / 2 + 0.3, 0, 0);
      const arm = new THREE.Group();
      arm.position.set(width / 2 + 0.2, 0.95, 0);
      const pole = mesh(parts.arm, solid);
      pole.scale.x = -(width + 0.1);
      // Mirrored by the negative scale, so both faces have to be drawn.
      pole.material = armMaterial;
      arm.add(pole);
      for (const x of [-0.27, 0.27]) {
        const lamp = new THREE.Mesh(lampGeometry, lampOff);
        lamp.position.set(width / 2 + 0.75 + x, 2.3, -0.395);
        lamp.rotation.y = Math.PI;
        lamps.push(lamp);
        gate.add(lamp);
      }
      const line = new THREE.Mesh(new THREE.PlaneGeometry(width / 2 - 0.2, 0.4).rotateX(-Math.PI / 2), linePaint);
      line.position.set(width / 4, 0.014, CROSSING.arm - CROSSING.stopLine);
      line.receiveShadow = true;
      line.userData.ownsGeometry = true;
      gate.add(post, motor, arm, line);
      arms.push(arm);
      root.add(gate);
    }

    const train = new THREE.Group();
    [[parts.front, 8.6, 1], [parts.rear, -8.6, -1]].forEach(([geometry, x, nose]) => {
      const wagon = new THREE.Group();
      const screen = new THREE.Mesh(parts.windscreen, windowMaterial);
      screen.position.set(nose * 8.31, 2.65, 0);
      wagon.position.x = x;
      wagon.add(mesh(geometry, solid), new THREE.Mesh(parts.glass, windowMaterial), screen);
      train.add(wagon);
    });
    train.visible = false;
    root.add(train);

    let blink = null, lastLowered = 0;
    return {
      root,
      // Returns true while its shadow changes.
      update(seconds) {
        const state = crossingState(object, seconds);
        const next = state.warning ? Math.floor(seconds * 2.4) % 2 : -1;
        if (next !== blink) {
          blink = next;
          lamps.forEach((lamp, i) => { lamp.material = i % 2 === blink ? lampOn : lampOff; });
        }
        const moved = state.lowered !== lastLowered || state.train !== null;
        lastLowered = state.lowered;
        // Raised arms lean out over the verge, clear of the road.
        arms.forEach((arm) => { arm.rotation.z = -(1 - state.lowered) * 1.42; });
        train.visible = state.train !== null;
        // Positive `train` is to the right of the heading, which is -X here.
        if (train.visible) train.position.x = -state.train;
        return moved;
      },
      // Strokes per second of the bell, as the lamps alternate.
      get ringing() { return blink !== null && blink >= 0 ? blink : -1; },
    };
  }
  /* ---------- Pedestrians ---------- */

  const OUTFITS = [['#2f5d8a', '#2b2f36', '#2a1c14'], ['#b4483c', '#39424d', '#4a3526'], ['#e0b13c', '#4d5561', '#1c1512'], ['#4f7d57', '#23272e', '#6a5140']];
  const figures = new Map();
  function figureParts(kind) {
    if (!figures.has(kind)) {
      const [coat, trousers, hair] = OUTFITS[kind];
      const part = (w, h, d, x, y, z, color, power = 0.7) => paint(softBox(THREE, w, h, d, power, [12, 8]).translate(x, y, z), color);
      figures.set(kind, {
        torso: join([part(0.42, 0.62, 0.25, 0, 1.13, 0, coat, 0.55), part(0.34, 0.24, 0.24, 0, 0.84, 0, trousers), part(0.11, 0.12, 0.11, 0, 1.46, 0, '#c99a7a'), part(0.2, 0.25, 0.22, 0, 1.6, 0.01, '#d3a585', 0.9), part(0.215, 0.18, 0.235, 0, 1.665, -0.012, hair, 0.85), part(0.27, 0.36, 0.13, 0, 1.17, -0.17, '#3a3f46', 0.5)]),
        // Limbs hang from the origin, so turning them swings them.
        leg: join([part(0.15, 0.82, 0.17, 0, -0.4, 0, trousers, 0.55), part(0.11, 0.09, 0.27, 0, -0.8, 0.05, '#1b1d20', 0.5)]),
        arm: join([part(0.1, 0.56, 0.12, 0, -0.26, 0, coat, 0.6), part(0.08, 0.11, 0.09, 0, -0.56, 0.01, '#d3a585', 0.9)]),
      });
    }
    return figures.get(kind);
  }

  function buildPedestrian(object, number) {
    const parts = figureParts(number % OUTFITS.length), root = new THREE.Group(), body = new THREE.Group();
    body.add(mesh(parts.torso, solid));
    const limbs = [[parts.leg, -0.1, 0.86, 1], [parts.leg, 0.1, 0.86, -1], [parts.arm, -0.255, 1.38, -0.8], [parts.arm, 0.255, 1.38, 0.8]].map(([geometry, x, y, swing]) => {
      const limb = mesh(geometry, solid);
      limb.position.set(x, y, 0);
      body.add(limb);
      return { limb, swing };
    });
    root.add(body);
    // Out of step with each other, so a group does not march.
    let clock = number * 3.7, facing = 0;
    return {
      root,
      get at() { return pedestrianState(object, clock); },
      // `isHeld`: waits where they are because a vehicle is right in front of them.
      update(dt, isHeld) {
        if (!isHeld) clock += dt;
        const { along, way, walking } = pedestrianState(object, clock);
        const isMoving = walking && !isHeld;
        body.position.z = along;
        const target = way > 0 ? 0 : Math.PI;
        facing += (target - facing) * Math.min(1, dt * 8);
        body.rotation.y = facing;
        const stride = isMoving ? Math.sin(clock * 7.4) * 0.52 : 0;
        limbs.forEach(({ limb, swing }) => { limb.rotation.x += (stride * swing - limb.rotation.x) * Math.min(1, dt * 14); });
        body.position.y = isMoving ? Math.abs(Math.cos(clock * 7.4)) * 0.025 : 0;
        return isMoving;
      },
    };
  }

  return { isRamp: (type) => Object.hasOwn(RAMP_TYPES, type), buildRamp, buildScreen, buildRailway, buildPedestrian };
}
