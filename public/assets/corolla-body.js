// Exterior sheet metal of the E210 sedan as continuous surfaces.
//
// The body is a handful of functions that map two parameters to a point: lower side,
// front and rear fascia, bonnet/boot deck and greenhouse. Neighbouring functions share
// their edges exactly, and every visible piece (door skin, window, lamp, grille, shut
// line) is a patch cut out of one of them. Normals come from the function, not from the
// triangles, so reflections flow across pieces the way they do across real panels.
// Metres, +Z forward.

const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (t) => Math.min(1, Math.max(0, t));

// Monotone cubic through [x, y] knots: no overshoot, so flat stretches stay flat.
function curve(knots) {
  const n = knots.length, slope = [], tangent = [];
  for (let i = 0; i < n - 1; i += 1) slope.push((knots[i + 1][1] - knots[i][1]) / (knots[i + 1][0] - knots[i][0]));
  for (let i = 0; i < n; i += 1) {
    const a = slope[i - 1] ?? slope[i], b = slope[i] ?? slope[i - 1];
    tangent.push(a * b <= 0 ? 0 : 2 * a * b / (a + b));
  }
  return (x) => {
    if (x <= knots[0][0]) return knots[0][1];
    if (x >= knots[n - 1][0]) return knots[n - 1][1];
    let i = 0;
    while (x > knots[i + 1][0]) i += 1;
    const h = knots[i + 1][0] - knots[i][0], t = (x - knots[i][0]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * knots[i][1] + (t3 - 2 * t2 + t) * h * tangent[i] + (3 * t2 - 2 * t3) * knots[i + 1][1] + (t3 - t2) * h * tangent[i + 1];
  };
}

const AXLES = [1.35, -1.35];
const AXLE_Y = 0.315;
const ARCH_RADIUS = 0.365;
const SILL_Y = 0.175;
const FRONT_Z = 1.8, REAR_Z = -2.0; // where the side skin hands over to the bumpers
const COWL_Z = 1.0, DECK_Z = -1.6;

/* ---------- Lower side ---------- */

const planWidth = curve([[-2.0, 0.862], [-1.7, 0.882], [-1.35, 0.889], [-0.6, 0.884], [0.6, 0.884], [1.35, 0.889], [1.6, 0.88], [1.8, 0.858]]);
// Width against height: tucked sill, hollow lower door, crisp shoulder, then tumblehome.
const sideSection = curve([[0, 0.945], [0.1, 0.975], [0.3, 0.968], [0.5, 0.977], [0.7, 0.996], [0.79, 1.0], [0.88, 0.988], [0.95, 0.968], [1, 0.935]]);
const shoulderHeight = curve([[-2.0, 0.975], [-1.6, 0.985], [-0.5, 0.968], [1.0, 0.94], [1.4, 0.913], [1.8, 0.85]]);

const sideWidth = (z, h) => {
  const y = lerp(SILL_Y, shoulderHeight(z), h);
  let flare = 0;
  for (const axle of AXLES) {
    const distance = Math.hypot(z - axle, y - AXLE_Y) - ARCH_RADIUS;
    flare += 0.011 * Math.exp(-((distance / 0.055) ** 2));
  }
  return planWidth(z) * sideSection(h) + flare;
};
const side = (z, h) => [sideWidth(z, h), lerp(SILL_Y, shoulderHeight(z), h), z];
const heightRatio = (z, y) => (y - SILL_Y) / (shoulderHeight(z) - SILL_Y);
const sideAt = (z, y) => side(z, heightRatio(z, y));

/* ---------- Bumpers ---------- */

// angle: 0 at the centreline, 1 where the bumper meets the side skin. Plan view is a
// superellipse, so it leaves the side skin tangentially.
function fascia(startZ, direction, reach, power) {
  return (angle, h) => {
    const a = angle * Math.PI / 2;
    const width = sideWidth(startZ, h);
    const y = lerp(SILL_Y, lerp(TOP_CENTRE[direction], shoulderHeight(startZ), Math.abs(angle) ** 2.2), h);
    return [
      Math.sign(a) * width * Math.abs(Math.sin(a)) ** (2 / power),
      y,
      startZ + direction * (reach(h) - Math.abs(startZ)) * Math.cos(a) ** (2 / power),
    ];
  };
}
const TOP_CENTRE = { 1: 0.79, '-1': 0.985 };
const front = fascia(FRONT_Z, 1, curve([[0, 2.2], [0.1, 2.262], [0.3, 2.292], [0.62, 2.288], [0.8, 2.265], [0.93, 2.215], [1, 2.165]]), 2.35);
const rear = fascia(REAR_Z, -1, curve([[0, 2.2], [0.14, 2.285], [0.34, 2.322], [0.5, 2.318], [0.555, 2.268], [0.75, 2.252], [0.9, 2.272], [0.965, 2.3], [1, 2.286]]), 2.9);

/* ---------- Bonnet and boot lid ---------- */

// across: -1..1 between the shoulders; along: 0 at the cowl, 1 at the bumper's top edge.
function deck(bumper, startZ, endZ, centreY, bow, drop, crown) {
  return (across, along) => {
    const tip = bumper(across, 1);
    const edge = side(lerp(startZ, endZ, along), 1);
    const inner = Math.abs(across);
    const startX = across * side(startZ, 1)[0];
    const start = startZ + bow * (1 - across * across);
    const z = lerp(start, tip[2], along);
    // Follow the side skin's own edge at the shoulder and relax to a straight blend inside.
    const x = lerp(lerp(startX, tip[0], along), Math.sign(across) * edge[0], inner ** 6);
    const middle = lerp(centreY, tip[1], along ** drop) + crown * Math.sin(Math.PI * Math.min(1, along * 1.02)) ** 1 * (1 - inner ** 2);
    return [x, lerp(middle, edge[1], inner ** 3.2), z];
  };
}
const bonnetBase = deck(front, COWL_Z, FRONT_Z, 0.985, 0.13, 2.0, 0.012);
// Two raised creases run from the pillars toward the badge.
const bonnet = (across, along) => {
  const point = bonnetBase(across, along);
  const crease = lerp(0.66, 0.44, along);
  point[1] += 0.007 * Math.exp(-(((Math.abs(across) - crease) / 0.055) ** 2)) * Math.sin(Math.PI * clamp01(along * 0.94 + 0.03));
  return point;
};
const boot = deck(rear, DECK_Z, REAR_Z, 1.0, -0.09, 1.0, 0.004);

/* ---------- Greenhouse ---------- */

const roofLine = curve([[-1.64, 1.0], [-1.5, 1.072], [-1.2, 1.232], [-0.92, 1.36], [-0.7, 1.41], [-0.35, 1.436], [-0.05, 1.436], [0.18, 1.41], [0.36, 1.345], [0.65, 1.19], [0.9, 1.046], [1.02, 0.972]]);
// up: 0 at the beltline, 1 where the side turns into the roof, 2 at the centreline.
const greenhouse = (z, up, sign = 1) => {
  const baseY = shoulderHeight(z) - 0.004, baseX = side(z, 1)[0] - 0.012;
  const top = Math.max(roofLine(z), baseY + 0.004);
  const corner = Math.min(0.05, (top - baseY) * 0.55);
  const eaveY = top - corner, eaveX = baseX - (eaveY - baseY) * 0.45;
  let x, y;
  if (up <= 1) {
    y = lerp(baseY, eaveY, up);
    x = lerp(baseX, eaveX, up) + 0.012 * Math.sin(Math.PI * up);
  } else {
    const r = 1 - (up - 1) ** 2;
    x = eaveX * r;
    y = eaveY + corner * (0.82 * Math.sqrt(Math.max(0, 1 - r ** 5)) + 0.18 * (1 - r * r));
  }
  // Curved glass: the centre of each screen stands proud of its pillars.
  const bulge = 1 - (x / baseX) ** 2;
  const screen = z > 0 ? 0.13 * clamp01((z - 0.05) / 0.5) : -0.09 * clamp01((-0.75 - z) / 0.5);
  return [x * sign, y, z + bulge * screen];
};
const PILLAR = 1.25; // width of the painted rail between side window and screens
const windowRear = (up) => -1.27 + 0.36 * up;

export function buildCorollaBody(THREE, { part, mesh, line, box, badge, materials }) {
  const { paint, black, chrome, satin, lens, led, red, glass, soft, gloss, innerTrim } = materials;

  // Turns a patch of a surface function into a mesh. `offset` lifts it off the panel.
  function patch(parent, label, surface, material, { u = [0, 1], v = [0, 1], nu = 12, nv = 8, offset = 0, uv = false } = {}) {
    const position = [], normal = [], texture = [], index = [];
    const e = 1e-3;
    const at = (a, b) => surface(lerp(u[0], u[1], a), lerp(v[0], v[1], b));
    const A = new THREE.Vector3(), B = new THREE.Vector3(), N = new THREE.Vector3(), P = new THREE.Vector3(), Q = new THREE.Vector3();
    const difference = (target, a0, b0, a1, b1) => target.set(...at(a1, b1)).sub(Q.set(...at(a0, b0)));
    for (let i = 0; i <= nu; i += 1) {
      for (let j = 0; j <= nv; j += 1) {
        const a = i / nu, b = j / nv;
        P.set(...at(a, b));
        difference(A, Math.max(0, a - e), b, Math.min(1, a + e), b);
        difference(B, a, Math.max(0, b - e), a, Math.min(1, b + e));
        N.crossVectors(A, B);
        // Where a patch pinches to a point, take the direction from just inside it.
        if (N.lengthSq() < 1e-16) {
          const ia = lerp(a, 0.5, 0.04), ib = lerp(b, 0.5, 0.04);
          difference(A, ia - e, ib, ia + e, ib);
          difference(B, ia, ib - e, ia, ib + e);
          N.crossVectors(A, B);
        }
        N.normalize();
        if (N.x * P.x + N.y * (P.y - 0.62) + N.z * (P.z - Math.max(-1.3, Math.min(1.3, P.z))) < 0) N.negate();
        position.push(P.x + N.x * offset, P.y + N.y * offset, P.z + N.z * offset);
        normal.push(N.x, N.y, N.z);
        texture.push(a, b);
      }
    }
    const row = nv + 1;
    for (let i = 0; i < nu; i += 1) for (let j = 0; j < nv; j += 1) {
      const a = i * row + j, b = a + row;
      const corner = (k) => new THREE.Vector3().fromArray(position, k * 3);
      const p = corner(a);
      A.copy(corner(b)).sub(p);
      B.copy(corner(b + 1)).sub(p);
      const facing = N.crossVectors(A, B).dot(Q.fromArray(normal, (b + 1) * 3).add(P.fromArray(normal, a * 3)));
      if (facing >= 0) index.push(a, b, b + 1, a, b + 1, a + 1);
      else index.push(a, b + 1, b, a, a + 1, b + 1);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    if (uv) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(texture, 2));
    geometry.setIndex(index);
    return mesh(parent, label, geometry, material);
  }
  const mirrored = (surface, sign) => (a, b) => { const p = surface(a, b); p[0] *= sign; return p; };
  // A thin dark seam (or bright trim) that follows a surface through the given parameters.
  const seam = (parent, label, surface, points, material = black, radius = 0.0028) => line(parent, label, points.map((p) => surface(...p)), material, radius);

  const body = part('body'), shoulderShell = part('shoulderShell'), hood = part('hood'), trunk = part('trunk');
  const frontBumper = part('frontBumper'), rearBumper = part('rearBumper'), grille = part('grille');
  const cabin = part('cabin'), roofPanel = part('roofPanel');

  /* ---------- Sides ---------- */
  for (const sign of [-1, 1]) {
    const skin = mirrored(side, sign), skinAt = mirrored(sideAt, sign);
    const sections = [[REAR_Z, AXLES[1] - ARCH_RADIUS, 5], [AXLES[1] + ARCH_RADIUS, AXLES[0] - ARCH_RADIUS, 26], [AXLES[0] + ARCH_RADIUS, FRONT_Z, 3]];
    for (const [from, to, nu] of sections) patch(body, 'sideSkin', skin, paint, { u: [from, to], nu, nv: 22 });
    for (const axle of AXLES) {
      const archPoint = (a) => [axle - ARCH_RADIUS * Math.cos(a * Math.PI), AXLE_Y + ARCH_RADIUS * Math.sin(a * Math.PI)];
      const fender = (a, b) => {
        const [z, y] = archPoint(a);
        return skin(z, lerp(heightRatio(z, y), 1, b));
      };
      patch(body, 'fender', fender, paint, { nu: 30, nv: 14 });
      // Rolled edge, then the liner behind it.
      const wrap = (from, to) => (a, b) => {
        const [z, y] = archPoint(a), p = skin(z, heightRatio(z, y));
        return [p[0] - sign * lerp(from, to, b), p[1], p[2]];
      };
      patch(body, 'archLip', wrap(0, 0.022), paint, { nu: 30, nv: 1 });
      const liner = patch(body, 'archLiner', wrap(0.022, 0.3), black, { nu: 18, nv: 1 });
      liner.material = materials.liner;
    }
    patch(body, 'sillGarnish', skin, black, { u: [AXLES[1] + ARCH_RADIUS + 0.01, AXLES[0] - ARCH_RADIUS - 0.01], v: [0, 0.075], nu: 14, nv: 2, offset: 0.004 });

    // Doors: shut lines, handles, fuel flap.
    const door = (points) => seam(body, 'doorShutline', skinAt, points);
    door([[0.83, 0.93], [0.86, 0.75], [0.84, 0.5], [0.8, 0.3]]);
    door([[-0.33, 0.95], [-0.32, 0.7], [-0.34, 0.45], [-0.36, 0.3]]);
    door([[-1.13, 0.965], [-1.0, 0.8], [-0.93, 0.66], [-0.88, 0.5], [-0.9, 0.3]]);
    door([[0.8, 0.3], [0.2, 0.285], [-0.4, 0.285], [-0.9, 0.3]]);
    for (const z of [-0.2, -0.97]) {
      patch(body, 'handleRecess', skinAt, black, { u: [z - 0.085, z + 0.075], v: [0.805, 0.85], nu: 4, nv: 2, offset: 0.0012 });
      const grip = skinAt(z, 0.835);
      box(body, 'doorHandle', 0.02, 0.022, 0.175, paint, grip[0] + sign * 0.02, grip[1] - 0.001, z, 0.009);
    }
    if (sign > 0) seam(body, 'fuelFlap', skinAt, [[-1.42, 0.87], [-1.3, 0.87], [-1.29, 0.86], [-1.29, 0.765], [-1.3, 0.755], [-1.42, 0.755], [-1.43, 0.765], [-1.43, 0.86], [-1.42, 0.87]], black, 0.0018);

    /* ---------- Greenhouse side ---------- */
    const house = (z, up) => greenhouse(z, up, sign);
    const suffix = sign < 0 ? 'L' : 'R';
    const windows = part(`sideWindow${suffix}`);
    const inset = (from, to) => (a, up) => house(lerp(typeof from === 'function' ? from(up) : from, typeof to === 'function' ? to(up) : to, a), up);
    patch(windows, 'frontDoorGlass', inset(-0.29, 0.72), glass, { v: [0.05, 0.965], nu: 12, nv: 6 });
    patch(windows, 'rearDoorGlass', inset(windowRear, -0.41), glass, { v: [0.05, 0.965], nu: 10, nv: 6 });
    patch(cabin, 'bPillar', inset(-0.41, -0.29), gloss, { nu: 2, nv: 6 });
    patch(cabin, 'mirrorSail', inset(0.72, 1.02), gloss, { nu: 6, nv: 3 });
    patch(cabin, 'beltSeal', inset((up) => windowRear(up) - 0.02, 0.98), gloss, { v: [0, 0.055], nu: 24, nv: 1, offset: 0.002 });
    patch(cabin, 'eaveSeal', inset(windowRear, 0.98), gloss, { v: [0.96, 1.0], nu: 28, nv: 1, offset: 0.002 });
    line(cabin, 'beltMoulding', Array.from({ length: 13 }, (_, i) => { const p = side(lerp(-1.3, 0.96, i / 12), 1); return [sign * (p[0] - 0.004), p[1] + 0.004, p[2]]; }), satin, 0.0045);
    const rail = part(`aPillar${suffix}`), quarter = part(`cPillar${suffix}`);
    patch(rail, 'roofRail', house, paint, { u: [-1.64, 1.02], v: [1, PILLAR], nu: 60, nv: 5 });
    patch(quarter, 'quarterPanel', inset(-1.64, windowRear), paint, { nu: 12, nv: 8 });
    // The same panels seen from the seats.
    patch(rail, 'pillarLining', house, soft, { u: [-1.6, 1.03], v: [0.9, PILLAR + 0.055], nu: 40, nv: 6, offset: -0.018 });
    patch(quarter, 'quarterLining', inset(-1.6, (up) => windowRear(up) + 0.01), soft, { nu: 8, nv: 4, offset: -0.018 });
    patch(cabin, 'bPillarLining', inset(-0.43, -0.27), soft, { nu: 4, nv: 10, offset: -0.02 });
    // Backs the foot of the pillar, where the linings meet at an angle.
    patch(cabin, 'pillarFoot', house, innerTrim, { u: [0.6, 1.02], v: [1, PILLAR], nu: 14, nv: 4, offset: -0.003 });
    patch(cabin, 'mirrorSailLining', inset(0.685, 1.02), innerTrim, { nu: 8, nv: 6, offset: -0.01 });
    // Closes the step between the door's top edge and the glass.
    patch(shoulderShell, 'beltLedge', (z, b) => { const p = side(z, 1), q = greenhouse(z, 0); return [sign * lerp(p[0], q[0], b), lerp(p[1], q[1], b), lerp(p[2], q[2], b)]; }, black, { u: [-1.62, 1.0], nu: 24, nv: 1 });
    seam(part(`roofRail${suffix}`), 'roofSeam', house, Array.from({ length: 14 }, (_, i) => [lerp(-0.78, 0.2, i / 13), PILLAR]), black, 0.0035);
  }

  /* ---------- Roof and screens ---------- */
  const full = (z, across) => greenhouse(z, across < 0 ? 2 + across : 2 - across, across < 0 ? 1 : -1);
  const width = [-(2 - PILLAR), 2 - PILLAR];
  patch(roofPanel, 'roof', full, paint, { u: [-0.82, 0.24], v: width, nu: 22, nv: 24 });
  patch(roofPanel, 'headliner', full, soft, { u: [-0.86, 0.26], v: width, nu: 22, nv: 22, offset: -0.022 });
  patch(part('windshield'), 'glass', full, glass, { u: [0.245, 1.015], v: width, nu: 18, nv: 20 });
  patch(part('rearWindow'), 'glass', full, glass, { u: [-1.63, -0.825], v: width, nu: 14, nv: 20 });
  // Ceramic borders hide the glued edges of both screens.
  patch(cabin, 'windshieldTopBand', full, gloss, { u: [0.235, 0.29], v: width, nu: 2, nv: 16, offset: 0.0015 });
  patch(cabin, 'rearScreenTopBand', full, gloss, { u: [-0.875, -0.815], v: width, nu: 2, nv: 16, offset: 0.0015 });
  for (const edge of [-1, 1]) {
    const border = edge < 0 ? [width[0], width[0] + 0.045] : [width[1] - 0.045, width[1]];
    patch(cabin, 'windshieldSideBand', full, gloss, { u: [0.24, 1.015], v: border, nu: 18, nv: 1, offset: 0.0015 });
    patch(cabin, 'rearScreenSideBand', full, gloss, { u: [-1.63, -0.82], v: border, nu: 14, nv: 1, offset: 0.0015 });
  }
  const cowl = (z, surface) => (across, b) => {
    const p = surface(across, 0), q = full(z, -across * (2 - PILLAR));
    return [lerp(p[0], q[0], b), lerp(p[1] - 0.012, q[1], b), lerp(p[2], q[2], b)];
  };
  patch(hood, 'cowlPanel', cowl(0.985, bonnet), black, { u: [-0.97, 0.97], nu: 24, nv: 2 });
  patch(trunk, 'rearShelfSeal', cowl(-1.61, boot), black, { u: [-0.97, 0.97], nu: 24, nv: 2 });
  for (const [from, to] of [[0.62, -0.02], [0.02, -0.55]]) {
    const arm = Array.from({ length: 7 }, (_, i) => { const p = full(lerp(0.985, 0.94, i / 6), lerp(from, to, i / 6) * 0.72); return [p[0], p[1] + 0.014, p[2] + 0.01]; });
    line(hood, 'wiper', arm, black, 0.0065);
  }
  const fin = new THREE.Shape();
  fin.moveTo(-0.09, 0); fin.lineTo(0.09, 0); fin.quadraticCurveTo(0.0, 0.02, -0.062, 0.062); fin.quadraticCurveTo(-0.082, 0.045, -0.09, 0);
  const finMesh = mesh(roofPanel, 'sharkFin', new THREE.ExtrudeGeometry(fin, { depth: 0.012, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.01, bevelSegments: 2 }).translate(0, 0, -0.006).rotateY(-Math.PI / 2), paint, 0, 1.408, -0.7);
  finMesh.rotation.x = -0.12;

  /* ---------- Bonnet and boot ---------- */
  patch(hood, 'bonnet', bonnet, paint, { u: [-1, 1], nu: 48, nv: 26 });
  for (const sign of [-1, 1]) seam(hood, 'bonnetGap', bonnet, Array.from({ length: 16 }, (_, i) => [sign * lerp(0.885, 0.8, (i / 15) ** 2), i / 15]));
  patch(trunk, 'bootLid', boot, paint, { u: [-1, 1], nu: 32, nv: 12 });
  for (const sign of [-1, 1]) seam(trunk, 'bootGap', boot, Array.from({ length: 8 }, (_, i) => [sign * 0.86, i / 7]));
  // Behind the closing panels it is dark, not see-through.
  box(body, 'underbody', 1.5, 0.06, 3.9, black, 0, 0.2, 0);
  box(body, 'engineBay', 1.36, 0.4, 0.62, black, 0, 0.55, 1.35);
  box(body, 'bootFloor', 1.3, 0.4, 0.4, black, 0, 0.6, -1.86);

  /* ---------- Front ---------- */
  patch(frontBumper, 'fascia', front, paint, { u: [-1, 1], nu: 60, nv: 26 });
  // Trapezoid that widens downward and wraps slightly round the corners.
  const between = (surface, low, high, left, right) => (a, b) => surface(lerp(left(b), right(b), a), lerp(low(a), high(a), b));
  const constant = (value) => () => value;
  const mouthHalf = (b) => lerp(0.64, 0.4, b ** 1.15);
  const mouth = between(front, (a) => 0.1 + 0.02 * (2 * a - 1) ** 2, constant(0.7), (b) => -mouthHalf(b), mouthHalf);
  patch(grille, 'grilleOpening', mouth, black, { nu: 32, nv: 8, offset: 0.003 });
  for (let i = 0; i < 9; i += 1) {
    const b = 0.07 + i * 0.105;
    patch(grille, 'grilleSlat', mouth, gloss, { u: [0.02, 0.98], v: [b, b + 0.042], nu: 26, nv: 1, offset: 0.013 });
  }
  const rim = [...Array.from({ length: 9 }, (_, i) => [0, 1 - i / 8]), ...Array.from({ length: 15 }, (_, i) => [(i + 1) / 16, 0]), ...Array.from({ length: 9 }, (_, i) => [1, i / 8])];
  seam(grille, 'grilleSurround', mouth, rim, gloss, 0.011);
  patch(frontBumper, 'lowerLip', front, black, { u: [-0.96, 0.96], v: [0, 0.075], nu: 40, nv: 2, offset: 0.007 });
  // Slim upper opening that ties the lamps together, with the badge in the middle.
  patch(grille, 'upperOpening', between(front, constant(0.845), constant(0.935), constant(-0.4), constant(0.4)), gloss, { nu: 24, nv: 2, offset: 0.004 });
  seam(grille, 'chromeWing', front, Array.from({ length: 25 }, (_, i) => [lerp(-0.44, 0.44, i / 24), 0.838]), chrome, 0.0055);
  const nose = front(0, 0.875);
  badge(grille, 0, nose[1], nose[2] + 0.018, 0.043).rotation.x = -0.18;
  for (const sign of [-1, 1]) {
    // Air curtain with fog lamp.
    const vent = between(front, (a) => lerp(0.2, 0.14, a), (a) => lerp(0.42, 0.52, a), constant(sign * 0.73), (b) => sign * lerp(0.9, 0.86, b));
    patch(frontBumper, 'airCurtain', vent, black, { nu: 8, nv: 6, offset: 0.004 });
    seam(frontBumper, 'curtainBlade', vent, Array.from({ length: 7 }, (_, i) => [0.04, i / 6]), gloss, 0.008);
    const fog = front(sign * 0.785, 0.29);
    const lamp = mesh(frontBumper, 'fogLamp', new THREE.CylinderGeometry(0.032, 0.032, 0.012, 20), lens, fog[0], fog[1], fog[2] + 0.008);
    lamp.rotation.set(Math.PI / 2, 0, -sign * 0.9);
    seam(frontBumper, 'bumperGap', front, Array.from({ length: 10 }, (_, i) => [sign * 0.998, lerp(0.34, 1, i / 9)]));

    // Headlamp: swept-back lens with an L-shaped daylight strip and two projectors.
    const lampPart = part(sign < 0 ? 'headlightL' : 'headlightR');
    const lampLow = (a) => lerp(0.815, 0.865, a ** 1.4), lampHigh = (a) => lerp(0.945, 0.99, a);
    const lampShape = between(front, lampLow, lampHigh, constant(sign * 0.42), constant(sign * 0.985));
    patch(lampPart, 'headlampLens', lampShape, lens, { nu: 22, nv: 5, offset: 0.006 });
    patch(lampPart, 'daylightStrip', lampShape, led, { u: [0.05, 0.9], v: [0.07, 0.19], nu: 18, nv: 1, offset: 0.0085 });
    patch(lampPart, 'daylightHook', lampShape, led, { u: [0.83, 0.9], v: [0.19, 0.72], nu: 2, nv: 4, offset: 0.0085 });
    for (const a of [0.22, 0.42, 0.62]) {
      const centre = front(sign * lerp(0.42, 0.985, a), lerp(lampLow(a), lampHigh(a), 0.56));
      const outward = new THREE.Vector3(...front(sign * lerp(0.42, 0.985, a), 0.9)).sub(new THREE.Vector3(0, centre[1], 1.35)).normalize();
      for (const [radius, depth, material, name] of [[0.023, 0.007, satin, 'projectorRing'], [0.0165, 0.0095, led, 'projector']]) {
        const disc = mesh(lampPart, name, new THREE.CylinderGeometry(radius, radius, 0.006, 20), material, ...centre.map((value, i) => value + outward.getComponent(i) * depth));
        disc.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), outward);
      }
    }
  }

  /* ---------- Rear ---------- */
  patch(rearBumper, 'fascia', rear, paint, { u: [-1, 1], nu: 56, nv: 34 });
  patch(rearBumper, 'diffuser', between(rear, constant(0), (a) => 0.17 + 0.05 * Math.sin(Math.PI * a) ** 0.5, constant(-0.86), constant(0.86)), black, { nu: 40, nv: 3, offset: 0.006 });
  patch(rearBumper, 'plateRecess', rear, black, { u: [-0.045, 0.045], v: [0.56, 0.735], nu: 12, nv: 4, offset: 0.0015 });
  seam(trunk, 'bootSill', rear, Array.from({ length: 21 }, (_, i) => [lerp(-0.4, 0.4, i / 20), 0.545]));
  for (const sign of [-1, 1]) {
    seam(trunk, 'bootSide', rear, Array.from({ length: 9 }, (_, i) => [sign * lerp(0.4, 0.46, i / 8), lerp(0.545, 0.985, i / 8)]));
    seam(rearBumper, 'bumperGap', rear, Array.from({ length: 8 }, (_, i) => [sign * 0.998, lerp(0.22, 0.6, i / 7)]));
    patch(rearBumper, 'reflector', rear, red, { u: [sign * 0.6, sign * 0.78], v: [0.262, 0.3], nu: 8, nv: 1, offset: 0.004 });
    const lampPart = part(sign < 0 ? 'taillightL' : 'taillightR');
    const lampShape = between(rear, (a) => lerp(0.74, 0.7, a), (a) => lerp(0.885, 0.93, a), constant(sign * 0.2), constant(sign * 0.985));
    patch(lampPart, 'tailLens', lampShape, materials.tailLens, { nu: 26, nv: 5, offset: 0.006 });
    patch(lampPart, 'tailStripUpper', lampShape, red, { u: [0.05, 0.94], v: [0.74, 0.86], nu: 20, nv: 1, offset: 0.0085 });
    patch(lampPart, 'tailStripLower', lampShape, red, { u: [0.4, 0.94], v: [0.12, 0.24], nu: 14, nv: 1, offset: 0.0085 });
    patch(lampPart, 'tailStripEnd', lampShape, red, { u: [0.9, 0.94], v: [0.24, 0.74], nu: 2, nv: 3, offset: 0.0085 });
  }
  patch(trunk, 'tailGarnish', rear, chrome, { u: [-0.19, 0.19], v: [0.755, 0.785], nu: 14, nv: 1, offset: 0.007 });
  const tail = rear(0, 0.86);
  badge(trunk, 0, tail[1], tail[2] - 0.012, 0.038);

  // Registration plates, clearly made up.
  const plateCanvas = document.createElement('canvas');
  plateCanvas.width = 512; plateCanvas.height = 256;
  const ctx = plateCanvas.getContext('2d');
  ctx.fillStyle = '#f7f8f4'; ctx.fillRect(0, 0, 512, 256);
  ctx.strokeStyle = '#c9cec8'; ctx.lineWidth = 8; ctx.strokeRect(6, 6, 500, 244);
  ctx.fillStyle = '#0b6b45'; ctx.textAlign = 'center';
  ctx.font = 'bold 58px sans-serif'; ctx.fillText('練習 300', 256, 78);
  ctx.font = 'bold 40px sans-serif'; ctx.fillText('れ', 50, 186);
  ctx.font = 'bold 132px sans-serif'; ctx.fillText('20-26', 290, 212);
  const plateTexture = new THREE.CanvasTexture(plateCanvas);
  plateTexture.colorSpace = THREE.SRGBColorSpace;
  plateTexture.anisotropy = 4;
  const plateMaterial = new THREE.MeshStandardMaterial({ map: plateTexture, roughness: 0.5 });
  const plate = (parent, y, z, turn) => {
    const node = mesh(parent, 'registrationPlate', new THREE.PlaneGeometry(0.33, 0.165), plateMaterial, 0, y, z);
    node.rotation.y = turn;
  };
  plate(frontBumper, front(0, 0.36)[1], front(0, 0.36)[2] + 0.028, 0);
  plate(trunk, rear(0, 0.64)[1], rear(0, 0.62)[2] - 0.016, Math.PI);

  // Lamp faces the caller turns into indicators, brake and reversing lamps.
  const lampFace = (surface, sign, u, v) => (label, material) => patch(part.root, label, surface, material, { u: [sign * u[0], sign * u[1]], v, nu: 8, nv: 1, offset: 0.0105 });
  function buildShadowHull(parent) {
    const hull = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    hull.shadowSide = THREE.DoubleSide;
    // Slightly inside the real panels, so the car does not speckle its own paint.
    const coarse = (label, surface, options) => { const node = patch(parent, label, surface, hull, { ...options, offset: -0.03 }); node.receiveShadow = false; node.castShadow = true; };
    for (const sign of [-1, 1]) {
      const skin = mirrored(side, sign), house = (z, up) => greenhouse(z, up, sign);
      coarse('shadowHull', (z, b) => {
        const nearest = AXLES.reduce((best, axle) => Math.min(best, Math.abs(z - axle)), 9);
        const lift = nearest < ARCH_RADIUS ? heightRatio(z, AXLE_Y + Math.sqrt(ARCH_RADIUS ** 2 - nearest ** 2)) : 0;
        return skin(z, lerp(lift, 1, b));
      }, { u: [REAR_Z, FRONT_Z], nu: 40, nv: 2 });
      coarse('shadowHull', house, { u: [-1.64, 1.02], v: [0, 2], nu: 16, nv: 8 });
    }
    coarse('shadowHull', front, { u: [-1, 1], nu: 16, nv: 3 });
    coarse('shadowHull', rear, { u: [-1, 1], nu: 16, nv: 3 });
    coarse('shadowHull', bonnet, { u: [-1, 1], nu: 8, nv: 4 });
    coarse('shadowHull', boot, { u: [-1, 1], nu: 8, nv: 3 });
    coarse('shadowHull', (x, z) => [x, 0.25, z], { u: [-0.8, 0.8], v: [-2.1, 2.1], nu: 1, nv: 1 });
  }
  return {
    buildShadowHull,
    frontSignal: (sign) => lampFace(front, sign, [0.9, 0.978], [0.885, 0.902]),
    rearSignal: (sign) => lampFace(rear, sign, [0.62, 0.9], [0.808, 0.832]),
    brake: (sign) => lampFace(rear, sign, [0.3, 0.9], [0.852, 0.872]),
    reverse: (sign) => lampFace(rear, sign, [0.32, 0.5], [0.77, 0.8]),
    // For the cabin, which has to meet the glass from the inside.
    greenhouse, screen: full, screenHalf: 2 - PILLAR,
  };
}
