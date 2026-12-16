// Voice plugin — push-to-talk proximity voice for draum-net rooms.
//
// Port of friendslop's pair lifecycle with two architectural swaps (PLAN.md D7):
//   1. Media is **native WebRTC audio** — the browser does Opus, jitter buffering and playout.
//      No manual packetization, no codec workers; PTT gates at the media layer via track.enabled.
//   2. Signaling rides the **existing room channel** (friendslop's own choice): members exchange
//      {t:'voice', to, data} messages and the authority stamps `from` and routes, so no new peer
//      connections are ever needed (PeerJS inbound conns would collide with room membership).
// Proximity is an HRTF panner fed from snapshot positions each tick. Relay fallback for unusable
// NATs is documented but not built (TURN via config.json is the mitigation; see PLAN.md §9 R2).
//
// Game contract (first argument — the callbacks live here; opts below may override them):
//   sendVoice(toId, data)                  send a routed voice message (authority: sendTo, client: send)
//   getRoster()    -> Map(memberId, name?) members with positions known (self included)
//   getMyId()      -> memberId
//   getPositions() -> Map(memberId, [x, z]) snapshot-truth positions, self included
//   onStatus?(text)                         HUD updates
//   onSpeaking?(speaking)                   voice-activity edge (RMS gate crossed either way) —
//                                           games relay it for speaking indicators; fires rarely
// The game feeds the authority-routed messages back in: voice.handle(fromId, data).
// opts: { pttKey='KeyV', muteKey='KeyM', range=14, openMic=false }
//
// Diagnostics stay plain and serializable (AGENTS.md): harnesses read them through page.evaluate.
import { netConfig } from '../../net/index.js';

const PAIR_TICK_MS = 500;      // friendslop's monitor cadence
const RANGE_KEEP = 1.02;       // hysteresis: drop a hair past range so fades complete first
const SPEAK_THRESHOLD = 0.015; // friendslop's RMS gate
const SPEAK_HANGOVER_MS = 180;

export function attachVoice(game, opts = {}) {
  return new Voice(game, opts);
}

class Voice {
  constructor(game, { pttKey = 'KeyV', muteKey = 'KeyM', range = 14, openMic = false, onStatus, onSpeaking } = {}) {
    this.game = game;
    this.range = range;
    this.pttKey = pttKey;
    this.muteKey = muteKey;
    this.openMic = openMic;
    this.onStatus = onStatus ?? ((text) => this.game.onStatus?.(text));
    this.onSpeaking = onSpeaking ?? ((speaking) => this.game.onSpeaking?.(speaking));
    this.enabled = false;
    this.talk = false;
    this.muted = false;
    this.stream = null;
    this.track = null;
    this.ctx = null;
    this.analyser = null;
    this._meterBuf = null;
    this.speakUntil = 0;
    this.pairs = new Map(); // memberId -> pair record
    this.timer = null;
    this.diag = { status: 'Voice is off', mic: false, talk: false, muted: false, speaking: false, range, pairs: {} };
    this._onKeyDown = (e) => {
      if (e.code === this.pttKey && !e.repeat) { this.talk = true; this._applyGate(); }
      if (e.code === this.muteKey && !e.repeat) { this.muted = !this.muted; this._applyGate(); }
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
      for (const t of this.stream?.getTracks() ?? []) {
        t.onended = () => { this.diag.mic = false; this.setStatus('Microphone disconnected'); };
      }
      if (this.track) this._startMeter();
    } catch {
      // friendslop behavior: mic failure is non-fatal — listen only
      this.diag.mic = false;
    }
    this.timer = setInterval(() => this.tick(), PAIR_TICK_MS);
    this._applyGate();
    this.setStatus(
      this.diag.mic
        ? this.openMic ? 'Voice on (open mic)' : `Voice on — hold ${this.keyName(this.pttKey)} to talk, ${this.keyName(this.muteKey)} mute`
        : 'Listen only · microphone unavailable',
    );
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
    if (this.track) this.track.enabled = (this.openMic || this.talk) && !this.muted; // stops sending at the media layer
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
    if (!this.analyser || !((this.openMic || this.talk) && !this.muted)) return false;
    this.analyser.getFloatTimeDomainData(this._meterBuf);
    let sum = 0;
    for (const v of this._meterBuf) sum += v * v;
    const rms = Math.sqrt(sum / this._meterBuf.length);
    if (rms > SPEAK_THRESHOLD) this.speakUntil = Date.now() + SPEAK_HANGOVER_MS;
    return Date.now() < this.speakUntil;
  }

