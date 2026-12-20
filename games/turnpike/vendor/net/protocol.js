// The wire format. Version 1: JSON strings on a raw channel (phase-0 finding W1: peerjs raw data
// channels deliver strings — encode on send, decode on receive, never trust structured clone).
// Invariant: every message carries the protocol version; decode rejects anything else.
export const PROTO_VERSION = 1;

/** Stamp and serialize one message for the wire. */
export function encode(msg) {
  return JSON.stringify({ v: PROTO_VERSION, ...msg });
}

/** Parse one wire payload; null when malformed or from another protocol version. */
export function decode(text) {
  if (typeof text !== 'string') return null;
  try {
    const msg = JSON.parse(text);
    if (!msg || typeof msg !== 'object' || msg.v !== PROTO_VERSION || typeof msg.t !== 'string') return null;
    return msg;
  } catch {
    return null;
  }
}

export function finiteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/** A client's movement request: two finite numbers clamped to [-1,1]; garbage becomes [0,0]. */
export function moveVector(m) {
  if (!Array.isArray(m) || m.length !== 2) return [0, 0];
  const clamp = (v) => (finiteNum(v) ? Math.max(-1, Math.min(1, v)) : 0);
  return [clamp(m[0]), clamp(m[1])];
}

/** Six-character room code from an unambiguous alphabet (no O/0/I/1). */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function roomCode(len = 6) {
  // crypto.getRandomValues, NOT Math.random: the engine swaps Math.random for a seeded,
  // deterministic generator (lockstep/replay), so a Math.random room code is reproducible —
  // every room hands out the same code (this shipped as "always MMAGZQ"). Room codes must be
  // UNPREDICTABLE, not reproducible; Web Crypto is untouched by the engine (same reason ticket()
  // uses it). The 32-symbol alphabet divides 256 evenly, so byte % 32 is uniform (no bias).
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < len; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

/** Random reconnect ticket: unguessable, issued over the game channel (never in a URL). */
export function ticket() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}