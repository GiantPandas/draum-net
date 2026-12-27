# External references — ideas read, decisions recorded

Projects we read for design ideas (not code we took — provenance lives in `docs/THIRD_PARTY.md`).
Each entry: what was read, what we distilled, what we decided, what stays on radar. Entries are
append-only like the board; a radar line is updated in place when a revisit happens.

## PurrNet (purrnet.dev) — evaluated 2026-12-27, author ask

**What it is.** MIT-licensed, free multiplayer networking (no fees, no revenue share, free in
production). Two libraries: **Lion** — the mature one, Unity-only object sync with RPCs and host
migration (793★, since mid-2024) — and **Cheetah** — a deterministic lockstep simulation with
client prediction and rollback, targeting Unity, Godot, Unreal, Three.js and custom engines (C
embed API). Free-in-production services: PurrRelay (relay/transport), PurrVoice (voice chat),
PurrBackend (auth, player data, cloud saves, LiveOps), PurrLobby (matchmaking). **Cheetah-Web**
(`@purrnet/cheetah`) is TypeScript compiled to WebAssembly through a Vite plugin, with
first-party renderers for Three.js / React Three Fiber / Babylon / Pixi / Phaser — the same stack
shape as draum — plus an agent-facing MCP docs server (`purrnet.dev/api/mcp?engine=three-js`).

**Verdict: reference now, spike candidate later, not a replacement for `packages/net`.**

### Distilled deltas (ideas worth keeping, reusable without the code)

1. **Verified vs predicted presentation.** Every effect chooses its confirmation level: fire at
   once (predicted — hit sounds, sparks, muzzle flash) or wait for the authority-verified tick
   ("you win", score banners). Our event-mirroring invariant already requires state-changing
   events to apply on every tab; PurrNet's sharper framing is the presentation-layer rule that
   pairs with it — *juice may fire optimistically; anything a player could act on waits for
   verification*. The defer-guard / fresh-vs-stale split in our prediction work already encodes
   half of this; use the framing when adding prediction-feel work to a game.
2. **Side effects live outside the sim because ticks rerun.** Under rollback a tick can run more
   than once, so sounds/particles inside simulated code replay on every rerun. Our analogs
   (local cosmetics, pooled VFX, particles-as-events) already comply; the framing worth keeping:
   *a rerun is safe only if the world rewinds first and the effect lives outside the world.*
   Relevant only if rollback ever enters scope — it is deliberately out today (blend/snap covers
   the feel gap at our rates).
3. **Topology spectrum, named.** Three shapes: **host** (a player runs the server and plays — our
   friendslop default), **dedicated server** (a machine with no player), and **consensus rooms**
   (no player host at all; a relay service runs the clock and hands everyone the same inputs, so
   a room survives the creator leaving and a bad connection doesn't stall others). Consensus
   costs a service dependency plus project keys/publisher tokens at release. When a game asks
   "what if the host leaves?", the options are: (a) stay host-tab — zero cost, room dies with the
   host (PLAN D1, a documented feature); (b) Node authority — the phase-5 option, still carrying
   the headless-browser question; (c) a third-party consensus/relay service — buys room survival,
   costs the zero-server identity. Name the trade; don't default to (c).
4. **Benchmark methodology worth copying.** Dated runs, pinned library versions, a workload matrix
   (bandwidth per workload type; CPU per object-count × tick-rate), raw numbers plus a live
   report. If we ever benchmark our bridge (the host-upload math already lives in the
   multiplayer-design reference), copy the shape rather than inventing one.

### Decided NOT to adopt (2026-12-27)

- **Consensus rooms / PurrRelay as studio backbone** — trades the zero-server friendslop identity
  for a third-party service dependency; "room dies with host" is a feature, not a bug we are
  waiting to fix.
- **PurrVoice** — redundant: `packages/features/voice/` is in-house (full-mesh WebRTC, room-channel
  signaling, PTT/mute, HRTF range pairs).
- **PurrBackend** — only worth it if a specific game asks for auth/cloud saves/inventory.
- **Lion** — Unity-only; irrelevant to a browser studio.

### Radar (revisit ~2027-02)

Cheetah-Web maturity. At evaluation time it was **nine days old on npm**: first published
2026-12-18, 41 versions in 9 days, 0.53.0, ~9.2k downloads/month; the Cheetah repos carry 2–29★
(Lion's 793★ says nothing about it). Fast-moving, beta-grade, barely proven. If it stabilizes
past 1.0 with web benchmarks, a throwaway spike becomes attractive: a coin arena in Cheetah-Web
vs our 60 Hz bridge (feel + bandwidth), answering whether rounds3d-class games want real
rollback. Frictions to recheck at that point: Node ≥ 24.22.1 required (machine runs 24.20.0),
the WASM + Vite toolchain weight vs the zero-dep `npm run play` loop, and whether their MCP docs
server makes an agent-driven spike cheap enough to justify the toolchain.