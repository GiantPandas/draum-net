# Plugin extraction & engine feature roadmap

> **Filing protocol (updated 2026-12-16, post-monorepo):** this file is now the *provenance
> record* — where a request's full story lives. New requests and bug reports for draum-net route
> through **`INTAKE.md`** at the repo root (append-only ticket board with statuses and a session
> log; `AGENTS.md` documents the protocol). File a ticket there, link this file's section for
> detail. The C-4 extension below was transcribed as **REQ-001** — re-triaged under PLAN.md **D9**
> (OG draum frozen, draum-net owns the stack): it is plugin-eligible, not an engine ask. That is
> what consumption looks like.

> **Upstream dispositions (draum-net template session, 2026-12-16):** A-1 `interp` **landed**
> (`abe1c95`, plugin + 8 unit tests + coin-rally adoption), A-2 `vfx` **landed** (`abe1c95`, lifted
> as-is with `diag.exhausted` + scene mounting like yours), B-2 e2e lib **landed** (`2c57357` — all
> three gates refactored onto `scripts/e2e-lib.mjs`, green), B-3 wire-field policy **documented**
> (AGENTS.md invariant 6, `4a44414`), B-4 sounds **doc note landed** (new-game.md; no helper extracted
> — the 0.3-scaling convention is the fix), A-6 letterbox **doc line landed** (AGENTS.md sharp edge +
> new-game.md), D-table bug classes **folded into PLAN.md's catalog** (`4a44414`), C-items **queued in
> PLAN.md phase 5** as draum-engine asks (that repo is a separate upstream — flag them there). A-3/4/5
> deferred exactly as you suggested: extract when a second caller exists.
>
> **Second pass (draum-net template session, after the wishlist update):** C-5 wheel binding, C-6 raw
> stick reads and C-7 DOM pad navigation are **queued in draum-net's PLAN.md phase 5** as draum-engine
> asks — and your three proven workarounds (4 pseudo-actions through `Input.getVector`, canvas
> `wheel` listener with passive:false, digit bindings + keydown `stopPropagation`) are **documented in
> new-game.md** so template games ship pad-complete input today without waiting on the engine. The
> "proven in two games" note also settles interp/vfx adoption formally.
>
> **Third pass (draum-net template session, 2026-12-16):** the owner redefined completeness as
> "downloadable studio a friend can use without git knowledge" — which **overrode the A-3/4/5
> deferral**: `rig` (`c0799af`, your avatar.js + the MIT GLB copied in, generalized: skins as opts,
> hold-pose opt-in), `cosmetics` (`767201a`, sanitize + locker with injected storage) and `sandbox`
> (`3b1bd2a`, ?sandbox detection + bounded respawn scheduler; dummy semantics stayed yours) all landed
> upstream with gates, and B-4's sound helper landed as the `sounds` plugin (`31eff57`) — exact
> parameter-0 scaling, plus a lint that now gates coin-rally's real table. The deferral list is empty;
> new requests route through draum-net's `INTAKE.md` ticket board (AGENTS.md documents the protocol).

Tracking file for turning what Rounds 3D proved out into **draum-net feature plugins** (so no game
re-invents a wheel or re-squashes a bug) and for the **feature requests** owed to the draum-net and
draum engine devs. Written from `games/rounds3d` after its style/VFX/sandbox pass (Dec 2026).

Upstream contract reminder (`packages/features/README.md`): one folder per feature exporting
`attach<Name>(game, opts) → { diag, dispose }`; browser-safe; no game rules; plain serializable diag;
clean dispose. `npm run sync` vendors features into each game.

Status legend: `[ ]` idea, `[~]` scoped, `[x]` proven in rounds3d and ready to lift, `[!]` bug class
worth recording upstream so the next project doesn't pay for it again.
Landed upstream: see the dispositions block at the top (draum-net `4a44414`).

---

## A. Plugin candidates — `packages/features/<name>`

### 1. `interp` — snapshot interpolation for remote actors · `[~]` high value
- **Today:** `PlayerActor.ibuf` + `INTERP_DELAY` in rounds3d (`scripts/player_actor.js`, `level.js`):
  clients render *between the last two received snapshots*, ~80ms behind, clamped at buffer ends,
  teleports clear the buffer. Pure math, zero rules, browser-safe — a textbook plugin (or even a
  `packages/net` helper, since every game needs it).
