/**
 * The spike's net layer: one module-scope singleton every script shares.
 *
 * Authority role: claims the room code on the PeerJS broker, accepts one data channel, records the
 * guest's latest input, and is the only side that sends snapshots. Client role: connects to the room
 * code, sends inputs, mirrors snapshots. The vendored bundle (game/vendor/peerjs.esm.js) keeps the
 * runtime fully local; only the broker handshake needs the internet, exactly like real play.
 */
const params = new URLSearchParams(location.search);
export const role = params.get('role') === 'authority' ? 'authority' : 'client';
export const roomCode = (params.get('room') ?? 'SPIKE1').toUpperCase();
const PREFIX = 'draumnet-';

export const net = {
  role,
  ready: false,      // authority: the peer id is claimed on the broker
  connected: false,  // both sides: the data channel is open
  sent: 0,
  got: 0,
  inSeq: 0,
  snapSeq: 0,
  errors: [],
  lastInput: null,   // authority only: newest guest input ({t,seq,move})
  lastSnap: null,    // client only: newest snapshot ({t,seq,host,guest})
  hostPos: [0, 0],
  guestPos: [-4, 3],
  hostRange: [Infinity, -Infinity],   // client diagnostics: how far the mirrored host marker travelled
  guestRange: [Infinity, -Infinity],
};
window.__spike = net;

async function loadPeer() {
  const mod = await import('../vendor/peerjs.esm.js');
  return mod.default?.Peer ?? mod.Peer ?? mod.default;
}

async function startAuthority() {
  const Peer = await loadPeer();
  for (let attempt = 0; attempt < 5 && !net.ready; attempt++) {
    try {
      const peer = new Peer(PREFIX + roomCode);
      const outcome = await new Promise((resolve) => {
        peer.once('open', () => resolve('open'));
        peer.once('error', (e) => resolve(e?.type === 'unavailable-id' ? 'taken' : e));
      });
      if (outcome === 'taken') continue;
      if (outcome !== 'open') throw outcome instanceof Error ? outcome : new Error(String(outcome));
      net.ready = true;
      net.code = roomCode;
      peer.on('connection', (conn) => {
        const attach = () => {
          net.conn = conn;
          net.connected = true;
          conn.on('data', (raw) => {
            net.got++;
            const d = decode(raw);
            if (d && d.t === 'input') net.lastInput = d;
          });
          conn.on('close', () => {
            net.connected = false;
            net.conn = null;
          });
          conn.on('error', (e) => net.errors.push(`conn: ${e?.type ?? e}`));
        };
        if (conn.open) attach();
        else conn.once('open', attach);
      });
      peer.on('error', (e) => net.errors.push(`peer: ${e?.type ?? e}`));
      return;
    } catch (e) {
      net.errors.push(`host attempt ${attempt}: ${e?.message ?? e}`);
    }
  }
  net.errors.push('authority: could not claim the room code');
}

async function startClient() {
  const Peer = await loadPeer();
  const peer = new Peer();
  await new Promise((resolve, reject) => {
    peer.once('open', () => resolve());
    peer.once('error', reject);
  });
  // retry until the authority's peer id exists on the broker
  for (let attempt = 0; attempt < 40 && !net.connected; attempt++) {
    const conn = peer.connect(PREFIX + roomCode, { serialization: 'raw', reliable: true });
    const ok = await new Promise((resolve) => {
      conn.once('open', () => resolve(true));
      conn.once('error', () => resolve(false));
    });
    if (ok) {
      net.conn = conn;
      net.connected = true;
      conn.on('data', (raw) => {
        net.got++;
        const d = decode(raw);
        if (d && d.t === 'snap') net.lastSnap = d;
      });
      conn.on('close', () => {
        net.connected = false;
        net.conn = null;
      });
      return;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  net.errors.push('client: could not reach the authority');
}

/** The raw channel carries strings: encode on the way out, decode on the way in (binary encoding is a later phase). */
export function send(msg) {
  const conn = net.conn;
  if (conn && conn.open) {
    conn.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
    net.sent++;
  }
}

export function decode(payload) {
  if (typeof payload !== 'string') return payload; // structured clone already gave an object
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

if (role === 'authority') startAuthority().catch((e) => net.errors.push(String(e?.message ?? e)));
else startClient().catch((e) => net.errors.push(String(e?.message ?? e)));