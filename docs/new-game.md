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
Phase 3 (proximity voice) and beyond are not built.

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

## Gates and what they prove

```bash
npm test              # node:test unit suite for packages/net (no browser)
npm run check         # mp check: header, scene imports, vendor freshness
npm run test:e2e      # headless 2–3 tab run: join, movement under authority, pickups mirrored,
                      #   third peer gets the welcome baseline. RED = stopped release.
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