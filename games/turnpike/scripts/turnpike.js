// scripts/turnpike.js — HARDEE'S BY THE TURNPIKE : neon highway driving game
// Ported from the original page's js/main.js: the engine owns the renderer,
// scene, canvas and loop, so this is one Node3D script — setup in ready(),
// the old animate() body in process(dt). Raw three.js style: the world, FX
// and audio modules are plain classes that take this node as their scene
// parent. The truck, the pickup pool and the traffic pool are scene-declared
// nodes (scripts/truck.js, pickup.js, traffic_car.js), wired on the first
// tick; their directors (pickups.js, traffic.js) are plain classes over them.
import * as THREE from "three";
import { Node3D } from "draum";

import { World, ROAD_W } from "./world.js";
import { Traffic } from "./traffic.js";
import { Pickups } from "./pickups.js";
import { BoostFX } from "./fx.js";
import { AudioEngine } from "./audio.js";
import { LyricHUD } from "./lyrics.js";
import {
  lbName, setLbName, lbEndpoint, setLbEndpoint, localTop, saveLocal,
  fetchRemote, submitRemote,
} from "./leaderboard.js";

/* ================= constants ================= */
const DEST_Z = 9000;            // Hardee's is this many meters away
const MPH = 2.237;
const BASE_FOV = 62;

const $ = (id) => document.getElementById(id);

export class Turnpike extends Node3D {
  /* ================= game state ================= */
  S = {
    mode: "menu",          // menu | playing | paused | win | over | finish
    time: 0,
    x: 0,
    z: 0,
    speed: 0,
    steer: 0,
    throttle: 0,
    fuel: 100,
    score: 0,
    counts: { biscuit: 0, burger: 0, coffee: 0, gas: 0 },
    boostUntil: -1,
    invulnUntil: -1,
    shake: 0,
    elapsed: 0,
    outOfFuelTimer: 0,
    nearMisses: 0,
    topBonus: 0, // permanent top-speed raise from near misses (wiped on crash)
    boostStack: 0,
    boostGlow: 0,
    fovKick: 0,
    rollKick: 0,
    finishT: 0,
  };

  keys = { left: false, right: false, gas: false, brake: false };
  pad = { steer: 0, gas: false, brake: false };
  padPrev = {};        // previous pressed-state per button, for edge detection
  padUnlocked = false; // has a gamepad press unlocked the AudioContext yet
  menuAngle = 0;
  toastTimer = null;

  // leaderboard view state
  lastBoard = [];
  lastChip = "LOCAL";
  lastCls = "local";

  // built in ready() / wired on the first tick
  world = null;
  truck = null;       // the Truck node: skap asset on an AnimatableBody3D
  traffic = null;
  pickups = null;
  wired = false;
  fx = null;
  audio = null;
  lyricHUD = null;
  cam = null;

