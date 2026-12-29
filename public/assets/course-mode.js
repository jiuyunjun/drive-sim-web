// Ties the course pieces to the simulator: opens the editor and drives a course (route,
// signals, things that can be bumped into). Driving is deliberately not scored.
import {
  RAMP_TYPES, SCREEN_TYPES, WALL_TYPES,
  advanceRoute, boxesOverlap, ceilingAt, circleHitsBox, crossingObstacles, crossingState, emptyCourse, getRouteStartPose, isCourseEmpty, nearestSample,
  parseCourse, restingLevel, sanitizeCourse, scaleCourse, screenBoxes, surfaceAt, wallBox,
} from './course-data.js';
import { createCourseObjects } from './course-objects.js';
import { createCourseEditor } from './course-editor.js';
import { button, createCommunity, el, text } from './community.js';
import { t } from './i18n.js';

const DRAFT_PREFIX = 'driveSimCourseDraftV1:';
const VEHICLE_BOX = {
  sedan: { halfLength: 2.25, halfWidth: 0.9 },
  motorcycle: { halfLength: 1.05, halfWidth: 0.34 },
};
// Where the tyres touch the ground: [left, forward] in metres from the vehicle's origin.
const TYRES = {
  sedan: [[0.72, 1.35], [-0.72, 1.35], [0.72, -1.35], [-0.72, -1.35]],
  motorcycle: [[0, 0.72], [0, -0.715]],
};