  // ---- routed signaling (authority stamps `from`; we never trust it for anything but pairing) ----

  handle(fromId, data) {
    if (!data?.t) return;
    const rec = this.pairs.get(fromId);
    if (!rec || !rec.pc) {
      // pair not built yet (or its PC failed to build): hold briefly — an offer that outruns our
      // first tick must not be dropped, or the pair never forms and nobody re-sends it.
      this._queue(fromId, data);
      return;
    }
    if (data.t === 'offer') void this._onOffer(rec, data);
    else if (data.t === 'answer') void this._onAnswer(rec, data);
    else if (data.t === 'ice') this._onIce(rec, data);
  }

  _queue(fromId, data) {
    const q = (this._early ??= new Map());
    const list = q.get(fromId) ?? [];
    list.push(data);
    while (list.length > 16) list.shift(); // bounded: a stuck pair must not grow memory
    q.set(fromId, list);
  }

  _flushEarly(id) {
    const list = this._early?.get(id);
    if (!list) return;
    this._early.delete(id);
    for (const d of list) this.handle(id, d);
  }

  _send(id, data) {
    try {
      this.game.sendVoice(id, data);
    } catch { /* a dropped signal just leaves the pair connecting */ }
  }

  async _onOffer(rec, data) {
    try {
      await rec.pc.setRemoteDescription(data.sdp);
      await this._flushIce(rec);
      const answer = await rec.pc.createAnswer();
      await rec.pc.setLocalDescription(answer);
      this._send(rec.id, { t: 'answer', sdp: rec.pc.localDescription.toJSON() });
    } catch (e) {
      rec.reason = `offer: ${e?.message ?? e}`;
    }
    this._syncDiag();
  }

  async _onAnswer(rec, data) {
    try {
      await rec.pc.setRemoteDescription(data.sdp);
      await this._flushIce(rec);
    } catch (e) {
      rec.reason = `answer: ${e?.message ?? e}`;
    }
    this._syncDiag();
  }

  _onIce(rec, data) {
    if (!rec.pc?.remoteDescription) {
      rec.pendingIce ??= [];
      rec.pendingIce.push(data.cand); // friendslop: queue until the description lands
      return;
    }
    rec.pc.addIceCandidate(data.cand).catch(() => {});
  }

  async _flushIce(rec) {
    for (const cand of rec.pendingIce?.splice(0) ?? []) {
      await rec.pc.addIceCandidate(cand).catch(() => {});
    }
  }

  // ---- pair lifecycle -------------------------------------------------------------------------------

  tick() {
    if (!this.enabled) return;
    const myId = this.game.getMyId();
    const roster = this.game.getRoster();
    const positions = this.game.getPositions();
    const mine = positions.get(myId);
    // speaking edges only: the game relays these for indicators, so a held key must not spam wire
    const speakingNow = this._detectSpeaking();
    if (speakingNow !== this.diag.speaking) {
      this.diag.speaking = speakingNow;
      try {
        this.onSpeaking(speakingNow);
      } catch { /* indicator relay optional */ }
    }

    const wanted = new Set();
    for (const id of roster.keys()) {
      if (id === myId) continue;
      const pos = positions.get(id);
      if (!pos) continue;
      const d = mine ? Math.hypot(pos[0] - mine[0], pos[1] - mine[1]) : 0;
      if (d <= this.range * RANGE_KEEP) wanted.add(id);
    }
    for (const id of [...this.pairs.keys()]) {
      if (!wanted.has(id)) this._dropPair(id, 'out of range or left');
    }
    for (const id of wanted) {
      if (!this.pairs.has(id)) this._makePair(id, myId < id);
    }
    this._updatePositions(positions, mine);
    this._pollStats();
  }

