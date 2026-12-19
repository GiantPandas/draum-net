// Room and session logic: who is in the room, how messages are routed, what the authority broadcasts.
// The authority side (AuthorityRoom) lives in whichever tab hosts; the client side (RoomSession) in
// every joiner. Game rules never live here — only membership, routing and encoding (AGENTS.md).
import { decode, encode, ticket } from './protocol.js';

// Abuse bounds (ported from friendslop's checklist): generous enough for legit play, small enough
// that floods cost little. Inputs are deduplicated by seq with a bounded lookahead.
const MSG_RATE_CAP = 160; // per second per connection
const MSG_RATE_WINDOW = 1000;
const INPUT_LOOKAHEAD = 240;
const SEND_GATE_BYTES = 128 * 1024; // skip sends to a channel falling behind
const RESERVE_MS = 30_000;          // a disconnected seat stays reclaimable for 30 s (friendslop)
const LIVENESS_TIMEOUT_MS = 5_000;  // ≈5 missed 1 Hz pings — generous for lag hitches (BUG-010)
const LIVENESS_SWEEP_MS = 1_000;

/**
 * The authority's view of the room: one member per connection, names from the first `hello`,
 * inputs routed by member id, leaves announced. Disconnected seats are reserved briefly so a
 * rejoining player can reclaim their old id with the token issued in their welcome.
 * Liveness (BUG-010): a tab that closes/sleeps/crashes never fires conn `close`, so every
 * decoded message stamps `lastHeardAt` and a sweep removes members silent past the window —
 * through the same departure path conn-close uses.
 */
export class AuthorityRoom {
  constructor(peer, {
    onMessage, onPeerJoin, onPeerLeave,
    livenessTimeoutMs = LIVENESS_TIMEOUT_MS, livenessSweepMs = LIVENESS_SWEEP_MS,
  } = {}) {
    this.onMessage = onMessage;
    this.onPeerJoin = onPeerJoin;
    this.onPeerLeave = onPeerLeave;
    this.livenessTimeoutMs = livenessTimeoutMs;
    this.members = new Map(); // member id -> { id, name, peerId, conn, token, lastInput, lastSeq, lastInputAt, lastHeardAt, rateN, rateT }
    this.reserved = new Map(); // member id -> { token, expires } — reclaimed seats
    this.nextId = 1;
    this._livenessTimer = setInterval(() => this._sweepLiveness(), livenessSweepMs);
    // node-side safety: an unref'd sweep never holds a test process open (browser timers lack unref)
    if (typeof this._livenessTimer?.unref === 'function') this._livenessTimer.unref();
    peer.on('connection', (conn) => this._accept(conn));
  }

  _accept(conn) {
    const entry = {
      id: this.nextId++, name: null, peerId: conn.peer, conn, token: null,
      lastInput: null, lastSeq: -1, lastInputAt: 0, lastHeardAt: Date.now(), rateN: 0, rateT: Date.now(),
    };
    const attach = () => {
      this.members.set(entry.id, entry);
      conn.on('data', (raw) => {
        // message rate cap: drop the excess instead of closing — hiccups must not end sessions
        const now = Date.now();
        if (now - entry.rateT >= MSG_RATE_WINDOW) {
          entry.rateT = now;
          entry.rateN = 0;
        }
        if (++entry.rateN > MSG_RATE_CAP) return;
        const msg = decode(raw);
        if (!msg) return;
        entry.lastHeardAt = now; // any valid message proves the tab is alive (BUG-010)
        if (msg.t === 'ping') {
          // RTT telemetry: echo the client's timestamp; the session measures the round trip
          this._send(entry, encode({ t: 'pong', time: msg.time }));
          return;
        }
        if (msg.t === 'hello' && !entry.name) {
          // the first message names the player; everything after routes to the game.
          // A live token reclaims its reserved seat — same member id, like friendslop's reconnect.
          // Tokens are 128-bit random over an already broker-authenticated channel: guessing is
          // infeasible under the rate cap, so a plain compare is safe here.
          const resumed = this._takeSlot(msg.token);
          if (resumed !== null) {
            this.members.delete(entry.id);
            entry.id = resumed;
            this.members.set(entry.id, entry);
          }
          entry.name = String(msg.name ?? 'Guest').slice(0, 24) || 'Guest';
          // fresh secret per connection: the token that guarded the old seat dies with it
          entry.token = ticket();
          this.onPeerJoin?.(entry, { resumed: resumed !== null });
          return;
        }
        if (msg.t === 'input') {
          const seq = msg.seq;
          if (typeof seq === 'number') {
            if (!Number.isFinite(seq) || seq <= entry.lastSeq) return; // stale or duplicate
            if (seq > entry.lastSeq + INPUT_LOOKAHEAD) return;         // bounded lookahead only
            entry.lastSeq = seq;
          }
          entry.lastInput = msg;
          entry.lastInputAt = Date.now();
          return;
        }
        this.onMessage?.(entry.id, msg);
      });
      conn.on('close', () => this._removeMember(entry));
      conn.on('error', () => {});
    };
    if (conn.open) attach();
    else conn.once('open', attach);
  }