  /* ================= setup ================= */
  ready() {
    // ---------- camera + lights (raw: the tree has no Camera3D, so this draws) ----------
    this.cam = new THREE.PerspectiveCamera(BASE_FOV, window.innerWidth / window.innerHeight, 0.1, 3000);
    this.cam.position.set(0, 4.6, -9);
    this.add(this.cam);

    // Lighting: night scene — mostly emissive/neon, but keep some shape-giving light
    this.add(new THREE.AmbientLight(0x36245a, 1.1));
    this.add(new THREE.HemisphereLight(0x4a2a7a, 0x0a0618, 0.7));
    const moon = new THREE.DirectionalLight(0x8899ff, 0.9);
    moon.position.set(-6, 12, -8);
    this.add(moon);

    // ---------- game objects (this node is their scene) ----------
    this.world = new World(this, DEST_Z);
    this.fx = new BoostFX(this);
    this.audio = new AudioEngine();
    this.lyricHUD = new LyricHUD(DEST_Z);

    this.lyricHUD.onSection = (sec) => {
      if (sec.toast) this.showToast(sec.toast);
      this.audio.chime();
      // Verse breaks drop biscuits from the sky
      if (sec.tag === "VERSE 2" || sec.tag === "BRIDGE" || sec.tag === "FINAL CHORUS") {
        setTimeout(() => {
          if (this.S.mode !== "playing") return;
          this.pickups.coffeeRain(this.S.z);
          this.audio.chime();
          this.showToast("☕ COFFEE RAIN — CHAIN THE CUPS", 2200);
        }, 2500);
      }
    };

    // ---------- DOM refs ----------
    this.hud = $("hud");
    this.overlay = $("overlay");
    this.elScore = $("score");
    this.elSpeed = $("speed");
    this.elDist = $("distance");
    this.elFuel = $("fuelFill");
    this.elFuelLabel = $("fuelLabel");
    this.elToast = $("toast");
    this.elBoost = $("boostBadge");
    this.elCount = {
      biscuit: $("cBiscuit"), burger: $("cBurger"), coffee: $("cCoffee"), gas: $("cGas"),
    };

    // ---------- input ----------
    window.addEventListener("keydown", (e) => this.onKeyDown(e));
    window.addEventListener("keyup", (e) => this.onKeyUp(e));

    // Touch controls — only on true touch devices
    const isTouch = ("ontouchstart" in window || navigator.maxTouchPoints > 0) &&
      window.matchMedia("(pointer: coarse)").matches;
    if (isTouch) $("touch").classList.remove("hidden");
    this.bindTouch("tLeft", "left");
    this.bindTouch("tRight", "right");
    this.bindTouch("tGas", "gas");
    this.bindTouch("tBrake", "brake");

    // Gamepad — any standard mapping (Xbox / PlayStation / generic)
    window.addEventListener("gamepadconnected", () =>
      this.showToast("🎮 CONTROLLER READY", 1400));
    window.addEventListener("gamepaddisconnected", () => {
      this.pad.steer = 0; this.pad.gas = false; this.pad.brake = false;
      this.showToast("🎮 CONTROLLER UNPLUGGED", 1200);
    });

    // Start-screen volume slider
    const volSlider = $("volSlider"), volVal = $("volVal");
    volSlider.addEventListener("input", () => {
      this.audio.setVolume(volSlider.value / 100);
      volVal.textContent = `${volSlider.value}%`;
    });

    // Leaderboard: driver name, board rendering, online polling
    const nameInput = $("driverName");
    nameInput.value = lbName();
    nameInput.addEventListener("change", () => {
      setLbName(nameInput.value.trim().slice(0, 12) || "DRIVER");
      this.refreshBoards();
    });

    const lbUrlInput = $("lbUrl");
    lbUrlInput.value = lbEndpoint();
    lbUrlInput.addEventListener("change", () => {
      setLbEndpoint(lbUrlInput.value.trim());
      this.refreshBoards();
    });
    for (const el of [nameInput, lbUrlInput]) {
      el.addEventListener("focus", () => {
        this.keys.left = this.keys.right = this.keys.gas = this.keys.brake = false;
        this.S.steer = 0;
      });
    }

    this.refreshBoards();
    setInterval(() => this.refreshBoards(), 10000); // updates online while you sit on the menu

    document.addEventListener("visibilitychange", () => {
      if (document.hidden && this.S.mode === "playing") this.pauseGame();
    });

    $("startBtn").addEventListener("click", () => this.startGame());
    $("resumeBtn").addEventListener("click", () => this.resumeGame());
    $("againBtn").addEventListener("click", () => this.startGame());
    $("retryBtn").addEventListener("click", () => this.startGame());
  }

  /** The truck, traffic and pickups are scene-declared sibling nodes; wire
   *  them once the whole tree is ready (first tick, or a very early start). */
  wire() {
    this.truck = this.tree.find('Truck');
    this.pickups = new Pickups(this.tree.find('Pickups'), this.world.curveX);
    this.traffic = new Traffic(this.tree.find('Traffic'), this.world.curveX, this.world.curveTheta, this.truck);
    this.wired = true;
  }

