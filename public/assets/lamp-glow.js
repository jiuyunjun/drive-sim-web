// Halo around a lit lamp. A PointLight per lamp adds its cost to every lit pixel on the
// screen, on or off; this is one small additive sprite, drawn only while the lamp is lit.
// Keeps the PointLight interface the simulator uses: `intensity` and `visible`.
let haloTexture = null;

function getHaloTexture(THREE) {
  if (haloTexture) return haloTexture;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
  gradient.addColorStop(0.18, 'rgba(255, 255, 255, 0.5)');
  gradient.addColorStop(0.5, 'rgba(255, 255, 255, 0.12)');
  gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  haloTexture = new THREE.CanvasTexture(canvas);
  return haloTexture;
}

export function createLampGlow(THREE, color, size = 0.5) {
  const holder = new THREE.Object3D();
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: getHaloTexture(THREE), color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  }));
  sprite.scale.set(size, size, 1);
  sprite.visible = false;
  holder.add(sprite);
  let intensity = 0;
  Object.defineProperty(holder, 'intensity', {
    get: () => intensity,
    set(value) {
      intensity = value;
      sprite.visible = value > 0;
      sprite.material.opacity = Math.min(1, value * 0.55);
    },
  });
  return holder;
}
