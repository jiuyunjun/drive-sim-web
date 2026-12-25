// Full-resolution map tiles around a point of interest, laid over the low-resolution
// overview. A whole 8192 px map costs about 200 MB of GPU memory; this keeps only the
// tiles someone is looking at, and shows the overview wherever a tile is still loading.

const PARALLEL_DOWNLOADS = 4;

// Rectangle of a tile in image pixels, without the repeated border.
export function tileRect(meta, col, row) {
  const left = col * meta.size, top = row * meta.size;
  return { left, top, right: Math.min(meta.width, left + meta.size), bottom: Math.min(meta.height, top + meta.size) };
}

// Tiles within `radius` metres of (x, z), nearest first, at most `limit` of them.
export function selectTiles(meta, mapWidth, x, z, radius, limit) {
  const metres = mapWidth / meta.width;
  const px = x / metres + meta.width / 2, py = z / metres + meta.height / 2;
  const found = [];
  for (let row = 0; row * meta.size < meta.height; row += 1) {
    for (let col = 0; col * meta.size < meta.width; col += 1) {
      const { left, top, right, bottom } = tileRect(meta, col, row);
      const distance = Math.hypot(Math.max(left - px, 0, px - right), Math.max(top - py, 0, py - bottom)) * metres;
      // Tiles the point is inside of tie at zero; prefer the one it is most central to.
      const centre = Math.hypot((left + right) / 2 - px, (top + bottom) / 2 - py) * metres;
      if (distance <= radius) found.push({ key: `${col}_${row}`, col, row, distance: distance + centre * 1e-3 });
    }
  }
  return found.sort((a, b) => a.distance - b.distance).slice(0, limit);
}

export function createGroundTiles(THREE, renderer, { enhanceGround, anisotropy }) {
  const group = new THREE.Group();
  group.name = 'groundTiles';
  group.rotation.x = -Math.PI / 2;

  let source = null; // { baseUrl, meta }
  let size = { width: 80, height: 45 };
  let generation = 0;
  let wanted = [];
  const tiles = new Map(); // key -> { state, col, row, mesh, abort }
  const decoded = []; // waiting for their turn to be uploaded
  let downloads = 0;

  function buildGeometry({ col, row }) {
    const { meta } = source;
    const { left, top, right, bottom } = tileRect(meta, col, row);
    const x = (px) => (px / meta.width - 0.5) * size.width;
    const y = (py) => (0.5 - py / meta.height) * size.height;
    // The image also holds the border pixels it shares with its neighbours.
    const imageLeft = Math.max(0, left - meta.gutter), imageRight = Math.min(meta.width, right + meta.gutter);
    const imageTop = Math.max(0, top - meta.gutter), imageBottom = Math.min(meta.height, bottom + meta.gutter);
    const u = (px) => (px - imageLeft) / (imageRight - imageLeft);
    const v = (py) => (py - imageTop) / (imageBottom - imageTop);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([x(left), y(top), 0, x(right), y(top), 0, x(left), y(bottom), 0, x(right), y(bottom), 0], 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute([u(left), v(top), u(right), v(top), u(left), v(bottom), u(right), v(bottom)], 2));
    geometry.setIndex([0, 2, 1, 2, 3, 1]);
    return geometry;
  }

  function remove(key) {
    const tile = tiles.get(key);
    if (!tile) return;
    tiles.delete(key);
    tile.abort?.abort();
    if (!tile.mesh) return;
    group.remove(tile.mesh);
    tile.mesh.geometry.dispose();
    tile.mesh.material.map.dispose();
    tile.mesh.material.dispose();
  }

  function clear() {
    generation += 1;
    wanted = [];
    decoded.splice(0).forEach(({ bitmap }) => bitmap.close());
    [...tiles.keys()].forEach(remove);
  }

  async function download(tile, key) {
    const mine = generation;
    tile.abort = new AbortController();
    downloads += 1;
    try {
      const response = await fetch(new URL(`${key}.webp`, source.baseUrl), { signal: tile.abort.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      // Decodes off the main thread, unlike an <img> handed to WebGL.
      const bitmap = await createImageBitmap(await response.blob());
      if (mine !== generation || tiles.get(key) !== tile) bitmap.close();
      else decoded.push({ key, tile, bitmap });
    } catch (error) {
      // The overview still covers this spot. Stay marked as failed so it is not retried every frame.
      if (error.name !== 'AbortError') {
        console.warn(`Map tile ${key} failed:`, error);
        tile.state = 'failed';
      }
    } finally {
      downloads -= 1;
      if (mine === generation) startDownloads();
    }
  }

  function startDownloads() {
    for (const { key, col, row } of wanted) {
      if (downloads >= PARALLEL_DOWNLOADS) return;
      if (tiles.has(key)) continue;
      const tile = { state: 'loading', col, row, mesh: null, abort: null };
      tiles.set(key, tile);
      void download(tile, key);
    }
  }

  // One upload per frame keeps a burst of finished downloads from causing a stutter.
  function uploadNext() {
    const next = decoded.shift();
    if (!next) return;
    const { key, tile, bitmap } = next;
    if (tiles.get(key) !== tile) { bitmap.close(); return; }
    const texture = new THREE.Texture(bitmap);
    texture.flipY = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = anisotropy;
    texture.needsUpdate = true;
    renderer.initTexture(texture);
    bitmap.close();
    // Nudged toward the camera and drawn first, so the overview underneath fails the
    // depth test here instead of being shaded for nothing.
    const material = new THREE.MeshLambertMaterial({ map: texture, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    enhanceGround(material);
    tile.mesh = new THREE.Mesh(buildGeometry(tile), material);
    tile.mesh.receiveShadow = true;
    tile.mesh.renderOrder = -3;
    tile.state = 'ready';
    group.add(tile.mesh);
  }

  renderer.domElement.addEventListener('webglcontextrestored', clear);

  return {
    group,
    clear() { clear(); source = null; },
    setSource(baseUrl, meta) { clear(); source = { baseUrl, meta }; },
    setSize(width, height) {
      size = { width, height };
      for (const tile of tiles.values()) {
        if (!tile.mesh) continue;
        tile.mesh.geometry.dispose();
        tile.mesh.geometry = buildGeometry(tile);
      }
    },
    // Call once per frame with what is being looked at.
    update(x, z, radius, limit) {
      if (!source) return;
      uploadNext();
      wanted = selectTiles(source.meta, size.width, x, z, radius, limit);
      const keep = new Set(wanted.map((tile) => tile.key));
      for (const [key, tile] of tiles) {
        if (keep.has(key)) continue;
        // Finished tiles stay until their room is needed; turning back should be instant.
        if (!tile.mesh || tiles.size > limit) remove(key);
      }
      startDownloads();
    },
    get stats() { return { ready: [...tiles.values()].filter((tile) => tile.mesh).length, wanted: wanted.length }; },
  };
}
