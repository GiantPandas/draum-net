// Transport: PeerJS broker handshake only. The broker never sees game data — it swaps SDP/ICE and
// then two WebRTC data channels talk directly. The bundle is vendored next to this file (sync step)
// so the runtime needs no CDN.
const PREFIX = 'draumnet-';

// Optional overrides read from the site's config.json (TURN credentials, a self-hosted broker):
// PLAN.md §7 — editable after deploy without a rebuild. setNetConfig() before host/join.
let CONFIG = null;
export function setNetConfig(cfg) {
  CONFIG = cfg && typeof cfg === 'object' ? cfg : null;
}

/** The active ICE/broker overrides (features like voice build their own RTCPeerConnections with these). */
export function netConfig() {
  const out = {};
  if (Array.isArray(CONFIG?.iceServers) && CONFIG.iceServers.length) out.iceServers = CONFIG.iceServers;
  return out;
}

function peerArgs(id) {
  const options = {};
  if (CONFIG?.broker) Object.assign(options, CONFIG.broker);
  if (Array.isArray(CONFIG?.iceServers) && CONFIG.iceServers.length) {
    options.config = { iceServers: CONFIG.iceServers };
  }
  return id === undefined ? [options] : [id, options];
}

async function loadPeer() {
  const mod = await import('../peerjs.esm.js');
  return mod.default?.Peer ?? mod.Peer ?? mod.default;
}

/**
 * Claim a room code on the broker, retrying while the id is taken.
 * Returns the open Peer; callers attach 'connection' handlers.
 */
export async function claimRoom(code, { attempts = 5 } = {}) {
  const Peer = await loadPeer();
  for (let attempt = 0; attempt < attempts; attempt++) {
    const peer = new Peer(...peerArgs(PREFIX + code.toUpperCase()));
    const outcome = await new Promise((resolve) => {
      peer.once('open', () => resolve('open'));
      peer.once('error', (e) => resolve(e?.type === 'unavailable-id' ? 'taken' : e));
    });
    if (outcome === 'taken') {
      peer.destroy();
      continue;
    }
    if (outcome !== 'open') throw outcome instanceof Error ? outcome : new Error(String(outcome));
    return peer;
  }
  throw new Error(`could not claim room code ${code}`);
}

/**
 * Dial a room code: register on the broker, then connect until the host answers.
 * Returns the open DataConnection.
 */
export async function dialRoom(code, { attempts = 40, delayMs = 500 } = {}) {
  const Peer = await loadPeer();
  const peer = new Peer(...peerArgs(undefined));
  await new Promise((resolve, reject) => {
    peer.once('open', () => resolve());
    peer.once('error', reject);
  });
  try {
    for (let attempt = 0; attempt < attempts; attempt++) {
      const conn = peer.connect(PREFIX + code.toUpperCase(), { serialization: 'raw', reliable: true });
      const ok = await new Promise((resolve) => {
        conn.once('open', () => resolve(true));
        conn.once('error', () => resolve(false));
      });
      if (ok) {
        // a retry loop can leave earlier attempts pending; only this connection is ours
        for (const other of Object.values(peer.connections ?? {})) {
          if (other !== conn && other.open) other.close();
        }
        return { conn, peer };
      }
      await new Promise((r) => setTimeout(r, delayMs));
    }
  } finally {
    // a failed dial must not leave the peer registered
  }
  peer.destroy();
  throw new Error(`could not reach room ${code}`);
}

/** Open a direct data connection to another member's broker id (feature plugins: voice pairs). */
export function directConnect(peer, remoteId) {
  return new Promise((resolve, reject) => {
    const dc = peer.connect(remoteId, { serialization: 'raw', reliable: true });
    dc.once('open', () => resolve(dc));
    dc.once('error', (e) => reject(e instanceof Error ? e : new Error(String(e))));
  });
}