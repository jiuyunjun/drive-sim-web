// Ties the course pieces to the simulator: opens the editor and drives a course (route,
// signals, things that can be bumped into). Driving is deliberately not scored.
import {
  WALL_TYPES,
  advanceRoute, boxesOverlap, circleHitsBox, emptyCourse, getRouteStartPose, isCourseEmpty,
  parseCourse, sanitizeCourse, scaleCourse, wallBox,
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

// host: what the simulator lends to courses.
//   scene, getMap(), getVehicle(), setVehicle(pose, speed), setStartPose(pose), resetVehicle(),
//   loadMap(id), setMapWidth(width), mapLabel(id), mapIds(), thumbnailUrl(id), pause(), closeMenu(),
//   onBump(), copyText(text), track(name, params), and the elements hudParent, menuParent, quickParent
export function createCourseMode(THREE, mergeGeometries, host) {
  const objects = createCourseObjects(THREE, mergeGeometries);
  host.scene.add(objects.group);

  // The course being driven, and its community entry when it came from there.
  let active = null;
  let entry = null;
  let routeIndex = 0;
  let bumpedAt = -Infinity;
  let clock = 0;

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
    onDrive: (course) => { closeEditor(); drive(course); },
    onPublish: (course) => community.openPublish(course),
    onImport: () => community.openCourses({ mapId: host.getMap().id }),
    onExit: () => { closeEditor(); stop(); },
  });

  // Returns false when the user chose to keep the draft they already had.
  function openEditor(source = null) {
    const map = host.getMap();
    const draft = readDraft(map.id);
    if (source && draft && !isCourseEmpty(draft) && JSON.stringify(draft) !== JSON.stringify(sanitizeCourse(source))
      && !window.confirm(text('editor.replaceDraft'))) return false;
    host.pause();
    host.closeMenu();
    objects.group.visible = false;
    hud.hidden = true;
    editor.open(map, source ?? draft ?? emptyCourse(map.id, map.width), map.isBuiltIn);
    if (source) saveDraft(editor.course);
    host.track('course_edit', { map_id: map.id, remix: Boolean(editor.course.base) });
    return true;
  }

  function closeEditor() {
    editor.close();
    objects.group.visible = true;
  }

  /* ---------- Community courses ---------- */

  async function showMapOf(item) {
    if (host.getMap().id !== item.course.mapId) await host.loadMap(item.course.mapId);
    if (host.getMap().id !== item.course.mapId) return false;
    host.setMapWidth(item.course.mapWidth);
    return true;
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

  function drive(course, sharedEntry = null) {
    active = scaleCourse(course, host.getMap().width);
    entry = sharedEntry;
    objects.build(active);
    host.setStartPose(getRouteStartPose(active));
    host.closeMenu();
    host.resetVehicle();
    restart();
    host.track('course_drive', { map_id: active.mapId, shared: Boolean(entry) });
  }

  function stop() {
    if (!active) return;
    active = null;
    entry = null;
    objects.clear();
    host.setStartPose(null);
    syncHud();
  }

  function restart() {
    if (!active) return;
    objects.standUp();
    objects.setProgress(0);
    routeIndex = 0;
    syncHud();
  }

  // After the vehicle moved; `before` is its pose from the previous frame.
  function step(dt, before) {
    if (!active || editor.isOpen) return false;
    clock += dt;
    const shadowsMoved = objects.update(clock, dt);
    if (!(dt > 0)) return shadowsMoved;

    const vehicle = host.getVehicle();
    const size = VEHICLE_BOX[vehicle.type];
    const boxAt = (pose) => ({ x: pose.x, z: pose.z, r: pose.heading, ...size });
    const now = boxAt(vehicle), earlier = boxAt(before);
    const blockedBy = (item, box) => (item.object.type in WALL_TYPES
      ? boxesOverlap(box, wallBox(item.object))
      : circleHitsBox(item.object.x, item.object.z, 0.1, box));
    for (const item of objects.entries) {
      if (item.knocked || Math.hypot(item.object.x - now.x, item.object.z - now.z) > 6 + (item.object.len ?? 0) / 2) continue;
      if (item.object.type === 'cone' || item.object.type === 'pole') {
        if (!circleHitsBox(item.object.x, item.object.z, 0.15, now)) continue;
        const sign = Math.sign(vehicle.speed) || 1;
        objects.knock(item, Math.sin(vehicle.heading) * sign, Math.cos(vehicle.heading) * sign, vehicle.speed);
        host.onBump();
      } else if (blockedBy(item, now) && !blockedBy(item, earlier)) {
        // Already overlapping before this frame means the vehicle was put there: let it out.
        if (clock - bumpedAt > 1 && Math.abs(vehicle.speed) > 0.4) host.onBump();
        bumpedAt = clock;
        host.setVehicle(before, -vehicle.speed * 0.12);
        break;
      }
    }

    const { samples } = objects;
    if (samples.length > 1) {
      const { x, z } = host.getVehicle();
      const index = advanceRoute(samples, routeIndex, x, z);
      if (index !== routeIndex) {
        routeIndex = index;
        objects.setProgress(index);
        updateHud();
      }
    }
    return shadowsMoved;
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

  host.menuParent.append(
    button('courseEntryBtn', text('entry.edit'), () => openEditor()),
    button('courseEntryBtn', text('entry.community'), () => community.openCourses()),
    button('courseEntryBtn is-wide', text('entry.reports'), () => community.openReports({ mapId: host.getMap().id })));
  host.quickParent.append(
    button('quickViewBtn', text('entry.editShort'), () => openEditor(entry ? null : active)),
    button('quickViewBtn', text('entry.communityShort'), () => community.openCourses()),
    button('quickViewBtn', text('entry.reportsShort'), () => community.openReports({ mapId: host.getMap().id })));

  return {
    editor,
    step,
    restart,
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
