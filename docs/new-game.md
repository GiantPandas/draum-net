# Spinning off a game from draum-net

This is the entry point for any session whose goal is *"start a (multiplayer) game from the
draum-net template"*. Read this first, then `AGENTS.md` (invariants + sharp edges — non-negotiable),
then only what a task needs from `PLAN.md` (architecture and phase history).

## What draum-net is

A template for 2–8 player browser games: games authored the draum way (plain-JS node scenes,
studio, skap assets), networked by a friendslop-style bridge — room codes, no accounts, and the
**host player's browser tab is the authority** (no server anywhere; a static GitHub Pages site is
playable from a shared link). Status 2026-12-16: phases 0–3 done and proven; live at
`https://giantpandas.github.io/draum-net/`; repo `github.com/GiantPandas/draum-net` (public).
Phase 3's proximity voice and phase 4's hardening landed — reconnect tokens, ping/RTT telemetry,
chat plugin, respawn coordinates, pure-rules test lane, 8-tab load gate (PLAN.md §8).

## Document map

| File | What it answers |
| --- | --- |
| `AGENTS.md` | The multiplayer invariants and the engine-interaction sharp edges. Read fully before coding. |
| `README.md` | Commands, URL params, deployment shape. |
| `PLAN.md` | Full architecture, decisions D1–D6, risks, phase results (§8). Deep background. |
| `docs/new-game.md` | This file: how to start a game on the template. |
| `docs/BRAINSTORM.md` | **The game menu** — no idea what to build? Mix proven plugins into concrete "ship this week" concepts here. |
| `games/coin-rally/` | The reference game — copy its shape, don't reinvent it. |

## Environment requirements (this machine)

- Node 20.19+/22.12+. **Zero npm dependencies by design** — this machine blocks lifecycle scripts
  (esbuild et al.), so nothing in the template installs anything.
- The engine (`engine/`) and its asset tool (`skap/`) are **in-tree** — draum-net owns and tailors
  them (PLAN.md D9). The gates run through the in-tree engine's dev server, playwright/chromium and
  tsx (`DRAUM_DIR` defaults to `engine/`). The engine runtime is vendored into `vendor/engine/`
  (pinned commit in `vendor/engine/VERSION`) so CI and the friend loop need neither a build nor an
  install. **Fresh clones: build skap BEFORE engine — and `vendor-engine` is a ROOT script.**
  engine/ carries no node_modules of its own (its deps include `skap: file:../skap`), and engine's
  tsc resolves `skap/runtime`, which only exists once `skap/dist` is built; the `npm run check`
  staleness gate skips (warns) until the engine is built, and its suggested
  `cd engine && npm run build && npm run vendor-engine` is incomplete. The proven one-time sequence:
  `cd skap && npm install && npm run build` → `cd ../engine && npm install && npm run build` →
  repo-root `npm run vendor-engine` → `npm run check` (ends `staleness: clean`).
- Internet for the PeerJS cloud broker (signaling only; game data never touches it).

## Two ways to branch off

**A. New game inside this repo** (`games/<name>/`) — the default while the template is evolving.
Template fixes flow to every game via `npm run sync`; each game stays self-contained. Coin Rally
remains as the e2e fixture and reference.

**B. Standalone clone** (`git clone` the repo, delete or keep `games/coin-rally`) — for a project
that should live on its own. Same commands; re-point `.github/workflows/pages.yml`'s deploy and
`GAME` (below) as needed.

## Recipe: a new game in `games/<name>/`

1. **Scaffold from coin-rally's shape** (it is small and gate-proven):
   - `game.js` — plain literal header (`{ format, name, main, seed, view }`) + `input` bindings +
     `sounds`. Tools read it without running it; keep it side-effect-free.
   - `scenes/main.scene.js` — `node(Type, props, children)` tree. Pre-place bounded room content;
     the demo pre-places hidden player slots and reveals them on claim (invariant 5: rooms are
     bounded by the scene).
   - `scripts/<game>.js` — the net glue + rules class. Import the bridge from
     `'../vendor/net/index.js'`: `hostGame`, `joinGame`, `moveVector`, `setNetConfig`,
     `encode/decode`, `roomCode`. Role from URL params (`?host=CODE` / `?join=CODE&name=`) or a menu.
   - `scripts/level.js` — constants shared by scene and rules (one source of truth).
   - `ui.html` — menu + HUD. **Two engine traps live here** (see AGENTS.md "Sharp edges"):
     form controls need `pointer-events: auto`, and every input needs a keydown `stopPropagation`
     listener or bound WASD keys get eaten while typing.
