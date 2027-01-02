import { createDriveMeter, detectPlatform } from './analytics.js';
import { createHaptics, applyRenderQuality, getQualityTier, createAdaptiveScaler, shouldVibrateOnRelease } from './mobile-experience.js';
import { setupDrivingLayout, createInsetRenderer } from './ui-layout.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { askForMap, createMapPicker, createSegments, wasPicked } from './map-picker.js';
import { applyPageTranslations, t } from './i18n.js';
import { buildCar } from './car-model.js';
import { DRIVER_EYES, createMirrorPicture, createMirrors } from './mirrors.js';
import { collectBoundaries, mergeStaticMeshes } from './mesh-merge.js';
import { createDrivingAudio } from './audio-engine.js';
import { createSky, DAYLIGHT, SKY_HORIZON_COLOR } from './sky.js';
import { createScenery } from './scenery.js';
import { createGroundTiles } from './ground-tiles.js';
import { createGamepad } from './gamepad.js';
import { createRewind } from './rewind.js';
import { createCourseMode } from './course-mode.js';
import { currentMapId } from './map-regions.js';

applyPageTranslations(document);
setupDrivingLayout();

const canvas = document.getElementById('app');
// Phones pay per pixel and per pass; everything below that branches on this keeps
// desktop visuals unchanged.
const isTouchPerf = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
// Insets copy the drawing buffer in the same task it was rendered, so it need not be preserved.
// Laptops with two GPUs otherwise hand a WebGL page to the integrated one.
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !isTouchPerf, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, isTouchPerf ? 1.5 : 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// Refresh the shadow map every displayed frame, then reuse it for auxiliary passes.
renderer.shadowMap.autoUpdate = false;
renderer.outputColorSpace = THREE.SRGBColorSpace;
// Neutral tone mapping rolls off paint and chrome highlights but leaves mid-tones
// alone, so the course map keeps the colours it was drawn with.
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1;
const renderInset = createInsetRenderer(renderer);
const adaptiveScaler = createAdaptiveScaler();
const haptics = createHaptics(navigator, () => performance.now());

const scene = new THREE.Scene();
// Created last, once everything it drives exists.
let courseMode = null;
// Fog and the fallback background share the sky's horizon colour so distance fades into it.
scene.background = new THREE.Color(SKY_HORIZON_COLOR);
scene.fog = new THREE.Fog(SKY_HORIZON_COLOR, 90, 220);

const DEFAULT_CAMERA_FOV = 60;
const COCKPIT_CAMERA_FOV = 68;
// Outer edge of the left door mirror, seen from the driver's eye, and how far the resting
// gaze may turn toward it on screens too narrow to show it otherwise.
const LEFT_MIRROR_ANGLE = THREE.MathUtils.degToRad(54);
const MAX_RESTING_TURN = THREE.MathUtils.degToRad(6.5);
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.05, 1600);
camera.position.set(0, 18, 20);
const miniMapCamera = new THREE.OrthographicCamera(-24, 24, 24, -24, 0.1, 300);
miniMapCamera.up.set(0, 0, -1);
const miniMapViewport = {
  centerX: 0,
  centerZ: 0,
  halfSize: 24,
  halfWidth: 24,
  halfHeight: 24,
};

const mirrors = createMirrors(THREE, { lowDetail: isTouchPerf });
const mirrorPicture = createMirrorPicture(THREE);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enabled = false;
controls.enableDamping = true;
controls.dampingFactor = 0.12;
controls.zoomToCursor = true;
controls.rotateSpeed = 0.7;
controls.minDistance = 3;
controls.maxDistance = 420;
// Never below the road, where there is nothing to see.
controls.maxPolarAngle = Math.PI / 2 - 0.03;
controls.target.set(0, 0, 0);
controls.update();

const hemiLight = new THREE.HemisphereLight(0xffffff, 0x4b5c66, 1.35);
scene.add(hemiLight);

const sun = new THREE.DirectionalLight(0xffffff, 1.35);
sun.position.set(20, 40, 10);
sun.castShadow = true;
// Sized per quality tier in applyQualitySettings().
sun.shadow.mapSize.setScalar(1024);
sun.shadow.bias = -0.0001;
sun.shadow.normalBias = 0.02;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 150;
sun.shadow.camera.left = -60;
sun.shadow.camera.right = 60;
sun.shadow.camera.top = 60;
sun.shadow.camera.bottom = -60;
scene.add(sun, sun.target);
const SUN_OFFSET = sun.position.clone();
// Tight around the vehicle, unless there are cones and signs whose shadows should not pop in.
const SHADOW_HALF_EXTENT = { vehicle: 10, course: 20 };
updateSunShadowBounds();

const ENVIRONMENT_INTENSITY = 0.45;
const sky = createSky(THREE, { sunDirection: SUN_OFFSET, lowDetail: isTouchPerf });
scene.add(sky.mesh);
const scenery = createScenery(THREE, mergeGeometries, {
  lowDetail: isTouchPerf,
  anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
});
scene.add(scenery.group);
const groundTiles = createGroundTiles(THREE, renderer, {
  enhanceGround: scenery.enhanceGround,
  anisotropy: renderer.capabilities.getMaxAnisotropy(),
});
scene.add(groundTiles.group);
const gamepad = createGamepad(navigator);
const rewind = createRewind();

const speedVignetteEl = document.getElementById('speedVignette');
const speedBlurEl = document.getElementById('speedBlur');
const speedEl = document.getElementById('speed');
const gearEl = document.getElementById('gear');
const viewModeEl = document.getElementById('viewMode');
const positionEl = document.getElementById('position');
const headingEl = document.getElementById('heading');
const maxSpeedEl = document.getElementById('maxSpeed');
const maxSpeedValueEl = document.getElementById('maxSpeedValue');
const masterVolumeEl = document.getElementById('masterVolume');
const masterVolumeValueEl = document.getElementById('masterVolumeValue');
const steeringSensitivityEl = document.getElementById('steeringSensitivity');
const steeringSensitivityValueEl = document.getElementById('steeringSensitivityValue');
const accelCurveEl = document.getElementById('accelCurve');
const accelCurveValueEl = document.getElementById('accelCurveValue');
const accelCurveLineEl = document.getElementById('accelCurveLine');
const accelCurveGuideXEl = document.getElementById('accelCurveGuideX');
const accelCurveGuideYEl = document.getElementById('accelCurveGuideY');
const accelCurveDotEl = document.getElementById('accelCurveDot');
const accelCurveInputValueEl = document.getElementById('accelCurveInputValue');
const accelCurveOutputValueEl = document.getElementById('accelCurveOutputValue');
const autoCenterSteeringEl = document.getElementById('autoCenterSteering');
const mobileLinearThrottleToggleEl = document.getElementById('mobileLinearThrottle');
const mobileLinearThrottleInvertToggleEl = document.getElementById('mobileLinearThrottleInvert');
const vehicleTypeEl = document.getElementById('vehicleType');
const mapWidthEl = document.getElementById('mapWidth');
const mapScaleEl = document.getElementById('mapScale');
const mapScaleValueEl = document.getElementById('mapScaleValue');
const mapPresetEl = document.getElementById('mapPreset');
const uiEl = document.getElementById('ui');
const uiToggleEl = document.getElementById('uiToggle');
const quickViewButtons = Array.from(document.querySelectorAll('.quickViewBtn'));
const setSpawnBtnEl = document.getElementById('setSpawnBtn');
const copyMapJsonBtnEl = document.getElementById('copyMapJsonBtn');
const mirrorHudEl = document.getElementById('mirrorHud');
const touchLayoutQuery = window.matchMedia('(hover: none) and (pointer: coarse)');
const mirrorLeftEl = document.getElementById('mirrorLeft');
const mirrorCenterEl = document.getElementById('mirrorCenter');
const mirrorRightEl = document.getElementById('mirrorRight');
const cockpitSignalHudEl = document.getElementById('cockpitSignalHud');
const cockpitSignalLampEls = Array.from(document.querySelectorAll('#cockpitSignalHud .cockpitSignalLamp'));
const miniMapEl = document.getElementById('miniMap');
const miniMapCloseEl = document.getElementById('miniMapClose');
const firstRunHintEl = document.getElementById('firstRunHint');
const firstRunHintCloseEl = document.getElementById('firstRunHintClose');
const mobileControlsEl = document.getElementById('mobileControls');
const rotateOverlayEl = document.getElementById('rotateOverlay');
const mobileSteerZoneEl = document.getElementById('mobileSteerZone');
const mobileSteerIndicatorEl = document.getElementById('mobileSteerIndicator');
const mobileThrottleLeverEl = document.getElementById('mobileThrottleLever');
const mobileThrottleLeverFillEl = document.getElementById('mobileThrottleLeverFill');
const mobileThrottleLeverKnobEl = document.getElementById('mobileThrottleLeverKnob');
const signalLeverEl = document.getElementById('signalLever');
const signalLeverKnobEl = document.getElementById('signalLeverKnob');
const loadingOverlayEl = document.getElementById('loadingOverlay');
const loadingTextEl = document.getElementById('loadingText');
const loadingDetailEl = document.getElementById('loadingDetail');
const loadingProgressBarEl = document.getElementById('loadingProgressBar');
const signalStatusEl = document.getElementById('signalStatus');
const signalStatusBoxEl = document.getElementById('signalStatusBox');
const audioStatusEl = document.getElementById('audioStatus');
const audioStatusBoxEl = document.getElementById('audioStatusBox');
const steerAngleEl = document.getElementById('steerAngle');
const wheelHudDialEl = document.getElementById('wheelHudDial');
const mobileControlButtons = Array.from(document.querySelectorAll('#mobileControls .mobileControl'));

const MAP_WIDTH_MIN = Number(mapScaleEl.min) || 10;
const MAP_WIDTH_MAX = Number(mapScaleEl.max) || 1000;
const VIEW_ORDER = ['follow', 'cockpit', 'orbit'];
const TURN_SIGNAL_INTERVAL = 0.42;
const MIN_DRIVE_SPEED = 2;
const MAX_STEER = 0.6;
const STEERING_WHEEL_MAX = Math.PI * 1.35;
const STEERING_SENSITIVITY_MIN = Number(steeringSensitivityEl?.min) / 100 || 0.5;
const STEERING_SENSITIVITY_MAX = Number(steeringSensitivityEl?.max) / 100 || 2.0;
const FOLLOW_PITCH_LIMIT = THREE.MathUtils.degToRad(35);
const COCKPIT_LOOK_LIMIT = THREE.MathUtils.degToRad(75);
const MOBILE_STEER_DEADZONE_PX = 4;
const MOBILE_STEER_FOLLOW_SPEED = 20;
const AudioContextClass = window.AudioContext || window.webkitAudioContext;
const SETTINGS_STORAGE_KEY = 'driveSimSettingsV2';
const FIRST_RUN_HINT_STORAGE_KEY = 'driveSimFirstRunHintDismissedV1';
const MAPS_BASE_URL = new URL('./maps/', import.meta.url);
const MINI_MAP_ZOOM_MIN = 1;
const MINI_MAP_ZOOM_MAX = 6;
const MINI_MAP_ZOOM_STEP = 1.18;
const MINI_MAP_PAN_THRESHOLD_PX = 5;
const ANALYTICS_HEARTBEAT_MS = 30000;
const ACCEL_CURVE_CHART = Object.freeze({
  left: 32,
  right: 188,
  top: 20,
  bottom: 108,
  samples: 32,
});
const VIEW_LABELS = {
  follow: t('views.follow'),
  cockpit: t('views.cockpit'),
  orbit: t('views.orbit'),
};

function getAnalyticsTracker() {
  return typeof window.gtag === 'function' ? window.gtag : null;
}

const ANALYTICS_PLATFORM = detectPlatform(navigator);

function getDeviceAnalyticsMeta() {
  const isMobile = isMobileLikeDevice();
  return {
    platform: ANALYTICS_PLATFORM,
    device_type: isMobile ? 'mobile' : 'desktop',
    device_orientation: window.innerWidth >= window.innerHeight ? 'landscape' : 'portrait',
    screen_resolution: `${window.screen?.width || 0}x${window.screen?.height || 0}`,
    viewport_size: `${window.innerWidth}x${window.innerHeight}`,
    device_pixel_ratio: window.devicePixelRatio || 1,
  };
}

function trackAnalyticsEvent(eventName, params = {}) {
  const gtag = getAnalyticsTracker();
  if (!gtag) return;
  gtag('event', eventName, {
    page_location: window.location.href,
    page_path: window.location.pathname,
    page_title: document.title,
    language: document.documentElement.lang || navigator.language || 'unknown',
    vehicle_type: state.vehicleType,
    ...getDeviceAnalyticsMeta(),
    ...params,
  });
}

const playtimeAnalytics = {
  activeSinceMs: null,
  pendingPageMs: 0,
  pendingMapMs: 0,
  heartbeatTimerId: null,
  currentMapId: '',
  currentMapLabel: '',
  currentMapSource: 'built_in',
};

// Sent when somebody really drives on a map: the count to compare maps by.
const driveMeter = createDriveMeter(() => {
  const { mapId, mapLabel, mapSource } = getCurrentMapAnalyticsMeta();
  trackAnalyticsEvent('map_drive', { map_id: mapId, map_label: mapLabel, map_source: mapSource });
});

function isAnalyticsActive() {
  return !document.hidden;
}

function beginPlaytimeTracking() {
  if (!isAnalyticsActive() || playtimeAnalytics.activeSinceMs !== null) return;
  playtimeAnalytics.activeSinceMs = performance.now();
}

function consumeTrackedPlaytime(now = performance.now()) {
  if (playtimeAnalytics.activeSinceMs === null) return;
  const elapsedMs = Math.max(0, now - playtimeAnalytics.activeSinceMs);
  playtimeAnalytics.activeSinceMs = now;
  playtimeAnalytics.pendingPageMs += elapsedMs;
  playtimeAnalytics.pendingMapMs += elapsedMs;
}

function stopPlaytimeTracking(now = performance.now()) {
  consumeTrackedPlaytime(now);
  playtimeAnalytics.activeSinceMs = null;
}

function getCurrentMapAnalyticsMeta() {
  const isCustomMap = state.selectedMapId === 'custom';
  // The name of an uploaded file is the visitor's own business and is not sent.
  const fallbackLabel = isCustomMap ? 'custom-map' : (state.selectedMapId || 'unknown');
  return {
    mapId: isCustomMap ? 'custom' : (state.selectedMapId || 'unknown'),
    mapLabel: fallbackLabel,
    mapSource: isCustomMap ? 'custom' : 'built_in',
  };
}

function syncPlaytimeMapContext() {
  const { mapId, mapLabel, mapSource } = getCurrentMapAnalyticsMeta();
  playtimeAnalytics.currentMapId = mapId;
  playtimeAnalytics.currentMapLabel = mapLabel;
  playtimeAnalytics.currentMapSource = mapSource;
  driveMeter.startMap(mapId);
}

function flushPlaytimeAnalytics(reason) {
  if (isAnalyticsActive()) {
    consumeTrackedPlaytime();
  }

  const pageSeconds = Math.floor(playtimeAnalytics.pendingPageMs / 1000);
  const mapSeconds = Math.floor(playtimeAnalytics.pendingMapMs / 1000);

  if (pageSeconds >= 1) {
    trackAnalyticsEvent('drive_play_time', {
      reason,
      value: pageSeconds,
      play_time_seconds: pageSeconds,
      current_map_id: playtimeAnalytics.currentMapId || 'unknown',
      current_map_label: playtimeAnalytics.currentMapLabel || 'unknown',
      current_map_source: playtimeAnalytics.currentMapSource || 'built_in',
    });
    playtimeAnalytics.pendingPageMs -= pageSeconds * 1000;
  }

  if (mapSeconds >= 1 && playtimeAnalytics.currentMapId) {
    trackAnalyticsEvent('drive_map_play_time', {
      reason,
      value: mapSeconds,
      play_time_seconds: mapSeconds,
      driving_seconds: driveMeter.takeSeconds(),
      map_id: playtimeAnalytics.currentMapId,
      map_label: playtimeAnalytics.currentMapLabel || playtimeAnalytics.currentMapId,
      map_source: playtimeAnalytics.currentMapSource || 'built_in',
    });
    playtimeAnalytics.pendingMapMs -= mapSeconds * 1000;
  }
  // Time spent choosing the first map belongs to no map.
  if (!playtimeAnalytics.currentMapId) playtimeAnalytics.pendingMapMs = 0;
}

function startPlaytimeHeartbeat() {
  if (playtimeAnalytics.heartbeatTimerId !== null) return;
  playtimeAnalytics.heartbeatTimerId = window.setInterval(() => {
    flushPlaytimeAnalytics('heartbeat');
  }, ANALYTICS_HEARTBEAT_MS);
}

function finalizePlaytimeTracking(reason) {
  stopPlaytimeTracking();
  flushPlaytimeAnalytics(reason);
}

let groundMesh;
let groundSize = { width: 80, height: 45 };
let groundAspect = 45 / 80;
let activeGroundTexture = null;
const drivingAudio = createDrivingAudio(AudioContextClass);
const persistedSettings = loadSettings();
let attemptedAddressBarHide = false;
let availableMaps = [];

function getDefaultStartPose() {
  return {
    x: -groundSize.width * 0.32,
    z: groundSize.height * 0.18,
    heading: Math.PI / 2,
  };
}

function sanitizeStartPose(pose) {
  if (!pose || !Number.isFinite(pose.x) || !Number.isFinite(pose.z) || !Number.isFinite(pose.heading)) {
    return getDefaultStartPose();
  }
  return {
    x: pose.x,
    z: pose.z,
    heading: pose.heading,
  };
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (error) {
    console.warn('Failed to load saved settings:', error);
    return null;
  }
}

function saveSettings() {
  const settings = {
    renderQuality: state.renderQuality,
    timeOfDay: state.timeOfDay,
    hapticEnabled: state.hapticEnabled,
    maxSpeed: state.maxSpeed,
    masterVolume: state.masterVolume,
    steeringSensitivity: state.steeringSensitivity,
    accelCurve: state.accelCurve,
    autoCenterSteering: state.autoCenterSteering,
    mobileLinearThrottleEnabled: state.mobileLinearThrottleEnabled,
    mobileLinearThrottleInvert: state.mobileLinearThrottleInvert,
    vehicleType: state.vehicleType,
    uiCollapsed: state.uiCollapsed,
    selectedMapId: state.selectedMapId,
    mapImageDataUrl: state.mapImageDataUrl,
    currentMapImage: state.currentMapImage,
  };

  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch (error) {
    console.warn('Failed to save settings:', error);
  }
}

