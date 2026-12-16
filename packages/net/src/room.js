// Room and session logic: who is in the room, how messages are routed, what the authority broadcasts.
// The authority side (AuthorityRoom) lives in whichever tab hosts; the client side (RoomSession) in
// every joiner. Game rules never live here — only membership, routing and encoding (AGENTS.md).
import { decode, encode } from './protocol.js';

// Abuse bounds (ported from friendslop's checklist): generous enough for legit play, small enough
// that floods cost little. Inputs are deduplicated by seq with a bounded lookahead.
const MSG_RATE_CAP = 160; // per second per connection
const MSG_RATE_WINDOW = 1000;
const INPUT_LOOKAHEAD = 240;
const SEND_GATE_BYTES = 128 * 1024; // skip sends to a channel falling behind

/**
 * The authority's view of the room: one member per connection, names from the first `hello`,
 * inputs routed by member id, leaves announced.
 */
export class AuthorityRoom {
  constructor(peer, { onMessage, onPeerJoin, onPeerLeave } = {}) {
    this.onMessage = onMessage;
    this.onPeerJoin = onPeerJoin;
    this.onPeerLeave = onPeerLeave;
    this.members = new Map(); // member id -> { id, name, peerId, conn, lastInput, lastSeq, rateN, rateT }
    this.nextId = 1;
    peer.on('connection', (conn) => this._accept(conn));
  }

  _accept(conn) {
    const entry = {
      id: this.nextId++, name: null, peerId: conn.peer, conn,
      lastInput: null, lastSeq: -1, lastInputAt: 0, rateN: 0, rateT: Date.now(),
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
        if (msg.t === 'hello' && !entry.name) {
          // the first message names the player; everything after routes to the game
          entry.name = String(msg.name ?? 'Guest').slice(0, 24) || 'Guest';
          this.onPeerJoin?.(entry);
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
      conn.on('close', () => {
        if (this.members.get(entry.id) !== entry) return;
        this.members.delete(entry.id);
        this.onPeerLeave?.(entry.id);
      });
      conn.on('error', () => {});
    };
    if (conn.open) attach();
    else conn.once('open', attach);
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
 */
export class RoomSession {
  constructor(conn, { onMessage, onClosed } = {}) {
    this.onMessage = onMessage;
    this.onClosed = onClosed;
    this.conn = conn;
    this.youId = null;
    this.welcome = null;
    this._welcomeWaiters = [];
    conn.on('data', (raw) => {
      const msg = decode(raw);
      if (!msg) return;
      if (msg.t === 'welcome') {
        this.youId = msg.youId;
        this.welcome = msg;
        for (const wake of this._welcomeWaiters.splice(0)) wake();
        return;
      }
      this.onMessage?.(msg);
    });
    conn.on('close', () => this.onClosed?.());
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

  send(msg) {
    if (this.conn.open) this.conn.send(encode(msg));
  }
}