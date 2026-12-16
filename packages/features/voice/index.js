// Voice plugin — push-to-talk proximity voice for draum-net rooms.
//
// Port of friendslop's pair lifecycle with one architectural swap (PLAN.md D7): instead of manual
// Opus packetization relayed through a server socket, pairs use **native WebRTC audio tracks**.
// Signaling rides a direct PeerJS data connection between the pair; the browser handles Opus,
// jitter buffering and playout. Proximity is an HRTF panner fed from snapshot positions each tick.
//
// Game contract (all provided via opts):
//   connect(brokerPeerId) -> Promise<DataConnection>   host.connect / client.connect
//   getRoster()  -> Map(memberId, brokerPeerId)        may include self; voice filters it
//   getMyId()    -> memberId
//   getPositions() -> Map(memberId, [x, z])            snapshot-truth positions, self included
//   onStatus?(status)                                   for HUD text
// opts: { pttKey='KeyV', muteKey='KeyM', range=14, openMic=false }
//
// Diagnostics stay plain and serializable (AGENTS.md): harnesses read them through page.evaluate.
import { netConfig } from '../../net/index.js';

const PAIR_TICK_MS = 500;     // friendslop's monitor cadence
const RANGE_CHECK = 0.999;    // drop pairs a hair past range so the fade completes first
const SPEAK_THRESHOLD = 0.015;
const SPEAK_HANGOVER_MS = 180;

export function attachVoice(game, opts = {}) {
  return new Voice(game, opts);
}

class Voice {
  constructor(game, { pttKey = 'KeyV', muteKey = 'KeyM', range = 14, openMic = false, onStatus } = {}) {
    this.game = game;
    this.range = range;
    this.pttKey = pttKey;
    this.muteKey = muteKey;
    this.openMic = openMic;
    this.onStatus = onStatus ?? (() => {});
    this.enabled = false;
    this.talk = false;
    this.muted = false;
    this.stream = null;
    this.track = null;
    this.ctx = null;
    this.analyser = null;
    this.speakUntil = 0;
    this.pairs = new Map(); // memberId -> pair record
    this.timer = null;
    this.diag = { status: 'Voice is off', mic: false, talk: false, muted: false, range, pairs: {} };
    this._onKeyDown = (e) => {
      if (e.code === this.pttKey && !e.repeat) { this.talk = true; this._applyGate(); }
      if (e.code === this.muteKey) { this.muted = !this.muted; this._applyGate(); }
    };
    this._onKeyUp = (e) => {
      if (e.code === this.pttKey) { this.talk = false; this._applyGate(); }
    };
    this._onBlur = () => { this.talk = false; this._applyGate(); }; // friendslop: blur releases PTT
  }