function syncMapControls(widthMeters) {
  const roundedWidth = Math.round(widthMeters);
  mapWidthEl.value = roundedWidth;
  mapScaleEl.value = roundedWidth;
  mapScaleValueEl.textContent = `${roundedWidth} m`;
}

const formatSpeed = (metresPerSecond) => `${Math.round(metresPerSecond * 3.6)} km/h`;

function syncMaxSpeedControl(speed) {
  const clampedSpeed = THREE.MathUtils.clamp(speed, Number(maxSpeedEl.min) || MIN_DRIVE_SPEED, Number(maxSpeedEl.max) || 40);
  maxSpeedEl.value = String(clampedSpeed);
  maxSpeedValueEl.textContent = formatSpeed(clampedSpeed);
}

function syncVolumeControl(volume) {
  const clamped = THREE.MathUtils.clamp(volume, 0, 1);
  const sliderVal = Math.round(clamped * 100);
  if (masterVolumeEl) masterVolumeEl.value = String(sliderVal);
  if (masterVolumeValueEl) masterVolumeValueEl.textContent = `${sliderVal}%`;
  drivingAudio.setVolume(clamped);
}

function syncSteeringSensitivityControl(sensitivity) {
  const clampedSensitivity = THREE.MathUtils.clamp(
    sensitivity,
    STEERING_SENSITIVITY_MIN,
    STEERING_SENSITIVITY_MAX
  );
  steeringSensitivityEl.value = String(Math.round(clampedSensitivity * 100));
  steeringSensitivityValueEl.textContent = `${clampedSensitivity.toFixed(2)}x`;
}

function syncAccelCurveControl(curve) {
  const clampedCurve = THREE.MathUtils.clamp(curve, 0.8, 1.8);
  accelCurveEl.value = String(Math.round(clampedCurve * 100));
  accelCurveValueEl.textContent = clampedCurve.toFixed(2);
  updateAccelCurveChart(clampedCurve);
}

function getAccelCurveOutput(inputAmount, curveAmount) {
  return Math.pow(
    THREE.MathUtils.clamp(inputAmount, 0, 1),
    THREE.MathUtils.clamp(curveAmount, 0.8, 1.8)
  );
}

function getAccelCurveChartX(inputAmount) {
  return THREE.MathUtils.lerp(ACCEL_CURVE_CHART.left, ACCEL_CURVE_CHART.right, inputAmount);
}

function getAccelCurveChartY(outputAmount) {
  return THREE.MathUtils.lerp(ACCEL_CURVE_CHART.bottom, ACCEL_CURVE_CHART.top, outputAmount);
}

function updateAccelCurveMarker(inputAmount) {
  if (!accelCurveDotEl || !accelCurveGuideXEl || !accelCurveGuideYEl) return;

  const clampedInput = THREE.MathUtils.clamp(inputAmount, 0, 1);
  const outputAmount = getAccelCurveOutput(clampedInput, state.accelCurve);
  const x = getAccelCurveChartX(clampedInput);
  const y = getAccelCurveChartY(outputAmount);
  const bottom = ACCEL_CURVE_CHART.bottom;
  const left = ACCEL_CURVE_CHART.left;

  accelCurveGuideXEl.setAttribute('x1', x.toFixed(1));
  accelCurveGuideXEl.setAttribute('y1', bottom.toFixed(1));
  accelCurveGuideXEl.setAttribute('x2', x.toFixed(1));
  accelCurveGuideXEl.setAttribute('y2', y.toFixed(1));

  accelCurveGuideYEl.setAttribute('x1', left.toFixed(1));
  accelCurveGuideYEl.setAttribute('y1', y.toFixed(1));
  accelCurveGuideYEl.setAttribute('x2', x.toFixed(1));
  accelCurveGuideYEl.setAttribute('y2', y.toFixed(1));

  accelCurveDotEl.setAttribute('cx', x.toFixed(1));
  accelCurveDotEl.setAttribute('cy', y.toFixed(1));

  if (accelCurveInputValueEl) accelCurveInputValueEl.textContent = `${Math.round(clampedInput * 100)}%`;
  if (accelCurveOutputValueEl) accelCurveOutputValueEl.textContent = `${Math.round(outputAmount * 100)}%`;
}

function updateAccelCurveChart(curve) {
  if (!accelCurveLineEl) return;

  const clampedCurve = THREE.MathUtils.clamp(curve, 0.8, 1.8);
  const points = [];

  for (let sample = 0; sample <= ACCEL_CURVE_CHART.samples; sample += 1) {
    const inputAmount = sample / ACCEL_CURVE_CHART.samples;
    const outputAmount = getAccelCurveOutput(inputAmount, clampedCurve);
    points.push(`${getAccelCurveChartX(inputAmount).toFixed(1)},${getAccelCurveChartY(outputAmount).toFixed(1)}`);
  }

  accelCurveLineEl.setAttribute('points', points.join(' '));
  updateAccelCurveMarker(typeof state === 'object' ? state.throttleInput : 0);
}

function syncAutoCenterControl(enabled) {
  autoCenterSteeringEl.checked = Boolean(enabled);
}

function isMobileLinearThrottleEnabled() {
  return Boolean(state.mobileLinearThrottleEnabled);
}

let lastThrottleLeverUi = '';
function updateMobileThrottleLeverUi() {
  if (!mobileThrottleLeverEl) return;
  const clampedValue = THREE.MathUtils.clamp(state.mobileThrottleLeverValue, 0, 1);
  // Called every frame; the lever is usually at rest.
  const uiKey = `${clampedValue.toFixed(4)}|${state.mobileThrottlePointerId !== null}`;
  if (uiKey === lastThrottleLeverUi) return;
  lastThrottleLeverUi = uiKey;
  mobileThrottleLeverEl.style.setProperty('--throttle-level', clampedValue.toFixed(4));
  mobileThrottleLeverEl.setAttribute('aria-valuenow', String(Math.round(clampedValue * 100)));
  mobileThrottleLeverEl.dataset.active = state.mobileThrottlePointerId !== null ? 'true' : 'false';
  if (mobileThrottleLeverFillEl) mobileThrottleLeverFillEl.setAttribute('aria-hidden', 'true');
  if (mobileThrottleLeverKnobEl) mobileThrottleLeverKnobEl.setAttribute('aria-hidden', 'true');
}

function syncMobileLinearThrottleInvertControl(enabled) {
  const isEnabled = Boolean(enabled);
  state.mobileLinearThrottleInvert = isEnabled;
  if (mobileLinearThrottleInvertToggleEl) mobileLinearThrottleInvertToggleEl.checked = isEnabled;
  document.body.classList.toggle('mobile-linear-throttle-invert', isEnabled);
}

function releaseActiveTouchBinding(pointerId, shouldVibrate = true) {
  const binding = activeTouchPointers.get(pointerId);
  if (!binding) return;
  if (binding.hapticTimer) {
    window.clearInterval(binding.hapticTimer);
    binding.hapticTimer = null;
  }
  if (binding.key) deactivateKey(binding.key);
  binding.button.classList.remove('active');
  activeTouchPointers.delete(pointerId);
  if (shouldVibrate && shouldVibrateOnRelease(binding.button)) {
    triggerMobileVibration(MOBILE_HAPTIC.release);
  }
}

function clearMobileThrottleButtonBindings() {
  const throttlePointers = [];
  activeTouchPointers.forEach((binding, pointerId) => {
    if (binding.key === 'w') throttlePointers.push(pointerId);
  });
  throttlePointers.forEach((pointerId) => releaseActiveTouchBinding(pointerId, false));
  deactivateKey('w');
}

function syncMobileLinearThrottleControl(enabled) {
  const isEnabled = Boolean(enabled);
  state.mobileLinearThrottleEnabled = isEnabled;
  if (mobileLinearThrottleToggleEl) mobileLinearThrottleToggleEl.checked = isEnabled;
  document.body.classList.toggle('mobile-linear-throttle-enabled', isEnabled);
  if (isEnabled) {
    clearMobileThrottleButtonBindings();
  }
  if (!isEnabled || state.mobileThrottlePointerId === null) {
    state.mobileThrottleLeverTarget = 0;
  }
  updateMobileThrottleLeverUi();
}

function syncVehicleTypeControl(vehicleType) {
  vehicleTypeEl.value = vehicleType;
}

function updateSignalStatus() {
  const labels = {
    off: t('signal.off'),
    left: t('signal.left'),
    right: t('signal.right'),
  };
  signalStatusEl.textContent = labels[state.turnSignal];
  signalStatusBoxEl.dataset.signal = state.turnSignal;
  if (cockpitSignalHudEl) cockpitSignalHudEl.dataset.signal = state.turnSignal;
}

function setAudioStatus(mode, label) {
  audioStatusBoxEl.dataset.audio = mode;
  audioStatusEl.textContent = label;
}

async function ensureAudioRunning() {
  if (!drivingAudio.supported) {
    setAudioStatus('error', t('audio.unavailable'));
    return false;
  }

  try {
    await drivingAudio.start();
    setAudioStatus('on', t('audio.enabled'));
    return true;
  } catch (error) {
    console.error('Audio init failed:', error);
    setAudioStatus('error', t('audio.startFailed'));
    return false;
  }
}

function playIndicatorClick(isAccent = true) {
  drivingAudio.click(isAccent);
}

function updateSunShadowBounds() {
  const half = courseMode?.hasCourse && !isTouchPerf ? SHADOW_HALF_EXTENT.course : SHADOW_HALF_EXTENT.vehicle;
  if (sun.shadow.camera.right === half) return;
  sun.shadow.camera.left = -half;
  sun.shadow.camera.right = half;
  sun.shadow.camera.top = half;
  sun.shadow.camera.bottom = -half;
  sun.shadow.camera.updateProjectionMatrix();
}

function clampCarInsideMap() {
  const margin = 1.6;
  car.position.x = THREE.MathUtils.clamp(car.position.x, -groundSize.width / 2 + margin, groundSize.width / 2 - margin);
  car.position.z = THREE.MathUtils.clamp(car.position.z, -groundSize.height / 2 + margin, groundSize.height / 2 - margin);
}

function updateGroundGeometry(widthMeters) {
  const previousWidth = groundSize.width;
  const previousHeight = groundSize.height;
  groundSize.width = widthMeters;
  groundSize.height = widthMeters * groundAspect;

  if (!groundMesh) return;
  rewind.clear();

  if (previousWidth > 0 && previousHeight > 0) {
    const scaleX = groundSize.width / previousWidth;
    const scaleZ = groundSize.height / previousHeight;
    car.position.x *= scaleX;
    car.position.z *= scaleZ;
  }

  groundMesh.geometry.dispose();
  groundMesh.geometry = new THREE.PlaneGeometry(groundSize.width, groundSize.height);
  scenery.layout(groundSize.width, groundSize.height);
  groundTiles.setSize(groundSize.width, groundSize.height);
  courseMode?.onMapResized(groundSize.width);
}

function applyGroundTexture(texture, widthMeters, heightMeters) {
  const previousTexture = activeGroundTexture;
  activeGroundTexture = texture;
  groundAspect = heightMeters / widthMeters;

  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texture.colorSpace = THREE.SRGBColorSpace;

  if (!groundMesh) {
    const geometry = new THREE.PlaneGeometry(widthMeters, heightMeters);
    // Lambert: the map is a flat drawing, so a full PBR shader on every ground pixel
    // buys nothing, and Lambert stays out of the environment lighting.
    const material = new THREE.MeshLambertMaterial({ map: texture });
    scenery.enhanceGround(material);

    groundMesh = new THREE.Mesh(geometry, material);
    groundMesh.rotation.x = -Math.PI / 2;
    groundMesh.receiveShadow = true;
    groundMesh.name = 'ground';
    scene.add(groundMesh);
  } else {
    groundMesh.material.map = texture;
    groundMesh.material.needsUpdate = true;
  }

  updateGroundGeometry(widthMeters);
  syncMapControls(widthMeters);

  if (previousTexture && previousTexture !== texture) {
    previousTexture.dispose();
  }
}

function createDefaultGround() {
  const textureCanvas = document.createElement('canvas');
  textureCanvas.width = 1024;
  textureCanvas.height = 576;
  const ctx = textureCanvas.getContext('2d');

  ctx.fillStyle = '#d7d7d7';
  ctx.fillRect(0, 0, textureCanvas.width, textureCanvas.height);

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 10;
  ctx.strokeRect(20, 20, textureCanvas.width - 40, textureCanvas.height - 40);

  ctx.strokeStyle = '#f7f5a2';
  ctx.lineWidth = 6;
  ctx.setLineDash([30, 18]);
  ctx.beginPath();
  ctx.moveTo(textureCanvas.width * 0.15, textureCanvas.height * 0.22);
  ctx.lineTo(textureCanvas.width * 0.85, textureCanvas.height * 0.22);
  ctx.moveTo(textureCanvas.width * 0.20, textureCanvas.height * 0.58);
  ctx.lineTo(textureCanvas.width * 0.80, textureCanvas.height * 0.58);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#707070';
  ctx.fillRect(textureCanvas.width * 0.1, textureCanvas.height * 0.15, textureCanvas.width * 0.8, textureCanvas.height * 0.14);
  ctx.fillRect(textureCanvas.width * 0.16, textureCanvas.height * 0.51, textureCanvas.width * 0.68, textureCanvas.height * 0.14);
  ctx.fillRect(textureCanvas.width * 0.12, textureCanvas.height * 0.28, textureCanvas.width * 0.16, textureCanvas.height * 0.32);

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 8;
  ctx.strokeRect(textureCanvas.width * 0.1, textureCanvas.height * 0.15, textureCanvas.width * 0.8, textureCanvas.height * 0.14);
  ctx.strokeRect(textureCanvas.width * 0.16, textureCanvas.height * 0.51, textureCanvas.width * 0.68, textureCanvas.height * 0.14);
  ctx.strokeRect(textureCanvas.width * 0.12, textureCanvas.height * 0.28, textureCanvas.width * 0.16, textureCanvas.height * 0.32);

  ctx.fillStyle = '#1f1f1f';
  ctx.font = 'bold 44px Arial';
  ctx.fillText('上传你的考试中心平面图', 260, 100);
  ctx.font = '28px Arial';
  ctx.fillText('当前是示例底图。上传后会自动替换。', 300, 145);

  const texture = new THREE.CanvasTexture(textureCanvas);
  applyGroundTexture(texture, 80, 45);
}

/* ── 从 car-model.js 导入车模 ── */
const { group: car, parts: carParts } = buildCar(THREE, undefined, mirrors);
// Heading first, then the slope of the ground in the vehicle's own frame.
car.rotation.order = 'YXZ';
scene.add(car);
{
  const size = new THREE.Vector3();
  car.updateMatrixWorld(true);
  car.traverse((o) => {
    // Bolts, drill holes and trim this small never register in the shadow map.
    if (o.isMesh && o.castShadow && new THREE.Box3().setFromObject(o).getSize(size).length() < 0.06) o.castShadow = false;
  });
  // Runs after the caster pass above, so shadow flags are final when meshes are bucketed.
  // Everything reachable from carParts is animated or toggled and stays its own node.
  mergeStaticMeshes(THREE, mergeGeometries, car, collectBoundaries(THREE, carParts));
}

// Soft contact shadow. The sun shadow alone leaves the underside as bright as open
// ground under the sky light, which makes the vehicle look like it floats.
const contactShadow = (() => {
  const blobCanvas = document.createElement('canvas');
  blobCanvas.width = 128;
  blobCanvas.height = 256;
  const ctx = blobCanvas.getContext('2d');
  // A blurred footprint: solid under the body, fading out over the margin around it.
  // Drawn as the shadow of an off-canvas rectangle so only the blurred copy lands here.
  const margin = 26;
  ctx.shadowColor = '#000';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetX = 1000;
  ctx.fillRect(margin - 1000, margin, blobCanvas.width - margin * 2, blobCanvas.height - margin * 2);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(blobCanvas),
      color: 0x000000,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    })
  );
  mesh.name = 'contactShadow';
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.012;
  mesh.renderOrder = -1;
  car.add(mesh);
  return mesh;
})();

function syncContactShadow() {
  // Vehicle footprint plus the fade margin baked into the texture.
  if (state.vehicleType === 'motorcycle') contactShadow.scale.set(1.5, 3.3, 1);
  else contactShadow.scale.set(3.0, 6.0, 1);
}

const {
  sedanRoot,
  body, shoulderShell, hood, trunk, frontBumper, rearBumper, grille,
  cabin, roofPanel, aPillarL, aPillarR, cPillarL, cPillarR,
  windshield, rearWindow, sideWindowL, sideWindowR,
  headlightL, headlightR, taillightL, taillightR,
  sideMirrorL, sideMirrorR, roofRailL, roofRailR,
  dashboard, instrumentCluster, centerScreen,
  driverSeat, passengerSeat, steeringWheel,
  wheelAssemblies,
  sedanSignalLamps, sedanBrakeLamps, reverseLamps,
  motorcycleRoot, bikeCockpitRoot, bikeCockpitBar,
  bikeHandlebar,
  bikeFrontWheelPivot, bikeFrontWheelAssembly, bikeRearWheelAssembly, bikeRearWheelMount,
  bikeSignalLamps, bikeBrakeLamp,
} = carParts;

/* ── 灯光运行时控制函数 ── */
function setSignalLampState(lamp, isActive) {
  lamp.mesh.material.emissiveIntensity = isActive ? 2.2 : 0.02;
  lamp.light.intensity = isActive ? 1.4 : 0;
}

function updateTurnSignalVisuals() {
  const leftActive = state.turnSignal === 'left' && state.signalBlinkVisible;
  const rightActive = state.turnSignal === 'right' && state.signalBlinkVisible;

  const isBike = state.vehicleType === 'motorcycle';
  const signals = isBike ? bikeSignalLamps : sedanSignalLamps;

  /* 隐藏非当前车型的转向灯 */
  const hidden = isBike ? sedanSignalLamps : bikeSignalLamps;
  hidden.left.forEach((lamp) => setSignalLampState(lamp, false));
  hidden.right.forEach((lamp) => setSignalLampState(lamp, false));

  signals.left.forEach((lamp) => setSignalLampState(lamp, leftActive));
  signals.right.forEach((lamp) => setSignalLampState(lamp, rightActive));

  cockpitSignalLampEls.forEach((lampEl) => {
    const direction = lampEl.dataset.direction;
    const isActive = (direction === 'left' && leftActive) || (direction === 'right' && rightActive);
    lampEl.classList.toggle('is-active', isActive);
  });
}

