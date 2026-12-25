// Cabin of the sedan: dashboard, doors, console, wheel, seats. Right-hand drive, the
// driver sits at -X. Metres, +Z forward. The live gauges and the centre screen are added
// by corolla-model.js, which owns the canvases.
import { sheet, softBox } from './soft-shapes.js';

const lerp = (a, b, t) => a + (b - a) * t;
const EYE = [-0.36, 1.245, -0.38];

export function buildCorollaInterior(THREE, { parts, part, group, mesh, line, box, badge, mirrorFace, materials }) {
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
    // Ends curl toward the doors; a cowl rises over the gauges.
    const cowl = 0.024 * Math.exp(-(((x + 0.36) / 0.22) ** 4)) * Math.exp(-(((s - 0.27) / 0.2) ** 2));
    return [x, p.y + cowl - 0.012 * edge ** 4, p.z - 0.05 * edge ** 3];
  };
  const band = (from, to, left = -0.78, right = 0.78, lift = 0) => (u, v) => {
    const p = dash(lerp(left, right, u), lerp(from, to, v));
    p[2] -= lift;
    return p;
  };
  panel(dashboard, 'dashTop', band(0, 0.44), leather, 36, 16);
  panel(dashboard, 'trimBand', band(0.44, 0.585), gloss, 30, 4);
  panel(dashboard, 'dashLower', band(0.585, 1), soft, 30, 10);
  const across = (s, lift, from = -0.77, to = 0.77) => Array.from({ length: 13 }, (_, i) => { const p = dash(lerp(from, to, i / 12), s); return [p[0], p[1], p[2] - lift]; });
  line(dashboard, 'trimLine', across(0.585, 0.003), satin, 0.0035);
  line(dashboard, 'padSeam', across(0.36, 0.0012), stitch, 0.0011);
  line(dashboard, 'padSeam', across(0.375, 0.0012), stitch, 0.0011);
  // Slim air vents set into the band.
  for (const [x, w] of [[-0.67, 0.13], [-0.125, 0.1], [0.215, 0.1], [0.66, 0.14]]) {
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
    line(dashboard, 'sillSeal', [[side * 0.784, 0.962, 0.86], [side * 0.788, 0.966, 0], [side * 0.788, 0.972, -1.3]], black, 0.009);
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
    mesh(dashboard, 'tweeter', new THREE.CylinderGeometry(0.02, 0.02, 0.006, 20), black, side * 0.745, 1.015, 0.72).rotation.z = Math.PI / 2;
  }

  /* ---------- Overhead ---------- */
  box(dashboard, 'mirrorStem', 0.022, 0.09, 0.03, black, 0.0, 1.358, 0.36, 0.007);
  mirrorFace(dashboard, 'centerMirror', 0.245, 0.07, [0.0, 1.296, 0.345], [0, -0.02, -1]);
  pad(dashboard, 'mirrorSensor', 0.1, 0.05, 0.07, black, 0.0, 1.372, 0.4, 0.5);
  for (const x of [-0.34, 0.34]) {
    const visor = pad(dashboard, 'sunVisor', 0.36, 0.012, 0.13, headliner, x, 1.388, 0.13, 0.25);
    visor.rotation.x = 0.17;
  }
  box(dashboard, 'mapLamp', 0.13, 0.014, 0.08, headliner, 0, 1.4, 0.1, 0.005);

  /* ---------- Steering wheel: rim in the XY plane, turned about its own Z ---------- */
  const wheel = part('steeringWheel');
  wheel.position.set(-0.36, 0.971, 0.16);
  wheel.rotation.x = -0.22;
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
    box(wheel, 'shiftPaddle', 0.055, 0.062, 0.006, black, side * 0.125, 0.036, 0.038, 0.003);
  }
  for (const side of [-1, 1]) line(wheel, 'lowerSpoke', [[side * 0.022, -0.05, 0.004], [side * 0.026, -0.11, 0.004], [side * 0.036, -0.168, 0.002]], satin, 0.0062);
  badge(wheel, 0, -0.012, -0.0295, 0.0145);
  pad(dashboard, 'columnShroud', 0.13, 0.12, 0.2, black, -0.36, 0.955, 0.3, 0.45);
  for (const side of [-1, 1]) {
    const stalk = mesh(dashboard, 'columnStalk', new THREE.CylinderGeometry(0.0085, 0.0065, 0.15, 12), black, -0.36 + side * 0.13, 0.985, 0.245);
    stalk.rotation.z = Math.PI / 2 + side * 0.12;
    box(dashboard, 'stalkMark', 0.022, 0.003, 0.003, stitch, -0.36 + side * 0.185, 0.989 + 0.006, 0.236, 0.001);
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
    // Belts hang from the centre pillars.
    line(cabin, 'seatBelt', [[side * 0.655, 1.27, -0.36], [side * 0.735, 0.95, -0.37], [side * 0.745, 0.5, -0.36]], black, 0.012);
    box(cabin, 'beltAnchor', 0.02, 0.05, 0.03, black, side * 0.65, 1.275, -0.36, 0.006);
  }
}
