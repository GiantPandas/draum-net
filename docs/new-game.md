# Spinning off a game from draum-net

This is the entry point for any session whose goal is *"start a (multiplayer) game from the
draum-net template"*. Read this first, then `AGENTS.md` (invariants + sharp edges — non-negotiable),
then only what a task needs from `PLAN.md` (architecture and phase history).

## What draum-net is

A template for 2–8 player browser games: games authored the draum way (plain-JS node scenes,
studio, skap assets), networked by a friendslop-style bridge — room codes, no accounts, and the
**host player's browser tab is the authority** (no server anywhere; a static GitHub Pages site is
playable from a shared link). Status 2026-12-16: phases 0–2 done and proven; live at
`https://giantpandas.github.io/draum-net/`; repo `github.com/GiantPandas/draum-net` (public).
Phase 3's proximity voice landed as an opt-in plugin (`packages/features/voice/`, single-machine
e2e green); phase-4 hardening/tooling is next.

## Document map

| File | What it answers |
| --- | --- |
| `AGENTS.md` | The multiplayer invariants and the engine-interaction sharp edges. Read fully before coding. |
| `README.md` | Commands, URL params, deployment shape. |
| `PLAN.md` | Full architecture, decisions D1–D6, risks, phase results (§8). Deep background. |
| `docs/new-game.md` | This file: how to start a game on the template. |
| `games/coin-rally/` | The reference game — copy its shape, don't reinvent it. |

## Environment requirements (this machine)

- Node 20.19+/22.12+. **Zero npm dependencies by design** — this machine blocks lifecycle scripts
  (esbuild et al.), so nothing in the template installs anything.
- A **draum checkout as a sibling directory** (`DRAUM_DIR`, default `../draum`) provides the dev
  server, playwright/chromium and tsx that the gates use. Draum is public (`prometheion/draum`);
  its engine runtime is vendored into `vendor/engine/` (pinned commit in `vendor/engine/VERSION`)
  so CI needs neither a checkout nor an install.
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
| `voice` | push-to-talk proximity voice over native WebRTC (decision D7): pair lifecycle, PTT `V` / mute `M`, RMS speaking detection, HRTF proximity panner from snapshot positions. | `attachVoice(game, opts)` plus glue: `sendVoice`, `getRoster`, `getMyId`, `getPositions`, `onStatus`. **The glue matters**: the authority stamps `from` on its own sends and delivers `to === 0` straight into `voice.handle` — copy coin-rally's `_attachVoice`/`_onMessage` exactly. |

Test hooks: coin-rally takes `?voice=1&talk=1`; `window.__voiceTest` exposes `setTalk()` and plain
diagnostics. Voice gate: `npm run test:e2e:voice` — note headless Chromium has **no getUserMedia**,
so the harness synthesizes the mic (init-script override); don't fight fake-device flags.

## Engine extras worth knowing

- **Sounds** — `game.js`'s `sounds` takes ZzFX parameter lists or audio files; play with
  `tree.playSound(name, { at, volume, pitch })`, positionally placed (the listener follows the
  drawing camera). In a networked game sounds are **local-only cosmetics triggered by authority
  events** — every tab plays from its own copy of scene state; coin-rally's `_playCoin` is the
  reference. Headless runs are silent but count sounds, `mp check`/`draum run` catch unknown names,
  and a plain diag counter (coin-rally `diag.sounds`) lets e2e prove the call fired. Full reference:
  the draum checkout's `templates/references/hud-and-sound.md`.
- **Gamepad + mouse** — input bindings accept `'mouse:left|right|middle'`, standard pad buttons
  (`'pad:a'`, `'pad:lb'`, …), stick halves with built-in deadzones (`'pad:lx-'` and friends) and the
  D-pad (`'pad:left'`). Movement actions gain gamepad support by adding bindings — zero code change
  (coin-rally `game.js` demonstrates). Hold-to-press on-screen buttons: `data-action` HUD elements.
- **Camera is client state — never synced.** Each tab frames its own view; snapshots carry no camera.
  Reference patterns: the follow camera in `draum/templates/starter/scripts/follow_camera.js`, and
  orb-arena's damped orbit rig (polar clamp ~40–75°, min/max distance, target lerped toward the
  player) for the top-down/isometric feel. Pointer-lock FPS look is engine-supported but unneeded
  for the room-genre shapes this template ships.

## Gates and what they prove

```bash
npm test              # node:test unit suite for packages/net (no browser)
npm run check         # mp check: header, scene imports, vendor freshness
npm run test:e2e      # headless 2–3 tab run: join, movement under authority, pickups mirrored,
                      #   third peer gets the welcome baseline. RED = stopped release.
npm run test:e2e:voice # two-tab voice gate: synth mics, pair connect, audio flow, PTT collapse
npm run dev           # draum studio on the game folder (multi-tab local play)
npm run vendor-engine # re-pin the engine runtime after a draum update; commit the result
npm run build:site    # static Pages site for GAME=<folder> (default coin-rally) into dist-site/
E2E_BASE=<url> npm run test:e2e   # run the same gate against an already-served site
```

## Deployment

`main` → `.github/workflows/pages.yml` → tests + check + `npm run build:site` → GitHub Pages.
One game per site: set `GAME` in the workflow (env) to deploy a different game folder. The site is
fully static; invite links are `?room=CODE` (pre-filled join menu) or `?join=CODE` (auto-join).
Optional net overrides (broker/TURN) ship as the site's `config.json` from `public/config.json`,
editable after deploy without a rebuild. The host tab **is** the room — closing it ends the room;
say so in UI copy.

## Where to look when something breaks

- Wire/protocol behaviour → `packages/net/src/{protocol,transport,room}.js` + `tests/`.
- Engine behaviour (input, HUD mount, serving) → the sibling draum checkout's `src/engine/`
  (`input.ts`, `engine.ts` HUD mount, `ui.ts`), and AGENTS.md sharp edges first — several traps are
  already documented there with the fix.
- Architecture intent / past deviations → `PLAN.md` §8 (phase results include "bugs found by the
  gates" lists so they are not re-found).