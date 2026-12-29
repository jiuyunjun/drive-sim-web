// Standard-layout gamepads: left stick steers, RT / LT are analogue throttle and brake.
const DEADZONE = 0.12;
const REVERSE_BUTTON = 0;
const ACTION_BUTTONS = { 1: 'rewind', 3: 'view', 4: 'signal-left', 5: 'signal-right', 9: 'reset' };

export function createGamepad(device) {
  const held = new Set();
  return {
    // Call once per frame. Null when no usable gamepad is connected.
    poll() {
      const pad = device.getGamepads?.().find((candidate) => candidate?.connected && candidate.mapping === 'standard');
      if (!pad) { held.clear(); return null; }
      const pressed = [];
      for (const [index, action] of Object.entries(ACTION_BUTTONS)) {
        if (!pad.buttons[index]?.pressed) held.delete(index);
        else if (!held.has(index)) { held.add(index); pressed.push(action); }
      }
      const stick = pad.axes[0] ?? 0;
      const travel = Math.max(0, Math.abs(stick) - DEADZONE) / (1 - DEADZONE);
      return {
        // Gentle near the centre, full lock at the edge.
        steer: Math.sign(stick) * travel ** 1.6,
        throttle: pad.buttons[7]?.value ?? 0,
        brake: pad.buttons[6]?.value ?? 0,
        reverse: Boolean(pad.buttons[REVERSE_BUTTON]?.pressed),
        pressed,
      };
    },
  };
}
