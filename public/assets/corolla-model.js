// Procedural E210 Corolla sedan. Metres, +Z forward, right-hand-drive.
// Styling reference: Toyota 2025 Corolla brochure (exterior and interior).
// All details are local geometry/canvas textures; no remote model dependency.
import { buildCorollaBody } from './corolla-body.js';
import { buildCorollaInterior } from './corolla-interior.js';
import { sheet, softBox } from './soft-shapes.js';
import { createLampGlow } from './lamp-glow.js';
import { DRIVER_EYES, aimMirror } from './mirrors.js';
import { bakeCabinLight, cabinMaterial } from './cabin-light.js';

export function buildCorolla(THREE, car, paint, chrome, black, mirrors) {
  const root = new THREE.Group();
  root.name = 'sedanRoot';
  root.userData.previewPathAlias = 'corolla';
  car.add(root);
  const parts = { sedanRoot: root };
  parts.sedanMirrorSurfaces = [];
  const mat = (color, roughness = 0.65, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  // Two-tone cabin. These materials are lit through the windows, see cabin-light.js.
  const cabin = (color, roughness = 0.65, options = {}) => cabinMaterial(THREE, { color, roughness, ...options });
  const leather = cabin(0x444443, 0.62, { grain: 'leather' });
  const soft = cabin(0x9b9893, 0.85, { grain: 'moulded' });
  const headliner = cabin(0xd6d5d0, 1, { grain: 'knitted', side: THREE.DoubleSide });
  const innerBlack = cabin(0x27282a, 0.6, { grain: 'moulded' });
  const innerTrim = cabin(0x2a2b2d, 0.62, { grain: 'moulded', side: THREE.DoubleSide });
  const innerSatin = cabin(0x9a9fa3, 0.36, { metalness: 0.55 });
  const innerChrome = cabin(0xd8dee3, 0.18, { metalness: 0.9 });
  const piano = cabin(0x0c0d0f, 0.14);
  const gloss = mat(0x0b0d0f, 0.12, 0.1);
  const satin = mat(0x8c969f, 0.38, 0.55);
  const lens = mat(0x15232e, 0.16, 0.4);
  const led = new THREE.MeshStandardMaterial({ color: 0xf0f9ff, emissive: 0xd9eeff, emissiveIntensity: 0.8 });
  const red = new THREE.MeshStandardMaterial({ color: 0x9a121b, emissive: 0xe91d29, emissiveIntensity: 0.28, roughness: 0.2 });
  const amberLens = mat(0xc9781c, 0.25);
  const glass = new THREE.MeshStandardMaterial({ color: 0x8fb0ac, roughness: 0.04, metalness: 0.2, transparent: true, opacity: 0.24, depthWrite: false, side: THREE.DoubleSide });
  const name = (obj, label) => { obj.name = label; obj.userData.partName = label; return obj; };
  const group = (label, parent = root) => { const g = name(new THREE.Group(), label); parent.add(g); return g; };
  // Pieces the simulator always shows and hides together share one group, so the static
  // merge can join them into a single mesh per material.
  const SHARED = { shell: ['body', 'shoulderShell', 'hood', 'trunk', 'cabin', 'roofPanel', 'aPillarL', 'aPillarR', 'cPillarL', 'cPillarR', 'windshield', 'rearWindow', 'sideWindowL', 'sideWindowR', 'sideMirrorL', 'sideMirrorR', 'dashboard'],
    // Hidden from the driver's seat, where only their unlit backs would show.
    outside: ['frontBumper', 'rearBumper', 'grille', 'headlightL', 'headlightR', 'taillightL', 'taillightR', 'roofRailL', 'roofRailR'] };
  const sharedGroups = { shell: group('shell'), outside: group('outside') };
  const part = label => (parts[label] = Object.entries(SHARED).reduce((found, [key, labels]) => (labels.includes(label) ? sharedGroups[key] : found), null) ?? group(label));
  // Bevelled solids replace the old sharp boxes, without an extra library.
  function rounded(w, h, d, r = 0.025) {
    r = Math.min(r, w / 3, h / 3, d / 3);
    const s = new THREE.Shape();
    s.moveTo(-w / 2 + r, -h / 2 + r);
    s.lineTo(w / 2 - r, -h / 2 + r); s.lineTo(w / 2 - r, h / 2 - r);
    s.lineTo(-w / 2 + r, h / 2 - r); s.closePath();
    const geo = new THREE.ExtrudeGeometry(s, { depth: d - 2 * r, bevelEnabled: true, bevelSegments: Math.max(w, h, d) > 0.2 ? 3 : r < 0.008 ? 1 : 2, steps: 1, bevelSize: r, bevelThickness: r });
    geo.translate(0, 0, -d / 2 + r);
    return geo;
  }
  function mesh(parent, label, geo, material, x = 0, y = 0, z = 0) {
    // Stable unique sibling names keep preview edits from moving every slat/spoke.
    const siblings = parent.children.filter(child => child.name === label || child.name.startsWith(`${label}:`)).length;
    const m = name(new THREE.Mesh(geo, material), siblings ? `${label}:${siblings + 1}` : label);
    m.position.set(x, y, z); m.castShadow = !material.transparent; m.receiveShadow = true;
    parent.add(m); return m;
  }
  const box = (p, label, w, h, d, material, x = 0, y = 0, z = 0, r = 0.025) => mesh(p, label, rounded(w, h, d, r), material, x, y, z);
  function line(p, label, points, material, radius = 0.008) {
    const curve = new THREE.CatmullRomCurve3(points.map(v => new THREE.Vector3(...v)));
    return mesh(p, label, new THREE.TubeGeometry(curve, Math.max(8, points.length * 3), radius, radius < 0.007 ? 4 : 6, false), material);
  }
  function badge(p, x, y, z, size = 0.06) {
    const b = group('toyotaEmblem', p); b.position.set(x, y, z);
    for (const [sx, sy, dy] of [[1.45, 1, 0], [0.48, 0.94, 0], [1.12, 0.4, 0.35]]) {
      const ring = mesh(b, 'ellipse', new THREE.TorusGeometry(size, size * 0.095, 6, 32), chrome, 0, size * dy, 0);
      ring.scale.set(sx, sy, 1);
    }
    return b;
  }
  const aim = (object, view) => aimMirror(THREE, object, DRIVER_EYES.sedan, view);
  // Without a mirror system (a bare preview) the glass is simply shiny.
  function mirrorGlass({ side, width, height, power, radius }) {
    const surface = mirrors
      ? mirrors.glass({ vehicle: 'sedan', side, width, height, power, radius })
      : name(new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat(0xa1b4c2, 0.08, 0.85)), 'reflectiveGlass');
    parts.sedanMirrorSurfaces.push(surface);
    return surface;
  }

  const shell = buildCorollaBody(THREE, {
    part: Object.assign(part, { root }), mesh, line, box, badge,
    materials: {
      paint, black, chrome, satin, lens, led, red, glass, soft: headliner,
      gloss, innerTrim,
      liner: new THREE.MeshStandardMaterial({ color: 0x0c0d0e, roughness: 1, side: THREE.DoubleSide }),
      tailLens: mat(0x4a060b, 0.1, 0.15),
    },
  });
  // +X is the vehicle's left, although these parts were once named the other way round.
  for (const [label, side] of [['sideMirrorL', -1], ['sideMirrorR', 1]]) {
    const p = part(label);
    const at = [side * 0.985, 1.043, 0.655];
    const housing = group('mirrorHousing', p);
    housing.position.set(...at);
    housing.rotation.y = side * 0.2;
    // Shell: a rounded rectangle around the glass that closes toward the front. [x, y, z]
    const [halfW, halfH, depth] = [0.112, 0.077, 0.125];
    const ring = (turn, back, grow = 1) => {
      const a = turn * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), k = Math.sqrt(Math.max(0, 1 - back ** 2.6)) * grow;
      return [Math.sign(c) * Math.abs(c) ** 0.55 * halfW * k, Math.sign(s) * Math.abs(s) ** 0.6 * halfH * k * (1 - 0.1 * side * Math.sign(c) * Math.abs(c)) - 0.012 * back, back * depth];
    };
    // `sheet` turns surfaces toward a point; from far outside that is the outer face.
    const shellPart = (label, material, from, to, back0, back1, nu) => {
      const geometry = sheet(THREE, (u, v) => ring(from + (to - from) * u, back0 + (back1 - back0) * v), { nu, nv: 12, eye: [0, 0, 0.05] });
      const index = geometry.index.array;
      for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
      geometry.computeVertexNormals();
      return mesh(housing, label, geometry, material);
    };
    shellPart('mirrorCap', paint, -0.06, 0.56, 0.1, 1, 30);
    shellPart('mirrorCapLower', black, 0.56, 0.94, 0.1, 1, 20);
    shellPart('mirrorRim', black, 0, 1, 0, 0.1, 44);
    line(housing, 'mirrorRepeater', Array.from({ length: 7 }, (_, i) => { const q = ring(side > 0 ? 0.02 + i * 0.02 : 0.48 - i * 0.02, 0.62 + i * 0.03, 1.01); return [q[0], q[1] - 0.004, q[2]]; }), amberLens, 0.0045);
    // The glass is aimed on its own inside the housing: road horizon across the middle, a
    // strip of the car's own flank along the inner edge.
    const face = group('sideMirrorFace', p);
    face.position.set(at[0], at[1], at[2] + 0.014);
    aim(face, [side * 0.115, -0.03, -1]);
    face.add(mirrorGlass({ side: side > 0 ? 'left' : 'right', width: 0.196, height: 0.13, power: 6, radius: 1.4 }));
    p.updateMatrixWorld(true);
    // Black well between the rim and the glass, which looks back and so has its X reversed.
    const toHousing = new THREE.Matrix4().copy(housing.matrixWorld).invert().multiply(face.matrixWorld);
    mesh(housing, 'mirrorWell', sheet(THREE, (u, v) => {
      const a = u * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), rim = ring(u, 0);
      const inner = new THREE.Vector3(-Math.sign(c) * Math.abs(c) ** (1 / 3) * 0.0975, Math.sign(s) * Math.abs(s) ** (1 / 3) * 0.0645, -0.001).applyMatrix4(toHousing).toArray();
      return rim.map((value, i) => value + (inner[i] - value) * v);
    }, { nu: 48, nv: 2, eye: [0, 0, -3] }), black);
    // Arm from the mirror triangle to the underside of the housing.
    const foot = shell.greenhouse(0.79, 0.1, side);
    const arm = mesh(p, 'mirrorStalk', softBox(THREE, 0.16, 0.036, 0.075, 0.5), black, (foot[0] + at[0] - side * 0.03) / 2, foot[1] + 0.008, 0.735);
    arm.rotation.z = side * 0.1;
  }

  buildCorollaInterior(THREE, {
    parts, part, group, mesh, line, box, badge, mirrorGlass, aim, surfaces: shell,
    materials: {
      leather, soft, headliner, black: innerBlack, satin: innerSatin, chrome: innerChrome, gloss: piano,
      leatherBoth: cabin(0x444443, 0.62, { grain: 'leather', side: THREE.DoubleSide }),
      fabric: cabin(0x74726e, 1, { grain: 'woven' }), webbing: cabin(0x26272a, 0.9, { grain: 'woven', side: THREE.DoubleSide }), stitch: cabin(0xd9d2c5, 0.8),
    },
  });

  function display(parent, label, width, height, draw, pixels = [768, 320]) {
    const canvas = document.createElement('canvas'); canvas.width = pixels[0]; canvas.height = pixels[1];
    const ctx = canvas.getContext('2d'); draw(ctx, canvas.width, canvas.height);
    const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
    const screen = mesh(parent, label, new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }));
    screen.rotation.y = Math.PI; screen.castShadow = false;
    return { ctx, texture, screen };
  }
  const instrumentCluster = part('instrumentCluster'); instrumentCluster.position.set(-0.36, 0.993, 0.412); instrumentCluster.rotation.x = 0.2;
  box(instrumentCluster, 'clusterHousing', 0.37, 0.15, 0.05, innerBlack, 0, 0, 0.027, 0.02);
  // Hood over the gauges: one arched skin that runs forward into the dashboard.
  const hood = (drop) => (u, v) => {
    const t = u * 2 - 1, height = (1 - Math.abs(t) ** 3.4) * (1 - v * v * 0.8);
    return [-0.36 + t * (0.245 - 0.02 * v) * (1 - drop * 0.6), 0.968 + (0.112 - drop) * height, 0.35 + 0.27 * v + 0.03 * t * t];
  };
  mesh(parts.dashboard, 'clusterHood', sheet(THREE, hood(0), { nu: 40, nv: 10, eye: [-0.36, 3, 0.2] }), leather);
  mesh(parts.dashboard, 'clusterHoodLining', sheet(THREE, (u, v) => hood(0.014)(u, v * 0.35), { nu: 40, nv: 4, eye: [-0.36, 0.98, 0.4] }), innerBlack);
  line(parts.dashboard, 'clusterHoodLip', Array.from({ length: 33 }, (_, i) => { const p = hood(0.007)(i / 32, 0); return p; }), leather, 0.0078);
  let speed = 0, rpm = 0.18, gear = 'N', signal = 'off';
  function drawCluster(ctx, w, h) {
    ctx.fillStyle = '#05080b'; ctx.fillRect(0, 0, w, h);
    const cy = h * 0.53, radius = h * 0.42;
    const dial = (x, value, maximum, steps, label, unit, redFrom) => {
      const face = ctx.createRadialGradient(x, cy, radius * 0.3, x, cy, radius);
      face.addColorStop(0, '#0a1016'); face.addColorStop(0.86, '#101a22'); face.addColorStop(1, '#25323b');
      ctx.fillStyle = face; ctx.beginPath(); ctx.arc(x, cy, radius, 0, Math.PI * 2); ctx.fill();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (let i = 0; i <= steps * 2; i += 1) {
        const a = Math.PI * (0.75 + 0.75 * i / steps), major = i % 2 === 0, mark = i / (steps * 2) * maximum;
        ctx.strokeStyle = mark >= redFrom ? '#ff5a4f' : '#e3ebf0'; ctx.lineWidth = major ? 5 : 2.5;
        const inner = radius * (major ? 0.83 : 0.88);
        ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * inner, cy + Math.sin(a) * inner); ctx.lineTo(x + Math.cos(a) * radius * 0.95, cy + Math.sin(a) * radius * 0.95); ctx.stroke();
        if (major) { ctx.fillStyle = '#e3ebf0'; ctx.font = `500 ${Math.round(h * 0.062)}px sans-serif`; ctx.fillText(String(Math.round(mark)), x + Math.cos(a) * radius * 0.67, cy + Math.sin(a) * radius * 0.67); }
      }
      ctx.fillStyle = '#9fb0bb'; ctx.font = `${Math.round(h * 0.048)}px sans-serif`; ctx.fillText(unit, x, cy + radius * 0.8);
      if (label) { ctx.fillStyle = '#9fb0bb'; ctx.fillText(label, x, cy + radius * 0.42); }
      const a = Math.PI * (0.75 + 1.5 * Math.min(value / maximum, 1));
      ctx.strokeStyle = '#ff6a4d'; ctx.lineWidth = 6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x - Math.cos(a) * radius * 0.12, cy - Math.sin(a) * radius * 0.12); ctx.lineTo(x + Math.cos(a) * radius * 0.84, cy + Math.sin(a) * radius * 0.84); ctx.stroke(); ctx.lineCap = 'butt';
      ctx.fillStyle = '#1b242b'; ctx.beginPath(); ctx.arc(x, cy, radius * 0.13, 0, Math.PI * 2); ctx.fill();
    };
    dial(w * 0.2, rpm * 8, 8, 8, '', '×1000 r/min', 6.4);
    dial(w * 0.8, speed, 180, 9, '', 'km/h', 999);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f4f8fa'; ctx.font = `500 ${Math.round(h * 0.27)}px sans-serif`; ctx.fillText(String(speed), w / 2, h * 0.43);
    ctx.fillStyle = '#9fb0bb'; ctx.font = `${Math.round(h * 0.06)}px sans-serif`; ctx.fillText('km/h', w / 2, h * 0.6);
    ctx.fillStyle = '#1a2730'; ctx.fillRect(w * 0.445, h * 0.69, w * 0.11, h * 0.17);
    ctx.fillStyle = '#f4f8fa'; ctx.font = `600 ${Math.round(h * 0.12)}px sans-serif`; ctx.fillText(gear, w / 2, h * 0.78);
    for (const [side, x] of [['left', 0.4], ['right', 0.6]]) {
      const lit = signal === side, d = side === 'left' ? -1 : 1, cx = w * x, y = h * 0.14, s = h * 0.055;
      ctx.fillStyle = lit ? '#3fe07f' : '#131d23';
      ctx.beginPath(); ctx.moveTo(cx + d * s * 1.5, y); ctx.lineTo(cx, y - s * 1.2); ctx.lineTo(cx, y - s * 0.5); ctx.lineTo(cx - d * s * 1.2, y - s * 0.5); ctx.lineTo(cx - d * s * 1.2, y + s * 0.5); ctx.lineTo(cx, y + s * 0.5); ctx.lineTo(cx, y + s * 1.2); ctx.closePath(); ctx.fill();
    }
  }
  const clusterDisplay = display(instrumentCluster, 'liveGauges', 0.33, 0.124, drawCluster, [1064, 400]);
  clusterDisplay.screen.position.z = -0.001;
  let previous = '';
  parts.updateCockpit = (speedMs, rpmRatio, currentGear, currentSignal) => {
    speed = Math.round(Math.abs(speedMs) * 3.6); rpm = Math.round(rpmRatio * 40) / 40; gear = currentGear; signal = currentSignal;
    const key = `${speed}/${rpm}/${gear}/${signal}`;
    if (key === previous) return; previous = key;
    drawCluster(clusterDisplay.ctx, 1064, 400); clusterDisplay.texture.needsUpdate = true;
  };
  // Display audio: sits on the dashboard's edge, no higher than the gauge hood.
  const centerScreen = part('centerScreen'); centerScreen.position.set(0.045, 0.998, 0.408); centerScreen.rotation.x = 0.14;
  box(centerScreen, 'tabletBezel', 0.272, 0.166, 0.022, piano, 0, 0, 0.0125, 0.008);
  const mapDisplay = display(centerScreen, 'mapDisplay', 0.256, 0.15, (ctx, w, h) => {
    ctx.fillStyle = '#10181f'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#18232c'; ctx.fillRect(w * 0.13, h * 0.13, w * 0.87, h * 0.87);
    ctx.save(); ctx.beginPath(); ctx.rect(w * 0.13, h * 0.13, w * 0.87, h * 0.87); ctx.clip();
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const [colour, width] of [['#0e151b', 26], ['#33434f', 20]]) {
      ctx.strokeStyle = colour; ctx.lineWidth = width;
      for (const road of [[[0.1, 0.72], [0.45, 0.66], [1.05, 0.7]], [[0.36, 0], [0.42, 0.5], [0.38, 1.1]], [[0.72, 0], [0.7, 0.4], [0.78, 1.1]], [[0.1, 0.36], [0.5, 0.34], [1.05, 0.28]]]) {
        ctx.beginPath(); road.forEach(([x, y], i) => (i ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h))); ctx.stroke();
      }
    }
    ctx.fillStyle = '#7fd0f2'; ctx.beginPath(); ctx.moveTo(w * 0.41, h * 0.57); ctx.lineTo(w * 0.385, h * 0.69); ctx.lineTo(w * 0.41, h * 0.665); ctx.lineTo(w * 0.435, h * 0.69); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#c9d6de'; ctx.textBaseline = 'middle'; ctx.font = `500 ${Math.round(h * 0.075)}px sans-serif`;
    ctx.textAlign = 'right'; ctx.fillText(clock(), w * 0.97, h * 0.068);
    ctx.strokeStyle = '#8fa3b0'; ctx.lineWidth = 4;
    for (const [i, draw] of [(x, y) => { ctx.strokeRect(x - 13, y - 9, 26, 20); }, (x, y) => { ctx.beginPath(); ctx.arc(x - 6, y + 9, 6, 0, 7); ctx.moveTo(x, y + 9); ctx.lineTo(x, y - 14); ctx.lineTo(x + 11, y - 9); ctx.stroke(); }, (x, y) => { ctx.beginPath(); ctx.arc(x, y, 12, 0, 7); ctx.stroke(); }].entries()) draw(w * 0.065, h * (0.3 + i * 0.25));
  }, [1024, 600]);
  function clock() { const now = new Date(); return `${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`; }
  mapDisplay.screen.position.z = -0.0005;
  parts.wheelAssemblies = [];
  // One set of wheel geometries, shared by all four corners.
  const tire = mat(0x15171a, 0.92), rimDark = mat(0x1d2227, 0.4, 0.6), alloy = mat(0xb9c0c6, 0.26, 0.85), disc = mat(0x8b9196, 0.35, 0.8);
  const lathe = (points, segments) => new THREE.LatheGeometry(points.map(([r, x]) => new THREE.Vector2(r, x)), segments).rotateZ(-Math.PI / 2);
  // Tyre section from bead to bead: rounded sidewalls, square shoulders, four tread grooves.
  const tread = [];
  for (const x of [-0.062, -0.022, 0.022, 0.062]) tread.push([0.3145, x - 0.0055], [0.307, x - 0.0035], [0.307, x + 0.0035], [0.3145, x + 0.0055]);
  const tireGeometry = lathe([[0.206, -0.088], [0.222, -0.099], [0.258, -0.106], [0.29, -0.101], [0.3065, -0.09], [0.313, -0.078], ...tread, [0.313, 0.078], [0.3065, 0.09], [0.29, 0.101], [0.258, 0.106], [0.222, 0.099], [0.206, 0.088]], 56);
  const barrelGeometry = lathe([[0.212, 0.098], [0.21, 0.09], [0.196, 0.078], [0.19, 0.03], [0.186, -0.08], [0.205, -0.09]], 40);
  const lipGeometry = lathe([[0.2, 0.086], [0.207, 0.097], [0.2145, 0.099], [0.217, 0.092]], 48);
  const discGeometry = lathe([[0.05, 0.012], [0.142, 0.012], [0.142, 0.0], [0.05, 0.0]], 36);
  const hubGeometry = lathe([[0.0, 0.082], [0.026, 0.082], [0.031, 0.077], [0.034, 0.07], [0.062, 0.062], [0.066, 0.04]], 24);
  // Ten spokes in five pairs that open toward the rim and dish inward at the hub.
  const spokeGeometry = (() => {
    const position = [], index = [];
    const stations = [[0.05, 0.02, 0.062], [0.085, 0.0165, 0.066], [0.13, 0.0135, 0.077], [0.175, 0.0135, 0.086], [0.205, 0.018, 0.088]];
    for (let pair = 0; pair < 5; pair += 1) for (const lean of [-1, 1]) {
      const first = position.length / 3;
      stations.forEach(([radius, half, face], i) => {
        const centre = pair * Math.PI * 2 / 5 + lean * lerpAngle(i / (stations.length - 1));
        for (const [offset, depth] of [[-half, -0.026], [-half, -0.005], [-half * 0.72, 0], [half * 0.72, 0], [half, -0.005], [half, -0.026]]) {
          const y = Math.cos(centre) * radius - Math.sin(centre) * offset, z = Math.sin(centre) * radius + Math.cos(centre) * offset;
          position.push(face + depth, y, z);
        }
      });
      for (let i = 0; i < stations.length - 1; i += 1) for (let j = 0; j < 5; j += 1) {
        const a = first + i * 6 + j;
        index.push(a, a + 7, a + 1, a, a + 6, a + 7);
      }
    }
    function lerpAngle(t) { return 0.2 + 0.13 * t; }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setIndex(index);
    const flat = geometry.toNonIndexed();
    flat.computeVertexNormals();
    return flat;
  })();
  const boltGeometry = new THREE.CylinderGeometry(0.0085, 0.0085, 0.012, 6).rotateZ(Math.PI / 2);
  for (const [label, x, z, steerable] of [['wheelFL', -0.775, 1.35, true], ['wheelFR', 0.775, 1.35, true], ['wheelRL', -0.775, -1.35, false], ['wheelRR', 0.775, -1.35, false]]) {
    const pivot = group(label); pivot.position.set(x, 0.315, z);
    const side = Math.sign(x);
    // Outer faces are modelled toward +X; the left-hand pair is simply turned round.
    const turned = (geometry) => (side > 0 ? geometry : geometry.clone().rotateY(Math.PI));
    const wheel = group('rollingAssembly', pivot);
    mesh(wheel, 'tire', turned(tireGeometry), tire);
    mesh(wheel, 'rimBarrel', turned(barrelGeometry), rimDark);
    mesh(wheel, 'rimLip', turned(lipGeometry), alloy);
    mesh(wheel, 'spokes', turned(spokeGeometry), alloy);
    mesh(wheel, 'hub', turned(hubGeometry), alloy);
    mesh(wheel, 'brakeDisc', turned(discGeometry), disc);
    for (let j = 0; j < 5; j += 1) { const a = (j + 0.5) * Math.PI * 2 / 5; mesh(wheel, 'wheelNut', boltGeometry, black, side * 0.066, Math.cos(a) * 0.046, Math.sin(a) * 0.046); }
    // Bolted to the hub carrier: steers with the wheel but does not spin.
    const caliper = box(pivot, 'brakeCaliper', 0.05, 0.115, 0.05, rimDark, side * 0.012, 0.035, z > 0 ? -0.125 : 0.125, 0.012);
    caliper.rotation.x = z > 0 ? 0.25 : -0.25;
    parts.wheelAssemblies.push({ pivot, wheel, steerable, radius: 0.315 });
  }
  function lamp(label, face, color, size) {
    const material = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.02, roughness: 0.25 });
    const node = face(label, material);
    node.castShadow = false;
    const light = createLampGlow(THREE, color, size);
    node.geometry.computeBoundingSphere();
    const { center } = node.geometry.boundingSphere;
    light.position.set(center.x, center.y, center.z + Math.sign(center.z) * 0.07);
    root.add(light);
    return { mesh: node, light };
  }
  // +X is the vehicle's left when facing +Z (same convention as app signals).
  const signals = (name, sign) => [lamp(`frontSignal${name}`, shell.frontSignal(sign), 0xffaa31, 0.42), lamp(`rearSignal${name}`, shell.rearSignal(sign), 0xffaa31, 0.5)];
  parts.sedanSignalLamps = { left: signals('L', 1), right: signals('R', -1) };
  parts.sedanBrakeLamps = [-1, 1].map((sign) => lamp(`brake${sign}`, shell.brake(sign), 0xff2635, 0.65));
  parts.reverseLamps = [-1, 1].map((sign) => lamp(`reverse${sign}`, shell.reverse(sign), 0xeef5ff, 0.45));
  // One closed low-polygon hull casts the body's shadow. It leaks no light through panel
  // gaps, and the shadow pass draws a handful of meshes instead of every trim piece.
  root.traverse((node) => { if (node.isMesh) node.castShadow = node.name === 'tire'; });
  bakeCabinLight(THREE, root, [
    ...[0.42, 0.7, 0.93].flatMap((z) => [-0.52, -0.17, 0.17, 0.52].map((across) => [...shell.screen(z, across), 0.1])),
    ...[-1, 1].flatMap((side) => [[0.42, 0.13], [0.0, 0.19], [-0.62, 0.15], [-0.95, 0.1]].map(([z, area]) => [...shell.greenhouse(z, 0.5, side), area])),
    ...[-1.1, -1.35].flatMap((z) => [-0.35, 0.35].map((across) => [...shell.screen(z, across), 0.16])),
  ]);
  shell.buildShadowHull(root);
  // From the seat the glass is next to invisible; from outside it shows as tinted.
  parts.setSeated = (isSeated) => { glass.opacity = isSeated ? 0.045 : 0.24; };
  return parts;
}