// host: what the simulator lends to courses.
//   scene, getMap(), getVehicle(), setVehicle(pose, speed), setStartPose(pose), resetVehicle(),
//   loadMap(id), mapLabel(id), mapIds(), thumbnailUrl(id), pause(), closeMenu(),
//   setGround({ y, pitch, roll }), setCeiling(height), onBump(), onBell(isHigh, loudness), copyText(text), track(name, params), and the elements hudParent, menuParent, quickParent
export function createCourseMode(THREE, mergeGeometries, host) {
  const objects = createCourseObjects(THREE, mergeGeometries);
  host.scene.add(objects.group);

  // The course being driven, and its community entry when it came from there.
  let active = null;
  let entry = null;
  let routeIndex = 0;
  let bumpedAt = -Infinity;
  let clock = 0;
  let lastSeen = null;
  let level = 0; // height of the road the vehicle is on, which tells an overpass from what is below it
  let lastStroke = -1;

  /* ---------- Drafts ---------- */

  function readDraft(mapId) {
    try {
      return parseCourse(localStorage.getItem(DRAFT_PREFIX + mapId));
    } catch {
      return null;
    }
  }

  function saveDraft(course) {
    try {
      if (isCourseEmpty(course)) localStorage.removeItem(DRAFT_PREFIX + course.mapId);
      else localStorage.setItem(DRAFT_PREFIX + course.mapId, JSON.stringify(course));
    } catch (error) {
      console.warn('Failed to save course draft:', error);
    }
  }

  const editor = createCourseEditor(THREE, {
    t,
    onChange: saveDraft,
    onDrive: (course, start) => { closeEditor(); drive(course, null, start); },
    onPublish: (course) => community.openPublish(course),
    onImport: () => community.openCourses({ mapId: host.getMap().id }),
    onExit: () => { closeEditor(); stop(); },
  });

  // Returns false when the user chose to keep the draft they already had.
  function openEditor(source = null) {
    // Coming back from a test drive, the next one carries on from where this one stopped.
    const { x, z, heading } = host.getVehicle();
    const resumeAt = active ? { x, z, heading } : null;
    const map = host.getMap();
    const draft = readDraft(map.id);
    if (source && draft && !isCourseEmpty(draft) && JSON.stringify(draft) !== JSON.stringify(sanitizeCourse(source))
      && !window.confirm(text('editor.replaceDraft'))) return false;
    host.pause();
    host.closeMenu();
    objects.group.visible = false;
    hud.hidden = true;
    editor.open(map, source ?? draft ?? emptyCourse(map.id, map.width), map.isBuiltIn, resumeAt);
    if (source) saveDraft(editor.course);
    host.track('course_edit', { map_id: map.id, remix: Boolean(editor.course.base) });
    return true;
  }

  function closeEditor() {
    editor.close();
    objects.group.visible = true;
  }

  /* ---------- Community courses ---------- */

  // The map keeps its own scale and the course is fitted to it: a course may have been drawn
  // before the scale of its map was corrected.
  async function showMapOf(item) {
    if (host.getMap().id !== item.course.mapId) await host.loadMap(item.course.mapId);
    return host.getMap().id === item.course.mapId;
  }

  async function driveShared(item) {
    if (editor.isOpen) closeEditor();
    if (await showMapOf(item)) drive(item.course, item);
  }

  // A copy that remembers where it came from, so publishing it extends the chain.
  async function remix(item) {
    if (editor.isOpen) closeEditor();
    if (!(await showMapOf(item))) return;
    if (!openEditor({ ...item.course, base: { id: item.id, name: item.name } })) syncHud();
  }

  const community = createCommunity({
    ...host,
    driveShared,
    remix,
    currentEntry: () => entry,
    onLikeChanged: () => syncHud(),
    onBaseRemoved: () => editor.detachBase(),
    // Reloading the published course from the draft would otherwise fork the old version.
    onPublished: (id, name) => editor.setBase({ id, name }),
  });

  /* ---------- Driving a course ---------- */

  function drive(course, sharedEntry = null, start = null) {
    active = scaleCourse(course, host.getMap().width);
    entry = sharedEntry;
    objects.build(active);
    host.setStartPose(start ?? getRouteStartPose(active));
    host.closeMenu();
    host.resetVehicle();
    host.track('course_drive', { map_id: active.mapId, shared: Boolean(entry) });
  }

  function stop() {
    if (!active) return;
    active = null;
    entry = null;
    objects.clear();
    host.setStartPose(null);
    host.setGround({ y: 0, pitch: 0, roll: 0 });
    host.setCeiling(Infinity);
    syncHud();
  }

  function restart() {
    if (!active) return;
    objects.standUp();
    lastSeen = null;
    joinRoute(host.getVehicle());
    syncHud();
  }

  // What to remember to be able to come back to this moment of the drive.
  const snapshot = () => (active ? { active, routeIndex, level, knocked: objects.entries.filter((item) => item.knocked) } : null);

  // The vehicle was put back where it was when `past` was taken.
  function rewindTo(past) {
    if (!active || past?.active !== active) return;
    objects.standUp(past.knocked);
    lastSeen = null;
    ({ routeIndex, level } = past);
    objects.setProgress(routeIndex);
    const vehicle = host.getVehicle();
    settleOnGround(vehicle, vehicle);
    updateHud();
  }

  // Started or teleported part-way along: pick the route up there instead of at its start.
  function joinRoute({ x, z }) {
    const { index, distance } = nearestSample(objects.samples, x, z);
    routeIndex = distance < 8 ? index : 0;
    level = distance < 8 ? objects.levels[index] : restingLevel(objects.ramps, x, z);
    objects.setProgress(routeIndex);
  }

  const tyreSurfaces = (pose, type) => {
    const sin = Math.sin(pose.heading), cos = Math.cos(pose.heading);
    return TYRES[type].map(([left, forward]) => surfaceAt(objects.ramps, pose.x + cos * left + sin * forward, pose.z - sin * left + cos * forward, level));
  };

  // Rests the vehicle on whatever its tyres are standing on. Returns false when a tyre would
  // have to climb a kerb-high edge or go through something solid, which is how the sides of
  // a slope or a bridge keep vehicles on or off.
  function settleOnGround(vehicle, before) {
    const surfaces = tyreSurfaces(vehicle, vehicle.type), previous = tyreSurfaces(before, vehicle.type);
    const heights = surfaces.map(({ y }) => y), earlier = previous.map(({ y }) => y);
    const travel = Math.hypot(vehicle.x - before.x, vehicle.z - before.z) + Math.abs(vehicle.heading - before.heading) * 1.6;
    // Put down half on and half off something: let it out.
    const wasAstride = Math.max(...earlier) - Math.min(...earlier) > 0.55 || previous.some(({ blocked }) => blocked);
    if (!wasAstride && surfaces.some(({ y, blocked }, i) => blocked || Math.abs(y - earlier[i]) > 0.1 + travel * 0.4)) return false;
    const mean = (list) => list.reduce((sum, value) => sum + value, 0) / list.length;
    const front = mean(heights.filter((_, i) => TYRES[vehicle.type][i][1] > 0)), back = mean(heights.filter((_, i) => TYRES[vehicle.type][i][1] < 0));
    const left = mean(heights.filter((_, i) => TYRES[vehicle.type][i][0] >= 0)), right = mean(heights.filter((_, i) => TYRES[vehicle.type][i][0] <= 0));
    level = (front + back) / 2;
    host.setGround({ y: level, pitch: Math.atan2(front - back, vehicle.type === 'sedan' ? 2.7 : 1.435), roll: Math.atan2(left - right, 1.44) });
    return true;
  }

  // After the vehicle moved; `before` is its pose from the previous frame.
  function step(dt, before) {
    if (!active || editor.isOpen) return false;
    clock += dt;
    const shadowsMoved = objects.update(clock, dt);
    if (!(dt > 0)) return shadowsMoved;

    const bump = (speed) => {
      if (clock - bumpedAt > 1 && Math.abs(speed) > 0.4) host.onBump();
      bumpedAt = clock;
      host.setVehicle(before, -speed * 0.12);
    };
    if (lastSeen && Math.hypot(before.x - lastSeen.x, before.z - lastSeen.z) > 4) joinRoute(before);
    let vehicle = host.getVehicle();
    if (!settleOnGround(vehicle, before)) {
      bump(vehicle.speed);
      vehicle = host.getVehicle();
    }
    const size = VEHICLE_BOX[vehicle.type];
    const boxAt = (pose) => ({ x: pose.x, z: pose.z, r: pose.heading, ...size });
    const now = boxAt(vehicle), earlier = boxAt(before);
    const isOnLevel = (height) => Math.abs(height - level) < 1.8;
    const blockedBy = (item, box) => {
      if (item.object.type in WALL_TYPES) return boxesOverlap(box, wallBox(item.object));
      // Worked out once: a rounded corner is a dozen pieces.
      if (item.object.type in SCREEN_TYPES) return (item.boxes ??= screenBoxes(item.object)).some((piece) => boxesOverlap(box, piece));
      return circleHitsBox(item.object.x, item.object.z, 0.1, box);
    };
    for (const item of objects.entries) {
      if (item.knocked || item.object.type in RAMP_TYPES || item.actor || !isOnLevel(item.level) || Math.hypot(item.object.x - now.x, item.object.z - now.z) > 6 + Math.max(item.object.len ?? 0, item.object.len2 ?? 0)) continue;
      if (item.object.type === 'cone' || item.object.type === 'pole') {
        if (!circleHitsBox(item.object.x, item.object.z, 0.15, now)) continue;
        const sign = Math.sign(vehicle.speed) || 1;
        objects.knock(item, Math.sin(vehicle.heading) * sign, Math.cos(vehicle.heading) * sign, vehicle.speed);
        host.onBump();
      } else if (blockedBy(item, now) && !blockedBy(item, earlier)) {
        // Already overlapping before this frame means the vehicle was put there: let it out.
        bump(vehicle.speed);
        break;
      }
    }

    if (objects.columns.some((column) => level < column.height && circleHitsBox(column.x, column.z, 0.32, now) && !circleHitsBox(column.x, column.z, 0.32, earlier))) bump(vehicle.speed);
    meetActors(now, earlier, vehicle, bump, isOnLevel);

    const { samples } = objects;
    const { x, z } = host.getVehicle();
    lastSeen = { x, z };
    // The chase camera has to come down with the vehicle under a bridge.
    const behind = [0, 5, 10].map((d) => ceilingAt(objects.ramps, x - Math.sin(vehicle.heading) * d, z - Math.cos(vehicle.heading) * d, level));
    host.setCeiling(Math.min(...behind));
    if (samples.length > 1) {
      const index = advanceRoute(samples, routeIndex, x, z);
      if (index !== routeIndex) {
        routeIndex = index;
        objects.setProgress(index);
        updateHud();
      }
    }
    return shadowsMoved;
  }

  // Level crossings and people: they move on their own, stand in the way, and people wait
  // for a vehicle that is right in front of them.
  function meetActors(now, earlier, vehicle, bump, isOnLevel) {
    let bell = 0, stroke = -1;
    for (const item of objects.entries) {
      if (!item.actor) continue;
      const away = Math.hypot(item.object.x - now.x, item.object.z - now.z);
      item.isNear = away < 30 + item.object.len / 2;
      if (item.object.type === 'railway') {
        if (item.actor.ringing >= 0 && away < 90) {
          const loudness = 1 / (1 + (away / 14) ** 2);
          if (loudness > bell) { bell = loudness; stroke = item.actor.ringing; }
        }
        if (away > item.object.len / 2 + 60 || !isOnLevel(item.level)) continue;
        const travel = (now.x - earlier.x) * Math.sin(item.object.r) + (now.z - earlier.z) * Math.cos(item.object.r);
        const inTheWay = crossingObstacles(item.object, crossingState(item.object, clock), travel);
        if (inTheWay.some((box) => boxesOverlap(box, now) && !boxesOverlap(box, earlier))) bump(vehicle.speed);
        continue;
      }
      const { x, z } = item.actor.at;
      item.isHeld = isOnLevel(item.level) && circleHitsBox(x, z, 1.3, now);
      if (isOnLevel(item.level) && circleHitsBox(x, z, 0.3, now) && !circleHitsBox(x, z, 0.3, earlier)) bump(vehicle.speed);
    }
    if (stroke !== lastStroke && stroke >= 0) host.onBell(stroke === 1, bell);
    lastStroke = stroke;
  }

  /* ---------- HUD ---------- */

  const hudName = el('strong');
  const hudStatus = el('span', { className: 'courseHudStatus' });
  const hudBar = el('i');
  const hudLike = button('courseLike', '', () => { if (entry) void community.toggleLike(entry, hudLike); });
  const hudEdit = button('editorBtn', '', () => { if (entry) void remix(entry); else openEditor(active); });
  const hudHistory = button('editorBtn', text('history.open'), () => { if (entry) void community.openHistory(entry); });
  const hud = el('section', { id: 'courseHud', hidden: true },
    el('div', { className: 'courseHudTop' }, hudName),
    el('div', { className: 'courseHudBar' }, hudBar),
    hudStatus,
    el('div', { className: 'editorGroup' }, hudLike, hudEdit, hudHistory, button('editorBtn', text('hud.stop'), stop)));
  host.hudParent.append(hud);

  function syncHud() {
    hud.hidden = !active || editor.isOpen;
    if (!active) return;
    hudName.textContent = entry?.name || text('hud.draft');
    hudEdit.textContent = text(entry ? 'hud.remix' : 'hud.edit');
    hudLike.hidden = hudHistory.hidden = !entry;
    if (entry) community.paintLike(hudLike, entry);
    updateHud();
  }

  function updateHud() {
    const { samples } = objects;
    const hasRoute = samples.length > 1;
    hudBar.style.width = hasRoute ? `${Math.round(routeIndex / (samples.length - 1) * 100)}%` : '0';
    hudBar.parentElement.hidden = !hasRoute;
    hudStatus.textContent = entry?.message || text(hasRoute ? 'hud.followRoute' : 'hud.freeDrive');
  }

  /* ---------- Entry points ---------- */

  const entryButton = (name, onclick) => {
    const node = button('courseEntryBtn', text(`entry.${name}Short`), onclick);
    node.append(el('small', { textContent: text(`entry.${name}Note`) }));
    return node;
  };
  host.menuParent.append(
    entryButton('edit', () => openEditor()),
    entryButton('community', () => community.openCourses()),
    entryButton('reports', () => community.openReports({ mapId: host.getMap().id })));
  host.quickParent.append(
    button('quickViewBtn', text('entry.editShort'), () => openEditor(entry ? null : active)),
    button('quickViewBtn', text('entry.communityShort'), () => community.openCourses()),
    button('quickViewBtn', text('entry.reportsShort'), () => community.openReports({ mapId: host.getMap().id })));

  return {
    editor,
    step,
    restart,
    snapshot,
    rewindTo,
    driveShared,
    openReports: community.openReports,
    fetchShared: community.fetchShared,
    get hasCourse() { return Boolean(active); },
    onMapChanged(mapId) { if (active && active.mapId !== mapId) stop(); },
    onMapResized(width) {
      if (!active || Math.abs(active.mapWidth - width) < 0.01) return;
      active = scaleCourse(active, width);
      objects.build(active);
      host.setStartPose(getRouteStartPose(active));
      restart();
    },
  };
}