- **Plugin shape:** `attachInterp(game, { delay })` → `feed(actorId, {t,x,y,z,yaw})`, `clear(actorId)`,
  `sample(now)` returning the interpolated pose; diag `{ ibufMax }`. The game maps sampled poses onto
  its actors.
- **Why upstream:** this is THE client-smoothness bug (chasing a 20Hz target with an exponential lerp
  pulses velocity on every arrival — "P1 buttery, P2 jittery"). Every draum-net game will hit it;
  rounds3d paid two debugging sessions for it. Exponential chase should not be the default anyone writes.
- **Invariant note:** interpolation only renders *received* states — invariant 2 safe by construction.

### 2. `vfx` — pooled particles, rings and world-space numbers · `[~]` high value
- **Today:** `scripts/vfx.js` (140 additive sprites, 10 shockwave rings, 28 damage-number sprites,
  capped text-canvas cache) + `scripts/bullet_view.js` (kind-tinted tracers). All local cosmetics fed
  by authoritative facts (positions from events/snapshots, HP-drop inference) — exactly the
  "particles-as-events on authority coordinates" idea upstream already lists as planned.
- **Plugin shape:** `attachVfx(game)` → `{ muzzle(x,y,z,dx,dz,color), impact(...), explosion(...),
  burst(...), number(x,y,z,text,color), drip(...), dispose }`; diag `{ poolExhausted }`. No game
  knowledge inside: the game decides *when* (from its authoritative events) and calls the API.
- **Why upstream:** every arena/party game wants juice; the pooling, additive blending, text caching
  and "drop rather than grow" discipline are reusable and bug-free as proven.

### 3. `rig-avatar` — friendslop common-worker rig integration · `[ ]` medium value
- **Today:** `scripts/avatar.js`: GLB template load + skeleton-safe cloning, per-player tint recipe
  (jacket/nose/mouth from one color), driven-bone repose/hinge pattern, jaw babble from voice levels,
  procedural hats, hit-flash + poison tints, and the animation-feel stack (airborne/walk hysteresis,
  eased timeScale, run lean, recoil twitch).
- **Plugin shape:** `attachRig(game, { template })` — heavier lift (asset ownership, three import);
  worth it once a SECOND game uses the rig, then extract with both callers in view.
- **Why upstream:** prevents the material-array-invisibility trap and the clip-thrash class
  (no hysteresis → Idle↔Jump strobe at interpolation boundaries).

### 4. `cosmetics` — sanitized looks + locker economy · `[ ]` medium value
- **Today:** `scripts/cosmetics.js` (catalogue + `sanitizeCosmetics`), the `{t:'cos'}` request with
  authority sanitization, snapshot `cos` field, and the local-storage locker UI pattern (bucks, buy/equip).
- **Plugin shape:** authority half is plugin-shaped (`attachCosmetics(game, { catalogue })` — sanitize,
  stamp, ride snapshots); the HTML locker panel stays a documented ui.html recipe since each game's
  styling differs.
- **Why upstream:** the sanitization discipline (never trust client look claims) is invariant work
  every game should not re-derive.

### 5. `sandbox` — dummy targets & instant-grant dev harness · `[ ]` medium value
- **Today:** the test range in `rounds_game.js` (`_sandboxStart`, respawn timers, card panel wiring):
  solo authority session, pre-placed dummy members on free slots, auto-respawn, no round flow.
- **Plugin shape:** `attachSandbox(game, { slots, respawnT })` → spawns dummy members the game's sim
  treats as ordinary targets; the grant UI is a recipe. Proves playtest tooling that every game needs
  before its first online playtest.

### 6. HUD letterbox mapping — NOT a plugin: an engine/UI helper or doc line · `[~]`
- **Today:** the reticle maps client px → view units through `canvas.getBoundingClientRect()` because
  the engine letterboxes + transform-scales the stage (1280×720 view ≠ client px in any non-16:9 window).
- **Request instead:** see C below — this belongs in the engine (a mapping helper) or as a one-line
  doc addition to the ui traps section, not a feature folder.

