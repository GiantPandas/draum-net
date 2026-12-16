import { Node3D, Input } from 'draum';
import { hostGame, joinGame, moveVector, setNetConfig } from '../vendor/net/index.js';
import { createBody, stepBody } from '../vendor/features/controller/index.js';
import { attachVoice } from '../vendor/features/voice/index.js';
import { AuthorityChat, chatLine, CHAT_BACKLOG } from '../vendor/features/chat/index.js';
import { SPEED, MOVE, FIELD, PICKUP, WIN_SCORE, COIN_RESPAWN_MS, SNAP_HZ, INPUT_HZ, SPAWNS } from './level.js';
import { scanPickup, pickRespawnSpot } from './rules.js';

/**
 * The game's net glue and rules. Role comes from the URL (?host=CODE / ?join=CODE&name=) or the menu.
 *
 * Authority: integrates every player from the inputs they sent (self from local keys), decides coin
 * pickups by proximity, broadcasts scores/events/snapshots, runs the round reset. Clients: send
 * inputs at 30 Hz (keys, or a coin-steering bot for tests), mirror snapshots, react to events.
 * Invariant: clients never send positions and the authority never trusts one (AGENTS.md).
 */
export class RallyGame extends Node3D {
  role = null; // 'authority' | 'client' | null while the menu is up
  code = null;
  youId = null;
  host = null;      // authority handle from hostGame()
  client = null;    // join handle on clients
  members = new Map(); // id -> { name, score }
  leftMembers = new Map(); // id -> { name, score } of departed seats — a resumed join gets its score back
  bodies = new Map();  // actor -> controller body (velocity state; authority-side only)
  actors = [];
  coinNodes = [];
  coinState = new Map(); // id -> { x, z, active }
  snapAcc = 0;
  inputAcc = 0;
  inSeq = 0;
  snapSeq = 0;
  resetIn = -1;
  bannerIn = -1;
  errors = [];

  diag = null; // plain object on window.__rally for harnesses and debugging

  ready() {
    this.actors = this.tree.getNodesInGroup('player').sort((a, b) => a.index - b.index);
    this.coinNodes = this.tree.getNodesInGroup('coin');
    this.vfx = this.tree.getNodesInGroup('vfx')[0] ?? null; // pooled local cosmetics (scene-placed)
    // rig build outcomes are counted, never silent: e2e asserts the rig landed on a real tab
    for (const actor of this.actors) {
      actor.onBuilt = () => { this.diag.rigsBuilt += 1; };
      actor.onBuildFailed = (a) => {
        this.diag.rigsFailed += 1;
        this.diag.rigsLastError ??= a._buildError;
      };
    }
    for (const coin of this.coinNodes) {
      this.coinState.set(coin.coinId, { x: coin.position.x, z: coin.position.z, active: true, respawnIn: -1 });
    }

    this.diag = {
      role: null, code: null, youId: null, connected: false, memberCount: 0,
      scores: {}, movedFrom: null, coinsCollected: 0, seesBaseline: 0, sounds: 0, bursts: 0,
      rigsBuilt: 0, rigsFailed: 0, rigsLastError: null,
      ping: null, chats: 0, respawns: 0, talkers: {}, interpMax: 0, errors: this.errors,
    };
    window.__rally = this.diag;

    const params = new URLSearchParams(location.search);
    this._autoCoin = params.get('auto') === 'coin';
    this._voiceParam = params.get('voice') === '1';
    this._forceTalk = params.get('talk') === '1'; // test hook: hold the PTT gate open (like auto=coin)
    // optional site config (TURN credentials, self-hosted broker): editable after deploy, absent is fine
    void this._loadConfig().then(() => {
      if (params.has('host')) void this._startAuthority(params.get('host') || undefined, params.get('name'));
      else if (params.has('join')) void this._startClient(params.get('join'), params.get('name'));
      else {
        // invite links (?room=CODE) pre-fill the join menu; the host still has to be in-game
        this._wireMenu();
        const room = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (room) document.getElementById('code').value = room.slice(0, 6);
      }
    });
  }