  /* ================= input ================= */
  isTyping() {
    const el = document.activeElement;
    return !!(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA"));
  }

  onKeyDown(e) {
    if (this.isTyping()) return; // let the name/URL boxes have their keys
    switch (e.code) {
      case "ArrowLeft": case "KeyA": this.keys.left = true; e.preventDefault(); break;
      case "ArrowRight": case "KeyD": this.keys.right = true; e.preventDefault(); break;
      case "ArrowUp": case "KeyW": this.keys.gas = true; e.preventDefault(); break;
      case "ArrowDown": case "KeyS": this.keys.brake = true; e.preventDefault(); break;
      case "KeyP": case "Escape":
        if (this.S.mode === "playing") this.pauseGame();
        else if (this.S.mode === "paused") this.resumeGame();
        break;
      case "KeyM":
        this.audio.setMuted(!this.audio.muted);
        this.showToast(this.audio.muted ? "🔇 MUTED" : "🔊 SOUND ON", 900);
        break;
      case "KeyN": {
        const idx = this.audio.toggleTrack();
        if (idx >= 0) this.showToast(`🎶 REMIX ${idx + 1}`, 1200);
        break;
      }
    }
  }

  onKeyUp(e) {
    if (this.isTyping()) return;
    switch (e.code) {
      case "ArrowLeft": case "KeyA": this.keys.left = false; break;
      case "ArrowRight": case "KeyD": this.keys.right = false; break;
      case "ArrowUp": case "KeyW": this.keys.gas = false; break;
      case "ArrowDown": case "KeyS": this.keys.brake = false; break;
    }
  }

  bindTouch(id, key) {
    const el = $(id);
    const on = (e) => { e.preventDefault(); this.keys[key] = true; };
    const off = (e) => { e.preventDefault(); this.keys[key] = false; };
    el.addEventListener("pointerdown", on);
    el.addEventListener("pointerup", off);
    el.addEventListener("pointercancel", off);
    el.addEventListener("pointerleave", off);
  }

  /** Poll once per frame: driving axes plus edge-triggered menu buttons. */
  pollGamepad() {
    const dead = 0.25; // analog stick deadzone
    const list = navigator.getGamepads ? navigator.getGamepads() : []; // habit-ok: gamepad
    let gp = null;
    for (const g of list) if (g && g.connected) { gp = g; break; }
    if (!gp) {
      if (this.pad.steer !== 0 || this.pad.gas || this.pad.brake) {
        this.pad.steer = 0; this.pad.gas = false; this.pad.brake = false;
      }
      return;
    }

    // Chrome counts a firm gamepad press (button value >= 0.75) as a user
    // activation, same as a click — use the first one to unlock/resume audio
    // so the soundtrack can start without touching mouse or keyboard.
    if (!this.padUnlocked) {
      for (const b of gp.buttons) {
        if (b && b.pressed && b.value >= 0.75) {
          this.padUnlocked = true;
          this.audio.init(); // idempotent: creates the graph or resumes it
          break;
        }
      }
    }

    // Steering: left stick (analog, deadzone-corrected) plus D-pad
    const ax = gp.axes[0] || 0;
    let steer = 0;
    if (Math.abs(ax) > dead) {
      steer = (ax - Math.sign(ax) * dead) / (1 - dead);
    }
    if (gp.buttons[14] && gp.buttons[14].pressed) steer = -1;
    if (gp.buttons[15] && gp.buttons[15].pressed) steer = 1;
    this.pad.steer = Math.max(-1, Math.min(1, steer));

    // Gas / brake: analog triggers, plus D-pad up / down
    const rt = gp.buttons[7] ? gp.buttons[7].value : 0;
    const lt = gp.buttons[6] ? gp.buttons[6].value : 0;
    this.pad.gas = rt > 0.15 || !!(gp.buttons[12] && gp.buttons[12].pressed);
    this.pad.brake = lt > 0.15 || !!(gp.buttons[13] && gp.buttons[13].pressed);

    // Edge-triggered buttons: act only on the press, not while held
    const edge = (i) => {
      const now = !!(gp.buttons[i] && gp.buttons[i].pressed);
      const was = !!this.padPrev[i];
      this.padPrev[i] = now;
      return now && !was;
    };
    if (edge(0)) { // A — confirm: start / resume / drive again
      if (this.S.mode === "menu" || this.S.mode === "win" || this.S.mode === "over") this.startGame();
      else if (this.S.mode === "paused") this.resumeGame();
    }
    if (edge(9)) { // Start — pause / resume
      if (this.S.mode === "playing") this.pauseGame();
      else if (this.S.mode === "paused") this.resumeGame();
    }
    if (edge(2)) { // X — mute
      this.audio.setMuted(!this.audio.muted);
      this.showToast(this.audio.muted ? "🔇 MUTED" : "🔊 SOUND ON", 900);
    }
    if (edge(3)) { // Y — switch remix
      const idx = this.audio.toggleTrack();
      if (idx >= 0) this.showToast(`🎶 REMIX ${idx + 1}`, 1200);
    }
  }

  /* ================= HUD helpers ================= */
  showToast(text, ms = 2200) {
    this.elToast.textContent = text;
    this.elToast.classList.add("show");
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.elToast.classList.remove("show"), ms);
  }