  /** One departure path for every removal cause (BUG-010): drop the member, reserve the seat
   *  briefly so a refresh/rejoin reclaims it (token issued in welcome), announce the leave.
   *  Idempotent — a conn `close` landing after a liveness reap is a no-op, never a double leave. */
  _removeMember(entry) {
    if (this.members.get(entry.id) !== entry) return;
    this.members.delete(entry.id);
    if (entry.name && entry.token) {
      this.reserved.set(entry.id, { token: entry.token, expires: Date.now() + RESERVE_MS });
    }
    this.onPeerLeave?.(entry.id);
  }

  /** Liveness sweep (BUG-010): members heard from nothing within the window are treated as
   *  disconnected — a closed/slept/crashed tab never fires conn `close`, so without this the
   *  roster lingers forever. Removal rides `_removeMember`, the same path conn-close uses. */
  _sweepLiveness(now = Date.now()) {
    for (const entry of [...this.members.values()]) {
      if (now - entry.lastHeardAt > this.livenessTimeoutMs) {
        this._removeMember(entry);
        // best effort: kill the half-open channel so the zombie cannot keep routing messages
        // (its own `close` handler is then a no-op — `_removeMember` is idempotent)
        try { entry.conn.close?.(); } catch { /* already gone */ }
      }
    }
  }

  /** Consume a reserved seat whose token matches; expires are pruned lazily. Null when no match. */
  _takeSlot(token) {
    const now = Date.now();
    for (const [id, slot] of this.reserved) {
      if (slot.expires <= now) {
        this.reserved.delete(id);
        continue;
      }
      if (typeof token === 'string' && token.length > 0 && slot.token === token) {
        this.reserved.delete(id);
        return id;
      }
    }
    return null;
  }

  get count() {
    return this.members.size;
  }

  /** Member id -> broker peer id: the roster feature plugins need for direct pair connections. */
  peersMap() {
    const out = new Map();
    for (const m of this.members.values()) out.set(m.id, m.peerId);
    return out;
  }

  /** The latest input only if it arrived within maxAgeMs — a stalled tab must not slide on its
   *  last input forever (friendslop expires movement at 250 ms). Null when missing or stale. */
  freshInput(id, maxAgeMs = 250) {
    const entry = this.members.get(id);
    if (!entry?.lastInput) return null;
    return Date.now() - entry.lastInputAt <= maxAgeMs ? entry.lastInput : null;
  }

  _send(member, text) {
    // backpressure: a channel falling behind is skipped, never queued into oblivion
    if (member.conn.open && (member.conn.dataChannel?.bufferedAmount ?? 0) < SEND_GATE_BYTES) {
      member.conn.send(text);
    }
  }

  /** Send one message to every member except `exceptId` (the sender, when echoing). */
  broadcast(msg, exceptId = null) {
    const text = encode(msg);
    for (const member of this.members.values()) {
      if (member.id === exceptId) continue;
      this._send(member, text);
    }
  }

  sendTo(id, msg) {
    const member = this.members.get(id);
    if (member) this._send(member, encode(msg));
  }
}

/**
 * One joiner's session: waits for the authority's `welcome`, then routes everything else.
 * Tracks round-trip time from its own ping loop (the authority answers pongs automatically).
 */
export class RoomSession {
  constructor(conn, { onMessage, onClosed } = {}) {
    this.onMessage = onMessage;
    this.onClosed = onClosed;
    this.conn = conn;
    this.youId = null;
    this.welcome = null;
    this.rtt = null; // ms, updated by the ping loop; null until the first pong
    this._welcomeWaiters = [];
    this._pingTimer = null;
    conn.on('data', (raw) => {
      const msg = decode(raw);
      if (!msg) return;
      if (msg.t === 'welcome') {
        this.youId = msg.youId;
        this.welcome = msg;
        for (const wake of this._welcomeWaiters.splice(0)) wake();
        return;
      }
      if (msg.t === 'pong') {
        // telemetry only — the game never sees pings/pongs
        const t = msg.time;
        if (Number.isFinite(t)) this.rtt = Math.max(0, Date.now() - t);
        return;
      }
      this.onMessage?.(msg);
    });
    conn.on('close', () => {
      this.stopPing();
      this.onClosed?.();
    });
    conn.on('error', () => {});
  }

  /** Resolves when the authority sends its welcome (baseline state + your id). */
  waitWelcome(timeoutMs = 15000) {
    if (this.welcome) return Promise.resolve(this.welcome);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the authority did not answer')), timeoutMs);
      this._welcomeWaiters.push(() => {
        clearTimeout(timer);
        resolve(this.welcome);
      });
    });
  }

  /** Send a ping every second so `rtt` stays fresh; harmless at 1 msg/s under the rate cap. */
  startPing(intervalMs = 1000) {
    if (this._pingTimer) return;
    this._pingTimer = setInterval(() => this.send({ t: 'ping', time: Date.now() }), intervalMs);
  }

  stopPing() {
    if (this._pingTimer) clearInterval(this._pingTimer);
    this._pingTimer = null;
  }

  send(msg) {
    if (this.conn.open) this.conn.send(encode(msg));
  }
}