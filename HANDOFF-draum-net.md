# Handoff: upstream draum-net work (as of commit d7c38fd, 2026-12-16)

Written by the template session so this clone can catch up. The upstream repo is
`github.com/GiantPandas/draum-net`; this folder shares its history. **Verified at d7c38fd: one
trivial conflict — `package.json` scripts (resolution below; AGENTS.md auto-merges). Everything
else merges clean.**

## How to catch up

```bash
git pull origin main     # conflicts in package.json only; then:
npm run sync             # refresh games/*/vendor from the updated packages/
npm test && npm run check
```

**package.json conflict resolution** — both sides edited `scripts`. Keep ALL of these:
- `"dev"`: keep **yours** (`draum dev games/rounds3d`) — that's this repo's game.
- add upstream's `"test:e2e:voice": "node ../draum/node_modules/tsx/dist/cli.mjs scripts/e2e-voice.mjs"`.
- everything else is identical; don't drop your `test:e2e:rounds`.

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

### 4. New core API — `packages/net/src/{index,transport}.js`
- `hostGame()` returns `peers()` (member id → broker peer id) and `connect(peerId)` (direct data
  connection to a member). `joinGame()` returns `connect(peerId)` too; its `close()` destroys the peer.
- `netConfig()` exposes the active ICE overrides (site `config.json`) for anything building its own
  `RTCPeerConnection` — the voice plugin uses this.

### 5. Voice plugin — `packages/features/voice/` — LANDED AND GREEN (commit c159aaa)
Push-to-talk proximity voice, ready to adopt. Architecture (PLAN.md D7): **native WebRTC audio** —
the browser does Opus/jitter/playout; no codec workers, no packet relay. Signaling rides the
existing room channel: `{t:'voice', to, data}` with the authority stamping `from` (never dial new
PeerJS connections for signaling — inbound conns from a room peer would be accepted as new members).

What you get from `attachVoice(game, opts)`: pair lifecycle on range (hysteresis), PTT `V` / mute `M`
gating at the media layer (`track.enabled`), blur releases PTT, RMS speaking detection with hangover,
HRTF proximity panner fed from snapshot positions, plain-serializable `diag` for harnesses.

**Adoption for rounds3d — copy coin-rally's glue exactly** (`games/coin-rally/scripts/rally_game.js`):
- `_attachVoice()`: implements the game contract (`sendVoice`, `getRoster`, `getMyId`,
  `getPositions`, `onStatus`) + HUD enable button; test params `?voice=1&talk=1`.
- `_onMessage` (authority side): stamp `from: 0` on your own voice sends, and deliver `to === 0`
  straight into `this.voice.handle(id, msg.data)` — the host is member 0 and has no room channel.
- `_onServerMessage` (client side): route `{t:'voice'}` messages into `this.voice.handle(msg.from, msg.data)`.
Gate: `npm run test:e2e:voice` (synthesized mics — headless Chromium has **no getUserMedia at all**;
the harness proves pairing, audio flow and PTT collapse). Note the gate runs against coin-rally,
which this repo kept; your rounds3d adoption is proven by its own e2e tab params.

## Landed after the voice commit (2741591, d7c38fd) — adopt freely

- **Stale-input expiry (core bridge)** — `room.js` stamps `lastInputAt`; `room.freshInput(id,
  maxAgeMs = 250)` returns an input only while fresh. Coin-rally's authority now decelerates a
  stalled tab to rest instead of sliding it forever. Adopt by calling `this.host.room.freshInput(id)`
  wherever you read `lastInput`. The whole abuse-bounds layer is finally unit-tested
  (`tests/room.test.mjs`: dedup, lookahead edge, rate cap, backpressure, expiry).
- **Coin sound pattern** — `game.js` `sounds` takes ZzFX lists; `tree.playSound(name, { at })` on
  authority-triggered events is local-only cosmetics (invariant 5). e2e proves it via a plain
  `diag.sounds` counter. Copy coin-rally's `_playCoin`.
- **Gamepad support** — movement actions take stick-half bindings (`'pad:lx-'` etc., engine
  deadzones built in); zero code change beyond the binding list (coin-rally `game.js`).
- **Docs** — new-game.md has an "Engine extras" section; AGENTS.md gained the hot-reload-during-a-
  live-room sharp edge (restart all tabs when testing flows; role desync is by design).

## Still roadmap upstream (phase 4, itemized in PLAN.md)
Remaining audit findings: event payloads carrying pickup coordinates (+ authority-chosen random
respawn spots — needs coin positions in snapshots), camera pattern notes, physics-in-networked-games
doc note, a starter `draum playtest` lane for game rules, chat (Mavon protections checklist as design
input), reconnect tokens, ping/network HUD. None exist yet — don't wait on them for rounds3d.