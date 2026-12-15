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
| `packages/net/` | The bridge: protocol, PeerJS transport, room/authority session logic (plain ESM, no build step) |
| `packages/cli/` | `mp check` and friends |
| `games/coin-rally/` | The demo game: 2–8 players collect coins, first to 10 wins the round |
| `scripts/sync-vendor.mjs` | Copies `packages/net` + the PeerJS bundle into each game's `vendor/` (draum serves game folders; bare imports don't reach npm) |
| `spike/` | The phase-0 proof (two tabs, one authority) — kept as reference and regression harness |
| `tests/` | node:test unit tests for the protocol |
| `scripts/e2e.mjs` | Two- and three-tab browser end-to-end run against the demo game |

## Requires

- Node 20.19+ / 22.12+ and a **draum checkout** (`DRAUM_DIR`, default `../draum`) — the engine, its
  playwright/chromium install, and its tsx. Draum is npm-linked globally on this machine; the e2e
  harness uses the sibling checkout's binaries.
- Internet for the PeerJS cloud broker (signaling only). Game data never touches it.

## Commands

```bash
npm run sync        # refresh each game's vendor/ from packages/net
npm run dev         # sync + draum studio for coin-rally (open a second tab to play as player 2)
npm test            # protocol unit tests
npm run check       # mp check: game header, vendor freshness, protocol version consistency
npm run test:e2e    # headless two/three-tab run: join, move, collect, third-peer baseline
```

Playing by hand: `npm run dev`, open the printed URL, type a name, **Create room**, share the code;
a friend opens the same URL, types their name and the code, **Join**. For a quick solo test open a
second browser tab — each tab is one player.

URL params (used by tests, handy for debugging): `?host=CODE&name=X` hosts immediately,
`?join=CODE&name=X&auto=coin` joins with a bot that steers toward coins.

## Deployment shape (phase 2)

The static client + PeerJS broker means GitHub Pages works as-is; see `PLAN.md` §7 for the workflow
and the honest caveats (NAT/TURN, host-tab-closes-room). The Node-authority mode arrives later.