function updateBrakeLights(isActive) {
  const isBike = state.vehicleType === 'motorcycle';

  /* 轿车刹车灯 */
  sedanBrakeLamps.forEach((lamp) => {
    const on = !isBike && isActive;
    lamp.mesh.material.emissiveIntensity = on ? 2.4 : 0.04;
    lamp.light.intensity = on ? 1.6 : 0;
  });

  /* 摩托刹车灯（单个） */
  const bikeOn = isBike && isActive;
  bikeBrakeLamp.mesh.material.emissiveIntensity = bikeOn ? 2.4 : 0.04;
  bikeBrakeLamp.mesh.scale.setScalar(bikeOn ? 1.06 : 1);
  bikeBrakeLamp.light.intensity = bikeOn ? 1.4 : 0;
}

function updateReverseLights(isActive) {
  /* 摩托没有倒车灯 */
  const on = state.vehicleType !== 'motorcycle' && isActive;
  reverseLamps.forEach((lamp) => {
    lamp.mesh.material.emissiveIntensity = on ? 1.8 : 0.02;
    lamp.light.intensity = on ? 1.1 : 0;
  });
}

const browserControlKeys = new Set([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']);
const keys = new Set();
const activeTouchPointers = new Map();
const MOBILE_HAPTIC = Object.freeze({
  tap: 28,
  tapStrong: [18, 10, 24],
  holdBrake: [20, 12, 28],
  holdDrive: [30, 20, 40],
  holdPulse: 10,
  holdIntervalMs: 170,
  throttleTick: 20,
  signalToggle: [18, 10, 26],
  release: 25,
});

function activateKey(key) {
  keys.add(key);
}

function triggerMobileVibration(pattern, priority = 1) {
  if (!isTouchPerf || document.hidden || !state.uiCollapsed || state.miniMapExpanded) return;
  haptics.pulse(pattern, priority);
}

function syncMapPresetControl(mapId) {
  if (!mapPresetEl) return;
  mapPresetEl.value = mapId;
}

// The page lists every course with its name in the page's language; reuse those.
const mapLabels = new Map(Array.from(document.querySelectorAll('.courseList a[href^="?map="]'), (link) => [
  new URLSearchParams(link.getAttribute('href')).get('map'),
  link.firstChild.textContent.trim(),
]));

function getMapLabel(mapId) {
  if (mapId === 'custom') return t('option.custom');
  return mapLabels.get(mapId) || mapId;
}

function populateMapPresetOptions() {
  if (!mapPresetEl) return;

  mapPresetEl.innerHTML = '';
  availableMaps.forEach((mapName) => {
    const option = document.createElement('option');
    option.value = mapName;
    option.textContent = getMapLabel(mapName);
    mapPresetEl.append(option);
  });

  const customOption = document.createElement('option');
  customOption.value = 'custom';
  customOption.textContent = t('option.custom');
  mapPresetEl.append(customOption);
}

function deactivateKey(key) {
  keys.delete(key);
}

function formatPercent(progress) {
  return `${Math.round(THREE.MathUtils.clamp(progress, 0, 1) * 100)}%`;
}

function updateLoadingStatus(detailText = t('loading.prepare'), progress = 0) {
  if (loadingTextEl) loadingTextEl.textContent = t('loading.text');
  if (loadingDetailEl) loadingDetailEl.textContent = detailText;
  if (loadingProgressBarEl) {
    const percent = formatPercent(progress);
    loadingProgressBarEl.style.width = percent;
    loadingProgressBarEl.parentElement?.setAttribute('aria-valuenow', String(Math.round(progress * 100)));
  }
}

function showLoading(detailText = t('loading.prepare'), progress = 0) {
  updateLoadingStatus(detailText, progress);
  loadingOverlayEl?.classList.add('visible');
}

function hideLoading() {
  loadingOverlayEl?.classList.remove('visible');
}

function dismissFirstRunHint() {
  if (!firstRunHintEl) return;
  firstRunHintEl.hidden = true;
  try {
    localStorage.setItem(FIRST_RUN_HINT_STORAGE_KEY, '1');
  } catch (error) {
    console.warn('Failed to save first-run hint state:', error);
  }
}

function showFirstRunHintOnce() {
  if (!firstRunHintEl) return;
  try {
    if (localStorage.getItem(FIRST_RUN_HINT_STORAGE_KEY) === '1') return;
  } catch (error) {
    console.warn('Failed to read first-run hint state:', error);
  }
  firstRunHintEl.hidden = false;
}

firstRunHintCloseEl?.addEventListener('click', dismissFirstRunHint);

function handleDiscreteControlAction(action) {
  if (action === 'reset') resetCar();
  if (action === 'rewind') rewindCar();
  if (action === 'view') toggleView();
  if (action === 'signal-left') setTurnSignal('left');
  if (action === 'signal-right') setTurnSignal('right');
}

// Typing in a field, a dialog or the course editor must not drive the car.
function isDrivingKeyEvent(event) {
  return !courseMode?.editor.isOpen
    && !(event.target instanceof Element && event.target.closest('dialog, textarea, input[type="text"], input[type="number"]'));
}

window.addEventListener('keydown', (event) => {
  if (!isDrivingKeyEvent(event) || event.ctrlKey || event.metaKey || event.altKey) return;
  const key = event.key.toLowerCase();
  if (browserControlKeys.has(key)) event.preventDefault();
  void ensureAudioRunning();
  activateKey(key);
  if (event.repeat) return;
  if (key === 'o') resetCar();
  if (key === 'r') rewindCar();
  if (key === 'v') toggleView();
  if (key === 'q') setTurnSignal('left');
  if (key === 'e') setTurnSignal('right');
});

window.addEventListener('keyup', (event) => deactivateKey(event.key.toLowerCase()));
window.addEventListener('pointerdown', () => {
  void ensureAudioRunning();
  void requestMobileImmersiveMode();
}, { passive: true });

renderer.domElement.addEventListener('pointerdown', (event) => {
  if (state.view !== 'cockpit' && state.view !== 'follow') return;
  if (event.button !== 0 && event.pointerType !== 'touch') return;
  state.lookDragActive = true;
  state.lookDragPointerId = event.pointerId;
  state.lookDragStartX = event.clientX;
  state.lookDragStartY = event.clientY;
  state.lookDragStartOffset = state.view === 'cockpit' ? state.cockpitLookOffset : state.followLookOffset;
  state.lookDragStartPitch = state.followLookPitch;
  renderer.domElement.setPointerCapture?.(event.pointerId);
});

renderer.domElement.addEventListener('pointermove', (event) => {
  if (!state.lookDragActive || state.lookDragPointerId !== event.pointerId) return;
  if (state.view !== 'cockpit' && state.view !== 'follow') return;
  const sensitivity = event.pointerType === 'touch' ? 0.008 : 0.006;
  const deltaX = event.clientX - state.lookDragStartX;
  const deltaY = event.clientY - state.lookDragStartY;
  const nextOffset = state.lookDragStartOffset - deltaX * sensitivity;
  if (state.view === 'cockpit') {
    state.cockpitLookOffset = THREE.MathUtils.clamp(nextOffset, -COCKPIT_LOOK_LIMIT, COCKPIT_LOOK_LIMIT);
  } else if (state.view === 'follow') {
    state.followLookOffset = nextOffset;
    state.followLookPitch = THREE.MathUtils.clamp(
      state.lookDragStartPitch + deltaY * sensitivity,
      -FOLLOW_PITCH_LIMIT,
      FOLLOW_PITCH_LIMIT
    );
  }
});

function endLookDrag(event) {
  if (state.lookDragPointerId !== event.pointerId) return;
  state.lookDragActive = false;
  state.lookDragPointerId = null;
}

renderer.domElement.addEventListener('pointerup', endLookDrag);
renderer.domElement.addEventListener('pointercancel', endLookDrag);
window.addEventListener('fullscreenchange', refreshMobileShellState);
window.addEventListener('visibilitychange', () => {
  drivingAudio.setHidden(document.hidden);
  adaptiveScaler.settle(3);
  if (!document.hidden) {
    refreshMobileShellState();
    beginPlaytimeTracking();
    return;
  }
  finalizePlaytimeTracking('hidden');
});
window.addEventListener('pageshow', refreshMobileShellState);
window.addEventListener('pageshow', beginPlaytimeTracking);
window.addEventListener('pagehide', () => finalizePlaytimeTracking('pagehide'));
window.addEventListener('beforeunload', () => finalizePlaytimeTracking('beforeunload'));

function bindMobileControls() {
  if (!mobileControlsEl) return;

  const suppressMobileUiDefault = (element) => {
    if (!element) return;
    ['contextmenu', 'selectstart', 'dragstart'].forEach((eventName) => {
      element.addEventListener(eventName, (event) => event.preventDefault());
    });
  };

  mobileControlsEl.addEventListener('pointerdown', dismissFirstRunHint, { passive: true });
  suppressMobileUiDefault(mobileControlsEl);
  suppressMobileUiDefault(mobileSteerZoneEl);
  suppressMobileUiDefault(mobileThrottleLeverEl);
  suppressMobileUiDefault(signalLeverEl);

  mobileControlButtons.forEach((button) => {
    const holdKey = button.dataset.holdKey;
    const tapAction = button.dataset.tapAction;

    button.setAttribute('draggable', 'false');
    suppressMobileUiDefault(button);

    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      void ensureAudioRunning();
      void requestMobileImmersiveMode();

      if (holdKey) {
        activateKey(holdKey);
        activeTouchPointers.set(event.pointerId, { key: holdKey, button, hapticTimer: null });
        button.classList.add('active');
        button.setPointerCapture?.(event.pointerId);
        const isBrakeButton = button.classList.contains('mobileBrake') || button.classList.contains('mobileHandbrake');
        triggerMobileVibration(isBrakeButton ? MOBILE_HAPTIC.holdBrake : MOBILE_HAPTIC.holdDrive);
        return;
      }

      triggerMobileVibration(MOBILE_HAPTIC.tapStrong);
      button.classList.add('active');
      window.setTimeout(() => button.classList.remove('active'), 140);
      if (tapAction) handleDiscreteControlAction(tapAction);
    });

    button.addEventListener('pointerup', (event) => {
      if (holdKey) releaseActiveTouchBinding(event.pointerId);
    });
    button.addEventListener('pointercancel', (event) => {
      if (holdKey) releaseActiveTouchBinding(event.pointerId);
    });
    button.addEventListener('lostpointercapture', (event) => {
      if (holdKey) releaseActiveTouchBinding(event.pointerId);
    });
  });

  if (mobileThrottleLeverEl) {
    let throttleHapticStep = 0;

    const updateThrottleTargetFromPointer = (event) => {
      const rect = mobileThrottleLeverEl.getBoundingClientRect();
      const insetTop = 28;
      const insetBottom = 10;
      const usableHeight = Math.max(rect.height - insetTop - insetBottom, 1);
      const rawLevel = state.mobileLinearThrottleInvert
        ? (event.clientY - (rect.top + insetTop)) / usableHeight
        : (rect.bottom - insetBottom - event.clientY) / usableHeight;
      const nextLevel = THREE.MathUtils.clamp(rawLevel, 0, 1);
      state.mobileThrottleLeverTarget = nextLevel;
      const nextHapticStep = Math.round(nextLevel * 8);
      if (nextHapticStep !== throttleHapticStep) {
        throttleHapticStep = nextHapticStep;
        triggerMobileVibration(MOBILE_HAPTIC.throttleTick);
      }
    };

    mobileThrottleLeverEl.addEventListener('pointerdown', (event) => {
      if (!isMobileLinearThrottleEnabled()) return;
      event.preventDefault();
      void ensureAudioRunning();
      void requestMobileImmersiveMode();
      clearMobileThrottleButtonBindings();
      state.mobileThrottlePointerId = event.pointerId;
      mobileThrottleLeverEl.setPointerCapture?.(event.pointerId);
      triggerMobileVibration(MOBILE_HAPTIC.holdDrive);
      updateThrottleTargetFromPointer(event);
      throttleHapticStep = Math.round(state.mobileThrottleLeverTarget * 8);
      updateMobileThrottleLeverUi();
    });

    mobileThrottleLeverEl.addEventListener('pointermove', (event) => {
      if (event.pointerId !== state.mobileThrottlePointerId) return;
      updateThrottleTargetFromPointer(event);
      updateMobileThrottleLeverUi();
    });

    const endThrottleLever = (event) => {
      if (event.pointerId !== state.mobileThrottlePointerId) return;
      state.mobileThrottlePointerId = null;
      state.mobileThrottleLeverTarget = 0;
      updateMobileThrottleLeverUi();
      triggerMobileVibration(MOBILE_HAPTIC.release);
    };

    mobileThrottleLeverEl.addEventListener('pointerup', endThrottleLever);
    mobileThrottleLeverEl.addEventListener('pointercancel', endThrottleLever);
    mobileThrottleLeverEl.addEventListener('lostpointercapture', endThrottleLever);
  }

  // 滑动转向区域
  if (mobileSteerZoneEl) {
    mobileSteerZoneEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      void ensureAudioRunning();
      void requestMobileImmersiveMode();
      state.touchSteerActive = true;
      state.touchSteerPointerId = e.pointerId;
      state.touchSteerStartX = e.clientX;
      state.touchSteerStartAngle = state.steeringWheelAngle;
      state.touchSteerTargetAngle = state.steeringWheelAngle;
      mobileSteerZoneEl.setPointerCapture(e.pointerId);
      mobileSteerZoneEl.classList.add('active');
    });

    mobileSteerZoneEl.addEventListener('pointermove', (e) => {
      if (e.pointerId !== state.touchSteerPointerId) return;
      const rawDx = e.clientX - state.touchSteerStartX;
      const dx = Math.abs(rawDx) <= MOBILE_STEER_DEADZONE_PX
        ? 0
        : rawDx - Math.sign(rawDx) * MOBILE_STEER_DEADZONE_PX;
      // 110px 对应满打方向盘，灵敏度可调
      const sensitivity = STEERING_WHEEL_MAX / 110;
      state.touchSteerTargetAngle = THREE.MathUtils.clamp(
        state.touchSteerStartAngle - dx * sensitivity * state.steeringSensitivity,
        -STEERING_WHEEL_MAX,
        STEERING_WHEEL_MAX
      );
      const pct = Math.round((state.touchSteerTargetAngle / STEERING_WHEEL_MAX) * -100);
      mobileSteerZoneEl.setAttribute('aria-valuenow', pct);
    });

    const endSteer = (e) => {
      if (e.pointerId !== state.touchSteerPointerId) return;
      state.touchSteerActive = false;
      state.touchSteerPointerId = null;
      state.touchSteerTargetAngle = state.steeringWheelAngle;
      mobileSteerZoneEl.classList.remove('active');
    };
    mobileSteerZoneEl.addEventListener('pointerup', endSteer);
    mobileSteerZoneEl.addEventListener('pointercancel', endSteer);
    mobileSteerZoneEl.addEventListener('lostpointercapture', endSteer);
  }

  // 转向灯拨杆
  if (signalLeverEl && signalLeverKnobEl) {
    let leverPointerId = null;
    let leverStartY = 0;
    let leverToggled = false;
    const LEVER_THRESHOLD = 14; // px，超过即触发
    const LEVER_MAX = 20;       // 旋钮最大偏移 px

    signalLeverEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      void ensureAudioRunning();
      void requestMobileImmersiveMode();
      triggerMobileVibration(MOBILE_HAPTIC.tap);
      leverPointerId = e.pointerId;
      leverStartY = e.clientY;
      leverToggled = false;
      signalLeverEl.setPointerCapture(e.pointerId);
      signalLeverEl.classList.add('dragging');
    });

    signalLeverEl.addEventListener('pointermove', (e) => {
      if (e.pointerId !== leverPointerId) return;
      const dy = e.clientY - leverStartY;
      const clamped = Math.max(-LEVER_MAX, Math.min(LEVER_MAX, dy));
      signalLeverKnobEl.style.transform = `translate(-50%, calc(-50% + ${clamped}px))`;

      if (!leverToggled) {
        if (dy < -LEVER_THRESHOLD) {
          leverToggled = true;
          setTurnSignal('left');
          triggerMobileVibration(MOBILE_HAPTIC.signalToggle);
        } else if (dy > LEVER_THRESHOLD) {
          leverToggled = true;
          setTurnSignal('right');
          triggerMobileVibration(MOBILE_HAPTIC.signalToggle);
        }
      }
    });

    const endLever = (e) => {
      if (e.pointerId !== leverPointerId) return;
      const totalDy = Math.abs(e.clientY - leverStartY);
      leverPointerId = null;
      signalLeverEl.classList.remove('dragging');
      // 轻点（移动 < 6px 且未触发拨动）：关闭当前转向灯
      if (!leverToggled && totalDy < 6 && state.turnSignal !== 'off') {
        setTurnSignal(state.turnSignal); // 传入当前值 → toggle 为 off
        triggerMobileVibration(MOBILE_HAPTIC.tapStrong);
      }
      // 旋钮弹回中位（弹性动画）
      signalLeverKnobEl.style.transition = 'transform 0.22s cubic-bezier(0.34, 1.56, 0.64, 1)';
      signalLeverKnobEl.style.transform = 'translate(-50%, -50%)';
      setTimeout(() => { signalLeverKnobEl.style.transition = ''; }, 250);
    };
    signalLeverEl.addEventListener('pointerup', endLever);
    signalLeverEl.addEventListener('pointercancel', endLever);
    signalLeverEl.addEventListener('lostpointercapture', endLever);
  }

  const releaseDrivingInputs = () => {
    haptics.stop();
    keys.clear();
    activeTouchPointers.forEach((binding, pointerId) => {
      if (binding.hapticTimer) {
        window.clearInterval(binding.hapticTimer);
        binding.hapticTimer = null;
      }
      deactivateKey(binding.key);
      binding.button.classList.remove('active');
      activeTouchPointers.delete(pointerId);
    });
    // 失焦时也复位触控转向
    state.touchSteerActive = false;
    state.touchSteerPointerId = null;
    state.touchSteerTargetAngle = state.steeringWheelAngle;
    state.mobileThrottlePointerId = null;
    state.mobileThrottleLeverTarget = 0;
    if (mobileSteerZoneEl) mobileSteerZoneEl.classList.remove('active');
    state.mobileThrottleLeverValue = 0;
    state.throttleInput = 0;
    updateMobileThrottleLeverUi();
  };
  window.addEventListener('blur', releaseDrivingInputs);
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseDrivingInputs(); });
  window.addEventListener('pagehide', releaseDrivingInputs);
  document.addEventListener('drivingpause', releaseDrivingInputs);
}