  async _loadConfig() {
    try {
      const res = await fetch('config.json');
      if (res.ok) setNetConfig(await res.json());
    } catch {
      // no config on a plain static host: peerjs defaults (Google STUN) apply
    }
  }

  process(dt) {
    if (this.bannerIn > 0) {
      this.bannerIn -= dt;
      if (this.bannerIn <= 0) this._hideBanner();
    }
    if (this.role === 'authority') this._tickAuthority(dt);
    else if (this.role === 'client') this._tickClient(dt);
  }

  // ---- authority ----------------------------------------------------------------------------------------------------

  async _startAuthority(code, name) {
    try {
      this.host = await hostGame({
        code,
        onMessage: (id, msg) => this._onMessage(id, msg),
        onPeerJoin: (member) => this._onPeerJoin(member),
        onPeerLeave: (id) => this._onPeerLeave(id),
      });
    } catch (e) {
      this.errors.push(`host: ${e?.message ?? e}`);
      return;
    }
    this.role = 'authority';
    this.code = this.host.code;
    // chat hub: sanitize + rate-limit + stamp the sender, then broadcast to every member tab
    this.chat = new AuthorityChat({ broadcast: (msg) => this.host.broadcast(msg) });
    this.members.set(0, { name: name || 'Host', score: 0 });
    const self = this._actorFor(0);
    this._reveal(self, 0, name || 'Host', SPAWNS[0], true);
    this.diag.role = 'authority';
    this.diag.code = this.code;
    this.diag.memberCount = 1;
    this.diag.scores[0] = 0;
    this.diag.movedFrom = [...SPAWNS[0]];
    this._showHud();
    this._attachVoice();
  }

  /** Wire the voice plugin: signaling rides the room channel, the authority stamps the sender. */
  _attachVoice() {
    this.voice = attachVoice({
      sendVoice: (toId, data) => {
        // the authority is member 0 but not a room member — stamp `from` so clients can pair it
        if (this.role === 'authority') this.host.sendTo(toId, { t: 'voice', from: 0, to: toId, data });
        else this.client?.send({ t: 'voice', to: toId, data });
      },
      getRoster: () => new Map([...this.members.keys()].map((id) => [id, this.members.get(id)?.name])),
      getMyId: () => this.youId ?? 0, // the authority is member 0 and has no youId
      getPositions: () => {
        const out = new Map();
        for (const id of this.members.keys()) {
          const actor = this._actorFor(id);
          out.set(id, [actor.position.x, actor.position.z]);
        }
        return out;
      },
      onStatus: (text) => {
        const el = document.getElementById('voiceStatus');
        if (el) el.textContent = text;
      },
      onSpeaking: (speaking) => this._relayTalk(speaking),
    }, { range: 15 });
    window.__voiceTest = this.voice; // harness hook: setTalk(), diag stays plain
    const btn = document.getElementById('voiceBtn');
    if (btn) {
      btn.addEventListener('click', () => {
        btn.disabled = true;
        void this.voice.enable(); // status text arrives via onStatus
      });
    }
    if (this._voiceParam) {
      void this.voice.enable().then(() => {
        if (btn) btn.hidden = true;
        if (this._forceTalk) this.voice.setTalk(true);
      });
    }
  }

  /** Speaking-indicator relay: only voice-activity edges cross the wire, authority-stamped like
   *  chat. The speaker marks itself locally too — its own echo is suppressed at the authority. */
  _relayTalk(speaking) {
    if (this.role === 'authority') {
      this.host.broadcast({ t: 'talk', from: 0, speaking }); // the host is member 0
      this._setTalking(0, speaking);
    } else {
      this.client?.send({ t: 'talk', speaking });
      this._setTalking(this.youId, speaking);
    }
  }

  _setTalking(id, speaking) {
    if (id === null || id === undefined) return;
    const member = this.members.get(id);
    if (member) member.talking = !!speaking;
    this.diag.talkers[id] = !!speaking;
    this._updateHud();
  }

