// Chat plugin — room-channel text chat with the friendslop protections checklist applied.
//
// What this enforces so games don't have to (AGENTS.md invariants live here):
//   * Sender identity is stamped by the authority — a client's claim of who sent a message is
//     never trusted; the hub fills `from`/`name` from the routing member id.
//   * Text is sanitized at source: control characters and zero-width glyphs stripped, whitespace
//     collapsed, length capped. Renderers must still display via textContent — this never emits HTML.
//   * Per-sender token bucket: a burst of CHAT_BURST then a sustained trickle; floods are dropped
//     silently (the session lives on) instead of throttling the connection.
//   * Bounded backlog so a newcomer sees recent conversation, not the room's whole history.
//
// Authority wiring (the game owns the wire):
//   this.chat = new AuthorityChat({ broadcast: (msg) => host.broadcast(msg) })
//   route incoming {t:'chat'} messages through chat.route(fromId, memberName, rawText)
//   send chat.backlogList() to each newcomer right after their welcome
// Client wiring: render incoming {from, name, text} — pass every line through chatLine() first.
// Forget a departed sender's bucket with hub.forget(id).

export const CHAT_MAX_LEN = 140; // per-message character cap after sanitizing
export const CHAT_BACKLOG = 25;  // messages a newcomer receives on join
export const CHAT_BURST = 5;     // token-bucket capacity: instant burst allowance per sender
const REFILL_MS = 1200;          // one token per interval → ~50 messages/min sustained per sender

/** Clean untrusted text for display or relay. Returns null when nothing usable remains. */
export function sanitizeChat(raw, maxLen = CHAT_MAX_LEN) {
  if (typeof raw !== 'string') return null;
  // drop C0/C1 controls, zero-width and bidi-override glyphs, line/paragraph separators
  const clean = raw
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return null;
  return clean.length > maxLen ? clean.slice(0, maxLen) : clean;
}

/** Normalize an incoming chat message for display. Returns { from, name, text } or null. */
export function chatLine(msg) {
  const text = sanitizeChat(msg?.text);
  if (!text) return null;
  const name = String(msg?.name ?? 'Guest').slice(0, 24) || 'Guest';
  return { from: msg?.from ?? null, name, text };
}

/** The authority's chat hub: sanitize → rate-limit → stamp sender → relay + backlog. */
export class AuthorityChat {
  constructor({ broadcast, backlogSize = CHAT_BACKLOG } = {}) {
    this.broadcast = broadcast ?? (() => {});
    this.backlogSize = backlogSize;
    this.backlog = []; // [{ name, text }], oldest first — what newcomers receive
    this.buckets = new Map(); // fromId -> { tokens, t }
  }

  /** Returns true when the message was relayed; false when dropped (junk or rate-limited). */
  route(fromId, fromName, rawText) {
    const text = sanitizeChat(rawText);
    if (!text) return false;
    if (!this._allow(fromId)) return false; // silent drop: floods must not end sessions
    const name = String(fromName ?? 'Guest').slice(0, 24) || 'Guest';
    this.backlog.push({ name, text });
    while (this.backlog.length > this.backlogSize) this.backlog.shift();
    this.broadcast({ t: 'chat', from: fromId, name, text }); // the authority stamps the sender
    return true;
  }

  /** Snapshot of recent messages for a newcomer's join payload. */
  backlogList() {
    return this.backlog.slice();
  }

  /** Drop a departed sender's bucket so the map stays bounded by room history. */
  forget(fromId) {
    this.buckets.delete(fromId);
  }

  _allow(fromId) {
    const now = Date.now();
    let b = this.buckets.get(fromId);
    if (!b) {
      b = { tokens: CHAT_BURST, t: now };
      this.buckets.set(fromId, b);
    }
    b.tokens = Math.min(CHAT_BURST, b.tokens + (now - b.t) / REFILL_MS);
    b.t = now;
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }
}