function isMobileLikeDevice() {
  return window.matchMedia('(hover: none), (pointer: coarse), (max-width: 900px)').matches;
}

function isStandaloneDisplayMode() {
  return window.matchMedia('(display-mode: standalone)').matches
    || window.matchMedia('(display-mode: fullscreen)').matches
    || window.navigator.standalone === true;
}

async function tryEnterFullscreen() {
  if (!isMobileLikeDevice()) return;
  if (document.fullscreenElement || isStandaloneDisplayMode()) return;

  const root = document.documentElement;
  const requestFullscreen = root.requestFullscreen
    || root.webkitRequestFullscreen
    || root.msRequestFullscreen;

  if (!requestFullscreen) return;

  try {
    await requestFullscreen.call(root, { navigationUI: 'hide' });
  } catch (error) {
    console.debug('Fullscreen request unavailable:', error);
  }
}

function updateOrientationUi() {
  const isPortrait = window.innerHeight > window.innerWidth;
  const portraitBlocked = isTouchPerf && isPortrait;
  if (portraitBlocked && !document.body.classList.contains('mobile-portrait')) {
    document.dispatchEvent(new Event('drivingpause'));
  }
  document.body.classList.toggle('mobile-portrait', portraitBlocked);
  if (rotateOverlayEl) {
    rotateOverlayEl.setAttribute('aria-hidden', document.body.classList.contains('mobile-portrait') ? 'false' : 'true');
  }
}

async function tryLockLandscapeOrientation() {
  if (!isMobileLikeDevice()) return;
  if (!screen.orientation?.lock) return;

  try {
    await screen.orientation.lock('landscape');
  } catch (error) {
    try {
      await screen.orientation.lock('landscape-primary');
    } catch (fallbackError) {
      console.debug('Landscape orientation lock unavailable:', fallbackError ?? error);
    }
  }
}

function tryHideAddressBar() {
  if (!isMobileLikeDevice()) return;
  if (attemptedAddressBarHide) {
    window.scrollTo(0, 1);
    return;
  }
  attemptedAddressBarHide = true;
  // CSS 已通过 html { overflow-y: auto; min-height: calc(100% + 2px) } 让文档可滚动 1px
  // body 用 position:fixed 保证游戏内容不跟着动
  // 这里触发实际滚动，让浏览器隐藏地址栏
  requestAnimationFrame(() => {
    window.scrollTo(0, 1);
    window.setTimeout(() => window.scrollTo(0, 1), 120);
  });
}

async function requestMobileImmersiveMode() {
  if (!isMobileLikeDevice()) return;
  await tryEnterFullscreen();
  await tryLockLandscapeOrientation();
  tryHideAddressBar();
}

function refreshMobileShellState() {
  if (!isMobileLikeDevice()) return;
  updateOrientationUi();
  if (isStandaloneDisplayMode() || document.fullscreenElement) {
    void tryLockLandscapeOrientation();
  }
  tryHideAddressBar();
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const serviceWorkerUrl = new URL('../sw.js', window.location.href);
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(serviceWorkerUrl.href).catch((error) => {
      console.debug('Service worker registration failed:', error);
    });
  }, { once: true });
}

const state = {
  speed: 0,
  heading: 0,
  steer: 0,
  steeringWheelAngle: 0,
  steeringSensitivity: THREE.MathUtils.clamp(
    Number(persistedSettings?.steeringSensitivity) || 1,
    STEERING_SENSITIVITY_MIN,
    STEERING_SENSITIVITY_MAX
  ),
  renderQuality: ['low', 'medium', 'high', 'auto'].includes(persistedSettings?.renderQuality) ? persistedSettings.renderQuality : (isTouchPerf ? 'medium' : 'high'),
  hapticEnabled: persistedSettings?.hapticEnabled !== undefined
    ? Boolean(persistedSettings.hapticEnabled)
    : persistedSettings?.hapticMode !== 'off',
  timeOfDay: Object.hasOwn(DAYLIGHT, persistedSettings?.timeOfDay ?? '') ? persistedSettings.timeOfDay : 'day',
  vehicleType: persistedSettings?.vehicleType === 'motorcycle' ? 'motorcycle' : 'sedan',
  view: 'follow',
  uiCollapsed: false,
  maxSpeed: Number(maxSpeedEl.value),
  masterVolume: THREE.MathUtils.clamp(Number(persistedSettings?.masterVolume) || 0.55, 0, 1),
  accelCurve: THREE.MathUtils.clamp((Number(persistedSettings?.accelCurve) || 1.35), 0.8, 1.8),
  turnSignal: 'off',
  signalBlinkVisible: false,
  signalTimer: 0,
  throttleInput: 0,
  reverseInput: 0,
  virtualGearIndex: 0,
  virtualRpm: 0.22,
  shiftTimer: 0,
  autoCenterSteering: persistedSettings?.autoCenterSteering !== undefined ? Boolean(persistedSettings.autoCenterSteering) : true,
  mobileLinearThrottleEnabled: Boolean(persistedSettings?.mobileLinearThrottleEnabled),
  mobileLinearThrottleInvert: Boolean(persistedSettings?.mobileLinearThrottleInvert),
  selectedMapId: persistedSettings?.selectedMapId || '',
  mapImageDataUrl: persistedSettings?.mapImageDataUrl || null,
  currentMapImage: typeof persistedSettings?.currentMapImage === 'string' ? persistedSettings.currentMapImage : '',
  startPose: getDefaultStartPose(),
  // Set while driving a course that has a route: its start wins over the map's.
  courseStartPose: null,
  miniMapExpanded: false,
  miniMapZoom: 1,
  miniMapPanX: 0,
  miniMapPanZ: 0,
  miniMapPanPointerId: null,
  miniMapPanStartX: 0,
  miniMapPanStartY: 0,
  miniMapPanLastX: 0,
  miniMapPanLastY: 0,
  miniMapPanMoved: false,
  miniMapPointerDistance: 0,
  miniMapGestureActive: false,
  followLookOffset: 0,
  followLookPitch: 0,
  cockpitLookOffset: 0,
  mapResizeSnapUntil: 0,
  lookDragActive: false,
  lookDragPointerId: null,
  lookDragStartX: 0,
  lookDragStartY: 0,
  lookDragStartOffset: 0,
  lookDragStartPitch: 0,
  touchSteerActive: false,
  touchSteerPointerId: null,
  touchSteerStartX: 0,
  touchSteerStartAngle: 0,
  touchSteerTargetAngle: 0,
  mobileThrottleLeverValue: 0,
  mobileThrottleLeverTarget: 0,
  mobileThrottlePointerId: null,
  gripExceededLast: false,
  tireSlip: 0,
  brakeInput: 0,
  bodyRoll: 0,
  bodyPitch: 0,
  // What the tyres stand on, eased so that crossing onto a ramp is not a jolt.
  ground: { y: 0, pitch: 0, roll: 0 },
  groundTarget: { y: 0, pitch: 0, roll: 0 },
  // Height of what the vehicle is under, and how far that presses the chase camera down.
  ceiling: Infinity,
  cameraDrop: 0,
};

function setUiCollapsed(collapsed) {
  state.uiCollapsed = collapsed;
  if (!collapsed) document.dispatchEvent(new Event('drivingpause'));
  uiEl.classList.toggle('collapsed', collapsed);
  uiToggleEl.textContent = collapsed ? t('ui.showMenu') : t('ui.hideMenu');
  saveSettings();
}

function syncQuickViewButtons() {
  quickViewButtons.forEach((button) => {
    button.classList.toggle('is-active', button.dataset.viewTarget === state.view);
  });
}

function setTurnSignal(nextSignal) {
  const toggledSignal = state.turnSignal === nextSignal ? 'off' : nextSignal;
  state.turnSignal = toggledSignal;
  state.signalTimer = 0;
  state.signalBlinkVisible = toggledSignal !== 'off';
  updateSignalStatus();
  updateTurnSignalVisuals();
  playIndicatorClick(toggledSignal !== 'off');
  // 同步拨杆视觉状态
  if (signalLeverEl) signalLeverEl.dataset.signal = toggledSignal;
}

function updateTurnSignal(dt) {
  if (state.turnSignal === 'off') {
    if (state.signalBlinkVisible) {
      state.signalBlinkVisible = false;
      updateTurnSignalVisuals();
    }
    return;
  }

  state.signalTimer += dt;
  if (state.signalTimer >= TURN_SIGNAL_INTERVAL) {
    state.signalTimer -= TURN_SIGNAL_INTERVAL;
    state.signalBlinkVisible = !state.signalBlinkVisible;
    updateTurnSignalVisuals();
    playIndicatorClick(state.signalBlinkVisible);
  }
}

function getVehicleAxes() {
  const forward = new THREE.Vector3(Math.sin(state.heading), 0, Math.cos(state.heading));
  const right = new THREE.Vector3(forward.z, 0, -forward.x);
  return { forward, right };
}

function getViewAxesWithOffset(offset) {
  const { forward, right } = getVehicleAxes();
  const cosYaw = Math.cos(offset);
  const sinYaw = Math.sin(offset);
  const viewForward = forward.clone().multiplyScalar(cosYaw).add(right.clone().multiplyScalar(sinYaw));
  const viewRight = forward.clone().multiplyScalar(-sinYaw).add(right.clone().multiplyScalar(cosYaw));
  return { forward, right, viewForward, viewRight };
}

function getViewPose(view) {
  if (view === 'cockpit') {
    const isBike = state.vehicleType === 'motorcycle';
    const yaw = state.cockpitLookOffset + (isBike ? 0 : getRestingTurn());
    // In the vehicle's own frame, so the eye tilts with the cabin on a slope. For the car
    // it is a seated point behind the wheel, with the cluster and the road in view.
    const eye = isBike ? new THREE.Vector3(...DRIVER_EYES.motorcycle) : new THREE.Vector3(...DRIVER_EYES.sedan);
    const gaze = isBike ? new THREE.Vector3(0.04, -1.3, 30) : new THREE.Vector3(-0.04, -2.1, 28);
    gaze.applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw).applyQuaternion(car.quaternion);
    const position = car.position.clone().add(eye.applyQuaternion(car.quaternion));
    return { position, lookTarget: position.clone().add(gaze) };
  }

  const { viewForward } = getViewAxesWithOffset(state.followLookOffset);
  const followDistance = state.vehicleType === 'motorcycle' ? 7.2 : 9;
  const followBaseHeight = state.vehicleType === 'motorcycle' ? 4.6 : 5.5;
  const followHeight = Math.max(1.2, followBaseHeight + Math.sin(state.followLookPitch) * followDistance * 0.72 - state.cameraDrop);
  const horizontalDistance = Math.cos(state.followLookPitch) * followDistance;
  const position = car.position.clone()
    .add(new THREE.Vector3(0, followHeight, 0))
    .add(viewForward.clone().multiplyScalar(-horizontalDistance));
  const lookTarget = car.position.clone()
    .add(new THREE.Vector3(0, state.vehicleType === 'motorcycle' ? 1.28 : 1.6, 0));
  return { position, lookTarget };
}

function getRestingTurn() {
  const halfHeight = Math.tan(THREE.MathUtils.degToRad(COCKPIT_CAMERA_FOV / 2));
  return THREE.MathUtils.clamp(LEFT_MIRROR_ANGLE - Math.atan(halfHeight * camera.aspect * 0.92), 0, MAX_RESTING_TURN);
}

function getCockpitFov() {
  return state.vehicleType === 'motorcycle' ? 78 : COCKPIT_CAMERA_FOV;
}

function setCockpitBodyVisibility(isVisible) {
  // The whole car, including the hidden hull that casts its shadow.
  sedanRoot.visible = state.vehicleType !== 'motorcycle';
  if (state.vehicleType === 'motorcycle') {
    body.visible = false;
    shoulderShell.visible = false;
    hood.visible = false;
    trunk.visible = false;
    frontBumper.visible = false;
    rearBumper.visible = false;
    grille.visible = false;
    cabin.visible = false;
    roofPanel.visible = false;
    headlightL.visible = false;
    headlightR.visible = false;
    taillightL.visible = false;
    taillightR.visible = false;
    sideMirrorL.visible = false;
    sideMirrorR.visible = false;
    roofRailL.visible = false;
    roofRailR.visible = false;
    rearWindow.visible = false;
    driverSeat.visible = false;
    passengerSeat.visible = false;
    dashboard.visible = false;
    instrumentCluster.visible = false;
    centerScreen.visible = false;
    steeringWheel.visible = false;
    windshield.visible = false;
    sideWindowL.visible = false;
    sideWindowR.visible = false;
    aPillarL.visible = false;
    aPillarR.visible = false;
    cPillarL.visible = false;
    cPillarR.visible = false;
    motorcycleRoot.visible = isVisible;
    bikeCockpitRoot.visible = !isVisible;
    wheelAssemblies.forEach((assembly) => {
      assembly.pivot.visible = false;
    });
    bikeFrontWheelPivot.visible = isVisible;
    bikeRearWheelMount.visible = isVisible;

    /* 隐藏轿车灯具 mesh（转向灯、刹车灯、倒车灯） */
    sedanSignalLamps.left.forEach((l) => { l.mesh.visible = false; l.light.visible = false; });
    sedanSignalLamps.right.forEach((l) => { l.mesh.visible = false; l.light.visible = false; });
    sedanBrakeLamps.forEach((l) => { l.mesh.visible = false; l.light.visible = false; });
    reverseLamps.forEach((l) => { l.mesh.visible = false; l.light.visible = false; });

    /* 显示摩托灯具 */
    bikeSignalLamps.left.forEach((l) => { l.mesh.visible = true; l.light.visible = true; });
    bikeSignalLamps.right.forEach((l) => { l.mesh.visible = true; l.light.visible = true; });
    bikeBrakeLamp.mesh.visible = true;
    bikeBrakeLamp.light.visible = true;
    return;
  }

  carParts.setSeated(!isVisible);
  // Keep the hollow cabin, bonnet and mirrors to frame the seated view.
  body.visible = true;
  shoulderShell.visible = true;
  hood.visible = true;
  trunk.visible = true;
  frontBumper.visible = isVisible;
  rearBumper.visible = isVisible;
  grille.visible = isVisible;
  cabin.visible = true;
  roofPanel.visible = true;
  headlightL.visible = isVisible;
  headlightR.visible = isVisible;
  taillightL.visible = isVisible;
  taillightR.visible = isVisible;
  sideMirrorL.visible = true;
  sideMirrorR.visible = true;
  roofRailL.visible = isVisible;
  roofRailR.visible = isVisible;
  rearWindow.visible = true;
  driverSeat.visible = true; // its headrest shows in the centre mirror
  passengerSeat.visible = true;

  // Interior parts: always visible (seen from cockpit)
  dashboard.visible = true;
  instrumentCluster.visible = true;
  centerScreen.visible = true;
  steeringWheel.visible = true;
  windshield.visible = true;
  sideWindowL.visible = true;
  sideWindowR.visible = true;
  aPillarL.visible = true;
  aPillarR.visible = true;
  cPillarL.visible = true;
  cPillarR.visible = true;
  motorcycleRoot.visible = false;
  bikeCockpitRoot.visible = false;
  wheelAssemblies.forEach((assembly) => {
    assembly.pivot.visible = true;
  });
  bikeFrontWheelPivot.visible = false;
  bikeRearWheelMount.visible = false;

  /* 显示轿车灯具 */
  sedanSignalLamps.left.forEach((l) => { l.mesh.visible = true; l.light.visible = true; });
  sedanSignalLamps.right.forEach((l) => { l.mesh.visible = true; l.light.visible = true; });
  sedanBrakeLamps.forEach((l) => { l.mesh.visible = true; l.light.visible = true; });
  reverseLamps.forEach((l) => { l.mesh.visible = true; l.light.visible = true; });

  /* 隐藏摩托灯具 */
  bikeSignalLamps.left.forEach((l) => { l.mesh.visible = false; l.light.visible = false; });
  bikeSignalLamps.right.forEach((l) => { l.mesh.visible = false; l.light.visible = false; });
  bikeBrakeLamp.mesh.visible = false;
  bikeBrakeLamp.light.visible = false;

}

function setVehicleType(nextVehicleType) {
  state.vehicleType = nextVehicleType === 'motorcycle' ? 'motorcycle' : 'sedan';
  syncVehicleTypeControl(state.vehicleType);
  camera.fov = state.view === 'cockpit' ? getCockpitFov() : DEFAULT_CAMERA_FOV;
  camera.updateProjectionMatrix();
  document.body.classList.toggle('sedan-cockpit', state.view === 'cockpit' && state.vehicleType === 'sedan');
  document.body.classList.toggle('bike-cockpit', state.view === 'cockpit' && state.vehicleType === 'motorcycle');
  motorcycleRoot.rotation.z = 0;
  bikeCockpitRoot.rotation.z = 0;
  bikeHandlebar.rotation.y = state.steer;
  bikeCockpitBar.rotation.y = state.steer;
  syncContactShadow();
  setCockpitBodyVisibility(state.view !== 'cockpit');
  const pose = getViewPose(state.view);
  if (state.view === 'orbit') {
    controls.target.copy(car.position).add(new THREE.Vector3(0, state.vehicleType === 'motorcycle' ? 1.0 : 1.2, 0));
    controls.update();
  } else {
    camera.position.copy(pose.position);
    camera.lookAt(pose.lookTarget);
  }
  saveSettings();
}