  _makePair(id, iOffer) {
    const rec = { id, pc: null, src: null, panner: null, gain: null, pendingIce: [], reason: '', inBytes: 0 };
    this.pairs.set(id, rec);
    try {
      rec.pc = this._newPc(rec);
      if (iOffer) void this._offer(rec); // the lower member id offers first — friendslop's glare rule
    } catch (e) {
      rec.reason = `pc: ${e?.message ?? e}`;
    }
    this.diag.pairs[id] = this._pairDiag(rec);
    this._flushEarly(id); // signals that arrived before this pair existed
  }

  _newPc(rec) {
    const pc = new RTCPeerConnection(netConfig());
    if (this.track) pc.addTrack(this.track, this.stream); // PTT gates via track.enabled; tracks stay attached
    pc.onicecandidate = (e) => {
      if (e.candidate) this._send(rec.id, { t: 'ice', cand: e.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        rec.reason = 'peer connection failed';
        this._dropPair(rec.id, 'failed'); // tick() recreates it if the pair is still in range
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
      this._syncDiag();
    };
    return pc;
  }

  async _offer(rec) {
    try {
      const offer = await rec.pc.createOffer();
      await rec.pc.setLocalDescription(offer);
      this._send(rec.id, { t: 'offer', sdp: rec.pc.localDescription.toJSON() });
    } catch (e) {
      rec.reason = `offer: ${e?.message ?? e}`;
    }
    this._syncDiag();
  }

  _dropPair(id, reason) {
    const rec = this.pairs.get(id);
    if (!rec) return;
    this.pairs.delete(id);
    delete this.diag.pairs[id];
    this._early?.delete(id); // stale signals must not leak into a recreated pair
    try { rec.pc?.close(); } catch { /* already gone */ }
    rec.src?.disconnect();
    rec.panner?.disconnect();
    rec.gain?.disconnect();
    if (reason) this.diag.lastDrop = `${id}: ${reason}`;
  }

  // ---- spatial + stats ------------------------------------------------------------------------------

  _updatePositions(positions, mine) {
    const l = this.ctx?.listener;
    if (mine && l) {
      if (l.positionX) {
        l.positionX.value = mine[0];
        l.positionZ.value = mine[1];
      } else {
        l.setPosition(mine[0], 0, mine[1]); // legacy fallback
      }
    }
    for (const [id, rec] of this.pairs) {
      const pos = positions.get(id);
      const p = rec.panner;
      if (!pos || !p) continue;
      if (p.positionX) {
        p.positionX.value = pos[0];
        p.positionY.value = 0.65; // friendslop's ear height above the actor
        p.positionZ.value = pos[1];
      } else {
        p.setPosition(pos[0], 0.65, pos[1]);
      }
    }
  }

  _pollStats() {
    for (const rec of this.pairs.values()) {
      if (!rec.pc?.getStats) continue;
      // one getStats per pair per tick is fine at this scale; failures are silent
      rec.pc.getStats().then((stats) => {
        let received = 0;
        stats.forEach((r) => {
          if (r.type === 'inbound-rtp' && r.kind === 'audio') received = r.bytesReceived ?? 0;
        });
        rec.inBytes = received;
      }).catch(() => {});
    }
    this._syncDiag();
  }

  _pairDiag(rec) {
    const state = rec.pc?.connectionState ?? 'new';
    return { state, reason: rec.reason, inBytes: rec.inBytes };
  }

  _syncDiag() {
    for (const [id, rec] of this.pairs) this.diag.pairs[id] = this._pairDiag(rec);
  }

  setStatus(text) {
    this.diag.status = text;
    try {
      this.onStatus(text);
    } catch { /* HUD optional */ }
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