  _onPeerJoin(member, { resumed = false } = {}) {
    // a resumed join (seat reclaimed with the welcome token) keeps its score — identity continuity;
    // position resets to a spawn slot, which is honest for a tab that may have been gone a while
    const prev = resumed ? this.leftMembers.get(member.id) : null;
    const score = prev?.score ?? 0;
    this.leftMembers.delete(member.id);
    this.members.set(member.id, { name: member.name, score });
    const spawn = SPAWNS[member.id % SPAWNS.length];
    this._reveal(this._actorFor(member.id), member.id, member.name, spawn, true);
    this.diag.memberCount = this.members.size;
    this.diag.connected = true;
    this.diag.scores[member.id] = score;
    this.host.broadcast({ t: 'event', kind: 'join', id: member.id, name: member.name, spawn });
    // the newcomer's baseline: everyone already in the room, with names and scores — plus the fresh
    // seat token that lets their next refresh reclaim this id again
    this.host.sendTo(member.id, {
      t: 'welcome', youId: member.id, token: member.token,
      players: this._playerSnapshot(), coins: this._coinSnapshot(),
    });
    // then the conversation so far: recent chat only, bounded by the hub
    this.host.sendTo(member.id, { t: 'chatBacklog', messages: this.chat.backlogList() });
  }

  _onPeerLeave(id) {
    const member = this.members.get(id);
    if (member) this.leftMembers.set(id, { name: member.name, score: member.score });
    this.members.delete(id);
    this.chat?.forget(id);
    delete this.diag.talkers[id];
    const actor = this._actorFor(id);
    if (actor) {
      this.bodies.delete(actor);
      actor.visible = false;
      actor.claimedBy = null;
      actor.clearPose(); // a returning seat must not interpolate across the departure
    }
    this.diag.memberCount = this.members.size;
    delete this.diag.scores[id];
    this.host.broadcast({ t: 'event', kind: 'leave', id });
  }

  _onMessage(id, msg) {
    // phase 1: inputs are consumed by room.js into lastInput; action requests arrive in a later phase
    if (msg.t === 'chat') {
      // the hub stamps the sender from the routing member — the client's own claim is never trusted
      const name = this.members.get(id)?.name ?? 'Guest';
      if (this.chat.route(id, name, msg.text)) this._renderChat({ from: id, name, text: msg.text });
      return;
    }
    if (msg.t === 'talk') {
      // speaking indicator: restamp the sender and relay to everyone but the speaker (who knows)
      this.host.broadcast({ t: 'talk', from: id, speaking: !!msg.speaking }, id);
      this._setTalking(id, !!msg.speaking);
      return;
    }
    if (msg.t !== 'voice') return;
    if (msg.to === 0) {
      this.voice?.handle(id, msg.data); // the authority is member 0: no room channel to route through
    } else if (this.members.has(msg.to)) {
      // route voice signaling with the sender stamped — the client's own claim is never trusted
      this.host.sendTo(msg.to, { t: 'voice', from: id, data: msg.data });
    }
  }

