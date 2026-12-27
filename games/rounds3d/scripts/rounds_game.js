import { Node3D, Input } from 'draum';
import * as THREE from 'three';
import { game } from '../game.js';
import { hostGame, joinGame, moveVector, setNetConfig } from '../vendor/net/index.js';
import { attachVoice } from '../vendor/features/voice/index.js';
import { canvasToView, ndcToCanvas } from '../vendor/features/coords/index.js'; // REQ-001: the letterbox rect math, once + unit-tested (reticle + __screenOf)
import {
  SPEED, GRAV, BULLET_GRAV, JUMP_V, PLAYER_R, PLAYER_H, GUN_Y, AIM_PLANE_Y, KILL_Y, HP, WEAPON,
  ROUND_TIME, WINS_NEEDED, OFFERS_DEFAULT, INTRO_TIME, END_TIME, DRAFT_TIME, MATCH_RESET, SUDDEN_DPS, SOLO_WAIT, LOBBY_GRACE, LOBBY_FALLBACK,
  POISON_TIME, poisonTick, EXPLODE_R, BLOCK,
  SNAP_HZ, INPUT_HZ, MAX_BULLETS, CAM_DIST, CAM_HEIGHT, CAM_SPEED, SPAWNS, slotColor, onIsland, resolveSolids, solidExit, surfaceContact, FF_ARM_T, friendlyFireHit, setActiveLevel, padAimDistance,
  snapGround, padAt, PAD_V, PAD_CD, DECKS, PILLARS, moveBasis,
} from './level.js';
import { solveLaunch, samplePath, focusConvergedAim, straightAim, otsShotVelocity, surfaceAimPoint } from './ballistics.js'; // REQ-013 mortar solve + REQ-014 OTS focus convergence + straight-trajectory re-aim + OTS crosshair aim + BUG-021 surface aim point (pure module)
import { deathLaunch } from './death_launch.js'; // REQ-023: the death-fling knock-back vector (pure module)
import { emptyRoundStats, roundFacts } from './round_stats.js'; // REQ-041: between-rounds stat ledger + facts selector (pure module)
import { stepMovement, reconcileAction, predErrBucket, hintOrigin, PRED_RECON_T } from './movement.js'; // REQ-010: the shared movement step + reconciliation (pure module); hintOrigin = BUG-015
import { TrajHint, DOTS as HINT_DOTS } from './traj_hint.js'; // REQ-013: the dotted trajectory hint
import { LEVELS, levelById } from './levels.js';
import { CARD_POOL, computeStats, cardName } from './cards.js';
import { cardArt, cardChip } from './card_face.js';
import { kindColor, PARRY_COLOR } from './bullet_view.js';
import { SKINS, HATS, DEFAULT_COSMETICS, sanitizeCosmetics, loadLocker, saveLocker, WIN_BUCKS, MATCH_BUCKS } from './cosmetics.js';
import { CHARACTERS, DEFAULT_CHAR, sanitizeChar } from './characters.js';
import { padDraftStep } from './draft_pad.js';

// Shield bubble shell — shared geometry + material for every member's bubble. depthWrite off keeps
// the transparent shell from occluding the fighter (and the rounds) inside it.
const BUBBLE_GEO = new THREE.SphereGeometry(1, 28, 18);
const BUBBLE_MAT = new THREE.MeshBasicMaterial({ color: '#9fd8ff', transparent: true, opacity: 0.3, depthWrite: false });

// Footstep stride (REQ-032): world units of grounded travel per footfall. A character's stride at
// run speed is ~2.2u — smaller reads choppy, larger drags. Used by both movement-sound sites
// (the authority's sim step and the client's prediction tick) so cadence matches everywhere.
const FOOTSTEP_STRIDE = 2.2;

// REQ-014 over-the-shoulder rig tuning. The OTS camera is a local cosmetic branch (per-tab, never
// networked): aim keeps flowing through the same additive aimP/aim fields, so invariant 5 holds.
const OTS_DIST = 4.6;         // camera sits this far BEHIND the player (u)
const OTS_HEIGHT = 2.05;      // and this far above their feet (u)
const OTS_RIGHT = 0.62;       // right-shoulder offset (u) — puts the player left of centre
const OTS_FOCUS_DEPTH = 20;   // u along the centre ray the OTS yaw converges onto (playtest #6 parallax fix)
const OTS_SENS = 0.0016;      // yaw/pitch radians per px of locked mouse movement (author: 0.0024 was spicy)
const OTS_PITCH_MIN = -1.05;  // look-down clamp (rad)
const OTS_PITCH_MAX = 1.25;   // look-up clamp (rad) — upper decks need headroom
// REQ-014 playtest #3 (author) originally biased the OTS launch pitch UP so horizon shots arced
// and carried. SUPERSEDED by the straight-trajectory revert (2026-12-19, below): the bias is 0
// and rounds fly dead along the aim ray — there is no arc to learn any more.
// Straight-trajectory revert (author playtest 2026-12-19): the ~20° up-bias existed ONLY to
// compensate BULLET_GRAV's drop (horizon aim carried). With BULLET_GRAV=0 there is no drop to
// compensate, so OTS fires dead along the aim ray — any offset would launch shots skyward.
const OTS_LAUNCH_OFFSET = 0; // rad: launch pitch = aim pitch + this (0 = straight along the ray)
const OTS_STEER = 2.6;        // right-stick steering rate in OTS (rad/s)
const OTS_FOLLOW = 14;        // camera position smoothing rate (1/s)
const OTS_CAM_R = 0.34;       // camera collision radius (pull-in off pillars/decks)

const R2 = (v) => Math.round(v * 100) / 100;
const norm2 = (v) => {
  const L = Math.hypot(v[0], v[1]);
  return L > 1e-6 ? [v[0] / L, v[1] / L] : [0, -1];
};

/**
 * Rounds 3D: an isometric card-building arena shooter. Role comes from the URL (?host=CODE /
 * ?join=CODE&name=) or the menu; ?auto=fight adds a shooting bot (tests and solo practice).
 *
 * Authority: integrates every player from the inputs they sent (self from local keys or the bot),
 * simulates bullets, decides hits/knockback/fall deaths, runs rounds and the loser card draft,
 * broadcasts events + 20 Hz snapshots. Clients send inputs at 30 Hz, mirror snapshots, react to
 * events. Invariant: clients never send positions or claims; the authority never trusts one.
 */
export class RoundsGame extends Node3D {
  role = null; // 'authority' | 'client' | null while the menu is up
  code = null;
  youId = null;
  host = null;   // authority handle from hostGame()
  client = null; // join handle on clients

  pstate = new Map(); // id -> member state (authority sim truth, client mirror)
  actors = [];
  pool = [];      // pooled bullet visuals
  bviews = new Map(); // bullet id -> pooled view; assignment is NEVER by list index (see _renderBullets)
  camNode = null;

  bullets = [];
  nextBid = 1;
  simT = 0;

  phase = 'menu'; // menu | lobby | intro | round | end | draft | matchend
  phaseT = 0;
  lobbyT = 0;
  _lobbyT = LOBBY_FALLBACK; // REQ-043: lobby anti-stall clock (auto-pick stragglers + roll on)
  roundN = 0;
  roundT = 0;
  sudden = false;
  winnerId = null;
  losers = [];
  offers = new Map();      // authority: id -> offered card ids (emptied on pick)
  cfg = null;              // match settings { wins, offers } — host picks in the menu; clients mirror via snapshots
  pickedDraft = new Set(); // authority: ids that picked this draft
  seenPicks = new Map();   // authority: id -> Set of request ids (dedup, invariant 4)

  snapAcc = 0;
  inputAcc = 0;
  inSeq = 0;
  snapSeq = 0;
  pickSeq = 0;

  camAz = 0; // local cosmetic camera azimuth — never networked
  camZoom = 1; // local cosmetic wheel zoom (0.55–2.4× of the base rig); never networked
  // REQ-014 view state — all local cosmetic (the camera is per-tab), never networked.
  viewMode = 'iso'; // 'iso' (default) | 'ots' over-the-shoulder
  otsYaw = 0;   // OTS camera yaw (rad); the character's facing follows via the aim→yaw authority path
  otsPitch = 0; // OTS camera pitch (rad), clamped to [OTS_PITCH_MIN, OTS_PITCH_MAX]
  otsLocked = false; // pointer lock engaged (OTS only)
  _otsBase = null;   // smoothed OTS camera base (the actor-follow point) {x,y,z}; null = snap next frame
  ptr = { x: 0, y: 0 };
  canvas = null;
  _ray = new THREE.Raycaster();
  _ndc = new THREE.Vector2();
  _respawnSnap = false; // client: snap actors on the first snapshot after round_start
  // REQ-010 client-side prediction (local guess only — invariant 1: the authority stays truth):
  // pred = the predicted movement state (same shape stepMovement mutates), predRecon = the pending
  // blend correction, _lastSend = the input prediction integrates with (set at each 60 Hz send)
  pred = null;
  predRecon = null;
  _lastSend = null;
  _padAimMag = 0; // REQ-015: right-stick deflection magnitude (0..1) from the last _padAim() call

  locker = null;     // this tab's cosmetic locker (bucks, owned, equipped) — load in ready()
  cosSeq = 0;        // request ids for {t:'cos'} action requests (dedup by rid, invariant 4)
  charSeq = 0;       // request ids for {t:'ch'} action requests (same dedup discipline)
  myOffers = [];     // client: cards offered to me this draft
  _botPicked = false;
  botPrev = new Map(); // bot: id -> last-seen foe position (velocity estimate for lead shots)
  _auto = false;

  errors = [];
  diag = null;