  async enable() {
    if (this.enabled) return this.diag;
    this.enabled = true;
    this.setStatus('Preparing audio…');
    this.ctx = new AudioContext();
    await this.ctx.resume().catch(() => {});
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      this.track = this.stream.getAudioTracks()[0] ?? null;
      this.diag.mic = !!this.track;
      this.stream?.getTracks().forEach((t) => { t.onended = () => { this.diag.mic = false; this.setStatus('Microphone disconnected'); }; });
      if (this.track) this._startMeter();
    } catch {
      // friendslop behavior: mic failure is non-fatal — listen only
      this.diag.mic = false;
    }
    this.timer = setInterval(() => this.tick(), PAIR_TICK_MS);
    this._applyGate();
    this.setStatus(this.diag.mic ? (this.openMic ? 'Voice on (open mic)' : `Voice on — hold ${this.keyName(this.pttKey)} to talk`) : 'Listen only · microphone unavailable');
    return this.diag;
  }

  keyName(code) {
    return code.startsWith('Key') ? code.slice(3).toLowerCase() : code;
  }

  /** Test/automation hook: force the talk gate (harnesses use it in place of holding a key). */
  setTalk(on) {
    this.talk = !!on;
    this._applyGate();
  }

  _applyGate() {
    const open = this.openMic || this.talk;
    if (this.track) this.track.enabled = open && !this.muted; // browser stops sending at the media layer
    this.diag.talk = this.talk;
    this.diag.muted = this.muted;
  }

  _startMeter() {
    try {
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512; // friendslop's meter size
      this.ctx.createMediaStreamSource(this.stream).connect(this.analyser);
      this._meterBuf = new Float32Array(this.analyser.fftSize);
    } catch {
      this.analyser = null;
    }
  }

  _detectSpeaking() {
    if (!this.analyser || !(this.openMic || this.talk) || this.muted) return false;
    this.analyser.getFloatTimeDomainData(this._meterBuf);
    let sum = 0;
    for (const v of this._meterBuf) sum += v * v;
    const rms = Math.sqrt(sum / this._meterBuf.length);
    if (rms > SPEAK_THRESHOLD) this.speakUntil = Date.now() + SPEAK_HANGOVER_MS;
    return Date.now() < this.speakUntil;
  }

  // ---- pair lifecycle -----------------------------------------------------------------------------

  tick() {
    if (!this.enabled) return;
    const myId = this.game.getMyId();
    const roster = this.game.getRoster();
    const positions = this.game.getPositions();
    const mine = positions.get(myId);
    const speaking = this._detectSpeaking();
    this.diag.speaking = speaking;

    const wanted = new Set();
    for (const [id, peerId] of roster) {
      if (id === myId || !peerId) continue;
      const pos = positions.get(id);
      const d = mine && pos ? Math.hypot(pos[0] - mine[0], pos[1] - mine[1]) : 0;
      if (!pos || d <= this.range * RANGE_CHECK) wanted.add(id);
    }
    for (const id of [...this.pairs.keys()]) {
      if (!wanted.has(id)) this._dropPair(id, 'out of range or left');
    }
    for (const id of wanted) {
      if (!this.pairs.has(id)) void this._makePair(id, roster.get(id));
    }
    this._updatePositions(positions, mine);
    this._pollStats();
  }

  async _makePair(id, peerId) {
    const rec = { state: 'connecting', reason: '', dc: null, pc: null, gain: null, panner: null, src: null, inBytes: 0, generation: 0 };
    this.pairs.set(id, rec);
    this.diag.pairs[id] = this._pairDiag(rec);
    try {
      const dc = await this.game.connect(peerId);
      if (this.pairs.get(id) !== rec) return dc.close(); // roster changed while dialing
      rec.dc = dc;
      dc.on('data', (raw) => this._onSignal(id, rec, raw));
      dc.on('close', () => { if (this.pairs.get(id) === rec) this._dropPair(id, 'signaling closed'); });
      dc.on('error', () => {});
      // the lower member id offers first — friendslop's glare rule, no renegotiation races
      if (this.game.getMyId() < id) {
        const pc = this._newPc(rec);
        this._offer(pc);
      }
    } catch (e) {
      this._dropPair(id, `dial failed: ${e?.message ?? e}`);
    }
  }

  _newPc(rec) {
    const pc = new RTCPeerConnection(netConfig());
    rec.pc = pc;
    rec.state = 'connecting';
    if (this.track) pc.addTrack(this.track, this.stream); // gate via track.enabled, never remove tracks
    pc.onicecandidate = (e) => {
      if (e.candidate && rec.dc?.open) this._signal(rec, { t: 'vic', cand: e.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        rec.reason = 'peer connection failed';
        this._dropPair(this._idOf(rec), 'failed');
      }
    };
    pc.ontrack = (e) => {
      const stream = e.streams[0];
      if (!stream || !this.ctx) return;
      rec.src = this.ctx.createMediaStreamSource(stream);
      rec.panner = this.ctx.createPanner();
      rec.panner.panningModel = 'HRTF'; // friendslop's spatial graph, minus the convolvers
      rec.panner.distanceModel = 'inverse';
      rec.panner.refDistance = 2;
      rec.panner.maxDistance = this.range;
      rec.panner.rolloffFactor = 1.25;
      rec.gain = this.ctx.createGain();
      rec.src.connect(rec.panner).connect(rec.gain).connect(this.ctx.destination);
      rec.state = 'connected';
      this._syncDiag();
    };
    return pc;
  }

  _idOf(rec) {
    for (const [id, r] of this.pairs) if (r === rec) return id;
    return null;
  }

  async _offer(pc) {
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this._signal({ ...this.pairs.values() }.find((r) => r.pc === pc) ?? {}, { t: 'vsd', sdp: pc.localDescription.toJSON() });
    } catch { /* a failed offer just leaves the pair connecting; next tick keeps it */ }
  }

  _onSignal(id, rec, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.t === 'vsd') void this._onDescription(id, rec, msg.sdp);
    else if (msg.t === 'vic' && rec.pc) {
      if (!rec.pc.remoteDescription) {
        rec.pendingIce ??= [];
        rec.pendingIce.push(msg.cand);
      } else {
        rec.pc.addIceCandidate(msg.cand).catch(() => {});
      }
    }
  }

  async _onDescription(id, rec, sdp) {
    try {
      if (!rec.pc) {
        rec.pc = this._newPc(rec); // higher-id side: answer arrives before any local offer
      }
      await rec.pc.setRemoteDescription(sdp);
      if (rec.pendingIce?.length) {
        for (const cand of rec.pendingIce.splice(0)) await rec.pc.addIceCandidate(cand).catch(() => {});
      }
      if (sdp.type === 'offer') {
        const answer = await rec.pc.createAnswer();
        await rec.pc.setLocalDescription(answer);
        this._signalRec(rec, { t: 'vsd', sdp: answer.toJSON() });
      }
      rec.state = rec.pc.connectionState === 'connected' ? 'connected' : 'connecting';
    } catch (e) {
      rec.reason = `signaling: ${e?.message ?? e}`;
    }
    this._syncDiag();
  }

  _signal(rec, msg) {
    if (rec.dc?.open) rec.dc.send(JSON.stringify(msg));
  }

  _signalRec(rec, msg) {
    this._signal(rec, msg);
  }

  _dropPair(id, reason) {
    const rec = this.pairs.get(id);
    if (!rec) return;
    this.pairs.delete(id);
    delete this.diag.pairs[id];
    try { rec.pc?.close(); } catch { /* already gone */ }
    try { rec.dc?.close(); } catch { /* already gone */ }
    rec.gain?.disconnect();
    rec.panner?.disconnect();
    rec.src?.disconnect();
    if (reason) this.diag.lastDrop = `${id}: ${reason}`;
  }

  // ---- spatial + stats ------------------------------------------------------------------------------

  _updatePositions(positions, mine) {
    const myId = this.game.getMyId();
    if (mine && this.ctx?.listener) {
      const l = this.ctx.listener;
      if (l.positionX) {
        l.positionX.value = mine[0];
        l.positionZ.value = mine[1];
      } else {
        l.setPosition(mine[0], 0, mine[1]); // legacy fallback
      }
    }
    for (const [id, rec] of this.pairs) {
      const pos = positions.get(id);
      if (!pos || !rec.panner) continue;
      const p = rec.panner;
      if (p.positionX) {
        p.positionX.value = pos[0];
        p.positionY.value = 0.65; // friendslop's ear height above the actor
        p.positionZ.value = pos[1];
      } else {
        p.setPosition(pos[0], 0.65, pos[1]);
      }
    }
    void myId;
  }

  _pollStats() {
    for (const [id, rec] of this.pairs) {
      if (!rec.pc?.getStats) continue;
      // one getStats per pair per tick is fine at this scale; failures are silent
      rec.pc.getStats().then((stats) => {
        let received = 0;
        stats.forEach((r) => {
          if (r.type === 'inbound-rtp' && r.kind === 'audio') received = r.bytesReceived ?? 0;
        });
        rec.inBytes = received;
        this._syncDiag();
      }).catch(() => {});
    }
  }

  _pairDiag(rec) {
    return { state: rec.state, reason: rec.reason, inBytes: rec.inBytes };
  }

  _syncDiag() {
    for (const [id, rec] of this.pairs) this.diag.pairs[id] = this._pairDiag(rec);
  }

  setStatus(text) {
    this.diag.status = text;
    this.onStatus(text);
  }

  dispose() {
    this.enabled = false;
    clearInterval(this.timer);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    for (const id of [...this.pairs.keys()]) this._dropPair(id, 'disposed');
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.setStatus('Voice is off');
  }
}