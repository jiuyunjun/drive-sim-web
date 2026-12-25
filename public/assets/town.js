// The neighbourhood around a test center: a grid of narrow streets lined with two-storey
// houses, small apartment blocks and the odd convenience store, with utility poles and
// their wires. Streets are painted by the ground shader; buildings are instanced in chunks,
// so only the ones near the camera are drawn.
import { softBox } from './soft-shapes.js';

// Street plan, in metres. Rows of lots stand back to back between streets.
const FIRST_STREET = 5.2; // centre of the street that runs round the site, from its edge
const ROW = 34; // from one street running along the edge to the next
const BLOCK = 72; // between the streets that run away from the site
const STREET_HALF = 2.9, KERB = 3.6;
const LOT = 11.6;
const CHUNK = 90;

// The same plan as in the shader below: distance from `v` to the closest street centre,
// along an axis on which the site reaches `half` metres from the middle.
export function streetDistance(v, half, isBeside) {
  const out = Math.abs(v) - half - FIRST_STREET;
  if (out > -ROW / 2 && Math.abs(v) > half) return Math.abs(out - Math.max(0, Math.round(out / ROW)) * ROW);
  return isBeside && Math.abs(v) < half - 12 ? Math.abs(v - Math.round(v / BLOCK) * BLOCK) : Infinity;
}

export const STREET_SHADER = /* glsl */`
uniform vec2 uHalf;
float streetDistance(float v, float halfSize, bool isBeside) {
  float outside = abs(v) - halfSize - ${FIRST_STREET.toFixed(1)};
  if (outside > -${(ROW / 2).toFixed(1)} && abs(v) > halfSize) return abs(outside - max(0.0, floor(outside / ${ROW.toFixed(1)} + 0.5)) * ${ROW.toFixed(1)});
  return isBeside && abs(v) < halfSize - 12.0 ? abs(v - floor(v / ${BLOCK.toFixed(1)} + 0.5) * ${BLOCK.toFixed(1)}) : 1e3;
}
float lotHash(vec2 p) { p = fract(p * vec2(0.3183, 0.3679) + 0.1); p *= 17.0; return fract(p.x * p.y * (p.x + p.y)); }
// Colour of the ground at \`p\`; \`grain\` is asphalt-scale noise around zero.
vec3 townGround(vec2 p, float grain, float patches) {
  vec2 inside = step(abs(p), uHalf);
  float dx = streetDistance(p.x, uHalf.x, inside.y < 0.5), dz = streetDistance(p.y, uHalf.y, inside.x < 0.5);
  float nearest = min(dx, dz), other = max(dx, dz), blur = max(fwidth(nearest), 0.02);
  float lot = lotHash(floor(p / ${LOT.toFixed(1)}));
  // Yards: mostly concrete and gravel, some with a bit of lawn.
  vec3 yard = mix(vec3(0.36, 0.345, 0.315), vec3(0.27, 0.262, 0.235), lot);
  yard = mix(yard, vec3(0.115, 0.165, 0.062), step(0.66, lot) * smoothstep(-0.1, 0.15, patches + 0.12));
  yard *= 1.0 + grain * 0.7;
  vec3 kerb = vec3(0.4, 0.395, 0.375) * (1.0 + grain * 0.3);
  vec3 road = vec3(0.092, 0.095, 0.1) * (1.0 + grain * 1.0 + patches * 0.35);
  // White edge lines stop at junctions.
  float line = smoothstep(0.09 + blur, 0.09, abs(nearest - ${(STREET_HALF - 0.35).toFixed(2)})) * step(${(KERB + 1.2).toFixed(1)}, other) * smoothstep(0.7, 0.1, blur);
  road = mix(road, vec3(0.6), line * 0.8);
  vec3 color = mix(kerb, yard, smoothstep(${KERB.toFixed(1)} - blur, ${KERB.toFixed(1)} + blur, nearest));
  return mix(road, color, smoothstep(${STREET_HALF.toFixed(1)} - blur, ${STREET_HALF.toFixed(1)} + blur, nearest));
}`;

