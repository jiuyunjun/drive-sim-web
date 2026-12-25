// Meshes for a course: route ribbon, signs, signals, cones, poles, fences and blocks.
// Everything of one kind shares geometry and material, so a busy course stays cheap.
import { RAMP_TYPES, STOP_LINE, WALL_TYPES, groundHeight, rampProfile, rampSize, sampleRoute, signalPhase } from './course-data.js';

const RED = '#c8102e', BLUE = '#0b4ea2', WHITE = '#ffffff';
const SIGN_FONT = '"Hiragino Sans", "Yu Gothic", Meiryo, "Microsoft YaHei", sans-serif';

/* ---------- Sign faces (also used as editor icons) ---------- */

function roundedPolygon(ctx, points, radius) {
  ctx.beginPath();
  points.forEach((point, i) => {
    const next = points[(i + 1) % points.length];
    const middle = [(point[0] + next[0]) / 2, (point[1] + next[1]) / 2];
    if (i === 0) {
      const previous = points[points.length - 1];
      ctx.moveTo((point[0] + previous[0]) / 2, (point[1] + previous[1]) / 2);
    }
    ctx.arcTo(point[0], point[1], middle[0], middle[1], radius);
    ctx.lineTo(middle[0], middle[1]);
  });
  ctx.closePath();
}

function disc(ctx, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(50, 50, radius, 0, Math.PI * 2);
  ctx.fill();
}

