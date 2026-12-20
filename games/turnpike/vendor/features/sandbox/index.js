// Sandbox plugin — the test-range scaffolding behind rounds3d's proven solo practice mode:
// ?sandbox=1 boot detection, a bounded dt-driven respawn scheduler for dummy/dead members, and
// the diag conventions harnesses read. The *semantics* of dummies (what they do, what grants they
// get) are game rules and stay in the game — this owns the lifecycle plumbing so no game re-derives
// it or re-squashes its bounds.
//
// Usage:
//   const sandbox = attachSandbox(game);
//   if (sandbox.requestedFrom(location.search)) {          // ?sandbox=1 (or &sandbox)
//     sandbox.enter();                                     // diag.active = true, game does its grants
//     // ...in process(dt): for (const id of sandbox.tick(dt)) this._respawnMember(id);
//   }
//   sandbox.mark(id) / sandbox.unmark(id)                  // which members are dummies (bounded set)
//
// The scheduler is pure dt math: schedule(id, seconds), tick(dt) returns the ids whose countdown
// reached zero (and clears them — one respawn per schedule, never a drip). Scheduled sets are
// capped; overflow schedules are dropped and counted, so a runaway loop cannot grow memory.

const MAX_SCHEDULED = 32; // more pending respawns than this means something is already wrong

export function attachSandbox(game, { maxScheduled = MAX_SCHEDULED } = {}) {
  const pending = new Map(); // id -> seconds remaining
  const dummies = new Set(); // member ids flagged as practice dummies (game decides what they do)
  const api = {
    diag: { active: false, scheduled: 0, respawns: 0, dummies: 0, dropped: 0 },

    /** True when the URL asks for the test range (?sandbox=1 / &sandbox / ?sandbox). */
    requestedFrom(search) {
      try {
        const v = new URLSearchParams(search ?? '').get('sandbox');
        return v !== null && v !== '0' && v !== 'false';
      } catch {
        return false;
      }
    },

    enter() {
      api.diag.active = true; // the game's own enter hook (grants, dummy spawns) rides on top of this
    },
    exit() {
      api.diag.active = false;
      pending.clear();
      dummies.clear();
      api.diag.scheduled = 0;
      api.diag.dummies = 0;
    },

    /** Flag a member as a dummy (for diag + the game's own target logic). Bounded like everything. */
    mark(id) {
      if (dummies.size >= maxScheduled) { api.diag.dropped += 1; return false; }
      const fresh = !dummies.has(id);
      dummies.add(id);
      api.diag.dummies = dummies.size;
      return fresh;
    },
    unmark(id) {
      dummies.delete(id);
      api.diag.dummies = dummies.size;
    },

    /** Start (or replace) the countdown for one id — one respawn per schedule. */
    schedule(id, seconds) {
      if (pending.has(id)) pending.set(id, Math.max(0, seconds)); // re-schedule wins, no double-fire
      else if (pending.size >= maxScheduled) { api.diag.dropped += 1; return false; }
      else pending.set(id, Math.max(0, seconds));
      api.diag.scheduled = pending.size;
      return true;
    },
    cancel(id) {
      pending.delete(id);
      api.diag.scheduled = pending.size;
    },

    /** Advance every countdown by dt (seconds); returns the ids due for respawn this frame. */
    tick(dt) {
      const due = [];
      if (!Number.isFinite(dt) || dt <= 0) return due;
      for (const [id, t] of pending) {
        const next = t - dt;
        if (next <= 0) {
          pending.delete(id);
          due.push(id);
          api.diag.respawns += 1;
        } else pending.set(id, next);
      }
      api.diag.scheduled = pending.size;
      return due;
    },

    dispose() {
      pending.clear();
      dummies.clear();
      api.diag.scheduled = 0;
      api.diag.dummies = 0;
    },
  };
  return api;
}