  ready() {
    this.actors = this.tree.getNodesInGroup('player').sort((a, b) => a.index - b.index);
    this.pool = this.tree.getNodesInGroup('bullet');
    this.vfx = this.tree.getNodesInGroup('vfx')[0] ?? null; // pooled combat FX — cosmetic, local per tab
    this.juice = this.tree.getNodesInGroup('juice')[0] ?? null; // round-start pulses + sudden-death rim (§E) — cosmetic, local per tab
    this.hint = this.tree.getNodesInGroup('hint')[0] ?? null; // REQ-013 trajectory hint — cosmetic, local per tab
    this.sky = this.tree.getNodesInGroup('sky')[0] ?? null; // procedural space dome — render-only, cycles per round (REQ-024/029)
    this.camNode = this.tree.getNodesInGroup('camera')[0] ?? null;
    // shield bubbles: one translucent shell per member, shown whenever that member's block is live.
    // Purely display — authority truth (blockUntil) and the client mirror (snapshot bl bit) both feed
    // it; the sim alone decides whether a bubble exists and what it catches (invariant 2).
    this.bubbleGroup = new THREE.Group();
    this.add(this.bubbleGroup);
    this.bubbles = new Map();

    this.diag = {
      role: null, code: null, youId: null, connected: false, memberCount: 0,
      phase: 'menu', roundN: 0, wins: {}, hp: {}, builds: {}, kills: 0,
      bulletsFired: 0, maxBulletsSeen: 0, seesBaseline: 0, movedFrom: null, positions: null, caught: 0, blocks: 0, reloads: 0, lastJoinPhase: null, wn: null, of: null, lv: null,
      feed: 0, // POLISH-PLAN §E: kill-feed lines this tab has rendered (gate hook — DOM entries expire)
      arcShots: 0, arcRise: 0, // REQ-013 gate hooks: ballistic rounds fired + the highest arc rise
      // above a muzzle (authority-only facts; e2e asserts both after a fight leg)
      hintDots: 0, // REQ-013 gate hook: trajectory-hint dots currently rendered on THIS tab (e2e)
      boomsGround: 0, // gate hook: explosive rounds that detonated on a GROUND surface (deck/floor)
      // — the author playtest caught them chipping silently there while pillars/players exploded
      launches: 0, // REQ-023 gate hook: deaths that armed a death-fling knock-back (authority-only)
      muzzleSpawns: 0, // gate hook (author playtest 2026-12-19): volleys spawned at the rigged gun's world muzzle, not the body center (authority-only)
      viewMode: 'iso', otsLocked: false, // REQ-014 gate hooks: the active camera mode + pointer-lock state
      spect: null, pickAckOk: 0, pickAckNo: 0, rigsBuilt: 0, rigsFailed: 0, rigsLastError: null, talkers: {}, cos: {}, chars: {}, bucks: 0, warpMax: 0, interpMax: 0, roundStartResets: 0, movedPath: {}, sandbox: false, dummies: 0, errors: this.errors,
      // REQ-007/008 gates: the draft timer actually started at the configured time (authority),
      // the mirrored draft time (every tab) and the countdown ticks/GO flashes (every tab)
      dft: null, draftStartT: null, countTicks: 0, countGo: 0,
      // REQ-011 gate: the LOCAL player's avatar animation layering — base state, active overlay,
      // overlays fired while moving (the un-gated path), and the freeze tripwire (a one-shot clip
      // ever becoming the base state = the old leg-freeze bug; must stay 0). Render-only.
      anim: { base: null, overlay: null, shotMoving: 0, freeze: 0 },
      // REQ-010 gate: client-side prediction health — steps integrated, worst reconciliation error,
      // and the snap/blend/defer decision counts (plain diagnostics: the harness reads them).
      // BUG-011: errMax is fidelity-only — divergence measured while the authority's truth was FRESH;
      // errMaxStale books the authority-lag divergence (report-only, never gated: it is environment,
      // not prediction). The split edge is PRED_DEFER_GAP, unit-pinned via predErrBucket.
      pred: { steps: 0, errMax: 0, errMaxStale: 0, snaps: 0, blends: 0, defers: 0 },
    };
    window.__rounds3d = this.diag;

    const params = new URLSearchParams(location.search);
    this._auto = params.get('auto') === 'fight';
    this._voiceParam = params.get('voice') === '1'; // auto-enable voice (tests)
    this._forceTalk = params.get('talk') === '1';   // hold the PTT gate open (tests)
    // Match settings: how many rounds a match runs to and how many cards each loser drafts from.
    // URL params win, then the host's remembered pick, then defaults. The host's menu re-picks and
    // persists; clients adopt whatever their room broadcasts (snap scalars wn/of — additive).
    const cfgNum = (raw, dflt, lo, hi) => {
      const n = Math.round(Number(raw));
      return raw == null || !Number.isFinite(n) ? dflt : Math.min(hi, Math.max(lo, n));
    };
    // REQ-016: look sensitivity is a fractional multiplier — cfgNum rounds, which would snap the
    // slider to integers. Same URL-param-then-savedCfg-then-default precedence as the rest of cfg.
    const cfgFloat = (raw, dflt, lo, hi) => {
      const n = Number(raw);
      return raw == null || !Number.isFinite(n) ? dflt : Math.min(hi, Math.max(lo, n));
    };
    let savedCfg = null;
    try { savedCfg = JSON.parse(localStorage.getItem('rounds3d_cfg') ?? 'null'); } catch { /* private mode */ }
    this.cfg = {
      wins: cfgNum(params.get('wins') ?? savedCfg?.wins, WINS_NEEDED, 1, 10),
      offers: cfgNum(params.get('offers') ?? savedCfg?.offers, OFFERS_DEFAULT, 1, 6),
      // REQ-007: how long the losers get to pick a card. Same path as wins/offers — URL param,
      // then the host's remembered pick, then the default; clients adopt the room's via the
      // additive `dft` snapshot scalar (they never run the draft timer — the authority does).
      draftT: cfgNum(params.get('draftT') ?? savedCfg?.draftT, DRAFT_TIME, 5, 60),
      level: levelById(params.get('level') ?? savedCfg?.level).id, // unknown ids fall back to the first level
      ch: sanitizeChar(params.get('char') ?? savedCfg?.ch), // character pick: the select screen's choice, persisted
      // REQ-005: rotate the arena every round (author: "the levels should change every round").
      // Default ON; ?rotate=0 or the menu checkbox opts out. Persisted with the rest of cfg.
      rotate: params.get('rotate') != null ? params.get('rotate') !== '0' : (savedCfg?.rotate ?? true),
      // REQ-016: look-sensitivity multiplier (mouse + stick) applied live in OTS. Local setting —
      // never broadcast; each tab owns its own. Slider in the menu writes it, ?sens= overrides.
      sens: cfgFloat(params.get('sens') ?? savedCfg?.sens, 1, 0.4, 2.5),
      // 2026-12-19: invert the vertical look axis (mouse AND right stick share it). Default off;
      // `=== true` keeps it off for saved cfgs predating the key. Local-only, never broadcast —
      // look input is the player's own; the authority never sees pitch sign.
      invertY: params.get('invertY') != null ? params.get('invertY') !== '0' : (savedCfg?.invertY === true),
      // 2026-12-19: pause-menu volume sliders. sfxVol scales every playSound live (combat + stings);
      // musicVol persists for the track when it lands. Both local-only (rounds3d_cfg), never broadcast.
      sfxVol: cfgFloat(params.get('sfxVol') ?? savedCfg?.sfxVol, 1, 0, 1),
      musicVol: cfgFloat(params.get('musicVol') ?? savedCfg?.musicVol, 1, 0, 1),
    };
    this.diag.wn = this.cfg.wins;
    this.diag.of = this.cfg.offers;
    this.diag.dft = this.cfg.draftT;
    this.diag.sens = this.cfg.sens;
    this.diag.invertY = this.cfg.invertY;
    this.diag.sfxVol = this.cfg.sfxVol;
    this.diag.musicVol = this.cfg.musicVol;
    this.sandbox = false; // test range: solo authority, dummy targets, instant cards, no round flow
    this.shooterOn = false; // shooter dummy OFF by default (author call 2026-12-16) — the panel opts in
    window.__testDraft = null; // set in _sandboxStart: render real card faces without a live draft
    // arena: this tab starts on the Ring (the scene's default variant); the authority's pick applies
    // immediately and clients adopt it from the snapshot `lv` scalar — same data, same swap everywhere
    this.arenaNodes = this.tree.getNodesInGroup('arena') ?? [];
    this._arenaId = null;
    this._applyArena(this.cfg.level);
    this.canvas = document.querySelector('canvas');
    // RMB is the block button: never let the browser menu steal it mid-duel
    this.canvas?.addEventListener('contextmenu', (e) => e.preventDefault());
    // wheel zooms the orbit rig — local cosmetic like Q/E; aiming keeps working at any zoom
    // because the aim ray is cast through the real camera wherever it sits
    this.canvas?.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.camZoom = Math.min(2.4, Math.max(0.55, this.camZoom * (e.deltaY > 0 ? 1.12 : 1 / 1.12)));
    }, { passive: false });
    window.addEventListener('pointermove', (e) => {
      this.ptr.x = e.clientX;
      this.ptr.y = e.clientY;
      const xh = document.getElementById('xh');
      if (xh && !document.getElementById('hud')?.hidden) {
        // The engine letterboxes and transform-scales the stage, so client px are NOT hud units:
        // map through the canvas rect or the reticle drifts by the letterbox bars in any window
        // that isn't exactly 16:9. (The aim ray below already maps correctly.)
        const r = this.canvas?.getBoundingClientRect();
        if (r && r.width > 0 && r.height > 0) {
          const [vx, vy] = canvasToView(e.clientX, e.clientY, r, game.view); // REQ-001: plugin reticle math
          xh.style.left = `${vx}px`;
          xh.style.top = `${vy}px`;
        }
      }
    });

    // REQ-014 pointer-lock mouse-look. Lock is requested on toggle (or by a click while disengaged —
    // ESC always releases); while locked, movementX/Y drives the OTS yaw/pitch. The .unlocked class
    // on #hud shows the "click to engage" hint so a dropped lock is never a dead input.
    document.addEventListener('pointerlockchange', () => {
      this.otsLocked = document.pointerLockElement === this.canvas;
      const hud = document.getElementById('hud');
      hud?.classList.toggle('unlocked', this.viewMode === 'ots' && !this.otsLocked);
      this.diag.otsLocked = this.otsLocked;
    });
    window.addEventListener('mousemove', (e) => {
      if (this.viewMode !== 'ots' || !this.otsLocked) return;
      // REQ-016: cfg.sens scales both axes live (author: default felt spicy; menu slider adjusts it)
      const sens = OTS_SENS * (this.cfg?.sens ?? 1);
      this.otsYaw -= e.movementX * sens; // author playtest: mouse right must turn right (was reversed L-R)
      // 2026-12-19: cfg.invertY flips the vertical axis (mouse + stick share the sign).
      const pySign = this.cfg?.invertY ? -1 : 1;
      this.otsPitch = Math.max(OTS_PITCH_MIN, Math.min(OTS_PITCH_MAX, this.otsPitch - pySign * e.movementY * sens));
    });
    this.canvas?.addEventListener('click', () => {
      // re-engage after ESC (the click that re-engages also fires one round — harmless)
      if (this.viewMode === 'ots' && !this.otsLocked) this._requestLock();
    });

    // the locker lives in every tab (host/join included) — wire it once, before anything else
    this._wireLocker();
    this._wireSandbox();
    // pause menu (ESC): in-match settings — look feel + volume. Wired in EVERY tab (not just the
    // lobby branch below) so it's available once the HUD is up.
    this._wirePause();
    // SFX volume: scale every playSound by cfg.sfxVol, live. The trace records the sound NAME only
    // (tree.playSound), so this scaling never touches the e2e sound assertions; custom SFX added to
    // game.js's table ride the same slider. Music gets its own slider (cfg.musicVol) when a track lands.
    {
      const origPlaySound = this.tree.playSound.bind(this.tree);
      this.tree.playSound = (name, opts = {}) =>
        origPlaySound(name, { ...opts, volume: (opts.volume ?? 1) * (this.cfg?.sfxVol ?? 1) });
    }

    // optional site config (TURN credentials, self-hosted broker): editable after deploy, absent is fine
    void this._loadConfig().then(() => {
      if (params.has('host')) void this._startAuthority(params.get('host') || undefined, params.get('name'));
      else if (params.has('join')) void this._startClient(params.get('join'), params.get('name'));
      // sandbox: URL param (e2e, dev) or the localStorage cfg mirror — playtests boot with neither a
      // URL nor a room (draum playtest pages carry no query), so the cfg is their only door in.
      // One-shot: the flag is stripped right after reading, so a stray sandbox:true can never strand
      // a player in practice mode on every later boot (wins/offers/level survive the strip).
      else if (params.has('sandbox') || savedCfg?.sandbox === true) {
        if (savedCfg?.sandbox === true) {
          try { localStorage.setItem('rounds3d_cfg', JSON.stringify({ ...savedCfg, sandbox: undefined })); } catch { /* private mode */ }
        }
        void this._startAuthority(undefined, params.get('name') || 'Tester', { sandbox: true });
      }
      else {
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
    // a tick crash must be loud: record it for the harness instead of vanishing into the engine trace
    try {
      this.simT += dt;
      // rig build status refreshes once a second: the harness asserts every slot loaded its avatar
      this._rigAcc = (this._rigAcc ?? 0) + dt;
      if (this._rigAcc >= 1) {
        this._rigAcc = 0;
        let built = 0;
        let failed = 0;
        for (const a of this.actors) {
          if (a.avatar?.built) built += 1;
          if (a._buildFailed) failed += 1;
          if (!this.diag.rigsLastError && a._buildError) this.diag.rigsLastError = a._buildError;
        }
        this.diag.rigsBuilt = built;
        this.diag.rigsFailed = failed;
      }
      if (Input.isActionJustPressed('view')) this._toggleView(); // REQ-014: C / pad Y flips iso <-> over-the-shoulder
      this._orbitCamera(dt);
      this._padVoice(); // edge-driven pad talk/mute rides the same tick as everything else
      this._updateBubbles();
      // speaking members get a lively jaw: the plugin reports edges, so oscillate the level here
      for (const [id, m] of this.pstate) {
        if (!m.talking) continue;
        const actor = this._actorFor(id);
        if (actor) actor.mouthTarget = 0.45 + 0.5 * Math.abs(Math.sin(this.simT * 9 + id * 1.3));
      }
      // cosmetics + character: apply whenever a member's equipped look changed (uniform across all tabs)
      const dancing = this.phase === 'end' || this.phase === 'draft'; // survivors dance while losers draft
      for (const [id, m] of this.pstate) {
        const actor = this._actorFor(id);
        if (!actor) continue;
        // character swap: the member's `ch` rides snapshots; rebuild the slot's body when it differs
        const ch = sanitizeChar(m.ch);
        if (actor.charId !== ch) void actor.setCharacter(ch);
        this.diag.chars[id] = ch; // QA hook: harnesses prove every tab agrees on every body
        if (!actor.avatar?.built) continue;
        // REQ-011 gate mirror: the LOCAL player's animation layering (render-only, invariant-6 —
        // no version bump). Every frame, before the cosmetics dedup continue below. Noodle has no
        // animDiag, so the field simply stays null there.
        if (id === (this.youId ?? 0) && actor.avatar?.animDiag) this.diag.anim = actor.avatar.animDiag;
        // the guard key includes the character (a fresh body needs cosmetics re-applied), but the
        // diag.cos mirror stays the cosmetics-only key the locker gate asserts; char rides diag.chars
        const cosKey = `${m.cos?.skin ?? 'classic'}:${m.cos?.hat ?? '-'}`;
        const key = `${cosKey}:${ch}`;
        if (actor._cosApplied === key) continue;
        actor._cosApplied = key;
        actor.avatar.applyCosmetics(m.cos);
        this.diag.cos[id] = cosKey;
        // shield loop + dance: render-only mirrors of authority state (block bit on clients, live
        // clock on the authority tab) — both are pure presentation, nothing here changes the sim
        const blockOn = this.role === 'authority' ? (m.blockUntil ?? -1) > this.simT : !!m.blOn;
        actor.avatar.playBlock?.(blockOn && m.alive && !m.spect);
        actor.avatar.playDance?.(dancing && m.alive && !m.spect);
      }
      if (this.role === 'authority') this._tickAuthority(dt);
      else if (this.role === 'client') this._tickClient(dt);
      this._vitalsWatch(); // REQ-032: heal pings, poison bubbles, low-HP heartbeat — local tab only
      this._updateHint(); // REQ-013: the dotted trajectory hint — per frame, local per tab
    } catch (e) {
      if (this.errors.length < 8) this.errors.push(`tick: ${e?.message ?? e}`);
    }
  }

  /**
   * REQ-013 trajectory hint (piece 3): the local player's own aiming aid — a dotted arc showing
   * the FIRST THIRD of the mortar path to the current aim point. Purely local per tab (invariant
   * 5): every screen solves and draws its own hint from its own cursor/stick/bot aim state,
   * exactly like the reticle — zero wire. The solve uses the local weapon's current speed (the
   * authority has live stats; clients compute from their mirrored cards), so speed cards reshape
   * the hint for free. Hidden whenever there's nothing to hint: not in the round phase, dead,
   * spectating, no resolved aim point, or out of solve range (the shot would fly straight).
   */
  _updateHint() {
    const hint = this.hint;
    if (!hint) return;
    // 2026-12-19 (author): no trajectory hint in third-person — the on-screen CROSSHAIR is the
    // aim indicator there, and the dotted tracer read as a stale "arch" that didn't match the
    // round's flight. Iso keeps its straight aim tracer (the cursor is the aim in that view).
    if (this.viewMode === 'ots') { hint.hide(); this.diag.hintDots = 0; return; }
    const id = this.youId ?? 0; // the authority is member 0 and has no youId
    const m = this.pstate.get(id);
    const ap = this._localAim ?? null;
    // Both modes preview a STRAIGHT line now (2026-12-19 trajectory revert): OTS traces the aim
    // ray (no ground point needed), iso traces the line from the muzzle to the cursor's aim point.
    const otsDirect = this.viewMode === 'ots' && Number.isFinite(this.otsPitch);
    if (!m || !m.alive || m.spect || this.phase !== 'round'
      || (!otsDirect && (!Array.isArray(ap) || ap.length !== 3))) {
      hint.hide();
      this.diag.hintDots = 0;
      return;
    }
    const w = m.stats?.w ?? computeStats(m.cards ?? []).w;
    // BUG-015: the arc must originate from where the character RENDERS. Client tabs draw the
    // local player from prediction (leads the authoritative mirror by ~1 RTT); seeding the hint
    // from the mirror (m.x/y/z) made the arch + bullet origin visibly trail the character on
    // client tabs (P2 playtest). hintOrigin picks pred when prediction drives this member, else
    // the mirror row (authority / fallback). State checks above stay on `m` (not position).
    const src = hintOrigin(this.pred, m, this.youId === id);
    const ox = src.x, oy = src.y + GUN_Y, oz = src.z;
    let hvx, hvy, hvz, tEnd;
    if (otsDirect) {
      // Preview the REAL launch — the horizontal yaw rides the SAME resolved aim the shot sends
      // (this._otsAim2D: the focus-depth-converged yaw from _aimDir, or the pad's direction), so
      // the dots trace the straight line the round actually flies at EVERY pitch (playtest #6:
      // converging onto the ground-hit point made the preview swing sideways below the horizon).
      // Vertical is the aim pitch itself (OTS_LAUNCH_OFFSET is 0 now — straight along the ray).
      // Falls back to otsYaw before the first input tick.
      const conv = this._otsAim2D;
      const yaw = (Array.isArray(conv) && conv.length === 2 && Number.isFinite(conv[0]) && Number.isFinite(conv[1]))
        ? Math.atan2(conv[0], conv[1])
        : this.otsYaw;
      const lp = this.otsPitch + OTS_LAUNCH_OFFSET;
      const cp = Math.cos(lp);
      hvx = Math.sin(yaw) * cp * w.speed;
      hvy = Math.sin(lp) * w.speed;
      hvz = Math.cos(yaw) * cp * w.speed;
      tEnd = Math.max(0.15, Math.min(1.2, 14 / w.speed)); // ~14u of flight, clamped for slow/fast weapons
    } else {
      // Straight-trajectory era (2026-12-19 revert): there is no mortar arc to solve — preview the
      // straight line the round actually flies, aimed AT the cursor's aim point. straightAim gives
      // velocity toward ap at weapon speed; samplePath under BULLET_GRAV=0 draws it dead straight
      // (same ~14u tracer window as OTS). The old code hid the hint when the solver declined; a
      // straight aim tracer keeps the preview useful now that every round flies flat.
      const v = straightAim(ox, oy, oz, ap[0], ap[1], ap[2], w.speed);
      if (!v) { hint.hide(); this.diag.hintDots = 0; return; } // aim point at the muzzle: nothing to trace
      hvx = v.vx; hvy = v.vy; hvz = v.vz;
      tEnd = Math.max(0.15, Math.min(1.2, 14 / w.speed));
    }
    hint.setPath(samplePath(ox, oy, oz, hvx, hvy, hvz, BULLET_GRAV, tEnd, HINT_DOTS));
    this.diag.hintDots = HINT_DOTS;
  }

  /** Swap the live arena: physics bindings + scene visibility, both from the shared level data —
   *  one scalar crosses the wire (`lv`), no per-node sync (invariant 5). Unknown ids degrade to the
   *  first level identically in every tab. */
  _applyArena(id) {
    const lv = setActiveLevel(id);
    this._arenaId = lv.id;
    for (const n of this.arenaNodes) n.visible = n.name === `Arena_${lv.id}`;
    this.diag.lv = lv.id;
  }

  // ---- local cosmetics: the orbit camera (each tab turns its own view; nothing is networked) ----

  _orbitCamera(dt) {
    if (!this.camNode) return;
    if (this.viewMode === 'ots') { this._otsCamera(dt); return; } // REQ-014: over-the-shoulder branch
    let d = 0;
    if (Input.isActionPressed('camleft')) d += 1;
    if (Input.isActionPressed('camright')) d -= 1;
    if (d !== 0) this.camAz += d * CAM_SPEED * dt;
    const z = this.camZoom; // scale the whole rig: distance AND height, so the isometric angle survives zoom
    this.camNode.position.set(Math.sin(this.camAz) * CAM_DIST * z, CAM_HEIGHT * z, Math.cos(this.camAz) * CAM_DIST * z);
    this.camNode.lookAt(0, 1, 0);
  }

  /** REQ-014: over-the-shoulder rig. The camera sits behind/above/right of the local player facing
   *  otsYaw/otsPitch, follows smoothly, and pulls in off pillars/decks so geometry never fills the
   *  screen. Local only — the character's facing follows through the aim→yaw authority path (in OTS
   *  the aim is the centre ray, which points where the camera looks). */
  _otsCamera(dt) {
    const me = this.pstate.get(this.youId ?? 0);
    if (!me) return;
    // right-stick steering (pad) — the same job mouse-look does for KB/mouse; getVector y is +down
    const sv = Input.getVector('aimleft', 'aimright', 'aimup', 'aimdown');
    if (sv.x !== 0 || sv.y !== 0) {
      // REQ-016: same sens multiplier as the mouse — stick and mouse share one "look speed" setting
      const sens = OTS_STEER * (this.cfg?.sens ?? 1);
      this.otsYaw -= sv.x * sens * dt; // author playtest: stick right must turn right (was flipped, same as mouse)
      // 2026-12-19: cfg.invertY flips the vertical axis (mouse + stick share the sign).
      const pySign = this.cfg?.invertY ? -1 : 1;
      this.otsPitch = Math.max(OTS_PITCH_MIN, Math.min(OTS_PITCH_MAX, this.otsPitch - pySign * sv.y * sens * dt));
    }
    // The camera tracks the actor's RENDERED position — on client tabs that is the ibuf-interpolated
    // pose the mesh is actually drawn at (INTERP_DELAY behind the newest snapshot), not the raw pstate
    // row. Following pstate made the character slide and jitter against this close camera whenever
    // speed or direction changed (author playtest: "animations look jittery when moving"). On the
    // authority tab actor.position IS the sim position (set each tick), so this is a no-op there.
    const actor = this._actorFor(this.youId ?? 0);
    const ax = actor?.position ? actor.position.x : me.x;
    const ay = actor?.position ? actor.position.y : me.y;
    const az = actor?.position ? actor.position.z : me.z;
    const sy = Math.sin(this.otsYaw), cy = Math.cos(this.otsYaw);
    // REQ-014 playtest #3 (choppy panning): the camera is a SMOOTHED BASE (the actor's rendered
    // position — ibuf pose on clients, sim pos on the authority) plus an INSTANT orbit offset
    // (behind / above / right of the base, from otsYaw). Smoothing the whole shoulder point made the
    // view direction snap with the mouse while the camera body lagged its own orbit — "mouse smooth
    // fighting something". Splitting them: rotation is rigid (instant orbit), movement-follow stays
    // smooth (exponential base). The base still tracks the RENDERED pose, so the jitter fix holds.
    if (!this._otsBase) this._otsBase = { x: ax, y: ay, z: az };
    else {
      const k = Math.min(1, dt * OTS_FOLLOW);
      this._otsBase.x += (ax - this._otsBase.x) * k;
      this._otsBase.y += (ay - this._otsBase.y) * k;
      this._otsBase.z += (az - this._otsBase.z) * k;
    }
    // desired shoulder point: behind (-forward), above, offset right — offset applied INSTANTLY.
    // Sign: (−cy, +sy) is the player's RIGHT (verified against the three.js lookAt basis at four
    // yaws); the old (cy, −sy) rode the LEFT shoulder, putting the player right of centre — the
    // opposite of this constant's documented intent — and flipping every parallax offset to the
    // right side of the crosshair (author playtest #5).
    const tx = this._otsBase.x - sy * OTS_DIST - cy * OTS_RIGHT;
    const ty = this._otsBase.y + OTS_HEIGHT;
    const tz = this._otsBase.z - cy * OTS_DIST + sy * OTS_RIGHT;
    // camera collision: march from the player's head toward the shoulder point and stop just before
    // the first pillar/deck intrusion (last safe sample wins) so the camera never clips through
    const hx = ax, hy = ay + PLAYER_H * 0.85, hz = az;
    let cx = tx, cyy = ty, cz = tz;
    const STEPS = 10;
    for (let i = 1; i <= STEPS; i++) {
      const t = i / STEPS;
      const px = hx + (tx - hx) * t;
      const py = hy + (ty - hy) * t;
      const pz = hz + (tz - hz) * t;
      if (this._otsBlocked(px, py, pz)) break;
      cx = px; cyy = py; cz = pz;
    }
    this.camNode.position.set(cx, cyy, cz);
    // look along yaw/pitch: forward = [sin(yaw)cos(pitch), sin(pitch), cos(yaw)cos(pitch)]
    const cp = Math.cos(this.otsPitch), sp = Math.sin(this.otsPitch);
    this.camNode.lookAt(cx + sy * cp * 10, cyy + sp * 10, cz + cy * cp * 10);
    this.diag.otsYaw = this.otsYaw;
    this.diag.otsPitch = this.otsPitch;
  }

  /** Camera-collision probe: is a point inside a pillar (below its top) or a deck slab? */
  _otsBlocked(x, y, z) {
    const R = OTS_CAM_R;
    for (const b of PILLARS) {
      if (y < b.h && Math.abs(x - b.x) < b.hw + R && Math.abs(z - b.z) < b.hd + R) return true;
    }
    for (const b of DECKS) {
      if (y < b.h && Math.abs(x - b.x) < b.hw + R && Math.abs(z - b.z) < b.hd + R) return true;
    }
    return false;
  }

  /** REQ-014: flip iso <-> over-the-shoulder. OTS grabs pointer lock for mouse-look and swaps the
   *  cursor reticle for the static crosshair; iso releases it. Purely local (zero wire). */
  _toggleView() {
    const hud = document.getElementById('hud');
    if (this.viewMode === 'iso') {
      const me = this.pstate.get(this.youId ?? 0);
      this.otsYaw = me?.yaw ?? this.camAz; // start behind the player, facing their way
      this.otsPitch = 0; // crosshair starts on the horizon — the launch offset (+30°) gives the arc
      this._otsBase = null; // snap the smoothed base onto the actor on the first frame (REQ-014 #3)
      this.viewMode = 'ots';
      hud?.classList.add('ots');
      this._requestLock();
    } else {
      this.viewMode = 'iso';
      hud?.classList.remove('ots');
      hud?.classList.remove('unlocked');
      if (document.pointerLockElement) document.exitPointerLock();
    }
    this.diag.viewMode = this.viewMode;
  }

  _requestLock() {
    try { this.canvas?.requestPointerLock?.(); } catch { /* browser refused — the hint guides a click */ }
  }

  /** Screen-space move (x right, y up-screen) rotated into world space by my camera azimuth.
   *  REQ-014: the OTS rig looks along the OPPOSITE-sign azimuth to iso — it rides otsYaw + PI so
   *  screen-up W maps to the OTS camera's forward (the old camAz basis ran the controls backwards
   *  in third person); iso passes camAz verbatim. */
  _screenToWorld(sx, sy) {
    const az = this.viewMode === 'ots' ? this.otsYaw + Math.PI : this.camAz;
    return moveBasis(sx, sy, az);
  }

  /** Draw every live block bubble. The shell is the visibility layer the split-second window always
   *  needed: authority reads its own sim truth, clients read the snapshot `bl` bit (a ≤50 ms overshoot
   *  at 20 Hz — invisible). Big Shield's wider radius rides stats; the subtle breathing reads "live"
   *  instead of "flashed". Render-only, local per tab (invariant 5). */
  _updateBubbles() {
    for (const [id, m] of this.pstate) {
      const lit = m.alive && !m.spect &&
        (this.role === 'authority' ? m.blockUntil > this.simT : !!m._blSeen);
      let b = this.bubbles.get(id);
      if (!lit) {
        if (b) b.visible = false;
        continue;
      }
      if (!b) {
        b = new THREE.Mesh(BUBBLE_GEO, BUBBLE_MAT);
        this.bubbleGroup.add(b);
        this.bubbles.set(id, b);
      }
      const actor = this._actorFor(id);
      if (actor) b.position.set(actor.position.x, actor.position.y + GUN_Y * 0.8, actor.position.z);
      b.scale.setScalar(BLOCK.r * (m.stats.p.blockR ?? 1) * (1 + 0.04 * Math.sin(this.simT * 26)));
      b.visible = true;
    }
  }

  /** Pad talk/mute shim for the voice plugin (gamepad-only; the plugin's own KeyV/KeyM DOM listeners
   *  stay untouched, so keyboard and pad work side by side). Talk is hold-to-talk (edge both ways);
   *  select toggles mute — the one pad button no combat binding claims. Called from process(dt):
   *  reading Input outside a game tick throws. */
  _padVoice() {
    const v = this.voice;
    if (!v) return;
    const talk = Input.isActionPressed('talk');
    if (talk !== !!this._padTalkHeld) {
      this._padTalkHeld = talk;
      v.setTalk(talk); // re-gates the media track; diag.talk mirrors it
    }
    if (Input.isActionJustPressed('mute')) {
      v.muted = !v.muted;
      v.setTalk(v.talk); // setTalk re-applies the gate with the new mute state
    }
  }

  /** Right-stick aim when the stick is off deadzone, else null: absolute twin-stick mapping — the
   *  stick vector rides the same camera basis as movement (up = up-screen), so what you see is
   *  where you shoot even after orbiting. The analog magnitude (0..1) is kept in `this._padAimMag`
   *  so the synthesized aim point's DISTANCE scales with the deflection (REQ-015); direction is unit. */
  _padAim() {
    // REQ-014: in OTS the right stick steers the camera (see _otsCamera) instead of synthesizing an
    // absolute aim — the centre ray owns aiming while over-the-shoulder.
    if (this.viewMode === 'ots') { this._padAimMag = 0; return null; }
    const v = Input.getVector('aimleft', 'aimright', 'aimup', 'aimdown');
    if (v.x === 0 && v.y === 0) { this._padAimMag = 0; return null; } // stick centred: cursor aim rules
    // getVector's y is positive DOWN (stick down); _screenToWorld wants positive UP-screen
    // REQ-015: keep the analog magnitude (how far the stick is deflected, 0..1) so the aim point the
    // stick synthesizes scales its distance — light push aims close, full push aims far. Direction is
    // unchanged (same camera basis); only the synthesized RANGE rides the magnitude now.
    this._padAimMag = Math.min(1, Math.hypot(v.x, v.y));
    return norm2(this._screenToWorld(v.x, -v.y));
  }

  /** World aim direction from my cursor: ray through the pointer onto the aim plane — or onto a deck
   *  top when one is under the cursor (nearer hit wins). EVERY cursor hit records a 3D point in
   *  this._aimP so the shot pitches to where the cursor actually points: author note #5 (2026-12-16)
   *  caught the gap — aiming at a GROUNDED player from a deck still fired flat (muzzle 1.95u over a
   *  1.6u capsule = over the head), because only deck-hover set a point. */
  _aimDir(me) {
    const last = me?.aim ?? null;
    if (!this.canvas || !this.tree.camera || !me) return last;
    const r = this.canvas.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return last;
    // REQ-014: OTS aim is Fortnite-style. The 2D direction is the camera's FORWARD horizontal bent
    // a few degrees onto a focus point on the centre ray (playtest #6 convergence — OTS branch below),
    // so the character's yaw (authority: atan2(aim)) always tracks otsYaw regardless of pitch or what
    // the ray hits (the old ray-hit aim FROZE at the horizon: "sometimes the character doesn't
    // rotate"). The 3D aim point is where the centre ray lands: a ground/deck hit when the ray
    // reaches one, else a far point along the ray so shooting at the sky lobs the round toward the
    // crosshair instead of freezing the last aim.
    if (this.viewMode === 'ots') {
      this._ndc.set(0, 0);
      this._ray.setFromCamera(this._ndc, this.tree.camera);
      const o = this._ray.ray.origin;
      const d = this._ray.ray.direction;
      // BUG-021: aim where the centre ray ACTUALLY lands — the ground/deck surface under the
      // crosshair (surfaceAimPoint), NOT the old y=1.0 aim plane. That plane sat level with the
      // barrel, so after REQ-021 (rounds fly dead straight, no arc to drop them onto the floor) a
      // shallow down-aim left the round sailing 40-130u past the ground + 5-21° sideways. No
      // surface reached (aimed at/above the horizon): a far point along the ray, so sky shots still
      // lob toward the crosshair instead of freezing the last aim.
      this._aimP = surfaceAimPoint(o.x, o.y, o.z, d.x, d.y, d.z, DECKS, 0)
        ?? [o.x + d.x * 40, Math.max(o.y + d.y * 40, AIM_PLANE_Y + 0.5), o.z + d.z * 40];
      // Focus-depth convergence (author playtest #6): bend the horizontal yaw onto a point
      // OTS_FOCUS_DEPTH u ALONG the centre ray, so the round flies toward the crosshair instead of
      // parallel to the view axis (which missed it by the whole shoulder offset). Converging onto
      // the ground-hit point instead swung the yaw ~165° below the horizon (that hit lands behind
      // the player); the fixed focus depth is stable at every pitch. Pure math + rationale live in
      // ballistics.js `focusConvergedAim` (unit-gated); null (degenerate focus) falls back to raw yaw.
      return focusConvergedAim(o.x, o.z, d.x, d.z, me.x, me.z, OTS_FOCUS_DEPTH)
        ?? [Math.sin(this.otsYaw), Math.cos(this.otsYaw)];
    }
    // iso: cursor aim — the ray goes through the pointer
    this._ndc.set(((this.ptr.x - r.left) / r.width) * 2 - 1, -(((this.ptr.y - r.top) / r.height) * 2 - 1));
    this._ray.setFromCamera(this._ndc, this.tree.camera);
    const o = this._ray.ray.origin;
    const d = this._ray.ray.direction;
    if (d.y >= -0.02) return last; // cursor above the horizon: keep the last aim
    const t = (AIM_PLANE_Y - o.y) / d.y;
    if (!Number.isFinite(t) || t < 0) return last;
    // deck faces first: a nearer deck-top hit under the cursor pitches the shot down to it
    let deckT = Infinity;
    let deckY = 0;
    for (const dk of DECKS) {
      const td = (dk.h - o.y) / d.y;
      if (!Number.isFinite(td) || td < 0 || td >= deckT || td > t) continue;
      const px = o.x + d.x * td;
      const pz = o.z + d.z * td;
      if (Math.abs(px - dk.x) <= dk.hw && Math.abs(pz - dk.z) <= dk.hd) { deckT = td; deckY = dk.h; }
    }
    // the plane hit ALWAYS pitches: from height it drops the shot to the cursor's ground point
    // (ground-vs-ground it is a near-flat few-centimetre droop — the plane sits at chest height)
    this._aimP = (deckT < t)
      ? [o.x + d.x * deckT, deckY, o.z + d.z * deckT]
      : [o.x + d.x * t, AIM_PLANE_Y, o.z + d.z * t];
    return norm2([o.x + d.x * t - me.x, o.z + d.z * t - me.z]);
  }

  // ---- authority ----------------------------------------------------------------------------------------------------

  _newMember(name) {
    const stats = computeStats([]);
    return {
      name, wins: 0, cards: [], stats, hp: stats.p.maxhp, mhp: stats.p.maxhp, talking: false,
      ammo: stats.w.mag, reloadUntil: -1, // magazine state: authority-owned (clients mirror via snapshots)
      cos: { ...DEFAULT_COSMETICS }, // cosmetics: render-only state, authority-sanitised
      ch: DEFAULT_CHAR, // character pick: render-only state, authority-sanitised (same discipline as cos)
      alive: true, spect: false, x: 0, y: 0, z: 0, yaw: Math.PI, aim: [0, -1],
      vy: 0, kb: [0, 0], fireCd: 0, poisonUntil: -1, poisonPool: 0, poisonBy: -1, // poison: DoT pool + last hitter (REQ-028, authority-only)
      prevJump: false, floorY: 0, padCd: 0,
      rs: emptyRoundStats(), // REQ-041: per-round stat ledger — authority-accumulated, broadcast at round end
      // block bubble state (authority-owned; clients mirror charges/bl via snapshots) — the bank
      // starts full and refills at the reload cadence; blockNext is when the next charge lands (-1 idle)
      blockCharges: stats.p.blockBank, blockUntil: -1, blockNext: -1, prevBlock: false,
    };
  }

  async _startAuthority(code, name, opts = {}) {
    if (opts.sandbox) {
      // Offline host stub: the test range is solo practice — no room, no broker, no network. The sim
      // only touches broadcast/sendTo/room.members/code, and solo makes them vacuous; snapshots still
      // "broadcast" into the void at full cadence so every code path runs exactly as online.
      this.host = {
        code: 'LOCAL',
        room: { members: new Map() },
        peers: () => new Map(),
        broadcast: () => {},
        sendTo: () => {},
        connect: async () => { throw new Error('sandbox is offline'); },
        close: () => {},
      };
    } else {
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
    }
    this.role = 'authority';
    this.code = this.host.code;
    const m = this._newMember(name || 'Host');
    m.ch = sanitizeChar(this.cfg.ch); // the host's own pick from the select screen (clients send theirs after joining)
    const [sx, sz] = SPAWNS[0];
    m.x = sx; m.z = sz; m.yaw = Math.atan2(-sx, -sz); m.aim = norm2([-sx, -sz]);
    this.pstate.set(0, m);
    this._actorFor(0).snapTo(sx, 0, sz, m.yaw);
    this._actorFor(0).visible = true;
    this.diag.role = 'authority';
    this.diag.code = this.code;
    this.diag.memberCount = 1;
    this.diag.wins[0] = 0;
    this.diag.movedFrom = [sx, sz];
    this._attachVoice();
    if (opts.sandbox) {
      this._sandboxStart();
      return;
    }
    // lobby (REQ-043): the countdown is gone — every member's first card pick IS the ready-up.
    // The host is dealt immediately; joiners while the lobby is open are dealt as they arrive.
    this.phase = 'lobby';
    this.lobbyT = SOLO_WAIT;        // solo clock: a lone host still starts without players after this
    this._lobbyT = LOBBY_FALLBACK;  // anti-stall: stragglers get auto-picked and the match rolls on
    this._dealLobbyOffers();
    this._showHud();
  }

  /** TEST RANGE: a solo authority session with dummy targets — instant card grants, auto-respawn,
   *  no lobby/round/draft flow. Everything runs on the same sim paths as a real match (bullets,
   *  damage numbers, VFX all identical), so what you feel here is what players get online. */
  _sandboxStart() {
    this.sandbox = true;
    this.phase = 'round';
    this.roundN = 1;
    this.roundT = 999999; // no round timer: _simRound guards sudden death in sandbox
    // REQ-031: the test range rolls a RANDOM space scene on entry — there is no round flow to stay
    // in lockstep with, so "always Nebula in the test room" is gone. Hard cut (fade 0); render-only,
    // never on the wire. Live rounds keep the synced `next()` cycle in _flashGo.
    this.sky?.random(0);
    for (let i = 2; i <= 6; i++) {
      const dm = this._newMember(`Dummy ${i - 1}`);
      dm.dummy = true;
      const [sx, sz] = SPAWNS[i % SPAWNS.length];
      dm.x = sx; dm.z = sz;
      dm._home = [sx, sz]; // respawn target
      dm.yaw = Math.atan2(-sx, -sz); // face the middle of the island
      if (i === 2) {
        // the first dummy shoots back at a practice cadence — catch/parry feel is testable solo
        dm.shooter = true;
        dm.stats = computeStats([]);
        dm.stats.w.interval = 1.6; // practice cadence, not combat cadence
      }
      this.pstate.set(i, dm);
      // claim the slot like _startRound does — otherwise the dummy never renders on this tab
      const actor = this._actorFor(i);
      actor.claimedBy = i;
      actor.visible = true;
      actor.position.set(sx, 0, sz);
      actor.rotation.y = dm.yaw;
    }
    this.diag.sandbox = true;
    this.diag.dummies = 5;
    // art/QA hook (same shape as __forceBlock): render the real draft overlay with chosen faces
    // so card art is reviewable without waiting for a live draft
    window.__testDraft = (cards) => this._showDraft(cards);
    // art/QA hook (same shape as __testPlace): hand the game instance to visual probes so the
    // round-flow juice (pad pulses, sudden rim, win wash, kill feed) is reviewable on demand
    window.__testJuice = () => ({ game: this, juice: this.juice });
    // vert/QA hook: place my fighter somewhere with zero velocity — gravity resolves landing off
    // the real sim (deck tops, pads, ring-outs), so harnesses prove verticality end-to-end
    window.__testPlace = (x, z, y) => {
      const m = this.pstate.get(0);
      if (!m || !m.alive) return false;
      m.x = x; m.z = z; m.y = y; m.vy = 0; m.kb = [0, 0];
      return true;
    };
    // aim/QA hook: project a world point to client pixels so a harness can put the REAL cursor on a
    // target and drive the genuine cursor-aim path (note #5 proof: pitched shots hit from height)
    window.__screenOf = (x, y, z) => {
      if (!this.canvas || !this.tree.camera) return null;
      const r = this.canvas.getBoundingClientRect();
      const v = new THREE.Vector3(x, y, z).project(this.tree.camera); // 3D projection stays three's job
      return ndcToCanvas(v.x, v.y, r); // REQ-001: the letterbox rect math now lives in the coords plugin
    };
    // body/QA hook: a slot's actor — harnesses read charId/built/measureHeight to prove roster
    // swaps, the gun socket and height normalization are real (same shape as __forceBlock)
    window.__actorOf = (id) => this._actorFor(id);
    window.__testSky = (i) => this.sky?.instant(i ?? 0); // art/QA hook — hard-cut the space dome for screenshots
    this.diag.memberCount = this.pstate.size; // dummies count as members for HUD/scoreboard
    this._showHud();
    this._renderSandbox();
  }

  /** Wire the voice plugin: signaling rides the room channel, the authority stamps the sender.
   *  Range covers the whole arena (island + satellites span ~28u), so proximity never cuts a duel. */
  _attachVoice() {
    this.voice = attachVoice({
      sendVoice: (toId, data) => {
        // the authority is member 0 but not a room member — stamp `from` so clients can pair it
        if (this.role === 'authority') this.host.sendTo(toId, { t: 'voice', from: 0, to: toId, data });
        else this.client?.send({ t: 'voice', to: toId, data });
      },
      getRoster: () => new Map([...this.pstate.keys()].map((id) => [id, this.pstate.get(id)?.name])),
      getMyId: () => this.youId ?? 0, // the authority is member 0 and has no youId
      getPositions: () => {
        const out = new Map();
        for (const id of this.pstate.keys()) {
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
    }, { range: 30 });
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

  /** Speaking-indicator relay: only voice-activity edges cross the wire, authority-stamped.
   *  The speaker marks itself locally too — its own echo is suppressed at the authority. */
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
    const m = this.pstate.get(id);
    if (m) m.talking = !!speaking;
    // mouth: the plugin exposes speaking edges (not a continuous level) — while talking, drive
    // the jaw lid with a babble oscillation friendslop-style (process() refreshes the phase)
    const actor = this._actorFor(id);
    if (actor) actor.mouthTarget = speaking ? 0.8 : 0;
    this.diag.talkers[id] = !!speaking;
  }

  // ---- locker: buy/equip cosmetics (render-only; currency is local, like BassSpace's) -----------

  _wireLocker() {
    const $ = (id) => document.getElementById(id);
    this.locker = loadLocker();
    $('lockerBtn').addEventListener('click', () => { $('locker').hidden = !$('locker').hidden; });
    $('lockerClose').addEventListener('click', () => { $('locker').hidden = true; });
    this._renderLocker();
  }

  _renderLocker() {
    const $ = (id) => document.getElementById(id);
    if (!$('lockerBtn') || !this.locker) return;
    this.diag.bucks = this.locker.bucks;
    $('lockerBtn').textContent = `Locker ✦ · 💰 ${this.locker.bucks}`;
    $('bucks').textContent = `💰 ${this.locker.bucks}`;
    const sections = [['lsec-skins', 'SKINS', SKINS, 'skin'], ['lsec-hats', 'HATS', HATS, 'hat']];
    for (const [secId, label, items, kind] of sections) {
      const el = $(secId);
      el.textContent = '';
      const h = document.createElement('h4');
      h.textContent = label;
      el.append(h);
      for (const item of items) {
        const row = document.createElement('div');
        row.className = 'lrow';
        const nm = document.createElement('span');
        nm.textContent = item.name;
        row.append(nm);
        const btn = document.createElement('button');
        const owned = kind === 'skin' ? this.locker.owned.skins.includes(item.id) : this.locker.owned.hats.includes(item.id);
        const wearing = this.locker.equipped[kind] === item.id;
        if (wearing) btn.textContent = kind === 'skin' ? 'Wearing' : 'On';
        else if (owned) btn.textContent = 'Equip';
        else btn.textContent = `💰 ${item.price}`;
        if (!owned && this.locker.bucks < item.price) btn.disabled = true;
        btn.onclick = () => {
          if (!owned && this.locker.bucks >= item.price) {
            // buy then wear it in one gesture
            this.locker.bucks -= item.price;
            (kind === 'skin' ? this.locker.owned.skins : this.locker.owned.hats).push(item.id);
            this.locker.equipped[kind] = item.id;
          } else if (wearing && kind === 'hat') {
            this.locker.equipped.hat = null; // take the hat off
          } else if (owned || item.price === 0) {
            this.locker.equipped[kind] = item.id;
          }
          saveLocker(this.locker);
          this._renderLocker();
          this._sendCos();
        };
        row.append(btn);
        el.append(row);
      }
    }
  }

  /** Push my equipped look to the room: the authority sanitises and echoes it in snapshots. */
  _sendCos() {
    if (!this.role) return;
    if (this.role === 'authority') {
      // the host is not a room member: apply locally, no ack round-trip (snapshots carry it)
      const m = this.pstate.get(0);
      if (m) m.cos = sanitizeCosmetics(this.locker.equipped);
    } else {
      this.client?.send({ t: 'cos', rid: ++this.cosSeq, cos: this.locker.equipped });
    }
  }

  _awardBucks(n) {
    if (!this.locker) return;
    this.locker.bucks += n;
    saveLocker(this.locker);
    this._renderLocker();
  }

  _onPeerJoin(member) {
    const spect = this.phase === 'round' || this.phase === 'end' || this.phase === 'draft';
    this.diag.lastJoinPhase = this.phase; // the gate proves a late joiner's seating mirrors THIS decision
    const m = this._newMember(member.name || 'Guest');
    m.spect = spect;
    const [sx, sz] = SPAWNS[member.id % SPAWNS.length];
    m.x = sx; m.z = sz;
    this.pstate.set(member.id, m);
    this.diag.memberCount = this.pstate.size;
    this.diag.connected = true;
    this.diag.wins[member.id] = 0;
    this.host.broadcast({ t: 'event', kind: 'join', id: member.id, name: m.name });
    // REQ-043: joining during the lobby deals you a starting card — your pick is your ready-up.
    // Dealt BEFORE the welcome so the deal rides the baseline (race-free: the welcome is the first
    // thing the joiner processes, and their youId isn't known to them any earlier).
    if (this.phase === 'lobby') this._dealLobbyOffers(member.id);
    // the newcomer's baseline: everyone already in the room, with names, scores and the phase
    this.host.sendTo(member.id, {
      t: 'welcome', youId: member.id,
      players: this._playerList(), ph: this.phase, n: this.roundN,
      ...(this.offers.has(member.id) ? { offer: this.offers.get(member.id) } : null),
    });
  }

  _onPeerLeave(id) {
    this.pstate.delete(id);
    const actor = this._actorFor(id);
    if (actor) {
      actor.visible = false;
      actor.claimedBy = null;
      actor.clearPose(); // interpolated pairs across a departure are meaningless
    }
    this.offers.delete(id);
    // REQ-043: a leaver's pending lobby deal is void — if they were the last unpicked, the grace
    // re-arms and the (now complete) lobby can start.
    if (this.phase === 'lobby' && this.offers.size === 0) this.lobbyT = LOBBY_GRACE;
    this.diag.memberCount = this.pstate.size;
    delete this.diag.wins[id];
    delete this.diag.builds[id];
    delete this.diag.talkers[id];
    this.host.broadcast({ t: 'event', kind: 'leave', id });
  }

  _onMessage(id, msg) {
    // inputs are consumed by room.js into lastInput; action requests land here (invariant 4: dedup by id)
    if (msg?.t === 'pick') this._handlePick(id, msg);
    else if (msg?.t === 'cos') this._handleCos(id, msg);
    else if (msg?.t === 'ch') this._handleChar(id, msg);
    else if (msg?.t === 'talk') {
      // speaking indicator: restamp the sender from the routing member and relay to everyone
      // but the speaker (who already knows its own state)
      this.host.broadcast({ t: 'talk', from: id, speaking: !!msg.speaking }, id);
      this._setTalking(id, !!msg.speaking);
    } else if (msg?.t === 'voice') {
      if (msg.to === 0) this.voice?.handle(id, msg.data); // the authority is member 0: no room channel to route through
      else if (this.pstate.has(msg.to)) {
        // route voice signaling with the sender stamped — a client's own claim is never trusted
        this.host.sendTo(msg.to, { t: 'voice', from: id, data: msg.data });
      }
    }
  }

  _tickAuthority(dt) {
    switch (this.phase) {
      case 'lobby': {
        // REQ-043: card pick = ready-up. The match leaves the lobby when every present member has
        // picked, after a short trickle grace (late joiners re-arm it with an offer of their own).
        // A lone host keeps the old solo wait — nobody is coming to ready up with. The _lobbyT
        // clock is the anti-stall: anyone still unpicked at LOBBY_FALLBACK is auto-picked.
        if (this._auto) this._botPickSelf();
        this.lobbyT -= dt;
        this._lobbyT -= dt;
        const allPicked = this.offers.size === 0 && this.pstate.size > 0;
        if (allPicked && this.pstate.size >= 2) {
          if (this.lobbyT <= 0) this._startIntro(); // everyone's ready — go
        } else if (this.pstate.size === 1) {
          if (this.lobbyT <= 0) this._startIntro(); // lone host: old solo wait, the deal is already on the table
        } else if (this._lobbyT <= 0) {
          this._timeoutLobby(); // stragglers never picked: auto-pick and roll on
        }
        break;
      }
      case 'intro':
        this.phaseT -= dt;
        if (this.phaseT <= 0) this._startRound();
        break;
      case 'round':
        this._simRound(dt);
        break;
      case 'end':
        this.phaseT -= dt;
        if (this.phaseT <= 0) this._afterEnd();
        break;
      case 'draft':
        if (this._auto) this._botPickSelf();
        this.phaseT -= dt;
        if (this.phaseT <= 0) this._timeoutDraft();
        break;
      case 'matchend':
        this.phaseT -= dt;
        if (this.phaseT <= 0) this._newMatch();
        break;
    }
    // the host tab renders its own sim through the same pool, snapped exactly
    this._renderBullets(this.bullets, true);
    this.diag.phase = this.phase;
    this.diag.roundN = this.roundN;
    this.snapAcc += dt;
    if (this.snapAcc >= 1 / SNAP_HZ) {
      this.snapAcc -= 1 / SNAP_HZ;
      this._snap();
    }
  }

  _simRound(dt) {
    this.roundT -= dt;
    if (this.roundT <= 0 && !this.sudden && !this.sandbox) {
      this.sudden = true;
      this.juice?.setSudden(true); // §E: the rim glow breathes while sudden death is on (every tab, from the sd event)
      this.host.broadcast({ t: 'event', kind: 'sd' });
      this._banner('SUDDEN DEATH — chip damage for everyone!');
    }
    for (const [id, m] of this.pstate) {
      // test range only: dummies (and you) come back a couple of seconds after dying
      if ((m.dummy || (this.sandbox && id === 0)) && !m.alive) {
        m._respawnT = (m._respawnT ?? 0) - dt;
        if (m._respawnT <= 0) this._respawnMember(id, m);
        continue;
      }
      if (!m.alive || m.spect) continue;

      // Desync watchdog (movement-lock investigation): every playing client sends `input` at
      // INPUT_HZ (60Hz) even standing still, so lastInputAt is guaranteed fresh while their channel
      // works. Stale => their input is NOT reaching the authority (transport/network), which freezes
      // them for everyone — the exact "can't move on anyone's screen" report. Records age in diag and
      // warns (throttled) so a host can tell "input never arrived" from "arrived, not applied" (the
      // latter stays silent here and points at the sim instead). A tab-away also trips it — harmless.
      // id 0 is the host: it reads keys locally and has no network lastInput, so it's excluded.
      if (id !== 0) {
        const _li = this.host.room.members.get(id);
        const _age = _li ? Date.now() - (_li.lastInputAt ?? 0) : Infinity;
        if (_age > 500) {
          (this.diag.inputStale ??= {})[id] = Math.round(_age);
          if (Date.now() - (this._staleWarnAt ?? 0) > 3000) {
            this._staleWarnAt = Date.now();
            console.warn(`[rr-desync] member ${id} "${m.name}" is playing but their input is ${Math.round(_age)}ms stale — not reaching the authority`, { id, ageMs: Math.round(_age) });
          }
        } else if (this.diag.inputStale && this.diag.inputStale[id] !== undefined) {
          delete this.diag.inputStale[id];
        }
      }

      // gather this player's inputs (self from keys/bot, others from what their channel sent)
      let move = [0, 0];
      let aim = null;
      let aimPt = null; // additive: the world point my cursor points at — _shoot pitches to it (note #5)
      let aimPitch = null; // additive OTS pitch (rad): present → _shoot fires DIRECTLY along the aim ray
      let jump = false;
      let fire = false;
      let block = false;
      if (id === 0) {
        this._aimP = null; // cursor aim refills this every valid tick; stick aim synthesizes below
        if (this._auto) {
          const b = this._botThink(0);
          move = b.move; aim = b.aim; jump = b.jump; fire = b.fire; aimPt = b.aimP ?? null;
        } else {
          const v = Input.getVector('left', 'right', 'back', 'forward');
          move = this._screenToWorld(v.x, v.y);
          const padAim = this._padAim(); // deflected: returns the direction, sets this._padAimMag
          aim = padAim ?? this._aimDir(m); // right stick takes over when deflected
          // cursor carries its own 3D point; a stick's 2D vector synthesizes one ahead at chest
          // height — from a deck that pitches the shot down instead of sailing flat over everyone.
          // REQ-015: the synthesized distance rides how far the stick is pushed (light = close,
          // full = far) instead of a fixed 8u — pad players can now aim near AND far under the arcs.
          const padDist = padAim ? padAimDistance(this._padAimMag) : 8;
          aimPt = this._aimP ?? (aim ? [m.x + aim[0] * padDist, AIM_PLANE_Y, m.z + aim[1] * padDist] : null);
          if (this.viewMode === 'ots') aimPitch = this.otsPitch; // OTS: send pitch so the authority fires DIRECTLY along the aim ray
          jump = Input.isActionPressed('jump');
          fire = Input.isActionPressed('fire');
          block = Input.isActionPressed('block');
          // harness hook (same shape as __voiceTest): an armed flag presses block for exactly one
          // tick — the bubble is edge-triggered, so each evaluate arms ONE activation
          if (window.__forceBlock) { block = true; window.__forceBlock = false; }
        }
        // REQ-013: the hint reads the shot's OWN aim point (bot or human, cursor or stick) —
        // stashed here so _updateHint (per frame) always solves the arc the next shot would fly.
        this._localAim = aimPt;
        // the per-frame OTS hint previews THIS resolved aim (the focus-converged yaw _aimDir
        // returns, or the pad's raw direction) so the dots trace the real launch at every pitch.
        this._otsAim2D = aim;
      } else {
        const li = this.host.room.members.get(id)?.lastInput;
        move = moveVector(li?.move);
        const L = Math.hypot(move[0], move[1]);
        if (L > 1) { move[0] /= L; move[1] /= L; }
        if (Array.isArray(li?.aim) && li.aim.length === 2) {
          const a = moveVector(li.aim);
          if (a[0] !== 0 || a[1] !== 0) aim = norm2(a);
        }
        // additive aim point (deck-hover pitch): finite, bounded, else ignored — flat like an old client
        const ap = li?.aimP;
        if (Array.isArray(ap) && ap.length === 3 && ap.every((v) => Number.isFinite(v))
          && Math.abs(ap[0]) <= 45 && Math.abs(ap[2]) <= 45 && ap[1] >= -12 && ap[1] <= 40) aimPt = [ap[0], ap[1], ap[2]];
        const apitch = li?.aimPitch; // additive OTS pitch: finite + inside the pitch clamps, else the shot stays a solved arc
        if (Number.isFinite(apitch) && apitch >= OTS_PITCH_MIN - 0.1 && apitch <= OTS_PITCH_MAX + 0.1) aimPitch = apitch;
        jump = li?.jump === true;
        fire = li?.fire === true;
        block = li?.block === true; // additive input field: unknown to old clients, harmless here
        // the last input the authority actually applied rides snapshots as `is` (REQ-010): predicted
        // clients defer corrections while the authority is behind, so stale truth never rubber-bands.
        if (Number.isFinite(li?.seq)) m.appliedSeq = li.seq;
      }
      // block bubble: a rising edge spends a banked charge — the BANK is the cooldown. Falling
      // below cap starts a refill timer; every blockRl seconds one fresh charge lands (until full).
      // The bubble is omnidirectional and lives a split second; every round inside it is parried
      // back at its shooter automatically — there is no separate parry input anywhere.
      const bcap = m.stats.p.blockBank ?? BLOCK.bank;
      if ((m.blockCharges ?? 0) < bcap) {
        // test-range economics: blocks refill fast enough for a solo block-practice loop to keep
        // pulsing (the shooter dummy's cadence is the slow part). Matches only — live economy untouched.
        const brl = this.sandbox ? 0.2 : (m.stats.p.blockRl ?? BLOCK.rl);
        if (m.blockNext <= 0) m.blockNext = this.simT + brl; // bank drained: refill clock starts
        else if (this.simT >= m.blockNext) {
          m.blockCharges += 1;
          m.blockNext = m.blockCharges < bcap ? this.simT + brl : -1; // full: clock idles, no overtime
        }
      } else m.blockNext = -1;
      // Edge-triggered, empty-bank-strict (author-confirmed design): a press with no charge does
      // NOTHING — the nakedness is the punishment. No buffering: mistimed defense stays mistimed.
      if (block && !m.prevBlock && this.phase === 'round' && (m.blockCharges ?? 0) > 0) {
        m.blockCharges -= 1;
        this._openBubble(id, m);
      }
      m.prevBlock = block;
      // test range only: the shooter dummy aims at you and holds fire — solo block practice
      // without needing a second tab (same _shoot path as a real fighter). The panel toggles it.
      if (this.sandbox && m.dummy && m.shooter && this.shooterOn) {
        const tgt = this.pstate.get(0);
        if (tgt?.alive && !tgt.spect) {
          aim = norm2([tgt.x - m.x, tgt.z - m.z]);
          aimPt = [tgt.x, tgt.y + 1.0, tgt.z]; // pitch to the player's chest — volleys land whether you're grounded or on a deck
          fire = true;
        } else {
          fire = false;
        }
      }

      // horizontal + vertical integration: the shared movement step (REQ-010) — the same code the
      // acting client predicts with, so prediction and authority evolve identically (unit-gated
      // verbatim in tests/movement.test.mjs). Side effects stay authority-side below.
      const pstats = m.stats.p;
      const sp = SPEED * pstats.speedMul * (m.hp < m.mhp * 0.5 ? (pstats.lowHpSpeed ?? 1) : 1);
      const px0 = m.x;
      const pz0 = m.z;
      // movement SFX capture (REQ-032): the step consumes prevJump/floorY, so the jump/land edges
      // must be read BEFORE it — same conditions movement.js itself uses for the jump impulse.
      const wasAir = m.floorY <= -900;
      const jumpEdge = jump && !m.prevJump && m.floorY > -900 && this.phase === 'round';
      const mvRes = stepMovement(m, { move, jump }, dt, {
        sp, gravMul: pstats.gravMul ?? 1, jumpMul: pstats.jumpMul ?? 1,
        round: this.phase === 'round', now: this.simT,
      });
      // authority-side path length, per round: monotonic and sampling-independent — a displacement
      // snapshot can catch a wanderer near his spawn at the wrong instant (flaky gate check)
      if (this.phase === 'round') {
        const seg = Math.hypot(m.x - px0, m.z - pz0);
        if (seg > 0) {
          m.pathMoved = (m.pathMoved ?? 0) + seg;
          this.diag.movedPath[id] = R2(m.pathMoved);
        }
      }
      if (mvRes.deckHop) this.diag.deckHops = (this.diag.deckHops ?? 0) + 1; // landed on a deck from above
      // REQ-041: count the member's own input jumps (pad launches are rides, not jumps) — all
      // members, authority-side; the render-only SFX gate below stays scoped to your own body.
      if (jumpEdge && !mvRes.padFired) m.rs.jumps += 1;
      if (mvRes.killed) {
        this._kill(id, 'fall', null);
        continue;
      }
      // launch pad: the step fired one (state already changed) — the FX/sound/broadcast are the
      // authority's; every tab hears it, prediction gets the launch feel locally for free.
      if (mvRes.padFired) {
        this.diag.padFires = (this.diag.padFires ?? 0) + 1;
        this.tree.playSound('pad', { at: [m.x, m.y, m.z], volume: 0.5 });
        this.host.broadcast({ t: 'event', kind: 'pad', x: R2(m.x), y: R2(m.y), z: R2(m.z) });
      }
      // local movement SFX (REQ-032): the authority's OWN member only — this tab is member 0 (no
      // youId here); client tabs hear their own body from prediction in _predictTick instead.
      // Other players' jumps/footsteps stay visual in v1: per-step wire events are spam for little
      // gain. Render-only — nothing here is sent (invariant 5).
      if (id === (this.youId ?? 0) && this.phase === 'round' && m.alive && !m.spect) {
        if (jumpEdge && !mvRes.padFired) {
          this.tree.playSound('jump', { at: [m.x, m.y, m.z], volume: 0.08 }); // 20% of the old 0.4 — author 2026-12-20: too loud
        } else if (wasAir && m.floorY > -900 && !mvRes.padFired) {
          this.tree.playSound('land', { at: [m.x, m.y, m.z], volume: 0.08 }); // 20% of the old 0.4 — author 2026-12-20: too loud
        }
        if (m.floorY > -900) { // grounded strides: distance-accumulator, not a timer — sprinting and
          m._stepAcc = (m._stepAcc ?? 0) + Math.hypot(m.x - px0, m.z - pz0); // walking get their true cadence
          if (m._stepAcc >= FOOTSTEP_STRIDE) {
            m._stepAcc = 0;
            this.tree.playSound(this._sfxTake('footstep', 3), { at: [m.x, m.y, m.z], volume: 0.25 });
          }
        }
      }

      if (aim) {
        m.aim = aim;
        m.yaw = Math.atan2(aim[0], aim[1]);
        // diag: the local player's live aim vector — the pad gate asserts right-stick steering moved it
        if (id === 0) this.diag.aim0 = [R2(aim[0]), R2(aim[1])];
      }

      // magazine + auto-reload: firing drains rounds; an empty magazine refills itself after
      // reloadT (mag/reloadT are weapon stats, so future cards scale them). Parries relaunch caught
      // rounds — they never consume ammo.
      const w = m.stats.w;
      if (m.reloadUntil > 0) {
        if (this.simT >= m.reloadUntil) {
          m.reloadUntil = -1;
          m.ammo = Math.max(1, Math.floor(w.mag ?? WEAPON.mag));
          // battery family: the weapon reload also recharges block charges into the bank (capped) —
          // keep shooting, keep your shield loaded; Mending Reload heals on the same beat
          if ((m.stats.p.reloadCharge ?? 0) > 0) {
            const bcap = m.stats.p.blockBank ?? BLOCK.bank;
            m.blockCharges = Math.min(bcap, (m.blockCharges ?? 0) + m.stats.p.reloadCharge);
          }
          if ((m.stats.p.reloadHeal ?? 0) > 0) m.hp = Math.min(m.mhp, m.hp + m.stats.p.reloadHeal);
          this.diag.reloads += 1;
          this.tree.playSound('reload', { at: [m.x, m.y + GUN_Y, m.z], volume: 0.45 });
        }
      } else if (m.ammo <= 0 && Math.floor(w.mag ?? WEAPON.mag) > 0) {
        m.reloadUntil = this.simT + (w.reloadT ?? WEAPON.reloadT);
        this._actorFor(id).avatar?.playReload?.(); // the reload pose when standing (clients infer it from the rl bit)
      }

      // fire: magazine gates the trigger — reloads are dead time, parries belong to the bubble alone
      m.fireCd -= dt;
      if (fire && m.reloadUntil <= 0 && this.phase === 'round' && m.fireCd <= 0) {
        this._shoot(id, m.aim ?? [Math.sin(m.yaw), Math.cos(m.yaw)], aimPt, aimPitch);
      }

      // Beetle: slow regeneration while hurt (never above the pool)
      if ((pstats.regen ?? 0) > 0 && m.hp < m.mhp) m.hp = Math.min(m.mhp, m.hp + pstats.regen * dt);

      // poison drain (REQ-028): the pool a poison round filled drips out at pool/time-remaining —
      // vanilla delivery, no instant impact number — and sudden-death chip once the timer ran out
      if ((m.poisonPool ?? 0) > 0) {
        const r = poisonTick(m.poisonPool, m.poisonUntil, this.simT, dt);
        m.poisonPool -= r.hp;
        m.hp -= r.hp;
        m._dripT = (m._dripT ?? 0) - dt;
        if (m._dripT <= 0) { // throttled green droplets: "someone is poisoned" reads without spam
          m._dripT = 0.3;
          this.vfx?.drip(m.x, m.y, m.z);
        }
      }
      if (this.sudden) {
        m.hp -= SUDDEN_DPS * dt;
        m.rs.taken += SUDDEN_DPS * dt; // REQ-041: the ring's chip is damage taken too (the arena deals it — nobody credits)
      }
      if (m.hp <= 0) {
        // poison kills name their source (the pool's last hitter); sudden death stays cause-only
        this._kill(id, this.sudden ? 'sudden death' : 'poison', this.sudden ? null : m.poisonBy);
        continue;
      }

      // the host renders its own actors exactly (no smoothing on the authority tab)
      const actor = this._actorFor(id);
      actor.position.set(m.x, m.y, m.z);
      actor.rotation.y = m.yaw;
      actor.groundY = m.floorY; // the avatar's air check is relative to the surface underfoot (decks included)
    }
    this._simBullets(dt);
  }

  _shoot(id, aim, aimPt, aimPitch) {
    const m = this.pstate.get(id);
    const w = m.stats.w;
    m.fireCd = w.interval;
    if (this.bullets.length >= MAX_BULLETS) return; // budget cap: the shot dries until the room clears
    // Deadeye: damage grows as the magazine drains — full mag is base damage, empty is 1+deadeye×
    const p = m.stats.p;
    const mag = Math.max(1, Math.floor(w.mag ?? WEAPON.mag));
    const dmg = w.dmg * (p.deadeye ? 1 + p.deadeye * (1 - Math.min(m.ammo, mag) / mag) : 1);
    const base = Math.atan2(aim[0], aim[1]);
    // REQ-013 ballistic core: solve the volley's mortar arc ONCE (from the body center) so the
    // parabola passes through the aim point — note #5's "fires AT the cursor" upgraded from a
    // pitch clamp to a landed-on guarantee. Each pellet's velocity is then rotated about Y by its
    // spread (rotation preserves |v| = w.speed, so the fan survives and arcs don't cheat speed).
    // Out of solve range (or hip fire, no aim point): the old straight pitch takes over; hip fire
    // flies flat and simply drops under BULLET_GRAV in flight.
    // OTS direct fire (author): when pitch arrives on the wire the volley flies ALONG the aim ray
    // (yaw from `aim`, pitch from aimPitch) at weapon speed — the player sets the arc by aiming
    // themselves; BULLET_GRAV curves it down in flight exactly like the iso arch. No ground sampling.
    const direct = Number.isFinite(aimPitch);
    // OTS direct fire rides the aim the client RESOLVED: _aimDir converges the horizontal yaw onto
    // a focus point on the crosshair ray (playtest #6), so `base` is already the converged yaw —
    // no authority-side re-convergence. The old baseD chased the ground-hit point (aimPt), which
    // lands behind the player below the horizon and swung the shot sideways; bots / old clients
    // send a plain aim and fly parallel exactly as before.
    // The round leaves the BARREL, not the body center (author playtest 2026-12-19): a rigged
    // weapon's world muzzle is the spawn + ballistics origin; the noodle body / unbuilt gun falls
    // back to the body center (the old behavior). Solved once per volley — the spread fans the
    // velocity, not the origin — read from the live hand-bone pose so the arc starts at the barrel.
    const mz = this._actorFor(id).avatar?.muzzleWorld?.() ?? null;
    if (mz) this.diag.muzzleSpawns += 1; // gate hook: this volley left the barrel, not the chest
    let sol = null;
    if (aimPt && !direct) {
      sol = solveLaunch(mz ? mz[0] : m.x, mz ? mz[1] : m.y + GUN_Y, mz ? mz[2] : m.z,
        aimPt[0], aimPt[1], aimPt[2], w.speed, BULLET_GRAV);
      if (sol) this.diag.arcShots += 1; // gate hook: the ballistic path is live
    }
    for (let i = 0; i < w.count; i++) {
      const off = w.count > 1 ? w.spread * (i / (w.count - 1) - 0.5) * 2 : 0;
      const ang = base + off; // OTS direct fire: `base` is the client's focus-converged yaw
      const dir = [Math.sin(ang), Math.cos(ang)];
      // spawn at the barrel (muzzle) when a rigged weapon is built; else the chest-forward point
      const ox = mz ? mz[0] : m.x + dir[0] * 0.6;
      const oy = mz ? mz[1] : m.y + GUN_Y;
      const oz = mz ? mz[2] : m.z + dir[1] * 0.6;
      let vx, vy, vz;
      if (direct) {
        // 2026-12-19 (author playtest → BUG-017 player report): fly to WHERE THE CROSSHAIR
        // POINTS — but only when that point is actually AHEAD. Below the horizon the centre
        // ray's deck/plane hit lands behind the player (camera ~2u up, ~4.6u back) and aiming
        // at it fired shots sideways/backwards. otsShotVelocity gates on forward distance
        // (OTS_AIM_MIN_FWD) and falls back to the aim ray; pure math + gates in ballistics.js.
        const v = otsShotVelocity([ox, oy, oz], aim, aimPt, aimPitch, off, w.speed);
        vx = v.vx; vy = v.vy; vz = v.vz;
      } else if (sol) {
        const c = Math.cos(off), s = Math.sin(off);
        vx = sol.vx * c - sol.vz * s;
        vz = sol.vx * s + sol.vz * c;
        vy = sol.vy;
      } else {
        // pitch: an aim point under the cursor fires AT it (author report — flat rounds sailed over
        // elevated targets). Total speed stays w.speed; slope clamped so shots never go vertical.
        vy = 0;
        vx = dir[0] * w.speed;
        vz = dir[1] * w.speed;
        if (aimPt) {
          const dx = aimPt[0] - ox;
          const dz = aimPt[2] - oz;
          const hd = Math.hypot(dx, dz);
          const dy = Math.min(0.85 * hd, Math.max(-0.85 * hd, aimPt[1] - oy));
          const len = Math.hypot(hd, dy) || 1;
          vy = w.speed * (dy / len);
          // horizontal velocity rescales so the total stays w.speed — 2D `aim` still carries yaw/spread
          if (hd > 0.001) {
            const k = hd / len;
            vx *= k; vz *= k;
          }
        }
      }
      this.bullets.push({
        id: this.nextBid++, o: id,
        x: ox, y: oy, z: oz,
        vx, vy, vz,
        dmg, r: w.radius, b: w.bounces, kp: w.bounceKeep, kn: w.knock,
        ex: !!w.explosive, hom: !!w.homing, poi: !!w.poison,
        armUntil: this.simT + FF_ARM_T, // REQ-046: the shooter can't be hit by their own round for a split second
        life: w.life, s: w.radius / WEAPON.radius,
        th: R2(dmg / WEAPON.dmg), // threat scalar (damage ÷ base) — drives the visual menace, rides snapshots
        oy0: sol ? oy : undefined, ry: sol ? oy : undefined, // REQ-013 arc-rise gate tracking (ballistic rounds only)
      });
    }
    this.diag.bulletsFired += w.count;
    m.rs.shots += w.count; // REQ-041: pellets, not trigger pulls — accuracy reads per round that landed
    m.ammo = Math.max(0, m.ammo - w.count); // a volley drains its own count (rejected shots never load)
    this.tree.playSound('shoot', { at: [m.x, m.y + GUN_Y, m.z], volume: 0.45 });
    // muzzle pop tinted by what the card fires (kind bits match the snapshot `k` layout) — popped
    // at the barrel (muzzle) so the flash and the round share one origin
    const kb = (w.explosive ? 1 : 0) | (w.homing ? 2 : 0) | (w.poison ? 4 : 0);
    this.vfx?.muzzle(mz ? mz[0] : m.x + aim[0] * 0.6, mz ? mz[1] : m.y + GUN_Y,
      mz ? mz[2] : m.z + aim[1] * 0.6, aim[0], aim[1], kindColor(kb));
    this._actorFor(id).recoil();
    this._actorFor(id).avatar?.playShot?.(); // the shoot pose when standing (moving: flash + sound carry it)
    // one event per volley so every tab can play the shot sound at the owner's position
    this.host.broadcast({ t: 'event', kind: 'shoot', by: id });
  }

  /**
   * A round caught in an active block bubble is relaunched AT ITS SHOOTER — automatic, always the
   * attacker, no trigger pull anywhere. The same bullet object relaunches under a FRESH id, so
   * client views release the old tracer and pop a gold one at the catch point instead of warping
   * across the swap. SAME STATS GOING AND COMING (author call 2026-12-16): the catch only re-aims
   * and re-owns — speed, damage, radius and every card flag ride exactly as fired (Vengeance's
   * parryDmg is a card effect, base bullets come back identical). The fresh life lease below is ammo
   * semantics, not a stat: without it a rally that already flew 1.5s of a 2.4s lease would fizzle
   * before reaching its shooter. The catcher owns it: friendly-fire rules flip with `o`.
   */
  /** Light the bubble: sound and sparks live here so every activation path feeds identical feedback. */
  _openBubble(id, m) {
    m.blockUntil = this.simT + (m.stats.p.blockT ?? BLOCK.t);
    this.diag.blocks += 1;
    this.tree.playSound('block', { at: [m.x, m.y + GUN_Y, m.z], volume: 0.5 });
    this.vfx?.impact(m.x, m.y + GUN_Y * 0.8, m.z, '#9fd8ff', 12); // shield-blue pop
    this.host.broadcast({ t: 'event', kind: 'block', by: id, x: R2(m.x), y: R2(m.y), z: R2(m.z) });
  }

  _parryBullet(b, blocker, id) {
    const foe = this.pstate.get(b.o); // the attacker, if they are still around
    let dir;
    if (foe && foe.alive && !foe.spect) {
      dir = norm2([foe.x - b.x, foe.z - b.z]);
    } else {
      // gone or untargetable: send it back along its incoming path rather than lose the exchange
      const L = Math.hypot(b.vx, b.vz);
      dir = L > 0.01 ? [-b.vx / L, -b.vz / L] : [Math.sin(blocker.yaw), Math.cos(blocker.yaw)];
    }
    const px = b.x;
    const py = b.y;
    const pz = b.z;
    const w = blocker.stats.w;
    // same speed coming and going — the catch re-aims and re-owns, it never re-stats (no more ×2)
    const spd = Math.hypot(b.vx, b.vy ?? 0, b.vz);
    b.id = this.nextBid++;
    // The catcher owns it: the pstate MAP KEY is the id — member records carry no `.id` field.
    // Reading one here silently set `o` to undefined, which defeated both the shooter skip below
    // and the owner lookup in _hitPlayer: the relaunch landed 0.6u ahead (a collider's width away),
    // hit its own catcher on the next substep, and shoved them toward the shooter mid-block.
    b.o = id;
    // REQ-046: the relaunched round is the catcher's now — give them the same split-second arming
    // window a fresh shot gets, so a catch can never instantly bounce back and clip the catcher.
    b.armUntil = this.simT + FF_ARM_T;
    // 3D relaunch: aim at the attacker's chest, pitched when they stand above/below the catch point
    const tx = (foe && foe.alive && !foe.spect) ? foe.x - b.x : dir[0];
    const tz = (foe && foe.alive && !foe.spect) ? foe.z - b.z : dir[1];
    const ty = (foe && foe.alive && !foe.spect) ? (foe.y + GUN_Y * 0.8) - (blocker.y + GUN_Y) : -(b.vy ?? 0);
    const thd = Math.hypot(tx, tz);
    const tdy = Math.min(0.85 * thd, Math.max(-0.85 * thd, ty));
    const tlen = Math.hypot(thd, tdy) || 1;
    b.x = blocker.x + (thd > 0.001 ? (tx / thd) * 0.6 : 0);
    b.y = blocker.y + GUN_Y;
    b.z = blocker.z + (thd > 0.001 ? (tz / thd) * 0.6 : 0);
    // REQ-013: the relaunch flies the same mortar arc as any aimed shot — solve a low arc through
    // the attacker's chest at the round's current speed (the catch never re-stats, it re-aims);
    // out of solve range the old pitched relaunch takes over. No foe: keep the incoming direction.
    const psol = (foe && foe.alive && !foe.spect)
      ? solveLaunch(b.x, b.y, b.z, foe.x, foe.y + GUN_Y * 0.8, foe.z, spd, BULLET_GRAV)
      : null;
    if (psol) {
      b.vx = psol.vx; b.vy = psol.vy; b.vz = psol.vz;
    } else {
      const hk = spd * (thd / tlen);
      b.vx = (thd > 0.001 ? (tx / thd) * hk : dir[0] * spd);
      b.vy = spd * (tdy / tlen);
      b.vz = (thd > 0.001 ? (tz / thd) * hk : dir[1] * spd);
    }
    // (homT is gone — REQ-013: bounced-parry rounds re-target at bounce moments like any
    //  Target Bounce round, via the bounce-triggered _retargetHoming)
    b.life = w.life;                  // a fresh lease: rallies can run long
    b.dmg *= (blocker.stats.p.parryDmg ?? 1); // Vengeance: your round comes back harder than it left
    b.th = R2(b.dmg / WEAPON.dmg);           // …and the look follows: a vengeance return reads heavier mid-air
    b.pr = true;                      // kind bit 16: hot-gold tracer — "that is MY round, coming back"
    this.diag.caught += 1;
    blocker.rs.parries += 1; // REQ-041: the catch is a stat — "most parries" reads it at round end
    this.tree.playSound('catch', { at: [px, py, pz], volume: 0.6 }); // the clang is the reward — sting band on purpose
    this.vfx?.impact(px, py, pz, '#9fd8ff', 4); // shield-blue catch sparks at the stop point
    const actor = this._actorFor(id);
    if (actor) actor.recoil(); // every tab sees where it stuck and which way it flew: sparks + tok at the catch, pop of the relaunch
    this.host.broadcast({ t: 'event', kind: 'blockhit', by: id, x: R2(px), y: R2(py), z: R2(pz), dx: R2(dir[0]), dz: R2(dir[1]) });
  }

  /** Cosmetic pop where a round ricochets or dies against a pillar — tinted by its own kind bits so
   *  a parried gold round chips gold and a homing round chips violet. Death pops scale with the
   *  threat scalar: heavier rounds visibly hit harder. Render-only, authority-side (invariant 5). */
  _bulletChips(b, big = false) {
    if (!this.vfx) return;
    const kb = (b.ex ? 1 : 0) | (b.hom ? 2 : 0) | (b.poi ? 4 : 0) | (b.pr ? 16 : 0);
    const col = (kb & 16) ? PARRY_COLOR : kindColor(kb & 7);
    const n = big ? Math.round(5 * (b.th ?? 1)) + 3 : 2;
    this.vfx.impact(b.x, b.y, b.z, col, n);
    this.tree.playSound('tick', { at: [b.x, b.y, b.z], volume: 0.5 }); // impacts were silent — every chip clicks
    this.diag.chips = (this.diag.chips ?? 0) + 1; // QA hook: harnesses prove the pops fire
    // client tabs never simulate bullets — the chip rides as an authoritative fact (additive event
    // kind, invariant 6: old peers ignore it) so every tab renders the identical pop
    this.host.broadcast({ t: 'event', kind: 'chip', x: R2(b.x), y: R2(b.y), z: R2(b.z), col, n });
  }

  _simBullets(dt) {
    for (const b of this.bullets) {
      const spd = Math.hypot(b.vx, b.vz);
      // substep fast bullets so thin pillars never tunnel at fastball speeds
      const steps = Math.max(1, Math.ceil((spd * dt) / 0.35));
      const h = dt / steps;
      for (let s = 0; s < steps && !b.dead; s++) {
        const py = b.y; // deck/ground crossing test needs the pre-step height
        b.x += b.vx * h;
        b.z += b.vz * h;
        // Straight-trajectory era (2026-12-19 revert): BULLET_GRAV is 0, so vy never bleeds — every
        // round flies dead straight along its launch vector. Downward-aimed shots still descend and
        // land; flat/upward ones fly until the life lease or the 36u world bound culls them (below).
        // The existing surface/deck/pillar collision is unchanged; the vy<0 landing gate simply
        // only catches rounds that are actually moving down.
        b.vy = (b.vy ?? 0) - BULLET_GRAV * h;
        b.y += b.vy * h;
        // gate hook: track the highest point a ballistic round reaches (diag.arcRise, read by e2e)
        if (b.oy0 !== undefined && b.y > (b.ry ?? -999)) b.ry = b.y;

        // REQ-013 homing rework: the old continuous steering window (homT) is GONE — "homing was
        // crazy over powered anyway" (author). Rounds now re-target only at bounce moments (see
        // the pillar-bounce block below → _retargetHoming), so movers can dodge between bounces.

        // Solid-box collision — pillars AND decks, every face (BUG-024; author scope call:
        // "Anything that looks like a solid surface, including deck sides should stop bullets").
        // solidExit measures penetration on all three axes, reflects the minimum-penetration
        // face and hands back the exit point: the round is pushed clear of the face it left, so
        // one contact spends exactly one bounce (the old flip-without-push-out re-fired the
        // overlap inside the same box every substep and burned all bounces mid-pillar — the
        // "sometimes doesn't bounce on hit" report). Shots lobbed over short cover still pass:
        // a sphere clearing a box top never collides (BUG-006 prep).
        const ex = solidExit(b.x, b.y, b.z, b.r);
        if (ex) {
          // BUG-026 (author: "Explosive rounds is eating ricoche. Bullet should still bound and
          // explode on each bounce"): the contact decision is the pure `surfaceContact` — an
          // explosive round detonates on EVERY contact and, while bounces remain, also bounces and
          // keeps flying (a bouncing bomb); the final blast kills it. Normal rounds bounce if they
          // can, else pop. The sim applies the motion; the helper names the contract (unit-gated).
          const sc = surfaceContact(b.ex, b.b);
          if (sc.boom) {
            this._explode(b);
            if (ex.kind === 'deck') this.diag.boomsGround += 1; // deck faces count as ground (gate hook)
          }
          if (sc.bounce) {
            b.b -= 1;
            // Reflect the winning face; damping matches the old pillar bounce: the normal
            // component flips AND damps, the tangential components damp (kp = bounceKeep — the
            // "half speed per bounce" contract). Vertical faces also damp the horizontal pair.
            if (ex.axis === 0) { b.vx = -b.vx * b.kp; b.vz *= b.kp; }
            else if (ex.axis === 1) { b.vy = -(b.vy ?? 0) * b.kp; b.vx *= b.kp; b.vz *= b.kp; }
            else { b.vz = -b.vz * b.kp; b.vx *= b.kp; }
            b.x = ex.x; b.y = ex.y; b.z = ex.z; // stand clear of the face — no re-trigger inside the box
            // REQ-013: bounce-triggered re-target (replaces the old homT steering window) — the
            // round re-solves a fresh arc at the nearest living foe, no leading (dodgeable).
            if (b.hom) this._retargetHoming(b);
            this._bulletChips(b); // a ricochet sparks off the surface — bounces stop being silent
          } else {
            if (!b.ex) this._bulletChips(b, true); // no bounce left: a normal round pops where it dies
            b.dead = true; // (an explosive round already detonated above — this is its final blast)
            break;
          }
        }

        // REQ-013 gate fold: the highest rise any ballistic round reached (e2e reads diag.arcRise)
        if (b.oy0 !== undefined) this.diag.arcRise = Math.max(this.diag.arcRise ?? 0, (b.ry ?? b.y) - b.oy0);

        // Floor: the island/satellite top at y=0 (decks joined the solid-box solver above —
        // BUG-024). Straight-trajectory era: only DESCENDING rounds (vy<0, i.e. aimed at a point
        // below the muzzle) land here; flat and upward rounds fly past the floor and are culled
        // by the life lease / world bound instead. Ascending rounds still pass through one-way
        // decks for PLAYERS — the box solver above is bullet-only semantics. The `!ex` guard
        // keeps one contact = one bounce: a round that already reflected off a box this substep
        // can't also spend a bounce on the floor plane underneath it.
        if (!ex && !b.dead && (b.vy ?? 0) < 0 && onIsland(b.x, b.z) && py >= 0 && b.y <= 0) {
          // BUG-026: the floor follows the same pure rule as every solid face — an explosive round
          // detonates on contact AND keeps bouncing while it has bounces left; the last blast kills.
          const sc = surfaceContact(b.ex, b.b);
          if (sc.boom) { this._explode(b); this.diag.boomsGround += 1; } // island/satellite floor — same rule as decks
          if (sc.bounce) {
            // BUG-024: the floor ricochets too — reflect up, damp by bounceKeep (the same rule
            // as every other surface), stand the round clear so the next substep can't re-trigger
            b.b -= 1;
            b.y = 0.02;
            b.vy = -b.vy * b.kp;
            b.vx *= b.kp;
            b.vz *= b.kp;
            if (b.hom) this._retargetHoming(b);
            this._bulletChips(b);
          } else {
            if (!b.ex) this._bulletChips(b, true);
            b.dead = true;
          }
        }

        // block bubble: rounds entering an ACTIVE bubble are caught and parried back at their
        // shooter before they can reach anyone's body this tick — omnidirectional, split-second
        for (const [bid, bm] of this.pstate) {
          if (bid === b.o || !bm.alive || bm.spect) continue;
          if (bm.blockUntil <= this.simT) continue; // bubble down: let the round fly on
          const br = BLOCK.r * (bm.stats.p.blockR ?? 1); // Big Shield: a wider bubble catches more
          const dx = b.x - bm.x;
          const dy = b.y - (bm.y + GUN_Y * 0.8);
          const dz = b.z - bm.z;
          if (dx * dx + dy * dy + dz * dz > br * br) continue;
          this._parryBullet(b, bm, bid);
          break; // relaunched: nothing more to simulate for it this tick
        }

        // player collision: circle in x/z plus vertical overlap with the capsule
        for (const [fid, f] of this.pstate) {
          if (!f.alive || f.spect) continue;
          // REQ-046 (author: friendly fire on): everybody is a target — the shooter included — once
          // the round's split-second arming window has passed. friendlyFireHit only spares the OWNER
          // while the round is still arming (so a fast build doesn't instantly eat its own muzzle round).
          if (!friendlyFireHit(b, fid, this.simT)) continue;
          const dx = f.x - b.x;
          const dz = f.z - b.z;
          const rr = PLAYER_R + b.r;
          if (dx * dx + dz * dz > rr * rr) continue;
          if (b.y < f.y - b.r || b.y > f.y + PLAYER_H + b.r) continue;
          this._hitPlayer(b, fid);
          b.dead = true;
          break;
        }
      }
      b.life -= dt;
      // cull bullets that left the arena: tracers drifting over the void read as debris
      if (b.x * b.x + b.z * b.z > 1296 || b.life <= 0) b.dead = true; // world bound 36u: every arena's farthest satellite sits inside it (fortress ~30.5u since the ×1.5 scale-up)
    }
    if (this.bullets.some((b) => b.dead)) this.bullets = this.bullets.filter((b) => !b.dead);
  }

  /** Test-range respawn: back on your slot at full health (dummy or player), state reset clean. */
  _respawnMember(id, m) {
    const [sx, sz] = m._home ?? SPAWNS[id % SPAWNS.length];
    m.alive = true;
    m.spect = false;
    m.hp = m.stats.p.maxhp;
    m.mhp = m.stats.p.maxhp;
    m.x = sx; m.z = sz; m.y = 0;
    m.vy = 0; m.kb = [0, 0];
    m.poisonUntil = -1; m.poisonPool = 0; m.poisonBy = -1;
    m.fireCd = 0;
    m.prevJump = false;
    m.floorY = 0; // respawn lands on the ground plane; the pad cooldown resets too (no instant relaunch)
    m.padCd = 0;
    m._respawnT = 0;
    m.blockCharges = m.stats.p.blockBank ?? BLOCK.bank; // bank resets full; refill clock stops
    m.blockUntil = -1;
    m.blockNext = -1;
    m.prevBlock = false;
    m.ammo = m.stats.w.mag ?? WEAPON.mag;
    m.reloadUntil = -1;
    m.yaw = Math.atan2(-sx, -sz); // face the island centre again
    const actor = this._actorFor(id);
    actor.snapTo(sx, 0, sz, m.yaw);
    actor.visible = true;
    actor.resetAnim(); // back on your feet: clear the death hold from the sandbox fall
    actor.setPoisoned(false);
  }

  /** The living foe nearest (bx, bz) — what a homing bullet chases; the shooter never is one. */
  _nearestFoe(id, bx, bz) {
    let best = null;
    let bd = Infinity;
    for (const [fid, f] of this.pstate) {
      if (fid === id || !f.alive || f.spect) continue;
      const d = Math.hypot(f.x - bx, f.z - bz);
      if (d < bd) {
        bd = d;
        best = f;
      }
    }
    return best;
  }

  /**
   * REQ-013 homing rework (author: "homing was crazy over powered anyway" → "less heatseeking and
   * more retarget trajectory to nearest player on bounce"): called at every bounce. Straight-
   * trajectory era (2026-12-19): re-aims DEAD STRAIGHT at the nearest living foe's chest using the
   * round's CURRENT total speed (bounce damping included), with NO leading — the foe can sidestep
   * the redirected round, which is the dodge window the old continuous steering never gave. No foe
   * in sight: the reflected velocity carries on untouched. (This used to solveLaunch a fresh ARC;
   * with BULLET_GRAV=0 the solver declines, so a straight re-aim keeps homing alive — and the
   * "re-target reach" balance now rides the round's life lease, not a solver range limit.)
   */
  _retargetHoming(b) {
    const tgt = this._nearestFoe(b.o, b.x, b.z);
    if (!tgt) return;
    const sp = Math.hypot(b.vx, b.vy ?? 0, b.vz);
    const v = straightAim(b.x, b.y, b.z, tgt.x, tgt.y + GUN_Y * 0.8, tgt.z, sp);
    if (v) { b.vx = v.vx; b.vy = v.vy; b.vz = v.vz; } // no foe offset from the bounce point: keep the reflection
  }

  _hitPlayer(b, fid) {
    const f = this.pstate.get(fid);
    const owner = this.pstate.get(b.o);
    // Killer Instinct: a rolled crit doubles THIS hit's damage (splash stays honest — it is not "your round")
    let dmg = b.dmg;
    let crit = false;
    if ((owner?.stats.p.crit ?? 0) > 0 && Math.random() < owner.stats.p.crit) {
      dmg *= owner.stats.p.critMul ?? 1;
      crit = true;
    }
    if (b.poi) {
      // Vanilla delivery (REQ-028): the round's damage IS the poison pool — no instant impact.
      // It drips out over POISON_TIME (poisonTick); a fresh hit re-phases the drain and hands the
      // kill feed its attribution (the pool's last poisoner).
      f.poisonPool = (f.poisonPool ?? 0) + dmg;
      f.poisonUntil = Math.max(f.poisonUntil, this.simT + POISON_TIME);
      f.poisonBy = b.o;
    } else {
      f.hp -= dmg;
    }
    // REQ-041: the ledger books the hit's full damage at impact — poison pools count as damage
    // dealt/taken when they land (the drip is delivery, not a second source), splash books separately
    // in _explode. Headshots are a STAT zone only (impact in the top ~28% of the capsule — no
    // damage bonus; a headshot damage multiplier is a balance call left to the author).
    if (owner) {
      owner.rs.hits += 1;
      owner.rs.dealt += dmg;
      if (b.y > f.y + PLAYER_H * 0.72) owner.rs.heads += 1;
    }
    f.rs.taken += dmg;
    const L = Math.hypot(b.vx, b.vz) || 1;
    const kres = f.stats.p.knockResist ?? 1; // Immovable Object: knockback taken shrinks toward zero
    f.kb[0] += (b.vx / L) * b.kn * kres;
    f.kb[1] += (b.vz / L) * b.kn * kres;
    if (owner && owner.stats.p.lifetap > 0) {
      owner.hp = Math.min(owner.mhp, owner.hp + owner.stats.p.lifetap);
    }
    // combat feedback: sparks at the impact (scaled by effective threat — crits and heavy rounds
    // visibly land harder), a damage number (gold for crits), and the victim flashing white
    const kb = (b.ex ? 1 : 0) | (b.hom ? 2 : 0) | (b.poi ? 4 : 0);
    this.vfx?.hitPop(b.x, b.y, b.z, kindColor(kb), dmg / WEAPON.dmg);
    this.diag.hitFx = (this.diag.hitFx ?? 0) + 1; // QA hook: harnesses prove hit juice fires
    if (!b.poi) this.vfx?.number(f.x, f.y + PLAYER_H + 0.35, f.z, `-${Math.round(dmg)}`, crit ? '#ffe066' : (b.ex ? '#ff9a3c' : '#ffffff')); // poison hits show no impact number — the drip ticks say it (REQ-028)
    const hitActor = this._actorFor(fid);
    hitActor.flash();
    hitActor.avatar?.playHit?.(); // the knockback sells the reaction — even mid-jog
    // impact sound (REQ-032): clients never simulate bullets, so the thwack rides the wire like
    // `die`/`boom` do — additive `hit` kind, authority plays its own locally (it never hears its
    // own broadcast). Killer Instinct crits get the heavier crack. Poison impacts included: it is
    // a physical hit even when the damage story is told by the drip.
    this.tree.playSound(crit ? 'hit_crit' : 'hit', { at: [f.x, f.y + 1, f.z], volume: crit ? 0.45 : 0.4 });
    this.host.broadcast({ t: 'event', kind: 'hit', x: R2(f.x), y: R2(f.y + 1), z: R2(f.z), crit });
    // floor hp across the session for MY fighter only — QA/e2e reads this to prove "nothing ever
    // hit the player". Scoped to member 0 deliberately: dummies dying (e.g. to their own parried
    // round) must not pollute the assertion with somebody else's damage ledger.
    if (fid === 0) this.diag.minHp = Math.min(this.diag.minHp ?? Infinity, R2(f.hp));
    if (b.ex) this._explode(b, fid);
    if (f.hp <= 0) this._kill(fid, b.ex ? 'boom' : 'shot', b.o);
  }

  _explode(b, skipId = null) {
    const own = this.pstate.get(b.o); // REQ-041: splash damage books to the detonator's ledger
    for (const [fid, f] of this.pstate) {
      if (!f.alive || f.spect || fid === skipId) continue;
      // REQ-046 (author: "explosions should be a hazard to everybody including the person that
      // fired them"): splash hurts the detonator too — spared only while their own round is still
      // arming (the split-second window that stops an instant point-blank self-kill). skipId is the
      // player who took the DIRECT hit (a player-hit blast) so they aren't double-dipped.
      if (!friendlyFireHit(b, fid, this.simT)) continue;
      const dx = f.x - b.x;
      const dz = f.z - b.z;
      if (dx * dx + dz * dz > EXPLODE_R * EXPLODE_R) continue;
      f.hp -= b.dmg;
      f.rs.taken += b.dmg;
      if (own) own.rs.dealt += b.dmg;
      const L = Math.hypot(dx, dz) || 1;
      const kres = f.stats.p.knockResist ?? 1; // splash obeys knock resistance too
      f.kb[0] += (dx / L) * b.kn * 1.2 * kres;
      f.kb[1] += (dz / L) * b.kn * 1.2 * kres;
      if (f.hp <= 0) this._kill(fid, 'boom', b.o);
    }
    this.tree.playSound('hit', { at: [b.x, b.y, b.z], volume: 0.55, pitch: 0.6 });
    // the visible half of an explosion — authority-side now; every tab gets it via the broadcast below
    this.vfx?.explosion(b.x, b.y, b.z, EXPLODE_R); // REQ-045: the shockwave matches the real splash radius
    this.tree.playSound('boom', { at: [b.x, b.y, b.z], volume: 0.5 });
    this.host.broadcast({ t: 'event', kind: 'boom', x: R2(b.x), y: R2(b.y), z: R2(b.z) });
  }

  _kill(id, cause, by) {
    const m = this.pstate.get(id);
    if (!m || !m.alive) return;
    m.alive = false;
    m.rs.deaths += 1; // REQ-041: every death books — fall/poison/sudden included (no killer to credit)
    this.diag.kills += 1;
    this.tree.playSound('die', { volume: 0.45 }); // the authority never hears its own broadcasts; die stays the quietest kill sound (author 2026-12-16)
    this.vfx?.deathBurst(m.x, m.y, m.z, slotColor(id), cause === 'boom'); // burst in the victim's slot color
    // REQ-023: solve the knock-back from the killing blow (away from the attacker, upward bias).
    // Render-only — it rides the additive `die` vector below + the local actor; the sim position,
    // hitboxes and round flow never see it. Fall/poison/sudden deaths solve to null (no launch).
    const km = by != null ? this.pstate.get(by) : null;
    if (km && km !== m) km.rs.kills += 1; // REQ-041: the killing blow credits its owner — REQ-046 friendly fire makes self-kills possible, and the km !== m guard books nobody for them
    const launch = deathLaunch(cause, { x: m.x, y: m.y, z: m.z }, km ? { x: km.x, y: km.y, z: km.z } : null);
    if (launch) this.diag.launches += 1; // gate hook: a blow that earned a fling
    const actor = this._actorFor(id);
    actor.playDeath(launch); // the rigged five fall on the spot (body hides after the clip reads); the noodle leaves at once
    this.host.broadcast({ t: 'event', kind: 'die', victim: id, by, cause, name: m.name, x: R2(m.x), y: R2(m.y), z: R2(m.z),
      ...(launch ? { lx: R2(launch[0]), ly: R2(launch[1]), lz: R2(launch[2]) } : null) });
    this._killFeed(id, by, cause, m.name); // §E: the authority never hears its own broadcast, so it feeds itself
    if (this.sandbox) {
      // test range: nobody wins anything — respawn you or the dummy and keep the sandbox running
      if (id === 0) this._banner('Down! Respawning…');
      m._respawnT = 2;
      return;
    }
    if (id === 0) this._banner(`Eliminated (${cause}) — spectating the round`); // host tab's own death
    if (this.phase !== 'round') return;
    const fighters = [...this.pstate.entries()].filter(([, mm]) => mm.alive && !mm.spect);
    if (fighters.length > 1) return;
    this.winnerId = fighters.length === 1 ? fighters[0][0] : null;
    // losers for the draft: everyone who fought this round except the winner (all of them on a draw)
    this.losers = [...this.pstate.entries()].filter(([mid, mm]) => !mm.spect && mid !== this.winnerId).map(([mid]) => mid);
    this._endRound();
  }

  _handleCos(id, msg) {
    // cosmetics are render-only: sanitise against the catalogue, store, answer. The look travels
    // in the next snapshot — nothing about hitboxes or damage depends on it (design rule §18).
    const m = this.pstate.get(id);
    if (!m) return;
    m.cos = sanitizeCosmetics(msg?.cos);
    this.host.sendTo(id, { t: 'cos_ack', rid: msg?.rid, ok: true });
  }

  _handleChar(id, msg) {
    // character picks are render-only too (design rule §18): sanitise against the roster, store,
    // answer. The body travels in the next snapshot's `ch` field — hitboxes are character-blind.
    const m = this.pstate.get(id);
    if (!m) return;
    m.ch = sanitizeChar(msg?.ch);
    this.diag.chars[id] = m.ch;
    this.host.sendTo(id, { t: 'ch_ack', rid: msg?.rid, ok: true });
  }

  _endRound() {
    if (this.winnerId !== null) {
      const m = this.pstate.get(this.winnerId);
      m.wins += 1;
      this.diag.wins[this.winnerId] = m.wins;
      if (this.winnerId === 0) this._awardBucks(WIN_BUCKS); // the host tab's own round win
      this._actorFor(this.winnerId)?.wash(); // §E: gold glow pulse on the winner — the authority tab renders it too
    }
    this.phase = 'end';
    this.phaseT = END_TIME;
    const name = this.winnerId !== null ? this.pstate.get(this.winnerId).name : null;
    this.host.broadcast({ t: 'event', kind: 'round_end', winner: this.winnerId, name, draw: this.winnerId === null });
    // REQ-041: the between-round stats — the authority snapshots every ledger into an additive
    // event (invariant 6: old peers ignore the unknown kind, no version bump) and renders its own
    // copy locally (it never hears its own broadcast). The facts panel stays up from round end
    // until the next round starts — under the draft overlay for the drafters, in the open for the
    // winner and spectators.
    const rows = [...this.pstate.entries()].map(([id, m]) => ({
      id, name: m.name, ...m.rs, dealt: R2(m.rs.dealt), taken: R2(m.rs.taken),
    }));
    this.host.broadcast({ t: 'event', kind: 'round_stats', n: this.roundN, rows });
    this._showRoundStats(rows, this.roundN);
    this.tree.playSound('round', { volume: 0.5 });
    this._banner(this.winnerId === null ? 'Draw — no point awarded!' : `${name} wins the round!`);
  }

  _afterEnd() {
    const w = this.winnerId !== null ? this.pstate.get(this.winnerId) : null;
    if (w && w.wins >= (this.cfg?.wins ?? WINS_NEEDED)) {
      this.phase = 'matchend';
      this.phaseT = MATCH_RESET;
      this.host.broadcast({ t: 'event', kind: 'match_end', id: this.winnerId, name: w.name });
      this.tree.playSound(this.winnerId === 0 ? 'win' : 'defeat', { volume: 0.55 }); // the champion hears the fanfare, the host-tab loser hears the descent (REQ-032)
      this._banner(`${w.name} WINS THE MATCH! New match starting…`);
      this._showVictory(this.winnerId, w.name); // REQ-042: the authority renders its own copy (it never hears its own broadcast)
      if (this.winnerId === 0) this._awardBucks(MATCH_BUCKS); // the host tab won the match
    } else {
      this._startDraft();
    }
  }

  _dealOffers() {
    const ids = CARD_POOL.map((c) => c.id);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    return ids.slice(0, this.cfg?.offers ?? OFFERS_DEFAULT);
  }

  /**
   * REQ-043 (author ask: "Instead of countdown, use first card pick as a ready up button"): deal
   * starting-card offers in the open lobby. No argument deals everyone still pending (lobby entry);
   * an id deals just that joiner. Lobby deals are PRIVATE — the joiner's cards ride the welcome
   * baseline (race-free), nobody else needs them (builds travel on `picked`). The trickle grace
   * re-arms on every deal, so a joiner always gets a full window to read and pick.
   */
  _dealLobbyOffers(onlyId = null) {
    for (const id of [...this.pstate.keys()]) {
      if (onlyId !== null && id !== onlyId) continue;
      if (this.offers.has(id)) continue; // never re-deal over a pending pick
      const m = this.pstate.get(id);
      if (!m || m.spect) continue;
      this.offers.set(id, this._dealOffers());
    }
    // a JOINER arriving re-arms the trickle grace — they get a full window to read and pick.
    // (Lobby entry deals the solo host their own card; that must NOT shorten the solo wait.)
    if (onlyId !== null) this.lobbyT = LOBBY_GRACE;
    // the host sees their own deal through the same overlay clients get
    if (onlyId === null && this.offers.has(0)) this._showDraft(this.offers.get(0), true);
  }

  /** REQ-043 anti-stall: someone never read the overlay — auto-pick their first offer and roll on. */
  _timeoutLobby() {
    for (const [id, cards] of [...this.offers]) this._applyPick(id, cards[0], true);
    this._startIntro();
  }

  _startDraft() {
    this.offers.clear();
    this.pickedDraft.clear();
    for (const id of this.losers) {
      const m = this.pstate.get(id);
      if (!m) continue; // left before the draft
      const cards = this._dealOffers();
      this.offers.set(id, cards);
      this.host.broadcast({ t: 'event', kind: 'offer', by: id, cards });
    }
    // QA hook: who got offered THIS draft — the e2e face check asserts against a tab that was
    // actually dealt (whoever loses depends on fight tempo; a bot ring-out makes the host the loser)
    this.diag.drafted = [...this.offers.keys()];
    this.phase = 'draft';
    // REQ-007: the host's pick rules the room's draft time (5–60s, default DRAFT_TIME)
    this.phaseT = this.cfg?.draftT ?? DRAFT_TIME;
    this.diag.draftStartT = this.phaseT; // gate: the draft phase really started at the configured time
    // a human host drafts through the same overlay clients get — show it locally
    if (this.offers.has(0)) this._showDraft(this.offers.get(0));
    if (this.offers.size === 0) this._startIntro(); // nobody left to draft (everyone left): roll on
  }

  _timeoutDraft() {
    // nobody picked in time: auto-pick the first offered card so the match keeps moving
    for (const [id, cards] of [...this.offers]) this._applyPick(id, cards[0], true);
    if (this.phase === 'draft') this._startIntro(); // _applyPick may have closed the draft already
  }

  _handlePick(id, msg) {
    const rid = msg?.rid;
    const fail = () => this.host.sendTo(id, { t: 'pick_ack', rid: typeof rid === 'number' ? rid : -1, ok: false });
    // REQ-043: picks are valid in the lobby too — the first card pick IS the ready-up
    if (this.phase !== 'draft' && this.phase !== 'lobby') return fail();
    let seen = this.seenPicks.get(id);
    if (!seen) {
      seen = new Set();
      this.seenPicks.set(id, seen);
    }
    if (!Number.isFinite(rid) || seen.has(rid)) return fail(); // dedup: replays change nothing (invariant 4)
    const cards = this.offers.get(id);
    if (!cards || !cards.includes(msg?.card)) return fail();
    seen.add(rid);
    if (seen.size > 64) {
      const oldest = seen.values().next().value;
      seen.delete(oldest);
    }
    this._applyPick(id, msg.card, false);
    this.host.sendTo(id, { t: 'pick_ack', rid, ok: true });
  }

  _applyPick(id, card, auto) {
    const m = this.pstate.get(id);
    if (!m || !this.offers.has(id)) return;
    m.cards.push(card);
    m.stats = computeStats(m.cards);
    m.mhp = m.stats.p.maxhp;
    // heal is card data now (extrahealth +25, glass cannon -30): apply, clamp into the new pool —
    // never below 1 (a draft can't kill you), never above the pool the card just produced
    const heal = CARD_POOL.find((k) => k.id === card)?.p?.heal;
    if (heal != null) m.hp = Math.max(1, Math.min(m.mhp, m.hp + heal));
    this.offers.delete(id);
    this.pickedDraft.add(id);
    this.diag.builds[id] = [...m.cards];
    this.host.broadcast({ t: 'event', kind: 'picked', by: id, card, auto });
    this.tree.playSound('pick', { volume: 0.5 });
    if (id === 0) this._hideDraft(); // host tab picked locally: close its overlay
    // single choke point: every pick path (client request, host click, bot, timeout) ends here
    // REQ-043: in a multiplayer lobby the last ready-up starts the trickle grace (the tick fires
    // the intro once it burns down); a lone host's pick must NOT shorten the solo wait — friends
    // still trickle in. In the draft the last pick starts the next round immediately, unchanged.
    if (this.phase === 'lobby' && this.offers.size === 0 && this.pstate.size >= 2) this.lobbyT = LOBBY_GRACE;
    if (this.phase === 'draft' && this.offers.size === 0) this._startIntro();
  }

  _botPickSelf() {
    if (!this._auto || !this.offers.has(0)) return;
    this._applyPick(0, this.offers.get(0)[0], true);
  }

  _startIntro() {
    this.roundN += 1;
    // REQ-005 (author: "the levels should change every round"): live matches rotate the arena each
    // round. Round 1 keeps the host's pick; every later round advances to the next level in the
    // pool — never the same one twice running. Sandbox never rotates: its picker is a practice tool.
    if (this.roundN > 1 && this.cfg.rotate !== false && !this.sandbox) {
      const i = LEVELS.findIndex((l) => l.id === this._arenaId);
      const next = LEVELS[(i + 1) % LEVELS.length];
      if (next && next.id !== this._arenaId) this._rotateArena(next.id);
    }
    this.phase = 'intro';
    this.phaseT = INTRO_TIME;
    this._sawIntro = true; // REQ-008: the GO flash fires on the round start that follows an intro
    this.host.broadcast({ t: 'event', kind: 'intro', n: this.roundN });
    this._banner(`Round ${this.roundN} — get ready`); // host tab: it never hears its own broadcast
  }

  /** Between-rounds arena swap: geometry + physics flip, then every member is re-seated on the new
   *  ring with the same clean-ground discipline as the sandbox swap — nobody floats over the old
   *  void or stands inside a pillar during the intro countdown. The snapshot `lv` scalar carries the
   *  new id; clients call _applyArena off it (shared truth, invariant 5). Match state (scores,
   *  builds) is untouched — this only moves the ground. */
  _rotateArena(id) {
    this._applyArena(id);
    for (const [mid, m] of this.pstate) {
      const [sx, sz] = SPAWNS[mid % SPAWNS.length];
      m.x = sx; m.z = sz; m.y = 0; m.vy = 0; m.kb = [0, 0];
      m._home = [sx, sz]; // respawn anchors land on the new island too
    }
    this.bullets.length = 0; // nothing survives from the previous arena's airspace
  }

  _startRound() {
    this.bullets = [];
    this.sudden = false;
    this.roundT = ROUND_TIME;
    this.diag.movedPath = {}; // path lengths are per-round (see the integration site)
    for (const [id, m] of this.pstate) {
      m.alive = true;
      m.spect = false;
      m.hp = m.stats.p.maxhp;
      m.mhp = m.stats.p.maxhp;
      m.kb = [0, 0];
      m.vy = 0;
      m.y = 0;
      m.poisonUntil = -1; m.poisonPool = 0; m.poisonBy = -1;
      m.rs = emptyRoundStats(); // REQ-041: the ledger is per-round — fresh books every round
      m.fireCd = 0;
      m.prevJump = false;
      m.blockCharges = m.stats.p.blockBank ?? BLOCK.bank;
      m.blockUntil = -1;
      m.blockNext = -1;
      m.prevBlock = false;
      m.ammo = m.stats.w.mag ?? WEAPON.mag;
      m.reloadUntil = -1;
      const [sx, sz] = SPAWNS[id % SPAWNS.length];
      m.x = sx;
      m.z = sz;
      m.aim = norm2([-sx, -sz]);
      m.yaw = Math.atan2(m.aim[0], m.aim[1]);
      const actor = this._actorFor(id);
      actor.claimedBy = id;
      actor.visible = true;
      actor.resetAnim(); // fresh round: clear any death/dance/block hold from the last one
      actor.position.set(sx, 0, sz);
      actor.rotation.y = m.yaw;
      actor.target = null;
      actor.yawTarget = null;
    }
    this.phase = 'round';
    this.host.broadcast({ t: 'event', kind: 'round_start', n: this.roundN });
    this.tree.playSound('round', { volume: 0.5 });
    if (this._sawIntro) this._flashGo(); // REQ-008: GO! closes the countdown — sandbox boots skip it
    this._sawIntro = false;
    this._hideBanner();
    this._hideDraft();
    this._hideRoundStats(); // REQ-041: the facts panel closes when the next round boots
  }

  _newMatch() {
    this._hideVictory(); // REQ-042: the overlay never survives into the fresh match
    for (const m of this.pstate.values()) {
      m.wins = 0;
      m.cards = [];
      m.stats = computeStats([]);
    }
    this.diag.wins = Object.fromEntries([...this.pstate.keys()].map((id) => [id, 0]));
    this.diag.builds = {};
    this.roundN = 0;
    this.host.broadcast({ t: 'event', kind: 'match_start' });
    this._hideBanner();
    this._startIntro();
  }

  // ---- snapshots ---------------------------------------------------------------------------------------------

  _playerList() {
    return [...this.pstate.entries()].map(([id, m]) => ({
      id, name: m.name, x: R2(m.x), y: R2(m.y), z: R2(m.z), yaw: R2(m.yaw),
      hp: Math.max(0, Math.ceil(m.hp)), mhp: m.mhp, wins: m.wins,
      alive: m.alive, spect: m.spect, cards: m.cards, cos: m.cos,
      ch: m.ch, // additive v1 field: the member's character pick (roster id) — render-only, clients rebuild on change
      fy: m.floorY > -900 ? m.floorY : -999, // additive: surface underfoot — the avatar's air check is relative to it (decks included)
      po: m.poisonUntil > this.simT ? 1 : 0, // additive v1 field: green rim + drips on client tabs
      am: m.ammo, rl: m.reloadUntil > 0 ? 1 : 0, // additive: magazine state for the HUD + reload click
      bc: m.blockCharges ?? 0, bl: m.blockUntil > this.simT ? 1 : 0, // additive: block charges + bubble lit
      is: m.appliedSeq, // additive REQ-010: the last input seq the authority applied — predicted clients defer corrections while it lags their last send
    }));
  }

  _snap() {
    const players = this._playerList();
    this.diag.positions = Object.fromEntries(players.map((p) => [p.id, [p.x, p.z, R2(p.y)]])); // additive third slot: feet height (harnesses prove deck landings with it)
    for (const p of players) this.diag.hp[p.id] = p.hp;
    const bullets = this.bullets.slice(0, MAX_BULLETS).map((b) => ({
      i: b.id, o: b.o, x: R2(b.x), y: R2(b.y), z: R2(b.z),
      // kind bits above the card-kind triad (1 ex, 2 hom, 4 poi): 16 parried — additive, so old
      // clients mask with &7 and simply tint it like their card kind
      k: (b.ex ? 1 : 0) | (b.hom ? 2 : 0) | (b.poi ? 4 : 0) | (b.pr ? 16 : 0),
      s: R2(b.s),
      dm: b.th, // threat scalar: damage ÷ base weapon damage — clients scale the look with it (additive; old tabs ignore)
    }));
    this.host.broadcast({
      t: 'snap', seq: ++this.snapSeq, ph: this.phase, n: this.roundN,
      tm: R2(Math.max(0, this.phase === 'round' ? this.roundT : this.phaseT)), sd: this.sudden,
      wn: this.cfg.wins, of: this.cfg.offers, // match settings ride every snapshot (additive): late joiners learn the rules
      dft: this.cfg.draftT,                   // REQ-007: the draft time rides too (additive) — every tab reads the room's value
      lv: this._arenaId ?? 'ring',            // active arena id — clients swap geometry + physics off this one scalar
      players, bullets,
    });
    // the authority never receives its own broadcasts: drive the host tab's HUD from the same state
    this._updateHud(this.phase === 'round' ? this.roundT : this.phaseT);
  }

  // ---- client ------------------------------------------------------------------------------------------------------

  async _startClient(code, name) {
    try {
      this.client = await joinGame(code, name || 'Guest', {
        onMessage: (msg) => this._onServerMessage(msg),
        onClosed: () => this._roomEnded(),
      });
    } catch (e) {
      this.errors.push(`join: ${e?.message ?? e}`);
      return;
    }
    this.role = 'client';
    this.code = (code || '').toUpperCase();
    this.youId = this.client.youId;
    this.diag.role = 'client';
    const w = this.client.welcome;
    for (const p of w.players ?? []) this._applySnapPlayer(p, true);
    this.phase = w.ph ?? 'menu';
    // REQ-043: a lobby joiner's starting-card deal rides the welcome baseline (race-free — the
    // offer event would race the welcome for youId). The pick IS the ready-up; the client-side
    // fight bot (_tickClient) picks automatically under ?auto=fight, same as draft picks.
    if (w.offer && this.phase === 'lobby') {
      this.myOffers = w.offer;
      this._botPicked = false;
      this._showDraft(w.offer, true);
    }
    // REQ-008 fix: arm the GO flash from the phase MIRROR, not just the one-shot `intro` event —
    // a client that joins mid-intro misses that event but still sees phase 'intro' in the welcome
    // baseline. Without this, round_start skips _flashGo and the last countdown number sticks.
    if (this.phase === 'intro') this._sawIntro = true;
    this.roundN = w.n ?? 0;
    this.diag.youId = this.youId;
    this.diag.seesBaseline = (w.players ?? []).length;
    this.diag.memberCount = this.pstate.size;
    this.diag.connected = true;
    this.diag.spect = this.pstate.get(this.youId)?.spect ?? false;
    const me = this.pstate.get(this.youId);
    if (me) this.diag.movedFrom = [me.x, me.z];
    if (this.pstate.get(this.youId)?.spect) this._banner('Spectating — you join at the next round');
    this._showHud();
    this._attachVoice();
    // character pick: the select screen's choice rides to the authority, which sanitises it against
    // the roster and answers — the body arrives in the next snapshot's `ch` field (additive, no bump)
    this.client.send({ t: 'ch', rid: ++this.charSeq, ch: this.cfg.ch });
  }

  _roomEnded() {
    // the host tab is the room: closing it ends the room. Fall back to the menu with a note.
    this.role = null;
    this.client = null;
    this.pstate.clear();
    this.bullets = [];
    for (const a of this.actors) {
      a.visible = false;
      a.claimedBy = null;
      a.target = null;
      a.yawTarget = null;
    }
    for (const b of this.pool) b.release();
    document.getElementById('hud').hidden = true;
    const menu = document.getElementById('menu');
    menu.hidden = false;
    document.getElementById('note').textContent = 'The room ended (the host tab closed). Create a new one or join another.';
  }

  _onServerMessage(msg) {
    if (msg.t === 'voice') {
      this.voice?.handle(msg.from, msg.data); // authority-stamped by the room before it gets here
      return;
    }
    if (msg.t === 'talk') {
      this._setTalking(msg.from, !!msg.speaking);
      return;
    }
    if (msg.t === 'snap') {
      this.phase = msg.ph;
      // REQ-008 fix: the continuous phase mirror arms the GO flash — a client that missed the
      // one-shot `intro` event (joined mid-intro) still sees 'intro' here, so round_start fires
      // GO + pad pulse + sudden-reset instead of leaving the last number stuck on screen.
      if (this.phase === 'intro') this._sawIntro = true;
      this.roundN = msg.n;
      this.sudden = msg.sd;
      this.diag.phase = msg.ph;
      this.diag.roundN = msg.n;
      // match settings mirror: clamped again on receipt — defence in depth, same discipline as cosmetics
      if (Number.isFinite(msg.wn) || Number.isFinite(msg.of)) {
        const clamp = (v, dflt, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : dflt);
        this.cfg = { ...this.cfg, wins: clamp(msg.wn, WINS_NEEDED, 1, 10), offers: clamp(msg.of, OFFERS_DEFAULT, 1, 6) };
        this.diag.wn = this.cfg.wins;
        this.diag.of = this.cfg.offers;
        this._cfgHint();
      }
      // REQ-007: the draft time mirrors the same way (additive `dft` scalar; old tabs ignore it)
      if (Number.isFinite(msg.dft)) {
        this.cfg = { ...this.cfg, draftT: Math.min(60, Math.max(5, Math.round(msg.dft))) };
        this.diag.dft = this.cfg.draftT;
      }
      // arena swap: one scalar, same data — geometry visibility + physics bindings move together
      if (typeof msg.lv === 'string' && msg.lv !== this._arenaId) this._applyArena(msg.lv);
      if (msg.bullets && msg.bullets.length > this.diag.maxBulletsSeen) this.diag.maxBulletsSeen = msg.bullets.length;
      for (const p of msg.players) this._applySnapPlayer(p, false);
      this._respawnSnap = false; // consumed: only the ONE snapshot after round_start snaps to spawns
      this.diag.positions = Object.fromEntries((msg.players ?? []).map((p) => [p.id, [p.x, p.z]]));
      this._renderBullets(msg.bullets ?? [], false);
      this._updateHud(msg.tm);
      return;
    }
    if (msg.t !== 'event') {
      if (msg.t === 'pick_ack') {
        if (msg.ok) this.diag.pickAckOk += 1;
        else this.diag.pickAckNo += 1;
      }
      return;
    }
    switch (msg.kind) {
      case 'join': {
        if (!this.pstate.has(msg.id)) {
          const m = this._newMember(msg.name);
          m.alive = false; // placeholder until the next snapshot fills it in
          m.spect = true;
          this.pstate.set(msg.id, m);
        }
        this.diag.memberCount = this.pstate.size;
        break;
      }
      case 'leave': {
        this.pstate.delete(msg.id);
        const actor = this._actorFor(msg.id);
        if (actor) {
          actor.visible = false;
          actor.claimedBy = null;
          actor.clearPose(); // a departing member must not interpolate across the gap
        }
        this.diag.memberCount = this.pstate.size;
        break;
      }
      case 'shoot': {
        const m = this.pstate.get(msg.by);
        if (m) {
          this.tree.playSound('shoot', { at: [m.x, m.y + GUN_Y, m.z], volume: 0.35 });
          // muzzle pop from the shooter's last-known pose and their card kind — same look as host tab
          const w = m.stats?.w;
          const kb = w ? ((w.explosive ? 1 : 0) | (w.homing ? 2 : 0) | (w.poison ? 4 : 0)) : 0;
          const yaw = m.yaw ?? 0;
          this.vfx?.muzzle(m.x + Math.sin(yaw) * 0.6, m.y + GUN_Y, m.z + Math.cos(yaw) * 0.6, Math.sin(yaw), Math.cos(yaw), kindColor(kb));
          this._actorFor(msg.by).recoil();
          this._actorFor(msg.by).avatar?.playShot?.(); // the shoot pose rides the same event as the sound
        }
        break;
      }
      case 'die': {
        const m = this.pstate.get(msg.victim);
        if (m) m.alive = false;
        const actor = this._actorFor(msg.victim);
        // REQ-023: the authority's knock-back vector rides the additive `die` fields; a missing
        // vector (old authority) degrades to the old in-place fall — never a crash (invariant 6).
        const launch = (typeof msg.lx === 'number' && typeof msg.ly === 'number' && typeof msg.lz === 'number')
          ? [msg.lx, msg.ly, msg.lz] : null;
        if (actor) actor.playDeath(launch); // the same fall + fling on every tab; the hide timer matches the authority's
        this.tree.playSound('die', { volume: 0.45 });
        // burst where the authority says they fell — event coords are authoritative facts, not guesses
        if (typeof msg.x === 'number') {
          this.vfx?.deathBurst(msg.x, msg.y ?? 0, msg.z, slotColor(msg.victim), msg.cause === 'boom');
        }
        if (msg.victim === this.youId) this._banner(`Eliminated (${msg.cause}) — spectating the round`);
        this._killFeed(msg.victim, msg.by, msg.cause, msg.name); // §E: every tab renders the same feed
        break;
      }
      case 'boom': {
        // explosive detonation: the authority decided it and broadcast where — every tab renders it
        if (typeof msg.x === 'number') {
          this.vfx?.explosion(msg.x, msg.y ?? 0, msg.z, EXPLODE_R); // REQ-045: radius is a shared rules constant — no wire change
          this.tree.playSound('boom', { at: [msg.x, msg.y ?? 0, msg.z], volume: 0.5 });
        }
        break;
      }
      case 'hit': {
        // body impact (REQ-032): additive kind — old peers ignore it safely (protocol policy).
        // The authority plays its own locally in _hitPlayer; every tab hears the thwack, or the
        // heavier Killer Instinct crack, where the round actually landed.
        if (typeof msg.x === 'number') {
          this.tree.playSound(msg.crit ? 'hit_crit' : 'hit', { at: [msg.x, msg.y ?? 0, msg.z], volume: msg.crit ? 0.45 : 0.4 });
        }
        break;
      }
      case 'pad': {
        // a launch pad fired somewhere — every tab hears the whoosh at the pad (the arc itself is
        // authority-simulated and rides snapshots)
        if (typeof msg.x === 'number') this.tree.playSound('pad', { at: [msg.x, msg.y ?? 0, msg.z], volume: 0.5 });
        break;
      }
      case 'chip': {
        // pillar ricochet/death pop — color + count computed authority-side, rendered verbatim everywhere;
        // the click travels with it so client tabs hear impacts too (clients never simulate bullets)
        if (typeof msg.x === 'number') {
          this.vfx?.impact(msg.x, msg.y ?? 0, msg.z, msg.col, msg.n);
          this.tree.playSound('tick', { at: [msg.x, msg.y ?? 0, msg.z], volume: 0.5 });
        }
        break;
      }
      case 'block': {
        // a bubble popped where the authority says — shield-blue burst + pressurised pop on every tab
        if (typeof msg.x === 'number') {
          this.vfx?.impact(msg.x, msg.y ?? 0, msg.z, '#9fd8ff', 12);
          this.tree.playSound('block', { at: [msg.x, msg.y ?? 0, msg.z], volume: 0.45 });
        }
        break;
      }
      case 'blockhit': {
        // a round stuck in that bubble and flew back: sparks + tok at the catch point, gold pop
        // along the relaunch direction, recoil on the parrier — all from authoritative coords
        if (typeof msg.x === 'number') {
          this.vfx?.impact(msg.x, msg.y ?? 0, msg.z, '#9fd8ff', 4);
          this.tree.playSound('catch', { at: [msg.x, msg.y ?? 0, msg.z], volume: 0.55 });
          const dx = Number.isFinite(msg.dx) ? msg.dx : Math.sin((this.pstate.get(msg.by)?.yaw ?? 0));
          const dz = Number.isFinite(msg.dz) ? msg.dz : Math.cos((this.pstate.get(msg.by)?.yaw ?? 0));
          this.vfx?.muzzle(msg.x + dx * 0.3, msg.y ?? 0, msg.z + dz * 0.3, dx, dz, '#fff3c4');
          const actor = this._actorFor(msg.by);
          if (actor) actor.recoil();
        }
        break;
      }
      case 'sd':
        // §E: the persistent flag was missing here — clients only ever saw the banner, so their
        // HUD never read sudden death. Set it (render-only: clients never simulate the chip) and
        // breathe the rim glow; the next round's GO clears both.
        this.sudden = true;
        this.juice?.setSudden(true);
        this._banner('SUDDEN DEATH — chip damage for everyone!');
        break;
      case 'offer':
        if (msg.by === this.youId) {
          this.myOffers = msg.cards;
          this._botPicked = false;
          this._showDraft(msg.cards);
        }
        break;
      case 'picked': {
        const m = this.pstate.get(msg.by);
        if (m) {
          m.cards.push(msg.card);
          m.stats = computeStats(m.cards);
          this.diag.builds[msg.by] = [...m.cards];
        }
        if (msg.by === this.youId) this._hideDraft();
        this.tree.playSound('pick', { volume: 0.5 }); // everyone hears each pick once; the authority
        break;                                          // plays its own in _applyPick (no self-echo)
      }
      case 'round_end':
        this._banner(msg.draw ? 'Draw — no point awarded!' : `${msg.name} wins the round!`);
        if (msg.winner === this.youId) this._awardBucks(WIN_BUCKS);
        if (msg.winner !== null) this._actorFor(msg.winner)?.wash(); // §E: same gold wash as the authority tab
        this.tree.playSound('round', { volume: 0.5 });
        break;
      case 'round_stats': // REQ-041: the authority's per-round ledger snapshot — render the facts panel
        this._showRoundStats(msg.rows, msg.n);
        break;
      case 'match_end':
        this._hideRoundStats(); // REQ-041: the victory screen takes over the spotlight
        this._banner(`${msg.name} WINS THE MATCH! New match starting…`);
        if (msg.id === this.youId) this._awardBucks(MATCH_BUCKS);
        this._showVictory(msg.id, msg.name); // REQ-042: full-screen champion moment, built from the local pstate mirror
        this.tree.playSound(msg.id === this.youId ? 'win' : 'defeat', { volume: 0.55 }); // champion hears the fanfare, everyone else the descent (REQ-032)
        break;
      case 'match_start':
        this._hideVictory(); // REQ-042: the overlay never survives into the fresh match
        for (const m of this.pstate.values()) {
          m.cards = [];
          m.stats = computeStats([]);
        }
        this.diag.builds = {};
        this._hideBanner();
        break;
      case 'intro':
        this._sawIntro = true; // REQ-008: this tab ran an intro — the coming round_start flashes GO
        this._banner(`Round ${msg.n} — get ready`);
        break;
      case 'round_start':
        this._hideBanner();
        this._hideDraft();
        this._hideRoundStats(); // REQ-041: facts close when the round boots
        this._hideVictory(); // REQ-042: belt-and-braces — the overlay must never outlive the match
        this.sudden = false;
        if (this._sawIntro) this._flashGo(); // REQ-008: same GO flash as the authority tab
        this._sawIntro = false;
        this._respawnSnap = true; // snap everyone to spawns on the next snapshot, no fly-in
        for (const b of this.pool) b.release();
        break;
    }
    this._updateHud();
  }

  _applySnapPlayer(p, first) {
    let m = this.pstate.get(p.id);
    if (!m) {
      m = this._newMember(p.name);
      m.alive = false;
      m.spect = true;
      this.pstate.set(p.id, m);
      this.diag.memberCount = this.pstate.size;
    }
    m.name = p.name;
    m.x = p.x;
    m.y = p.y;
    m.z = p.z;
    m.yaw = p.yaw;
    // combat feedback inferred from snapshots: an HP drop between two received states is an
    // authoritative fact (the sim decided it), so clients may render the hit — they never cause one
    const hpPrev = m.hpSeen ?? p.hp; // initialize at first sight: no phantom damage numbers
    m.hpSeen = p.hp;
    m.hp = p.hp;
    m.mhp = p.mhp;
    m.wins = p.wins;
    m.alive = p.alive;
    m.spect = p.spect;
    if (p.cos) m.cos = sanitizeCosmetics(p.cos); // defence in depth: the authority already sanitised
    if (typeof p.ch === 'string') m.ch = sanitizeChar(p.ch); // defence in depth: same discipline as cos
    m.blOn = !!p.bl; // the tick loop mirrors the shield loop from this bit (render-only)
    if (Number.isFinite(p.fy)) this._actorFor(p.id).groundY = p.fy; // surface underfoot: the avatar's air check is relative to it
    // auto-reload readout: the row's rl bit falling to 0 means their magazine just refilled — a soft
    // mechanical click at their position (local inference from an authoritative fact, no new event kind)
    if (!m._rlSeen && p.rl) this._actorFor(p.id).avatar?.playReload?.(); // rising edge: the reload pose
    if (m._rlSeen && !p.rl) this.tree.playSound('reload', { at: [p.x, p.y + GUN_Y, p.z], volume: 0.4 });
    m._rlSeen = !!p.rl;
    if (Number.isFinite(p.am)) m.ammo = p.am;
    // block readout mirrors: charges feed the HUD glyph row; bl marks the bubble lit (rim tint later)
    if (Number.isFinite(p.bc)) m.blockCharges = p.bc;
    m._blSeen = !!p.bl;
    if (p.cards && (!m.cards || m.cards.length !== p.cards.length || m.cards.some((c, i) => c !== p.cards[i]))) {
      m.cards = [...p.cards];
      m.stats = computeStats(m.cards);
      this.diag.builds[p.id] = [...m.cards];
    }
    if (p.id === this.youId) {
      this.diag.spect = m.spect;
      if (!this.diag.movedFrom) this.diag.movedFrom = [p.x, p.z];
      this._selfPo = !!p.po; // poison bit mirror for the vitals watch (REQ-032) — the client's
      // pstate rows carry no poisonPool/poisonUntil (authority-only fields), so the watch reads this
    }

    const actor = this._actorFor(p.id);
    const fight = p.alive && !p.spect;
    if (!fight) {
      // REQ-010: death/spectate ends the local prediction — the body renders the snapshot path
      // (death clip in place, then hide) exactly as before; the next round's hard row re-seeds it.
      if (p.id === this.youId) {
        this.pred = null;
        this.predRecon = null;
        actor.predicted = null;
      }
      // a body mid-death-clip stays until its hide timer lands (the die event armed it); everyone
      // else non-fighting leaves the stage at once
      if (!actor._hideAt) {
        actor.visible = false;
        actor.clearPose();
      }
      actor.setPoisoned(false);
      return;
    }
    actor.claimedBy = p.id;
    actor.setPoisoned(!!p.po); // green rim while poisoned: "back off or finish them" reads at a glance
    if (!first && hpPrev > p.hp) {
      const drop = R2(hpPrev - p.hp);
      // poison ticks come in small steps, real hits in big ones — the number's color says which
      this.vfx?.number(p.x, p.y + PLAYER_H + 0.35, p.z, `-${Math.round(drop)}`, drop <= 3 ? '#8fe3a5' : '#ffffff');
      if (drop > 3) { // a real hit gets sparks and the victim flashing; poison ticks stay quiet
        this.vfx?.impact(p.x, p.y + 1, p.z, '#ffd9a0', 4);
        actor.flash();
        actor.avatar?.playHit?.(); // the hit reaction rides the same authoritative fact
      }
    }
    const jump = first || this._respawnSnap || !actor.visible;
    if (jump) {
      actor.snapTo(p.x, p.y, p.z, p.yaw);
      // BUG-008: a respawn snap must clear held animation state too. The authority resets every
      // avatar in _startRound, but a CLIENT tab never re-runs that — so a rigged body that died in
      // the previous round stayed pinned in death01_fit on the other screens while the sim moved
      // its fresh spawn position ("spawns in a death pose and slides around"). resetState clears
      // _dead/_baseHoldUntil and the overlay channel, then crossfades to idle; noodle has no
      // resetState, so it's a safe no-op.
      if (this._respawnSnap) this.diag.roundStartResets += 1; // gate: the client reset on the round-start snap
      actor.resetAnim();
    } else {
      actor.target = [p.x, p.y, p.z]; // warm-up fallback only — the buffer is the renderer's source
      actor.yawTarget = p.yaw;
      // interp plugin: PlayerActor renders between the last two received snapshots, INTERP_DELAY
      // behind them — 20 Hz arrivals stop reading as 20 Hz motion on client tabs
      actor.feedPose(p.x, p.y, p.z, p.yaw);
      // high-water counts only DURING a live round: lobby fills would mask a snapping regression
      if (this.phase === 'round' && this.diag.interpMax < actor.ibuf.size) this.diag.interpMax = actor.ibuf.size;
    }
    // REQ-010: the local player's row reconciles the prediction (hard rows re-seed from truth)
    if (p.id === this.youId) this._reconcilePred(p, jump);
    actor.visible = true;
  }

  /**
   * Random take of a multi-take sound ('shoot' + 3 → 'shoot_1'|'shoot_2'|'shoot_3'): rapid repeats
   * stop sounding machine-gunned. The engine seeds Math.random for lockstep, but audio is
   * render-only juice, not a gameplay truth — the sky pick needed crypto (REQ-031), footsteps
   * don't. The static habits lint skips non-literal names; every take is a real table entry, so
   * the runtime _soundKnown gate is happy too.
   */
  _sfxTake(base, n) {
    return n > 1 ? `${base}_${1 + Math.floor(Math.random() * n)}` : base;
  }

  /**
   * Vitals feedback (REQ-032): heal pings, poison-drip bubbles, low-HP heartbeat. Pure render-side
   * — reads the local tab's OWN member row (authority truth on the host tab, the 20 Hz snapshot
   * mirror on clients) and plays unpositioned stings; touches neither sim nor wire.
   *
   * Thresholds are deliberate. Only BIG heals ping (Mending Reload +10, Extra Health +25):
   * Lifetap's +2-per-hit and Beetle's slow regen would machine-gun a sound under autofire, so they
   * stay quiet by design. Poison bubbles ride the drip-tick steps only (hp drop ≤ 3 — the same
   * heuristic the client damage numbers use) and only while actually poisoned, so sudden-death
   * chip never false-fires. The heartbeat re-triggers the 1 s lub-dub once a second under 30% hp:
   * tree.playSound hands back no node to stop, so a periodic one-shot is honest where a loop would
   * need lifecycle management — and headless traces stay truthful (unknown/looping sounds aside).
   */
  _vitalsWatch() {
    if (this.phase !== 'round' && !this.sandbox) { this._vit = null; return; }
    const me = this.pstate.get(this.youId ?? 0);
    if (!me || !me.alive || me.spect) { this._vit = null; return; } // death/respawn/spectate resets the baseline
    const v = this._vit ?? (this._vit = { hp: me.hp, healAt: -9, poisAt: -9, beatAt: -9 });
    const dHp = me.hp - v.hp;
    v.hp = me.hp;
    if (dHp < -0.01 && dHp >= -3) {
      // small drip steps = poison ticks; gate on actual poison state (authority reads its own
      // fields, clients the mirrored `po` bit) so chip damage never sounds like bubbles
      const poisoned = this.role === 'authority'
        ? ((me.poisonPool ?? 0) > 0 && me.poisonUntil > this.simT)
        : !!this._selfPo;
      if (poisoned && this.simT - v.poisAt > 1.2) {
        v.poisAt = this.simT;
        this.tree.playSound('poison', { volume: 0.3 }); // the green numbers already say drip; this is the bubble under them
      }
    } else if (dHp >= 5 && this.simT - v.healAt > 1) {
      v.healAt = this.simT;
      this.tree.playSound('heal', { volume: 0.45 });
    }
    if (me.hp < me.mhp * 0.3 && this.simT - v.beatAt >= 1) {
      v.beatAt = this.simT;
      this.tree.playSound('low_health', { volume: 0.35 });
    }
  }

  _tickClient(dt) {
    if (!this.client) return;
    // REQ-010: prediction integrates EVERY frame at render cadence (the send gate below stays at
    // INPUT_HZ); it consumes the last resolved input, so the body never waits a round trip.
    this._predictTick(dt);
    this.inputAcc += dt;
    if (this.inputAcc < 1 / INPUT_HZ) return;
    this.inputAcc -= 1 / INPUT_HZ;
    const me = this.youId !== null ? this.pstate.get(this.youId) : null;
    let move = [0, 0];
    let aim = [0, -1];
    let aimP = null; // additive: world point under my cursor on a deck top — the authority pitches to it
    let jump = false;
    let fire = false;
    let block = false;
    if (me && !me.spect && this.phase === 'round') {
      if (this._auto) {
        const b = this._botThink(this.youId);
        move = b.move;
        aim = b.aim ?? aim;
        aimP = b.aimP ?? null;
        jump = b.jump;
        fire = b.fire;
        block = !!b.block; // bots don't block by default — the gate forces it via __forceBlock below
      } else {
        const v = Input.getVector('left', 'right', 'back', 'forward');
        move = this._screenToWorld(v.x, v.y);
        this._aimP = null; // refilled by every valid cursor ray
        const padAim = this._padAim(); // deflected: returns the direction, sets this._padAimMag
        aim = padAim ?? (this._aimDir(me) ?? aim); // right stick takes over when deflected
        // same synthesis as the authority side: stick aim gets a chest-height point ahead, its
        // distance riding the stick's magnitude (REQ-015) instead of a fixed 8u
        const padDist = padAim ? padAimDistance(this._padAimMag) : 8;
        aimP = this._aimP ?? (aim ? [me.x + aim[0] * padDist, AIM_PLANE_Y, me.z + aim[1] * padDist] : null);
        jump = Input.isActionPressed('jump');
        fire = Input.isActionPressed('fire');
        block = Input.isActionPressed('block');
      }
      // harness hook: an armed flag presses block for a ~250 ms HOLD window, not one tick.
      // room.js folds inputs latest-wins into a single lastInput slot, so at INPUT_HZ 60 a lone
      // 16 ms pulse can be overwritten before the authority's tick samples it (the block leg was
      // deterministic-red on single pulses: blocks=0). A held press spans many consecutive sends
      // exactly like a real tap and pops the edge-triggered bubble once per hold — one charge,
      // same economy — at any authority tick rate. The e2e arms it repeatedly across refill cycles.
      if (window.__forceBlock) { block = true; window.__forceBlock = false; this._fbHold = 0.25; }
      else if ((this._fbHold ?? 0) > 0) { block = true; this._fbHold -= 1 / INPUT_HZ; }
    }
    // REQ-013: stash the resolved aim point for the per-frame hint (null outside the round phase —
    // dead/spectating/no-cursor all hide the hint through _updateHint's own guards)
    this._localAim = aimP;
    // the per-frame OTS hint previews THIS resolved aim (the focus-converged yaw _aimDir returns,
    // or the pad's raw direction) so the dots trace the real launch at every pitch (playtest #6)
    this._otsAim2D = aim;
    // the bot drafts like everyone else: first offered card, deduplicated by a fresh request id
    if (this._auto && this.myOffers.length > 0 && !this._botPicked) {
      this._botPicked = true;
      this.client.send({ t: 'pick', rid: ++this.pickSeq, card: this.myOffers[0] });
    }
    this.client.send({
      t: 'input', seq: ++this.inSeq,
      move: [R2(move[0]), R2(move[1])], aim: [R2(aim[0]), R2(aim[1])], jump, fire, block,
      // additive aim point: only sent when the cursor (or bot) is actually aiming at a height —
      // flat shots keep the exact wire shape old peers validated
      ...(aimP ? { aimP: [R2(aimP[0]), R2(aimP[1]), R2(aimP[2])] } : {}),
      // additive OTS pitch: third-person only, so the authority fires DIRECTLY along the aim ray
      ...(this.viewMode === 'ots' && Number.isFinite(this.otsPitch) ? { aimPitch: R2(this.otsPitch) } : {}),
    });
    // REQ-010: the resolved input prediction integrates with — the same vector that just rode the
    // wire (R2-rounded, so prediction and authority see byte-identical input)
    this._lastSend = { move: [R2(move[0]), R2(move[1])], jump };
  }

  // ---- REQ-010: client-side prediction ----------------------------------------------------------
  //
  // The acting client integrates its OWN body locally from its own inputs at render cadence, using
  // the authority's exact movement step (stepMovement — unit-gated verbatim), and reconciles against
  // the authority snapshot: small errors blend over ~100 ms, big ones snap, and corrections DEFER
  // while the authority is more than PRED_DEFER_GAP inputs behind (its `is` field vs our last send —
  // correcting against stale truth rubber-bands the body backwards). Invariant 1 stays intact: the
  // client still never SENDS positions; this is a local guess the next snapshot corrects. Remote
  // bodies keep interpolating exactly as before — prediction is per-tab and purely local.

  /** Seed/refresh the predicted state from an authoritative row (spawn, respawn, hard snap). */
  _seedPred(row) {
    this.pred = {
      x: row.x, y: row.y, z: row.z, vy: 0, kb: [0, 0],
      floorY: Number.isFinite(row.fy) && row.fy > -900 ? row.fy : 0,
      padCd: 0, prevJump: !!this._lastSend?.jump,
    };
    this.predRecon = null;
  }

  /** One prediction step + the local actor's render pose. Called every client frame. */
  _predictTick(dt) {
    const pred = this.pred;
    const me = this.youId !== null ? this.pstate.get(this.youId) : null;
    const actor = this.youId !== null ? this._actorFor(this.youId) : null;
    // prediction lives only for a fighting local player in a live round; every other state renders
    // the snapshot path (interp buffer) untouched
    if (!pred || !me || !me.alive || me.spect || this.phase !== 'round' || !actor) return;
    const pstats = me.stats?.p ?? {};
    const sp = SPEED * (pstats.speedMul ?? 1) * (me.hp < me.mhp * 0.5 ? (pstats.lowHpSpeed ?? 1) : 1);
    // blend correction from the latest reconciled row, consumed over ~PRED_RECON_T seconds
    if (this.predRecon) {
      const r = this.predRecon;
      const k = Math.min(1, dt / PRED_RECON_T);
      pred.x += r.dx * k;
      pred.y += r.dy * k;
      pred.z += r.dz * k;
      r.dx *= 1 - k;
      r.dy *= 1 - k;
      r.dz *= 1 - k;
      if (Math.hypot(r.dx, r.dy, r.dz) < 0.01) this.predRecon = null;
    }
    const inp = this._lastSend ?? { move: [0, 0], jump: false };
    // movement SFX (REQ-032): the predicted body IS your body on this tab, so jump/land/stride
    // sound instantly from prediction. Render-only — nothing is sent (invariant 5); the authority
    // tab's own body sounds from its sim step instead, and other players stay visual in v1.
    const wasAir = pred.floorY <= -900;
    const jumpEdge = !!inp.jump && !pred.prevJump && pred.floorY > -900;
    const px0 = pred.x;
    const pz0 = pred.z;
    stepMovement(pred, inp, dt, {
      sp, gravMul: pstats.gravMul ?? 1, jumpMul: pstats.jumpMul ?? 1,
      round: true, now: this.simT,
    });
    if (jumpEdge) this.tree.playSound('jump', { at: [pred.x, pred.y, pred.z], volume: 0.08 });
    else if (wasAir && pred.floorY > -900) this.tree.playSound('land', { at: [pred.x, pred.y, pred.z], volume: 0.08 });
    if (pred.floorY > -900) { // grounded strides: distance accumulator, same as the authority's site
      pred._stepAcc = (pred._stepAcc ?? 0) + Math.hypot(pred.x - px0, pred.z - pz0);
      if (pred._stepAcc >= FOOTSTEP_STRIDE) {
        pred._stepAcc = 0;
        this.tree.playSound(this._sfxTake('footstep', 3), { at: [pred.x, pred.y, pred.z], volume: 0.25 });
      }
    }
    this.diag.pred.steps += 1;
    actor.predicted = [pred.x, pred.y, pred.z];
  }

  /** Reconcile one authoritative row of the predicted player (called from _applySnapPlayer). */
  _reconcilePred(row, hard) {
    const pd = this.diag.pred;
    if (hard || !this.pred) {
      this._seedPred(row);
      pd.snaps += 1;
      return;
    }
    const errXZ = Math.hypot(this.pred.x - row.x, this.pred.z - row.z);
    const errY = Math.abs(this.pred.y - row.y);
    // the authority's truth is only as fresh as the last input it applied (`is`); our prediction has
    // already consumed everything up to inSeq — correcting across a big gap pulls us backwards
    const gap = this.inSeq - (Number.isFinite(row.is) ? row.is : this.inSeq);
    // BUG-011: bucket the error by truth freshness BEFORE deciding — while the authority lags, the
    // divergence is its input-application lag, not prediction fidelity; only fresh-truth error is
    // gated (errMax < 3), the stale bucket is report-only forensics.
    if (predErrBucket({ gap }) === 'stale') {
      if (errXZ > pd.errMaxStale) pd.errMaxStale = R2(errXZ);
    } else if (errXZ > pd.errMax) {
      pd.errMax = R2(errXZ);
    }
    const action = reconcileAction({ errXZ, errY, gap, snapped: false });
    if (action === 'snap') {
      this._seedPred(row);
      pd.snaps += 1;
    } else if (action === 'blend') {
      this.predRecon = { dx: row.x - this.pred.x, dy: row.y - this.pred.y, dz: row.z - this.pred.z };
      pd.blends += 1;
    } else {
      pd.defers += 1;
    }
  }

  /** Bot steering + aim for tests and solo practice (?auto=fight): it sends the same inputs keys do. */
  _botThink(id) {
    const me = this.pstate.get(id);
    if (!me || !me.alive) return { move: [0, 0], aim: null, jump: false, fire: false };
    // velocity estimates for every foe, sampled over a >=0.15s window (per-tick sampling oscillates
    // between 0 and huge on snapshot-driven clients) — used to lead shots
    const now = this.simT;
    let foe = null;
    let bd = Infinity;
    for (const [fid, f] of this.pstate) {
      if (fid === id || !f.alive || f.spect) continue;
      const pv = this.botPrev.get(fid);
      if (!pv) {
        this.botPrev.set(fid, { x: f.x, z: f.z, t: now });
        f._vx = 0;
        f._vz = 0;
      } else if (now - pv.t >= 0.15) {
        f._vx = (f.x - pv.x) / (now - pv.t);
        f._vz = (f.z - pv.z) / (now - pv.t);
        this.botPrev.set(fid, { x: f.x, z: f.z, t: now });
      }
      const d = Math.hypot(f.x - me.x, f.z - me.z);
      if (d < bd) {
        bd = d;
        foe = f;
      }
    }
    if (!foe) return { move: [0, 0], aim: null, jump: false, fire: false };
    const dx = foe.x - me.x;
    const dz = foe.z - me.z;
    // stay off the edge first: never walk or fall off the island
    if (me.y < -0.2 || !onIsland(me.x, me.z)) {
      return { move: norm2([-me.x, -me.z]), aim: [dx / bd, dz / bd], jump: false, fire: true };
    }
    const want = 8;
    const push = bd > want ? 1 : bd < want - 3 ? -1 : 0;
    const sgn = Math.sin(this.simT * 0.9 + id) > 0 ? 1 : -1;
    const move = norm2([
      (dx / bd) * push + (-dz / bd) * sgn * 0.8,
      (dz / bd) * push + (dx / bd) * sgn * 0.8,
    ]);
    // lead the target by its estimated velocity over the bullet's travel time; jump occasionally
    // (time-gated: a per-tick roll would keep the bot airborne). Aim now pitches to the chest, so
    // even an airborne foe gets shot at — the gate exists purely for bot sanity.
    const spd = me.stats.w.speed;
    const lead = Math.min(0.6, bd / (spd || WEAPON.speed));
    const wantJump = me.y <= 0.001 && now > (me._jumpCd ?? 0) && Math.random() < 0.05;
    if (wantJump) me._jumpCd = now + 2 + Math.random() * 3;
    return {
      move,
      aim: norm2([foe.x + (foe._vx ?? 0) * lead * 0.9 - me.x, foe.z + (foe._vz ?? 0) * lead * 0.9 - me.z]),
      // pitch to the foe's chest: the bot lands shots on decks too (author report motivated this)
      aimP: [foe.x, (foe.y ?? 0) + GUN_Y * 0.8, foe.z],
      jump: wantJump,
      fire: true,
    };
  }

  // ---- bullet pool rendering --------------------------------------------------------------------------------------

  /** Bullet visuals, matched by bullet id — never by list position. The authority's array shifts
   *  every time a bullet dies mid-flight, so index matching handed client views another bullet's
   *  target between snapshots: they slid across the map ("warping") or back onto a fresh muzzle
   *  ("teleporting back to be fired again"). A newly assigned view snaps into place; tracked ones
   *  smooth toward their own bullet. */
  _renderBullets(list, snap) {
    const views = this.bviews;
    const alive = new Set();
    for (const b of list) alive.add(b.i ?? b.id); // snapshot rows carry i, live bullets carry id
    for (const [id, node] of views) {
      if (!alive.has(id)) {
        node.release();
        views.delete(id);
      }
    }
    const taken = new Set(views.values());
    for (const b of list) {
      const id = b.i ?? b.id;
      // kind bits: snapshot rows carry the packed k; live bullets carry the raw flags (_shoot layout)
      const kind = b.k !== undefined ? b.k : ((b.ex ? 1 : 0) | (b.hom ? 2 : 0) | (b.poi ? 4 : 0) | (b.pr ? 16 : 0));
      const th = b.dm ?? b.th ?? 1; // damage ÷ base — old clients receive no dm and simply render base-look bullets
      let node = views.get(id);
      if (!node) {
        node = this.pool.find((n) => !taken.has(n));
        if (!node) break; // pool exhausted — the authority caps live bullets at the same budget
        taken.add(node);
        views.set(id, node);
        node.setKind(kind, th);
        node.snapTo(b.x, b.y, b.z, b.s);
        node.flash(); // muzzle pop on assignment: every tab sees each bullet's birth once
        node.visible = true;
      } else if (snap) {
        node.setKind(kind, th);
        node.snapTo(b.x, b.y, b.z, b.s);
      } else {
        // how far one bullet's target hops per snapshot: true motion is bounded by bullet speed ×
        // the 20 Hz interval; the old index matching leapt map-wide (diag.warpMax proves it in e2e)
        if (node.tgt) {
          const jump = Math.hypot(b.x - node.tgt[0], b.z - node.tgt[2]);
          if (jump > this.diag.warpMax) this.diag.warpMax = R2(jump);
        }
        node.tgt = [b.x, b.y, b.z];
        node.bs = b.s;
        node.visible = true;
      }
    }
  }

  // ---- shared -------------------------------------------------------------------------------------------------------

  _actorFor(id) {
    return this.actors[((id % this.actors.length) + this.actors.length) % this.actors.length];
  }

  // ---- pause menu (ESC): in-match settings ---------------------------------------------------------------------------

  /** Wire the pause menu (the ESC overlay): look feel — moved here from the main menu — plus the SFX
   *  and music volume sliders. Wired in EVERY tab from ready(), so it's live once the HUD is up.
   *  Every write is local (rounds3d_cfg); nothing here touches the wire. */
  _wirePause() {
    const $ = (id) => document.getElementById(id);
    const persist = () => { try { localStorage.setItem('rounds3d_cfg', JSON.stringify(this.cfg)); } catch { /* private mode */ } };
    // look sensitivity (REQ-016, moved from the main menu): fractional multiplier, applies live to OTS look
    const pSens = $('pSens');
    if (pSens) {
      pSens.addEventListener('input', () => {
        const v = Math.min(2.5, Math.max(0.4, Number(pSens.value) || 1));
        this.cfg = { ...this.cfg, sens: v };
        this.diag.sens = v;
        const out = $('pSensVal');
        if (out) out.textContent = `${v.toFixed(1)}\u00d7`;
        persist();
      });
      pSens.addEventListener('keydown', (e) => e.stopPropagation()); // arrows adjust the slider, not movement
    }
    // invert vertical aim (moved from the main menu)
    const pInvertY = $('pInvertY');
    if (pInvertY) {
      pInvertY.addEventListener('change', () => {
        this.cfg = { ...this.cfg, invertY: pInvertY.checked };
        this.diag.invertY = pInvertY.checked;
        persist();
      });
      pInvertY.addEventListener('keydown', (e) => e.stopPropagation());
    }
    // sound volume: scales every playSound live (the ready() wrapper reads cfg.sfxVol per call)
    const pSfx = $('pSfx');
    if (pSfx) {
      pSfx.addEventListener('input', () => {
        const v = Math.min(1, Math.max(0, Number(pSfx.value) || 0));
        this.cfg = { ...this.cfg, sfxVol: v };
        this.diag.sfxVol = v;
        const out = $('pSfxVal');
        if (out) out.textContent = `${Math.round(v * 100)}%`;
        persist();
      });
      pSfx.addEventListener('keydown', (e) => e.stopPropagation());
    }
    // music volume: persisted for the track when it lands (nothing loops through playSound yet)
    const pMusic = $('pMusic');
    if (pMusic) {
      pMusic.addEventListener('input', () => {
        const v = Math.min(1, Math.max(0, Number(pMusic.value) || 0));
        this.cfg = { ...this.cfg, musicVol: v };
        this.diag.musicVol = v;
        const out = $('pMusicVal');
        if (out) out.textContent = `${Math.round(v * 100)}%`;
        persist();
      });
      pMusic.addEventListener('keydown', (e) => e.stopPropagation());
    }
    $('pauseResume')?.addEventListener('click', () => this._closePause());
    // ESC toggles the menu. Guarded: only once the HUD is up (in a match), never over the card draft
    // (the draft owns the screen). The engine doesn't bind ESC, so it isn't preventDefault'd away.
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Escape') return;
      const hud = $('hud');
      const draft = $('draft');
      if (hud?.hidden) return;             // main menu / not in a match
      if (draft && !draft.hidden) return;  // a card draft is showing
      this._togglePause();
    });
    this._syncPauseValues();
  }

  /** Push the current cfg into the pause-menu controls (on wire + every open, so they never go stale). */
  _syncPauseValues() {
    const $ = (id) => document.getElementById(id);
    if ($('pSens')) { $('pSens').value = String(this.cfg.sens ?? 1); const o = $('pSensVal'); if (o) o.textContent = `${(this.cfg.sens ?? 1).toFixed(1)}\u00d7`; }
    if ($('pInvertY')) $('pInvertY').checked = !!this.cfg.invertY;
    if ($('pSfx')) { $('pSfx').value = String(this.cfg.sfxVol ?? 1); const o = $('pSfxVal'); if (o) o.textContent = `${Math.round((this.cfg.sfxVol ?? 1) * 100)}%`; }
    if ($('pMusic')) { $('pMusic').value = String(this.cfg.musicVol ?? 1); const o = $('pMusicVal'); if (o) o.textContent = `${Math.round((this.cfg.musicVol ?? 1) * 100)}%`; }
  }

  _togglePause() {
    const p = document.getElementById('pause');
    if (!p) return;
    if (p.hidden) this._openPause();
    else this._closePause();
  }

  _openPause() {
    const p = document.getElementById('pause');
    if (!p) return;
    this._syncPauseValues();
    p.hidden = false;
    // free the mouse for the sliders — an OTS pointer lock would otherwise swallow every click
    if (document.pointerLockElement) document.exitPointerLock();
    this.diag.pauseOpen = true;
  }

  _closePause() {
    const p = document.getElementById('pause');
    if (p) p.hidden = true;
    this.diag.pauseOpen = false;
  }

  // ---- menu and HUD --------------------------------------------------------------------------------------------------

  _wireMenu() {
    const $ = (id) => document.getElementById(id);
    // the engine prevents default for bound action keys on window keydown — without stopPropagation,
    // typing a name eats Space/WASD/Q/E. Same fix as pointer-events (the menu-wire keydown stop).
    for (const id of ['name', 'code']) $(id).addEventListener('keydown', (e) => e.stopPropagation());
    // REQ-044: remember the player's name between sessions (localStorage, same private-mode-safe
    // discipline as rounds3d_cfg). Prefill only — a ?name= URL param already started the game
    // before _wireMenu runs, so shared-link names are never clobbered or stored.
    try { const savedName = localStorage.getItem('rounds3d_name'); if (savedName) $('name').value = savedName; } catch { /* private mode */ }
    // store the name the player actually used; a blank field never overwrites a saved one
    const rememberName = () => {
      const n = $('name').value.trim();
      if (n) { try { localStorage.setItem('rounds3d_name', n); } catch { /* private mode */ } }
    };
    // match settings the host picks before creating: rounds-to-win + draft offer count. The room
    // broadcasts them to everyone; joiners get whatever their host chose, so these inputs are
    // authority-side only (the join flow ignores them).
    const setWins = $('setWins');
    const setOffers = $('setOffers');
    const setDraftT = $('setDraftT');
    const setRotate = $('setRotate');
    if (setWins) setWins.value = this.cfg.wins;
    if (setOffers) setOffers.value = this.cfg.offers;
    if (setDraftT) setDraftT.value = this.cfg.draftT;
    if (setRotate) setRotate.checked = this.cfg.rotate !== false; // default on (REQ-005)
    // look sensitivity + invert vertical aim live in the in-match pause menu (ESC) now — see _wirePause.
    // arena picker: every level in the data, named and described; the host's choice rules the room
    const arenaSel = $('setArena');
    if (arenaSel) {
      for (const lv of LEVELS) {
        const opt = document.createElement('option');
        opt.value = lv.id;
        opt.textContent = lv.name;
        opt.title = lv.desc;
        arenaSel.append(opt);
      }
      arenaSel.value = this.cfg.level;
    }
    // character select: one card per roster entry; the pick persists to cfg and rides the wire
    // (host applies its own at room start, joiners send {t:'ch'} right after joining)
    const charGrid = $('charGrid');
    if (charGrid) {
      for (const c of CHARACTERS) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.char = c.id;
        b.title = c.blurb;
        const em = document.createElement('span');
        em.className = 'cemoji';
        em.textContent = c.emoji;
        const nm = document.createElement('span');
        nm.textContent = c.name;
        b.append(em, nm);
        b.addEventListener('click', () => {
          this.cfg = { ...this.cfg, ch: c.id };
          try { localStorage.setItem('rounds3d_cfg', JSON.stringify(this.cfg)); } catch { /* private mode */ }
          this.diag.ch = this.cfg.ch;
          for (const el of charGrid.children) el.classList.toggle('sel', el.dataset.char === c.id);
        });
        charGrid.append(b);
      }
      for (const el of charGrid.children) el.classList.toggle('sel', el.dataset.char === this.cfg.ch);
    }
    for (const el of [setWins, setOffers, setDraftT]) el?.addEventListener('keydown', (e) => e.stopPropagation());
    const readCfg = () => {
      const num = (el, dflt, lo, hi) => {
        const n = Math.round(Number(el?.value));
        return el && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
      };
      this.cfg = { ...this.cfg, wins: num(setWins, WINS_NEEDED, 1, 10), offers: num(setOffers, OFFERS_DEFAULT, 1, 6), draftT: num(setDraftT, DRAFT_TIME, 5, 60), level: levelById(arenaSel?.value).id, rotate: setRotate ? setRotate.checked : this.cfg.rotate };
      try { localStorage.setItem('rounds3d_cfg', JSON.stringify(this.cfg)); } catch { /* private mode */ }
      this.diag.wn = this.cfg.wins;
      this.diag.of = this.cfg.offers;
      this.diag.dft = this.cfg.draftT;
    };
    $('create').addEventListener('click', () => { rememberName(); readCfg(); void this._startAuthority(null, $('name').value.trim()); });
    $('joinBtn').addEventListener('click', () => { rememberName(); void this._startClient($('code').value.trim(), $('name').value.trim()); });
    $('testBtn')?.addEventListener('click', () => { rememberName(); readCfg(); void this._startAuthority(undefined, $('name').value.trim() || 'Tester', { sandbox: true }); });
    $('code').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { rememberName(); void this._startClient($('code').value.trim(), $('name').value.trim()); }
    });
  }

  _showHud() {
    const $ = (id) => document.getElementById(id);
    $('menu').hidden = true;
    $('hud').hidden = false;
    $('room').textContent = `room ${this.code ?? 'solo'}`;
    this._countShown = null; // fresh room: the next intro re-ticks from 3 (no stale last-number match)
    this._cfgHint(); // the hint quotes our first-to target (params/storage/menu pick)
    this._updateHud();
  }

  /** §E kill feed: one expiring line under the scoreboard per death. The die event carries every
   *  fact needed (victim, killer, cause, name) — no wire change; every tab renders the same feed
   *  from the same broadcast (the authority feeds itself: it never hears its own broadcast). */
  _killFeed(victimId, byId, cause, victimName) {
    const list = document.getElementById('killfeed');
    if (!list) return;
    const victim = victimName ?? this.pstate.get(victimId)?.name ?? `Player ${victimId}`;
    const killer = byId !== null && byId !== undefined && byId !== victimId
      ? this.pstate.get(byId)?.name ?? null : null;
    let text;
    if (killer && cause === 'shot') text = `${killer} dropped ${victim}`;
    else if (killer && cause === 'boom') text = `${killer} blew up ${victim}`;
    else if (cause === 'fall') text = `${victim} fell`;
    else if (cause === 'poison') text = killer ? `${victim} was poisoned by ${killer}` : `${victim} succumbed to poison`;
    else if (cause === 'sudden death') text = `${victim} fell to sudden death`;
    else text = `${victim} was taken down`;
    const li = document.createElement('li');
    li.textContent = text;
    list.appendChild(li);
    while (list.children.length > 6) list.removeChild(list.firstChild); // the feed stays a glance, not a log
    this.diag.feed += 1; // gate hook: DOM entries expire, the counter doesn't
    setTimeout(() => {
      li.classList.add('fade');
      setTimeout(() => li.remove(), 600);
    }, 4500);
  }

  _updateHud(timerT) {
    if (timerT !== undefined) this.lastT = timerT;
    const list = document.getElementById('scores');
    if (!list) return;
    list.textContent = '';
    for (const [id, m] of this.pstate) {
      const li = document.createElement('li');
      const chips = {};
      for (const c of m.cards ?? []) chips[c] = (chips[c] ?? 0) + 1;
      const chipStr = Object.entries(chips).map(([k, n]) => `${cardShort(k)}${n > 1 ? `×${n}` : ''}`).join(' ');
      const state = m.spect ? ' (spectating)' : m.alive ? '' : ' ☠';
      li.textContent = `${m.name}${id === this.youId ? ' (you)' : ''}${m.talking ? ' 🎤' : ''} — ${Math.ceil(m.hp)}/${m.mhp}hp  ${'★'.repeat(m.wins)}${chipStr ? `  [${chipStr}]` : ''}${state}`;
      list.appendChild(li);
    }
    const timer = document.getElementById('timer');
    if (timer) {
      const t = Math.ceil(this.lastT ?? 0);
      timer.textContent =
        this.sandbox ? '🎯 TEST RANGE — dummies respawn, cards are instant'
        : this.phase === 'lobby' ? (document.getElementById('draft')?.hidden ? 'Ready! Waiting for the others…' : 'Pick your STARTING card — your ready-up!')
        : this.phase === 'round' ? `⏱ ${t}${this.sudden ? ' · SUDDEN DEATH' : ''}`
        : this.phase === 'intro' ? `Round ${this.roundN} in ${t}`
        : this.phase === 'draft' ? `Card pick: ${t}s`
        : this.phase === 'matchend' ? 'New match starting…'
        : '';
      // §E: hot red while sudden death burns the clock — every tab reads its own mirrored flag
      timer.classList.toggle('hot', this.sudden && this.phase === 'round');
    }
    // REQ-008: the big centered countdown rides the same clock as the HUD timer — intro only
    this._updateCountdown(this.phase === 'intro' ? this.lastT : null);
    // magazine readout for MY fighter only — the authority drives it from its own sim state,
    // clients from the mirrored row (rl bit); nobody else's ammo is anyone's business
    const ammoEl = document.getElementById('ammo');
    if (ammoEl) {
      const me = this.pstate.get(this.youId ?? 0);
      const show = !!me && !me.spect && me.alive && this.role !== null && this.phase === 'round';
      if (show) {
        ammoEl.hidden = false;
        const reloading = me.reloadUntil > 0 || !!me._rlSeen;
        // magazine pips, then the banked block charges — the whole combat economy in one glance
        const pips = '●'.repeat(Math.min(me.ammo ?? 0, 16));
        const shields = me.blockCharges > 0
          ? '⛨'.repeat(Math.min(me.blockCharges, 6))
          : '⛨ …recharging'; // the bank always explains itself: an empty shield is on a clock
        ammoEl.textContent = reloading ? '⟳ RELOADING…' : `${pips}  ${shields}`;
      } else {
        ammoEl.hidden = true;
      }
    }
  }

  // ---- test range panel: instant card grants for sandboxing builds (authority-local, no wire) ---

  /** Sandbox-only arena swap from the test-range panel: geometry + physics bindings flip live and
   *  every member is re-seated onto the new spawn ring — nobody floats over the old void or stands
   *  inside a pillar mid-practice. cfg remembers the pick for the next sandbox boot (same key the
   *  host menu writes). Live matches never hot-swap arenas mid-round; this is a practice tool. */
  _swapSandboxLevel(id) {
    if (!this.sandbox) return;
    const lv = levelById(id);
    this.cfg = { ...this.cfg, level: lv.id };
    try { localStorage.setItem('rounds3d_cfg', JSON.stringify(this.cfg)); } catch { /* private mode */ }
    this._applyArena(lv.id);
    for (const [mid, m] of this.pstate) {
      const [sx, sz] = SPAWNS[mid % SPAWNS.length];
      m.x = sx; m.z = sz;
      m.y = 0; m.vy = 0; m.kb = [0, 0]; // clean ground state — no stale airborne velocities across the swap
      m._home = [sx, sz];               // dummy respawns land on the new island too
    }
    this.bullets.length = 0;            // nothing survives from the previous arena's airspace
  }

  _wireSandbox() {
    const $ = (id) => document.getElementById(id);
    // shooter dummy toggle: off turns the practice cadence into a quiet target for pure movement work
    const shooterEl = $('sShooter');
    if (shooterEl) {
      this.shooterOn = shooterEl.checked;
      shooterEl.addEventListener('keydown', (e) => e.stopPropagation()); // engine eats bound action keys mid-typing
      shooterEl.addEventListener('change', () => { this.shooterOn = shooterEl.checked; });
    }
    // arena picker: swap the practice ground live — sandbox-only path, re-seats everyone on the new ring
    const levelEl = $('sLevel');
    if (levelEl) {
      for (const lv of LEVELS) {
        const opt = document.createElement('option');
        opt.value = lv.id;
        opt.textContent = lv.name;
        opt.title = lv.desc;
        levelEl.append(opt);
      }
      levelEl.value = this._arenaId ?? this.cfg.level;
      levelEl.addEventListener('keydown', (e) => e.stopPropagation()); // engine eats bound action keys
      levelEl.addEventListener('change', () => {
        this._swapSandboxLevel(levelEl.value);
        this._renderSandbox();
      });
    }
    $('sHeal')?.addEventListener('click', () => {
      const m = this.pstate.get(0);
      if (!m) return;
      m.hp = m.mhp = m.stats.p.maxhp;
      m.poisonUntil = -1; m.poisonPool = 0; m.poisonBy = -1;
      this._renderSandbox();
    });
    $('sClear')?.addEventListener('click', () => {
      const m = this.pstate.get(0);
      if (!m) return;
      m.cards = [];
      m.stats = computeStats([]);
      delete this.diag.builds[0];
      this._renderSandbox();
    });
  }

  _renderSandbox() {
    const $ = (id) => document.getElementById(id);
    if (!$('sandbox') || !this.sandbox) return;
    $('sandbox').hidden = false;
    const m = this.pstate.get(0);
    const holder = $('scards');
    holder.textContent = '';
    for (const card of CARD_POOL) {
      const btn = document.createElement('button');
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.innerHTML = cardChip(card.id, 16); // same glyph as the draft face — one visual language
      btn.append(chip, document.createTextNode(card.name));
      btn.title = card.desc;
      btn.dataset.card = card.id; // stable handle for the gate (click a specific card's grant path)
      btn.onclick = () => { // grant one copy: builds stack freely here, like a real draft would
        m.cards.push(card.id);
        m.stats = computeStats(m.cards);
        this.diag.builds[0] = [...m.cards];
        this._renderSandbox();
      };
      holder.append(btn);
    }
    const chips = {};
    for (const c of m?.cards ?? []) chips[c] = (chips[c] ?? 0) + 1;
    $('sbuild').textContent = m && m.cards.length
      ? `Build: ${Object.entries(chips).map(([k, n]) => `${CARD_POOL.find((c) => c.id === k)?.name ?? k}${n > 1 ? ` ×${n}` : ''}`).join(', ')}`
      : 'Build: base weapon — click a card above to add it';
  }

  /** Draft overlay: one card face per offer (MTG-flavoured: art window, name banner, rules text),
   *  built dynamically — the offer count is a host setting. Art strings come from our own module,
   *  never user input, so innerHTML here is safe by construction.
   *  `lobby` (REQ-043): the overlay doubles as the lobby ready-up — same deal, same pick path,
   *  different title. The pick IS the ready-up button. */
  _showDraft(cards, lobby = false) {
    const $ = (id) => document.getElementById(id);
    this._draftLobby = lobby;
    // the deal (REQ-032): cards fanning onto the table — every tab that shows an offer hears it once
    this.tree.playSound('card_deal', { volume: 0.5 });
    // defensive: a re-show without a hide in between must not stack listeners
    if (this._draftKey) {
      window.removeEventListener('keydown', this._draftKey);
      this._draftKey = null;
    }
    $('dtitle').textContent = lobby
      ? 'Pick your STARTING card — your ready-up! It stacks with later draft picks'
      : 'Choose a card — it stacks for the rest of the match';
    // BUG fix: in over-the-shoulder view the mouse is captured by pointer lock, so clicks never reach
    // these card buttons — players had to press ESC (which releases the lock) just to pick. Release the
    // lock the moment the draft shows so a mouse pick works immediately; a no-op when not locked.
    if (document.pointerLockElement) document.exitPointerLock();
    const row = $('drow');
    row.textContent = '';
    cards.forEach((cid, i) => {
      const c = CARD_POOL.find((k) => k.id === cid);
      const btn = document.createElement('button');
      btn.className = 'cf';
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = String(i + 1); // digit hint: the keyboard/pad pick path below
      const art = document.createElement('div');
      art.className = 'art';
      art.innerHTML = cardArt(cid, 150);
      const nm = document.createElement('div');
      nm.className = 'nm';
      nm.textContent = c?.name ?? cid;
      const ds = document.createElement('div');
      ds.className = 'ds';
      ds.textContent = c?.desc ?? '';
      btn.append(num, art, nm, ds);
      btn.onclick = () => {
        for (const b of row.children) b.disabled = true;
        // §E flourish: the picked card flashes gold as the pick lands (the tick is the confirm)
        btn.classList.add('picked');
        this.tree.playSound('tick', { volume: 0.3 });
        $('dtitle').textContent = this._draftLobby
          ? 'Ready! Waiting for the others…'
          : 'Pick sent — waiting for the others…';
        // the host applies its own pick directly; clients send a deduplicated action request
        if (this.role === 'authority') this._applyPick(0, cid, false);
        else this.client?.send({ t: 'pick', rid: ++this.pickSeq, card: cid });
      };
      row.append(btn);
    });
    // digit picks: keyboard parity with the mouse (and the surface a future pad d-pad binds to).
    // Engine-bound keys get preventDefault on window keydown, but preventDefault does not stop our
    // listener — and disabled buttons ignore .click(), so a second digit after picking is inert.
    this._draftKey = (e) => {
      const n = /^Digit([1-9])$/.exec(e.code)?.[1];
      if (!n) return;
      row.children[Number(n) - 1]?.click();
    };
    window.addEventListener('keydown', this._draftKey);
    // REQ-003: pad navigation while the overlay is open — left stick / d-pad cycles the visible
    // highlight, A confirms through the SAME click path a mouse pick uses. The edge semantics are
    // pure + unit-gated (draft_pad.js); this loop is the DOM feed (and it dies with the overlay).
    this._draftSel = 0;
    this._draftPadState = { dir: 0, a: false };
    this._applyDraftSel(row);
    this._stopDraftPadPoll();
    this._draftPadTimer = setInterval(() => this._draftPadTick(row), 100);
    $('draft').hidden = false;
  }

  /** Gold ring on the currently selected card — the pad pick's visible cursor (same posture as hover). */
  _applyDraftSel(row) {
    for (const [i, b] of [...row.children].entries()) b.classList.toggle('sel', i === this._draftSel);
  }

  _stopDraftPadPoll() {
    if (this._draftPadTimer) {
      clearInterval(this._draftPadTimer);
      this._draftPadTimer = null;
    }
  }

  /** One pad sample while the draft overlay is open. No pad connected = idle tick (not an error —
   *  keyboard/mouse players keep the overlay). All-disabled = the pick went out: stop polling. */
  _draftPadTick(row) {
    const btns = [...row.children];
    if (!btns.length || btns.every((b) => b.disabled)) {
      this._stopDraftPadPoll();
      return;
    }
    const pad = [...(navigator.getGamepads?.() ?? [])].find((g) => g && g.buttons);
    if (!pad) return;
    const pressed = (i) => !!(pad.buttons?.[i]?.pressed || (pad.buttons?.[i]?.value ?? 0) > 0.5);
    const { step, confirm, state } = padDraftStep(this._draftPadState, {
      x: Number.isFinite(pad.axes?.[0]) ? pad.axes[0] : 0,
      left: pressed(14),
      right: pressed(15),
      a: pressed(0),
    });
    this._draftPadState = state;
    if (step !== 0) {
      this._draftSel = (this._draftSel + step + btns.length) % btns.length; // wrap: cycle, not clamp
      this._applyDraftSel(row);
    }
    if (confirm) btns[this._draftSel]?.click(); // rising edge only — holding A never re-fires
  }

  /**
   * REQ-041: the between-round "interesting facts" panel. Rows arrive from the authority's
   * `round_stats` event on client tabs, from its own ledger snapshot on the authority tab.
   * Names are player input — every node is built with textContent/createElement, never
   * innerHTML (a crafted name must never become markup). The panel is display-only: the
   * facts never feed back into the sim (authority is truth, invariant 1).
   */
  _showRoundStats(rows, n) {
    const panel = document.getElementById('roundstats');
    if (!panel) return;
    const facts = roundFacts(rows);
    panel.replaceChildren(); // fresh panel every round
    const title = document.createElement('div');
    title.className = 'rs-title';
    title.textContent = `ROUND ${n} — THE NUMBERS`;
    panel.append(title);
    if (!facts.length) {
      const empty = document.createElement('div');
      empty.className = 'rs-empty';
      empty.textContent = 'A quiet round — no standout stats.';
      panel.append(empty);
    }
    for (const f of facts) {
      const row = document.createElement('div');
      row.className = 'rs-row' + (f.ids.includes(this.youId ?? 0) ? ' rs-you' : '');
      const icon = document.createElement('span');
      icon.className = 'rs-icon';
      icon.textContent = f.icon;
      const label = document.createElement('span');
      label.className = 'rs-label';
      label.textContent = f.label;
      const who = document.createElement('span');
      who.className = 'rs-who';
      who.textContent = f.names.join(' & ');
      const val = document.createElement('span');
      val.className = 'rs-val';
      val.textContent = String(f.value);
      row.append(icon, label, who, val);
      panel.append(row);
    }
    panel.hidden = false;
  }

  _hideRoundStats() {
    const panel = document.getElementById('roundstats');
    if (panel) panel.hidden = true;
  }

  /**
   * REQ-042 (author ask: "Juicier victory screen"): the full-screen champion moment at match
   * end. Render-only — built from the existing `match_end` event + each tab's own pstate
   * mirror (wins, build), zero wire change. Slot-coloured glow under the name, CSS confetti
   * rain, the winner's build chips and the final win tally. Names are player input: textContent
   * only, never innerHTML. pointer-events: none — it never eats a key or click.
   */
  _showVictory(winnerId, winnerName) {
    const ov = document.getElementById('victory');
    if (!ov) return;
    const w = this.pstate.get(winnerId);
    ov.style.setProperty('--v-glow', slotColor(winnerId));
    ov.querySelector('.v-name').textContent = winnerName ?? 'Nobody';
    // the champion's build, chip by chip
    const build = ov.querySelector('.v-build');
    build.replaceChildren();
    for (const cid of (w?.cards ?? [])) {
      const chip = document.createElement('span');
      chip.className = 'v-chip';
      chip.textContent = cardName(cid);
      build.append(chip);
    }
    // final tally, winner on top
    const tally = ov.querySelector('.v-tally');
    tally.replaceChildren();
    const ranked = [...this.pstate.entries()].sort((a, b) => (b[1].wins ?? 0) - (a[1].wins ?? 0));
    for (const [id, m] of ranked) {
      const row = document.createElement('div');
      row.className = 'v-row' + (id === winnerId ? ' v-win' : '');
      const who = document.createElement('span');
      who.textContent = m.name;
      const pts = document.createElement('span');
      pts.textContent = `${m.wins ?? 0} win${m.wins === 1 ? '' : 's'}`;
      row.append(who, pts);
      tally.append(row);
    }
    // confetti: ~50 pieces, slot colours + gold + white, rebuilt every show, cleared on hide
    const conf = ov.querySelector('.v-confetti');
    conf.replaceChildren();
    const colors = ['#d9a441', '#ffd875', '#ffffff', slotColor(winnerId), slotColor((winnerId + 1) % 4)];
    for (let i = 0; i < 50; i++) {
      const p = document.createElement('i');
      p.style.left = `${(Math.random() * 100).toFixed(2)}%`;
      p.style.background = colors[i % colors.length];
      p.style.animationDuration = `${(2.4 + Math.random() * 2.2).toFixed(2)}s`;
      p.style.animationDelay = `${(Math.random() * 2).toFixed(2)}s`;
      conf.append(p);
    }
    ov.hidden = false;
  }

  _hideVictory() {
    const ov = document.getElementById('victory');
    if (!ov) return;
    ov.hidden = true;
    ov.querySelector('.v-confetti')?.replaceChildren(); // stop the rain, free the nodes
  }

  _hideDraft() {
    const el = document.getElementById('draft');
    if (el) el.hidden = true;
    if (this._draftKey) {
      window.removeEventListener('keydown', this._draftKey);
      this._draftKey = null;
    }
    this._stopDraftPadPoll();
    this.myOffers = [];
  }

  _banner(text) {
    const el = document.getElementById('banner');
    el.textContent = text;
    el.hidden = false;
  }

  /** The hint line quotes the room's first-to target — refresh it whenever settings settle. */
  _cfgHint() {
    const el = document.getElementById('hint');
    if (el) el.textContent = `WASD move · Space jump · click fire · RMB block bubble · Q/E camera — losers draft cards, first to ${this.cfg?.wins ?? WINS_NEEDED} rounds wins`;
  }

  _hideBanner() {
    document.getElementById('banner').hidden = true;
  }

  /** REQ-008: the big centered countdown IS the intro timer — every tab derives it from its own
   *  clock (the authority's phaseT / the client's mirrored snapshot tm), so there is no wire
   *  change. A number change = one tick sound + one pop animation; the GO flash is _flashGo's. */
  _updateCountdown(introT) {
    const el = document.getElementById('count');
    if (!el) return;
    if (!Number.isFinite(introT)) {
      // Not in the intro. The GO flash + its hide timer are owned by _flashGo — but enforce the
      // invariant that the countdown never PERSISTS outside the intro: if a number is stuck (any
      // path that missed arming the GO flash, e.g. a client that joined mid-intro), clear it here.
      // Never touch an in-flight GO ('go').
      if (this._countShown !== null && this._countShown !== undefined && this._countShown !== 'go') {
        el.hidden = true;
        this._countShown = null;
      }
      return;
    }
    const n = Math.max(1, Math.ceil(introT));
    if (n === this._countShown) return;
    this._countShown = n;
    el.textContent = String(n);
    el.classList.remove('go');
    el.hidden = false;
    el.classList.remove('pop');
    void el.offsetWidth; // reflow restarts the CSS pop animation on every number
    el.classList.add('pop');
    this.diag.countTicks += 1;
    this.tree.playSound('count', { volume: 0.4 });
  }

  /** REQ-008: GO! — the launch sting that closes the countdown on every tab (the authority from
   *  _startRound, clients from the round_start event). Hides itself after a beat; the next intro
   *  re-arms the numbers because _countShown moves off 'go'. */
  _flashGo() {
    // POLISH-PLAN §E round-start juice: shockwave rings at the spawn pads + the sudden-death state
    // resets here because this is the ONE per-tab moment every round start reaches (authority from
    // _startRound, clients from the round_start event) — the same hook the GO! flash uses.
    this.sudden = false;
    this.juice?.setSudden(false);
    this.juice?.padPulse();
    this.sky?.next(); // space-sky cycle: every round start advances the dome one scene, on every tab
    const el = document.getElementById('count');
    if (!el) return;
    this._countShown = 'go';
    el.textContent = 'GO!';
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop', 'go');
    el.hidden = false;
    this.diag.countGo += 1;
    this.tree.playSound('go', { volume: 0.5 });
    setTimeout(() => {
      if (this._countShown === 'go') {
        el.hidden = true;
        this._countShown = null;
      }
    }, 700);
  }
}

/** Short scoreboard chip for a card id (fastball → FB). */
function cardShort(id) {
  const map = {
    fastball: 'FB', bigbullet: 'BB', ricochet: 'RC', targetbounce: 'TB', explosive: 'EX',
    poison: 'PS', barrage: 'BR', heavyrounds: 'HR', extrahealth: 'HP', swiftfeet: 'SF',
    leaping: 'LP', lifetap: 'LT',
  };
  return map[id] ?? id.slice(0, 2).toUpperCase();
}