  _tickAuthority(dt) {
    // self moves from local keys; everyone else from the inputs their channel sent
    const sv = Input.getVector('left', 'right', 'forward', 'back');
    this._integrate(this._actorFor(0), [sv.x, sv.y], dt);
    for (const id of this.members.keys()) {
      if (id === 0) continue;
      // a stalled tab goes null → move [0,0]: it decelerates to rest instead of sliding on its
      // last input forever (friendslop expires movement at 250 ms)
      const input = this.host.room.freshInput(id);
      this._integrate(this._actorFor(id), moveVector(input?.move), dt);
    }

    // pickups: proximity only the authority checks (pure rules.scanPickup), one broadcast per coin
    const positions = new Map();
    for (const id of this.members.keys()) {
      const actor = this._actorFor(id);
      positions.set(id, [actor.position.x, actor.position.z]);
    }
    const coins = [...this.coinState].map(([id, st]) => ({ id, x: st.x, z: st.z, active: st.active }));
    for (const hit of scanPickup(positions, coins, PICKUP)) {
      const st = this.coinState.get(hit.coinId);
      st.active = false;
      st.respawnIn = COIN_RESPAWN_MS / 1000;
      const node = this.coinNodes.find((n) => n.coinId === hit.coinId);
      if (node) node.visible = false;
      const member = this.members.get(hit.playerId);
      member.score += 1;
      this.diag.scores[hit.playerId] = member.score;
      this.diag.coinsCollected += 1;
      this._playCoin(hit.coinId); // the host plays its own pickups from this tick
      this.host.broadcast({ t: 'event', kind: 'coin', coin: hit.coinId, by: hit.playerId, name: member.name, score: member.score });
      if (member.score >= WIN_SCORE) {
        this.host.broadcast({ t: 'event', kind: 'won', id: hit.playerId, name: member.name });
        this.resetIn = 3;
      }
    }

    // respawns: after COIN_RESPAWN_MS a taken coin returns at an authority-chosen spot — picked
    // clear of live players and other coins, then announced with coordinates so every tab moves it
    for (const [id, st] of this.coinState) {
      if (st.active || st.respawnIn < 0) continue;
      st.respawnIn -= dt;
      if (st.respawnIn > 0) continue;
      st.respawnIn = -1;
      st.active = true;
      const taken = [];
      for (const [oid, os] of this.coinState) if (os.active && oid !== id) taken.push([os.x, os.z]);
      for (const pos of positions.values()) taken.push(pos);
      const [x, z] = pickRespawnSpot(taken);
      st.x = x;
      st.z = z;
      const node = this.coinNodes.find((n) => n.coinId === id);
      if (node) {
        node.position.x = x;
        node.position.z = z;
        node.visible = true;
      }
      this.diag.respawns += 1;
      this.host.broadcast({ t: 'event', kind: 'respawn', coin: id, x, z });
    }

    if (this.resetIn > 0) {
      this.resetIn -= dt;
      if (this.resetIn <= 0) {
        this.resetIn = -1;
        for (const coin of this.coinNodes) coin.visible = true;
        for (const st of this.coinState.values()) { st.active = true; st.respawnIn = -1; }
        for (const member of this.members.values()) member.score = 0;
        this.leftMembers.clear(); // old scores mean nothing after a reset — resumed seats join at 0
        this.diag.scores = Object.fromEntries([...this.members.keys()].map((id) => [id, 0]));
        this.host.broadcast({ t: 'event', kind: 'round' });
      }
    }

    this.snapAcc += dt;
    if (this.snapAcc >= 1 / SNAP_HZ) {
      this.snapAcc -= 1 / SNAP_HZ;
      const players = this._playerSnapshot();
      // diagnostics for harnesses: where the authority believes every player is, right now
      this.diag.positions = Object.fromEntries(players.map((p) => [p.id, [p.x, p.z]]));
      this.host.broadcast({ t: 'snap', seq: ++this.snapSeq, players, coins: this._coinSnapshot() });
    }
  }

  _integrate(actor, move, dt) {
    // controller plugin: exponential approach toward the input target (friendslop motor model),
    // then clamp to the field — the authority owns this for everyone, clients never predict
    let body = this.bodies.get(actor);
    if (!body) {
      body = createBody();
      this.bodies.set(actor, body);
    }
    stepBody(body, { move }, dt, MOVE);
    actor.position.x = Math.max(-FIELD, Math.min(FIELD, actor.position.x + body.vx * dt));
    actor.position.z = Math.max(-FIELD, Math.min(FIELD, actor.position.z + body.vz * dt));
  }

  _playerSnapshot() {
    return [...this.members.entries()].map(([id, m]) => {
      const actor = this._actorFor(id);
      return { id, name: m.name, score: m.score, x: actor.position.x, z: actor.position.z };
    });
  }

  _coinSnapshot() {
    return [...this.coinState.entries()].map(([id, st]) => ({ id, active: st.active, x: st.x, z: st.z }));
  }

  // ---- client -------------------------------------------------------------------------------------------------------

