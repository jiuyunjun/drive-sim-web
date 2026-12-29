// Remembers where the vehicle has been, so that a wrong turn can be taken back.
// Only time spent moving counts: stopping to look for the button uses none of it up.
const INTERVAL = 0.1;

export function createRewind({ seconds = 3, keep = 120 } = {}) {
  let frames = [];
  let time = 0;
  return {
    // Call once per frame; `snapshot` is only asked for when a new one is due.
    record(dt, isMoving, snapshot) {
      if (frames.length && !isMoving) return;
      if (frames.length) time += dt;
      if (frames.length && time - frames.at(-1).time < INTERVAL - 1e-6) return;
      frames.push({ time, value: snapshot() });
      if (time - frames[0].time > keep) frames.shift();
    },
    // The snapshot from `seconds` ago, or the oldest there is. What came after it is
    // forgotten, so calling this again goes back further. Null when nothing is recorded.
    back() {
      if (!frames.length) return null;
      const later = frames.findIndex((frame) => frame.time > time - seconds + 1e-6);
      frames.length = later === -1 ? frames.length : Math.max(later, 1);
      time = frames.at(-1).time;
      return frames.at(-1).value;
    },
    clear() {
      frames = [];
      time = 0;
    },
  };
}
