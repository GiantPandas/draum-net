# RaverRounds3D — Rounds 3D on the draum-net template

This repo is a **multiplayer game studio** for browser web games: games authored the draum way (plain-JS
node scenes, skap assets), networked by a friendslop-style bridge — room codes, no accounts, and an
authority that runs either in one Node process or in the host player's own browser tab, so a static
site is playable from a shared link. The repo is self-contained: the engine runtime is vendored, so
with only Node.js you can build, play and make games — no git knowledge, no installs.

Its flagship game is **Rounds 3D** (`games/rounds3d/`): an isometric, card-building arena shooter for
2–8 browser players, spun off the template; the design doc it was built from lives in `Rounds2d.md`.
`games/coin-rally/` stays as the template's reference game and e2e fixture.

**New here? → [QUICKSTART.md](QUICKSTART.md)** — the whole friend loop: `npm run play`, open the
printed URL, play the demo, then hand the folder to your AI agent and make a game of your own.

Maintainers: read `PLAN.md` for the bridge's full architecture and phase gates, and `AGENTS.md` before
changing anything — it lists the multiplayer invariants that keep authority honest.

## Layout

| Path | What it is |
| --- | --- |
| `packages/net/` | The bridge: protocol, PeerJS transport, room/authority session logic, reconnect tokens, ping/RTT (plain ESM, no build step) |
| `packages/features/` | opt-in plugins: `voice`, `controller`, `chat` — games import only what they use |
| `packages/cli/` | `mp check` and friends |
| `games/rounds3d/` | **The game**: isometric arena shooter — elimination rounds, losers draft cards (27-card pool with painted faces), first to N wins across 6 arenas; host picks arena, rounds-to-win and offers per pick (`?level=`, `?wins=`, `?offers=`) |
| `games/coin-rally/` | The template's demo game: reference shape and e2e fixture |
| `scripts/sync-vendor.mjs` | Copies `packages/net` + the PeerJS bundle into each game's `vendor/` (draum serves game folders; bare imports don't reach npm) |
| `spike/` | The phase-0 proof (two tabs, one authority) — kept as reference and regression harness |
| `tests/` | node:test unit tests for the protocol |
| `scripts/e2e.mjs` | Two- and three-tab browser end-to-end run against the demo game |
| `scripts/e2e-rounds.mjs` | End-to-end gate for Rounds 3D: fight → kill → card draft → next round → spectator baseline |
| `docs/new-game.md` | **Start here to spin a new game off this template** |

## Requires

Two tiers, because the repo serves two audiences:

**Play / make games locally (QUICKSTART.md audience):** Node.js 20.19+ and nothing else. The engine
runtime is vendored in `vendor/engine` (commit-stamped), the bridge and plugins are vendored into each
game, and there are zero npm dependencies — `npm run play` builds `dist-site/` and serves it with the
bundled no-dependency static server (`scripts/serve.mjs`).

**Maintain the studio (rebuild the engine / run the gates):** the engine (`engine/`) and its asset
tool (`skap/`) are **in-tree** — draum-net owns and tailors them (PLAN.md D9). Each is a one-time
`npm install && npm run build`; the e2e/load gates then run through the in-tree engine's server,
playwright/chromium and tsx (`DRAUM_DIR` defaults to `engine/`). Unit tests and `mp check` stay plain
Node and need no build.

Internet is needed for the PeerJS cloud broker (signaling only) — game data never touches it.

## Commands

```bash
npm run play          # BUILD + SERVE locally: the friend loop (QUICKSTART.md)
npm run serve         # serve an already-built dist-site/ (PORT=<n> to change port)
npm run build:site    # assemble the static site from games/<name> (GAME=<folder>)
npm run release       # bundle the downloadable studio zip into releases/ (the friend handoff)
npm run sync          # refresh each game's vendor/ from packages/net
npm run dev           # sync + draum studio for rounds3d (open a second tab to play as player 2)
npm test              # protocol unit tests
npm run check         # mp check: game header, vendor freshness, protocol version consistency
npm run test:e2e      # headless three-tab run against coin-rally: join, move, collect, chat, respawn, reconnect, ping
npm run test:e2e:rounds # headless three-tab run against rounds3d: bots fight, draft, resync — the acceptance gate
npm run test:e2e:voice # two-tab voice gate (synth mics): pair connect, audio flow, PTT, talk relay
npm run test:load     # eight-tab soak at full table size (LOAD_SOAK_MS=600000 = 10-minute acceptance)
npm run vendor-engine # copy the draum runtime into vendor/engine (pinned to the checkout's commit)
```

