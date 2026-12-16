// The bridge's public API — the only thing game scripts import (AGENTS.md: transport details stay here).
import { claimRoom, dialRoom, setNetConfig } from './transport.js';
import { AuthorityRoom, RoomSession } from './room.js';
import { PROTO_VERSION, roomCode, ticket, encode, decode, moveVector, finiteNum } from './protocol.js';

export { PROTO_VERSION, roomCode, ticket, encode, decode, moveVector, finiteNum, setNetConfig };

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
    broadcast: (msg, exceptId) => room.broadcast(msg, exceptId),
    sendTo: (id, msg) => room.sendTo(id, msg),
    close: () => peer.destroy(),
  };
}

/**
 * Join a room by code: connect, announce your name, wait for the authority's welcome baseline.
 * Returns { youId, welcome, send, close }.
 */
export async function joinGame(code, name, { onMessage, onClosed } = {}) {
  const conn = await dialRoom(code);
  const session = new RoomSession(conn, { onMessage, onClosed });
  session.send({ t: 'hello', name: String(name ?? 'Guest').slice(0, 24) || 'Guest' });
  const welcome = await session.waitWelcome();
  return {
    youId: welcome.youId,
    welcome,
    send: (msg) => session.send(msg),
    close: () => conn.close(),
  };
}