2. `npm run sync` — copies `packages/net` + the PeerJS bundle into the game's `vendor/`.
3. **The person plays via the studio** (`npm run dev` → `draum dev games/<name>`): their pinned
   notes land in `games/<name>/game.feedback.md` — read that file when working on any game here;
   it is the standing feedback channel.
4. `npm test && npm run check` — unit tests and `mp check` (header parses, scene imports resolve,
   vendor fresh). Wire a new game into any per-game assertions you need in `scripts/e2e.mjs`
   (copy its three-tab pattern: host, joining bot via `?auto=`, mid-run third peer).
5. Rules of the wire (AGENTS.md invariants, short form): clients send **inputs only**; the
   authority integrates and decides everything; versioned explicit JSON on every channel; action
   requests deduplicated by id; protocol changes bump `PROTO_VERSION` and tests together.

## Optional feature plugins (`packages/features/`)

Opt-in capabilities so branched games pull only what they use — core stays minimal. `npm run sync`
copies every feature into each game's `vendor/features/<name>/`; `mp check` verifies byte freshness.
The contract (attach-function shape, browser-safe, no game rules, plain serializable diagnostics,
clean `dispose()`) lives in `packages/features/README.md`.

| Plugin | What it gives you | Adopting |
| --- | --- | --- |
| `controller` | friendslop's motor model: exponential velocity approach (no accel/friction constants), normalized diagonals, walk/sprint/crouch tiers, optional yaw-relative input and gravity + edge-triggered jump. Pure math, unit-tested. | `createBody()`/`stepBody()` in the authority's integration step — see coin-rally `_integrate` and the `MOVE` tuning in `level.js`. Flat arenas: leave `gravity: 0`. |
| `voice` | push-to-talk proximity voice over native WebRTC (decision D7): pair lifecycle, PTT `V` / mute `M`, RMS speaking detection with an `onSpeaking` edge callback, HRTF proximity panner from snapshot positions. | `attachVoice(game, opts)` plus glue: `sendVoice`, `getRoster`, `getMyId`, `getPositions`, `onStatus`. **The glue matters**: the authority stamps `from` on its own sends and delivers `to === 0` straight into `voice.handle` — copy coin-rally's `_attachVoice`/`_onMessage` exactly. |
| `chat` | room chat with the friendslop protections checklist built in: sanitizing (control/zero-width glyphs, length cap), per-sender token bucket (burst 5, ~50/min sustained), authority-stamped relay, bounded backlog for joiners. | `new AuthorityChat({ broadcast })` on the authority; route `{t:'chat'}` through `chat.route(id, name, text)`; send `{t:'chatBacklog', messages: chat.backlogList()}` after each welcome; clients render via `chatLine()` + textContent only — copy coin-rally's `_renderChat`/`_sendChat`. |
| `interp` | snapshot interpolation: render remote actors **between the last two received snapshots** at a bounded delay instead of chasing them — kills the velocity-pulse jitter class. Clock injected → fully unit-tested; pure math, no engine import. | `new InterpBuffer({ delay })` per actor (feed at each snapshot row, `sample()` every frame, `clear()` on teleports); coin-rally's `player_actor.js` is the reference. Never ship an exponential chase as the default. |
| `vfx` | pooled cosmetics: additive sparks, ground shockwave rings, floating world-space numbers — bounded pools that **drop rather than grow** (`diag.exhausted`), cached canvas text. Imports bare `three`/`draum` (page import map resolves them in vendor) so it has no node tests; the browser gate proves it. | Pre-place `node(Vfx, { groups: ['vfx'] })` in the scene, fetch via `getNodesInGroup('vfx')`, and call `impact/explosion/deathBurst/number/muzzle/drip` **from authority events only** — local juice, never on the wire (invariant 5). |
| `cosmetics` | player looks that never touch the sim: catalogue-driven sanitisation (`attachCosmetics` stamps member claims for snapshot rides; junk is a counted no-op) + a local locker economy with injected storage (bucks/buy/equip, ownership enforced both directions). | Authority: `cos.route(id, claim)` on your `{t:'cos'}` request handler, ride `cos.value(id)` in snapshots. Clients: apply to whatever actor representation you have. The locker panel is per-game ui.html styling — rounds3d's is the reference; storage is `localStorage` behind the same API. |
| `sandbox` | solo test range: `?sandbox=1` detection, a bounded respawn scheduler for dummies/dead members (`tick(dt)` returns due ids), dummy marking with overflow counting. Solo practice needs no room — every game wants this before its first online playtest. | `attachSandbox(game)`; on `requestedFrom(location.search)` call `enter()` + your own grants/dummy spawns, then `for (const id of sandbox.tick(dt)) this._respawn(id)` in `process`. Dummy behaviour is yours (rounds3d's shooter-dummy test range is the reference). |
| `rig` | the friendslop common-worker rigged avatar (MIT GLB ships inside): per-player tint, Idle/Walk/Jump clips with hysteresis so interpolated y never strobes, jaw babble from voice level, procedural hats, hit-flash + recoil feedback. The rig that makes a roster of players read as people. | One `RigAvatar(color)` per actor slot, `this.add(avatar.root)` in `ready()`, keep a fallback mesh until `built` (count failures!), `update(dt, worldPos, mouthLevel)` every frame with feet at y≈0. coin-rally's `player_actor.js` is the reference; the voice plugin's level drives the jaw when you want babble. |

Test hooks: coin-rally takes `?voice=1&talk=1`; `window.__voiceTest` exposes `setTalk()` and plain
diagnostics; `window.__rallyChat.send(text)` sends chat headlessly. Voice gate:
`npm run test:e2e:voice` — note headless Chromium has **no getUserMedia**, so the harness
synthesizes the mic (init-script override); don't fight fake-device flags.

## What the bridge itself now handles (adopt, don't reimplement)

- **Stale-input expiry** — `room.freshInput(id, maxAgeMs = 250)` returns an input only while fresh;
  a stalled tab decelerates to rest instead of sliding on its last input forever. Call it wherever
  the authority reads `lastInput` (coin-rally `_tickAuthority`).
- **Reconnect tokens** — `joinGame` persists the welcome token in sessionStorage and offers it with
  the next hello; a refresh within 30 s reclaims the same member id. Two adoption rules: the
  authority's welcome message must carry `token: member.token` (the bridge cannot stamp game-built
  messages), and `_onPeerJoin(member, { resumed })` should restore whatever the game tracks per seat
  (coin-rally restores score; position resets to spawn — honest for a tab that was gone).
