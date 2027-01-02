// What the driver sees from the seat: a closed cabin, readable gauges and mirrors that are set.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { launch, openSimulator, serve, until } from './helpers.mjs';

let server, browser, page, context, errors;
before(async () => {
  [server, browser] = await Promise.all([serve(), launch()]);
  ({ page, context, errors } = await openSimulator(browser, server));
  // The model on its own, before its parts are merged for drawing.
  await page.evaluate(async () => {
    const THREE = await import('three');
    const { buildCar } = await import('/assets/car-model.js');
    const { DRIVER_EYES, createMirrors } = await import('/assets/mirrors.js');
    const mirrors = createMirrors(THREE, { lowDetail: true });
    const { group, parts } = buildCar(THREE, undefined, mirrors);
    parts.motorcycleRoot.visible = true;
    group.updateMatrixWorld(true);
    const caster = new THREE.Raycaster();
    caster.camera = new THREE.PerspectiveCamera();
    const solid = [];
    parts.sedanRoot.traverse((node) => { if (node.isMesh && node.name !== 'shadowHull' && !node.name.startsWith('shadowHull')) solid.push(node); });
    const eye = new THREE.Vector3(...DRIVER_EYES.sedan);
    window.cabin = {
      THREE, mirrors, parts, eye,
      look(direction) { caster.set(eye, direction.normalize()); return caster.intersectObjects(solid, false).map((hit) => ({ name: hit.object.name, isGlass: hit.object.material.transparent, distance: hit.distance, object: hit.object })); },
    };
  });
});
after(async () => { await context?.close(); await browser?.close(); server?.close(); });

test('the outside is only seen through glass', async () => {
  const leaks = await page.evaluate(() => {
    const { THREE, look } = window.cabin, found = [];
    for (let yaw = -110; yaw <= 110; yaw += 2) for (let pitch = -60; pitch <= 50; pitch += 1) {
      const a = yaw * Math.PI / 180, b = pitch * Math.PI / 180;
      const hits = look(new THREE.Vector3(Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)));
      // Nothing solid in the way, or only things outside: then the first thing met is a pane.
      if (!hits.length || (!hits[0].isGlass && hits[0].distance > 2.2)) found.push([yaw, pitch, hits[0]?.name ?? 'nothing']);
    }
    return found;
  });
  assert.deepEqual(leaks.slice(0, 20), [], `${leaks.length} lines of sight leave the cabin through a gap`);
});

test('the gauges and every mirror are in clear view', async () => {
  const blocked = await page.evaluate(() => {
    const { THREE, parts, eye, look } = window.cabin, found = [];
    const check = (object, points) => {
      for (const [x, y] of points) {
        const target = new THREE.Vector3(x, y, 0).applyMatrix4(object.matrixWorld);
        const first = look(target.clone().sub(eye)).find((hit) => !hit.isGlass);
        if (first?.object !== object) found.push([object.parent.name, x, y, first?.name]);
      }
    };
    parts.sedanMirrorSurfaces.forEach((surface) => {
      const { max } = new THREE.Box3().setFromBufferAttribute(surface.geometry.attributes.position);
      check(surface, [[0, 0], [max.x * 0.85, 0], [-max.x * 0.85, 0], [0, max.y * 0.85], [0, -max.y * 0.85], [max.x * 0.75, max.y * 0.75], [-max.x * 0.75, max.y * 0.75], [max.x * 0.75, -max.y * 0.75], [-max.x * 0.75, -max.y * 0.75]]);
    });
    check(parts.instrumentCluster.getObjectByName('liveGauges'), [[-0.1, 0], [-0.1, 0.045], [0, 0.03], [0, -0.03], [0.1, 0], [0.1, 0.045]]);
    return found;
  });
  assert.deepEqual(blocked, []);
});

test('mirrors are set the way driving schools teach it', async () => {
  const seen = await page.evaluate(() => {
    const { THREE, mirrors, eye, parts } = window.cabin;
    // Position in the mirror as the driver sees it: -1..1 from left to right and bottom to top.
    const at = (side, x, y, z) => { const p = new THREE.Vector3(x, y, z).project(mirrors.place('sedan', side, eye)); return [-p.x, p.y]; };
    const body = new THREE.Box3().setFromObject(parts.wheelAssemblies[2].pivot);
    return {
      horizon: Object.fromEntries(['left', 'center', 'right'].map((side) => [side, at(side, side === 'left' ? 30 : side === 'right' ? -30 : 0, 1.2, -300)[1]])),
      flank: { left: at('left', 0.885, 0.8, -1.9)[0], right: at('right', -0.885, 0.8, -1.9)[0] },
      behind: at('center', 0, 1, -30), passing: { left: at('left', 3.2, 1, -12), right: at('right', -3.2, 1, -12) },
      wheel: body.max.z,
    };
  });
  // Door mirrors: the horizon near the middle, a strip of the car's own flank on the inside.
  for (const side of ['left', 'right']) {
    assert.ok(Math.abs(seen.horizon[side]) < 0.35, `${side} horizon at ${seen.horizon[side]}`);
    const inward = side === 'left' ? 1 : -1;
    assert.ok(seen.flank[side] * inward > 0.35 && seen.flank[side] * inward < 0.95, `${side} flank at ${seen.flank[side]}`);
    assert.ok(seen.passing[side].every((value) => Math.abs(value) < 1), `a car in the next lane on the ${side} is at ${seen.passing[side]}`);
  }
  assert.ok(seen.behind.every((value) => Math.abs(value) < 0.8), `a car following is at ${seen.behind}`);
});

test('a mirror in view replaces its pane on the screen', async () => {
  await page.evaluate(() => document.querySelector('[data-view-target="cockpit"]').click());
  await page.waitForFunction(() => document.body.dataset.view === 'cockpit' && document.getElementById('mirrorCenter').classList.contains('is-duplicate'));
  // On a wide screen all three are in view from the seat; on a narrow one the left pane stays.
  const shown = () => page.locator('#mirrorLeft').evaluate((pane) => !pane.classList.contains('is-duplicate'));
  await until(async () => !(await shown()), 'the left mirror is in view');
  await page.setViewportSize({ width: 800, height: 600 });
  await until(shown, 'the pane of the left mirror comes back');
  assert.deepEqual(errors, []);
});
