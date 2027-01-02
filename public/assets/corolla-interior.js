// Cabin of the sedan: dashboard, doors, console, wheel, seats. Right-hand drive, the
// driver sits at -X. Metres, +Z forward. The live gauges and the centre screen are added
// by corolla-model.js, which owns the canvases.
import { sheet, softBox } from './soft-shapes.js';
import { DRIVER_EYES } from './mirrors.js';

const lerp = (a, b, t) => a + (b - a) * t;
const EYE = DRIVER_EYES.sedan;

export function buildCorollaInterior(THREE, { parts, part, group, mesh, line, box, badge, mirrorGlass, aim, surfaces, materials }) {
  const { leather, soft, black, satin, chrome, gloss, fabric, headliner, stitch } = materials;
  const dashboard = part('dashboard');
  const pad = (parent, label, w, h, d, material, x, y, z, power = 0.35, segments) => mesh(parent, label, softBox(THREE, w, h, d, power, segments), material, x, y, z);
  const panel = (parent, label, surface, material, nu, nv) => mesh(parent, label, sheet(THREE, surface, { nu, nv, eye: EYE }), material);

  // Closed tub, so nothing outside shows through the floor.
  box(dashboard, 'cabinFloor', 1.58, 0.08, 2.58, black, 0, 0.335, -0.28);
  box(dashboard, 'firewall', 1.55, 0.56, 0.05, black, 0, 0.615, 0.93);
  for (const side of [-1, 1]) box(dashboard, 'carpetMat', 0.53, 0.018, 0.8, fabric, side * 0.39, 0.383, 0.1, 0.004);

  /* ---------- Dashboard ---------- */

  // One profile swept across the car: windscreen base, padded top, rolled edge, trim band,
  // then the lower panel falling away toward the knees. [height, distance forward]
  const profile = new THREE.CatmullRomCurve3([[0.975, 0.95], [0.985, 0.78], [0.985, 0.6], [0.972, 0.47], [0.945, 0.425], [0.915, 0.43], [0.885, 0.447], [0.85, 0.455], [0.8, 0.46], [0.72, 0.5], [0.62, 0.58], [0.54, 0.66]].map(([y, z]) => new THREE.Vector3(0, y, z)), false, 'centripetal');
  const dash = (x, s) => {
    const p = profile.getPoint(s);
    const edge = Math.abs(x) / 0.78;
    // Ends curl toward the doors.
    return [x, p.y - 0.012 * edge ** 4, p.z - 0.05 * edge ** 3];
  };
  const band = (from, to, left = -0.78, right = 0.78, lift = 0) => (u, v) => {
    const p = dash(lerp(left, right, u), lerp(from, to, v));
    p[2] -= lift;
    return p;
  };
  panel(dashboard, 'dashTop', band(0, 0.44), leather, 36, 16);
  // The pad carries on under the windscreen down to the glass; without it the road shows
  // through between the dashboard and the bonnet.
  const toGlass = (u, v) => {
    const p = dash(lerp(-0.78, 0.78, u), 0), q = surfaces.screen(1.005, lerp(1, -1, u) * surfaces.screenHalf);
    return [lerp(p[0], q[0], v), lerp(p[1], q[1] - 0.004, v) - 0.008 * Math.sin(Math.PI * v), lerp(p[2], q[2] + 0.004, v)];
  };
  panel(dashboard, 'dashToGlass', toGlass, leather, 36, 6);
  // Demister slot along the foot of the windscreen.
  for (const [from, to] of [[0.12, 0.47], [0.53, 0.88]]) line(dashboard, 'demister', Array.from({ length: 9 }, (_, i) => { const p = toGlass(lerp(from, to, i / 8), 0.42); return [p[0], p[1] + 0.001, p[2]]; }), black, 0.0045);
  panel(dashboard, 'trimBand', band(0.44, 0.585), gloss, 30, 4);
  panel(dashboard, 'dashLower', band(0.585, 1), soft, 30, 10);
  const across = (s, lift, from = -0.77, to = 0.77) => Array.from({ length: 13 }, (_, i) => { const p = dash(lerp(from, to, i / 12), s); return [p[0], p[1], p[2] - lift]; });
  line(dashboard, 'trimLine', across(0.585, 0.003), satin, 0.0035);
  line(dashboard, 'padSeam', across(0.36, 0.0012), stitch, 0.0011);
  line(dashboard, 'padSeam', across(0.375, 0.0012), stitch, 0.0011);
  // Slim air vents set into the band.
  for (const [x, w] of [[-0.67, 0.13], [0.66, 0.14]]) {
    const [, y, z] = dash(x, 0.51);
    const vent = group('vent', dashboard);
    vent.position.set(x, y, z - 0.004);
    vent.rotation.y = -Math.sign(x) * (Math.abs(x) / 0.78) ** 2 * 0.18;
    box(vent, 'ventFrame', w + 0.012, 0.05, 0.014, satin, 0, 0, 0, 0.005);
    box(vent, 'ventRecess', w, 0.04, 0.012, black, 0, 0, -0.004, 0.003);
    for (const slat of [-0.0115, 0, 0.0115]) box(vent, 'ventSlat', w - 0.006, 0.0022, 0.012, soft, 0, slat, -0.008, 0.0006);
    box(vent, 'ventTab', 0.012, 0.014, 0.008, satin, w * 0.18, 0, -0.015, 0.002);
  }
  // Glovebox outline and latch on the passenger side.
  const lower = (x, s, lift = 0.0015) => { const p = dash(x, s); return [p[0], p[1], p[2] - lift]; };
  line(dashboard, 'gloveboxGap', [lower(0.24, 0.65), lower(0.45, 0.645), lower(0.66, 0.65), lower(0.67, 0.78), lower(0.64, 0.9), lower(0.45, 0.91), lower(0.26, 0.9), lower(0.235, 0.78), lower(0.24, 0.65)], black, 0.0018);
  const latch = lower(0.45, 0.69, 0.006);
  box(dashboard, 'gloveboxLatch', 0.075, 0.016, 0.01, black, ...latch, 0.004);
  const start = lower(-0.63, 0.66, 0.006);
  mesh(dashboard, 'startButtonRing', new THREE.TorusGeometry(0.019, 0.0025, 8, 28), satin, ...start);
  mesh(dashboard, 'startButton', new THREE.CylinderGeometry(0.0175, 0.0175, 0.008, 28), black, ...start).rotation.x = Math.PI / 2;

  /* ---------- Climate panel and console ---------- */
  const climate = group('climate', dashboard);
  for (const x of [-0.03, 0.12]) {
    // The middle pair sits under the screen.
    box(climate, 'ventFrame', 0.135, 0.036, 0.016, satin, x - 0.045, 0.066, 0.004, 0.005);
    box(climate, 'ventRecess', 0.126, 0.028, 0.012, black, x - 0.045, 0.066, -0.001, 0.003);
    for (const slat of [-0.006, 0.006]) box(climate, 'ventSlat', 0.12, 0.0022, 0.012, soft, x - 0.045, 0.066 + slat, -0.006, 0.0006);
    box(climate, 'ventTab', 0.01, 0.012, 0.008, satin, x - 0.045, 0.066, -0.013, 0.002);
  }
  climate.position.set(0.045, 0.79, 0.446);
  climate.rotation.x = 0.1;
  box(climate, 'climatePanel', 0.32, 0.075, 0.026, gloss, 0, 0, 0, 0.009);
  for (const x of [-0.118, 0.118]) {
    mesh(climate, 'climateKnob', new THREE.CylinderGeometry(0.0235, 0.0255, 0.026, 32), black, x, 0, -0.022).rotation.x = Math.PI / 2;
    mesh(climate, 'climateKnobRing', new THREE.TorusGeometry(0.0238, 0.0022, 8, 32), chrome, x, 0, -0.034);
    box(climate, 'climateKnobMark', 0.002, 0.009, 0.002, stitch, x, 0.014, -0.0355, 0.0005);
  }
  for (let i = 0; i < 5; i += 1) box(climate, 'climateButton', 0.027, 0.013, 0.007, black, -0.062 + i * 0.031, -0.02, -0.014, 0.003);
  const console_ = group('console', dashboard);
  // Rises from between the seats to meet the climate panel.
  panel(console_, 'consoleTop', (u, v) => [lerp(-0.075, 0.165, u), lerp(0.605, 0.72, Math.max(0, (v - 0.55) / 0.45) ** 1.8), lerp(-0.36, 0.44, v)], gloss, 4, 14);
  for (const side of [-1, 1]) {
    const x = side < 0 ? -0.075 : 0.165;
    panel(console_, 'consoleSide', (u, v) => { const top = lerp(0.605, 0.72, Math.max(0, (u - 0.55) / 0.45) ** 1.8); return [x + side * 0.018 * v, lerp(top, 0.36, v), lerp(-0.36, 0.44, u)]; }, leather, 12, 3).material = materials.leatherBoth;
    line(console_, 'consoleEdge', Array.from({ length: 9 }, (_, i) => [x, lerp(0.605, 0.72, Math.max(0, (i / 8 - 0.55) / 0.45) ** 1.8) + 0.002, lerp(-0.36, 0.44, i / 8)]), satin, 0.0035);
  }
  pad(console_, 'shiftGaiter', 0.1, 0.09, 0.13, leather, 0.045, 0.635, 0.13, 0.55);
  box(console_, 'shiftSurround', 0.115, 0.008, 0.17, satin, 0.045, 0.612, 0.13, 0.004);
  const lever = mesh(console_, 'shiftLever', new THREE.CylinderGeometry(0.0085, 0.01, 0.1, 14), chrome, 0.045, 0.705, 0.125); lever.rotation.x = 0.12;
  pad(console_, 'shiftKnob', 0.05, 0.075, 0.062, leather, 0.045, 0.765, 0.132, 0.6);
  box(console_, 'shiftButton', 0.004, 0.022, 0.02, satin, 0.018, 0.77, 0.13, 0.002);
  box(console_, 'gateMarkers', 0.012, 0.003, 0.11, stitch, -0.002, 0.617, 0.13, 0.001);
  box(console_, 'parkingBrakeSwitch', 0.03, 0.012, 0.035, black, 0.045, 0.612, 0.0, 0.004);
  for (const z of [-0.075, -0.17]) {
    mesh(console_, 'cupWell', new THREE.CylinderGeometry(0.041, 0.037, 0.004, 24), black, 0.045, 0.6075, z);
    mesh(console_, 'cupRim', new THREE.TorusGeometry(0.041, 0.0028, 6, 28), satin, 0.045, 0.61, z).rotation.x = Math.PI / 2;
  }
  pad(console_, 'armrest', 0.2, 0.085, 0.3, leather, 0.045, 0.655, -0.43, 0.3);
  line(console_, 'armrestSeam', [[-0.03, 0.6965, -0.3], [-0.032, 0.6985, -0.43], [-0.03, 0.6965, -0.56]], stitch, 0.0011);
  // Pedals
  for (const [x, w, h, z] of [[-0.24, 0.045, 0.13, 0.76], [-0.37, 0.1, 0.055, 0.74]]) {
    box(dashboard, 'pedal', w, h, 0.012, black, x, 0.47, z, 0.004).rotation.x = 0.5;
    for (let i = -1; i <= 1; i += 1) box(dashboard, 'pedalGrip', w * 0.8, 0.005, 0.006, satin, x, 0.47 + i * h * 0.26, z - 0.009 + i * h * 0.13, 0.001);
  }

  /* ---------- Doors ---------- */
  for (const side of [-1, 1]) {
    const card = (from, to, z0, z1, lift = 0) => (u, v) => {
      const y = lerp(from, to, v), z = lerp(z0, z1, u);
      // Hollow where the arm goes, full again at the window sill.
      const hollow = 0.028 * Math.exp(-(((y - 0.83) / 0.055) ** 2));
      return [side * (0.79 + hollow - 0.02 * ((y - 0.45) / 0.5) ** 2 - lift), y, z];
    };
    panel(dashboard, 'doorLower', card(0.36, 0.7, -1.4, 0.88), soft, 10, 6);
    panel(dashboard, 'doorUpper', card(0.7, 0.955, -1.4, 0.88), leather, 14, 10);
    panel(dashboard, 'doorInsert', card(0.775, 0.875, -0.45, 0.42, 0.003), fabric, 10, 5);
    line(dashboard, 'doorTrim', [[side * 0.774, 0.915, 0.62], [side * 0.782, 0.893, 0.2], [side * 0.782, 0.888, -0.45]], satin, 0.0042);
    // Top of the door: closes the card against the glass, with the wiping seal on the far edge.
    const sill = (u, v) => {
      const z = lerp(-1.52, 1.0, u), glass = surfaces.greenhouse(z, 0.05, side);
      return [lerp(side * 0.771, glass[0] - side * 0.004, v), lerp(0.953, glass[1] + 0.002, v) + 0.006 * Math.sin(Math.PI * v), z];
    };
    panel(dashboard, 'doorSill', sill, leather, 26, 5);
    line(dashboard, 'sillSeal', Array.from({ length: 14 }, (_, i) => sill(lerp(0.01, 0.94, i / 13), 0.93)), black, 0.0045);
    pad(dashboard, 'doorArmrest', 0.085, 0.06, 0.52, leather, side * 0.755, 0.735, 0.02, 0.3);
    const switches = group('windowSwitches', dashboard);
    switches.position.set(side * 0.752, 0.768, 0.18);
    box(switches, 'switchPlate', 0.055, 0.006, 0.13, gloss, 0, 0, 0, 0.002);
    for (const [x, z] of side < 0 ? [[-0.012, 0.03], [0.014, 0.03], [-0.012, -0.015], [0.014, -0.015]] : [[0, 0.02]]) box(switches, 'windowSwitch', 0.017, 0.009, 0.028, black, x, 0.006, z, 0.003);
    const pull = group('doorRelease', dashboard);
    pull.position.set(side * 0.785, 0.865, 0.33);
    box(pull, 'releaseCup', 0.014, 0.05, 0.12, black, 0, 0, 0, 0.005);
    box(pull, 'releaseLever', 0.01, 0.017, 0.085, chrome, -side * 0.012, 0.004, 0, 0.004);
    mesh(dashboard, 'speaker', new THREE.CylinderGeometry(0.075, 0.075, 0.008, 32), black, side * 0.777, 0.52, 0.55).rotation.z = Math.PI / 2;
    mesh(dashboard, 'speakerRing', new THREE.TorusGeometry(0.076, 0.003, 6, 36), satin, side * 0.772, 0.52, 0.55).rotation.y = Math.PI / 2;
    // Tweeter in the mirror triangle.
    const sail = surfaces.greenhouse(0.83, 0.42, side);
    const tweeter = mesh(dashboard, 'tweeter', new THREE.CylinderGeometry(0.018, 0.02, 0.006, 24), black, sail[0] - side * 0.015, sail[1], sail[2]);
    tweeter.rotation.z = Math.PI / 2 + side * 0.42;
  }

  /* ---------- Overhead ---------- */
  // The mirror hangs from the glass on a ball joint, just below the roof lining.
  const mirror = group('centerMirror', dashboard);
  mirror.position.set(0.0, 1.322, 0.3);
  aim(mirror, [0.02, -0.022, -1]);
  pad(mirror, 'mirrorShell', 0.262, 0.079, 0.036, black, 0, 0, -0.0195, 0.3, [40, 14]);
  mirror.add(mirrorGlass({ side: 'center', width: 0.242, height: 0.06, power: 7 }));
  box(mirror, 'dippingTab', 0.03, 0.008, 0.016, black, 0, -0.042, -0.018, 0.003);
  line(dashboard, 'mirrorStem', [[0, 1.33, 0.322], [0, 1.346, 0.335], [0, 1.358, 0.338]], black, 0.0085);
  // Camera housing of the driver assistance, tucked against the glass.
  pad(dashboard, 'sensorHousing', 0.11, 0.022, 0.06, black, 0.0, 1.362, 0.338, 0.4).rotation.x = 0.5;
  for (const x of [-0.37, 0.37]) {
    const visor = pad(dashboard, 'sunVisor', 0.37, 0.015, 0.145, headliner, x, 1.382, 0.155, 0.22);
    visor.rotation.x = 0.2;
    line(dashboard, 'visorSeam', [[x - 0.17, 1.3875, 0.085], [x, 1.3885, 0.083], [x + 0.17, 1.3875, 0.085]], soft, 0.0009);
    box(dashboard, 'visorClip', 0.022, 0.016, 0.02, headliner, x - Math.sign(x) * 0.2, 1.388, 0.215, 0.004);
  }
  box(dashboard, 'mapLamp', 0.17, 0.014, 0.1, headliner, 0, 1.398, 0.1, 0.005);
  for (const x of [-0.045, 0.045]) box(dashboard, 'mapLampLens', 0.05, 0.004, 0.035, satin, x, 1.3905, 0.105, 0.002);
  for (const [x, z] of [[1, 0.0], [1, -0.85], [-1, -0.85]]) {
    // Grab handles over the doors, except the driver's.
    const at = (dz) => { const p = surfaces.greenhouse(z + dz, 1.1, x); return [p[0] - x * 0.05, p[1] - 0.042, p[2]]; };
    const ends = [-0.105, 0.105].map((dz) => { const p = surfaces.greenhouse(z + dz, 1.1, x); return [p[0] - x * 0.012, p[1] - 0.018, p[2]]; });
    line(dashboard, 'grabHandle', [ends[0], at(-0.085), at(0), at(0.085), ends[1]], headliner, 0.0095);
  }

  /* ---------- Steering wheel: rim in the XY plane, turned about its own Z ---------- */
  const wheel = part('steeringWheel');
  wheel.position.set(-0.36, 0.968, 0.185);
  // Square to the column, so the top of the rim is the part farthest from the driver.
  wheel.rotation.x = 0.38;
  mesh(wheel, 'leatherRim', new THREE.TorusGeometry(0.178, 0.0155, 14, 72), leather);
  // Thumb rests at ten and two.
  for (const a of [0.42, Math.PI - 0.42]) mesh(wheel, 'gripSwell', softBox(THREE, 0.042, 0.105, 0.043, 0.75, [14, 12]), leather, Math.cos(a) * 0.176, Math.sin(a) * 0.176, 0).rotation.z = a;
  mesh(wheel, 'rimSeam', new THREE.TorusGeometry(0.1635, 0.0011, 5, 72), stitch, 0, 0, -0.0055);
  pad(wheel, 'airbag', 0.132, 0.096, 0.06, leather, 0, -0.016, 0.004, 0.42);
  line(wheel, 'airbagSeam', Array.from({ length: 25 }, (_, i) => { const a = i / 24 * Math.PI * 2; return [Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.5 * 0.05, Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.5 * 0.034 - 0.016, -0.0268]; }), black, 0.0009);
  for (const side of [-1, 1]) {
    pad(wheel, 'spoke', 0.12, 0.042, 0.024, black, side * 0.112, -0.014, 0.006, 0.4, [16, 10]);
    line(wheel, 'spokeTrim', [[side * 0.07, -0.038, -0.012], [side * 0.12, -0.037, -0.011], [side * 0.16, -0.026, -0.006]], satin, 0.0042);
    // Direction pad and paired keys.
    mesh(wheel, 'controlPad', new THREE.CylinderGeometry(0.0145, 0.0145, 0.006, 24), gloss, side * 0.096, -0.012, -0.0085).rotation.x = Math.PI / 2;
    mesh(wheel, 'controlPadRing', new THREE.TorusGeometry(0.0148, 0.0011, 6, 24), satin, side * 0.096, -0.012, -0.0115);
    for (const y of [-0.021, -0.004]) box(wheel, 'controlKey', 0.021, 0.012, 0.007, satin, side * 0.126, y, -0.0085, 0.0025);
  }
  for (const side of [-1, 1]) line(wheel, 'lowerSpoke', [[side * 0.022, -0.05, 0.004], [side * 0.026, -0.11, 0.004], [side * 0.036, -0.168, 0.002]], satin, 0.0062);
  badge(wheel, 0, -0.012, -0.0295, 0.0145);
  // Low enough to leave the gauges in view through the upper half of the wheel.
  pad(dashboard, 'columnShroud', 0.125, 0.085, 0.24, black, -0.36, 0.905, 0.31, 0.45).rotation.x = 0.3;
  for (const side of [-1, 1]) {
    const stalk = mesh(dashboard, 'columnStalk', new THREE.CylinderGeometry(0.0085, 0.0065, 0.15, 12), black, -0.36 + side * 0.125, 0.925, 0.262);
    stalk.rotation.z = Math.PI / 2 + side * 0.12;
    box(dashboard, 'stalkMark', 0.022, 0.003, 0.003, stitch, -0.36 + side * 0.18, 0.931 + 0.009, 0.256, 0.001);
  }

  /* ---------- Seats ---------- */
  function seat(parent) {
    pad(parent, 'cushion', 0.5, 0.15, 0.52, leather, 0, 0, 0.0, 0.32);
    pad(parent, 'cushionInsert', 0.29, 0.05, 0.42, fabric, 0, 0.06, 0.015, 0.35);
    const back = group('seatBack', parent);
    back.position.set(0, 0.05, -0.22);
    back.rotation.x = -0.22;
    pad(back, 'backrest', 0.48, 0.6, 0.13, leather, 0, 0.27, 0, 0.34);
    pad(back, 'backInsert', 0.27, 0.5, 0.05, fabric, 0, 0.27, 0.052, 0.35);
    for (const side of [-1, 1]) {
      pad(back, 'sideBolster', 0.1, 0.4, 0.13, leather, side * 0.195, 0.23, 0.055, 0.5);
      pad(parent, 'cushionBolster', 0.09, 0.09, 0.44, leather, side * 0.215, 0.055, 0.0, 0.5);
      line(back, 'insertSeam', [[side * 0.138, 0.05, 0.073], [side * 0.142, 0.27, 0.079], [side * 0.13, 0.5, 0.071]], stitch, 0.0012);
      mesh(back, 'headrestPost', new THREE.CylinderGeometry(0.006, 0.006, 0.12, 10), chrome, side * 0.06, 0.6, 0);
    }
    pad(back, 'headrest', 0.26, 0.17, 0.1, leather, 0, 0.7, 0.02, 0.42);
  }
  for (const [label, x] of [['driverSeat', -0.37], ['passengerSeat', 0.37]]) {
    const holder = part(label);
    holder.position.set(x, 0.53, -0.38);
    seat(holder);
  }
  const { cabin } = parts;
  pad(cabin, 'rearBench', 1.34, 0.17, 0.5, leather, 0, 0.55, -0.98, 0.25, [28, 12]);
  pad(cabin, 'rearSeatBack', 1.32, 0.56, 0.15, leather, 0, 0.8, -1.24, 0.25, [28, 12]).rotation.x = -0.24;
  for (const x of [-0.38, 0.38]) {
    pad(cabin, 'rearInsert', 0.4, 0.4, 0.05, fabric, x, 0.8, -1.165, 0.35).rotation.x = -0.24;
    pad(cabin, 'rearHeadrest', 0.24, 0.13, 0.09, leather, x, 1.06, -1.31, 0.45);
  }
  box(cabin, 'parcelShelf', 1.36, 0.03, 0.4, soft, 0, 0.965, -1.45);
  for (const side of [-1, 1]) {
    // Belts come off an adjustable guide high on the centre pillar.
    const guide = surfaces.greenhouse(-0.35, 0.86, side), foot = surfaces.greenhouse(-0.35, 0.03, side);
    const strap = [[guide[0] - side * 0.036, guide[1] - 0.012], [lerp(guide[0], foot[0], 0.55) - side * 0.04, lerp(guide[1], foot[1], 0.55)], [side * 0.752, 0.93], [side * 0.748, 0.5]];
    panel(cabin, 'seatBelt', (u, v) => {
      const at = v * 3, i = Math.min(2, Math.floor(at)), k = at - i;
      return [lerp(strap[i][0], strap[i + 1][0], k), lerp(strap[i][1], strap[i + 1][1], k), -0.35 + (u - 0.5) * 0.046];
    }, materials.webbing, 2, 12);
    box(cabin, 'beltGuide', 0.016, 0.022, 0.058, black, guide[0] - side * 0.033, guide[1], -0.35, 0.008);
    line(cabin, 'guideTrack', [[guide[0] - side * 0.022, guide[1] + 0.03, -0.35], [lerp(guide[0], foot[0], 0.3) - side * 0.024, lerp(guide[1], foot[1], 0.3), -0.35]], black, 0.006);
  }
}