- **Ping/RTT** — sessions ping once a second automatically and the authority answers pongs inside
  the bridge; clients read `client.rtt()` (ms, null until the first pong) — coin-rally shows it in
  the HUD once a second. Telemetry never surfaces as game messages.
- **Pure rules lane** — keep decision code out of the Node3D glue: coin-rally's `scripts/rules.js`
  (pickup scan, respawn-spot choice) runs in plain node under `npm test`. Game-logic regressions
  should surface without a browser; the e2e then proves wiring, not arithmetic.

## Engine extras worth knowing

- **Sounds** — `game.js`'s `sounds` takes ZzFX parameter lists or audio files; play with
  `tree.playSound(name, { at, volume, pitch })`, positionally placed (the listener follows the
  drawing camera). In a networked game sounds are **local-only cosmetics triggered by authority
  events** — every tab plays from its own copy of scene state; coin-rally's `_playCoin` is the
  reference. Headless runs are silent but count sounds, `mp check`/`draum run` catch unknown names,
  and a plain diag counter (coin-rally `diag.sounds`) lets e2e prove the call fired. Full reference:
  the engine's `engine/templates/references/hud-and-sound.md`.
- **Gamepad + mouse** — input bindings accept `'mouse:left|right|middle'`, standard pad buttons
  (`'pad:a'`, `'pad:lb'`, …), stick halves with built-in deadzones (`'pad:lx-'` and friends) and the
  D-pad (`'pad:left'`). Movement actions gain gamepad support by adding bindings — zero code change
  (coin-rally `game.js` demonstrates). Hold-to-press on-screen buttons: `data-action` HUD elements.
