// Everything around and on top of the flat course image: the neighbourhood and a guard rail
// beyond its edges, and close-up asphalt grain the photo itself cannot resolve.
import { STREET_SHADER, createTown } from './town.js';

// Small deterministic generator, so a map always gets the same surroundings.
function createRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Tileable grey noise: fine grain over soft blotches, averaging one half.
function createGrain(THREE, size = 256) {
  const random = createRandom(7);
  const layer = (cells) => {
    const grid = Float32Array.from({ length: cells * cells }, random);
    return (x, y) => {
      const gx = x / size * cells, gy = y / size * cells;
      const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
      const at = (i, j) => grid[(j % cells) * cells + (i % cells)];
      const top = at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx;
      const bottom = at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx;
      return top * (1 - fy) + bottom * fy;
    };
  };
  const layers = [[layer(size), 0.5], [layer(size / 2), 0.3], [layer(16), 0.2]];
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const value = Math.round(layers.reduce((sum, [sample, weight]) => sum + sample(x, y) * weight, 0) * 255);
      data.set([value, value, value, 255], (y * size + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function createScenery(THREE, mergeGeometries, { lowDetail = false, anisotropy = 8 } = {}) {
  const group = new THREE.Group();
  group.name = 'scenery';
  const grain = createGrain(THREE);
  grain.anisotropy = anisotropy;

  /* ---------- Course surface ---------- */

  // The aerial photo gives roughly 3-10 cm per texel. Near the camera that is a blur, so
  // sharpen what is there and add grain at real asphalt scale. Mipmapping fades the grain
  // to its average with distance, which leaves the map's colours untouched.
  function enhanceGround(material) {
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uGrain = { value: grain };
      shader.vertexShader = `varying vec2 vMetres;\n${shader.vertexShader}`
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n  vMetres = position.xy;');
      shader.fragmentShader = `varying vec2 vMetres;\nuniform sampler2D uGrain;\n${shader.fragmentShader}`
        .replace('#include <map_fragment>', /* glsl */`#include <map_fragment>
  {
    ${lowDetail ? '' : /* glsl */`
    vec2 texel = vMapUv * vec2(textureSize(map, 0));
    vec2 ddx = dFdx(texel), ddy = dFdy(texel);
    float lod = max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy))));
    vec3 soft = textureLod(map, vMapUv, lod + 2.0).rgb;
    diffuseColor.rgb = max(diffuseColor.rgb + (diffuseColor.rgb - soft) * 0.45 * (1.0 - smoothstep(0.0, 2.5, lod)), 0.0);
    float broad = texture2D(uGrain, vMetres * 0.043).r - 0.5;
    diffuseColor.rgb *= 1.0 + broad * 0.22;`}
    float fine = texture2D(uGrain, vMetres * 0.38).r - 0.5;
    diffuseColor.rgb *= 1.0 + fine * 0.62;
    diffuseColor.rgb += fine * 0.014;
  }`);
    };
    material.needsUpdate = true;
  }

  /* ---------- Surroundings ---------- */

  const uHalf = { value: new THREE.Vector2(40, 22) };
  const groundMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff });
  groundMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uGrain = { value: grain };
    shader.uniforms.uHalf = uHalf;
    shader.vertexShader = `varying vec2 vMetres;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vMetres = position.xz;');
    shader.fragmentShader = `varying vec2 vMetres;\nuniform sampler2D uGrain;\n${STREET_SHADER}\n${shader.fragmentShader}`
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
  float fineGrain = texture2D(uGrain, vMetres * 0.38).r - 0.5;
  float patches = texture2D(uGrain, vMetres * 0.031).r - 0.5;
  diffuseColor.rgb = townGround(vMetres, fineGrain, patches);`);
  };
  // Four strips framing the map rather than one plane under it: nothing overlaps, so
  // nothing can z-fight at a distance.
  const surround = new THREE.Mesh(new THREE.BufferGeometry(), groundMaterial);
  surround.receiveShadow = true;
  group.add(surround);

  const treeGeometry = (() => {
    const tint = (geometry, bottom, top) => {
      const position = geometry.attributes.position;
      geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox;
      const low = new THREE.Color(bottom), high = new THREE.Color(top), color = new THREE.Color();
      const colors = new Float32Array(position.count * 3);
      for (let i = 0; i < position.count; i += 1) {
        color.lerpColors(low, high, (position.getY(i) - min.y) / (max.y - min.y)).toArray(colors, i * 3);
      }
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      return geometry;
    };
    const crown = (radius, x, y, z) => {
      const geometry = new THREE.IcosahedronGeometry(radius, lowDetail ? 1 : 2);
      const position = geometry.attributes.position, normal = geometry.attributes.normal;
      const direction = new THREE.Vector3();
      for (let i = 0; i < position.count; i += 1) {
        const px = position.getX(i), py = position.getY(i), pz = position.getZ(i);
        // Depends only on position, so vertices shared between faces stay together.
        const bump = 1 + 0.13 * Math.sin(px * 4.1 + pz * 2.3) * Math.cos(py * 3.7 + px * 1.9);
        position.setXYZ(i, px * bump, py * bump * 0.86, pz * bump);
        // Round normals: this geometry shares no vertices, so computed ones would be faceted.
        direction.set(px, py, pz).normalize();
        normal.setXYZ(i, direction.x, direction.y, direction.z);
      }
      return tint(geometry.translate(x, y, z), '#38492f', '#7c8f5c');
    };
    const trunk = tint(new THREE.CylinderGeometry(0.11, 0.18, 2.4, 7).toNonIndexed().translate(0, 1.2, 0), '#4d4034', '#5d4e40');
    return mergeGeometries([trunk, crown(1.55, 0, 3.5, 0), crown(1.1, 0.95, 2.95, 0.35), crown(1.05, -0.8, 3.05, -0.5)]);
  })();
  const maxTrees = lowDetail ? 40 : 130;
  const treeMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
  treeMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uGrain = { value: grain };
    shader.vertexShader = `varying vec3 vLeaf;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vLeaf = position;');
    shader.fragmentShader = `varying vec3 vLeaf;\nuniform sampler2D uGrain;\n${shader.fragmentShader}`
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
  float leaves = texture2D(uGrain, vLeaf.xy * 0.11 + vLeaf.z * 0.07).r + texture2D(uGrain, vLeaf.zy * 0.045).r - 1.0;
  diffuseColor.rgb *= 1.0 + leaves * 1.5;`);
  };
  const trees = new THREE.InstancedMesh(treeGeometry, treeMaterial, maxTrees);
  trees.frustumCulled = false;
  group.add(trees);

  const town = createTown(THREE, mergeGeometries, { random: createRandom, lowDetail });
  group.add(town.group);

  const railMaterial = new THREE.MeshLambertMaterial({ color: 0xdfe5e8 });
  const rails = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.3, 0.06), railMaterial, 4);
  const postSpacing = lowDetail ? 8 : 4;
  const maxPosts = Math.ceil(4000 / postSpacing) + 8;
  const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 0.8, 0.1), railMaterial, maxPosts);
  rails.frustumCulled = false;
  posts.frustumCulled = false;
  group.add(rails, posts);

  let laidOut = '';
  function layout(width, height) {
    const key = `${width.toFixed(2)}x${height.toFixed(2)}`;
    if (key === laidOut) return;
    laidOut = key;
    const w = width / 2, h = height / 2, reach = 900;
    uHalf.value.set(w, h);
    town.layout(width, height);

    const strips = [
      [-w - reach, -h - reach, w + reach, -h], [-w - reach, h, w + reach, h + reach],
      [-w - reach, -h, -w, h], [w, -h, w + reach, h],
    ];
    const position = [], index = [];
    strips.forEach(([x0, z0, x1, z1], i) => {
      position.push(x0, 0, z0, x1, 0, z0, x0, 0, z1, x1, 0, z1);
      index.push(...[0, 2, 1, 1, 2, 3].map((n) => n + i * 4));
    });
    surround.geometry.dispose();
    surround.geometry = new THREE.BufferGeometry();
    surround.geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    surround.geometry.setAttribute('normal', new THREE.Float32BufferAttribute(strips.flatMap(() => [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
    surround.geometry.setIndex(index);

    const random = createRandom(Math.round(width * 13 + height * 7));
    const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const place = new THREE.Vector3(), scale = new THREE.Vector3(), color = new THREE.Color();
    for (let i = 0; i < maxTrees; i += 1) {
      // Garden trees: behind the houses that face the site, where two rows back on to
      // each other.
      const out = 5.2 + 34 * (Math.floor(random() ** 2 * 3) + 0.5) + (random() - 0.5) * 1.6;
      let along = random() * 4 * (w + h);
      if (along < 4 * w) {
        const north = along < 2 * w;
        place.set((along % (2 * w)) - w, 0, (h + out) * (north ? -1 : 1));
        place.x *= 1 + out / w;
      } else {
        along -= 4 * w;
        const west = along < 2 * h;
        place.set((w + out) * (west ? -1 : 1), 0, (along % (2 * h)) - h);
        place.z *= 1 + out / h;
      }
      const size = 0.55 + random() * 0.55;
      scale.set(size, size * (0.85 + random() * 0.4), size);
      matrix.compose(place, turn.setFromAxisAngle(up, random() * Math.PI * 2), scale);
      trees.setMatrixAt(i, matrix);
      trees.setColorAt(i, color.setHSL(0.2 + random() * 0.1, 0.08 + random() * 0.14, 0.72 + random() * 0.2));
    }
    trees.instanceMatrix.needsUpdate = true;
    trees.instanceColor.needsUpdate = true;

    const gap = 0.6;
    [[0, -h - gap, 0, width], [0, h + gap, 0, width], [-w - gap, 0, Math.PI / 2, height], [w + gap, 0, Math.PI / 2, height]].forEach(([x, z, angle, length], i) => {
      matrix.compose(place.set(x, 0.66, z), turn.setFromAxisAngle(up, angle), scale.set(length + gap * 2, 1, 1));
      rails.setMatrixAt(i, matrix);
    });
    rails.instanceMatrix.needsUpdate = true;
    let count = 0;
    const post = (x, z) => {
      if (count >= maxPosts) return;
      posts.setMatrixAt(count, matrix.makeTranslation(x, 0.4, z));
      count += 1;
    };
    for (let x = -w; x <= w; x += postSpacing) { post(x, -h - gap - 0.08); post(x, h + gap + 0.08); }
    for (let z = -h; z <= h; z += postSpacing) { post(-w - gap - 0.08, z); post(w + gap + 0.08, z); }
    posts.count = count;
    posts.instanceMatrix.needsUpdate = true;
  }

  return {
    group,
    enhanceGround,
    layout,
      // The low tier thins out the trees.
    setQuality(quality) { trees.count = quality === 'low' ? Math.round(maxTrees * 0.35) : maxTrees; },
    // Roofs and tree tops would only cover the overview.
    setOverview(isOverview) { trees.visible = town.group.visible = !isOverview; },
    setNight: town.setNight,
    update: town.update,
  };
}
