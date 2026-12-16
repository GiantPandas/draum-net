import { Node3D } from 'draum';

export class Lobby extends Node3D {
  ready() {
    this.socket = new WebSocket('wss://example.com/lobby');
    this.events = new EventTarget();
    // habit-ok: websocket
    this.peer = new RTCPeerConnection();
  }
}
