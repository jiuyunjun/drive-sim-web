// Procedural E210 Corolla sedan. Metres, +Z forward, right-hand-drive.
// Styling reference: Toyota 2025 Corolla brochure (exterior and interior).
// All details are local geometry/canvas textures; no remote model dependency.
import { buildCorollaBody } from './corolla-body.js';
import { buildCorollaInterior } from './corolla-interior.js';
import { createLampGlow } from './lamp-glow.js';

export function buildCorolla(THREE, car, paint, chrome, black, Reflector) {
  const root = new THREE.Group();
  root.name = 'sedanRoot';
  root.userData.previewPathAlias = 'corolla';
  car.add(root);
  const parts = { sedanRoot: root };
  const mirrors = [];
  parts.mirrorSurfaces = mirrors;
  const mat = (color, roughness = 0.65, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  // Two-tone cabin, on the warm side because the light that reaches it is sky blue.
  const leather = mat(0x434241, 0.72);
  const soft = mat(0x9d9890, 0.88);
  const gloss = mat(0x0b0d0f, 0.12, 0.1);
  // Light grey roof lining. Real light bounces up from the seats; a little glow stands in for it.
  const headliner = new THREE.MeshStandardMaterial({ color: 0xb9b8b2, emissive: 0xb9b8b2, emissiveIntensity: 0.1, roughness: 1, side: THREE.DoubleSide });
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
  function mirrorFace(parent, label, w, h, position, rearDirection) {
    const mount = group(label, parent);
    mount.position.set(...position);
    // The surface normal bisects the directions toward the seated eye and road.
    const eyeDirection = new THREE.Vector3(-0.36, 1.245, -0.38).sub(mount.position).normalize();
    const normal = eyeDirection.add(new THREE.Vector3(...rearDirection).normalize()).normalize();
    // Keep the mirror's vertical axis upright even when its normal faces -Z.
    mount.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(normal, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)));
    box(mount, 'mirrorFrame', w + 0.022, h + 0.022, 0.024, black, 0, 0, -0.015, 0.006);
    const geometry = new THREE.PlaneGeometry(w, h);
    const surface = name(Reflector
      ? new Reflector(geometry, { color: 0xb6b6b6, textureWidth: 512, textureHeight: 512, clipBias: 0.001, multisample: 0 })
      : new THREE.Mesh(geometry, mat(0xa1b4c2, 0.08, 0.85)), 'reflectiveGlass');
    mount.add(surface);
    mirrors.push(surface);
    if (Reflector) {
      const renderReflection = surface.onBeforeRender;
      surface.onBeforeRender = function(renderer, scene, camera) {
        if (camera.userData.skipCarMirrors) return;
        // Views where the glass is a few pixels refresh it at a reduced rate.
        const now = performance.now(), interval = camera.userData.carMirrorInterval || 0;
        if (interval && now - (this.userData.reflectedAt || 0) < interval) return;
        this.userData.reflectedAt = now;
        // Suppress mirror-in-mirror passes and preserve the caller's viewport.
        const visibility = mirrors.map(m => m.visible);
        const viewport = renderer.getViewport(new THREE.Vector4());
        const scissor = renderer.getScissor(new THREE.Vector4());
        const scissorTest = renderer.getScissorTest();
        mirrors.forEach(m => { if (m !== surface) m.visible = false; });
        renderer.setScissorTest(false);
        try { renderReflection.call(this, renderer, scene, camera); }
        finally {
          mirrors.forEach((m, i) => { m.visible = visibility[i]; });
          renderer.setViewport(viewport); renderer.setScissor(scissor); renderer.setScissorTest(scissorTest);
        }
      };
    }
    return mount;
  }

  const shell = buildCorollaBody(THREE, {
    part: Object.assign(part, { root }), mesh, line, box, badge,
    materials: {
      paint, black, chrome, satin, lens, led, red, glass, soft: headliner,
      gloss,
      liner: new THREE.MeshStandardMaterial({ color: 0x0c0d0e, roughness: 1, side: THREE.DoubleSide }),
      tailLens: mat(0x4a060b, 0.1, 0.15),
    },
  });
  for (const [label, side] of [['sideMirrorL', -1], ['sideMirrorR', 1]]) {
    const p = part(label), foot = shell.mirrorMount(side);
    const stalk = box(p, 'mirrorStalk', 0.17, 0.026, 0.07, black, side * 0.875, foot[1] + 0.012, 0.735, 0.01);
    stalk.rotation.z = side * 0.16;
    const face = mirrorFace(p, 'sideMirrorFace', 0.165, 0.092, [side * 0.985, 1.062, 0.66], [side * 0.15, -0.05, -1]);
    // Housing: an egg cut off behind the glass, with a black lower half and a repeater.
    const cap = (from, to) => new THREE.SphereGeometry(1, 24, 14, 0, Math.PI, from, to).scale(0.108, 0.071, 0.115).rotateY(Math.PI);
    mesh(face, 'mirrorCap', cap(0, Math.PI * 0.6), paint, 0, 0, -0.012);
    mesh(face, 'mirrorCapLower', cap(Math.PI * 0.6, Math.PI * 0.4), black, 0, 0, -0.012);
    box(face, 'mirrorRepeater', 0.09, 0.008, 0.012, amberLens, 0, -0.012, -0.123, 0.003);
  }

  buildCorollaInterior(THREE, {
    parts, part, group, mesh, line, box, badge, mirrorFace,
    materials: { leather, soft, black, satin, chrome, gloss, headliner, leatherBoth: new THREE.MeshStandardMaterial({ color: 0x434241, roughness: 0.72, side: THREE.DoubleSide }), fabric: mat(0x75726d, 1), stitch: mat(0xe0d9cc, 0.8) },
  });

  function display(parent, label, width, height, draw, pixels = [768, 320]) {
    const canvas = document.createElement('canvas'); canvas.width = pixels[0]; canvas.height = pixels[1];
    const ctx = canvas.getContext('2d'); draw(ctx, canvas.width, canvas.height);
    const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
    const screen = mesh(parent, label, new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }));
    screen.rotation.y = Math.PI; screen.castShadow = false;
    return { ctx, texture, screen };
  }
  const instrumentCluster = part('instrumentCluster'); instrumentCluster.position.set(-0.36, 0.973, 0.399); instrumentCluster.rotation.x = -0.15;
  box(instrumentCluster, 'clusterHousing', 0.47, 0.17, 0.066, black, 0, 0, 0.027, 0.02);
  box(instrumentCluster, 'clusterHood', 0.49, 0.023, 0.13, leather, 0, 0.083, 0.014, 0.007);
  let speed = 0, rpm = 0.18, gear = 'N', signal = 'off';
  function drawCluster(ctx, w, h) {
    ctx.fillStyle = '#071017'; ctx.fillRect(0, 0, w, h);
    const dial = (x, value, maximum, label) => {
      ctx.strokeStyle = '#304652'; ctx.lineWidth = 8; ctx.beginPath(); ctx.arc(x, 163, 116, 0.75 * Math.PI, 2.25 * Math.PI); ctx.stroke();
      for (let i = 0; i <= 12; i++) {
        const a = Math.PI * (0.75 + 1.5 * i / 12);
        ctx.strokeStyle = i > 10 ? '#ff655b' : '#d0dee7'; ctx.lineWidth = i % 2 ? 2 : 4;
        ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * 96, 163 + Math.sin(a) * 96); ctx.lineTo(x + Math.cos(a) * 110, 163 + Math.sin(a) * 110); ctx.stroke();
        if (!(i % 2)) { ctx.fillStyle = '#c6d5df'; ctx.font = '16px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(String(Math.round(i / 12 * maximum)), x + Math.cos(a) * 79, 169 + Math.sin(a) * 79); }
      }
      const a = Math.PI * (0.75 + 1.5 * Math.min(value / maximum, 1));
      ctx.strokeStyle = '#f65b4f'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(x, 163); ctx.lineTo(x + Math.cos(a) * 89, 163 + Math.sin(a) * 89); ctx.stroke();
      ctx.fillStyle = '#c3d4df'; ctx.font = '18px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(label, x, 240);
    };
    dial(151, rpm * 8, 8, '×1000'); dial(617, speed, 240, 'km/h');
    ctx.textAlign = 'center'; ctx.fillStyle = '#f2f7fa'; ctx.font = '64px sans-serif'; ctx.fillText(String(speed), 384, 150);
    ctx.font = '20px sans-serif'; ctx.fillStyle = '#9dafbd'; ctx.fillText('km/h', 384, 182);
    ctx.fillStyle = '#f2f7fa'; ctx.font = '32px sans-serif'; ctx.fillText(gear, 384, 246);
    ctx.fillStyle = '#56da9c'; ctx.font = '26px sans-serif';
    if (signal === 'left') ctx.fillText('◀', 304, 48);
    if (signal === 'right') ctx.fillText('▶', 464, 48);
  }
  const clusterDisplay = display(instrumentCluster, 'liveGauges', 0.43, 0.139, drawCluster);
  clusterDisplay.screen.position.z = -0.009;
  let previous = '';
  parts.updateCockpit = (speedMs, rpmRatio, currentGear, currentSignal) => {
    speed = Math.round(Math.abs(speedMs) * 3.6); rpm = Math.round(rpmRatio * 40) / 40; gear = currentGear; signal = currentSignal;
    const key = `${speed}/${rpm}/${gear}/${signal}`;
    if (key === previous) return; previous = key;
    drawCluster(clusterDisplay.ctx, 768, 320); clusterDisplay.texture.needsUpdate = true;
  };
  const centerScreen = part('centerScreen'); centerScreen.position.set(0.055, 1.04, 0.438); centerScreen.rotation.x = -0.1;
  box(centerScreen, 'tabletBezel', 0.33, 0.206, 0.028, black, 0, 0, 0.015, 0.009);
  const mapDisplay = display(centerScreen, 'mapDisplay', 0.305, 0.177, (ctx, w, h) => {
    ctx.fillStyle = '#172632'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#344b58'; ctx.lineWidth = 10;
    for (let i = 0; i < 7; i++) { ctx.beginPath(); ctx.moveTo(i * 140 - 90, 0); ctx.lineTo(i * 140 + 20, h); ctx.stroke(); }
    for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.moveTo(0, i * 90 + 15); ctx.lineTo(w, i * 90 - 50); ctx.stroke(); }
    ctx.strokeStyle = '#52b9ee'; ctx.lineWidth = 12; ctx.beginPath(); ctx.moveTo(380, 310); ctx.lineTo(360, 180); ctx.lineTo(570, 155); ctx.lineTo(550, 40); ctx.stroke();
    ctx.fillStyle = '#e6f5ff'; ctx.beginPath(); ctx.moveTo(358, 181); ctx.lineTo(339, 215); ctx.lineTo(378, 207); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#0c151e'; ctx.fillRect(0, 0, 95, h); ctx.font = '32px sans-serif'; ctx.fillStyle = '#a8c9dd'; ctx.fillText('⌂', 28, 65); ctx.fillText('♪', 29, 156); ctx.fillText('⚙', 26, 255);
  });
  mapDisplay.screen.position.z = -0.001;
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
  shell.buildShadowHull(root);
  return parts;
}