Playing by hand: `npm run dev`, open the printed URL, type a name, **Create room**, share the code.
WASD move, Space jump, mouse aim + left-click fire, **right-click pops your block bubble** — for a
split second any round touching it is deflected straight back at whoever fired it (your bank holds
one charge and refills on a 5-second reload cadence), Q/E rotate your camera, **hold V to talk** (proximity voice from the
upstream plugin — the speaking player's mouth opens; M mutes). Rounds are elimination; losers draft
one of three cards between rounds (builds stack for the whole match), first to 3 rounds wins. **Win rounds to earn 💰 and spend it in the Locker** (skins + hats —
cosmetic only, nothing hits harder; your locker is stored per browser). For a quick solo test open
a second browser tab — each tab is one player — or add `&auto=fight` to host/join URLs for a
shooting bot.

URL params (used by tests, handy for debugging): `?host=CODE&name=X` hosts immediately,
`?join=CODE&name=X&auto=fight` joins with a shooting bot, `?room=CODE` pre-fills the join menu —
that is the invite-link shape to share once deployed. Voice testing adds `&voice=1` (auto-enable)
and `&talk=1` (force the PTT gate open).

## Deployment (phase 2 — done)

Pushing `main` runs `.github/workflows/pages.yml`: unit tests → `mp check` → `npm run build:site` →
deploy `dist-site/` to GitHub Pages. The site is fully static — vendored engine runtime, the game,
and the bridge — and the room lives in the host player's tab, so no server is involved anywhere.

- **Play from a link:** the Pages workflow builds `GAME=rounds3d`, so share the deployed site's
  `?room=CODE` (or `?join=CODE` to auto-join). The host must have their tab open — if they close it,
  the room ends (PLAN.md D1).
- **Net overrides:** `public/config.json` ships as the site's `config.json` (broker/TURN); edit it on
  the deployed site without rebuilding when peers can't connect directly.
- **Engine updates:** `npm run vendor-engine` re-pins the runtime, commit, push.

The Node-authority mode arrives later (phase 5 options).

## Credits

draum-net stands on the shoulders of three projects, none of them modified where credit is due:

- **draum** (upstream `prometheion/draum`, Apache-2.0) — the game engine this studio is built on: the authoring model (plain-JS node scenes, skap assets), the agent-first CLI
  and studio discipline, and the vendored runtime every build ships (`vendor/engine`, commit-stamped).
  The engine source now lives **in-tree at `engine/`** — draum-net owns and tailors it (PLAN.md D9);
  the Apache-2.0 license, copyright and attribution are preserved, and the original repo is untouched.
- **skap** (`prometheion/skap`, Apache-2.0) — the AI-first 3D asset tool the engine builds against
  (agents author `*.asset.js` files, a CLI renders/exports them); source now **in-tree at `skap/`**,
  same attribution story.
- **[friendslop-base](../friendslop-base)** (MIT © 2026 Friendslop Base contributors) — the netcode
  lineage: room codes with no accounts, browser-hosted authority, the reconnect-ticket and
  input/snapshot protocol shape, voice pair-lifecycle design, and the common-worker GLB avatar rig.
- **MavonEngine** — the pattern source for declare-once synced state (`$typeName` + `toJSON()`),
  scenes-as-content, and the particles-as-events idea now proven through coin-rally's respawns.
- **BassSpace Brawl** (MIT) — Rounds 3D's cosmetic catalogue (skins/hats) and hat geometry
  (`src/shared/cosmetics.ts`, `scene.ts makeHat`); also the player rig port in
  `games/rounds3d/assets/common-worker.glb`.

Plus **RaverRounds3D**, the sibling game whose real-world rigs (snapshot interpolation, pooled VFX,
the e2e harness lib) were lifted upstream after proving in two games — and whose sessions file
future requests through `INTAKE.md`.

Full per-item provenance: [`docs/THIRD_PARTY.md`](docs/THIRD_PARTY.md).