---

## B. Feature requests for draum-net dev

1. **`interp` plugin/helper** (A-1) — the strongest candidate; propose it lands in `packages/net` if
   a plugin feels heavy for ~60 lines of pure math.
2. **Shared e2e harness lib** — every game gate re-boots playwright + draum server + diag allowlist +
   synth-mic init (`scripts/e2e-*.mjs` each carry ~80 lines of identical scaffolding). Propose
   `scripts/e2e-lib.mjs` exporting `openTab(url)`, `readDiag(allowlist)`, `watch(page)`. rounds3d's
   gate would shrink by a third.
3. **Additive wire-field policy documented** — rounds3d added render-only fields (`po` on player rows,
   `x/y/z` on `die`, a new `boom` event kind) with NO version bump: old peers ignore unknown fields and
   unknown kinds safely. This deserves one paragraph in AGENTS.md/protocol docs so future games make
   the same call deliberately instead of nervously bumping PROTO_VERSION every cosmetic addition.
4. **Normalized sound preset convention** — the engine's `buildSamples()` skips ZzFX's 0.3 master
   scale, so a naive `[1.4, …]` table clips ("ears don't bleed" report). Propose either a docs note in
   the game.js guide or an exported `normalizedSounds(table, peak)` helper games can apply at boot.
5. **Sandbox/dummy pattern** (A-5) — cheap to extract now that it's proven; big playtest value.

## C. Feature requests for draum engine dev

1. **Shadow focus control for big arenas** — **landed 2026-12-16 as `shadowAutoRange`** (engine, in-tree per C1).
   A flag on `DirectionalLight3D`: the engine measures the scene's shadow-relevant bounds (the visible meshes that
   cast or receive shadows — parked props and non-casting scenery left out) and fits + centres the shadow box on
   them, so the whole play space stays shadowed from any camera angle with no hand-guessed range. rounds3d adopts it
   (replacing its `shadowRange: 50`); gated by its `playtests/shadows.test.js`. The original pain: the box followed
   `cameraPos + forward×12` with default `shadowRange 20`, so an isometric arena camera put the focus point *off the
   island* and the far half lost all shadows (gap swung around with Q/E orbit).
2. **Optional bloom/post-FX toggle** — emissive materials currently read flat; tracer/explosion VFX
   would pop much harder with a cheap bloom pass behind a scene flag. **Re-triaged 2026-12-16
   (build-ahead, D9): plugin-eligible, NOT engine-internal** — the engine's `ScreenEffect` runs a
   `kind:'screen'` shader over the frame and injects `tDiffuse`, so a single-pass bloom (threshold +
   offset blur + additive composite) is a shader asset; only a multi-mip UnrealBloom-style blur would
   need an engine pass. Build as a feature/shader preset, gated.
3. **Audio docs: master-scale omission** — document (or expose) that `play()` gain is the only scale
   applied; ZzFX volume params land raw. One line in the guide prevents a whole clipping session.
