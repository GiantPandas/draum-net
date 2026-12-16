# Handoff: upstream draum-net work (as of commit 97fba6b, 2026-12-16)

Written by the template session so this clone can catch up. The upstream repo is
`github.com/GiantPandas/draum-net`; this folder shares its history. **Verified: merging origin/main
into this branch has zero conflicts (merge-tree dry run at 97fba6b).**

## How to catch up

```bash
git pull origin main     # clean merge; your rounds3d commits stay yours
npm run sync             # refresh games/*/vendor from the updated packages/
npm test && npm run check
```

If this session modified anything under `packages/net` or `scripts/`, expect the merge to be clean
but re-run the gates before building on it.

## What landed upstream (all green: 11/11 unit tests, mp check clean, coin-rally e2e 10/10)

### 1. Plugin system — `packages/features/`
Optional capabilities as opt-in modules; core stays minimal. `npm run sync` copies every feature
folder into each game's `vendor/features/<name>/`; `mp check` verifies byte-freshness. The contract
(games import only what they use) is in `packages/features/README.md`. Import path from a feature:
`../../net/index.js` (resolved inside `vendor/`).

### 2. Controller plugin — `packages/features/controller/`
Friendslop's `motor()` movement model, ported as pure math (`createBody`, `stepBody`, unit-tested):
- exponential approach toward the input target (`approach: 18`/s — no separate accel/friction),
- diagonals normalized (two keys never faster), speed tiers walk/sprint/crouch,
- optional camera-relative input (`yawRelative: true` + `input.yaw`), optional gravity + edge-triggered jump.
Coin Rally adopted it: see `games/coin-rally/scripts/rally_game.js` `_integrate` and the `MOVE`
tuning in `level.js`. **For rounds3d:** swap your authority integration to `stepBody` (gravity 0 for
flat arenas); projectile physics is untouched by this — it only models player locomotion.

### 3. Authority hardening — `packages/net/src/room.js`
Friendslop's abuse checklist, ported: 160 msg/s per-connection rate cap (drops excess, never closes),
input seq dedup + bounded lookahead (+240), backpressure send gate (skips sends when a channel is
>128 KB behind). No game changes needed.

### 4. New core API for paired features — `packages/net/src/{index,transport}.js`
- `hostGame()` now returns `peers()` (member id → broker peer id) and `connect(peerId)` (direct data
  connection to a member — voice pairs ride these).
- `joinGame()` returns `connect(peerId)` too; `close()` now destroys the whole peer.
- `netConfig()` exposes the active ICE overrides (from the site's `config.json`) for anything that
  builds its own `RTCPeerConnection`.

## In flight upstream — do NOT build on this yet

### Voice plugin (`packages/features/voice/`) — code landed, inert
Pair-lifecycle proximity voice over **native WebRTC audio** (decision D7: browser handles Opus/
jitter/HRTF; signaling rides a direct PeerJS data connection between the pair — no server relay).
PTT = `V`, mute = `M`, HRTF panner fed from snapshot positions, plain-serializable diagnostics
(`inBytes` per pair via `getStats`). **Not wired to any game and not e2e-tested yet** — the upstream
session is finishing coin-rally wiring + a fake-mic e2e script next. Watch for that commit before
adopting voice into rounds3d, or wire it yourself against the contract in `packages/features/README.md`
(`attachVoice(game, { connect, getRoster, getMyId, getPositions, pttKey?, range? })`). Note: the
roster plumbing pattern (how a client learns everyone's broker peer ids via welcome/join messages)
will be demonstrated by the coin-rally wiring commit.

## Still roadmap upstream (phase 4+)
Reconnect tokens/slot reservation, binary protocol v2, ping/pong telemetry, chat — all listed in the
upstream `PLAN.md`; none exist yet, so don't wait on them for rounds3d.