function label(ctx, text, y, size, color) {
  ctx.fillStyle = color;
  ctx.font = `bold ${size}px ${SIGN_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 50, y);
}

function arrowUp(ctx) {
  ctx.fillStyle = WHITE;
  ctx.beginPath();
  [[50, 16], [70, 42], [57, 42], [57, 82], [43, 82], [43, 42], [30, 42]].forEach(([x, y]) => ctx.lineTo(x, y));
  ctx.fill();
}

const downTriangle = (inset) => [[4 + inset * 1.75, 12 + inset], [96 - inset * 1.75, 12 + inset], [50, 94 - inset * 2]];

export function drawSignFace(ctx, kind, size) {
  ctx.save();
  ctx.scale(size / 100, size / 100);
  if (kind === 'stop' || kind === 'slow') {
    const isStop = kind === 'stop';
    roundedPolygon(ctx, downTriangle(0), 7);
    ctx.fillStyle = isStop ? WHITE : RED;
    ctx.fill();
    roundedPolygon(ctx, downTriangle(isStop ? 3 : 7), isStop ? 6 : 4);
    ctx.fillStyle = isStop ? RED : WHITE;
    ctx.fill();
    label(ctx, isStop ? '止まれ' : '徐行', 34, isStop ? 20 : 23, isStop ? WHITE : BLUE);
  } else if (kind.startsWith('speed')) {
    disc(ctx, 48, WHITE);
    disc(ctx, 46, RED);
    disc(ctx, 35, WHITE);
    label(ctx, kind.slice(5), 53, 44, BLUE);
  } else if (kind === 'noEntry') {
    disc(ctx, 48, WHITE);
    disc(ctx, 46, RED);
    ctx.fillStyle = WHITE;
    ctx.fillRect(18, 42, 64, 16);
  } else if (kind === 'crosswalk') {
    ctx.fillStyle = WHITE;
    ctx.fillRect(4, 4, 92, 92);
    ctx.fillStyle = BLUE;
    ctx.fillRect(7, 7, 86, 86);
    roundedPolygon(ctx, [[50, 12], [90, 84], [10, 84]], 4);
    ctx.fillStyle = WHITE;
    ctx.fill();
    ctx.fillStyle = '#111';
    ctx.beginPath();
    ctx.arc(50, 37, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(50, 45); ctx.lineTo(49, 58); ctx.lineTo(41, 71);
    ctx.moveTo(49, 58); ctx.lineTo(58, 71);
    ctx.moveTo(40, 54); ctx.lineTo(50, 47); ctx.lineTo(59, 54);
    ctx.stroke();
    for (let i = 0; i < 5; i += 1) ctx.fillRect(24 + i * 11, 75, 7, 5);
  } else {
    disc(ctx, 48, WHITE);
    disc(ctx, 46, BLUE);
    ctx.translate(50, 50);
    ctx.rotate(kind === 'left' ? -Math.PI / 2 : kind === 'right' ? Math.PI / 2 : 0);
    ctx.translate(-50, -50);
    arrowUp(ctx);
  }
  ctx.restore();
}

function makeCanvas(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'));
  return canvas;
}

/* ---------- Scene ---------- */

export function createCourseObjects(THREE, mergeGeometries) {
  const group = new THREE.Group();
  group.name = 'course';

  const paint = (geometry, color) => {
    const tint = new THREE.Color(color);
    const count = geometry.attributes.position.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) tint.toArray(colors, i * 3);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geometry;
  };
  const box = (w, h, d, x, y, z, color, rx = 0) => paint(new THREE.BoxGeometry(w, h, d).rotateX(rx).translate(x, y, z), color);
  const tube = (top, bottom, h, y, color, segments = 16) => paint(new THREE.CylinderGeometry(top, bottom, h, segments).translate(0, y, 0), color);

  const solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0 });
  const onGround = { polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 };
  const linePaint = new THREE.MeshLambertMaterial({ color: 0xf4f4f0, ...onGround });

  const geometries = {
    cone: mergeGeometries([
      box(0.4, 0.04, 0.4, 0, 0.02, 0, '#e8521a'),
      tube(0.115, 0.15, 0.2, 0.14, '#f0591c', 20),
      tube(0.085, 0.115, 0.16, 0.32, '#f7f7f2', 20),
      tube(0.058, 0.085, 0.14, 0.47, '#f0591c', 20),
      tube(0.036, 0.058, 0.1, 0.59, '#f7f7f2', 20),
      tube(0.018, 0.036, 0.08, 0.68, '#f0591c', 20),
    ]),
    pole: mergeGeometries([
      tube(0.17, 0.2, 0.07, 0.035, '#3a3f44'),
      ...[0, 1, 2, 3, 4, 5].map((i) => tube(0.022, 0.022, 0.3, 0.22 + i * 0.3, i % 2 ? '#f7f7f2' : '#d42a2a', 12)),
    ]),
    signPost: mergeGeometries([
      tube(0.035, 0.035, 2.75, 1.375, '#b9c1c7', 12),
      tube(0.12, 0.14, 0.05, 0.025, '#7d868c', 16),
    ]),
    signalPost: mergeGeometries([
      tube(0.075, 0.095, 4.9, 2.45, '#c3c9cd', 16),
      tube(0.2, 0.22, 0.08, 0.04, '#8d969c', 16),
      box(3.2, 0.07, 0.07, -1.6, 4.72, 0, '#c3c9cd'),
      box(1.32, 0.46, 0.2, -2.6, 4.72, -0.04, '#d9dee1'),
      ...[-0.42, 0, 0.42].map((x) => box(0.38, 0.03, 0.2, -2.6 + x, 4.93, -0.22, '#9aa3a9')),
    ]),
    fence: mergeGeometries([
      ...[0.55, 0.88].flatMap((y) => [0, 1, 2, 3, 4, 5].map((i) => box(0.2, 0.2, 0.035, -0.5 + i * 0.2, y, 0, i % 2 ? '#f7f7f2' : '#ee6a1f'))),
      ...[-0.52, 0.52].flatMap((x) => [-1, 1].map((side) => box(0.045, 1.04, 0.045, x, 0.51, side * 0.1, '#e9b21a', side * -0.2))),
    ]),
    block: (() => {
      const profile = new THREE.Shape([[-0.3, 0], [0.3, 0], [0.3, 0.1], [0.16, 0.36], [0.1, 0.85], [-0.1, 0.85], [-0.16, 0.36], [-0.3, 0.1]].map(([x, y]) => new THREE.Vector2(x, y)));
      const body = paint(new THREE.ExtrudeGeometry(profile, { depth: 1.96, bevelEnabled: false }).rotateY(Math.PI / 2).translate(-0.98, 0, 0), '#c9c8c2');
      const reflectors = [-0.6, 0.6].flatMap((x) => [-1, 1].map((side) => box(0.14, 0.07, 0.02, x, 0.68, side * 0.13, '#f0a020').toNonIndexed()));
      return mergeGeometries([body, ...reflectors]);
    })(),
    signFace: new THREE.PlaneGeometry(0.78, 0.78),
    lamp: new THREE.CircleGeometry(0.155, 24),
    stopLine: new THREE.PlaneGeometry(STOP_LINE.far - STOP_LINE.near, 0.35).rotateX(-Math.PI / 2).translate(-(STOP_LINE.near + STOP_LINE.far) / 2, 0.012, 0),
  };
  const LAMPS = { green: [0.42, 0x18f0b0, 0x0c3b30], yellow: [0, 0xffc21a, 0x463508], red: [-0.42, 0xff3526, 0x45100c] };
  const lampMaterials = Object.fromEntries(Object.entries(LAMPS).map(([phase, [, lit, dim]]) => [phase, {
    on: new THREE.MeshBasicMaterial({ color: lit, toneMapped: false, side: THREE.DoubleSide }),
    off: new THREE.MeshBasicMaterial({ color: dim, side: THREE.DoubleSide }),
  }]));

  const signMaterials = new Map();
  function getSignMaterials(kind) {
    if (!signMaterials.has(kind)) {
      const map = new THREE.CanvasTexture(makeCanvas(256, 256, (ctx) => drawSignFace(ctx, kind, 256)));
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 8;
      signMaterials.set(kind, {
        front: new THREE.MeshLambertMaterial({ map, alphaTest: 0.5, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.18 }),
        back: new THREE.MeshLambertMaterial({ map, alphaTest: 0.5, color: 0x30363a }),
      });
    }
    return signMaterials.get(kind);
  }

  const ribbonTexture = new THREE.CanvasTexture(makeCanvas(64, 128, (ctx) => {
    ctx.fillStyle = 'rgba(34, 196, 150, 0.5)';
    ctx.fillRect(0, 0, 64, 128);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    [[32, 34], [54, 64], [54, 84], [32, 54], [10, 84], [10, 64]].forEach(([x, y]) => ctx.lineTo(x, y));
    ctx.fill();
  }));
  ribbonTexture.wrapT = THREE.RepeatWrapping;
  ribbonTexture.colorSpace = THREE.SRGBColorSpace;
  ribbonTexture.anisotropy = 8;
  const ribbonMaterial = new THREE.MeshBasicMaterial({ map: ribbonTexture, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, ...onGround });
  const finishTexture = new THREE.CanvasTexture(makeCanvas(160, 32, (ctx) => {
    for (let i = 0; i < 20; i += 1) {
      ctx.fillStyle = (i + Math.floor(i / 10)) % 2 ? '#fff' : '#15191c';
      ctx.fillRect((i % 10) * 16, Math.floor(i / 10) * 16, 16, 16);
    }
  }));
  finishTexture.colorSpace = THREE.SRGBColorSpace;
  const finishMaterial = new THREE.MeshLambertMaterial({ map: finishTexture, ...onGround });

  // A strip that follows the climb: `from`..`to` across it (right of the heading), lifted by
  // `lift`, with walls down to the ground where `skirt` is set.
  function rampStrip(object, from, to, lift, color, skirt = false) {
    const { len } = rampSize(object);
    const steps = object.type === 'bridge' ? 24 : Math.ceil(len / 0.5);
    const position = [], index = [];
    for (let i = 0; i <= steps; i += 1) {
      const along = (i / steps - 0.5) * len, y = rampProfile(object, along);
      position.push(-from, y + lift, along, -to, y + lift, along, -from, 0, along, -to, 0, along);
      if (i === 0) continue;
      const a = i * 4 - 4, b = i * 4;
      index.push(a, a + 1, b + 1, a, b + 1, b);
      if (skirt) index.push(a, b, b + 2, a, b + 2, a + 2, a + 1, a + 3, b + 3, a + 1, b + 3, b + 1);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setIndex(index);
    const flat = geometry.toNonIndexed();
    flat.computeVertexNormals();
    return paint(flat, color);
  }
  const rampMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  function buildRamp(object) {
    const half = rampSize(object).width / 2;
    const strips = object.type === 'bridge'
      ? [rampStrip(object, -half + 0.035, half - 0.035, 0, '#8f979c'), rampStrip(object, -half, -half + 0.035, 0, '#f2c22b', true), rampStrip(object, half - 0.035, half, 0, '#f2c22b', true)]
      // The road stops at the kerbs and only the kerbs have walls: two walls in one plane flicker.
      : [rampStrip(object, -half + 0.18, half - 0.18, 0, '#55585b'), ...[-1, 1].flatMap((side) => {
        const outer = side * half, inner = side * (half - 0.18), line = side * (half - 0.45), lineEnd = side * (half - 0.6);
        return [rampStrip(object, Math.min(outer, inner), Math.max(outer, inner), 0.14, '#c9c8c2', true), rampStrip(object, Math.min(line, lineEnd), Math.max(line, lineEnd), 0.012, '#f1f1ec')];
      })];
    const item = mesh(mergeGeometries(strips), rampMaterial);
    item.userData.ownsGeometry = true;
    return item;
  }

  let ramps = [];
  const heightAt = (x, z) => (ramps.length ? groundHeight(ramps, x, z) : 0);

  let ribbon = null;
  let samples = [];
  let signals = [];
  let entries = [];
  const falling = new Set();
  const FULL_WIDTH = { ribbon: 1.1, finish: 5 };

  function mesh(geometry, material, castShadow = true) {
    const item = new THREE.Mesh(geometry, material);
    item.castShadow = castShadow;
    item.receiveShadow = castShadow;
    return item;
  }

  function buildObject(object) {
    const root = new THREE.Group();
    const isRamp = Object.hasOwn(RAMP_TYPES, object.type);
    root.position.set(object.x, isRamp ? 0 : heightAt(object.x, object.z), object.z);
    root.rotation.y = object.r;
    if (isRamp) root.add(buildRamp(object));
    else if (object.type === 'sign') {
      const materials = getSignMaterials(object.kind);
      const front = mesh(geometries.signFace, materials.front);
      front.position.set(0, 2.35, -0.05);
      front.rotation.y = Math.PI;
      const back = mesh(geometries.signFace, materials.back, false);
      back.position.set(0, 2.35, -0.045);
      root.add(mesh(geometries.signPost, solid), front, back);
      if (object.kind === 'stop') root.add(mesh(geometries.stopLine, linePaint, false));
    } else if (object.type === 'signal') {
      const lamps = {};
      for (const [phase, [x]] of Object.entries(LAMPS)) {
        const lamp = mesh(geometries.lamp, lampMaterials[phase].off, false);
        lamp.position.set(-2.6 + x, 4.72, -0.146);
        lamp.rotation.y = Math.PI;
        lamps[phase] = lamp;
        root.add(lamp);
      }
      root.add(mesh(geometries.signalPost, solid), mesh(geometries.stopLine, linePaint, false));
      signals.push({ object, lamps, phase: '' });
    } else if (Object.hasOwn(WALL_TYPES, object.type)) {
      const unit = object.type === 'fence' ? 1.25 : 2;
      const count = Math.max(1, Math.round(object.len / unit));
      const pitch = object.len / count;
      const row = new THREE.InstancedMesh(geometries[object.type], solid, count);
      const matrix = new THREE.Matrix4();
      for (let i = 0; i < count; i += 1) {
        matrix.makeScale(pitch / unit, 1, 1).setPosition((i - (count - 1) / 2) * pitch, 0, 0);
        row.setMatrixAt(i, matrix);
      }
      row.castShadow = true;
      row.receiveShadow = true;
      root.add(row);
    } else {
      root.add(mesh(geometries[object.type], solid));
    }
    group.add(root);
    return { object, root, knocked: false, fall: 0, push: null };
  }

  function buildRibbon(points) {
    samples = sampleRoute(points, 1);
    if (samples.length < 2) return;
    const half = FULL_WIDTH.ribbon / 2;
    const position = new Float32Array(samples.length * 6);
    const uv = new Float32Array(samples.length * 4);
    const index = [];
    samples.forEach((p, i) => {
      const a = samples[Math.max(i - 1, 0)], b = samples[Math.min(i + 1, samples.length - 1)];
      const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const nx = -(b.z - a.z) / length * half, nz = (b.x - a.x) / length * half;
      const left = [p.x + nx, p.z + nz], right = [p.x - nx, p.z - nz];
      position.set([left[0], heightAt(...left) + 0.022, left[1], right[0], heightAt(...right) + 0.022, right[1]], i * 6);
      uv.set([1, i / 2.2, 0, i / 2.2], i * 4);
      if (i > 0) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(index);
    ribbon = new THREE.Mesh(geometry, ribbonMaterial);
    ribbon.renderOrder = -2;
    group.add(ribbon);

    const end = samples[samples.length - 1], before = samples[Math.max(samples.length - 3, 0)];
    const finish = new THREE.Mesh(new THREE.PlaneGeometry(FULL_WIDTH.finish, 1).rotateX(-Math.PI / 2), finishMaterial);
    finish.position.set(end.x, 0.016, end.z);
    finish.rotation.y = Math.atan2(end.x - before.x, end.z - before.z);
    finish.userData.ownsGeometry = true;
    group.add(finish);
  }

  function clear() {
    ribbon?.geometry.dispose();
    group.traverse((item) => {
      if (item.userData.ownsGeometry) item.geometry.dispose();
      if (item.isInstancedMesh) item.dispose();
    });
    group.clear();
    ribbon = null;
    samples = [];
    signals = [];
    entries = [];
    ramps = [];
    falling.clear();
  }

  return {
    group,
    clear,
    get samples() { return samples; },
    get entries() { return entries; },
    heightAt,
    build(course) {
      clear();
      if (!course) return;
      ramps = course.objects.filter((object) => Object.hasOwn(RAMP_TYPES, object.type));
      buildRibbon(course.route);
      entries = course.objects.map(buildObject);
    },
    // The part already driven disappears behind the vehicle.
    setProgress(sampleIndex) {
      ribbon?.geometry.setDrawRange(Math.max(0, sampleIndex - 3) * 6, Infinity);
    },
    knock(entry, dirX, dirZ, speed) {
      if (entry.knocked) return;
      entry.knocked = true;
      const slide = Math.min(0.4 + Math.abs(speed) * 0.22, 3);
      entry.push = { x: dirX * slide, z: dirZ * slide, fromX: entry.root.position.x, fromZ: entry.root.position.z, y: entry.root.position.y, axis: new THREE.Vector3(dirZ, 0, -dirX) };
      falling.add(entry);
    },
    standUp() {
      falling.clear();
      entries.forEach((entry) => {
        if (!entry.knocked) return;
        entry.knocked = false;
        entry.fall = 0;
        entry.root.position.set(entry.object.x, heightAt(entry.object.x, entry.object.z), entry.object.z);
        entry.root.rotation.set(0, entry.object.r, 0);
      });
    },
    // Returns true while something that casts a shadow is moving.
    update(seconds, dt) {
      for (const signal of signals) {
        const phase = signalPhase(signal.object, seconds);
        if (phase === signal.phase) continue;
        signal.phase = phase;
        for (const key of Object.keys(LAMPS)) signal.lamps[key].material = lampMaterials[key][key === phase ? 'on' : 'off'];
      }
      if (!falling.size) return false;
      for (const entry of falling) {
        entry.fall = Math.min(1, entry.fall + dt / 0.45);
        const ease = 1 - (1 - entry.fall) ** 2;
        entry.root.position.set(entry.push.fromX + entry.push.x * ease, entry.push.y + 0.1 * ease, entry.push.fromZ + entry.push.z * ease);
        entry.root.quaternion.setFromAxisAngle(entry.push.axis, ease * Math.PI / 2);
        if (entry.fall === 1) falling.delete(entry);
      }
      return true;
    },
  };
}