function setView(nextView) {
  state.view = nextView;
  document.body.dataset.view = nextView;
  document.body.classList.toggle('sedan-cockpit', nextView === 'cockpit' && state.vehicleType === 'sedan');
  document.body.classList.toggle('bike-cockpit', nextView === 'cockpit' && state.vehicleType === 'motorcycle');
  const isOrbit = nextView === 'orbit';
  camera.fov = nextView === 'cockpit' ? getCockpitFov() : DEFAULT_CAMERA_FOV;
  camera.updateProjectionMatrix();
  if (nextView !== 'cockpit') {
    state.cockpitLookOffset = 0;
  }
  if (nextView !== 'follow') {
    state.followLookOffset = 0;
    state.followLookPitch = 0;
  }
  if (nextView === 'orbit') {
    state.lookDragActive = false;
    state.lookDragPointerId = null;
  }

  // Only the cabin needs a close near plane; a farther one keeps thin layers on the road
  // (lines, ramps, the route) from flickering in the distance.
  camera.near = nextView === 'cockpit' ? 0.05 : 0.3;
  camera.updateProjectionMatrix();
  controls.enabled = isOrbit;
  viewModeEl.textContent = VIEW_LABELS[nextView];
  syncQuickViewButtons();
  mirrorHudEl.style.display = isOrbit ? 'none' : (nextView === 'cockpit' ? 'block' : 'flex');
  mirrorHudEl.classList.toggle('cockpit-layout', nextView === 'cockpit');
  if (cockpitSignalHudEl) cockpitSignalHudEl.classList.toggle('is-visible', nextView === 'cockpit');

  if (isOrbit) {
    setCockpitBodyVisibility(true);
    // Start behind and above the vehicle, looking the way it is going.
    const { forward, right } = getVehicleAxes();
    camera.position.copy(car.position).addScaledVector(forward, -15).addScaledVector(right, 7);
    camera.position.y += 11;
    camera.up.set(0, 1, 0);
    freeView.lastCar = null;
    freeView.isRecentring = false;
    controls.target.copy(car.position).add(new THREE.Vector3(0, state.vehicleType === 'motorcycle' ? 1.0 : 1.2, 0));
    controls.update();
    return;
  }

  setFogForDistance(0);
  setCockpitBodyVisibility(nextView !== 'cockpit');

  const pose = getViewPose(nextView);
  camera.position.copy(pose.position);
  camera.lookAt(pose.lookTarget);
}

function toggleView() {
  const currentIndex = VIEW_ORDER.indexOf(state.view);
  const nextView = VIEW_ORDER[(currentIndex + 1) % VIEW_ORDER.length];
  setView(nextView);
}

function placeCarAtStart() {
  rewind.clear();
  const pose = state.courseStartPose ?? state.startPose;
  car.position.set(pose.x, 0, pose.z);
  state.heading = pose.heading;
  clampCarInsideMap();
  car.rotation.y = state.heading;
}

function setMiniMapExpanded(expanded) {
  if (expanded) document.dispatchEvent(new Event('drivingpause'));
  state.miniMapExpanded = expanded;
  if (expanded) {
    state.miniMapZoom = 1;
    state.miniMapPanX = 0;
    state.miniMapPanZ = 0;
  } else {
    state.miniMapPanPointerId = null;
    state.miniMapPanMoved = false;
  }
  miniMapEl.classList.toggle('expanded', expanded);
  miniMapEl.classList.remove('is-panning');
  document.body.classList.toggle('minimap-expanded', expanded);
}

function clampMiniMapPan() {
  const maxX = Math.max(0, groundSize.width * 0.5 - miniMapViewport.halfWidth);
  const maxZ = Math.max(0, groundSize.height * 0.5 - miniMapViewport.halfHeight);
  state.miniMapPanX = THREE.MathUtils.clamp(state.miniMapPanX, -maxX, maxX);
  state.miniMapPanZ = THREE.MathUtils.clamp(state.miniMapPanZ, -maxZ, maxZ);
}

function setMiniMapZoom(zoom) {
  state.miniMapZoom = THREE.MathUtils.clamp(zoom, MINI_MAP_ZOOM_MIN, MINI_MAP_ZOOM_MAX);
  clampMiniMapPan();
}

function getVehicleDynamics() {
  if (state.vehicleType === 'motorcycle') {
    return {
      accel: 10.2,
      brake: 18.5,
      reverseFactor: 0.3,
      steeringWheelSpeed: 11.5,
      steeringReturnSpeed: 8.5,
      wheelBase: 1.435,
      rearAxleOffset: 0.715,
      coastDecel: 0.9,
      throttleRise: 4.2,
      throttleFall: 6.2,
      reverseRise: 2.1,
      reverseFall: 5.8,
      maxSteer: 0.86,
      steerSpeedDrop: 0.012,
      maxLateralAccel: 12.0,
      scrubFactor: 2.4,
      leanGain: 0.9,
      leanMax: 0.5,
      leanResponse: 15,
    };
  }

  return {
    accel: 8.5,
    brake: 16.0,
    reverseFactor: 0.45,
    steeringWheelSpeed: 6.4,
    steeringReturnSpeed: 4.6,
    wheelBase: 2.7,
    rearAxleOffset: 1.35,
    coastDecel: 1.0,
    throttleRise: 3.2,
    throttleFall: 4.6,
    reverseRise: 2.8,
    reverseFall: 4.2,
    maxSteer: MAX_STEER,
    steerSpeedDrop: 0.03,
    maxLateralAccel: 7.0,
    scrubFactor: 5.0,
    leanGain: 0,
    leanMax: 0,
    leanResponse: 8,
  };
}

function teleportCarTo(x, z) {
  car.position.set(x, 0, z);
  clampCarInsideMap();
  state.speed = 0;
  state.throttleInput = 0;
  state.reverseInput = 0;
  state.brakeInput = 0;
  state.bodyRoll = 0;
  state.bodyPitch = 0;
  sedanRoot.rotation.x = 0;
  sedanRoot.rotation.z = 0;
  state.virtualGearIndex = 0;
  state.virtualRpm = 0.22;
  state.shiftTimer = 0;
  state.mobileThrottleLeverValue = 0;
  state.mobileThrottleLeverTarget = 0;
  state.mobileThrottlePointerId = null;
  car.rotation.y = state.heading;
  updateBrakeLights(false);
  updateReverseLights(false);
  updateMobileThrottleLeverUi();


  if (state.view !== 'orbit') {
    const pose = getViewPose(state.view);
    camera.position.copy(pose.position);
    camera.lookAt(pose.lookTarget);
  }
}

// Back to where the vehicle was three seconds of driving ago, standing still.
function rewindCar() {
  const past = rewind.back();
  if (!past) return;
  state.heading = past.heading;
  teleportCarTo(past.x, past.z);
  // The wheel stays as it was turned: a tight corner can be picked up half-way.
  state.steeringWheelAngle = past.steeringWheelAngle;
  if (!state.touchSteerActive) state.touchSteerTargetAngle = past.steeringWheelAngle;
  courseMode.rewindTo(past.course);
  Object.assign(state.ground, state.groundTarget);
  applyGround(0);
  shadowMapDirty = true;
}

function resetCar() {
  placeCarAtStart();
  courseMode?.restart();
  state.speed = 0;
  state.steer = 0;
  state.steeringWheelAngle = 0;
  state.touchSteerTargetAngle = 0;
  state.turnSignal = 'off';
  state.signalBlinkVisible = false;
  state.signalTimer = 0;
  state.throttleInput = 0;
  state.reverseInput = 0;
  state.brakeInput = 0;
  state.bodyRoll = 0;
  state.bodyPitch = 0;
  sedanRoot.rotation.x = 0;
  sedanRoot.rotation.z = 0;
  state.virtualGearIndex = 0;
  state.virtualRpm = 0.22;
  state.shiftTimer = 0;
  state.mobileThrottleLeverValue = 0;
  state.mobileThrottleLeverTarget = 0;
  state.mobileThrottlePointerId = null;
  car.rotation.y = state.heading;
  updateSignalStatus();
  updateTurnSignalVisuals();
  updateBrakeLights(false);
  updateReverseLights(false);
  setCockpitBodyVisibility(state.view !== 'cockpit');
  steeringWheel.rotation.z = 0;
  wheelHudDialEl.style.transform = 'rotate(0rad)';
  steerAngleEl.textContent = '0';

  wheelAssemblies.forEach((assembly) => {
    assembly.pivot.rotation.y = 0;
    assembly.wheel.rotation.x = 0;
  });
  bikeFrontWheelPivot.rotation.y = 0;
  bikeFrontWheelAssembly.group.rotation.x = 0;
  bikeRearWheelAssembly.group.rotation.x = 0;
  bikeHandlebar.rotation.y = 0;
  bikeCockpitBar.rotation.y = 0;
  motorcycleRoot.rotation.z = 0;
  bikeCockpitRoot.rotation.z = 0;
  updateAccelCurveMarker(0);
  updateMobileThrottleLeverUi();


  if (state.view !== 'orbit') {
    const pose = getViewPose(state.view);
    camera.position.copy(pose.position);
    camera.lookAt(pose.lookTarget);
  }
}

const SEDAN_SHIFT_POINTS = Object.freeze([
  { up: 5.0, down: 0.0, torque: 1.15 },
  { up: 8.9, down: 3.8, torque: 1.03 },
  { up: 13.3, down: 6.7, torque: 0.92 },
  { up: 18.1, down: 10.8, torque: 0.81 },
  { up: Infinity, down: 14.7, torque: 0.70 },
]);
const MOTORCYCLE_SHIFT_POINTS = Object.freeze([
  { up: 4.4, down: 0.0, torque: 1.18 },
  { up: 8.3, down: 3.3, torque: 1.04 },
  { up: 13.9, down: 6.4, torque: 0.92 },
  { up: 20.0, down: 11.1, torque: 0.80 },
  { up: Infinity, down: 16.7, torque: 0.70 },
]);

function getTransmissionShiftPoints() {
  return state.vehicleType === 'motorcycle' ? MOTORCYCLE_SHIFT_POINTS : SEDAN_SHIFT_POINTS;
}

function updateVirtualTransmission(dt, throttleAmount, reverseAmount) {
  const speedMs = Math.abs(state.speed);
  const speedRatio = THREE.MathUtils.clamp(speedMs / Math.max(state.maxSpeed, 1), 0, 1);
  const gears = getTransmissionShiftPoints();

  if (reverseAmount > 0.05 || state.speed < -0.2) {
    state.virtualGearIndex = 0;
    state.shiftTimer = Math.max(0, state.shiftTimer - dt);
    state.virtualRpm = THREE.MathUtils.damp(state.virtualRpm, 0.28 + Math.min(speedRatio * 1.3, 0.7), 7, dt);
    return 0.72;
  }

  const previousGear = state.virtualGearIndex;
  if (state.virtualGearIndex < gears.length - 1 && speedMs > gears[state.virtualGearIndex].up) {
    state.virtualGearIndex += 1;
  } else if (state.virtualGearIndex > 0 && speedMs < gears[state.virtualGearIndex].down) {
    state.virtualGearIndex -= 1;
  }

  if (state.virtualGearIndex !== previousGear) {
    triggerMobileVibration(28, 3);
    state.shiftTimer = state.vehicleType === 'motorcycle' ? 0.2 : 0.34;
  } else {
    state.shiftTimer = Math.max(0, state.shiftTimer - dt);
  }

  const current = gears[state.virtualGearIndex];
  const lower = state.virtualGearIndex === 0 ? 0 : gears[state.virtualGearIndex - 1].up;
  const fallbackUpper = lower + Math.max(4, state.maxSpeed * 0.22);
  const upper = Number.isFinite(current.up) ? Math.max(current.up, lower + 0.01) : fallbackUpper;
  const gearProgress = THREE.MathUtils.clamp((speedMs - lower) / (upper - lower), 0, 1);
  const rpmTarget = THREE.MathUtils.clamp(0.2 + gearProgress * 0.72 + throttleAmount * 0.24, 0.18, 1);
  const shiftDip = state.shiftTimer > 0 ? (state.vehicleType === 'motorcycle' ? 0.76 : 0.68) : 1;

  state.virtualRpm = THREE.MathUtils.damp(state.virtualRpm, rpmTarget, state.shiftTimer > 0 ? 5.5 : 3.2, dt);
  return current.torque * shiftDip * THREE.MathUtils.lerp(1.05, 0.88, Math.max(0, state.virtualRpm - 0.75) / 0.25);
}

// HUD fields rarely change between frames; skipping identical writes spares the
// browser a style and layout pass on every one of them.
function setText(el, text) {
  if (el && el.textContent !== text) el.textContent = text;
}

// Damping never quite arrives; land on the target once the difference is invisible
// so a parked vehicle is truly still (and its shadow pass can be skipped).
function settle(value, target) {
  return Math.abs(value - target) < 1e-4 ? target : value;
}

let lastWheelDialTransform = '';
let steerZoneWidth = 0;
let steerZoneMeasuredAt = -Infinity;