  async _startClient(code, name) {
    try {
      this.client = await joinGame(code, name || 'Guest', { onMessage: (msg) => this._onServerMessage(msg) });
    } catch (e) {
      this.errors.push(`join: ${e?.message ?? e}`);
      return;
    }
    this.role = 'client';
    this.code = (code || '').toUpperCase();
    this.youId = this.client.youId;
    const w = this.client.welcome;
    for (const p of w.players) {
      this.members.set(p.id, { name: p.name, score: p.score });
      const actor = this._actorFor(p.id);
      const first = !actor.visible;
      this._reveal(actor, p.id, p.name, [p.x, p.z], false);
      if (first) actor.snapTo(p.x, p.z);
      else this._feedRemote(actor, p.x, p.z); // warm rows enter the interpolation buffer directly
      if (p.id === this.youId) {
        this.diag.youId = this.youId;
        this.diag.movedFrom = [p.x, p.z];
      }
    }
    for (const c of w.coins) {
      const st = this.coinState.get(c.id);
      if (st) { st.active = c.active; st.x = c.x; st.z = c.z; }
      const node = this.coinNodes.find((n) => n.coinId === c.id);
      if (node) {
        // a late joiner must see the coin where the authority last moved it, not the scene default
        if (node.position.x !== c.x || node.position.z !== c.z) {
          node.position.x = c.x;
          node.position.z = c.z;
        }
        node.visible = c.active;
      }
    }
    this.diag.seesBaseline = w.players.length;
    this.diag.memberCount = w.players.length;
    this.diag.connected = true;
    for (const p of w.players) this.diag.scores[p.id] = p.score;
    this._showHud();
    this._attachVoice();
  }

  _onServerMessage(msg) {
    if (msg.t === 'voice') {
      this.voice?.handle(msg.from, msg.data);
      return;
    }
    if (msg.t === 'talk') {
      this._setTalking(msg.from, !!msg.speaking);
      return;
    }
    if (msg.t === 'chat') {
      this._renderChat(msg);
      return;
    }
    if (msg.t === 'chatBacklog') {
      for (const m of msg.messages ?? []) this._renderChat(m);
      return;
    }
    if (msg.t === 'snap') {
      for (const p of msg.players) {
        let member = this.members.get(p.id);
        if (!member) {
          member = { name: p.name, score: 0 };
          this.members.set(p.id, member);
          this.diag.memberCount = this.members.size;
        }
        member.score = p.score;
        this.diag.scores[p.id] = p.score;
        const actor = this._actorFor(p.id);
        const first = !actor.visible;
        this._reveal(actor, p.id, member.name, [p.x, p.z], false);
        if (first) actor.snapTo(p.x, p.z);
        else this._feedRemote(actor, p.x, p.z);
      }
      for (const c of msg.coins) {
        const st = this.coinState.get(c.id);
        if (!st) continue;
        const moved = st.x !== c.x || st.z !== c.z; // snapshots resync respawned coins cheaply
        st.active = c.active;
        st.x = c.x;
        st.z = c.z;
        const node = this.coinNodes.find((n) => n.coinId === c.id);
        if (node) {
          if (moved) {
            node.position.x = c.x;
            node.position.z = c.z;
          }
          node.visible = c.active;
        }
      }
      this._updateHud();
      return;
    }
    if (msg.t !== 'event') return;
    if (msg.kind === 'join') {
      this.members.set(msg.id, { name: msg.name, score: 0 });
      this.diag.memberCount = this.members.size;
      this._reveal(this._actorFor(msg.id), msg.id, msg.name, msg.spawn, false);
    } else if (msg.kind === 'leave') {
      this.members.delete(msg.id);
      const actor = this._actorFor(msg.id);
      if (actor) {
        actor.visible = false;
        actor.claimedBy = null;
        actor.clearPose();
      }
      this.diag.memberCount = this.members.size;
      delete this.diag.scores[msg.id];
    } else if (msg.kind === 'coin') {
      const st = this.coinState.get(msg.coin);
      if (st) st.active = false;
      const node = this.coinNodes.find((n) => n.coinId === msg.coin);
      if (node) node.visible = false;
      this.diag.scores[msg.by] = msg.score;
      this.diag.coinsCollected += 1;
      this._playCoin(msg.coin); // clients play the sound the authority's event triggered
    } else if (msg.kind === 'respawn') {
      const st = this.coinState.get(msg.coin);
      if (st) { st.active = true; st.x = msg.x; st.z = msg.z; st.respawnIn = -1; }
      const node = this.coinNodes.find((n) => n.coinId === msg.coin);
      if (node) {
        node.position.x = msg.x; // the authority chose this spot; clients only mirror it
        node.position.z = msg.z;
        node.visible = true;
      }
      this.diag.respawns += 1; // every tab counts: authority picks, clients receive
    } else if (msg.kind === 'won') {
      this._banner(`${msg.name} wins the round!`);
    } else if (msg.kind === 'round') {
      for (const coin of this.coinNodes) coin.visible = true;
      for (const st of this.coinState.values()) { st.active = true; st.respawnIn = -1; }
      for (const id of Object.keys(this.diag.scores)) this.diag.scores[id] = 0;
      this._hideBanner();
    }
    this._updateHud();
  }

