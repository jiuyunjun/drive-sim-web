// Shapes both vehicles share: padded blocks, turned parts and surfaces that pass smoothly
// through a few hand-placed cross-sections.

// A box with rounded, bulging faces. power 1 = ellipsoid, toward 0 = sharp box.
export function softBox(THREE, width, height, depth, power = 0.35, segments = [20, 14]) {
  const [around, up] = segments;
  const signed = (value, exponent) => Math.sign(value) * Math.abs(value) ** exponent;
  const position = [], normal = [], index = [];
  for (let j = 0; j <= up; j += 1) {
    const v = (j / up - 0.5) * Math.PI;
    for (let i = 0; i <= around; i += 1) {
      const u = i / around * Math.PI * 2;
      position.push(signed(Math.cos(v), power) * signed(Math.cos(u), power) * width / 2, signed(Math.sin(v), power) * height / 2, signed(Math.cos(v), power) * signed(Math.sin(u), power) * depth / 2);
      const n = new THREE.Vector3(signed(Math.cos(v), 2 - power) * signed(Math.cos(u), 2 - power) / width, signed(Math.sin(v), 2 - power) / height, signed(Math.cos(v), 2 - power) * signed(Math.sin(u), 2 - power) / depth).normalize();
      normal.push(n.x, n.y, n.z);
      if (i && j) {
        const a = (j - 1) * (around + 1) + i - 1, b = a + around + 1;
        index.push(a, b + 1, a + 1, a, b, b + 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setIndex(index);
  return geometry;
}

// Turned part along X from [radius, x] pairs.
export function turned(THREE, profile, segments = 32) {
  return new THREE.LatheGeometry(profile.map(([radius, x]) => new THREE.Vector2(Math.max(radius, 1e-4), x)), segments).rotateZ(-Math.PI / 2);
}

// Closed skin through elliptical sections [z, halfWidth, bottom, top]. `power` below 1
// squares the section off. In-between sections come from a spline, so four or five
// hand-placed ones are enough for a smooth tank.
export function sectionShell(THREE, sections, { along = 28, around = 28, power = 1 } = {}) {
  const curve = new THREE.CatmullRomCurve3(sections.map(([z, w]) => new THREE.Vector3(z, w, 0)), false, 'centripetal');
  const heights = new THREE.CatmullRomCurve3(sections.map(([z, , low, high]) => new THREE.Vector3(z, low, high)), false, 'centripetal');
  const signed = (value) => Math.sign(value) * Math.abs(value) ** power;
  const position = [], index = [];
  for (let j = 0; j <= along; j += 1) {
    const { x: z, y: w } = curve.getPoint(j / along), { y: low, z: high } = heights.getPoint(j / along);
    for (let i = 0; i < around; i += 1) {
      const a = i / around * Math.PI * 2;
      position.push(signed(Math.cos(a)) * Math.max(w, 0.002), (high + low) / 2 + signed(Math.sin(a)) * (high - low) / 2, z);
      if (!j) continue;
      const p = (j - 1) * around + i, q = (j - 1) * around + (i + 1) % around;
      index.push(p, q, q + around, p, q + around, p + around);
    }
  }
  const last = along * around;
  for (let i = 1; i < around - 1; i += 1) index.push(0, i + 1, i, last, last + i, last + i + 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

// Open sheet from a function of (u, v) in 0..1, facing the point `eye`.
export function sheet(THREE, surface, { nu = 12, nv = 8, eye }) {
  const position = [], index = [];
  for (let i = 0; i <= nu; i += 1) for (let j = 0; j <= nv; j += 1) {
    position.push(...surface(i / nu, j / nv));
    if (i && j) {
      const b = i * (nv + 1) + j, a = b - nv - 1;
      index.push(a - 1, b, a, a - 1, b - 1, b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const p = geometry.attributes.position, n = geometry.attributes.normal;
  let facing = 0;
  for (let i = 0; i < p.count; i += 1) facing += (eye[0] - p.getX(i)) * n.getX(i) + (eye[1] - p.getY(i)) * n.getY(i) + (eye[2] - p.getZ(i)) * n.getZ(i);
  if (facing < 0) {
    for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
    geometry.setIndex(index);
    geometry.computeVertexNormals();
  }
  return geometry;
}