function updateCar(dt) {
  const dynamics = getVehicleDynamics();
  const accel = dynamics.accel;
  const brake = dynamics.brake;
  const reverseFactor = dynamics.reverseFactor;
  const steeringWheelSpeed = dynamics.steeringWheelSpeed;
  const steeringReturnSpeed = dynamics.steeringReturnSpeed;
  const wheelBase = dynamics.wheelBase;
  const throttleRise = dynamics.throttleRise;
  const throttleFall = dynamics.throttleFall;
  const reverseRise = dynamics.reverseRise;
  const reverseFall = dynamics.reverseFall;
  const mobileThrottleEnabled = isMobileLinearThrottleEnabled() && isMobileLikeDevice();

  state.maxSpeed = Number(maxSpeedEl.value);
  state.accelCurve = Number(accelCurveEl.value) / 100;

  state.mobileThrottleLeverValue = THREE.MathUtils.damp(
    state.mobileThrottleLeverValue,
    mobileThrottleEnabled ? state.mobileThrottleLeverTarget : 0,
    mobileThrottleEnabled && state.mobileThrottleLeverTarget > state.mobileThrottleLeverValue ? 14 : 10,
    dt
  );

  const pad = dt > 0 ? gamepad.poll() : null;
  pad?.pressed.forEach(handleDiscreteControlAction);
  const forward = keys.has('w') || keys.has('arrowup');
  const backward = keys.has('s') || keys.has('arrowdown') || Boolean(pad?.reverse);
  const left = keys.has('a') || keys.has('arrowleft');
  const right = keys.has('d') || keys.has('arrowright');
  const brakePedal = keys.has(' ') || (pad?.brake ?? 0) > 0.95;
  const touchThrottle = Math.max(mobileThrottleEnabled ? state.mobileThrottleLeverValue : 0, pad?.throttle ?? 0);
  // Asking for the opposite direction while still rolling is a brake first; the
  // vehicle only starts the other way once it has all but stopped.
  const forwardBrakes = (forward || touchThrottle > 0.05) && state.speed < -0.3;
  const backwardBrakes = backward && state.speed > 0.3;
  const throttleTarget = brakePedal || forwardBrakes ? 0 : Math.max(forward ? 1 : 0, touchThrottle);
  const reverseTarget = brakePedal || backwardBrakes ? 0 : (backward ? 1 : 0);
  // Brake pressure builds over about a tenth of a second instead of arriving all at
  // once, which is what lets you roll up to a stop line without a lurch.
  const brakeTarget = brakePedal ? 1 : Math.max((forwardBrakes || backwardBrakes) ? 0.75 : 0, pad?.brake ?? 0);
  state.brakeInput = THREE.MathUtils.damp(state.brakeInput, brakeTarget, brakeTarget > state.brakeInput ? 9 : 16, dt);
  if (brakeTarget === 0 && state.brakeInput < 0.01) state.brakeInput = 0;
  const speedBeforeStep = state.speed;
  const headingBeforeStep = state.heading;
  const effectiveThrottleFall = brakePedal ? 14.0 : throttleFall;
  const effectiveReverseFall = brakePedal ? 14.0 : reverseFall;

  state.throttleInput = THREE.MathUtils.damp(
    state.throttleInput,
    throttleTarget,
    throttleTarget > state.throttleInput ? throttleRise : effectiveThrottleFall,
    dt
  );
  state.reverseInput = THREE.MathUtils.damp(
    state.reverseInput,
    reverseTarget,
    reverseTarget > state.reverseInput ? reverseRise : effectiveReverseFall,
    dt
  );

  const transmissionPower = updateVirtualTransmission(dt, state.throttleInput, state.reverseInput);

  if (state.throttleInput > 0.001) {
    // Pull-away is softer than mid-range, and speed builds from zero: a short tap
    // creeps the vehicle forward instead of jumping it to walking pace.
    const launchBoost = THREE.MathUtils.lerp(0.5, 1, Math.min(Math.abs(state.speed) / Math.max(state.maxSpeed * 0.4, MIN_DRIVE_SPEED), 1));
    state.speed += accel * transmissionPower * Math.pow(state.throttleInput, state.accelCurve) * launchBoost * dt;
  }
  if (state.reverseInput > 0.001) {
    state.speed -= accel * reverseFactor * Math.pow(state.reverseInput, 1.28) * dt;
  }

  {
    // Rolling resistance and engine braking, plus drag that grows with speed. It fades
    // in as the pedal comes up rather than waiting for the smoothed input to reach
    // zero, so lifting off slows the vehicle straight away.
    const pedal = Math.min(1, Math.max(state.throttleInput, state.reverseInput));
    const v = Math.abs(state.speed);
    // On a slope engine drag must not hold the vehicle: that is the driver's job.
    const drag = Math.abs(state.ground.pitch) > 0.02 ? 0.3 : 1;
    const coastDecel = (dynamics.coastDecel + 0.05 * v) * drag * (1 - pedal) * (1 - pedal) * dt;
    if (v <= coastDecel) state.speed = 0;
    else state.speed -= Math.sign(state.speed) * coastDecel;
    // Before the brakes, which are stronger and can therefore hold it still.
    state.speed -= 9.8 * Math.sin(state.ground.pitch) * dt;
  }

  // 踩油时也有持续空气阻力，让极速感觉是"推不动了"而非撞到硬限速
  {
    const v = Math.abs(state.speed);
    const poweredDragCoefficient = (accel * 0.52) / Math.max(state.maxSpeed * state.maxSpeed, 1);
    const contAero = poweredDragCoefficient * v * v * dt;
    if (v > contAero) state.speed -= Math.sign(state.speed) * contAero;
  }

  if (state.brakeInput > 0) {
    const brakeForce = brake * state.brakeInput * dt;
    if (Math.abs(state.speed) <= brakeForce) state.speed = 0;
    else state.speed -= Math.sign(state.speed) * brakeForce;
  }
  if (brakePedal) {
    // 脚刹踩住时不保留残余推进，避免速度卡在中低速区间
    if (state.throttleInput < 0.02) state.throttleInput = 0;
    if (state.reverseInput < 0.02) state.reverseInput = 0;
  }

  updateBrakeLights(state.brakeInput > 0.05);
  // Rolling back on a slope is not reversing.
  const isRollingBack = Math.abs(state.ground.pitch) > 0.02 && state.reverseInput < 0.05;
  updateReverseLights(state.reverseInput > 0.05 || (state.speed < -0.2 && !isRollingBack));

  setText(maxSpeedValueEl, formatSpeed(state.maxSpeed));
  state.speed = THREE.MathUtils.clamp(state.speed, -Math.max(MIN_DRIVE_SPEED * reverseFactor, state.maxSpeed * 0.45), state.maxSpeed);

  // 速度敏感转向：高速时同时限制打方向速度和最大前轮角，低速保留揉库/掉头能力。
  const speedMs = Math.abs(state.speed);
  // Self-centring and the steering limit follow real speed. They used to follow the
  // fraction of the map's speed limit, so the same corner felt different on every map.
  const speedRatioForSteer = Math.min(speedMs / 10, 1);
  // Full lock is the largest front-wheel angle the tyres can use at this speed, plus a
  // little: the wheel always has authority, and holding it hard over at speed scrubs
  // and squeals without ploughing straight on.
  const gripLimitedSteer = Math.atan((wheelBase * dynamics.maxLateralAccel * 1.12) / Math.max(speedMs * speedMs, 0.01));
  const effectiveMaxSteer = Math.min(dynamics.maxSteer, gripLimitedSteer);
  const steerSpeedFactor = 1.0 / (1.0 + speedMs * dynamics.steerSpeedDrop * 1.15);
  const effectiveSteeringSpeed = steeringWheelSpeed * state.steeringSensitivity * steerSpeedFactor;
  const steeringAngleRatio = Math.min(Math.abs(state.steeringWheelAngle) / STEERING_WHEEL_MAX, 1);
  const effectiveReturnSpeed = steeringReturnSpeed * (
    0.2 +
    speedRatioForSteer * (state.vehicleType === 'motorcycle' ? 1.65 : 1.42) +
    steeringAngleRatio * (0.18 + speedRatioForSteer * 0.42)
  );

  // 触控滑动转向时跳过键盘路径，由 touch handler 直接写 steeringWheelAngle
  if (state.touchSteerActive) {
    state.steeringWheelAngle = THREE.MathUtils.damp(
      state.steeringWheelAngle,
      state.touchSteerTargetAngle,
      MOBILE_STEER_FOLLOW_SPEED,
      dt
    );
  } else if (pad?.steer) {
    state.steeringWheelAngle = THREE.MathUtils.damp(
      state.steeringWheelAngle,
      THREE.MathUtils.clamp(-pad.steer * state.steeringSensitivity, -1, 1) * STEERING_WHEEL_MAX,
      8,
      dt
    );
  } else {
    // Unwinding lock toward the other side is quicker than adding it, so flicking
    // from one direction to the other does not have to crawl back through centre.
    const unwindBoost = 1.8;
    if (left) state.steeringWheelAngle += effectiveSteeringSpeed * (state.steeringWheelAngle < 0 ? unwindBoost : 1) * dt;
    if (right) state.steeringWheelAngle -= effectiveSteeringSpeed * (state.steeringWheelAngle > 0 ? unwindBoost : 1) * dt;
    if (state.autoCenterSteering && !left && !right) {
      state.steeringWheelAngle = THREE.MathUtils.damp(state.steeringWheelAngle, 0, effectiveReturnSpeed, dt);
    }
  }
  state.steeringWheelAngle = THREE.MathUtils.clamp(state.steeringWheelAngle, -STEERING_WHEEL_MAX, STEERING_WHEEL_MAX);
  state.steer = (state.steeringWheelAngle / STEERING_WHEEL_MAX) * effectiveMaxSteer;

  if (Math.abs(state.speed) > 0.05 && Math.abs(state.steer) > 0.0005) {
    const turnRadius = wheelBase / Math.tan(state.steer);
    // 横向抓地力上限：弯道速度过高时产生推头，car往外滑
    const lateralAccelNeeded = (state.speed * state.speed) / Math.abs(turnRadius);
    const gripFactor = Math.min(1.0, dynamics.maxLateralAccel / Math.max(lateralAccelNeeded, 0.01));
    state.heading += (state.speed / turnRadius) * gripFactor * dt;
    // 0 while the tyres hold, rising toward 1 as the corner asks for more than they have.
    state.tireSlip = THREE.MathUtils.clamp((1 - gripFactor) * 2.5, 0, 1);
    // 超出抓地力时：轮胎摩擦消耗速度 + 触觉反馈
    if (gripFactor < 0.98) {
      const scrubDecel = (1.0 - gripFactor) * dynamics.scrubFactor;
      state.speed -= Math.sign(state.speed) * scrubDecel * dt;
      if (!state.gripExceededLast) triggerMobileVibration([24, 18, 35], 3);
      state.gripExceededLast = true;
    } else {
      state.gripExceededLast = false;
    }
  } else {
    state.gripExceededLast = false;
    state.tireSlip = 0;
  }

  car.rotation.y = state.heading;
  const moveDirection = new THREE.Vector3(Math.sin(state.heading), 0, Math.cos(state.heading));
  car.position.addScaledVector(moveDirection, state.speed * dt);
  // The rear axle is what follows the heading; the model's origin sits ahead of it, so
  // it also swings sideways as the vehicle yaws. Without this the tail sweeps outward
  // around the middle of the car and tight course sections cannot be judged properly.
  const yawStep = state.heading - headingBeforeStep;
  car.position.x += Math.cos(state.heading) * dynamics.rearAxleOffset * yawStep;
  car.position.z -= Math.sin(state.heading) * dynamics.rearAxleOffset * yawStep;
  clampCarInsideMap();

  // Weight transfer you can see: the body leans out of corners, dips under braking
  // and squats under power. The motorcycle has its own lean below.
  if (dt > 0) {
    const isSedan = state.vehicleType === 'sedan';
    const lateralAccel = state.speed * yawStep / dt;
    const longitudinalAccel = (state.speed - speedBeforeStep) / dt;
    const rollTarget = isSedan ? THREE.MathUtils.clamp(lateralAccel * 0.0042, -0.034, 0.034) : 0;
    const pitchTarget = isSedan ? THREE.MathUtils.clamp(-longitudinalAccel * 0.002, -0.018, 0.026) : 0;
    state.bodyRoll = settle(THREE.MathUtils.damp(state.bodyRoll, rollTarget, 5.5, dt), rollTarget);
    state.bodyPitch = settle(THREE.MathUtils.damp(state.bodyPitch, pitchTarget, 6.5, dt), pitchTarget);
    sedanRoot.rotation.z = state.bodyRoll;
    sedanRoot.rotation.x = state.bodyPitch;
  }

  const leanSpeedRatio = Math.min(speedMs / Math.max(state.maxSpeed, 1), 1);
  const bikeLeanTarget = state.vehicleType === 'motorcycle' && speedMs > 0.35
    ? THREE.MathUtils.clamp(-state.steer * (0.22 + leanSpeedRatio * dynamics.leanGain), -dynamics.leanMax, dynamics.leanMax)
    : 0;
  motorcycleRoot.rotation.z = settle(THREE.MathUtils.damp(motorcycleRoot.rotation.z, bikeLeanTarget, dynamics.leanResponse, dt), bikeLeanTarget);
  bikeCockpitRoot.rotation.z = settle(THREE.MathUtils.damp(bikeCockpitRoot.rotation.z, bikeLeanTarget * 0.45, dynamics.leanResponse, dt), bikeLeanTarget * 0.45);

  wheelAssemblies.forEach((assembly) => {
    const steerAngle = assembly.steerable ? state.steer : 0;
    assembly.pivot.rotation.y = steerAngle;
    assembly.wheel.rotation.x += (state.speed * dt) / assembly.radius;
  });
  bikeFrontWheelPivot.rotation.y = state.steer;
  bikeFrontWheelAssembly.group.rotation.x += (state.speed * dt) / 0.315;
  bikeRearWheelAssembly.group.rotation.x += (state.speed * dt) / 0.315;

  steeringWheel.rotation.z = -state.steeringWheelAngle;
  bikeHandlebar.rotation.y = state.steer;
  bikeCockpitBar.rotation.y = state.steer;
  const wheelDialTransform = `rotate(${(-state.steeringWheelAngle).toFixed(3)}rad)`;
  if (wheelDialTransform !== lastWheelDialTransform) {
    lastWheelDialTransform = wheelDialTransform;
    wheelHudDialEl.style.transform = wheelDialTransform;
  }
  setText(steerAngleEl, Math.round(THREE.MathUtils.radToDeg(-state.steeringWheelAngle)).toString());
  if (!state.uiCollapsed) updateAccelCurveMarker(state.throttleInput);
  updateMobileThrottleLeverUi();

  // 更新触控转向区域的指示点位置
  if (mobileSteerIndicatorEl && mobileSteerZoneEl) {
    const ratio = state.steeringWheelAngle / STEERING_WHEEL_MAX;
    // offsetWidth forces a synchronous layout, so measure twice a second rather than every frame.
    const measureNow = performance.now();
    if (measureNow - steerZoneMeasuredAt > 500) {
      steerZoneMeasuredAt = measureNow;
      steerZoneWidth = mobileSteerZoneEl.offsetWidth;
    }
    const maxOffset = (steerZoneWidth - 32) / 2;
    mobileSteerIndicatorEl.style.transform = `translateX(${(-ratio * maxOffset).toFixed(1)}px)`;
  }

  setText(speedEl, (Math.abs(state.speed) * 3.6).toFixed(1));
  setText(gearEl, state.speed > 0.2 ? `D${state.virtualGearIndex + 1}` : state.speed < -0.2 && !isRollingBack ? 'R' : 'N');
  if (state.vehicleType === 'sedan') carParts.updateCockpit(state.speed, state.virtualRpm, gearEl.textContent, state.signalBlinkVisible ? state.turnSignal : 'off');
  if (state.vehicleType === 'motorcycle' && state.view !== 'cockpit') carParts.updateRider();
  if (state.vehicleType === 'motorcycle') carParts.updateBikeCockpit(state.speed, state.virtualRpm);
  setText(positionEl, `${car.position.x.toFixed(1)}, ${car.position.z.toFixed(1)}`);
  setText(headingEl, formatHeadingValue(state.heading));
}

function updateEngineAudio() {
  if (!drivingAudio.running) return;

  const accelerating = keys.has('w') || keys.has('arrowup');
  const reversing = keys.has('s') || keys.has('arrowdown');
  const speedRatio = Math.min(Math.abs(state.speed) / Math.max(state.maxSpeed, 1), 1);
  const throttleAmount = Math.max(state.throttleInput, reversing ? 0.55 : accelerating ? 0.35 : 0.12);

  drivingAudio.update({
    rpm: THREE.MathUtils.clamp(state.virtualRpm || 0.22, 0.18, 1),
    load: Math.max(throttleAmount, speedRatio * 0.18),
    speed: state.speed,
    speedRatio,
    shiftDip: state.shiftTimer > 0 ? (state.vehicleType === 'motorcycle' ? -10 : -18) : 0,
    slip: state.tireSlip,
    vehicle: state.vehicleType,
    cockpit: state.view === 'cockpit',
  });
}

let lastSpeedEffectLevel = '';
function updateSpeedEffects() {
  const absSpeed = Math.abs(state.speed);
  // Effects start at 6 m/s (~22 km/h), reach full intensity at 22 m/s (~79 km/h)
  const t = Math.pow(THREE.MathUtils.clamp((absSpeed - 6) / 16, 0, 1), 1.8);
  const level = t.toFixed(3);
  if (level === lastSpeedEffectLevel) return;
  lastSpeedEffectLevel = level;
  if (speedVignetteEl) speedVignetteEl.style.opacity = (t * 0.78).toFixed(3);
  if (speedBlurEl) speedBlurEl.style.opacity = (t * 0.92).toFixed(3);
}

// Course mode says what is under the tyres; this puts the vehicle on it.
function applyGround(dt) {
  const { ground, groundTarget } = state;
  for (const key of ['y', 'pitch', 'roll']) ground[key] = settle(THREE.MathUtils.damp(ground[key], groundTarget[key], 22, dt), groundTarget[key]);
  car.position.y = ground.y;
  car.rotation.x = -ground.pitch;
  car.rotation.z = ground.roll;
}

const freeView = { lastCar: null, isRecentring: false };
const BASE_FOG = { near: scene.fog.near, far: scene.fog.far };

// The haze that hides the edge of the world would also hide the course from far above.
function setFogForDistance(distance) {
  const k = Math.max(1, distance / 75);
  scene.fog.near = BASE_FOG.near * k;
  scene.fog.far = BASE_FOG.far * k;
}

function keepInSight() {
  const limitX = groundSize.width / 2 + 40, limitZ = groundSize.height / 2 + 40;
  const x = THREE.MathUtils.clamp(controls.target.x, -limitX, limitX), z = THREE.MathUtils.clamp(controls.target.z, -limitZ, limitZ);
  const y = THREE.MathUtils.clamp(controls.target.y, 0, 12);
  camera.position.add(new THREE.Vector3(x, y, z).sub(controls.target));
  controls.target.set(x, y, z);
  camera.position.y = Math.max(camera.position.y, 0.6);
  setFogForDistance(camera.position.distanceTo(controls.target));
}

renderer.domElement.addEventListener('dblclick', () => { if (state.view === 'orbit') freeView.isRecentring = true; });
controls.addEventListener('start', () => { freeView.isRecentring = false; });

function updateCamera(dt) {
  camera.up.set(0, 1, 0);
  if (state.view === 'cockpit') camera.up.applyQuaternion(car.quaternion);
  if (!state.lookDragActive || state.view !== 'follow') {
    state.followLookOffset = THREE.MathUtils.damp(state.followLookOffset, 0, 6.5, dt);
    state.followLookPitch = THREE.MathUtils.damp(state.followLookPitch, 0, 6.5, dt);
  }
  if (!state.lookDragActive || state.view !== 'cockpit') {
    state.cockpitLookOffset = THREE.MathUtils.damp(state.cockpitLookOffset, 0, 7.5, dt);
  }

  if (state.view === 'orbit') {
    // Ride along with the vehicle: shifting camera and target together keeps the angle,
    // the distance and any panning the user has chosen.
    const { x, y, z } = car.position, last = freeView.lastCar;
    const shift = last ? new THREE.Vector3(x - last.x, y - last.y, z - last.z) : new THREE.Vector3();
    freeView.lastCar = { x, y, z };
    if (freeView.isRecentring) {
      // Double click: glide back to the vehicle.
      const home = new THREE.Vector3(x, y + 1.2, z).sub(controls.target);
      if (home.length() < 0.05) freeView.isRecentring = false;
      shift.copy(home.multiplyScalar(1 - Math.exp(-9 * dt)));
    }
    camera.position.add(shift);
    controls.target.add(shift);
    controls.update();
    keepInSight();
    return;
  }

  const room = state.ceiling - state.ground.y - 0.6;
  state.cameraDrop = THREE.MathUtils.damp(state.cameraDrop, Math.max(0, (state.vehicleType === 'motorcycle' ? 4.6 : 5.5) - room), 5, dt);

  // Widen FOV with absolute speed (follow and cockpit views only)
  const baseFov = state.view === 'cockpit' ? getCockpitFov() : DEFAULT_CAMERA_FOV;
  const fovT = THREE.MathUtils.clamp(Math.abs(state.speed) / 22, 0, 1);
  // Seated, the cabin gives the scale away, so only a hint of it.
  const targetFov = baseFov + fovT * (state.view === 'cockpit' ? 3 : 14);
  camera.fov = THREE.MathUtils.damp(camera.fov, targetFov, 5, dt);
  camera.updateProjectionMatrix();

  const pose = getViewPose(state.view);
  if (state.view === 'cockpit') {
    camera.position.copy(pose.position);
    camera.lookAt(pose.lookTarget);
    return;
  }

  const smooth = 1 - Math.pow(0.002, dt);
  if (performance.now() < state.mapResizeSnapUntil) {
    camera.position.copy(pose.position);
  } else {
    camera.position.lerp(pose.position, smooth);
  }
  camera.lookAt(pose.lookTarget);
}

const mirrorPanes = { left: mirrorLeftEl, center: mirrorCenterEl, right: mirrorRightEl };
const driverEye = new THREE.Vector3();

// Each mirror is a full pass over the scene, so only the ones somebody can see are drawn.
function renderMirrors() {
  // Touch layouts have no panes; the glass on the vehicle still works.
  const hasPanes = !touchLayoutQuery.matches && state.view !== 'orbit';
  const isSeated = state.view === 'cockpit';
  const isSkipped = frameIndex % getQualityTier(state.renderQuality).mirrorEveryNthFrame !== 0;
  const vehicle = state.vehicleType;
  car.updateMatrixWorld();
  camera.updateMatrixWorld();
  driverEye.fromArray(DRIVER_EYES[vehicle]).applyMatrix4(car.matrixWorld);
  for (const [side, pane] of Object.entries(mirrorPanes)) {
    // A motorcycle has no centre mirror.
    const exists = Boolean(mirrors.get(vehicle, side));
    const wasHidden = pane.classList.contains('is-duplicate');
    const framing = exists && isSeated ? mirrors.framing(vehicle, side, camera, wasHidden ? 0.98 : 0.92) : 'none';
    const isHidden = !exists || framing === 'full';
    if (isHidden !== wasHidden) pane.classList.toggle('is-duplicate', isHidden);
    if (!exists || isSkipped) continue;
    const isWatched = framing !== 'none' || (hasPanes && !isHidden);
    // Out of the driver's sight entirely, or a few pixels on the outside of the vehicle.
    if (!isWatched && isSeated && mirrors.framing(vehicle, side, camera, 1.6) === 'none') continue;
    mirrors.draw(renderer, scene, vehicle, side, driverEye, isWatched ? 0 : 250);
  }
}

function renderRearViewMirrors() {
  if (touchLayoutQuery.matches || state.view === 'orbit') return;
  for (const [side, pane] of Object.entries(mirrorPanes)) {
    if (pane.classList.contains('is-duplicate')) continue;
    mirrorPicture.show(mirrors.get(state.vehicleType, side));
    renderInset(pane, mirrorPicture.scene, mirrorPicture.camera);
  }
  renderer.setScissorTest(false);
}

// Metres from the vehicle to the edge of the small map: the next turn or two, the same on
// every course. The whole course is what the enlarged map is for.
const MINI_MAP_REACH = 45;