  _tickClient(dt) {
    if (!this.client) return;
    this.inputAcc += dt;
    if (this.inputAcc >= 1 / INPUT_HZ) {
      this.inputAcc -= 1 / INPUT_HZ;
      let move = [0, 0];
      if (this._autoCoin) move = this._steerToCoin();
      else {
        const v = Input.getVector('left', 'right', 'forward', 'back');
        move = [v.x, v.y];
      }
      this.client.send({ t: 'input', seq: ++this.inSeq, move });
    }
    // ping readout once a second: the bridge measures the round trip, the HUD just shows it
    this.pingAcc = (this.pingAcc ?? 0) + dt;
    if (this.pingAcc >= 1) {
      this.pingAcc = 0;
      const rtt = this.client.rtt?.();
      this.diag.ping = typeof rtt === 'number' ? Math.round(rtt) : null;
      const el = document.getElementById('ping');
      if (el) el.textContent = this.diag.ping === null ? 'ping —' : `ping ${this.diag.ping} ms`;
    }
  }

  // Bot steering for tests and solo practice: head for the nearest active coin. Sends a movement
  // vector like keys do — the authority still integrates it (AGENTS.md invariant 1).
  _steerToCoin() {
    const me = this.youId === null ? null : this._actorFor(this.youId);
    if (!me) return [0, 0];
    let best = null;
    let bd = Infinity;
    for (const st of this.coinState.values()) {
      if (!st.active) continue;
      const d = Math.hypot(st.x - me.position.x, st.z - me.position.z);
      if (d < bd) {
        bd = d;
        best = st;
      }
    }
    if (!best || bd < 0.001) return [0, 0];
    return [(best.x - me.position.x) / bd, (best.z - me.position.z) / bd];
  }

  // ---- shared -------------------------------------------------------------------------------------------------------

  _actorFor(id) {
    return this.actors[((id % this.actors.length) + this.actors.length) % this.actors.length];
  }

  _reveal(actor, id, name, at, authoritative) {
    actor.claimedBy = id;
    actor.name = name;
    actor.authoritative = authoritative;
    if (!actor.visible) {
      actor.visible = true;
      actor.snapTo(at[0], at[1]);
    } else if (!authoritative) {
      actor.target = [at[0], at[1]];
    }
  }

  /** Snapshot row → the actor's interpolation buffer, with a high-water diag (harnesses read it). */
  _feedRemote(actor, x, z) {
    actor.feedPose(x, z);
    if (this.diag.interpMax < actor.ibuf.size) this.diag.interpMax = actor.ibuf.size;
  }

  /** Local cosmetics on a coin pickup, played by each tab from its own copy of the scene and
   *  triggered by an authority decision (the host's tick for itself, the coin event for clients):
   *  the ZzFX blip plus a particle burst at the spot the coin actually was — respawn coords make
   *  the burst land where the fight happened. None of it crosses the wire (invariant 5); the
   *  `diag.sounds`/`diag.bursts` counters let headless gates prove the calls fired. */
  _playCoin(coinId) {
    const node = this.coinNodes.find((n) => n.coinId === coinId);
    this.tree.playSound('coin', node ? { at: node.position } : undefined);
    if (node) {
      this.vfx?.impact(node.position.x, node.position.y + 0.4, node.position.z, '#ffd166', 8);
      this.diag.bursts += 1;
    }
    this.diag.sounds += 1;
  }

