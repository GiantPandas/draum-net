# draum-net

A template for **multiplayer browser web games**: games authored the draum way (plain-JS node scenes,
studio, skap assets), networked by a friendslop-style bridge — room codes, no accounts, and an
authority that runs either in one Node process or in the host player's own browser tab, so a static
GitHub Pages deploy is playable from a shared link.

Read `PLAN.md` for the full architecture and phase gates. Read `AGENTS.md` before changing anything:
it lists the multiplayer invariants that keep authority honest.

## Layout

| Path | What it is |
| --- | --- |
| `packages/net/` | The bridge: protocol, PeerJS transport, room/authority session logic, reconnect tokens, ping/RTT (plain ESM, no build step) |
| `packages/features/` | opt-in plugins: `voice`, `controller`, `chat` — games import only what they use |
| `packages/cli/` | `mp check` and friends |
| `games/coin-rally/` | The demo game: 2–8 players collect coins, first to 10 wins the round |
| `scripts/sync-vendor.mjs` | Copies `packages/net` + the PeerJS bundle into each game's `vendor/` (draum serves game folders; bare imports don't reach npm) |
| `spike/` | The phase-0 proof (two tabs, one authority) — kept as reference and regression harness |
| `tests/` | node:test unit tests for the protocol |
| `scripts/e2e.mjs` | Two- and three-tab browser end-to-end run against the demo game |
| `docs/new-game.md` | **Start here to spin a new game off this template** |

## Requires

- Node 20.19+ / 22.12+ and a **draum checkout** (`DRAUM_DIR`, default `../draum`) — the engine, its
  playwright/chromium install, and its tsx. Draum is npm-linked globally on this machine; the e2e
  harness uses the sibling checkout's binaries.
- Internet for the PeerJS cloud broker (signaling only). Game data never touches it.

## Commands

```bash
npm run sync          # refresh each game's vendor/ from packages/net
npm run dev           # sync + draum studio for coin-rally (open a second tab to play as player 2)
npm test              # protocol unit tests
npm run check         # mp check: game header, vendor freshness, protocol version consistency
npm run test:e2e      # headless three-tab run: join, move, collect, chat, respawn, reconnect, ping
npm run test:e2e:voice # two-tab voice gate (synth mics): pair connect, audio flow, PTT, talk relay
npm run test:load     # eight-tab soak at full table size (LOAD_SOAK_MS=600000 = 10-minute acceptance)
npm run vendor-engine # copy the draum runtime into vendor/engine (pinned to the checkout's commit)
npm run build:site    # assemble the static Pages site into dist-site/
```

Playing by hand: `npm run dev`, open the printed URL, type a name, **Create room**, share the code;
a friend opens the same URL, types their name and the code, **Join**. For a quick solo test open a
second browser tab — each tab is one player.

URL params (used by tests, handy for debugging): `?host=CODE&name=X` hosts immediately,
`?join=CODE&name=X&auto=coin` joins with a bot that steers toward coins, `?room=CODE` pre-fills the
join menu — that is the invite-link shape to share once deployed. Voice testing adds `&voice=1`
(auto-enable) and `&talk=1` (force the PTT gate open).

## Deployment (phase 2 — done)

Pushing `main` runs `.github/workflows/pages.yml`: unit tests → `mp check` → `npm run build:site` →
deploy `dist-site/` to GitHub Pages. The site is fully static — vendored engine runtime, the game,
and the bridge — and the room lives in the host player's tab, so no server is involved anywhere.

- **Play from a link:** share `https://<user>.github.io/draum-net/?room=CODE` (or `?join=CODE` to
  auto-join). The host must have their tab open — if they close it, the room ends (PLAN.md D1).
- **Net overrides:** `public/config.json` ships as the site's `config.json` (broker/TURN); edit it on
  the deployed site without rebuilding when peers can't connect directly.
- **Engine updates:** `npm run vendor-engine` re-pins the runtime, commit, push.

The Node-authority mode arrives later (phase 5 options).