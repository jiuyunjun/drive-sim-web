// Light inside the sedan. The sky only gets in through the windows, so a cabin lit like the
// outside of the car looks flat and glows in the footwells. How much window every vertex
// can see is worked out once, when the model is built, and stored as `cabinLight`; the
// materials made here use that in place of the open-air sky light.

const GRAIN = {
  none: '1.0',
  // Pores and creases, roof cloth, a fine moulded texture, and a plain weave.
  leather: '1.0 - 0.15 * cabinFade(900.0) * smoothstep(0.35, 0.8, cabinNoise(vCabinPosition * 620.0))',
  knitted: '1.0 - 0.07 * cabinFade(1300.0) * cabinNoise(vCabinPosition * 1300.0)',
  moulded: '1.0 - 0.13 * cabinFade(1100.0) * cabinNoise(vCabinPosition * 1000.0)',
  woven: '1.0 - 0.34 * cabinFade(1100.0) * (0.5 + 0.5 * sin(vCabinPosition.x * 2300.0) * sin((vCabinPosition.y + vCabinPosition.z) * 2300.0)) - 0.1 * cabinNoise(vCabinPosition * 160.0)',
};

export function cabinMaterial(THREE, { grain = 'none', ...options }) {
  const material = new THREE.MeshStandardMaterial(options);
  material.userData.cabin = true;
  material.customProgramCacheKey = () => `cabin-${grain}`;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float cabinLight;\nvarying float vCabinLight;\nvarying vec3 vCabinPosition;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCabinLight = cabinLight;\nvCabinPosition = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vCabinLight;
varying vec3 vCabinPosition;
float cabinHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float cabinNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(cabinHash(i), cabinHash(i + vec3(1, 0, 0)), f.x), mix(cabinHash(i + vec3(0, 1, 0)), cabinHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(cabinHash(i + vec3(0, 0, 1)), cabinHash(i + vec3(1, 0, 1)), f.x), mix(cabinHash(i + vec3(0, 1, 1)), cabinHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
// Gone before the pattern gets finer than the pixels and starts to shimmer.
float cabinFade(float frequency) { return 1.0 - smoothstep(0.35, 1.1, length(fwidth(vCabinPosition)) * frequency); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>\ndiffuseColor.rgb *= ${GRAIN[grain]};`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
reflectedLight.directDiffuse = vec3(0.0);
reflectedLight.directSpecular = vec3(0.0);
#if defined( RE_IndirectDiffuse )
  #if NUM_HEMI_LIGHTS > 0
    irradiance = mix(hemisphereLights[0].skyColor, vec3(dot(hemisphereLights[0].skyColor, vec3(0.333))) * vec3(1.0, 0.995, 0.98), 0.6);
  #endif
  irradiance *= vCabinLight;
  iblIrradiance = vec3(0.0);
#endif
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  // Most of what a trim panel mirrors is the rest of the cabin, not blue sky.
  radiance = mix(radiance, vec3(dot(radiance, vec3(0.333))), 0.8) * 0.5 * min(1.0, vCabinLight);
#endif`);
  };
  return material;
}

// Solid things that stand between a surface and a window: [min, max].
const BLOCKERS = [
  [[-0.74, 0.55, 0.52], [0.74, 0.93, 0.93]], // dashboard
  [[-0.57, 0.93, 0.44], [-0.15, 1.05, 0.58]], // instrument hood
  [[-0.06, 0.38, -0.34], [0.15, 0.585, 0.42]], // console
  [[-0.58, 0.4, -0.6], [-0.16, 0.57, -0.16]], [[0.16, 0.4, -0.6], [0.58, 0.57, -0.16]], // cushions
  [[-0.56, 0.56, -0.8], [-0.18, 1.12, -0.69]], [[0.18, 0.56, -0.8], [0.56, 1.12, -0.69]], // backrests
  [[-0.62, 0.4, -1.2], [0.62, 0.6, -0.78]], // rear bench
];

function blocked(px, py, pz, dx, dy, dz) {
  for (const [low, high] of BLOCKERS) {
    let near = 0, far = 1;
    for (let axis = 0; axis < 3 && near <= far; axis += 1) {
      const p = axis === 0 ? px : axis === 1 ? py : pz, d = axis === 0 ? dx : axis === 1 ? dy : dz;
      if (Math.abs(d) < 1e-9) { if (p < low[axis] || p > high[axis]) far = -1; continue; }
      const a = (low[axis] - p) / d, b = (high[axis] - p) / d;
      near = Math.max(near, Math.min(a, b));
      far = Math.min(far, Math.max(a, b));
    }
    if (near <= far) return true;
  }
  return false;
}

// windows: [[x, y, z, area], ...] patches of glass the daylight comes through.
export function bakeCabinLight(THREE, root, windows) {
  root.updateMatrixWorld(true);
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert(), local = new THREE.Matrix4(), turn = new THREE.Matrix3();
  const P = new THREE.Vector3(), N = new THREE.Vector3();
  // Glass faces the middle of the cabin.
  const panes = windows.map(([x, y, z, area]) => { const n = new THREE.Vector3(0, 0.95, -0.1).sub(new THREE.Vector3(x, y, z)).normalize(); return { x, y, z, area, nx: n.x, ny: n.y, nz: n.z }; });
  const done = new Map();
  root.traverse((node) => {
    if (!node.isMesh || !node.material.userData?.cabin) return;
    // Shared geometry sits in different places, so each mesh needs its own copy.
    if (done.has(node.geometry)) node.geometry = node.geometry.clone();
    done.set(node.geometry, true);
    const { position, normal } = node.geometry.attributes, light = new Float32Array(position.count);
    local.multiplyMatrices(toRoot, node.matrixWorld);
    turn.getNormalMatrix(local);
    const twoSided = node.material.side === THREE.DoubleSide;
    for (let i = 0; i < position.count; i += 1) {
      P.fromBufferAttribute(position, i).applyMatrix4(local);
      N.fromBufferAttribute(normal, i).applyMatrix3(turn).normalize();
      // Two-sided linings: the side that counts is the one facing the cabin.
      if (twoSided && N.x * (0 - P.x) + N.y * (0.95 - P.y) + N.z * (-0.1 - P.z) < 0) N.negate();
      P.addScaledVector(N, 0.012);
      let sum = 0;
      for (const pane of panes) {
        const dx = pane.x - P.x, dy = pane.y - P.y, dz = pane.z - P.z, squared = dx * dx + dy * dy + dz * dz, length = Math.sqrt(squared);
        const facing = (N.x * dx + N.y * dy + N.z * dz) / length;
        const leaving = -(pane.nx * dx + pane.ny * dy + pane.nz * dz) / length;
        if (facing <= 0 || leaving <= 0 || blocked(P.x, P.y, P.z, dx, dy, dz)) continue;
        // Looking up through the glass there is sky, looking down there is road.
        const beyond = 0.42 + 0.58 * Math.min(1, Math.max(0, dy / length * 2.5 + 0.5));
        sum += facing * leaving * beyond * pane.area / (Math.PI * (squared + 0.04));
      }
      // Light that has already bounced around; little of it reaches the floor.
      const bounce = 0.2 + 0.42 * Math.min(1, Math.max(0, (P.y - 0.4) / 0.7));
      light[i] = bounce + sum * 3;
    }
    node.geometry.setAttribute('cabinLight', new THREE.BufferAttribute(light, 1));
  });
}
