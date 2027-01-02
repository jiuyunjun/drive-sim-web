// Rear-view mirrors. Each one is drawn once, as the driver's eye sees it, and that picture
// is used both on the glass of the 3D model and in the small panes on the screen.
//
// A flat mirror shows what an eye behind the glass would see through a hole of the glass's
// shape. Door mirrors are convex: the eye's image then sits closer behind the glass, which
// is exactly what makes them show a wider and smaller picture.

// Where the driver's eye is, in the vehicle's own frame (metres, +Z forward, +X left).
export const DRIVER_EYES = Object.freeze({
  sedan: Object.freeze([-0.36, 1.215, -0.41]),
  motorcycle: Object.freeze([0, 1.42, -0.08]),
});

// Distance behind the glass of the image of an eye `distance` in front of it.
// radius: of the sphere the glass is cut from, or Infinity for a flat mirror.
export const imageDistance = (distance, radius) => 1 / (1 / distance + 2 / radius);

// Turns `object` so that an eye at `eye` sees `view` in the middle of the glass. All in the
// frame of the object's parent; the glass faces the object's +Z.
export function aimMirror(THREE, object, eye, view) {
  const normal = new THREE.Vector3(...eye).sub(object.position).normalize().add(new THREE.Vector3(...view).normalize()).normalize();
  object.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(normal, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)));
}

// Flat glass with rounded corners. power 2 = ellipse, higher = closer to a rectangle.
function glassGeometry(THREE, width, height, power) {
  const position = [0, 0, 0], uv = [0.5, 0.5], index = [], count = 48;
  for (let i = 0; i < count; i += 1) {
    const a = i / count * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    const x = Math.sign(c) * Math.abs(c) ** (2 / power) / 2, y = Math.sign(s) * Math.abs(s) ** (2 / power) / 2;
    position.push(x * width, y * height, 0);
    uv.push(x + 0.5, y + 0.5);
    index.push(0, i + 1, (i + 1) % count + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(Array.from({ length: position.length }, (_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return geometry;
}

const PIXELS_PER_METRE = { side: 3000, center: 3400 };

export function createMirrors(THREE, { lowDetail = false } = {}) {
  const pictures = new Map(); // "sedan/left" -> what is shown in that mirror
  const surfaces = [];
  const camera = new THREE.PerspectiveCamera();
  const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  const eyeLocal = new THREE.Vector3(), image = new THREE.Vector3(), scale = new THREE.Vector3(), point = new THREE.Vector3();
  const inverse = new THREE.Matrix4(), rotation = new THREE.Quaternion();

  // `measured` glass is the one the picture is worked out from; others of the same name
  // (the motorcycle has a second handlebar for the outside views) just show it.
  function glass({ vehicle, side, width, height, power = 6, radius = Infinity, measured = true }) {
    const key = `${vehicle}/${side}`;
    if (!pictures.has(key)) {
      const density = PIXELS_PER_METRE[side === 'center' ? 'center' : 'side'] * (lowDetail ? 0.5 : 1);
      const target = new THREE.WebGLRenderTarget(Math.round(width * density), Math.round(height * density), { type: THREE.HalfFloatType, samples: lowDetail ? 0 : 4 });
      // Seen from behind the glass left and right are swapped; a mirror shows them swapped.
      target.texture.wrapS = THREE.ClampToEdgeWrapping;
      const flipped = target.texture;
      flipped.repeat.x = -1; flipped.offset.x = 1;
      pictures.set(key, { vehicle, side, target, width, height, radius, surface: null, drawnAt: -Infinity });
    }
    const picture = pictures.get(key);
    // The silvering swallows a little light; haze is already in the picture.
    const surface = new THREE.Mesh(glassGeometry(THREE, width, height, power), new THREE.MeshBasicMaterial({ map: picture.target.texture, color: 0xdfe3e4, fog: false }));
    surface.name = 'reflectiveGlass';
    surface.userData.partName = surface.name;
    surface.castShadow = surface.receiveShadow = false;
    if (measured) picture.surface = surface;
    surfaces.push(surface);
    return surface;
  }

  // Puts `camera` at the image of the eye, looking back out through the glass.
  function place(picture, eye) {
    const { surface, width, height, radius } = picture;
    surface.matrixWorld.decompose(camera.position, rotation, scale);
    eyeLocal.copy(eye).applyMatrix4(inverse.copy(surface.matrixWorld).invert());
    image.set(eyeLocal.x, eyeLocal.y, -eyeLocal.z).multiplyScalar(imageDistance(eyeLocal.length(), radius) / eyeLocal.length());
    camera.position.copy(image).applyMatrix4(surface.matrixWorld);
    camera.quaternion.copy(rotation).multiply(turn);
    // The glass itself is the near plane, so nothing in front of the mirror gets in the way.
    const near = Math.max(0.02, -image.z);
    camera.near = near; camera.far = 500;
    camera.projectionMatrix.makePerspective(image.x - width / 2, image.x + width / 2, height / 2 - image.y, -height / 2 - image.y, near, camera.far);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.updateMatrixWorld(true);
    return camera;
  }

  const get = (vehicle, side) => pictures.get(`${vehicle}/${side}`);
  return {
    glass,
    surfaces,
    get,
    sides: (vehicle) => [...pictures.values()].filter((picture) => picture.vehicle === vehicle).map((picture) => picture.side),
    place: (vehicle, side, eye) => place(get(vehicle, side), eye),
    // 'full' when the whole glass is inside the given camera's picture, 'part' or 'none'.
    framing(vehicle, side, viewer, margin = 1) {
      const { surface, width, height } = get(vehicle, side);
      let inside = 0;
      for (const [x, y] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
        point.set(x * width / 2, y * height / 2, 0).applyMatrix4(surface.matrixWorld).applyMatrix4(viewer.matrixWorldInverse);
        if (point.z > 0) continue;
        point.applyMatrix4(viewer.projectionMatrix);
        if (Math.abs(point.x) < margin && Math.abs(point.y) < margin) inside += 1;
      }
      return inside === 4 ? 'full' : inside ? 'part' : 'none';
    },
    // interval: milliseconds the previous picture stays good enough.
    draw(renderer, scene, vehicle, side, eye, interval = 0) {
      const picture = get(vehicle, side), now = performance.now();
      if (interval && now - picture.drawnAt < interval) return;
      picture.drawnAt = now;
      place(picture, eye);
      const shown = surfaces.map((surface) => surface.visible), previous = renderer.getRenderTarget();
      surfaces.forEach((surface) => { surface.visible = false; });
      try {
        renderer.setRenderTarget(picture.target);
        renderer.clear();
        renderer.render(scene, camera);
      } finally {
        surfaces.forEach((surface, i) => { surface.visible = shown[i]; });
        renderer.setRenderTarget(previous);
      }
    },
    dispose() { for (const { target } of pictures.values()) target.dispose(); },
  };
}

// Shows a mirror's picture flat, filling the view: what the panes on the screen display.
export function createMirrorPicture(THREE) {
  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0, 1);
  const material = new THREE.MeshBasicMaterial({ fog: false, depthTest: false });
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material));
  return {
    scene, camera,
    show(picture) {
      if (material.map === picture.target.texture) return;
      material.needsUpdate = !material.map;
      material.map = picture.target.texture;
    },
  };
}
