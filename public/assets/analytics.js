// What the usage statistics need beyond what Google Analytics works out by itself.

// Google Analytics counts an iPad as a Mac, because Safari there introduces itself as one.
export function detectPlatform({ userAgent = '', maxTouchPoints = 0 } = {}) {
  if (/iPhone|iPod/.test(userAgent)) return 'ios';
  if (/iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return 'ipados';
  if (/Android/.test(userAgent)) return 'android';
  if (/Windows/.test(userAgent)) return 'windows';
  if (/CrOS/.test(userAgent)) return 'chromeos';
  if (/Macintosh/.test(userAgent)) return 'macos';
  if (/Linux/.test(userAgent)) return 'linux';
  return 'other';
}

// Opening the page loads a map whether or not anybody wants it, so a map only counts as
// used once the vehicle has gone this far on it.
const USED_AFTER_METRES = 5;

export function createDriveMeter(onUsed) {
  let mapId = null;
  let metres = 0;
  let seconds = 0;
  let isUsed = false;
  return {
    step(speed, dt) {
      if (Math.abs(speed) < 0.1) return;
      metres += Math.abs(speed) * dt;
      seconds += dt;
      if (isUsed || metres < USED_AFTER_METRES) return;
      isUsed = true;
      onUsed();
    },
    // Whole seconds spent moving since the last call; the remainder is kept.
    takeSeconds() {
      const whole = Math.floor(seconds);
      seconds -= whole;
      return whole;
    },
    // Loading the same map again, as opening a course on it does, is not a new use.
    startMap(nextMapId) {
      if (nextMapId === mapId) return;
      mapId = nextMapId;
      metres = 0;
      seconds = 0;
      isUsed = false;
    },
  };
}
