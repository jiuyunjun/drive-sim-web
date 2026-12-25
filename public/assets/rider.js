// Rider for the motorcycle: helmet, armoured jacket, gloves, boots. The arms are solved
// every time the bars move, so the hands stay on the grips at full lock.
import { softBox } from './soft-shapes.js';

export function buildRider(THREE, parent) {
  const material = (color, roughness, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const jacket = material(0x20242a, 0.82), panel = material(0xb7bec4, 0.6), denim = material(0x2b3444, 0.95), glove = material(0x14161a, 0.8);
  const shell = new THREE.MeshPhysicalMaterial({ color: 0xf2f3f1, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1 });
  const visor = material(0x0c1116, 0.06, 0.35);
  const root = new THREE.Group();
  root.name = 'rider';
  root.userData.partName = 'rider';
  parent.add(root);

  const add = (label, geometry, mat, x = 0, y = 0, z = 0, to = root) => {
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.name = label;
    mesh.userData.partName = label;
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    to.add(mesh);
    return mesh;
  };
  const pad = (label, w, h, d, mat, x, y, z, power = 0.6, segments = [16, 12]) => add(label, softBox(THREE, w, h, d, power, segments), mat, x, y, z);
  const Y = new THREE.Vector3(0, 1, 0);
  // Tapered limb with rounded ends, modelled from the origin up +Y for `length`.
  const limbGeometry = (from, to, length) => {
    const profile = [];
    for (let i = 0; i <= 5; i += 1) { const a = i / 5 * Math.PI / 2; profile.push(new THREE.Vector2(Math.sin(a) * from + 1e-4, -Math.cos(a) * from)); }
    profile.push(new THREE.Vector2((from + to) / 2 * 1.06, length * 0.42));
    for (let i = 0; i <= 5; i += 1) { const a = i / 5 * Math.PI / 2; profile.push(new THREE.Vector2(Math.cos(a) * to + 1e-4, length + Math.sin(a) * to)); }
    return new THREE.LatheGeometry(profile, 14);
  };
  const place = (mesh, a, b) => {
    mesh.position.copy(a);
    mesh.quaternion.setFromUnitVectors(Y, b.clone().sub(a).normalize());
  };
  const limb = (label, a, b, from, to, mat) => {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b);
    const mesh = add(label, limbGeometry(from, to, start.distanceTo(end)), mat);
    place(mesh, start, end);
    return mesh;
  };

  // Torso leans slightly into the wind, as on an upright naked bike.
  pad('hips', 0.34, 0.24, 0.27, denim, 0, 0.98, -0.42);
  pad('waist', 0.33, 0.3, 0.24, jacket, 0, 1.13, -0.38).rotation.x = 0.2;
  pad('chest', 0.42, 0.42, 0.27, jacket, 0, 1.35, -0.31, 0.62).rotation.x = 0.24;
  pad('shoulders', 0.5, 0.17, 0.22, jacket, 0, 1.485, -0.275, 0.75).rotation.x = 0.2;
  pad('backProtector', 0.26, 0.36, 0.06, panel, 0, 1.34, -0.43, 0.5).rotation.x = 0.22;
  pad('collar', 0.17, 0.09, 0.17, jacket, 0, 1.575, -0.25, 0.8);

  const head = new THREE.Group();
  head.name = 'helmet';
  head.position.set(0, 1.71, -0.205);
  root.add(head);
  add('helmetShell', softBox(THREE, 0.255, 0.275, 0.32, 1, [28, 20]), shell, 0, 0, 0, head);
  add('chinBar', softBox(THREE, 0.19, 0.085, 0.14, 0.7), shell, 0, -0.088, 0.085, head);
  // The visor is a slice of a slightly larger shell.
  add('visor', new THREE.SphereGeometry(1, 28, 10, Math.PI * 0.1, Math.PI * 0.8, Math.PI * 0.37, Math.PI * 0.21).scale(0.131, 0.141, 0.165), visor, 0, 0, 0, head);

  for (const side of [-1, 1]) {
    limb('thigh', [side * 0.115, 0.95, -0.4], [side * 0.235, 0.8, 0.04], 0.092, 0.068, denim);
    limb('shin', [side * 0.235, 0.8, 0.04], [side * 0.245, 0.5, -0.27], 0.066, 0.045, denim);
    pad('kneeGuard', 0.1, 0.13, 0.08, glove, side * 0.243, 0.805, 0.075, 0.7);
    limb('bootShaft', [side * 0.246, 0.62, -0.17], [side * 0.247, 0.49, -0.27], 0.056, 0.05, glove);
    pad('boot', 0.092, 0.085, 0.27, glove, side * 0.25, 0.47, -0.195, 0.55);
    pad('bootSole', 0.095, 0.022, 0.275, material(0x050607, 0.9), side * 0.25, 0.432, -0.195, 0.4);
    pad('shoulderCap', 0.12, 0.11, 0.14, panel, side * 0.222, 1.5, -0.27, 0.75);
  }

  /* ---------- Arms ---------- */
  const UPPER = 0.3, LOWER = 0.31;
  const arms = [-1, 1].map((side) => {
    const hand = add('glove', softBox(THREE, 0.1, 0.07, 0.095, 0.65), glove);
    return {
      side,
      shoulder: new THREE.Vector3(side * 0.215, 1.475, -0.265),
      upper: add('upperArm', limbGeometry(0.066, 0.052, UPPER), jacket),
      lower: add('forearm', limbGeometry(0.052, 0.036, LOWER), jacket),
      hand,
    };
  });
  const wrist = new THREE.Vector3(), elbow = new THREE.Vector3(), axis = new THREE.Vector3(), hint = new THREE.Vector3();

  // bar: the group that turns; its grips sit at (±0.315, 0, -0.06) in its own frame.
  function holdBars(bar) {
    bar.updateMatrix();
    for (const arm of arms) {
      wrist.set(arm.side * 0.315, 0.03, -0.095).applyMatrix4(bar.matrix);
      axis.copy(wrist).sub(arm.shoulder);
      const reach = Math.min(axis.length(), UPPER + LOWER - 0.004);
      axis.normalize();
      // Elbow out and down, at the height the two arm lengths allow.
      const along = (UPPER ** 2 - LOWER ** 2 + reach ** 2) / (2 * reach);
      const out = Math.sqrt(Math.max(0, UPPER ** 2 - along ** 2));
      hint.set(arm.side * 0.75, -0.65, -0.1);
      hint.addScaledVector(axis, -hint.dot(axis)).normalize();
      elbow.copy(arm.shoulder).addScaledVector(axis, along).addScaledVector(hint, out);
      place(arm.upper, arm.shoulder, elbow);
      place(arm.lower, elbow, wrist);
      arm.hand.position.set(arm.side * 0.315, 0.012, -0.065).applyMatrix4(bar.matrix);
      arm.hand.quaternion.copy(bar.quaternion);
    }
  }
  return { root, holdBars, moving: arms.flatMap(({ upper, lower, hand }) => [upper, lower, hand]) };
}