  showPanel(name) {
    for (const p of ["startPanel", "pausePanel", "winPanel", "losePanel"]) {
      $(p).classList.toggle("hidden", p !== name);
    }
    this.overlay.classList.remove("gone");
  }

  hideOverlay() {
    this.overlay.classList.add("gone");
    // drop focus from any input so driving keys work immediately
    const el = document.activeElement;
    if (el && el.blur) el.blur();
  }

  showFinishBanner() {
    const b = $("finishBanner");
    b.textContent = "🏁 THE FINISH 🏁";
    b.classList.add("show");
  }

  hideFinishBanner() {
    $("finishBanner").classList.remove("show");
  }

  popNearPanel() {
    const np = $("nearPanel");
    np.classList.remove("pop");
    void np.offsetWidth; // restart the CSS animation
    np.classList.add("pop");
  }

  /* ================= leaderboard ================= */
  fmtTime(t) {
    if (typeof t !== "number" || !isFinite(t)) return "—";
    if (t < 60) return `${t.toFixed(1)}s`;
    const m = Math.floor(t / 60);
    const s = t - m * 60;
    return `${m}:${s < 10 ? "0" : ""}${s.toFixed(1)}`;
  }

  renderBoards(list, chip, cls) {
    for (const ol of document.querySelectorAll(".boardList")) {
      ol.textContent = "";
      // Each panel shows its own ordering: data-sort="score" or "time"
      this.sortBoard(list, ol.dataset.sort).forEach((e, i) => {
        const li = document.createElement("li");
        const rk = document.createElement("span");
        rk.className = "rk";
        rk.textContent = i + 1;
        const nm = document.createElement("span");
        nm.className = "nm";
        nm.textContent = e.name || "DRIVER";
        const tm = document.createElement("span");
        tm.className = "tm";
        tm.textContent = this.fmtTime(e.time);
        const sc = document.createElement("span");
        sc.className = "sc";
        sc.textContent = e.score;
        li.append(rk, nm, tm, sc);
        ol.appendChild(li);
      });
    }
    for (const chipEl of document.querySelectorAll(".boardChip")) {
      chipEl.textContent = chip;
      chipEl.className = `boardChip ${cls}`;
    }
  }

  sortBoard(list, mode) {
    const l = list.slice();
    if (mode === "time") {
      // fastest lap first; entries without a time sink to the bottom
      l.sort((a, b) => (a.time ?? 1e9) - (b.time ?? 1e9));
    } else {
      l.sort((a, b) => b.score - a.score);
    }
    return l.slice(0, 10);
  }

  async refreshBoards() {
    let list = localTop();
    let chip = "LOCAL";
    let cls = "local";
    if (lbEndpoint()) {
      chip = "LIVE";
      cls = "live";
      try {
        const remote = await fetchRemote();
        if (remote && remote.length) list = remote;
      } catch {
        chip = "OFFLINE";
        cls = "offline";
      }
    }
    this.lastBoard = list;
    this.lastChip = chip;
    this.lastCls = cls;
    this.renderBoards(list, chip, cls);
  }

  recordRun() {
    const S = this.S;
    const entry = {
      name: lbName(),
      score: S.score,
      time: +S.elapsed.toFixed(1),
      misses: S.nearMisses,
      date: Date.now(),
    };
    saveLocal(entry);
    submitRemote(entry).catch(() => {});
    this.refreshBoards();
    for (const n of document.querySelectorAll(".submitNote")) {
      n.textContent = lbEndpoint()
        ? "Score submitted to the online leaderboard."
        : "Saved locally — add ?lb=<worker url> to sync online (see server/README.md).";
    }
  }