  /**
   * Render one chat line (any tab: relayed messages, the authority's own echo, join backlog).
   * Sanitization runs again at display time — a renderer never trusts wire text — and output is
   * textContent only, so injected markup can't execute anywhere in the chain.
   */
  _renderChat(msg) {
    const line = chatLine(msg);
    if (!line) return;
    this.diag.chats += 1;
    const log = document.getElementById('chatLog');
    if (!log) return;
    const li = document.createElement('li');
    li.textContent = `${line.name}: ${line.text}`;
    log.appendChild(li);
    while (log.children.length > 12) log.removeChild(log.firstChild); // display cap; the backlog is longer
  }

  /** Send chat from this tab: clients put it on the wire, the authority routes its own locally. */
  _sendChat(directText) {
    let text = directText;
    const input = document.getElementById('chatInput');
    if (text === undefined) {
      text = input?.value ?? '';
      if (input) {
        input.value = '';
        input.blur(); // hand movement keys back to the game right away
      }
    }
    text = String(text).trim();
    if (!text) return false;
    if (this.role === 'authority' && this.chat) {
      const name = this.members.get(0)?.name ?? 'Host';
      if (this.chat.route(0, name, text)) this._renderChat({ from: 0, name, text });
      return true;
    }
    if (this.client) {
      this.client.send({ t: 'chat', text });
      return true; // no optimistic echo: the relayed copy is the only truth (rate limits stay honest)
    }
    return false;
  }

  // ---- menu and HUD --------------------------------------------------------------------------------------------------

  _wireMenu() {
    const $ = (id) => document.getElementById(id);
    // the engine prevents default for bound action keys on window keydown (WASD here) — without
    // this, typing "Adam" eats the a/d. Stop propagation at the field: same fix as pointer-events.
    for (const id of ['name', 'code']) $(id).addEventListener('keydown', (e) => e.stopPropagation());
    $('create').addEventListener('click', () => void this._startAuthority(null, $('name').value.trim()));
    $('joinBtn').addEventListener('click', () => void this._startClient($('code').value.trim(), $('name').value.trim()));
    $('code').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void this._startClient($('code').value.trim(), $('name').value.trim());
    });
  }

  _showHud() {
    const $ = (id) => document.getElementById(id);
    $('menu').hidden = true;
    $('hud').hidden = false;
    $('room').textContent = `room ${this.code}`;
    const ping = $('ping'); // RTT is measured toward the authority: only joiners have one to show
    if (ping) ping.hidden = !this.client;
    this._wireChat();
    this._updateHud();
  }

  _wireChat() {
    const input = document.getElementById('chatInput');
    if (!input || input._wired) return;
    input._wired = true;
    // engine preventDefaults bound action keys on window keydown — typing "wasd" in chat needs the
    // same stopPropagation fix the menu fields use (AGENTS.md sharp edge)
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') this._sendChat();
    });
    // harness hook: headless gates send chat through this instead of driving the DOM field
    window.__rallyChat = { send: (text) => this._sendChat(text) };
  }

  _updateHud() {
    const list = document.getElementById('scores');
    if (!list) return;
    list.textContent = '';
    for (const [id, m] of this.members) {
      const li = document.createElement('li');
      li.textContent = `${m.name}${id === this.youId ? ' (you)' : ''}${m.talking ? ' 🎤' : ''} — ${m.score}`;
      list.appendChild(li);
    }
    const you = this.members.get(this.youId);
    document.getElementById('you').textContent = you ? `You are ${you.name}` : '';
  }

  _banner(text) {
    const el = document.getElementById('banner');
    el.textContent = text;
    el.hidden = false;
    this.bannerIn = 3;
  }

  _hideBanner() {
    document.getElementById('banner').hidden = true;
    this.bannerIn = -1;
  }
}