4. **HUD coordinate helper** — expose the stage transform (`game.view` ↔ canvas rect mapping) so UI
   code stops hand-rolling letterbox math for reticles/cursor overlays. **Extended 2026-12-16
   (rounds3d note #5):** the same hand-rolled math appears in *harness* code in the inverse
   direction — `__screenOf` (world point → client px via `Vector3.project` +
   `getBoundingClientRect`) lets e2e put the REAL cursor on a world target, proving pitched shots
   hit from height. One engine helper covering both directions (view↔canvas AND world→screen
   through the live camera) would retire the math in UI and gate code alike. **→ filed as REQ-001
   on the INTAKE board, triaged: accepted, queued in PLAN.md phase 5.**
5. **Wheel binding token (2026-12-16, rounds3d zoom)** — the input map knows keys/mouse buttons/pad,
   not the wheel; rounds3d hand-rolls a canvas `wheel` listener (passive:false + preventDefault) for
   camera zoom. A `wheel:+/-` (or axis-threshold) binding would let every game zoom/FOV-scroll without
   DOM listeners competing with the engine's stage scaling.
6. **Raw stick reads / aim-vector action (2026-12-16, controller pass)** — actions are the whole API,
   and a *vector* needs 4 pseudo-actions (`aimleft/aimright/aimup/aimdown` bound to `pad:rx±/ry±`) +
   manual composition in game code. rounds3d shipped this workaround (twin-stick aim rides it through
   `Input.getVector`); the engine's 0.2 deadzone + `(v-0.2)/0.8` curve is genuinely nice. A
   `Input.getStick('rx'|'ry')` read (or bindable `stick:rx` vector action) would spare every game the
   4-binding ritual — that's the wish, not a gap in what ships today.
7. **DOM UI navigation tokens for gamepads (2026-12-16, controller audit)** — the engine owns keyboard/
   mouse/pad input but DOM overlays (menus, dialogs, card drafts) are focus-managed by the browser:
   Tab works, but a pad user has no way in without one. rounds3d's answer is partial (digit picks in the
   draft, `stopPropagation` on settings inputs) — real support wants an engine-level convention: focusable
   overlay elements + pad up/down/confirm bindings the overlay can opt into, or a documented recipe for
   games to drive focus from action edges. Until then pad-only players need URL params (`?host=`,
   `?sandbox=1`) or keyboard help.

## D. `[!]` Bug classes rounds3d paid for — candidates for upstream PLAN.md §8-style entries

| Bug class | One-liner for the catalog |
| --- | --- |
| Unconsumed phase flag | `round_start` set a "snap once" flag nothing cleared → every client snapshot hard-snapped actors at 20Hz for the whole round. Consume one-shot flags where they fire. |
| High-water masks regression | a diag max filled during the lobby passed a gate that should have proven combat behavior — count high-waters only in the phase under test. |
| Index-keyed pooled views | matching pooled visuals by list index warps them map-wide on any reorder; key by id, snap-on-assign, smooth-tracked. |
| Camera-focus shadow drift | engine centers shadow boxes on a camera-derived point; big arenas need explicit range/focus. **Fixed by `shadowAutoRange` (C-1, 2026-12-16)** — fit the box to the scene's shadow-relevant bounds. |
| Material array invisibility | assigning `mesh.material = [m]` without geometry groups silently deletes the mesh (three.js trap). |
| HUD key/pointer traps | engine re-enables pointer events only on buttons/`.interactive`, and preventDefaults action keys — inputs need both fixes or they're click-dead/typing-eaten. |
| Letterbox HUD units | client px ≠ view units under stage scaling; map through the canvas rect. |
| Chasing snapshots | exponential-lerp toward 20Hz targets pulses velocity (the jitter report); interpolate between the last two instead (A-1). |

---

## Suggested order of attack (for whoever picks this up)

**DONE — every item resolved (2026-12-16):** interp `abe1c95` · e2e lib `2c57357` · vfx `abe1c95` ·
docs batch `4a44414`+`e8092d7` · rig/cosmetics/sandbox/sounds `c0799af`/`767201a`/`3b1bd2a`/
`31eff57` (the deferral was overridden by the owner's complete-package bar). New work routes
through `INTAKE.md`, not this list.

1. `interp` (B-1) — smallest code, highest pain prevented; gate alongside with a warp-style assertion.
2. e2e lib (B-2) — pure win, zero risk.
3. `vfx` (A-2) — matches an idea already on the upstream wishlist; lift rounds3d's pool + API shape.
4. Docs batch (B-3, B-4, C-1, C-3, D table) — one PR of paragraphs and catalog lines.
5. `rig-avatar` / `cosmetics` / `sandbox` — extract when a second game asks for them.

> **Adopted in rounds3d (2026-12-16):** merged upstream (`56bac3d`), synced vendor, and swapped both
> local rigs for the plugins — PlayerActor renders through `InterpBuffer` (diag renamed to `interpMax`,
> warm-up chase kept as fallback), scene mounts the vendored `Vfx` (local `scripts/vfx.js` deleted).
> Rounds e2e stayed green through the swap (interpMax=3 during a live round; 45/45 unit incl. their
> interp tests; mp check byte-fresh). The plugins are now proven in TWO games — coin-rally and
> rounds3d — which satisfies the "second caller" bar for future extractions too.