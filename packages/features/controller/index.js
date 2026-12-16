// Movement controller plugin — the friendslop `motor()` model, ported.
// One function runs identically wherever a game integrates players (the authority here; clients with
// prediction later). Pure math: no DOM, no draum, testable in node:test.
//
// Model (friendslop values, generalized to variable dt):
//   - exponential approach: velocity heads toward the input target at `approach` per second
//     (friendslop: STEP*18 = 0.3 per 60 Hz tick — no separate accel/friction constants)
//   - diagonals are normalized (`length = max(1, hypot)`), so holding two keys is never faster
//   - optional camera-relative input: rotate by `input.yaw` when `yawRelative`
//   - optional gravity + edge-triggered jump (flat arenas set gravity 0 and skip all of it)
export const DEFAULT_TUNING = {
  approach: 18,
  walk: 3.6,
  sprint: 6,
  crouch: 2,
  gravity: 0, // magnitude; friendslop uses 18 to match its Rapier world gravity — keep both in sync if changed
  jumpVy: 6.5,
  yawRelative: false,
};

/** A body record. x/z/y are optional; when present the controller integrates them itself. */
export function createBody(opts = {}) {
  return {
    vx: 0, vz: 0, vy: 0,
    x: opts.x, z: opts.z, y: opts.y ?? 0,
    floor: opts.floor ?? 0,
    grounded: true,
    jumpPrev: false,
  };
}

/**
 * Advance one body by dt seconds. Mutates and returns the body.
 * input: { move:[x,z], yaw?, sprint?, crouch?, jump? } — the caller bounds `move` (protocol.moveVector).
 */
export function stepBody(body, input = {}, dt = 1 / 60, tuning = DEFAULT_TUNING) {
  const speed = input.crouch ? tuning.crouch : input.sprint ? tuning.sprint : tuning.walk;
  let [x, z] = Array.isArray(input.move) ? input.move : [0, 0];
  if (!Number.isFinite(x)) x = 0;
  if (!Number.isFinite(z)) z = 0;
  const len = Math.max(1, Math.hypot(x, z)); // diagonal never faster
  x /= len;
  z /= len;
  if (tuning.yawRelative && Number.isFinite(input.yaw)) {
    const c = Math.cos(input.yaw);
    const s = Math.sin(input.yaw);
    [x, z] = [x * c - z * s, x * s + z * c];
  }

  const k = Math.min(1, dt * tuning.approach); // exponential approach toward the target velocity
  body.vx += (x * speed - body.vx) * k;
  body.vz += (z * speed - body.vz) * k;

  if (tuning.gravity > 0) {
    const jumpPressed = !!input.jump && !body.jumpPrev; // edge trigger, like the friendslop button bit
    body.jumpPrev = !!input.jump;
    if (jumpPressed && body.grounded && !input.crouch) body.vy = tuning.jumpVy;
    body.vy = Math.max(-30, body.vy - tuning.gravity * dt);
    if (typeof body.y === 'number') {
      body.y += body.vy * dt;
      if (body.y <= body.floor) {
        body.y = body.floor;
        body.vy = 0;
        body.grounded = true;
      } else {
        body.grounded = false;
      }
    }
  }

  if (typeof body.x === 'number') body.x += body.vx * dt;
  if (typeof body.z === 'number') body.z += body.vz * dt;
  return body;
}