  /* ================= flow control ================= */
  startGame() {
    if (!this.wired) this.wire(); // a click can land before the first tick

    this.audio.init().then(async () => {
      await this.audio.loadTracks();
      await this.audio.loadSfx();
      if (!this.audio.current) this.audio.playTrackRandom(2);
      $("hint").classList.remove("hidden");
      setTimeout(() => $("hint").classList.add("hidden"), 6000);
    });

    const S = this.S;
    S.mode = "playing";
    S.x = 0; S.z = 0; S.speed = 16; S.steer = 0;
    S.fuel = 100; S.score = 0;
    S.counts = { biscuit: 0, burger: 0, coffee: 0, gas: 0 };
    S.boostUntil = -1; S.invulnUntil = -1;
    S.shake = 0; S.elapsed = 0; S.outOfFuelTimer = 0;

    this.truck.position.set(0, 0, 0);
    this.truck.rotation.set(0, 0, 0);
    this.truck.visible = true;
    this.truck.driveSpeed = 0;

    this.world.reset();
    this.traffic.reset(0);
    this.pickups.reset(0);
    S.nearMisses = 0;
    S.topBonus = 0;
    S.boostStack = 0;
    S.fovKick = 0;
    S.rollKick = 0;
    S.finishT = 0;
    S.boostGlow = 0;
    this.fx.reset();
    this.hideFinishBanner();
    this.lyricHUD.reset();

    this.hud.classList.remove("hidden");
    this.hideOverlay();
  }

  pauseGame() {
    this.S.mode = "paused";
    this.audio.suspend();
    this.showPanel("pausePanel");
  }

  resumeGame() {
    this.S.mode = "playing";
    this.audio.resume();
    this.hideOverlay();
  }

  winGame() {
    const S = this.S;
    S.mode = "win";
    this.audio.chime();
    const stats = [
      `🍪 Biscuits: ${S.counts.biscuit} &nbsp; 🍔 Burgers: ${S.counts.burger} &nbsp; ☕ Coffee: ${S.counts.coffee} &nbsp; ⛽ Gas: ${S.counts.gas}`,
      `Score: <b style="color:#ffc400">${S.score}</b> &nbsp;·&nbsp; Time: ${S.elapsed.toFixed(1)}s &nbsp;·&nbsp; Tank left: ${Math.max(0, S.fuel).toFixed(0)}%`,
      `💨 Near misses: ${S.nearMisses}`,
    ];
    $("winStats").innerHTML = stats.join("<br/>");
    $("winLyrics").innerHTML =
      "“Some folks got landmarks. Some folks got signs.<br/>We got a Hardee's and a whole lotta highway miles.”";
    this.recordRun();
    setTimeout(() => this.showPanel("winPanel"), 900);
  }

  loseGame() {
    const S = this.S;
    S.mode = "over";
    $("loseStats").innerHTML =
      `Score: <b style="color:#ffc400">${S.score}</b> &nbsp;·&nbsp; Time: ${this.fmtTime(S.elapsed)} &nbsp;·&nbsp; Distance: ${(S.z / 1609).toFixed(2)} mi of ${(DEST_Z / 1609).toFixed(1)} mi<br/>` +
      `🍪 ${S.counts.biscuit} &nbsp; 🍔 ${S.counts.burger} &nbsp; ☕ ${S.counts.coffee} &nbsp; ⛽ ${S.counts.gas}`;
    this.recordRun();
    this.showPanel("losePanel");
  }

  /* ================= the loop: process(dt), once per tick ================= */
  process(dt) {
    if (!this.wired) this.wire();
    this.pollGamepad();
    const S = this.S;

    if (S.mode === "playing") {
      this.stepSimulation(dt);
    } else if (S.mode === "menu") {
      // Slow orbit around the parked truck
      this.menuAngle += dt * 0.22;
      this.cam.position.set(Math.sin(this.menuAngle) * 10, 3.6, Math.cos(this.menuAngle) * 10);
      this.cam.lookAt(0, 1.2, 0);
      this.world.update(0, this.cam.position, dt);
    } else if (S.mode === "finish") {
      this.stepFinish(dt);
    } else if (S.mode === "win") {
      // Parked at the lot; hold the cinematic camera behind the panel
      this.truck.driveSpeed = 0; // wheels park with the truck, as on the page
      this.fx.update(dt, this.truck.position, this.truck.rotation.y, S.speed, 0, this.cam);
      this.world.update(S.z, this.cam.position, dt);
    } else if (S.mode === "over") {
      // Coast to a stop behind the overlay
      S.speed = Math.max(0, S.speed - 18 * dt);
      S.z += S.speed * dt;
      this.truck.position.set(this.world.curveX(S.z) + S.x, 0, S.z);
      this.truck.driveSpeed = 0; // wheels park with the truck, as on the page
      this.fx.update(dt, this.truck.position, this.truck.rotation.y, S.speed, 0, this.cam);
      this.followCamera(dt);
      this.world.update(S.z, this.cam.position, dt);
    }
  }

