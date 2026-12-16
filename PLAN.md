# draum-net — a multiplayer game studio & engine layer

**Status:** plan approved; **Phase 0 spike PASSED (2026-12-15)**, **Phase 1 template + demo game PASSED (2026-12-15)**, **Phase 2 Pages deploy PASSED — live at https://giantpandas.github.io/draum-net/ (2026-12-16)** — see §8. Phases 3+ not built yet.
**Working name:** `draum-net` (rename freely before publishing).

## What this is

Not a template — a **game design studio and engine layer for online multiplayer web games**, built
agent-first: the same plain-JS scene/script authoring, CLI gates and studio hot-reload a solo draum
game gets, plus a friendslop-grade netcode bridge (no accounts, room codes, browser-hosted authority
or one Node process) and an opt-in **plugin library** that rolls improvements from the family of
projects into every game: friendslop-base's controller/voice/netcode patterns, MavonEngine's
declare-once sync and HUD store, RaverRounds3D's interp/vfx/harness rigs. A new game starts from
`draum init`-style scaffolding, imports only the plugins it uses, and is deployable as a static Pages
site the same day. The product promise: **rapid web-based game development that AI agents can drive
end to end** — author, gate, playtest and ship without ever touching server infrastructure.

The relationship to draum (decision D9): **OG draum is treated as frozen — draum-net is its own
thing.** The engine arrives as a build-time snapshot (`npm run vendor-engine` stamps its git HEAD)
and this repo owns the full stack from there: engine-level needs are implemented here — as plugins
where possible, as documented patches or an owned engine fork when the need is truly engine-internal
(§8 phase 5 is this repo's backlog, not an upstream queue).

**The completeness bar is friend-ready distribution, not feature count.** The intended user is a
friend who downloads the folder, has never used git, and makes games by talking to their AI agent.
That shapes what "done" means here:

- **Self-contained**: the engine runtime is vendored and committed (`vendor/engine`, HEAD-stamped —
  CI proves a fresh clone builds the full site with zero installs), plugins vendor into each game via
  `npm run sync`, and the repo has zero npm dependencies. Node.js is the only install a friend ever
  performs.
- **One command to play/make**: `npm run play` builds `dist-site/` and serves it with the bundled
  no-dependency static server (`scripts/serve.mjs`, binds LAN so same-Wi-Fi friends join by IP).
- **A zero-git-vocabulary front door**: `QUICKSTART.md` — install Node, get the folder, run one
  command, open the URL, hand the folder to an agent (`AGENTS.md` + `docs/new-game.md` are the
  agent's manual). Publishing stays a maintainer task (Pages deploys from the same files); friends
  never need to know that exists.
- **Honest caveats documented, not engineered away**: host tab closes → room ends; microphone needs
  localhost/HTTPS; NAT may want TURN via `config.json`.

This is also *why* feature requests arrive from RaverRounds3D: every rig proven in a real game is a
capability a friend's agent should be able to reach on day one, not something they must rediscover.
The roll-in pipeline (D8) is the delivery mechanism for that promise. **Backlog cleared 2026-12-16:**
sounds (`31eff57`), cosmetics (`767201a`), sandbox (`3b1bd2a`) and rig (`c0799af`, GLB copied in —
asset ownership was the only blocker) all landed with gates; the studio also ships as a downloadable
zip (`npm run release`) so "download and make games locally" is one file, not a repo tour.

Decisions already made (2026-12-15):

| Question | Decision |
| --- | --- |
| Backbone | **draum + netcode bridge** (multiplayer is draum's stated roadmap item; the bridge is additive) |
| Must-haves from day one | GitHub Pages join-from-link · proximity voice · agent-first dev workflow · scene/content tooling |
| Client prediction/reconciliation | **Not** a must-have for v1 → snapshots + interpolation first, soft local prediction as an upgrade path (§4.4) |
| Process | Full plan doc before building; phases gated on acceptance criteria |

---

## 1. What each source project gives us — and what it lacks

| Project | Take | Leave behind / gap |
| --- | --- | --- |
| **draum** (`../draum`) | Game authoring: node/scene/script model, signals, groups, seeded determinism, harness (tracked loads, replay, traces), studio, skap assets + shader assets, `check`/`run`/`playtest` CLI discipline | No multiplayer at all — explicitly "Not in v1" (`draum/PLAN.md`). The engine is page-bound: `Engine` creates canvas + `WebGLRenderer` + DOM HUD (`draum/src/engine/engine.ts`), though `renderer` may be `null` and a headless mode exists |
| **friendslop-base** (`../friendslop-base`, MIT) | The whole netcode story: dual-mode deploy with `/healthz` probe, `Channel` abstraction, PeerJS broker + STUN/TURN config, browser-hosted authority, room codes + reconnect tickets, input/snapshot/action protocol with validation, prediction/reconciliation reference, voice pair-lifecycle design, Pages workflow, honest NAT caveats | Not an engine: gameplay and content tooling are hand-rolled; its binary protocol is tuned for 8 players of one specific game |
| **MavonEngine** (`./Core`, `./orb-arena`) | Patterns to port later: `$typeName` entity factories, declare-once synced state via `toJSON()`, scenes-as-validated-JSON + live editor, logic graphs, particles, Vue HUD/store pattern | Its transport is geckos-only and requires an always-on Node process — the exact limitation this template exists to avoid |

MIT note: friendslop code borrowed into this repo keeps its copyright notice; a
`docs/THIRD_PARTY.md` lists everything taken (their pattern).

## 2. Architecture decisions

### D1 — The authority is a *player's running game instance*, not a worker

friendslop runs `createHost()` in a browser **worker** because its host code is pure TS with no DOM.
draum's engine is not: it builds canvas, WebGLRenderer and HUD against `document`/`window`. Running
it in a worker would need engine surgery we don't want in v1.

Instead: the host player's tab runs an ordinary, full draum game **flagged as authority**. It
simulates the real world, validates every action, broadcasts snapshots — and renders its own view
like everyone else. Client tabs run the *same* game code in a non-authority role: they send inputs
and apply snapshots. Authority is a **role, not a different build** — one code path, like friendslop
having the host join itself over loopback channels.

Consequences (accepted, same as friendslop): the room ends when the host's tab closes; there is no
host migration; the host machine runs simulation + rendering (+ later voice relay) and is trusted
with authority. Fine for friends; documented loudly for public games.

### D2 — The bridge lives *outside* draum

`packages/net` in this template repo, depending on draum as a library (npm-linked local checkout,
same convention as draum↔skap). Games opt in through conventions:

- the `game.js` header literal gains an optional `net: { ... }` section — it is "read by tools
  without running it" (`draum/templates/starter/game.js`), so check/playtest tooling can validate
  net config statically;
- a `NetRole` hook in the game's autoload scripts (authority vs client behaviour);
- node types declare synced state once (§4.2).

draum itself stays untouched through phases 0–2. Where hooks prove necessary, keep them minimal and
propose them upstream afterwards — draum's roadmap wants multiplayer anyway. *(Superseded by D9: no
upstream proposal path exists anymore; necessary hooks land as patch-on-vendor or in an owned
engine fork.)*

### D3 — Declare-once sync (the MavonEngine pattern)

Not every node property replicates. A node type declares what syncs, how it encodes, and a
`$typeName`-style key so clients construct the right local instance:

```js
// server-side declaration lives with the node type, once
export const sync = {
  typeName: 'coin',            // client factory key
  fields: ['position', 'collected'],  // what replicates
};
```

Everything else (particles, camera shake, local-only randomness) stays local — draum's seeded runs
already make initial worlds identical across peers, so snapshots only correct drift.

### D4 — Sync tiers: interpolation first, soft prediction as upgrade

- **v0 (phase 0–1):** authority simulates at fixed tick; snapshots at ~20 Hz; clients interpolate
  remote state in a ~100 ms buffer (friendslop's numbers) and hold-last on buffer starvation.
  Local player movement is authoritative-only — honest but slightly laggy. Proves the plumbing.
- **v1 upgrade:** soft local prediction for the *own* player only: apply inputs locally immediately,
  blend/snap toward authority corrections past a threshold. No full replay machinery until a game
  proves it needs friendslop-grade reconciliation.

### D5 — Deployment modes

| Mode | Authority | Infra | Who can join | When |
| --- | --- | --- | --- | --- |
| **pages** (primary) | host player's browser | GitHub Pages static files + public PeerJS broker + STUN (TURN optional via `config.json`) | direct-connectable peers only | phases 0–2 |
| **node** (later) | one Node process | any host (Render/Docker/VPS) | everyone | phase 5+ — needs draum core running in Node (**this repo's work per D9**, no upstream) or Chromium-in-Docker; decided then |

Mode detection copies friendslop: probe `healthz` next to the page; static hosts 404 → p2p mode;
`?net=` forces a mode for testing both against one dev server.

### D6 — Voice staged, not big-bang (superseded at landing by D7)

friendslop's voice is excellent but elaborate (pair-state machine, WebCodecs-vs-WASM Opus probing,
relay priming, HRTF). Staged:

- ~~v1: push-to-talk + mute, Opus packets relayed by the authority over unordered channels~~
- ~~v2: direct WebRTC with relay fallback and upgrade confirmation, then HRTF spatialization~~

**D7 (landed with phase 3): voice is native WebRTC audio from day one.** The relay plan assumed a
star topology through a server socket; draum-net is full-mesh PeerJS, so pairs establish media
directly and the browser does Opus/jitter/playout — no codec workers, no packet relay, far less code
for the same friendslop lifecycle shape. Signaling rides the **existing room channel** (friendslop's
own choice): `{t:'voice', to, data}` with the authority stamping `from` — no new peer connections are
ever needed (a PeerJS inbound conn from the room peer would be accepted by AuthorityRoom as a *new
member* — that collision is what killed direct-dial signaling). PTT gates at the media layer via
`track.enabled`; speaking uses an RMS meter with hangover; proximity is an HRTF panner fed from
snapshot positions. Relay fallback for unusable NATs is **not built** — TURN credentials via the
site's `config.json` are the mitigation (§9 R2). HTTPS is required for microphone access — GitHub
Pages provides it, so this works out of the box.

### D8 — Product scope & the fork question: a studio layer on draum, not a fork (2026-12-16)

> **Superseded in part by D9 (2026-12-16):** D8 assumed a *live* draum upstream to ask first and
> stay current with. The owner froze that assumption — OG draum is treated as abandoned, and
> draum-net is its own thing. D8's facts (snapshot vendoring, bridge outside the engine, roll-in
> pipeline) still hold; its "ask upstream first" ladder does not. See D9.

The scope grew from "multiplayer template" to "**the multiplayer-ready draum studio**": take draum's
agent-first authoring model, make it online-multiplayer capable, and roll in the family's proven
improvements as plugins. That raises the question this decision answers: *is draum-net a fork of
draum?*

**No — and the repo already behaves that way.** Facts on record:

- `scripts/vendor-engine.mjs` copies draum's **built artifacts** (dist chunks, three/rapier/skap
  deps, play page) into `vendor/engine/` and stamps a VERSION file with upstream's git HEAD. That is
  snapshot vendoring — reproducibility without source divergence. Zero engine source files are edited
  anywhere in this repo (the only patch is build-artifact-level: the rapier wasm inlining fix, same
  shape as draum's own three-core patch).
- D2 already put the bridge outside draum; nothing in `packages/net` or any plugin has ever *needed*
  an engine change. The engine asks (§8 phase 5: shadow focus, wheel/stick bindings, stage transform,
  ZzFX scale docs) are ergonomic gaps that help single-player games equally — they belong upstream.
- The agent-centric promise depends on the draum toolchain (CLI `check`/`playtest`, studio, gates'
  playwright/tsx/server borrowing from the sibling checkout) staying current. A fork freezes that; a
  layer keeps it flowing with one `npm run vendor-engine`.

**Policy when an engine change becomes necessary** (ordered, each step only if the previous fails):

1. **Ask upstream** — file it in the draum repo (the phase-5 queue is the filing cabinet). Generic
   wins should land there regardless.
2. **Patch-on-vendor** — a documented, reviewable patch applied by `vendor-engine`/`build-static` to
   the snapshot artifacts (precedent: the rapier wasm fix). Visible in one script, re-appliable on
   every engine update, no merge tax.
3. **Fork** — only if upstream declines *and* the gap blocks a real shipped game *and* patch-on-vendor
   proves unmanageable. A fork means owning merge discipline with a live upstream forever — the most
   expensive ongoing tax this studio can take on, and it would strand every plugin behind a frozen engine.

**Roll-in pipeline** (how family improvements become studio features): proven in a game → lift to
`packages/features/<name>` following the contract in that README (attach shape, plain diag, browser-
safe, clean dispose) → unit-test what is pure, gate what renders → vendor into games with `npm run
sync`. Landed so far: controller, voice, chat, interp, vfx (interp/vfx proven in TWO games —
coin-rally and RaverRounds3D). Still owed by the "complete package" bar: sandbox, cosmetics, sound
normalization helper, rig-avatar (asset ownership is the only blocker — an MIT GLB copied into this
repo clears it).

### D9 — OG draum is frozen; draum-net owns the whole stack (2026-12-16)

Owner directive: **operate as if OG draum is abandoned and draum-net is its own thing.** This
supersedes D8's escalation ladder (ask upstream → patch-on-vendor → fork-only-if-declined). What
changes and what doesn't:

- **Still true:** the runtime is the vendored snapshot (`vendor/engine/`, VERSION-stamped);
  distribution is already self-contained (Pages site + release zip need nothing but Node).
- **Dead:** "engine changes go upstream first", the phase-5 queue as an *upstream filing cabinet*,
  and any planning that assumes draum will change to unblock us. There is no upstream conversation
  to have.
- **The `../draum` and `../threeforge` checkouts are now archives.** **C1 landed 2026-12-16:** the
  engine source moved into `engine/` and the asset tool into `skap/` (both build in-tree), so
  `vendor-engine` snapshots from `engine/dist` and the e2e gates run through the in-tree engine
  (`DRAUM_DIR` defaults to `engine/`). The old sibling checkouts are kept only as provenance.
- **Trigger policy (owner, 2026-12-16): build ahead for the agent option set, not on demand.**
  `docs/BRAINSTORM.md` *is* the option space agents assemble games from, so a bigger proven toolbox
  means better games — features get built proactively to enrich that menu, and the old "schedule it
  only when a game actually needs it" gate is **dropped**. The one discipline that stays: **gate each
  feature against the suite before it ships** (a quality gate, not a demand gate), so the menu never
  grows a broken option. First build-ahead batch: bloom, the REQ-001 coordinate helper, and
  particles-as-events (all plugin-eligible), then the engine-internal shadow-focus and input-binding
  asks (C-1, C-5/6/7) now that `engine/` is ours to edit.
- **How an engine-level change gets made** (the ladder D8 wrote is replaced):
  1. **Plugin/package first** — if the need can be met from game-side code + three's public API,
     ship it as `packages/features/<name>` (precedent: the sounds normalization). REQ-001's
     coordinate helper is this kind — camera projection + canvas rect is pure three math, no engine
     surgery needed.
  2. **Patch-on-vendor** — artifact-level fixes to the snapshot (precedent: the rapier wasm fix).
     One documented script, reviewable, no merge tax — and with no upstream, *no re-application tax
     either*: the snapshot never moves underneath us.
  3. **Own the engine source — DONE (C1, 2026-12-16).** draum's source now lives in `engine/` and
     skap's in `skap/`; both build in-tree (`npm install && npm run build`), `vendor-engine`
     snapshots from `engine/dist`, and the gates run through it. Engine features (shadow focus,
     bloom, binding additions) are now edits to source we own — not upstream asks, and not a future
     decision point. D8's "most expensive ongoing tax" (live-upstream merge discipline) is gone.

## 3. Topology

```
PAGES MODE                                NODE MODE (phase 5)
                                          
 GitHub Pages (static client bundle)       one Node process
        │                                  (client assets + ws + relay)
        ▼                                       │
   host tab ── authority role                    ▼
        │        │                        Node authority
        │  PeerJS cloud broker         (draum core in Node, or
        │   (signaling only: SDP/ICE)    Chromium-in-Docker)
        ▼        ▼                           ▲ │
   client tab  client tab  ...  ◄── WebRTC DataChannels ──► all peers
   (game channels: ordered/reliable; voice channels: unordered)
```

PeerJS broker touches **only** connection establishment — no game data. Room codes are namespaced
peer ids (`draumnet-XXXXXX`), claimed with retry on collision (friendslop `src/net/peer.ts`).
`config.json` served beside the static build can override ICE servers (add TURN) and point at a
self-hosted broker — editable after deploy without a rebuild.

## 4. Protocol sketch (v0, JSON-first)

friendslop went binary immediately; this template starts **JSON for debuggability** (agent-first:
traces must be readable), with a documented path to binary encoding once the shape settles.
Wire format is versioned from day one (`proto: 1` in every envelope); incompatible changes bump it
and update encoders, tests and docs together (friendslop's rule).

| Message | Direction | Contents |
| --- | --- | --- |
| `hello` / `welcome` | client → authority / back | name, ticket; room state: seed, scene id, member list, full baseline snapshot |
| `input` | client → authority | seq u32, acked baseline, action bitfield (move axes, jump, …), yaw/pitch — ~30 Hz, ≤1 step consumed per tick, queue-capped, validated (friendslop's rules: non-finite rejection, duplicate/implausible-seq rejection) |
| `snapshot` | authority → clients | tick, full/delta flag, per-synced-node records (declare-once fields), removed ids; ~20 Hz; baselines every 2 s and on join/resync |
| `action` / `action-result` | both ways | `{request, action, accepted}` deduped by request id — pickup, use, shoot…; **authority validates everything**, never trusts client positions or hit results |
| `event` | authority → clients | broadcast signals with payloads (coin collected, door opened, round won) |
| voice packets | peer ↔ peer (relayed) | 20 ms Opus, unordered channel, sender id overwritten by authority, ticket-authenticated |

Lifecycle: room codes locate rooms; random per-connection tickets (issued over the game channel,
not in URLs) give reconnect continuity; a dead socket stops inputs after 250 ms and frees the slot
(friendslop's numbers). Room ends when the authority stops — clients get a clear "the host left"
state, not a hang.

## 5. Scene & content tooling (must-have)

Mostly **already exists in draum** — the plan is to wire it, not rebuild it:

- scenes as plain JS node trees (`scenes/*.scene.js`), instanced in other scenes;
- studio (`draum dev`): live play with hot reload, pause/step, node inspector, pinned notes;
- skap 3D assets (`*.asset.js`) and shader assets (`*.shader.js`) with graceful failure (magenta
  checker + warning, game continues);
- `draum check` for static validation.

What the template adds:

1. **`mp check`** — validates net config statically from the `game.js` literal + sync declarations:
   every synced field typed and encodable, `$typeName`s unique, protocol version consistent, no
   authority-only code paths leaking into client role. (MavonEngine's validated-scene discipline.)
2. **Studio "open a second player" button** — friendslop has exactly this for solo testing; the
   template opens a second tab joined to a local room so one person can exercise multiplayer.
3. Later ports (phase 4+): Mavon-style scene JSON validation reports, particle burst helpers as
   networked events, HUD/store pattern for scoreboards.

## 6. Agent-first workflow (must-have)

draum's CLI discipline extended to multiplayer — this is the template's signature feature:

- **`mp playtest --players N`** — launches N headless Chromium instances (draum already runs games
  headless via Playwright; deterministic seeds + tracked loads make multi-instance runs repeatable),
  joins them to a local room, drives scripted inputs per peer (`--hold`, `--press` per player), and
  reports signals/traces/screenshots **across peers** in one output block.
- **`mp run --seconds 10`** — headless authority + bot clients, for throughput and tick-cost reports.
- **Bots** — friendslop ships `tools/bots.ts`; the template's bots are draum scripts driving inputs
  through the same harness, so a "playtest" can be 8 synthetic players in CI.
- **Template `AGENTS.md`** — draum's agent-manual style (its `templates/AGENTS.md` is the model),
  with multiplayer invariants stated first: authority is truth; clients send inputs, never positions;
   every action validated server-side; synced state declared once; protocol changes bump the version
   and update encoders/tests/docs.
- **CI gates** — vitest for protocol encode/decode + validation rules; Playwright two-tab e2e
  (join, move, sync, one peer sees another's collection); `mp playtest --players 3` green.

## 7. GitHub Pages deployment (must-have)

Copies friendslop's working setup:

- `npm run build:client` → static bundle only (no server compile);
- `.github/workflows/pages.yml`: checkout → node → `npm ci` → build with `--base=<repo>/` →
  upload-pages-artifact → deploy-pages; Pages source set to **GitHub Actions**;
- mode detection via `healthz` probe (404 on Pages → p2p);
- `public/config.json` for TURN credentials / self-hosted broker, editable post-deploy;
- invite links: `?room=CODE` prefills the join screen; six-character room codes shared by mouth.

Documented caveats (friendslop's honesty, verbatim in spirit): symmetric-NAT/CGNAT/corporate players
can't join p2p rooms without TURN; host tab close ends the room; host sees peers' IPs and holds
authority — "fine for friends, not for public; use the Node deploy for public."

## 8. Phases, with acceptance criteria

### Phase 0 — spike: prove the two risky assumptions (~days)
1. Two headless Chromium tabs run draum games; one flagged authority broadcasts player positions
   over PeerJS cloud broker + STUN; the other renders the remote moving.
2. No draum engine changes needed for "authority role in a normal page" (verify against current
   draum source; if a hook is unavoidable, scope it minimal and note it for upstream).

**Accept:** scripted test passes on this machine; PeerJS cloud broker reachable; write-up of what
the bridge actually had to touch. **Kill criteria:** if draum-as-authority-in-page proves impossible
without engine surgery, revisit D1 (worker + headless-engine fork) before building anything else.

#### Phase 0 results — PASS (2026-12-15, `spike/`)

All 11 checks green (`spike/result.json`, screenshots `spike/shot-authority.png` / `shot-client.png`):

| Proof | Result |
| --- | --- |
| Authority = draum game in a normal page, **zero engine changes** | ✅ everything is game-folder code: `scripts/net.js` module singleton + role branching on `?role=`, PeerJS vendored as a local ESM bundle |
| PeerJS cloud broker reachable from this machine | ✅ room code claimed in ~1 s; data channel open ~1 s after both tabs booted |
| Uplink: client sends inputs, authority receives | ✅ 360 inputs in 12 s (30 Hz as designed) |
| Authority integrates inputs into the guest | ✅ guest moved 3.92 u from spawn; clients send actions, never positions |
| Downlink: snapshots at rate | ✅ 264 snapshots (~20–22 Hz) |
| Client mirrors authority state | ✅ both markers travelled (host 6.00 u, guest 11.43 u in x); client's guest within **0.15 u** of authority truth — one snapshot of lag, so v0 interpolation can be minimal |
| Headless rendering + no page errors | ✅ both tabs render; zero console/pageerror noise beyond WebGL fallback lines |

Findings carried into phase 1:

- **W1 — wire encoding is explicit.** PeerJS raw data channels delivered payloads as *strings*; the
  first run counted messages but type-checks failed until send/decode JSON-encoded explicitly.
  v0 protocol: encode on send, decode on receive, versioned envelopes; binary later (D4/R7).
- **W2 — harness launches Playwright directly.** draum's CLI `Renderer` blocks every request outside
  its own server by design (determinism). A multiplayer harness must launch Chromium with the GL
  flags (`glArgs`) but *without* the blocking proxy/resolver rules, plus anti-throttling flags so a
  backgrounded tab keeps rendering. Documented in `spike/run.mjs`.
- **W3 — rates are real-time headless.** With anti-throttling flags, game time tracks wall clock:
  30 Hz inputs and 20 Hz snapshots held for the whole run. `mp playtest` (phase 4) can rely on this.

#### Phase 1 results — PASS (2026-12-15)

Template built and gated: `packages/net` (protocol/transport/room/index, plain ESM), Coin Rally demo
game, room menu + HUD, `mp check`, node:test unit tests, three-tab e2e (`scripts/e2e.mjs`).
All gates green on this machine: `npm test` 5/5, `npm run check` clean, `npm run test:e2e` 10/10 —
join + welcome baseline, authority-integrated movement (13.65 u), authority-decided pickups mirrored
to clients, third peer resyncing mid-run onto a live room, zero page errors on all three tabs.

Deviations from the plan (all deliberate):

- **node:test instead of vitest** — zero-dependency template; vitest drags esbuild, and this machine
  blocks lifecycle scripts by default. Unit tests cover protocol encode/decode/validation directly.
- **Vendor copy instead of a bundler** — draum serves game folders under `/g/<gen>/` and bare imports
  only resolve through the page import map, so `npm run sync` copies `packages/net` + the PeerJS
  bundle into each game's `vendor/`. No build step anywhere in phase 1.
- **The template has zero npm dependencies today**; harnesses run through the sibling draum checkout
  (`DRAUM_DIR`, default `../draum`) for its server, playwright and tsx. CI workflow deferred to
  phase 4, when the draum dependency story is settled (private checkout vs published engine).
- **The demo game pre-places player slots** (8 hidden actors) instead of runtime spawn/despawn:
  rooms are bounded by the scene, which keeps sync declarations trivial. Dynamic slots later if a
  game needs them.

Bugs found and fixed by the gates (kept here so they are not re-found):

- `[hidden]` loses to author `display` rules — the menu stayed visible over a joined game until
  ui.html gained `[hidden] { display: none !important; }`.
- PeerJS `peer.connections` is a keyed object, not an array; iterating it with `for...of` threw and
  silently killed joins. Dial now closes stale sibling connections on success (part of O1 below).

Observation **O1** (phase 4 work): the authority's member count briefly shows one extra member under
retry dialing — suspected late-opening stale attempt connection. Gameplay invariants held throughout
(authority truth, mirrors consistent), and dial now closes siblings on success; reconnect tickets +
connection dedup land with phase 4 hardening.

### Phase 1 — template skeleton + first playable game
Repo layout below; `packages/net` (channels, peer broker adapter, rooms, protocol v0 JSON, tickets);
starter game ("Coin Rally": draum starter reshaped — 2–8 players collect coins, scoreboard HUD,
round winner event — rules ported conceptually from orb-arena); room UI (create/join/code/invite);
`mp check`; AGENTS.md; vitest + Playwright two-tab e2e.

**Accept:** `npm run dev` → two local tabs see each other move and collect coins; CI green; a third
peer joins mid-game via `welcome` baseline.

### Phase 2 — GitHub Pages: join from a link
pages.yml workflow, config.json, mode detection, invite links, deployment doc with the caveats table.

**Accept:** push `main` → live `https://<user>.github.io/<repo>/`; two people on **different home
networks** join and play (or hit the documented TURN fallback path, verified with free Metered.ca
creds at least once).

#### Phase 2 build results — PASSED, live (2026-12-16)

Repo public at `github.com/GiantPandas/draum-net`; Pages deploys via Actions from `main`. First run
green; **the three-tab e2e passes against the live site (10/10)** — join-from-link proven end to end.
Remaining acceptance leg ("two people on different home networks") needs real machines and friends;
the TURN path stays documented in `public/config.json` for when NAT bites.

- The draum runtime is **vendored** (`scripts/vendor-engine.mjs` → `vendor/engine/`, pinned to the
  checkout's commit): it mirrors the server's `/lib` URL space (engine chunks, three, rapier + its
  wasm as a file per the server's patch, skap, zzfx) by walking import-map targets and module
  imports. CI therefore needs **no draum checkout and no npm install** — zero dependencies holds.
- `scripts/build-static.mjs` freezes the game-file manifest into a generated boot page (relative
  import map, `source` object with `import/text/url`), producing a fully static `dist-site/`
  (~6.6 MB). **The three-tab e2e passes against the static site** (`E2E_BASE=...`, 10/10) — the
  exact artifact Pages will serve.
- `public/config.json` ships as the site's optional net config (broker/TURN overrides, editable
  post-deploy); the game fetches it and falls back to PeerJS defaults when absent.
- Invite links: `?room=CODE` pre-fills the join menu; `?join=CODE` auto-joins.
- Deviations: e2e stays a local gate (needs the sibling draum checkout for playwright); CI runs only
  unit tests + `mp check` + site build. The "different home networks" acceptance leg and the TURN
  verification need two real machines — deferred to the first live push smoke test.

### Phase 3 — proximity voice

~~v1: PTT + mute, Opus relayed by authority over unordered channels, ticket auth, mic gating.~~
Superseded by D7: native WebRTC pair audio, room-channel signaling, PTT gate, HRTF proximity —
landed as the opt-in `voice` plugin (`packages/features/voice/`).

**Accept:** two tabs on different machines hear each other spatially; relay fallback proven by
forcing one peer relayed; diagnostics show pair state.

#### Phase 3 results — voice plugin PASS locally (2026-12-16)

`npm run test:e2e:voice`: two headless tabs, synthesized mics (oscillator → MediaStream — the
headless shell has **no** getUserMedia at all, fake-device flags are useless; see the machine's
AGENT_FRUSTRATIONS.md). 6/6 green: mic captured on both, WebRTC pair connected both sides, audio
flowed B→A (+10.2 KB in 2.5 s), PTT gate collapsed transmission (375 B muted vs 10.2 KB talking —
absolute thresholds are flaky here: `track.enabled=false` leaves ~4% Opus silence residue and
getStats lags up to 500 ms, so the gate is proven by proportional collapse), no page errors.
Main e2e stayed 10/10 with the wiring in place (voice inert without `?voice=1`).

Gate-found bugs, recorded so they are never re-found:

1. **Signaling must never be dropped on arrival order.** An offer that arrives before the receiver's
   first pair tick found no pair record and was silently dropped → pairs hung at `"new"` forever
   (no re-send existed). Fix: early signals queue per peer id (bounded, 16) and flush when the pair
   is built; the queue is cleared on drop so stale SDP can't leak into a recreated pair.
2. **The authority's own messages need stamping too.** Clients route voice by `msg.from`; the
   authority's direct `sendTo` initially omitted it, and its self-addressed traffic (`to: 0`) has no
   room-channel path at all — both fixed in the game glue (stamp `from: 0`; deliver `to === 0`
   straight into `voice.handle`). The plugin itself stays game-agnostic; every game must replicate
   this glue (documented in its header).
3. **Headless media capture doesn't exist** — synthesize the mic (init-script getUserMedia
   replacement), don't fight the flags.
4. **Plugin callbacks passed on the game object were silently dead.** `Voice` read `onStatus`/
   `onSpeaking` from *opts* while the documented contract (and coin-rally) pass them on the *game*
   argument — so the voice-status HUD never updated and nothing complained (static placeholder text
   masked it). Found only because the talk-relay gate asserted a flag that required the callback.
   Fix: constructor falls back to `game.onStatus`/`game.onSpeaking`; the voice gate now asserts the
   status string reaches the game. Lesson: every plugin callback the game passes must have a gate
   that proves it fired — no assertion, no proof.

Not yet proven (honest scope): different-machine pairs, TURN-mediated NATs, 8-player mesh load.
The e2e runs on one machine; cross-machine verification happens when a real game plays over the
live Pages deploy.

### Phase 4 — hardening + tooling polish

Landed 2026-12-16: **reconnect tokens** (seat reservation + welcome token, session storage keeps a
refresh in the same seat; score continuity is game-side), **ping/RTT telemetry** (bridge-owned
ping/pong, `client.rtt()`, HUD readout), **chat plugin** (sanitize, per-sender token bucket,
authority-stamped relay, bounded backlog), **coin respawn coordinates** (audit 4), **pure rules
module + unit lane** (audit 8, substituted for a draum-playtest fixture — plain-node tests beat
browser fixtures for decision code), **ping HUD** (audit 10), **talk-indicator relay**, and the
**8-tab load gate** (`npm run test:load`; default 15 s soak, `LOAD_SOAK_MS` for the 10-minute
acceptance).

Remaining: ticket auth for hello (tokens guard seats only — names are still unauthenticated claims);
protocol versioning test matrix; tick-cost report inside the load gate; cross-peer traces in
`mp playtest`; Mavon-pattern ports that earn their place (particles-as-events on the respawn
coordinates, HUD store). The 10-minute soak acceptance **passed** (576 pickups, no errors, 8 tabs).

#### Lifted from RaverRounds3D's PLUGIN-ROADMAP.md (2026-12-16)

The game's extraction roadmap arrived with proven rigs and a bug catalog; four items landed upstream
in the order it recommended:

- **`interp` plugin** (its B-1, "strongest candidate") — `InterpBuffer` renders between received
  snapshots at 0.08 s delay; clock injected so the math is unit-tested without a browser (×8 tests);
  coin-rally's PlayerActor adopted it (chase demoted to warm-up fallback). The e2e asserts the
  buffer fills on a client tab.
- **`vfx` plugin** (its A-2) — pooled sparks/rings/numbers with drop-don't-grow discipline and a
  `diag.exhausted` counter; scene-preplaced like rounds3d mounts it; coin pickups now burst at the
  authority's spot — closing the "particles-as-events" audit item via the respawn coordinates.
- **Shared e2e lib** (its B-2) — `scripts/e2e-lib.mjs`; all three gates refactored onto it, ~50 lines
  of duplicated scaffolding gone per gate, all green after the refactor.
- **Docs batch** (its B-3, B-4, A-6 + catalog rows) — additive-wire-field policy in AGENTS.md
  invariant 6; sound-normalization + canvas-rect HUD mapping notes; letterbox and chase-jitter sharp
  edges; engine asks (shadow focus, bloom, audio master scale, stage-transform helper) recorded
  below as phase-5 upstream candidates for the draum repo.

Bug classes rounds3d paid for, adopted into the catalog so they are not re-found here:
unconsumed one-shot flags (consume where they fire), high-water diag masks that pass gates during
the wrong phase (count only inside the phase under test — coin-rally's counters follow this), and
index-keyed pooled views warping on reorder (key pooled visuals by id, snap-on-assign). Material-array
invisibility (`mesh.material = [m]` without geometry groups silently deletes the mesh) lives in the
draum-authoring domain; noted here because every scene author will meet it.

**Accept:** ~~8-bot soak run stable for 10 minutes~~ — **met 2026-12-16**: `LOAD_SOAK_MS=600000
npm run test:load` passed at full table size (576 pickups decided, roster converged on every tab,
RTT alive everywhere, zero page errors). Remaining: `mp playtest` output readable enough for an agent
to debug a gameplay bug without a browser.

#### Engine/demo audit findings folded in here (2026-12-16)

Audit of `draum` + `MavonEngine/orb-arena` against this template produced these additions, ordered
by value (all invariant-clean unless noted):

1. **Stale-input expiry (core bridge)** — a stalled tab keeps its last input forever and slides on
   (friendslop zeroes movement after 250 ms; orb-arena re-sends held input every 200 ms + server
   timeout). Authority-side zeroing belongs in the bridge/glue, not a plugin.
2. **Sounds (doc note + coin-rally)** — draum ships `tree.playSound(name, {at, volume, pitch})` and
   ZzFX param arrays (`draum/src/engine/audio.ts`, reference: `templates/references/hud-and-sound.md`);
   the template's `sounds = {}` is never exercised or documented. Local-only cosmetics triggered by
   authority events — invariant-safe. Headless runs count sounds in traces, so e2e can assert them.
3. **Gamepad/mouse bindings (doc note)** — draum input bindings accept `pad:a`, stick halves with
   deadzones, `mouse:left`, and `data-action` HUD buttons (`draum/src/engine/input.ts`). Movement
   actions gain pad support with zero code changes; document it in new-game.md.
4. **Event payloads should carry where things happened** — orb-arena collect events include `{x,y,z}`
   so every client can burst particles at the spot. coin-rally coin events currently carry no
   coordinates; adding them (authority-produced, cosmetic-only) feeds the particle-burst port.
5. **Camera patterns (doc note or shared script)** — follow-camera from `draum/templates/starter/`,
   damped orbit rig from orb-arena's PlayerController. Camera is pure client state, never synced.
6. **Physics gameplay doc note** — `CharacterBody3D.moveAndSlide`, `Area3D` triggers, raycasts exist
   in draum; in a networked game only the authority runs them and client overlap results are action
   *requests*. Worth a sharp-edges bullet in new-game.md/AGENTS.md.
7. **Hot-reload sharp edge** — `draum dev` hot-swaps scripts per tab independently; editing files
   during a live room desyncs roles (authority reload reboots the room). Document: restart all tabs
   to test flows. No code fix intended (host migration is explicitly out of scope).
8. **Playtest lane for game rules** — `draum playtest` already works per-game; add one starter
   playtest to coin-rally using its solo bot (`?auto=coin`). Multi-peer playtesting stays `mp playtest`.
9. **Chat design input (later phase)** — Mavon's chat plugin README is a protections checklist worth
   stealing: length+rate limits, control-char stripping, text-only, proximity range, join/leave
   notices, recent history on connect, sender-stamped relay (same stamping rule as voice).
10. **Ping/network-state HUD** — player-visible RTT/pair-state overlay; defer with reconnect tickets.

Explicitly skipped: node deploy mode (contradicts the no-server identity), synced particles/effects
(violates invariant 5 — bursts must be triggered by authority events and stay local), client-side
physics as truth (invariant 2).

Status 2026-12-16: **all ten items landed or substituted** — 1 stale-input expiry (bridge, unit-tested),
2 coin sound + e2e assertion, 3 pad bindings + doc notes, 4 respawn coordinates (authority-chosen
spots, `{kind:'respawn', coin, x, z}` + coin positions in snapshots), 5 camera patterns (doc note),
6 physics-authority edge (AGENTS.md), 7 hot-reload edge (AGENTS.md), 8 pure rules module with a
plain-node unit lane (`tests/rules.test.mjs` — substituted for the draum-playtest fixture because
decision code should not need a browser), 9 chat plugin beyond the checklist (rate buckets, backlog,
sender stamping), 10 ping HUD + talk-indicator relay.

### Phase 5 — options (decide with real games in hand)

Node deploy mode (draum core in Node — **now this repo's work, not upstream's**, per D9 — or
Chromium-in-Docker on Render); soft local prediction (D4 v1); binary protocol if JSON bandwidth
hurts; back-ports from friendslop as games demand. **Engine asks from rounds3d's experience** (their
PLUGIN-ROADMAP §C) — per D9 these are *draum-net backlog items*, triaged through the ladder:
shadow focus/range control for big arenas (camera-derived focus point falls off the island → far half
loses shadows; engine-internal), an optional bloom/post-FX toggle (**plugin-eligible** — a
`kind:'screen'` shader samples `tDiffuse` at offsets, so a cheap single-pass bloom is a shader asset,
not engine surgery), audio docs for
the ZzFX master-scale omission (covered template-side by the `sounds` plugin + lint), and the
stage-transform + world→screen projection helper so HUD *and* e2e-harness code stop hand-rolling
letterbox math (REQ-001 — **plugin-eligible**: camera projection + canvas rect is pure three math,
no engine surgery; build it as `packages/features/<name>` — build-ahead per D9's trigger policy). **From rounds3d's
controller pass (2026-12-16):** C-5 a `wheel:+/-` input binding (today: canvas wheel listener with
passive:false); C-6 raw stick reads / bindable stick-vector action (today: 4 pseudo-actions through
`Input.getVector`); C-7 engine-level DOM-overlay pad navigation tokens (today: digit bindings +
keydown `stopPropagation` guards + URL-param entry). All three workarounds are documented in
docs/new-game.md so template games ship without waiting; the engine-internal ones (C-5/6/7 touch
draum's input module) are **built ahead per D9's trigger policy** and gated against the suite, not
deferred until a game demands them.

## 9. Risks & open questions

| # | Risk / question | Mitigation / decision point |
| --- | --- | --- |
| R1 | PeerJS **cloud** broker reliability/ToS for a template others publish | self-hosted broker supported via `config.json` (friendslop pattern); document both |
| R2 | NAT coverage: p2p mode excludes some players without TURN | documented caveats + free TURN creds path verified in phase 2; Node mode is the real fix later |
| R3 | Host machine runs sim + render (+ voice relay) | fine for 2–8; `mp run` reports tick cost so games can budget |
| R4 | Arbitrary script state doesn't sync — only declared fields do | declare-once discipline + `mp check` enforcement; game design adapts (this is a feature: it forces intent) |
| R5 | draum is pre-1 and moving | bridge depends on draum as a library with an adapter layer; pin versions; phase 0 verifies against current source |
| R6 | Borrowed MIT code attribution | `docs/THIRD_PARTY.md` + retained notices (friendslop's own pattern) |
| R7 | Scope creep toward friendslop's full netcode | staged per D4/D6; v0 JSON + interpolation must ship before any binary/prediction work |
| Q1 | Repo/package name (`draum-net` is a placeholder) | decide before phase 1 publish |
| Q2 | Demo game for the template (Coin Rally proposed) | adjust during phase 1; rules source: orb-arena + draum starter coins |
| Q3 | Voice in p2p mode relays through host — bandwidth on host upload | measure in phase 3; direct-peer upgrade is the fix |

## 10. Proposed repo layout

```
draum-net/
├── PLAN.md                     this document
├── README.md                   quick start: dev, pages deploy, play with friends
├── AGENTS.md                   agent manual: architecture + multiplayer invariants
├── package.json                workspaces
├── packages/
│   ├── net/                    the bridge: channels, peer adapter, rooms, protocol, voice
│   │   ├── src/{channel,peer,loopback,rooms,protocol,tickets,voice}/
│   │   └── test/               vitest: encode/decode, validation, dedup, tickets
│   └── cli/                    mp check · mp run · mp playtest · mp dev (studio hook)
├── games/
│   └── coin-rally/             the template demo game (draum folder: game.js+net, scenes/, scripts/, playtests/)
├── docs/
│   ├── architecture.md         wire format + role contracts (grown from this plan)
│   ├── voice.md                pair lifecycle once phase 3 lands
│   ├── deployment.md           pages/node/TURN recipes + caveats
│   └── THIRD_PARTY.md          MIT attributions (friendslop-derived files)
├── .github/workflows/
│   ├── ci.yml                  typecheck + vitest + playwright two-tab + mp playtest
│   └── pages.yml               static client deploy (friendslop pattern)
└── tests/                      browser e2e: join, move, sync, collect, voice diagnostics
```

## 11. Done means…

A person clones the repo, runs `npm install && npm run dev`, opens two tabs, creates a room, shares
the code — and a friend on another network opens the GitHub Pages URL, joins, and *talks while they
play*, while an AI agent in a terminal runs `mp playtest --players 3` to prove the change they just
made didn't break it. That loop — human plays in studio, agent tests headless, friends join from a
link — is the product.

---
*Next step on approval: Phase 0 spike (two-tab authority proof against current draum + PeerJS cloud).*