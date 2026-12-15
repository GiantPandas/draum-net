// Room and session logic: who is in the room, how messages are routed, what the authority broadcasts.
// The authority side (AuthorityRoom) lives in whichever tab hosts; the client side (RoomSession) in
// every joiner. Game rules never live here — only membership, routing and encoding (AGENTS.md).
import { decode, encode } from './protocol.js';

/**
 * The authority's view of the room: one member per connection, names from the first `hello`,
 * inputs routed by member id, leaves announced.
 */
export class AuthorityRoom {
  constructor(peer, { onMessage, onPeerJoin, onPeerLeave } = {}) {
    this.onMessage = onMessage;
    this.onPeerJoin = onPeerJoin;
    this.onPeerLeave = onPeerLeave;
    this.members = new Map(); // member id -> { id, name, conn, lastInput }
    this.nextId = 1;
    peer.on('connection', (conn) => this._accept(conn));
  }

  _accept(conn) {
    const entry = { id: this.nextId++, name: null, conn, lastInput: null };
    const attach = () => {
      this.members.set(entry.id, entry);
      conn.on('data', (raw) => {
        const msg = decode(raw);
        if (!msg) return;
        if (msg.t === 'hello' && !entry.name) {
          // the first message names the player; everything after routes to the game
          entry.name = String(msg.name ?? 'Guest').slice(0, 24) || 'Guest';
          this.onPeerJoin?.(entry);
          return;
        }
        if (msg.t === 'input') {
          entry.lastInput = msg;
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

  /** Send one message to every member except `exceptId` (the sender, when echoing). */
  broadcast(msg, exceptId = null) {
    const text = encode(msg);
    for (const member of this.members.values()) {
      if (member.id === exceptId) continue;
      if (member.conn.open) member.conn.send(text);
    }
  }

  sendTo(id, msg) {
    const member = this.members.get(id);
    if (member?.conn.open) member.conn.send(encode(msg));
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