  stepSimulation(dt) {
    const S = this.S;
    S.time += dt;
    S.elapsed += dt;

    const boosted = S.time < S.boostUntil;
    if (!boosted && S.boostStack) S.boostStack = 0;
    const outOfFuel = S.fuel <= 0;

    // Throttle / speed (keyboard/touch flags OR gamepad, merged)
    const gasOn = this.keys.gas || this.pad.gas;
    const brakeOn = this.keys.brake || this.pad.brake;
    S.throttle = gasOn && !outOfFuel ? 1 : 0;
    // Coffee stacks raise the ceiling while boosted; near-miss bonus is permanent
    const maxSpeed = (boosted ? 80 + 8 * (S.boostStack - 1) : 60) + S.topBonus;
    if (outOfFuel) {
      S.speed = Math.max(0, S.speed - 9 * dt);
    } else if (brakeOn) {
      S.speed = Math.max(8, S.speed - 30 * dt);
    } else if (gasOn || (boosted && S.speed < maxSpeed)) {
      // Boost pulls you up to speed even without the throttle held;
      // surplus above the ceiling (from surges) bleeds off gently
      if (S.speed > maxSpeed) {
        S.speed = Math.max(maxSpeed, S.speed - 6 * dt);
      } else {
        S.speed = Math.min(maxSpeed, S.speed + (boosted ? 20 : 15) * dt);
      }
    } else if (S.speed < 26) {
      S.speed += 7 * dt; // auto-cruise
    } else {
      S.speed = Math.max(26, S.speed - 3 * dt);
    }

    // Steering — screen-space: the chase cam looks down +Z, so screen-right is world -X
    const steerInput = THREE.MathUtils.clamp(
      (this.keys.right ? 1 : 0) + (this.keys.left ? -1 : 0) + this.pad.steer, -1, 1);
    S.steer += (steerInput - S.steer) * Math.min(1, dt * 9);
    S.x -= S.steer * (9 + S.speed * 0.14) * dt;
    S.x = THREE.MathUtils.clamp(S.x, -6.9, 6.9);
    S.z += S.speed * dt;
    const wx = this.world.curveX(S.z) + S.x;

    // Truck pose: ride the road tangent, lean into curves, bank into steering
    const tg = this.truck;
    const th = this.world.curveTheta(S.z);
    S.rollKick *= Math.exp(-6 * dt);
    tg.position.set(wx, 0, S.z);
    tg.rotation.z = S.steer * 0.1 - th * 0.4 + S.rollKick;
    tg.rotation.y = th - S.steer * 0.055;
    const targetPitch = brakeOn ? 0.03 : S.throttle ? -0.018 : 0;
    tg.rotation.x += (targetPitch - tg.rotation.x) * Math.min(1, dt * 6);

    // The truck node keeps its own look: wheel clip rate, brake lights, glow
    tg.driveSpeed = S.speed;
    tg.brakeOn = brakeOn;
    tg.visible = S.time < S.invulnUntil ? Math.floor(S.time * 14) % 2 === 0 : true;

    // Boost VFX: speed lines + fire trail + hotter underglow
    const hot = S.time < S.boostUntil;
    S.boostGlow = hot ? 1 : Math.min(1, Math.max(0, (S.speed - 55) / 25));
    this.fx.update(dt, tg.position, tg.rotation.y, S.speed, S.boostGlow, this.cam);
    tg.hot = hot;

    // Fuel
    if (!outOfFuel) {
      // Faster driving burns more tank
      S.fuel -= (0.45 + S.throttle * 0.62 + (boosted ? 0.5 : 0)) *
        (0.85 + S.speed * 0.008) * dt;
      if (S.fuel <= 20) this.audio.lowFuelBeep();
      if (S.fuel <= 0) {
        S.fuel = 0;
        this.showToast("⛽ TANK ON E — ENGINE DYING", 2600);
      }
    }
    if (outOfFuel && S.speed <= 0.5) {
      S.outOfFuelTimer += dt;
      if (S.outOfFuelTimer > 1.4) { this.loseGame(); return; }
    }

    // Traffic + collisions + near misses (crashes are the engine's overlap
    // test between each car's Area3D and the Truck's body)
    const res = this.traffic.update(dt, S.z, wx);
    if (res.crashed && S.time > S.invulnUntil) {
      S.speed *= 0.35;
      S.shake = 1;
      S.invulnUntil = S.time + 1.6;
      S.topBonus = 0; // a bump resets top speed to default
      this.audio.crash();
      this.showToast("💥 WOAH — EASY ON THE BUMPER", 1400);
    }
    if (res.near.length > 0) {
      for (const car of res.near) {
        S.nearMisses++;
        S.score += 25;
        // Lean away from the bumper you just squeezed past (no position shunt)
        const dir = wx > car.position.x ? 1 : -1;
        S.rollKick = dir * 0.1;
      }
      // Additive and permanent: the ceiling stays raised until you crash
      S.topBonus += 4 * res.near.length;
      S.speed += 4 * res.near.length;
      S.fovKick = 9;
      S.shake = Math.max(S.shake, 0.2);
      this.audio.whoosh();
      this.popNearPanel();
    }
    if (this.traffic.maybeHorn(S.z, wx)) this.audio.horn();

    // Pickups (collected by the nodes' Area3D signals; queued and drained here)
    const collected = this.pickups.update(dt, S.z, S.z + 600);
    for (const kind of collected) {
      S.counts[kind]++;
      if (kind === "biscuit") { S.score += 100; }
      if (kind === "burger") { S.score += 150; }
      if (kind === "coffee") {
        S.score += 200;
        // Chained cups stack BOOST SPEED, uncapped
        const chained = S.time < S.boostUntil;
        S.boostStack = chained ? S.boostStack + 1 : 1;
        S.boostUntil = S.time + 3.5;
        this.elBoost.classList.remove("hidden");
        this.audio.boostSfx();
        if (!chained) this.showToast("☕ COFFEE KEEPING YOU BREATHING", 1600);
      }
      if (kind === "gas") {
        S.score += 50;
        S.fuel = Math.min(100, S.fuel + 32);
        this.showToast("⛽ TANK UP", 1200);
      }
      this.audio.pickup(kind);
    }

    // Shake decay
    S.shake *= Math.exp(-5.5 * dt);

    // World + camera + lyrics + HUD
    this.followCamera(dt);
    this.world.update(S.z, this.cam.position, dt);
    this.lyricHUD.update(dt, S.z);
    this.updateHUD(boosted);

    // Audio
    this.audio.updateEngine(S.speed, S.throttle, true);

    // Finish condition → cinematic sequence
    if (S.z >= DEST_Z) {
      S.mode = "finish";
      S.finishT = 0;
      this.world.finishFlash();
      this.world.confettiBurst(wx, S.z);
      this.audio.fanfare();
      this.audio.horn();
      this.showFinishBanner();
    }
  }

