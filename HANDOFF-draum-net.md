# Handoff: upstream draum-net work (as of commit 1e1d2d6, 2026-12-16)

> **Status (2026-12-16): catch-up COMPLETE and this document is frozen history.** The merge landed
> (`2b3ba7b` — "studio pivot lands in this clone"); the repos consolidated, and `games/rounds3d`
> now lives in this repo beside `games/coin-rally`. **Future requests and bug reports between the
> two workstreams route through `INTAKE.md` at the repo root** — the board, not handoff docs, not
> roadmap sections, not conversation. Provenance detail stays in `PLUGIN-ROADMAP.md`; tickets carry
> the status. Everything below is kept for the record only.

Written by the template session so this clone can catch up. The upstream repo is
`github.com/GiantPandas/draum-net`; this folder shares its history. **Verified at 66a39a2: two
trivial conflicts — `package.json` scripts and `README.md` (resolutions below). Everything else
auto-merges.** Upstream gates at this commit, all green: 32/32 unit, mp check clean, coin-rally e2e
16/16, voice e2e 9/9, and the phase-4 acceptance — `LOAD_SOAK_MS=600000 npm run test:load` — passed
(10-minute 8-tab soak: 576 pickups decided, roster converged everywhere, zero page errors).

## How to catch up

```bash
git pull origin main     # two conflicts; resolve as below, then:
npm run sync             # refresh games/*/vendor from the updated packages/
npm test && npm run check
```

**package.json conflict resolution** — both sides edited `scripts`. Keep ALL of these:
- `"dev"`: keep **yours** (`draum dev games/rounds3d`) — that's this repo's game.
- add upstream's `"test:e2e:voice"` and `"test:load"` scripts (both borrow `../draum`'s tsx).
- everything else is identical; don't drop your `test:e2e:rounds`.

**README.md conflict resolution** — keep **your** rewrite entirely (it's this repo's identity); then
re-apply three upstream additions to it:
1. layout table: add a row `packages/features/` — "opt-in plugins: `voice`, `controller`, `chat` — games import only what they use".
2. commands block: add `npm run test:e2e:voice # two-tab voice gate (synth mics)` and `npm run test:load # eight-tab soak (LOAD_SOAK_MS=600000 = 10-minute acceptance)`.
3. URL-params paragraph: append "Voice testing adds `&voice=1` (auto-enable) and `&talk=1` (force the PTT gate open)."

## What landed upstream since d7c38fd (adopt in any order)

### 1. Reconnect tokens — core bridge (`packages/net/src/{room,index}.js`)
Disconnected seats are **reserved for 30 s**; the welcome message carries a fresh per-connection
token, `joinGame` saves it in sessionStorage and offers it with the next hello — a refresh reclaims
the **same member id** (e2e-proven: Bob reloads mid-room and comes back as member 1). Two adoption
rules for rounds3d's glue:
- the authority's welcome must carry `token: member.token` — the bridge cannot stamp game-built messages;
- `_onPeerJoin(member, { resumed })` should restore what the game tracks per seat. Coin-rally
  restores score via a departed-seat memory (`leftMembers`, cleared on round reset); position resets
  to spawn — honest for a tab that was gone. Wrong/missing tokens join fresh; never hijack.

### 2. Ping/RTT telemetry — core bridge
Sessions ping once a second automatically; the authority answers pongs inside `room.js`; telemetry
never surfaces as game messages. Clients read `client.rtt()` (ms, null until first pong) — coin-rally
refreshes a HUD readout once per second in `_tickClient`. Free to adopt, zero glue.

### 3. Chat plugin — `packages/features/chat/`
The friendslop protections checklist as a module: `sanitizeChat` (control/zero-width glyphs, length
cap), `AuthorityChat({ broadcast })` with a per-sender token bucket (burst 5, ~50/min sustained,
silent drops) that **stamps the sender** from the routing member id, plus a bounded backlog. Game
glue: route `{t:'chat'}` through `chat.route(id, name, text)`; send `{t:'chatBacklog', messages}`
after each welcome; render via `chatLine()` + textContent only (coin-rally `_renderChat`/`_sendChat`).
Unit-tested; e2e proves relay-to-authority and the join backlog.

### 4. Talk indicators — voice plugin addition
`onSpeaking(speaking)` fires on RMS-gate **edges** only; coin-rally relays them through the authority
like chat (`{t:'talk'}`, stamped, echo suppressed to the speaker) and marks 🎤 in the score list.
Also fixed: plugin callbacks now resolve from the game object when not given in opts — `onStatus`/
`onSpeaking` passed on the game argument were silently dead before (PLAN.md phase-3 bug 4; every
passed callback needs a gate that proves it fired).

### 5. Respawn coordinates + pure rules — audit items 4 and 8
Taken coins return after 5 s at an **authority-chosen spot** (`pickRespawnSpot`: uniform in-field,
≥2.5u clear of live players and other coins), announced as `{t:'event', kind:'respawn', coin, x, z}`;
coin snapshots carry coordinates so late joiners see the current layout. Decision code lives in
`games/coin-rally/scripts/rules.js` — no engine/DOM/net — under `tests/rules.test.mjs`. **Pattern to
copy for rounds3d:** pickups/hits/targeting belong in a pure module with seeded-rng unit tests; the
e2e then proves wiring, not arithmetic.

### 6. Load gate — `npm run test:load`
`scripts/e2e-load.mjs`: authority + 7 staggered bot clients, soaks the full table (default 15 s,
`LOAD_SOAK_MS=600000` for phase 4's 10-minute acceptance) and proves roster convergence, continued
pickup decisions, live RTT everywhere, zero page errors. Borrow it for rounds3d by pointing it at
your game folder, or keep coin-rally's as the shared reference.

## Still before this repo (upstream roadmap, PLAN.md phase 4/5)

Ticket auth for hello (tokens guard seats only — names are unauthenticated claims), protocol
versioning test matrix, tick-cost report inside the load gate, `mp playtest` cross-peer traces,
particles-as-events on authority coordinates (Mavon port that now has its enabler: respawn/coin
coordinates exist). Don't wait on these for rounds3d.

## Earlier features (context — already covered by previous handoff revisions)

Plugin system (`packages/features/`, vendor-synced), controller plugin (`stepBody` — swap your
authority integration to it; gravity 0 for flat arenas; projectiles untouched), authority hardening
(rates/dedup/backpressure/expiry, unit-tested), voice plugin (native WebRTC proximity PTT — copy
coin-rally's `_attachVoice` glue exactly: stamp `from: 0`, deliver `to === 0` into `voice.handle`),
coin sound pattern, gamepad bindings, engine-extras docs. See `docs/new-game.md` upstream for the
current full picture and `PLAN.md` §8 for the gate-found-bug history.