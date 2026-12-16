// The bridge's public API — the only thing game scripts import (AGENTS.md: transport details stay here).
import { claimRoom, dialRoom, directConnect, setNetConfig, netConfig } from './transport.js';
import { AuthorityRoom, RoomSession } from './room.js';
import { PROTO_VERSION, roomCode, ticket, encode, decode, moveVector, finiteNum } from './protocol.js';

export { PROTO_VERSION, roomCode, ticket, encode, decode, moveVector, finiteNum, setNetConfig, netConfig };

/**
 * Become the authority: claim `code` (or a fresh one) on the broker and accept members.
 * Callbacks: onPeerJoin(member), onMessage(memberId, msg), onPeerLeave(memberId).
 */
export async function hostGame({ code, onMessage, onPeerJoin, onPeerLeave } = {}) {
  const finalCode = (code || roomCode()).toUpperCase();
  const peer = await claimRoom(finalCode);
  peer.on('error', () => {}); // broker hiccups must not kill the room mid-game
  const room = new AuthorityRoom(peer, { onMessage, onPeerJoin, onPeerLeave });
  return {
    code: finalCode,
    room,
    /** Member id -> broker peer id (the roster feature plugins pair members with). */
    peers: () => room.peersMap(),
    broadcast: (msg, exceptId) => room.broadcast(msg, exceptId),
    sendTo: (id, msg) => room.sendTo(id, msg),
    /** Open a direct data connection to a member's broker id (voice pairs and friends). */
    connect: (memberPeerId) => directConnect(peer, memberPeerId),
    close: () => peer.destroy(),
  };
}

/**
 * Join a room by code: connect, announce your name, wait for the authority's welcome baseline.
 * A reconnect token saved from an earlier welcome in this tab is offered with the hello, so a
 * refresh within the reserve window reclaims your old seat (same member id).
 * Returns { youId, welcome, send, connect, rtt, close }.
 */
export async function joinGame(code, name, { onMessage, onClosed } = {}) {
  const finalCode = String(code ?? '').toUpperCase();
  const { conn, peer } = await dialRoom(finalCode);
  const session = new RoomSession(conn, { onMessage, onClosed });
  const hello = { t: 'hello', name: String(name ?? 'Guest').slice(0, 24) || 'Guest' };
  const saved = readToken(finalCode);
  if (saved) hello.token = saved;
  session.send(hello);
  const welcome = await session.waitWelcome();
  if (typeof welcome.token === 'string' && welcome.token) saveToken(finalCode, welcome.token);
  session.startPing(); // RTT telemetry: the authority answers pongs; `rtt()` stays fresh
  return {
    youId: welcome.youId,
    welcome,
    send: (msg) => session.send(msg),
    /** Open a direct data connection to another member's broker id (voice pairs and friends). */
    connect: (memberPeerId) => directConnect(peer, memberPeerId),
    /** Round-trip time to the authority in ms; null until the first pong lands. */
    rtt: () => session.rtt,
    close: () => {
      conn.close();
      peer.destroy();
    },
  };
}

// Reconnect tokens live in sessionStorage: per tab, survives refreshes, dies with the tab —
// exactly friendslop's identity-continuity window. Private-mode failures degrade to fresh joins.
const TOKEN_KEY = (code) => `draumnet:token:${code}`;
function readToken(code) {
  try {
    return sessionStorage.getItem(TOKEN_KEY(code));
  } catch {
    return null;
  }
}
function saveToken(code, token) {
  try {
    sessionStorage.setItem(TOKEN_KEY(code), token);
  } catch {
    /* storage unavailable: join fresh next time */
  }
}