  /* The finish-line cinematic: glide into the lot, park nose-in,
     camera orbits low while the confetti settles, then results. */
  stepFinish(dt) {
    const S = this.S;
    S.finishT += dt;
    const t = S.finishT;

    // Scripted glide into the Hardee's lot
    const tx = -(ROAD_W / 2 + 11) - this.world.curveX(S.z);
    S.x += (tx - S.x) * Math.min(1, dt * 2.2);
    S.speed = Math.max(0, S.speed - 30 * dt);
    S.z = Math.min(S.z + S.speed * dt, DEST_Z + 4);
    const tg = this.truck;
    tg.position.set(this.world.curveX(S.z) + S.x, 0, S.z);
    tg.rotation.y += (-Math.PI / 2 - tg.rotation.y) * Math.min(1, dt * 2);
    tg.rotation.z *= Math.exp(-4 * dt);
    tg.rotation.x *= Math.exp(-4 * dt);
    tg.driveSpeed = 0; // wheels park with the truck, as on the page

    // Low cinematic orbit: start behind the truck, arc slowly to behind-right,
    // so the gate and Hardee's stay in frame the whole time
    const ang = Math.PI - 0.7 + t * 0.35;
    const rad = Math.max(6.5, 9.5 - t * 1.1);
    this.cam.position.set(
      tg.position.x + Math.sin(ang) * rad,
      2.0 + t * 0.5,
      tg.position.z + Math.cos(ang) * rad
    );
    this.cam.lookAt(tg.position.x, 1.5, tg.position.z);
    this.cam.fov += (50 - this.cam.fov) * Math.min(1, dt * 2);
    this.cam.updateProjectionMatrix();

    this.world.update(S.z, this.cam.position, dt);
    this.traffic.update(dt, S.z, tg.position.x); // keep the highway alive
    this.fx.update(dt, tg.position, tg.rotation.y, S.speed, S.time < S.boostUntil ? 1 : 0, this.cam);
    this.lyricHUD.update(dt, S.z);
    this.audio.updateEngine(Math.max(0, S.speed - 6), 0, t < 2.2);

    if (t > 3.4) {
      S.speed = 0;
      this.hideFinishBanner();
      this.winGame();
    }
  }