function updateMiniMapCamera() {
  const rect = miniMapEl.getBoundingClientRect();
  const aspect = rect.width > 0 && rect.height > 0 ? rect.width / rect.height : 1;
  const mapHalfWidth = groundSize.width * 0.5;
  const mapHalfHeight = groundSize.height * 0.5;
  const baseHalfSize = state.miniMapExpanded
    ? Math.max(groundSize.width, groundSize.height) * 0.56
    : MINI_MAP_REACH;
  const miniHalfSize = state.miniMapExpanded ? baseHalfSize / state.miniMapZoom : baseHalfSize;
  const halfWidth = aspect >= 1 ? miniHalfSize * aspect : miniHalfSize;
  const halfHeight = aspect >= 1 ? miniHalfSize : miniHalfSize / aspect;
  miniMapViewport.halfWidth = halfWidth;
  miniMapViewport.halfHeight = halfHeight;
  clampMiniMapPan();

  const centerX = state.miniMapExpanded
    ? state.miniMapPanX
    : THREE.MathUtils.clamp(car.position.x, -mapHalfWidth, mapHalfWidth);
  const centerZ = state.miniMapExpanded
    ? state.miniMapPanZ
    : THREE.MathUtils.clamp(car.position.z, -mapHalfHeight, mapHalfHeight);

  miniMapViewport.centerX = centerX;
  miniMapViewport.centerZ = centerZ;
  miniMapViewport.halfSize = miniHalfSize;

  miniMapCamera.left = -halfWidth;
  miniMapCamera.right = halfWidth;
  miniMapCamera.top = halfHeight;
  miniMapCamera.bottom = -halfHeight;
  miniMapCamera.position.set(centerX, 80, centerZ);
  miniMapCamera.lookAt(centerX, 0, centerZ);
  miniMapCamera.updateProjectionMatrix();
}

let lastMiniMapRender = 0;
function renderMiniMap() {
  const now = performance.now();
  if (isTouchPerf && (!state.uiCollapsed || document.body.classList.contains('mobile-portrait'))) return;
  // The collapsed map is a glanceable overview: 10 Hz on phones, 20 Hz elsewhere.
  if (!state.miniMapExpanded && now - lastMiniMapRender < (isTouchPerf ? 100 : 50)) return;
  const rect = miniMapEl.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return;
  lastMiniMapRender = now;

  updateMiniMapCamera();
  renderOverview(() => renderInset(miniMapEl, scene, miniMapCamera));
}

// The enlarged map covers the whole window, so it is drawn straight to the main canvas
// behind it. That saves both the hidden 3D view and copying a full-screen picture.
function renderExpandedMap() {
  updateMiniMapCamera();
  const { left, bottom, width, height } = miniMapEl.getBoundingClientRect();
  renderer.setScissorTest(false);
  renderer.setViewport(left, window.innerHeight - bottom, width, height);
  renderOverview(() => renderer.render(scene, miniMapCamera));
}

function handleMiniMapClick(event) {
  if (state.miniMapGestureActive) {
    state.miniMapGestureActive = false;
    return;
  }

  if (!state.miniMapExpanded) {
    setMiniMapExpanded(true);
    return;
  }

  const rect = miniMapEl.getBoundingClientRect();
  const normalizedX = (event.clientX - rect.left) / rect.width;
  const normalizedY = (event.clientY - rect.top) / rect.height;
  const worldX = miniMapViewport.centerX + (normalizedX - 0.5) * miniMapViewport.halfWidth * 2;
  const worldZ = miniMapViewport.centerZ + (normalizedY - 0.5) * miniMapViewport.halfHeight * 2;
  rewind.clear();
  teleportCarTo(worldX, worldZ);
}

miniMapEl.addEventListener('click', handleMiniMapClick);
miniMapEl.addEventListener('wheel', (event) => {
  if (!state.miniMapExpanded) return;
  event.preventDefault();
  const direction = event.deltaY > 0 ? -1 : 1;
  setMiniMapZoom(state.miniMapZoom * (direction > 0 ? MINI_MAP_ZOOM_STEP : 1 / MINI_MAP_ZOOM_STEP));
}, { passive: false });
const miniMapPointers = new Map();
miniMapEl.addEventListener('pointerdown', (event) => {
  if (!state.miniMapExpanded || event.target === miniMapCloseEl) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  event.preventDefault();
  miniMapEl.setPointerCapture?.(event.pointerId);
  miniMapPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

  if (miniMapPointers.size === 1) {
    state.miniMapPanPointerId = event.pointerId;
    state.miniMapPanStartX = event.clientX;
    state.miniMapPanStartY = event.clientY;
    state.miniMapPanLastX = event.clientX;
    state.miniMapPanLastY = event.clientY;
    state.miniMapPanMoved = false;
  }

  if (miniMapPointers.size === 2) {
    const points = Array.from(miniMapPointers.values());
    state.miniMapPointerDistance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
    state.miniMapGestureActive = true;
    state.miniMapPanPointerId = null;
    miniMapEl.classList.remove('is-panning');
  }
});
miniMapEl.addEventListener('pointermove', (event) => {
  if (!state.miniMapExpanded || !miniMapPointers.has(event.pointerId)) return;
  miniMapPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  event.preventDefault();

  if (miniMapPointers.size === 1 && state.miniMapPanPointerId === event.pointerId) {
    const totalDx = event.clientX - state.miniMapPanStartX;
    const totalDy = event.clientY - state.miniMapPanStartY;
    const dx = event.clientX - state.miniMapPanLastX;
    const dy = event.clientY - state.miniMapPanLastY;
    const movedEnough = Math.hypot(totalDx, totalDy) >= MINI_MAP_PAN_THRESHOLD_PX;

    if (movedEnough) {
      const rect = miniMapEl.getBoundingClientRect();
      state.miniMapPanX -= (dx / rect.width) * miniMapViewport.halfWidth * 2;
      state.miniMapPanZ -= (dy / rect.height) * miniMapViewport.halfHeight * 2;
      clampMiniMapPan();
      state.miniMapPanMoved = true;
      state.miniMapGestureActive = true;
      miniMapEl.classList.add('is-panning');
    }

    state.miniMapPanLastX = event.clientX;
    state.miniMapPanLastY = event.clientY;
    return;
  }

  if (miniMapPointers.size < 2) return;
  const points = Array.from(miniMapPointers.values());
  const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
  if (state.miniMapPointerDistance > 0) {
    setMiniMapZoom(state.miniMapZoom * (distance / state.miniMapPointerDistance));
    state.miniMapGestureActive = true;
  }
  state.miniMapPointerDistance = distance;
});
function releaseMiniMapPointer(event) {
  miniMapPointers.delete(event.pointerId);
  if (miniMapPointers.size < 2) {
    state.miniMapPointerDistance = 0;
  }
  if (state.miniMapPanPointerId === event.pointerId) {
    state.miniMapPanPointerId = null;
    miniMapEl.classList.remove('is-panning');
  }
}
miniMapEl.addEventListener('pointerup', releaseMiniMapPointer);
miniMapEl.addEventListener('pointercancel', releaseMiniMapPointer);
miniMapEl.addEventListener('lostpointercapture', releaseMiniMapPointer);
miniMapCloseEl?.addEventListener('click', (event) => {
  event.stopPropagation();
  setMiniMapExpanded(false);
});
miniMapEl.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  if (state.miniMapExpanded) {
    setMiniMapExpanded(false);
  }
});

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && state.miniMapExpanded && isDrivingKeyEvent(event)) {
    setMiniMapExpanded(false);
  }
});

document.getElementById('viewBtn').addEventListener('click', toggleView);
document.getElementById('resetBtn').addEventListener('click', resetCar);
document.getElementById('rewindBtn').addEventListener('click', rewindCar);
setSpawnBtnEl.addEventListener('click', () => {
  const pose = { x: car.position.x, z: car.position.z, heading: state.heading };
  if (state.courseStartPose) state.courseStartPose = pose;
  else state.startPose = pose;
  saveSettings();
});
copyMapJsonBtnEl?.addEventListener('click', handleCopyMapJson);
uiToggleEl.addEventListener('click', () => {
  setUiCollapsed(!state.uiCollapsed);
});

quickViewButtons.forEach((button) => {
  button.addEventListener('click', () => {
    const targetView = button.dataset.viewTarget;
    if (targetView) setView(targetView);
  });
});

function updateMapWidth(widthMeters) {
  const clampedWidth = THREE.MathUtils.clamp(widthMeters, MAP_WIDTH_MIN, MAP_WIDTH_MAX);
  state.mapResizeSnapUntil = performance.now() + 120;
  syncMapControls(clampedWidth);
  updateGroundGeometry(clampedWidth);
  saveSettings();
}

function formatHeadingValue(headingRadians) {
  const normalizedRadians = THREE.MathUtils.euclideanModulo(headingRadians, Math.PI * 2);
  const degrees = THREE.MathUtils.radToDeg(normalizedRadians);
  return `${degrees.toFixed(1)}° / ${normalizedRadians.toFixed(6)} rad`;
}

function buildCurrentMapConfigJson() {
  const normalizedHeading = THREE.MathUtils.euclideanModulo(state.heading, Math.PI * 2);
  return JSON.stringify({
    image: state.currentMapImage || '',
    mapWidth: Math.round(groundSize.width),
    maxSpeed: Number(state.maxSpeed.toFixed(2)),
    startPose: {
      x: Number(car.position.x.toFixed(1)),
      z: Number(car.position.z.toFixed(1)),
      heading: Number(normalizedHeading.toFixed(6)),
    },
  }, null, 2);
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (error) {
      console.warn('navigator.clipboard.writeText failed, falling back to execCommand:', error);
    }
  }

  const helper = document.createElement('textarea');
  helper.value = text;
  helper.setAttribute('readonly', '');
  helper.style.position = 'fixed';
  helper.style.opacity = '0';
  helper.style.pointerEvents = 'none';
  document.body.append(helper);
  helper.select();
  helper.setSelectionRange(0, helper.value.length);
  const copied = document.execCommand('copy');
  helper.remove();

  if (!copied) {
    throw new Error('Clipboard copy failed');
  }
}

let copyMapJsonResetTimer = null;

async function handleCopyMapJson() {
  if (!copyMapJsonBtnEl) return;
  const defaultLabel = t('controls.copyMapJson');

  try {
    await copyTextToClipboard(buildCurrentMapConfigJson());
    copyMapJsonBtnEl.textContent = t('controls.copyMapJsonDone');
  } catch (error) {
    console.warn('Failed to copy map JSON:', error);
    copyMapJsonBtnEl.textContent = t('controls.copyMapJsonFailed');
  }

  if (copyMapJsonResetTimer) {
    window.clearTimeout(copyMapJsonResetTimer);
  }
  copyMapJsonResetTimer = window.setTimeout(() => {
    copyMapJsonBtnEl.textContent = defaultLabel;
  }, 1600);
}

mapScaleEl.addEventListener('input', () => {
  updateMapWidth(Number(mapScaleEl.value));
});

mapWidthEl.addEventListener('input', () => {
  const widthMeters = Number(mapWidthEl.value);
  if (!Number.isFinite(widthMeters)) return;
  updateMapWidth(widthMeters);
});

mapWidthEl.addEventListener('change', () => {
  const widthMeters = Number(mapWidthEl.value);
  if (!Number.isFinite(widthMeters)) {
    syncMapControls(groundSize.width);
    return;
  }
  updateMapWidth(widthMeters);
});

maxSpeedEl.addEventListener('input', () => {
  state.maxSpeed = Number(maxSpeedEl.value);
  syncMaxSpeedControl(state.maxSpeed);
  saveSettings();
});

masterVolumeEl?.addEventListener('input', () => {
  state.masterVolume = Number(masterVolumeEl.value) / 100;
  syncVolumeControl(state.masterVolume);
  saveSettings();
});

steeringSensitivityEl.addEventListener('input', () => {
  state.steeringSensitivity = Number(steeringSensitivityEl.value) / 100;
  syncSteeringSensitivityControl(state.steeringSensitivity);
  saveSettings();
});

accelCurveEl.addEventListener('input', () => {
  state.accelCurve = Number(accelCurveEl.value) / 100;
  syncAccelCurveControl(state.accelCurve);
  saveSettings();
});

autoCenterSteeringEl.addEventListener('change', () => {
  state.autoCenterSteering = autoCenterSteeringEl.checked;
  saveSettings();
});

mobileLinearThrottleToggleEl?.addEventListener('change', () => {
  syncMobileLinearThrottleControl(mobileLinearThrottleToggleEl.checked);
  saveSettings();
});

mobileLinearThrottleInvertToggleEl?.addEventListener('change', () => {
  syncMobileLinearThrottleInvertControl(mobileLinearThrottleInvertToggleEl.checked);
  saveSettings();
});


vehicleTypeEl.addEventListener('change', () => {
  setVehicleType(vehicleTypeEl.value);
});

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load map image: ${src}`));
    img.src = src;
  });
}

async function fetchBlobWithProgress(src) {
  const response = await fetch(src);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${src}: ${response.status}`);
  }

  const contentLength = Number(response.headers.get('content-length'));
  if (!response.body || !Number.isFinite(contentLength) || contentLength <= 0) {
    updateLoadingStatus(t('loading.unknownSize'), 0.35);
    return response.blob();
  }

  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    updateLoadingStatus(`${t('loading.downloading')} ${formatPercent(received / contentLength)}`, received / contentLength * 0.72);
  }

  return new Blob(chunks, { type: response.headers.get('content-type') || 'application/octet-stream' });
}

async function resolveMapImageSource(src, onCleanup) {
  if (src.startsWith('data:') || src.startsWith('blob:')) return src;
  const blob = await fetchBlobWithProgress(src);
  const objectUrl = URL.createObjectURL(blob);
  onCleanup.push(() => URL.revokeObjectURL(objectUrl));
  return objectUrl;
}

// `tiles` is set when `src` is only the overview of a map cut into tiles.
async function applyMapSource(src, shouldReset = true, tiles = null) {
  const cleanup = [];
  showLoading(t('loading.prepare'), 0.02);

  try {
    const imageSrc = await resolveMapImageSource(src, cleanup);
    updateLoadingStatus(t('loading.decoding'), 0.82);
    const img = await loadImageElement(imageSrc);
    const requestedWidth = Number.isFinite(Number(mapWidthEl.value))
      ? THREE.MathUtils.clamp(Number(mapWidthEl.value), MAP_WIDTH_MIN, MAP_WIDTH_MAX)
      : groundSize.width;
    const heightMeters = requestedWidth * (tiles ? tiles.height / tiles.width : img.height / img.width);
    const texture = new THREE.Texture(img);

    updateLoadingStatus(t('loading.applying'), 0.94);
    texture.needsUpdate = true;
    courseMode?.onMapChanged(state.selectedMapId);
    groundTiles.clear();
    applyGroundTexture(texture, requestedWidth, heightMeters);
    if (tiles) groundTiles.setSource(new URL('./', src), tiles);
    updateLoadingStatus(t('loading.ready'), 1);

    if (shouldReset) {
      resetCar();
    } else {
      placeCarAtStart();
      if (state.view !== 'orbit') {
        const pose = getViewPose(state.view);
        camera.position.copy(pose.position);
        camera.lookAt(pose.lookTarget);
      }
    }
    saveSettings();
    return true;
  } catch (error) {
    console.error('Map image load failed:', error);
    return false;
  } finally {
    cleanup.forEach((release) => release());
    hideLoading();
  }
}

// Built-in maps are 8192 px wide: about 200 MB of GPU memory with mipmaps, and more
// than many phone GPUs accept as one texture. Those devices get the 4096 px copy
// that generate-map-assets writes next to each map as <name>.4096.webp.
const PREFER_LITE_MAPS = isTouchPerf || renderer.capabilities.maxTextureSize < 8192;

function getLiteMapImageName(imageName) {
  return /\.webp$/i.test(imageName) ? imageName.replace(/\.webp$/i, '.4096.webp') : null;
}