- **Pad-complete input recipes** (rounds3d's controller pass; engine-side asks C-5/C-6/C-7 are
  draum-net backlog per PLAN.md D9 — these workarounds ship today):
  - **Twin-stick aim without a cursor**: bind the right stick's half-axes as four pseudo-actions
    (`aimleft/aimright/aimup/aimdown` ← `pad:rx-/rx+/ry-/ry+`), compose with
    `Input.getVector('aimleft','aimright','aimup','aimdown')`, and map through the same camera basis
    as movement (getVector's y is positive DOWN — flip it) so "up" means up-screen after any orbit.
    The engine's 0.2 deadzone + analog curve rides through untouched; centring the stick hands back
    to cursor aim. A raw `Input.getStick('rx')` read would replace the 4-binding ritual (C-6).
  - **Camera zoom**: the input map has no wheel binding — add a canvas `wheel` listener with
    `{ passive: false }` + `e.preventDefault()` and clamp a local cosmetic zoom factor; aiming keeps
    working because aim rays cast through the real camera wherever it sits (C-5 asks for a
    `wheel:+/-` binding).
  - **Pad-reachable DOM overlays**: the engine owns canvas input but browser-managed focus rules DOM.
    Until the engine ships overlay navigation tokens (C-7): give draft/pick UIs digit or letter
    bindings, put `stopPropagation` keydown guards on every text/number input (the engine
    preventDefaults bound action keys), and keep URL params (`?host=`, `?join=`) as the pad-free
    entry path.
- **Camera is client state — never synced.** Each tab frames its own view; snapshots carry no camera.
  Reference patterns: the follow camera in `draum/templates/starter/scripts/follow_camera.js`, and
  orb-arena's damped orbit rig (polar clamp ~40–75°, min/max distance, target lerped toward the
  player) for the top-down/isometric feel. Pointer-lock FPS look is engine-supported but unneeded
  for the room-genre shapes this template ships.
- **Sounds: normalize before you ship a table.** The engine's sample builder skips ZzFX's 0.3 master
  scale, so a naive `[1.4, …]` volume lands raw and clips ("ears don't bleed" — rounds3d's report).
  `packages/features/sounds` is the fix: author the table through `normalizedSounds()`, paste the
  result into game.js (the header is a static literal tools read), and `soundTableProblems()` lints it
  — a unit test gates coin-rally's real table. Full audio reference: the engine's
  `templates/references/hud-and-sound.md`.
- **HUD coordinate math goes through the canvas rect.** The stage is letterboxed and transform-scaled,
  so client px ≠ view units in any non-16:9 window; project via `canvas.getBoundingClientRect()`
  (AGENTS.md sharp edge — this bit rounds3d once so the next game doesn't have to). The `coords`
  plugin (`packages/features/coords`) is that math, tested: `canvasToView`/`viewToCanvas` for the
  reticle, `ndcToCanvas` for the world→screen half of an aim hook.

## Gates and what they prove

```bash
npm test              # node:test unit suite for packages/net (no browser)
npm run check         # mp check: header, scene imports, vendor freshness
npm run test:e2e      # headless 3-tab run: join, movement under authority, pickups mirrored,
                      #   chat relayed + backlog, respawns, refresh reclaims the seat, ping. RED = stopped release.
npm run test:e2e:voice # two-tab voice gate: synth mics, pair connect, audio flow, PTT collapse, talk relay
npm run test:load     # 8-tab soak at full table size; LOAD_SOAK_MS=600000 npm run test:load = the 10-min acceptance
npm run dev           # draum studio on the game folder (multi-tab local play)
npm run vendor-engine # re-pin the engine runtime after a draum update; commit the result
npm run build:site    # static Pages site for GAME=<folder> (default coin-rally) into dist-site/
E2E_BASE=<url> npm run test:e2e   # run the same gate against an already-served site
```

For a clean 3D frame with the game's HUD overlays hidden — visual QA, marketing shots, shader previews — use
`draum see <game> --hide-hud`, or `t.shot(label, { hideHud: true })` inside a playtest.

## Deployment

`main` → `.github/workflows/pages.yml` → tests + check + `npm run build:site` → GitHub Pages.
One game per site: set `GAME` in the workflow (env) to deploy a different game folder. The site is
fully static; invite links are `?room=CODE` (pre-filled join menu) or `?join=CODE` (auto-join).
Optional net overrides (broker/TURN) ship as the site's `config.json` from `public/config.json`,
editable after deploy without a rebuild. The host tab **is** the room — closing it ends the room;
say so in UI copy.

## Where to look when something breaks

- Wire/protocol behaviour → `packages/net/src/{protocol,transport,room}.js` + `tests/`.
- Engine behaviour (input, HUD mount, serving) → the in-tree engine's `engine/src/engine/`
  (`input.ts`, `engine.ts` HUD mount, `ui.ts`), and AGENTS.md sharp edges first — several traps are
  already documented there with the fix.
- Architecture intent / past deviations → `PLAN.md` §8 (phase results include "bugs found by the
  gates" lists so they are not re-found).