  followCamera(dt) {
    const S = this.S;
    // Feed-forward lead cancels the lerp lag so the truck keeps its distance
    // at any speed (pure lerp trails by speed/gain, which read as "pulling away")
    const camTarget = new THREE.Vector3(
      this.world.curveX(S.z) + S.x * 0.55,
      4.6 + S.speed * 0.012,
      S.z - 8.2 + S.speed / 8
    );
    this.cam.position.lerp(camTarget, Math.min(1, dt * 8));
    if (S.shake > 0.01) {
      this.cam.position.x += (Math.random() - 0.5) * S.shake * 0.5;
      this.cam.position.y += (Math.random() - 0.5) * S.shake * 0.4;
    }
    this.cam.lookAt(this.world.curveX(S.z + 14) + S.x * 0.7, 1.6, S.z + 14);
    const targetFov = BASE_FOV + Math.min(S.speed, 140) * 0.18 +
      (S.time < S.boostUntil ? 5 : 0) + S.fovKick;
    S.fovKick *= Math.exp(-4 * dt);
    this.cam.fov += (targetFov - this.cam.fov) * Math.min(1, dt * 4);
    this.cam.updateProjectionMatrix();
  }

  updateHUD(boosted) {
    const S = this.S;
    this.elScore.textContent = S.score;
    this.elCount.biscuit.textContent = S.counts.biscuit;
    this.elCount.burger.textContent = S.counts.burger;
    this.elCount.coffee.textContent = S.counts.coffee;
    this.elCount.gas.textContent = S.counts.gas;
    this.elSpeed.innerHTML = `${Math.round(S.speed * MPH)} <span>MPH</span>`;
    const mi = Math.max(0, (DEST_Z - S.z) / 1609);
    this.elDist.textContent = `HARDEE'S — ${mi.toFixed(1)} MI`;
    this.elFuel.style.width = `${Math.max(0, S.fuel)}%`;
    this.elFuel.classList.toggle("low", S.fuel <= 20);
    this.elFuelLabel.textContent = S.fuel <= 20 ? "TANK ON E ⚠" : "TANK";
    this.elBoost.classList.toggle("hidden", !boosted);
    $("boostVignette").style.opacity = S.boostGlow * 0.9;
    if (boosted && S.boostStack > 1) {
      this.elBoost.textContent = `☕ CAFFEINE BOOST ×${S.boostStack}`;
    } else {
      this.elBoost.textContent = "☕ CAFFEINE BOOST";
    }

    // Near-miss counter + permanent top-speed bonus
    $("nearPanel").textContent =
      S.nearMisses > 0
        ? `NEAR MISS ×${S.nearMisses}` +
          (S.topBonus > 0 ? ` · TOP +${S.topBonus}` : "")
        : "NEAR MISS — SQUEEZE THE TRAFFIC";
  }
}