export function createTown(THREE, mergeGeometries, { random, lowDetail }) {
  const group = new THREE.Group();
  group.name = 'town';

  /* ---------- Buildings, front toward +Z ---------- */

  // `glow` marks window panes, which light up at night.
  const paint = (geometry, color, glow = 0) => {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    flat.deleteAttribute('uv');
    const { count } = flat.attributes.position, tint = new THREE.Color(color), colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) tint.toArray(colors, i * 3);
    flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    flat.setAttribute('glow', new THREE.BufferAttribute(new Float32Array(count).fill(glow), 1));
    return flat;
  };
  const box = (w, h, d, x, y, z, color) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), color);
  // A pane with a light frame, facing `side`: 0 front, 1 right, 2 back, 3 left.
  function pane(w, h, u, y, reach, side, frame = '#e9ebea') {
    const place = (geometry, lift) => geometry.translate(u, y + h / 2, reach + lift).rotateY(side * Math.PI / 2);
    return [paint(place(new THREE.PlaneGeometry(w + 0.16, h + 0.16), 0.015), frame), paint(place(new THREE.PlaneGeometry(w, h), 0.03), '#2f3d47', 1), paint(place(new THREE.PlaneGeometry(0.06, h), 0.04), frame)];
  }
  // Pitched roof over w x d, ridge along X; `hip` pulls the ridge ends in.
  function roof(w, d, rise, y, color, hip = 0) {
    const a = w / 2 + 0.45, b = d / 2 + 0.45, r = a - hip, t = 0.14;
    const v = [[-a, 0, b], [a, 0, b], [a, 0, -b], [-a, 0, -b], [-r, rise, 0], [r, rise, 0]];
    const faces = [[0, 1, 5], [0, 5, 4], [2, 3, 4], [2, 4, 5], [1, 2, 5], [3, 0, 4]];
    const position = faces.flatMap((face) => face.flatMap((i) => [v[i][0], v[i][1] + t, v[i][2]]));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.computeVertexNormals();
    return [paint(geometry.translate(0, y, 0), color), box(a * 2, t, b * 2, 0, y, 0, '#dcdcd6')];
  }
  const wallAround = (color) => [box(4.6, 1.15, 0.14, -2.9, 0, 6.2, color), box(1.7, 1.15, 0.14, 4.6, 0, 6.2, color), box(0.14, 1.15, 11.4, -5.4, 0, 0.5, color)];
  const carport = (color) => [
    paint(softBox(THREE, 1.62, 0.8, 3.6, 0.22, [12, 6]).translate(3.9, 0.7, 4), color), paint(softBox(THREE, 1.46, 0.78, 2.5, 0.3, [12, 6]).translate(3.9, 1.32, 3.7), '#222b32'), paint(softBox(THREE, 1.4, 0.1, 1.9, 0.3, [12, 4]).translate(3.9, 1.7, 3.65), color),
    ...[-1, 1].flatMap((x) => [-1.15, 1.15].map((z) => paint(new THREE.CylinderGeometry(0.29, 0.29, 0.18, 10).rotateZ(Math.PI / 2).translate(3.9 + x * 0.74, 0.29, 4 + z), '#15181a'))),
  ];
  function house({ wall, base = wall, roofColor, hip = 0, balcony = true, car }) {
    const w = 8.2, d = 7.4, front = d / 2 - 0.6;
    return [
      box(w, 2.75, d, -0.6, 0, -0.6, base), box(w - 0.5, 2.7, d - 0.3, -0.6, 2.75, -0.6, wall),
      ...roof(w - 0.5, d - 0.3, 1.75, 5.45, roofColor, hip).map((g) => g.translate(-0.6, 0, -0.6)),
      ...roof(3, 1.6, 0.4, 2.65, roofColor).map((g) => g.translate(1.5, 0, front + 0.6)),
      box(1, 2.1, 0.06, 1.5, 0.12, front + 0.02, '#5b4030'),
      ...pane(2.1, 1.9, -2.6, 0.35, front, 0), ...pane(1.7, 1.15, 1.6, 3.55, front - 0.15, 0),
      ...pane(1.5, 1.1, 0.6, 1.1, w / 2 - 0.6, 1), ...pane(1.3, 1.0, 1.0, 3.7, w / 2 - 0.85, 1),
      ...pane(1.4, 1.0, -0.8, 1.1, w / 2 + 0.6, 3), ...pane(1.3, 1.0, -0.6, 3.7, w / 2 + 0.35, 3),
      ...pane(1.6, 1.0, 1.8, 1.1, d / 2 + 0.6, 2), ...pane(1.6, 1.0, -1.4, 3.7, d / 2 + 0.45, 2),
      ...(balcony ? [box(3.5, 0.95, 0.1, -2.5, 2.95, front + 0.75, '#e4e3dd'), box(3.5, 0.12, 0.95, -2.5, 2.85, front + 0.3, '#cfcec8'), ...pane(2, 1.8, -2.5, 3.0, front - 0.15, 0)] : pane(1.7, 1.15, -2.5, 3.55, front - 0.15, 0)),
      box(0.75, 0.6, 0.3, -4.95, 0.1, 1.6, '#d5d6d3'),
      ...wallAround('#aeaba2'), ...(car ? carport(car) : []),
    ];
  }
  // Older single-storey house with a deep tiled roof and a wide sliding window.
  function bungalow({ wall, roofColor, car }) {
    const w = 9, d = 7, front = d / 2 - 1;
    return [
      box(w, 2.9, d, -0.4, 0, -1, wall), box(w + 0.04, 0.5, d + 0.04, -0.4, 0, -1, '#8d8880'), ...roof(w, d, 2.0, 2.9, roofColor, 1.6).map((g) => g.translate(-0.4, 0, -1)),
      ...pane(3.4, 1.95, -2.2, 0.35, front, 0, '#7a5a40'), box(3.8, 0.35, 0.8, -2.2, 0, front + 0.4, '#8a6b4c'), box(1.3, 2.05, 0.06, 1.7, 0.1, front + 0.02, '#6a4c36'),
      ...roof(2.4, 1.6, 0.4, 2.45, roofColor).map((g) => g.translate(1.7, 0, front + 0.6)),
      ...pane(1.6, 1.0, 1, 1.15, w / 2 - 0.4, 1), ...pane(1.6, 1.0, -1, 1.15, w / 2 + 0.4, 3), ...pane(2.0, 1.0, 1, 1.15, d / 2 + 1, 2),
      paint(softBox(THREE, 4.4, 1.0, 0.7, 0.35, [14, 6]).translate(-2.9, 0.5, 5.9), '#4d6237'), paint(softBox(THREE, 0.7, 1.0, 9, 0.35, [14, 6]).translate(-5.3, 0.5, 1.5), '#4d6237'), ...(car ? carport(car) : []),
    ];
  }
  function modern({ wall, accent, car }) {
    return [
      box(8, 5.9, 7.2, -0.6, 0, -0.6, wall), box(3.4, 5.95, 0.12, 1.5, 0, 3.05, accent), box(8.1, 0.18, 7.3, -0.6, 5.9, -0.6, '#6c7073'), box(2.6, 0.12, 1.5, 1.5, 2.5, 3.7, '#4a4d50'),
      box(1, 2.1, 0.06, 1.5, 0.1, 3.14, '#39302a'), ...pane(2.4, 0.7, -2.7, 1.5, 3, 0, '#33383c'), ...pane(2.4, 1.6, -2.7, 3.4, 3, 0, '#33383c'), ...pane(0.6, 1.8, 2.5, 3.3, 3.12, 0, '#33383c'),
      ...pane(1.8, 1.0, 0.6, 3.6, 3.4, 1, '#33383c'), ...pane(1.8, 0.7, -0.4, 1.5, 4.6, 3, '#33383c'), ...pane(1.8, 1.0, 0.8, 3.6, 4.6, 3, '#33383c'), ...pane(2, 1, 0.6, 3.6, 4.2, 2, '#33383c'),
      ...wallAround('#d9d8d3').slice(0, 1), ...(car ? carport(car) : []),
    ];
  }
  function apartment({ wall, band }) {
    const parts = [box(19, 9.3, 8.2, 0, 0, -1.2, wall), box(19.3, 0.45, 8.5, 0, 9.3, -1.2, band), box(2.4, 2, 2.4, -6, 9.7, -2, wall)];
    for (let floor = 0; floor < 3; floor += 1) {
      const y = floor * 3 + 0.2;
      parts.push(box(18.6, 0.14, 1.3, 0, y - 0.1, 3.4, '#bdbcb6'), box(18.6, 0.95, 0.1, 0, y + 0.05, 4.02, floor ? '#e6e4dd' : '#a9a79f'));
      for (let i = 0; i < 4; i += 1) {
        const x = (i - 1.5) * 4.65;
        parts.push(...pane(2.6, 2.0, x, y + 0.15, 2.9, 0), ...pane(1.1, 1.0, x, y + 1.0, 5.3, 2), box(0.1, 2.75, 1.25, x + 2.32, y, 3.42, wall));
      }
      parts.push(...pane(1, 1.2, 1.2, y + 0.9, 9.5, 1), ...pane(1, 1.2, -1.2, y + 0.9, 9.5, 3));
    }
    return parts;
  }
  function store() {
    return [
      box(14, 3.7, 8.6, 0, 0, -1.6, '#f0f0ec'), box(14.2, 0.85, 8.8, 0, 3.0, -1.6, '#f5f5f2'),
      box(14.24, 0.2, 8.84, 0, 3.55, -1.6, '#1f7a4d'), box(14.24, 0.2, 8.84, 0, 3.3, -1.6, '#e07b2a'), box(14.24, 0.2, 8.84, 0, 3.05, -1.6, '#c33a35'),
      ...[-5, -2.5, 2.5, 5].flatMap((x) => pane(2.3, 2.35, x, 0.4, 2.7, 0)), ...pane(2.1, 2.7, 0, 0.05, 2.7, 0, '#8f979b'),
      box(0.3, 5.4, 0.3, 6.6, 0, 6.6, '#cfd3d5'), box(2, 1.5, 0.35, 6.6, 5.2, 6.6, '#1f7a4d'), box(2.02, 0.5, 0.37, 6.6, 5.7, 6.6, '#f5f5f2'),
      ...carport('#b9bfc4').map((g) => g.translate(-7.5, 0, 1.4)), ...carport('#7a2f2b').map((g) => g.translate(-4.4, 0, 1.4)),
    ];
  }
  // [geometry, width along the street, share of lots]
  const KINDS = [
    [house({ wall: '#e8e2d3', roofColor: '#4b5157', car: '#e9ebec' }), LOT, 5],
    [house({ wall: '#d9cdb8', base: '#a58f76', roofColor: '#6a4636', hip: 2.6 }), LOT, 4],
    [house({ wall: '#cfd5d6', base: '#8f979b', roofColor: '#37424f', hip: 1.8, balcony: false, car: '#4b5c74' }), LOT, 4],
    [house({ wall: '#efece4', roofColor: '#7d3f33', balcony: false }), LOT, 2],
    [bungalow({ wall: '#ddd3c0', roofColor: '#4a5056' }), LOT, 4],
    [bungalow({ wall: '#cdc6b8', roofColor: '#5a4a40', car: '#dfe2e3' }), LOT, 3],
    [modern({ wall: '#f1f1ee', accent: '#4a4038', car: '#2d3338' }), LOT, 3],
    [modern({ wall: '#6d6f70', accent: '#b98d5e' }), LOT, 2],
    [apartment({ wall: '#d8cfc0', band: '#8b7a66' }), LOT * 2, 1.2],
    [store(), LOT * 2, 0.5],
  ].map(([parts, width, share]) => ({ geometry: mergeGeometries(parts), width, share }));
  const totalShare = KINDS.reduce((sum, { share }) => sum + share, 0);
  function pickKind(next) {
    let at = next() * totalShare;
    return KINDS.find(({ share }) => (at -= share) < 0) ?? KINDS[0];
  }

  const uNight = { value: 0 };
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = uNight;
    shader.vertexShader = `attribute float glow;\nvarying float vGlow;\n${shader.vertexShader}`
      // About half the windows are lit, a whole house or flat at a time.
      .replace('#include <begin_vertex>', `#include <begin_vertex>
  vec2 home = instanceMatrix[3].xz + floor(position.xy / 3.0) * 7.0;
  vGlow = glow * step(0.45, fract(sin(dot(home, vec2(12.9898, 78.233))) * 43758.5453));`);
    shader.fragmentShader = `uniform float uNight;\nvarying float vGlow;\n${shader.fragmentShader}`
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += vec3(1.0, 0.72, 0.4) * vGlow * uNight;');
  };

  /* ---------- Utility poles ---------- */

  const poleGeometry = mergeGeometries([
    paint(new THREE.CylinderGeometry(0.11, 0.17, 9.5, 8).translate(0, 4.75, 0), '#9c9b95'),
    box(1.9, 0.1, 0.1, 0, 8.6, 0, '#7f8284'), box(1.5, 0.1, 0.1, 0, 7.7, 0, '#7f8284'),
    paint(new THREE.CylinderGeometry(0.26, 0.26, 0.8, 10).translate(0.42, 6.75, 0), '#b4b8b9'),
    box(0.5, 0.3, 0.12, -0.2, 2.2, 0.16, '#2c6e9b'),
  ]);
  const WIRES = [[-0.85, 8.7], [0, 8.7], [0.85, 8.7], [-0.65, 7.8], [0.65, 7.8]];
  const wireMaterial = new THREE.LineBasicMaterial({ color: 0x23282c, transparent: true, opacity: 0.75 });

  /* ---------- Layout ---------- */

  let chunks = [];
  function clear() {
    for (const { root } of chunks) {
      root.traverse((item) => { if (item.isInstancedMesh) item.dispose(); if (item.isLineSegments) item.geometry.dispose(); });
    }
    group.clear();
    chunks = [];
  }

  function layout(width, height) {
    clear();
    const next = random(Math.round(width * 13 + height * 7));
    const w = width / 2, h = height / 2, rings = lowDetail ? 2 : 3;
    const extent = FIRST_STREET + rings * ROW;
    const buckets = new Map();
    const bucketAt = (x, z) => {
      const key = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
      if (!buckets.has(key)) buckets.set(key, { lots: new Map(), poles: [], wires: [], x: (Math.floor(x / CHUNK) + 0.5) * CHUNK, z: (Math.floor(z / CHUNK) + 0.5) * CHUNK });
      return buckets.get(key);
    };

    // One row of lots: `along` runs parallel to a street, `out` is its distance from the site.
    function row(out, facesSite, from, to, half, toWorld, angle) {
      let along = from;
      while (along < to) {
        const kind = pickKind(next), middle = along + kind.width / 2;
        // Cross streets interrupt the row.
        const clearance = Math.min(streetDistance(middle - kind.width / 2, half, true), streetDistance(middle, half, true), streetDistance(middle + kind.width / 2, half, true));
        if (clearance < KERB + 0.6 || middle + kind.width / 2 > to) { along += 1.5; continue; }
        // The odd empty lot keeps it from looking stamped.
        if (next() > 0.07) {
          const [x, z] = toWorld(middle, out);
          const { lots } = bucketAt(x, z);
          if (!lots.has(kind)) lots.set(kind, []);
          lots.get(kind).push({ x, z, angle: angle + (facesSite ? 0 : Math.PI), tint: 0.86 + next() * 0.2, warmth: next() * 0.05 });
        }
        along += kind.width;
      }
    }
    function poles(from, to, toWorld, isAlongX) {
      let last = null;
      for (let along = from; along <= to; along += 31) {
        const [x, z] = toWorld(along, FIRST_STREET + KERB - 0.25), bucket = bucketAt(x, z);
        bucket.poles.push({ x, z, angle: isAlongX ? Math.PI / 2 : 0 });
        if (last) for (const [side, y] of WIRES) {
          const at = (t) => { const sag = 0.7 * 4 * t * (1 - t); return isAlongX ? [last[0] + (x - last[0]) * t, y - sag, z + side] : [x + side, y - sag, last[1] + (z - last[1]) * t]; };
          for (let i = 0; i < 6; i += 1) bucket.wires.push(...at(i / 6), ...at((i + 1) / 6));
        }
        last = [x, z];
      }
    }
    const lotCentre = KERB + 6.6;
    for (const side of [-1, 1]) {
      const northSouth = (along, out) => [along, side * (h + out)], eastWest = (along, out) => [side * (w + out), along];
      for (let ring = 0; ring < rings; ring += 1) {
        const street = FIRST_STREET + ring * ROW;
        for (const [out, facesSite] of [[street + lotCentre, true], [street + ROW - lotCentre, false]]) {
          row(out, facesSite, -w - extent, w + extent, w, northSouth, side < 0 ? 0 : Math.PI);
          row(out, facesSite, -h - 1, h + 1, h, eastWest, side < 0 ? Math.PI / 2 : -Math.PI / 2);
        }
      }
      poles(-w - 30, w + 30, northSouth, true);
      poles(-h + 12, h - 8, eastWest, false);
    }

    const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), place = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), color = new THREE.Color();
    for (const bucket of buckets.values()) {
      const root = new THREE.Group();
      const instance = (geometry, items) => {
        const batch = new THREE.InstancedMesh(geometry, material, items.length);
        items.forEach(({ x, z, angle, tint = 1, warmth = 0 }, i) => {
          batch.setMatrixAt(i, matrix.compose(place.set(x, 0, z), turn.setFromAxisAngle(up, angle), one));
          batch.setColorAt(i, color.setRGB(tint + warmth, tint, tint - warmth));
        });
        root.add(batch);
      };
      bucket.lots.forEach((items, kind) => instance(kind.geometry, items));
      if (bucket.poles.length) instance(poleGeometry, bucket.poles);
      if (bucket.wires.length) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(bucket.wires, 3));
        root.add(new THREE.LineSegments(geometry, wireMaterial));
      }
      group.add(root);
      chunks.push({ root, x: bucket.x, z: bucket.z });
    }
  }

  return {
    group,
    layout,
    setNight(isNight) { uNight.value = isNight ? 0.95 : 0; },
    // Beyond `reach` the haze hides everything anyway.
    update(x, z, reach) {
      const limit = reach + CHUNK * 0.71;
      for (const chunk of chunks) chunk.root.visible = Math.hypot(chunk.x - x, chunk.z - z) < limit;
    },
  };
}