// How much of the map is kept at full resolution: metres around the point of interest,
// and a cap on tiles (about 6 MB of GPU memory each).
function updateGroundTiles() {
  const isLow = state.renderQuality === 'low';
  const limit = isTouchPerf ? (isLow ? 4 : 9) : (isLow ? 9 : 20);
  if (courseMode.editor.isOpen) {
    const { x, z, radius, scale } = courseMode.editor.focus;
    // Zoomed out, the overview already has a texel for every pixel.
    const isOverviewEnough = scale * renderer.getPixelRatio() < activeGroundTexture?.image?.width / groundSize.width * 1.1;
    groundTiles.update(x, z, isOverviewEnough ? 0 : radius, limit);
    return;
  }
  // Look a little way ahead, where the road is seen at its sharpest.
  if (state.miniMapExpanded) {
    const { centerX, centerZ, halfWidth, halfHeight } = miniMapViewport;
    const pixelsPerMetre = miniMapEl.clientWidth / (halfWidth * 2);
    const isOverviewEnough = pixelsPerMetre * renderer.getPixelRatio() < activeGroundTexture?.image?.width / groundSize.width * 1.1;
    groundTiles.update(centerX, centerZ, isOverviewEnough ? 0 : Math.hypot(halfWidth, halfHeight), limit);
    return;
  }
  const isFree = state.view === 'orbit';
  if (isFree) {
    // Detail where the camera is looking, over a wider area the farther away it is.
    const distance = camera.position.distanceTo(controls.target);
    groundTiles.update(controls.target.x, controls.target.z, Math.min(isTouchPerf ? 70 : 160, 40 + distance), limit);
    return;
  }
  const ahead = 18;
  groundTiles.update(
    car.position.x + Math.sin(state.heading) * ahead,
    car.position.z + Math.cos(state.heading) * ahead,
    isTouchPerf ? 55 : 120,
    limit
  );
}

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status}`);
  }
  return response.json();
}

async function loadMapCatalog() {
  const catalogUrl = new URL('index.json', MAPS_BASE_URL);
  const catalog = await fetchJson(catalogUrl);
  availableMaps = Array.isArray(catalog.maps) ? catalog.maps : [];
  populateMapPresetOptions();

  if (!availableMaps.length) {
    throw new Error('No maps declared in maps/index.json');
  }

  state.selectedMapId = currentMapId(state.selectedMapId);
  const isSavedCustomMap = state.selectedMapId === 'custom' && state.mapImageDataUrl;
  if (!isSavedCustomMap && !availableMaps.includes(state.selectedMapId)) {
    state.selectedMapId = availableMaps[0];
  }
}

// `trigger` says who asked for the map: the choice on arrival (start), the menu, a course,
// a link, a page reload, or nobody (auto).
async function loadBuiltInMap(mapId, shouldReset = true, trigger = 'menu') {
  flushPlaytimeAnalytics('map_change');
  const resolvedMapId = availableMaps.includes(mapId) ? mapId : availableMaps[0];
  const configUrl = new URL(`${resolvedMapId}.json`, MAPS_BASE_URL);
  const mapConfig = await fetchJson(configUrl);

  state.selectedMapId = resolvedMapId;
  state.mapImageDataUrl = null;
  state.currentMapImage = typeof mapConfig.image === 'string' ? mapConfig.image : '';
  state.startPose = sanitizeStartPose(mapConfig.startPose);
  state.maxSpeed = THREE.MathUtils.clamp(
    Number.isFinite(mapConfig.maxSpeed) ? mapConfig.maxSpeed : state.maxSpeed,
    Number(maxSpeedEl.min) || MIN_DRIVE_SPEED,
    Number(maxSpeedEl.max) || 40
  );
  syncMapPresetControl(resolvedMapId);
  syncMapControls(mapConfig.mapWidth ?? groundSize.width);
  syncMaxSpeedControl(state.maxSpeed);
  syncPlaytimeMapContext();
  trackAnalyticsEvent('select_map', {
    map_id: resolvedMapId,
    map_label: state.currentMapImage || resolvedMapId,
    map_source: 'built_in',
    map_trigger: trigger,
  });

  if (mapConfig.tiles) {
    const overviewUrl = new URL(`tiles/${encodeURIComponent(resolvedMapId)}/overview.webp`, MAPS_BASE_URL);
    if (await applyMapSource(overviewUrl.href, shouldReset, mapConfig.tiles)) {
      saveSettings();
      return;
    }
  }
  // Maps that have not been cut into tiles yet, or whose tiles are unreachable.
  const liteImageName = PREFER_LITE_MAPS ? getLiteMapImageName(state.currentMapImage) : null;
  const loadedLite = liteImageName !== null
    && await applyMapSource(new URL(liteImageName, MAPS_BASE_URL).href, shouldReset);
  // A map without a small copy still loads; it just costs the full download.
  if (!loadedLite) await applyMapSource(new URL(mapConfig.image, MAPS_BASE_URL).href, shouldReset);
  saveSettings();
}

function handleMapUpload(file) {
  flushPlaytimeAnalytics('map_change');
  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result !== 'string') return;
    state.selectedMapId = 'custom';
    state.mapImageDataUrl = reader.result;
    state.currentMapImage = file.name || 'custom-map';
    syncPlaytimeMapContext();
    syncMapPresetControl('custom');
    trackAnalyticsEvent('select_map', {
      map_id: 'custom',
      map_label: 'custom-map',
      map_source: 'custom',
      map_trigger: 'menu',
    });
    applyMapSource(reader.result);
  };
  reader.readAsDataURL(file);
}

document.getElementById('mapInput').addEventListener('change', (event) => {
  const file = event.target.files?.[0];
  if (file) handleMapUpload(file);
});
// Backing out of the file dialog on arrival leaves no map at all: ask again.
document.getElementById('mapInput').addEventListener('cancel', () => {
  if (!playtimeAnalytics.currentMapId) void startWithChosenMap();
});

mapPresetEl?.addEventListener('change', () => {
  const selected = mapPresetEl.value;
  if (selected === 'custom') {
    if (state.mapImageDataUrl) {
      state.selectedMapId = 'custom';
      syncPlaytimeMapContext();
      trackAnalyticsEvent('select_map', {
        map_id: 'custom',
        map_label: 'custom-map',
        map_source: 'custom',
        map_trigger: 'menu',
      });
      applyMapSource(state.mapImageDataUrl);
    } else {
      syncMapPresetControl(state.selectedMapId);
      document.getElementById('mapInput').click();
    }
    return;
  }

  void loadBuiltInMap(selected);
});

let shadowMapDirty = true;
function applyQualitySettings() {
  const quality = state.renderQuality;
  const isAuto = quality === 'auto';
  // Auto starts from the resolution this kind of device gets by default, then adapts.
  const devicePixelRatio = isAuto && isTouchPerf ? Math.min(window.devicePixelRatio, 1.25) : window.devicePixelRatio;
  applyRenderQuality(renderer, quality, devicePixelRatio, isAuto ? adaptiveScaler.scale : 1);
  scenery.setQuality(quality);

  const shadowSize = Math.min(getQualityTier(quality).shadowMap, isTouchPerf ? 1024 : 2048, renderer.capabilities.maxTextureSize);
  if (sun.shadow.mapSize.x !== shadowSize) {
    sun.shadow.mapSize.setScalar(shadowSize);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    shadowMapDirty = true;
  }
}

const renderQualityEl = document.getElementById('renderQuality');
renderQualityEl.value = state.renderQuality;
createSegments(renderQualityEl);
createSegments(vehicleTypeEl);
createMapPicker(mapPresetEl, { label: getMapLabel, large: true });
mapPresetEl.addEventListener('repick', () => document.getElementById('mapInput').click());
applyQualitySettings();
renderQualityEl.addEventListener('change', () => {
  state.renderQuality = renderQualityEl.value;
  adaptiveScaler.reset();
  applyQualitySettings();
  saveSettings();
});

// Only lit at night: every spotlight costs each lit pixel, and by day it would not show.
const headlights = [-0.62, 0.62].map((x) => {
  const light = new THREE.SpotLight(0xfff0d4, 0, 60, 0.5, 0.75, 1.15);
  light.position.set(x, 0.78, 1.9);
  light.target.position.set(x * 2.2, -0.6, 16);
  light.visible = false;
  car.add(light, light.target);
  return light;
});

function updateEnvironmentIntensity() {
  scene.environmentIntensity = ENVIRONMENT_INTENSITY * DAYLIGHT[state.timeOfDay].environment;
}

function setAmbient({ ambient: [skyColor, groundColor, intensity] }) {
  hemiLight.color.set(skyColor);
  hemiLight.groundColor.set(groundColor);
  hemiLight.intensity = intensity;
}

// Seen from above the map is a map: always lit well enough to read, without tree tops.
function renderOverview(render) {
  const isDark = state.timeOfDay !== 'day';
  scenery.setOverview(true);
  if (isDark) setAmbient(DAYLIGHT.day);
  render();
  if (isDark) setAmbient(DAYLIGHT[state.timeOfDay]);
  scenery.setOverview(false);
}

function applyTimeOfDay() {
  const preset = DAYLIGHT[state.timeOfDay];
  SUN_OFFSET.fromArray(preset.sun);
  sun.color.set(preset.sunColor);
  sun.intensity = preset.sunIntensity;
  setAmbient(preset);
  scenery.setNight(state.timeOfDay === 'night');
  scene.fog.color.set(preset.sky.horizon);
  scene.background.set(preset.sky.horizon);
  sky.setPreset(preset);
  headlights.forEach((light) => {
    light.visible = preset.headlights;
    light.intensity = preset.headlights ? 300 : 0;
  });
  try {
    // Image-based light for the vehicle's paint, chrome and glass. The ground is Lambert
    // and ignores it, so the map keeps the brightness the lights give it.
    scene.environment = sky.bakeEnvironment(renderer);
  } catch (error) {
    console.warn('Sky environment bake failed; continuing without reflections:', error);
  }
  updateEnvironmentIntensity();
  shadowMapDirty = true;
}

const timeOfDayEl = document.getElementById('timeOfDay');
timeOfDayEl.value = state.timeOfDay;
createSegments(timeOfDayEl);
applyTimeOfDay();
timeOfDayEl.addEventListener('change', () => {
  state.timeOfDay = timeOfDayEl.value;
  applyTimeOfDay();
  saveSettings();
});
const hapticTestEl = document.getElementById('hapticTest');
hapticTestEl.disabled = !haptics.supported || !state.hapticEnabled;
hapticTestEl.addEventListener('click', () => {
  const accepted = haptics.test();
  document.getElementById('hapticHelp').textContent = t(accepted ? 'controls.hapticTestSent' : 'controls.hapticBlocked');
});
const hapticEnabledEl = document.getElementById('hapticEnabled');
hapticEnabledEl.checked = state.hapticEnabled;
haptics.setMode(state.hapticEnabled ? 'road' : 'off');
hapticEnabledEl.disabled = !haptics.supported;
document.getElementById('hapticHelp').textContent = t(haptics.supported ? 'controls.hapticHelp' : 'controls.hapticUnavailable');
hapticEnabledEl.addEventListener('change', () => {
  state.hapticEnabled = hapticEnabledEl.checked;
  haptics.setMode(state.hapticEnabled ? 'road' : 'off');
  hapticTestEl.disabled = !haptics.supported || !state.hapticEnabled;
  document.getElementById('hapticHelp').textContent = t('controls.hapticHelp');
  saveSettings();
});
bindMobileControls();
updateOrientationUi();
refreshMobileShellState();
void tryLockLandscapeOrientation();
registerServiceWorker();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  adaptiveScaler.settle(2);
  steerZoneMeasuredAt = -Infinity;
  refreshMobileShellState();
});

window.addEventListener('orientationchange', refreshMobileShellState);

setAudioStatus(
  drivingAudio.supported ? 'pending' : 'error',
  drivingAudio.supported ? t('audio.pending') : t('audio.unavailable')
);
syncMaxSpeedControl(persistedSettings?.maxSpeed ?? state.maxSpeed);
syncVolumeControl(state.masterVolume);
syncSteeringSensitivityControl(state.steeringSensitivity);
syncAccelCurveControl(state.accelCurve);
syncAutoCenterControl(state.autoCenterSteering);
syncMobileLinearThrottleControl(state.mobileLinearThrottleEnabled);
syncMobileLinearThrottleInvertControl(state.mobileLinearThrottleInvert);
syncVehicleTypeControl(state.vehicleType);
state.maxSpeed = Number(maxSpeedEl.value);

courseMode = createCourseMode(THREE, mergeGeometries, {
  scene,
  hudParent: uiEl,
  menuParent: document.getElementById('courseEntry'),
  quickParent: document.getElementById('collapsedQuickActions'),
  getMap: () => ({
    id: state.selectedMapId,
    label: getMapLabel(state.selectedMapId),
    width: groundSize.width,
    height: groundSize.height,
    isBuiltIn: availableMaps.includes(state.selectedMapId),
  }),
  mapIds: () => availableMaps,
  mapLabel: getMapLabel,
  thumbnailUrl: (mapId) => new URL(`${encodeURIComponent(mapId)}.thumb.webp`, MAPS_BASE_URL).href,
  loadMap: (mapId) => (availableMaps.includes(mapId) ? loadBuiltInMap(mapId, true, 'course') : Promise.resolve()),
  getVehicle: () => ({ x: car.position.x, z: car.position.z, heading: state.heading, speed: state.speed, type: state.vehicleType }),
  setVehicle(pose, speed) {
    car.position.set(pose.x, car.position.y, pose.z);
    state.heading = pose.heading;
    car.rotation.y = pose.heading;
    state.speed = speed;
    state.throttleInput = 0;
  },
  setGround(ground) { Object.assign(state.groundTarget, ground); },
  setCeiling(height) { state.ceiling = height; },
  onBell: (isHigh, loudness) => drivingAudio.bell(isHigh, loudness),
  setStartPose(pose) {
    state.courseStartPose = pose;
    updateSunShadowBounds();
    shadowMapDirty = true;
  },
  resetVehicle: resetCar,
  pause: () => {
    state.speed = 0;
    if (state.miniMapExpanded) setMiniMapExpanded(false);
    document.dispatchEvent(new Event('drivingpause'));
  },
  closeMenu: () => setUiCollapsed(true),
  onBump: () => {
    triggerMobileVibration([40, 30, 60], 4);
    playIndicatorClick(true);
  },
  copyText: copyTextToClipboard,
  track: trackAnalyticsEvent,
});

resetCar();
setView('follow');
setVehicleType(state.vehicleType);
setUiCollapsed(isMobileLikeDevice() ? true : Boolean(persistedSettings?.uiCollapsed));
beginPlaytimeTracking();
startPlaytimeHeartbeat();

function openSavedCustomMap() {
  state.selectedMapId = 'custom';
  syncPlaytimeMapContext();
  syncMapPresetControl('custom');
  return applyMapSource(state.mapImageDataUrl, false);
}

// Opening some map unasked made the first one in the list look like the most popular,
// so visitors who did not come for a particular map say which one they want.
async function startWithChosenMap() {
  syncMapPresetControl('');
  const mapId = await askForMap({ ids: availableMaps, label: getMapLabel });
  if (mapId !== 'custom') await loadBuiltInMap(mapId ?? availableMaps[0], false, mapId ? 'start' : 'auto');
  else if (state.mapImageDataUrl) await openSavedCustomMap();
  else document.getElementById('mapInput').click();
  showFirstRunHintOnce();
}

// Reloading the page, which phones also do by themselves, goes on with the same map.
function isContinuing() {
  if (performance.getEntriesByType('navigation')[0]?.type !== 'reload') return false;
  return state.selectedMapId === 'custom' ? Boolean(state.mapImageDataUrl) : wasPicked(state.selectedMapId);
}

async function initializeMaps() {
  try {
    await loadMapCatalog();
    const sharedId = new URLSearchParams(window.location.search).get('course');
    const shared = sharedId ? await courseMode.fetchShared(sharedId) : null;
    if (shared && availableMaps.includes(shared.course.mapId)) {
      await loadBuiltInMap(shared.course.mapId, false, 'link');
      await courseMode.driveShared(shared);
      return;
    }
    // Course links on the page use ?map=<name> to open a specific built-in map.
    const requestedMapId = currentMapId(new URLSearchParams(window.location.search).get('map'));
    const isLinked = requestedMapId !== null && availableMaps.includes(requestedMapId);
    if (isLinked) {
      state.selectedMapId = requestedMapId;
    }
    const requestedVehicle = new URLSearchParams(window.location.search).get('vehicle');
    if (requestedVehicle === 'sedan' || requestedVehicle === 'motorcycle') setVehicleType(requestedVehicle);
    if (!isLinked && !isContinuing()) {
      await startWithChosenMap();
      return;
    }
    if (state.selectedMapId === 'custom') {
      await openSavedCustomMap();
      showFirstRunHintOnce();
      return;
    }
    await loadBuiltInMap(state.selectedMapId, false, isLinked ? 'link' : 'reload');
    // The course pages link straight to the notes about their test center.
    if (new URLSearchParams(window.location.search).has('reports')) courseMode.openReports({ mapId: state.selectedMapId });
    showFirstRunHintOnce();
  } catch (error) {
    console.error('Map initialization failed:', error);
    createDefaultGround();
    syncMapControls(groundSize.width);
    showFirstRunHintOnce();
  }
}

// The sun follows the vehicle, so the shadow map only goes stale when a caster
// moves relative to it. Parked, the whole shadow pass is skipped.
const shadowPose = { x: NaN, z: NaN, heading: NaN, steer: NaN, lean: NaN, mode: '' };
function shadowCastersMoved() {
  const mode = state.vehicleType + state.view;
  const lean = motorcycleRoot.rotation.z + state.bodyRoll * 7 + state.bodyPitch * 13 + state.ground.y * 3 + state.ground.pitch * 17;
  if (
    !shadowMapDirty
    && shadowPose.x === car.position.x && shadowPose.z === car.position.z
    && shadowPose.heading === state.heading && shadowPose.steer === state.steer
    && shadowPose.lean === lean && shadowPose.mode === mode
  ) return false;
  shadowPose.x = car.position.x; shadowPose.z = car.position.z;
  shadowPose.heading = state.heading; shadowPose.steer = state.steer;
  shadowPose.lean = lean; shadowPose.mode = mode;
  shadowMapDirty = false;
  return true;
}

let lastPausedRender = 0;
let lastFrameAt = 0;
let frameIndex = 0;
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const elapsed = clock.getDelta();
  if (document.hidden) return;
  const now = performance.now();
  const paused = isTouchPerf && !courseMode.editor.isOpen && (!state.uiCollapsed || state.miniMapExpanded || document.body.classList.contains('mobile-portrait'));
  // Dragging the big map has to keep up with the finger even though driving is paused.
  if (paused && !state.miniMapExpanded && now - lastPausedRender < 100) return;
  lastPausedRender = now;
  if (state.renderQuality === 'auto' && !paused && adaptiveScaler.sample(now - lastFrameAt) !== null) {
    applyQualitySettings();
  }
  lastFrameAt = now;
  frameIndex += 1;
  updateGroundTiles();
  if (courseMode.editor.isOpen) {
    courseMode.editor.frame();
    car.visible = false;
    renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
    renderer.setScissorTest(false);
    renderOverview(() => renderer.render(scene, courseMode.editor.camera));
    car.visible = true;
    return;
  }
  const dt = paused ? 0 : Math.min(elapsed, 0.05);
  const poseBefore = { x: car.position.x, z: car.position.z, heading: state.heading };
  updateCar(dt);
  driveMeter.step(state.speed, dt);
  if (courseMode.step(dt, poseBefore)) shadowMapDirty = true;
  applyGround(dt);
  if (dt > 0) {
    const isMoving = Math.hypot(car.position.x - poseBefore.x, car.position.z - poseBefore.z) > 0.05 * dt;
    rewind.record(dt, isMoving, () => ({
      x: car.position.x, z: car.position.z, heading: state.heading,
      steeringWheelAngle: state.steeringWheelAngle, course: courseMode.snapshot(),
    }));
  }
  updateTurnSignal(dt);
  updateEngineAudio();
  if (!paused && isTouchPerf && document.hasFocus()) haptics.road(state.speed);
  updateSpeedEffects();
  updateCamera(dt);
  sky.setTime(now / 1000);
  scenery.update(camera.position.x, camera.position.z, scene.fog.far);

  sun.position.copy(car.position).add(SUN_OFFSET);
  sun.target.position.copy(car.position);
  // The light follows the car, so its map and transform must advance together.
  if (shadowCastersMoved()) renderer.shadowMap.needsUpdate = true;
  if (state.miniMapExpanded) {
    renderExpandedMap();
    return;
  }
  renderMirrors();
  renderRearViewMirrors();
  renderMiniMap();
  renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
  renderer.setScissorTest(false);
  renderer.render(scene, camera);
}

void initializeMaps();
animate();
