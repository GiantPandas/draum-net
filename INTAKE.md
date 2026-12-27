# INTAKE.md — request & bug ticket board for draum-net

Every session on this machine that wants something from draum-net — a feature, a plugin lift, a bug
report, an engine ask — files it here. This file is the contract; conversation alone does not count
as filed. Tickets are **append-only**: you add at the bottom, and only the STATUS line of any ticket
may be edited afterwards (by anyone, with the new state and a pointer).

## How to file a ticket

1. `git pull --ff-only` first — the board is shared through origin only. A stale clone hides
   tickets filed against it and hands out ids that already exist upstream.
2. Take the next free id: features/plugins/docs/engine-asks use `REQ-`, defects use `BUG-`
   (increment from the highest existing number in this file).
3. Append this template at the bottom, above the Session log:

```md
### REQ-000 | one-line title
- date: YYYY-MM-DD
- from: <which session/repo, e.g. RaverRounds3D game session>
- type: feature | plugin | bug | docs | engine-ask
- detail: what and why; where it is proven (files, commits, gates) if it comes from real work
- repro: <for BUG: exact steps or failing gate — a bug without repro goes back to the filer>
- STATUS: open
```

4. Route by lane at filing time: `plugin` / `engine-ask` tickets and engine/skap/netcode defects
   go to the draum-net session — it triages and lands them. Feature/bug tickets scoped to
   `games/*` (game code, UI, round flow) are owned end-to-end by the filing game session: it
   implements and lands its own game code; the draum-net session may triage or redirect but does
   not land them. One board, two lanes — D9's split (draum-net owns engine+skap; games own game
   code) applied to the queue.

## Status legend (maintainer updates in place)

| STATUS | Meaning |
| --- | --- |
| `open` | filed, not yet looked at |
| `triaged` | accepted/rejected decision made; if rejected, the reason goes here |
| `in-progress` | work started (name the branch/commit once it exists) |
| `landed <commit>` | shipped — and a gate proves it (unit or e2e); the proof names itself here |
| `declined <reason>` | will not do; the reason is part of the record |
| `closed <resolution>` | superseded, duplicate, or resolved without code |

Rules the maintainer plays by: bugs get a reproducing test **before** the fix; every plugin callback
that a game-passed path fires gets a gate assertion ("no assertion, no proof"); nothing lands with a
red gate; `declined` entries are answers, not silences — the filing session reads this board too.

---

## Board

### REQ-001 | Coordinate helper, both directions (C-4 extension)
- date: 2026-12-16
- from: RaverRounds3D session (recorded here by the template session from their PLUGIN-ROADMAP C-4
  extension, commit `502e54b` — their note says engine asks route through the roadmap/PLAN queue
  "per established practice"; the board is that practice now, so it is transcribed)
- type: engine-ask
- detail: rounds3d hand-rolls the same letterbox math in two directions: UI code maps client px →
  view units through `getBoundingClientRect()` (the reticle drift trap), and their harness's
  `__screenOf` projects a world point → client px (camera projection + letterbox rect) so e2e can
  put the REAL cursor on a world target — that is how the pitched-shot-from-a-deck fix got proven
  (note #5: bullet over heads → e2e drives the genuine cursor path, dummy HP drops). One engine
  helper covering view↔canvas AND world→screen through the live camera retires the math in UI and
  gate code alike.
- STATUS: plugin landed `3693042` (`packages/features/coords` — `canvasToView`/`viewToCanvas`/
  `ndcToCanvas`, unit-tested ×4, README row shipped); **consumer adoption landed `cafe9f5`**
  (RaverRounds3D game session, 2026-12-18): rounds3d's pointermove reticle now calls `canvasToView`
  and the e2e `__screenOf` hook calls `ndcToCanvas` — the hand-rolled `VIEW_W/VIEW_H` letterbox math
  is retired, so the ticket's "retires the math in UI and gate code alike" goal is met. Gates: unit
  147/147, `mp check` clean, coords e2e checks green (reticle-under-cursor in a letterboxed window,
  pitched-shot-from-a-deck). Two honest notes: (1) the adoption rode into `cafe9f5` — the OTS
  launch-offset commit — because it sat uncommitted in the same file; that commit's message names
  only the OTS change. (2) The e2e client-prediction check is FLAKY (errMax swings ~2.4↔16 against a
  <3 threshold; red on a clean tree with the machine idle), a pre-existing REQ-010-lane issue
  unrelated to coords — it does not reflect on this adoption.

### BUG-002 | Stale engine/dist after a pull boots a dead page — no doc, no gate catches it
- date: 2026-12-16
- from: RaverRounds3D character-select session (the roster/select-screen build on this clone)
- type: bug
- detail: the server serves the `draum` lib from `engine/dist/lib` (`packageDir('draum')` →
  `engine/dist/lib`, paths.ts), and `engine/dist` is a gitignored build artifact (C1 merge). Nothing
  in AGENTS.md's commands, the e2e boots, or `npm run check` rebuilds it — so a clone whose dist
  predates a pulled engine/src change serves an OLD engine against NEW game files. Pulled `5819933`
  (shadowAutoRange: engine/src nodes.ts change + main.scene.js usage) onto a dist built before that
  commit: the scene died at construction ("DirectionalLight3D has no property shadowAutoRange"),
  the game UI never mounted, and there was NO pageerror — just one console error during scene build,
  so a dead page looks like "the game didn't load" with nothing pointing at the stale bundle. Cost
  two probe-debug cycles (one misdirected at the picker code) before `grep shadowAutoRange
  engine/dist/lib/engine-*.js` vs `engine/src/engine/nodes.ts` found it. Two gaps: (1) no doc says
  "after a pull touching engine/, run the engine build before server/e2e/probe"; (2) no gate detects
  the staleness. Suggested (maintainer's call): a line in AGENTS.md commands + a staleness check —
  e2e boot or `npm run check` could compare the dist stamp/VERSION against engine/src (the vendor
  VERSION stamp machinery already exists for exactly this kind of drift).
- repro: clone draum-net at a commit before `5819933`, build the engine (`cd engine && npm run
  build`), `git pull` to ≥ `5819933`, serve `games/rounds3d` (`startServer` from
  `engine/src/node/server.ts`) and open `/play.html` → scene-build console error, no UI mount, no
  pageerror. Quick static tell: `grep -L shadowAutoRange engine/dist/lib/engine-*.js` while
  `engine/src/engine/nodes.ts` defines it.
- STATUS: landed c23abf9 — `scripts/check-staleness.mjs` (wired into `npm run check`) fails when
  engine/src outruns engine/dist, message carries the rebuild+re-vendor recipe; AGENTS.md commands
  section documents the rule. Proof: `tests/staleness.test.mjs` case "engine/src newer than
  engine/dist fails with the rebuild recipe (BUG-002)".

### BUG-003 | Tracked vendor/engine mirror goes stale independently of engine/dist — static build & Pages serve a dead game while dev e2e stays green
- date: 2026-12-16
- from: RaverRounds3D character-select session (same clone as BUG-002, follow-up after that fix landed)
- type: bug
- detail: BUG-002 covered the dev server's `engine/dist`. This is the *other* runtime copy:
  `build:site` (what `npm run play` and the Pages deploy serve) copies the **tracked**
  `vendor/engine/lib` mirror, re-snapshotted only by `npm run vendor-engine`. After rebuilding
  `engine/dist` with a new engine feature but NOT re-running vendor-engine, the mirror still ships
  the old chunks, so the static site's `DirectionalLight3D` lacks `shadowAutoRange`: the scene build
  dies before `RoundsGame.ready()` wires the menu buttons, and the main menu renders but every
  launch click is dead. The dev-server e2e (`test:e2e:rounds`) stays **green** throughout because it
  boots from `engine/dist`, so the gate that should catch this is blind to the mirror the players
  actually get. Two gaps: (1) no doc says "after rebuilding the engine, re-run vendor-engine before
  build:site/Pages"; (2) no gate compares `vendor/engine` to `engine/dist` — the VERSION stamp
  machinery (added in the C1 merge, "VERSION stamps the monorepo commit") could compare the two lib
  trees / chunk hashes and fail `check` or the static build on drift. Fixed locally by re-running
  `npm run vendor-engine` + `build:site` and committing the mirror (`350d9e5`); verified by serving
  the rebuilt dist-site statically and launching Create/Test-range from the menu.
- repro: rebuild `engine/dist` with any new engine/src feature; do NOT run vendor-engine; run
  `GAME=rounds3d npm run build:site`; serve `dist-site` statically and open play.html → menu shows,
  launch clicks dead, one scene-build console error, no pageerror; meanwhile `npm run test:e2e:rounds`
  (dev server) passes. Quick static tell: `grep -L shadowAutoRange vendor/engine/lib/draum/engine-*.js`
  while `engine/dist/lib/engine-*.js` has it, or diff the two lib chunk sets.
- STATUS: landed c23abf9 — `npm run check` now compares vendor/engine/lib/draum (+ engine-play.html)
  against engine/dist and fails on drift. Design note for future gate authors: comparison is
  EOL-normalized because every clone runs `core.autocrlf=true` with no `.gitattributes` — git
  checks LF-stored content out as CRLF while the untracked engine/dist stays LF, so a byte-compare
  gate false-positives across clones (found live 2026-12-16: 6/8 mirror files "differed" as pure
  line-ending artifacts). Proof: `tests/staleness.test.mjs` (21 cases incl. the CRLF cross-clone
  class); unit 99/99 + mp check green after wiring.

### BUG-004 | Orphan 3-byte noodle.params.json — untracked in the engine clone, referenced by nothing
- date: 2026-12-16
- from: Hermes survey session (portfolio survey + draum-net health pass, 2026-12-16)
- type: bug
- detail: `games/rounds3d/assets/noodle.params.json` exists untracked in the draum-net clone only:
  3 bytes, referenced by no script, scene, playtest or doc (`grep -r noodle.params` is empty), and
  absent from origin/main and from the RaverRounds3D clone (which tracks `noodle.asset.js` +
  `noodle.feedback.md` but no params file). Likely an accidental artifact of the noodle character
  work (`2addc12` era) — the noodle playtest builds from `noodle.asset.js` alone. Either the params
  belong in the repo (commit + reference them) or the file is clutter (delete). Left in place by the
  filing session — it could be someone's WIP.
- repro: `git status --short` in the draum-net clone shows `?? games/rounds3d/assets/noodle.params.json`;
  `git cat-file -e origin/main:games/rounds3d/assets/noodle.params.json` fails; no references in
  `games/rounds3d/**`.
- STATUS: closed 4564456 — resolved without code: the file was 3 bytes (`{}`), referenced by
  nothing, untracked, absent from origin and from the RaverRounds3D clone. Removed from the clone;
  if the noodle work ever wants params, they get committed WITH a reference (the ticket's own
  criterion). No gate needed — there was nothing to break.

### REQ-002 | rounds_game.js (~104 KB) — split candidate, speculative / low priority
- date: 2026-12-16
- from: Hermes survey session (draum-net health pass)
- type: feature
- detail: `games/rounds3d/scripts/rounds_game.js` is ~104 KB — the whole match/round/card-draft/arena
  flow in one file. Nothing is broken; this is a maintainability note from a survey, not a defect
  report. If the game session agrees it pays for itself, candidate seams: round flow, card draft,
  arena glue, HUD wiring. **Speculative — decline guilt-free** if the file works and the game
  session prefers it whole; this ticket exists so the note is on the record, not because action is
  owed.
- STATUS: declined 4564456 — no defect, and the file stayed cohesive through the whole 2026-12-17
  batch (settings, countdown, arena rotation all landed inside it without merge friction). The
  seams stay speculative until the game session actually hits a wall; re-file with the friction
  that motivated it and the split lands against real seams, not guessed ones.

### BUG-005 | Rigged characters drift off their authoritative position — clips carry baked root motion (no play-in-place)
- date: 2026-12-17
- from: RaverRounds3D game session (author playtest report, Hermes 2026-12-17)
- type: bug
- detail: Author: "the animation on every character except for noodle aren't attatched quite right …
  the models run away from where they should be." Confirmed in code: every one of the 84 clips in
  `assets/spacechad.clips.js` carries a `root.position` track — decoded from RAW (Float32; META
  offsets are element indices): `jog_fwd_loop_fit` has **5.09u of root XZ excursion per cycle**,
  `death01_fit` 0.66u; idle/jump/shield clips are zero-excursion (2-key roots). `RiggedAvatar`
  mixes those tracks onto the body while `player_actor.js` moves the slot origin from the
  authoritative sim position — the clip's root-bone translation stacks on top, so the visible body
  skates/runs away from its collision position. Noodle is procedural (`noodle_avatar.js`) and
  unaffected, matching the report exactly. Fix direction: normalize clips to play-in-place at clip
  load (flatten `root.position` to rest; drop non-identity `root.quaternion`/`root.scale` tracks),
  re-tune the jog timeScale ramp so stride matches SPEED 8; unit gate pins every clip's root XZ
  excursion ≈ 0 ("no assertion, no proof").
- repro: start a match on any rigged character (spacechad/Raver/Beefytommy/Coolduck/Kite) and jog:
  the body visibly slides ahead/behind the authoritative position (worst during `jog_fwd_loop_fit`);
  the model separates from its slot-color ID ring. Static proof: decode `spacechad.clips.js` DATA —
  `jog_fwd_loop_fit` root.position XZ excursion 5.086u.
- STATUS: landed d37c59c — play-in-place pass in `clipLib()` via pure `scripts/clip_normalize.js`
  (root.position flattened to first keyframe; constant root.quaternion axis fix preserved with a
  tripwire test); jog ramp now stride-matched (5.449 u/s native). Proof: `tests/clips.test.mjs`
  (6 cases: raw drift anchor, zero excursion ×84 clips, non-root tracks untouched, rate math);
  unit 105/105.

### BUG-006 | Pillars can't be landed on — tops aren't landable (author wants to jump on them)
- date: 2026-12-17
- from: RaverRounds3D game session (author playtest report, Hermes 2026-12-17)
- type: bug
- detail: Author: "the pillars that spawn on the levels don't let me land on them when I want to
  jump on them." The current grammar makes this deliberate — `levels.js` header: "box pillars (side
  solid below h; never walkable on top — vertical movement doesn't resolve them)" — and
  `snapGround` (`level.js`) only considers the island plane + decks while `resolvePillars` pushes
  the player out horizontally whenever `y <= p.h`, so jumping at a pillar top bumps the side and
  drops. The author overrides that design: pillar tops should be landable. Fix direction:
  `snapGround` catches pillar tops with the same one-way-from-above semantics as decks;
  `resolvePillars` keeps sides solid below the top and stops pushing out when standing ON one; and
  every pillar gets a reachable route (pad apex ≈ 4.5u vs pillar h 4.5–5 — heights/approaches need
  tuning so "jump on them" actually works; lands with the REQ-004 level pass). Bullets keep
  bouncing off sides; tops become stand-up cover.
- repro: on any level, jump at a pillar (e.g. The Ring's east pillar): the body is pushed out and
  never lands on top; no input sequence lands a player on a pillar top.
- STATUS: landed 1c92f11 — `snapGround` catches pillar tops with the deck one-way semantics;
  `resolveSolids` keeps sides solid below the top and stops pushing a player standing ON one;
  `pillarNormal` gained a flight-height check (shots over a short pillar pass). Reachability
  tuning (4.5u tops need pad/deck routes, ≤1.7u tops are a plain jump) lands with REQ-004/006.
  Proof: `tests/rounds.test.mjs` "pillar tops catch falls like decks" + "bullets bounce ... only
  when their flight overlaps the box"; unit 109/109.

### BUG-007 | Small platforms (decks) have no wall collision — players walk through them
- date: 2026-12-17
- from: RaverRounds3D game session (author playtest report, Hermes 2026-12-17)
- type: bug
- detail: Author: "the smaller platforms that spawn, don't have collision on thier walls, so I can
  walk through them." Again deliberate today: `level.js` line 86 — decks are "ONE-WAY platforms …
  No side collision, no bullet blocking — cover stays pillars' job". Author override: decks must
  block horizontal movement like walls when the player's body overlaps the box below its top. Fix
  direction: decks become solid boxes for player resolution (min-penetration-axis push-out, same
  helper class as pillars) while top landing stays one-way and bullets keep passing through (the
  author asked about walking, not cover). Stacked stair decks must stay hop-able (tier rise ≤ 0.7u
  vs apex ≈ 1.8u). Unit tests pin: walk-into-deck is blocked, jump-through-from-below still passes,
  fall-onto-top still lands, stair hops still work.
- repro: stand beside any deck (e.g. The Quarry's center mesa, The Ring's east stair) and walk into
  it: the body passes through the platform's side.
- STATUS: landed 1c92f11 — `resolveSolids` (replaces `resolvePillars`) pushes grounded/falling
  players out of pillar AND deck boxes; a rising player passes through the side zone, which keeps
  stair hops and jump-up-throughs alive; standing on a top is never pushed. Bullets still pass
  through decks (cover stays pillars' job — the report was about walking). Proof:
  `tests/rounds.test.mjs` "box sides are solid" + "stair hops survive solid sides"; unit 109/109.

### REQ-003 | Gamepad support in the card-draft overlay (cycle + confirm)
- date: 2026-12-17
- from: RaverRounds3D game session (author playtest report, Hermes 2026-12-17)
- type: feature
- detail: Author: "we can't cycle through the cards we want to choose on controller to pick one."
  The draft overlay (`rounds_game.js` `_showDraft`) supports mouse click + digit keys 1–9 only —
  the code comment already anticipates "the surface a future pad d-pad binds to". Add gamepad
  polling while the overlay is open: left stick / d-pad cycles a visible selection highlight across
  the offers, A (button 0) confirms through the same path as click, no held-repeat spam. Must work
  for the host drafting through the same overlay. Poll `navigator.getGamepads()` on the tick loop
  (or reuse engine Input actions if pad actions exist) — no wire change.
- repro: connect a controller, lose a round so the draft opens: stick/d-pad do nothing; picking a
  card without keyboard/mouse is impossible.
- STATUS: landed 4564456 — the draft overlay polls `navigator.getGamepads()` while it is open:
  left stick / d-pad cycles the gold-ring highlight (wrap-around), A confirms through the SAME
  onclick path a mouse pick uses. The edge semantics (one step per direction crossing with
  hysteresis re-arm, rising-edge confirm — no held-repeat spam) are pure `scripts/draft_pad.js`,
  unit-gated by `tests/draft-pad.test.mjs` (7 cases); the DOM feed is proven by the e2e
  fake-hardware stub (`__testDraft` + `__gpad`: stick moves the highlight, A → "Pick sent").
  Unit 118/118, e2e:rounds 48/48.

### REQ-004 | Bigger, denser arenas — more walls, columns and platforms to hop around on
- date: 2026-12-17
- from: RaverRounds3D game session (author playtest report, Hermes 2026-12-17)
- type: feature
- detail: Author: "the levels generally need to be even bigger with more walls and columns and
  plantforms to hop around on." A ×1.5 scale pass already landed 2026-12-16 (`levels.js`
  ARENA_SCALE) — the author wants another step up in BOTH size and geometry density: more
  pillar/wall cover, more decks/stairs/pads per level, vertical routes that actually connect. This
  pairs with BUG-006/BUG-007 (landable pillar tops + solid deck sides change what good cover and
  routes look like). Grammar constraints still hold: satellite edge-to-edge gap ≤ 4.5u (jump apex
  ≈ 1.8u, airtime ≈ 0.76s), spawn rings clear of pillars, deck heights stay jumpable; the
  `tests/rounds.test.mjs` grammar gates (spawn clearance, pillar-on-island, rim-clip, deck
  jumpability) must pass on the new layouts.
- STATUS: landed 26b2ba8 — ARENA_SCALE 1.5 → 1.7 (~13% linear / ~28% area on top of the original 50%
  bump; gate-safe because every clearance threshold is absolute while distances scale, and heights/jump
  apex/pad launch don't scale so verticality stays reachable). Added cover + hop platforms to all six
  arenas (ring SW pillar + NE platform, crossfire south guard + east platform, a third maze gallery,
  highlands cover + deck, fortress south post + north flank, two quarry hop slabs). Arena-grammar gate
  validates all placements; unit 111/111, check clean, e2e 44/44 (decks/pads still catch+fire at the
  new scale).

### REQ-005 | Arena changes every round + texture variation between levels
- date: 2026-12-17
- from: RaverRounds3D game session (author playtest report, Hermes 2026-12-17)
- type: feature
- detail: Author: "the levels should change every round, and can we get some texture variations
  between the levels." Today the arena is fixed for the whole match: `_applyArena(cfg.level)` runs
  once at match start (`rounds_game.js` ~line 147) and the host picks one arena in the menu. Add a
  host setting (fixed / rotate each round / random, no immediate repeats) — at each `_startIntro`
  the authority picks the next arena and broadcasts it on the existing additive `lv` scalar
  (invariant-6 safe; already degrades). Texture variation: `assets/textures/{grass,rock,stone}.png`
  exist (built by `scripts/make-textures.mjs`); give each level a texture identity (floor / wall /
  pillar materials) so a swap reads instantly. The scene builds every level as a hidden group
  (`main.scene.js`), so per-level material sets ride along with the variant groups.
- STATUS: landed ba045da — rotate-each-round is ON by default (round 1 keeps the host's pick, every
  later round advances to the next arena, never the same twice running), with a "Rotate each round"
  menu toggle + ?rotate=0 to opt out (= the "fixed" mode). `_rotateArena` re-seats everyone on the new
  ring so nobody floats during the intro; the additive `lv` scalar carries the swap to clients (no wire
  change). Sandbox never rotates. Texture variation = per-level `PALETTES` (four #rrggbb filter tints the
  scene multiplies over the baked grass/stone/rock maps; light-stone caps + amber pads stay untinted so
  the landable/launch reads survive). Random-no-repeat ordering is a possible follow-up — sequential
  cycling gives even coverage today. Proven: unit 111/111 (palette-integrity test), e2e 44/44 (arena
  rotated crossfire -> maze).

### REQ-006 | More levels — the roster is six, add a few more
- date: 2026-12-17
- from: RaverRounds3D game session (author playtest report, Hermes 2026-12-17)
- type: feature
- detail: Author: "probably need a few more levels too." `levels.js` ships 6 (ring, crossfire,
  maze, highlands, fortress, quarry); add ~4 new layouts in the same grammar
  (island/sats/pillars/decks/pads/spawns), each named + described for the menu picker. Candidate
  shapes: inner-keep ring, diagonal-lane gauntlet, tower cluster (vertical play — pairs with
  BUG-006's landable tops), highland chain (ring-out risk ladder). Every new level must pass the
  `tests/rounds.test.mjs` grammar gates.
- STATUS: landed 26b2ba8 — four new arenas, roster now 10: **The Spire** (central tower + climbing
  deck ring — vertical play), **The Canyon** (twin walls + central lane platform — lane gauntlet),
  **The Gardens** (six stepping-stone decks — hop-heavy verticality), **The Colosseum** (rim colonnade
  + central mesa — open duels). Each named + described for the picker, with a biome palette + spawn
  ring. The scene builder is data-driven so new levels render with no scene change, and the REQ-005
  rotation + additive `lv` scalar already cycle any id. Arena-grammar gate validates all four; unit
  111/111, e2e 44/44.

### REQ-007 | Card draft time is a host setting
- date: 2026-12-17
- from: RaverRounds3D game session (author playtest report, Hermes 2026-12-17)
- type: feature
- detail: Author: "I'd like to set the amount of time we have to choose a card." `DRAFT_TIME` is a
  20s constant (`level.js`). Host settings already exist for wins (1–10) and offers (1–6):
  ui.html `setWins`/`setOffers` → `cfg` → room broadcast (`rounds_game.js` `_wireMenu`/`readCfg`).
  Add a "Card pick time" input (suggest 5–60s, default 20) on the same path: ui.html input +
  `cfg.draftT` + the draft timer reading it; the HUD's "Card pick: Ns" already mirrors `phaseT`.
- STATUS: landed 4564456 — "Card pick time" input (5–60s, default 20) on the wins/offers path:
  ui.html + `cfg.draftT` + readCfg + localStorage persist; the value rides the additive `dft`
  snapshot scalar (invariant-6 safe, no version bump), clients mirror it clamped; `_startDraft`
  now starts the phase at `cfg.draftT`. Proof: e2e boots the authority with `?draftT=45` —
  `dft 45/45, started at 45s` (diag.draftStartT is the consumption proof, not the config echo).
  Unit 118/118, e2e:rounds 48/48.

### REQ-008 | Epic countdown to start each round
- date: 2026-12-17
- from: RaverRounds3D game session (author playtest report, Hermes 2026-12-17)
- type: feature
- detail: Author: "gimme a neatass epic countdown to start each round." `INTRO_TIME = 3` exists
  with a plain banner ("Round N — get ready") + HUD seconds. Make it an event: big centered
  3 → 2 → 1 → GO with scale/flash animation, a tick sound per number (ZzFX via the sounds plugin —
  check its API), optionally a camera punch on GO. Render-side only: the `intro` event already
  broadcasts the round number and each tab can derive the countdown from its own `phaseT` — no wire
  change.
- STATUS: landed 4564456 — big centered 3→2→1→GO! with a pop animation per number, derived from
  each tab's OWN intro clock (authority `phaseT` / client mirrored `tm`) — zero wire change. Two
  new ZzFX sounds, measured offline via the engine's buildSamples: `count` (dry blip, eff peak
  ~0.14) per number, `go` (rising launch sting, eff peak ~0.21, under the round/win stings) on
  the GO flash; GO fires on the round start that follows an intro (sandbox boots skip it). Proof:
  `diag.countTicks`/`countGo` asserted on both fight tabs — e2e read ticks 11/14, GO 3/3 across
  the three-round run. Unit 118/118, e2e:rounds 48/48. Camera punch on GO: skipped (optional in
  the ticket; DOM+sound carry the beat) — re-file if the author wants the shake.

### REQ-009 | Latency: the 20 Hz/80 ms budget is brutal for an action game
- date: 2026-12-17
- from: RaverRounds3D game session (author mid-session report, Hermes 2026-12-17)
- type: feature
- detail: Author: "there's a built in 80ms lag to compensate for the 20hz netcode. For an action,
  that's f'n brutal dude. Can we work on that man?" — and "How fast can we go? All my homes have
  broadband." The 20 Hz snapshot / 80 ms render-buffer pair was the template's proven budget
  (draum-net-master budget table), but it prices smoothness in lag: on a client tab every remote
  body — and your own — renders 80 ms behind the authority. Part 1 LANDED: `SNAP_HZ` 20→30
  (33 ms arrival step; compact-JSON payload ~1.5–3 KB → ~50–90 KB/s per client) and `INTERP_DELAY`
  0.08→0.05 — the same 1.5-interval jitter tolerance with 30 ms less lag (commit `90dbde5`;
  proof: the relationship test pins delay within 1.2–2.0 intervals + rate floors, so future
  retunes re-validate the pair; e2e bullet warp improved 1.31→0.88 u/hop). Part 2: `INPUT_HZ`
  30→60 — inputs are ~80 B messages (~40 KB/s total across an 8-client room) and halve the input
  quantization, 33→16 ms. Further headroom, in order of value: (a) 60 Hz snapshots at ~2-interval
  (33 ms) buffer — viable when rooms are small (host upload = clients × rate × size; 8×60 Hz ≈
  10–14 Mbps up saturates typical broadband upload) and the connection's jitter is low; (b)
  client-side prediction (REQ-010) — the structural fix that makes rate a non-issue for YOUR own
  actions. Also worth knowing: the authority's display refresh caps the effective snapshot rate
  (snapshots fire on authority frames), and PeerJS connections that fall back to broker relay
  (symmetric NAT) add latency no client-side tuning removes.
- repro: n/a — tuning request from the author's playtest feel; the numbers above are the state
  before/after.
- STATUS: landed 32e1f85 — part 1 `90dbde5` (30 Hz / 50 ms; bullet warp 1.31→0.88 u/hop);
  part 2 `c2feedc` (INPUT_HZ 60 — its "e2e green" was a truncated-grep misread; the block leg
  was deterministically red under it, fixed in part 3); part 3 `32e1f85` (SNAP_HZ 60 / 33 ms
  buffer + hold-window block hook; unit 110/110, check clean, e2e 43/43 with blocks=1).
  Headroom beyond this is scoped in REQ-010 (prediction) — the structural fix.

### REQ-010 | Client-side prediction for the local player — the structural fix for action feel
- date: 2026-12-17
- from: RaverRounds3D game session (author latency report, Hermes 2026-12-17)
- type: feature
- detail: Author asked how fast the netcode can go; tuning (REQ-009) moves everyone's numbers, but
  the real answer for an action game is prediction: YOUR body and YOUR shots render instantly,
  corrected by the authority, and the rates only ever affect remote bodies. v1 explicitly excluded
  this (AGENTS.md: "client-side character movement would be prediction, which v1 excludes"); the
  owner is now asking for it, so it is schedulable work, not a rule break — invariant 1 stays
  intact (the client still never SENDS positions; it only renders a local guess until the next
  snapshot corrects it, which is exactly what invariant 2 describes). Design sketch: (1) the client
  integrates its own actor locally from its own inputs (same movement code the authority runs —
  extract the shared step); (2) the snapshot row gains an additive `is` = last applied input seq
  per player (invariant-6 safe, no version bump); (3) reconciliation: blend the predicted pose
  toward the authoritative one over ~100 ms, snap when the error exceeds a threshold or the state
  is a teleport/respawn; (4) own-shot bullets render locally at fire time (cosmetic), authority
  snapshot corrects — hit decisions stay authority-side; (5) e2e proves it: a client tab's local
  actor moves before the first post-input snapshot lands, and converges to the authority position.
  Scope: `player_actor.js` + a shared movement step + `rounds_game.js` snapshot field + e2e.
- note (2026-12-17, gate run): INPUT_HZ 60 exposed a fold property of the net layer — room.js keeps one
  `lastInput` per member (latest-wins), so inputs arriving faster than the authority's tick get folded.
  Real presses (50 ms+ = 3+ sends) survive a 60 fps authority, but sub-33 ms taps can be lost if the
  authority hitches below the input rate. The e2e block leg now HOLDS its press across sends for this
  reason (the single-pulse harness was deterministic-red at 60 Hz input: blocks=0, twice). Candidate fix
  if the author wants block/jump drop-proof on slow hosts: authority-side edge latch ("any
  block/jump=true since the last processed tick counts as a rising edge") — a semantics change, so it
  gets its own gate, not a piggyback on prediction.
- STATUS: landed `489cdfa` — the structural fix, per the design sketch above. `movement.js`
  extracts the authority's integration verbatim (`stepMovement` — unit-gated against a copy of the
  pre-extraction code over 360 randomized steps, identical state every step); the acting client
  integrates its own body every frame from its own inputs and renders the predicted pose;
  reconciliation per snapshot: blend small errors over ~100 ms, snap > 1.5 u, and DEFER while the
  authority's applied-input seq lags — the new additive `is` snapshot field (last applied input
  seq; no wire bump, invariant 6) is what makes the defer possible. Remote bodies interpolate
  untouched; invariant 1 intact (the client still never sends positions). Sketch item (4) —
  own-shot bullets rendering locally at fire time — is deliberately NOT in this commit (the
  scope line covers movement; local bullets need a dedupe story against the authority's shot
  event); it stays a candidate follow-up. The edge-latch follow-up also stays separate per the
  note above. Gates: unit 147/147, check clean, e2e:rounds 56/56 — prediction live on the client
  tab (steps=726, errMax=1.99 from unpredicted knockback, snap/blend/defer 4/877/2:
  blend-dominant, the staleness guard fired twice).

### BUG-008 | Rigged avatars stay frozen in their death pose at round start on client tabs — "spawns in a death pose and slides around"
- date: 2026-12-17
- from: RaverRounds3D game session (author playtest report, Hermes 2026-12-17)
- type: bug
- detail: Author (playing kite, host BeefyTommy): "At Round start, he spawns in in a death pose and
  slides around instead of walking." Root cause: the authority resets every avatar in `_startRound`
  (`rounds_game.js`), but a CLIENT tab never re-runs that — the client `round_start` handler only
  sets `_respawnSnap` (position snap), and `_applySnapPlayer`'s snap branch called `actor.snapTo()`
  (position) without clearing animation state. A rigged body that died in the previous round keeps
  `_dead=true` + `death01_fit` pinned (`_setState` refuses any state change while `_dead`), so on
  every other screen it holds the death pose while the sim integrates its fresh spawn position —
  death pose + sliding. Noodle has no death state ("leaves at once"), so this is rigged-five only.
- repro: on a client tab, watch a rigged player die in round 1; at round 2 start their avatar is
  still in the death pose on your screen while its position updates (slides) instead of walking.
- STATUS: landed eb589fe — `_applySnapPlayer`'s respawn-snap branch now calls `actor.resetAnim()`
  (clears `_dead`/`_holdUntil`, crossfades to idle) on every `_respawnSnap`/first-sight/re-enter
  snap; noodle is a safe no-op (`resetState?.()`). Gated by a new `diag.roundStartResets` counter
  (client round-start resets) the e2e asserts `> 0` on the client tab — before the fix the path
  didn't exist (0). Unit 111/111; e2e:rounds 45/45 (`roundStartResets=6`).

### BUG-009 | Jumping clips into pillars/walls — rising players pass through solid sides, get shoved out on landing
- date: 2026-12-17
- from: RaverRounds3D game session (author playtest report, Hermes 2026-12-17)
- type: bug
- detail: Author: "jumping lets me clip into walls and colums, when I land I get teleported out."
  `resolveSolids` opened with `if (vy > 0) return [x, z]` for EVERY solid, so a rising jump passed
  straight through pillar sides. That one-way rule only makes sense for a box you can reach the top
  of: a 4.5u pillar top is far out of jump reach (apex ≈ 1.8u), so passing through its side just
  dropped the player inside the box, and the landing push-out then teleported them back out. The
  line-93 grammar comment already said pillar sides are "solid below the top" — the code didn't
  match it. Author override of BUG-007's documented one-way-tops contract for pillars, recorded
  here and in the code.
- repro: jump into any tall pillar or maze wall while rising: the body passes through the side, and
  on landing it is shoved back out (teleport).
- STATUS: landed eb589fe — `resolveSolids` now pushes pillar sides out for EVERY player (rising
  included); decks keep the one-way rising-pass contract so stair hops and jump-up-throughs survive
  (BUG-007's deck assertions + the stair-hop test stay green); tops still catch falls from above via
  `snapGround` (BUG-006). The BUG-007 unit test's pillar section was updated to the override (its
  old assertion enshrined the clip). Unit 111/111; e2e:rounds 45/45.

### REQ-011 | Animation quality pass — run+gun blending, cancel-on-trigger, no more sliding
- date: 2026-12-17
- from: RaverRounds3D game session (author design ask, Hermes 2026-12-17)
- type: req
- detail: Author: "we need to do an animation quality pass, and see if we can do some cool blending
  of running and gun shooting so the legs work like expected, and animations can cancel each other
  when they trigger, so folks aren't sliding around." Current state machine (`rigged_avatar.js`):
  (1) the jog rate only ramps while `_state === 'jog_fwd_loop_fit'`, so any one-shot that interrupts
  locomotion stops the leg cycle entirely — the "legs freeze / slide" mechanism; (2) `playShot` /
  `playReload` are gated to standing-only (`!_walking && !_air && !_dead`), so firing mid-run plays
  no upper-body pose at all; (3) `_setState` is a hard cut (`reset().fadeIn().play()`) — no
  crossfade-out weighting, no additive/upper-lower layering. Goal: legs keep cycling through shots /
  reloads / hits (upper-body layer or additive over the locomotion base), one-shots cancel cleanly
  instead of freezing the body, and the death-pose slide (BUG-008) stays fixed. Library is fixed:
  84 play-in-place-normalized clips (`spacechad.clips.js`), gun rides the `ik_hand_gun` bone every
  clip animates. Scope: `rigged_avatar.js` state machine + mixer layering; a gate that proves a
  moving avatar stays in a locomotion state while a one-shot plays (no leg freeze) and that a
  one-shot cancels without stranding `_holdUntil`.
- STATUS: landed `8afd8e4` — the in-game pass is in: the rigged avatar is a TWO-CHANNEL system.
  The base channel always resolves locomotion (idle/jog with the speed-scaled rate, jump arc,
  shield, death, dance, talking) and keeps playing at weight 1; shoot/reload/hit one-shots ride
  the overlay channel as above-waist-filtered clips with a weight envelope — legs keep cycling
  through them, one-shots cancel on trigger, and the `_holdUntil`-blocks-the-resolver mechanism
  is gone (the envelope owns the lifecycle; expiry self-terminates, nothing strands). playShot/
  playReload un-gated — firing mid-run is the feature now. Pure module `scripts/anim_layers.js`
  (no three import, unit-lane gated): waist-line track filter, blend math w = a/(1−a) verified
  against the vendored PropertyMixer, envelope, channel lifecycle, locomotion-only resolver.
  Gates: unit +11 (filter pinned against the real 84-clip asset; ik_hand_gun survives, every
  lower-body track stripped; envelope shape; channel expiry/cancel; resolver separation), 129/129;
  e2e +1 — pad page boots a rigged body (`char=spacechad`), reseats at island centre, holds
  stick+trigger: base stays `jog_fwd_loop_fit` mid-hold while overlays fire, 3 moving-fire
  overlays landed, freeze tripwire 0. e2e:rounds 49/49, check clean. REQ-012's plugin lift now
  has proven code to lift from.
  Triage history: accepted 2026-12-17 — the ticket's open question ("plugin first or in-game
  first — dev's call") was answered: the in-game version lands FIRST, then lifted into REQ-012.
  Lane note (2026-12-17, game session): the in-game pass is `games/*` work — claimed by the
  RaverRounds3D game session per the lane rule; the REQ-012 plugin lift stays with the
  draum-net session.

### REQ-012 | Animation layering plugin — bone-filtered one-shot overlays on a persistent locomotion base
- date: 2026-12-17
- from: RaverRounds3D game session (Hermes, Discord #raver-rounds-3d)
- type: plugin
- detail: REQ-011 (animation quality pass) surfaced a pattern that is not rounds3d-specific: a
  locomotion base that never freezes, bone-filtered one-shot overlays (run+gun — legs keep cycling
  while shoot/reload poses play on the upper body), cancel-on-trigger, and an additive flinch
  channel for hits. Author: "seems useful for many projects". Design source studied 2026-12-17 in
  the FIRST Wizards_Of_Bass_Mountain (C:\Users\Raver\Documents\OpenCodeProjects\
  Wizards_Of_Bass_Mountain — the origin of the SpaceChad clip library rounds3d uses):
  characters/player/CharacterSkins/hero_anim_tree.tres + PlayerSkin.gd + tools/build_hero_skins.gd.
  Its blend tree does exactly this: (1) locomotion base = velocity-driven Blend2 (Idle<->Run)
  updated every physics frame; Jump/Fall/Dead are transition inputs with a 0.15s crossfade —
  one-shots never replace the base state; (2) blend_aim/blend_stance are Blend2 nodes bone-filtered
  to [Head, spine_02/03, upperarm_l/r, lowerarm_l/r] — "legs keep running underneath"; aiming is a
  continuous 0..1 parameter, not a state; (3) on_shooting/on_melee/on_casting are AnimationNodeOneShot
  filtered to the same upper-body set (+hand_r), fired via request, self-fading at clip end — "either
  can fire without the other knowing" (cancel-on-trigger); (4) on_hit is mix_mode ADDITIVE filtered
  to [Head, spine_03] — a flinch added on top of anything; (5) documented pitfall: an unfiltered
  non-looping clip through the weapon blend "clamps at t = 0 and freezes the entire rig in its first
  frame" — filtering is the shield. Proposed scope (packages/features/anim-layers, name dev's call):
  base/overlay channel split (base always resolves; overlays never block or freeze it);
  filterClip(clip, boneSet) — build-time strip of out-of-set tracks, the web equivalent of Godot's
  AnimationNode bone filters, pure + unit-gated on the scripts/clip_normalize.js +
  tests/clips.test.mjs precedent (BUG-005); one-shot fire/fadeOut envelope with cancel-on-trigger
  re-fade and no _holdUntil-style stranding; additive flinch channel via
  AnimationUtils.makeClipAdditive (present in vendored three 0.187). Weight math verified against
  engine/node_modules/three/src/animation/PropertyMixer.js accumulate/apply: shared tracks blend as
  a weighted average, single-action tracks pass through at cumulative weight 1 — so legs stay pure
  locomotion at any overlay weight, and overlay weight w = a/(1-a) reproduces Godot's filtered
  blend amount a. Plugin-eligible per D9 (pure three + clip math, no engine internals — same
  reasoning as REQ-001's re-triage). First consumer is REQ-011 (rigged_avatar.js: un-gate
  playShot/playReload, kill the leg freeze + _holdUntil stranding); whether the plugin lands first
  or the in-game version lands first and gets lifted later is the dev's call.
- STATUS: landed `1159f74` — the lift, per the settled sequence (REQ-011 in-game first, done
  `8afd8e4`). `packages/features/anim-layers/` owns the proven channel split verbatim: waist-line
  track filter (`isLowerBodyTrack`/`upperBodyTrackList`), `overlayWeight` envelope, cancel-on-
  trigger `OverlayChannel`, pure locomotion base resolver, and the w = a/(1−a) blend math the
  ticket specified against PropertyMixer (peak ≈ 5.67 at a = 0.85). The game module is gone —
  rounds3d's rig imports `../vendor/features/anim-layers/index.js`, `npm run sync` shipped it to
  both games, and tests/anim-layers.test.mjs follows the package (still gated against the real
  clip library). README row added. Gates: 138/138 unit, check clean, e2e:rounds 55/55 — the
  no-leg-freeze gate now rides the vendor import.

### REQ-013 | Ballistic mortar rounds — gravity arcs that land on the reticle, bounce-retarget homing, trajectory hint
- date: 2026-12-17
- from: author (PedanticRaver) via design discussion in Discord #raver-rounds-3d, recorded by the
  RaverRounds3D game session
- type: req
- detail: Author ask: "bullet gravity and an arched flight path so the bullet impacts where the
  reticle was on the ground… definitely mortar style since I can't come up with a good way to
  'aim up' in an ortho view. ROUNDS 2d had this kind of ballistic system. It makes ricochet more
  fun and explosive rounds and rounds that leave an aoe more effective." Three pieces, design
  agreed in-thread before filing:
  1. **Ballistic core** — every aimed shot solves a low-arc launch so the parabola passes through
     the cursor's aim point (note #5's reticle guarantee becomes an invariant, not a pitch hack);
     gravity on `vy` each substep; straight-pitch fallback when the target is out of solve range;
     hip fire (no aim point) flies straight and drops naturally. Arcs ride the existing snapshot
     mirroring — zero wire change. The engine is already arc-aware (pillar height checks, one-way
     decks, 3D parry/capsule collision), so lob-over-cover and bounce physics come free.
  2. **Homing rework (balance)** — Target Bounce loses continuous heat-seeking (author: "homing was
     crazy over powered anyway"). New behavior, author-confirmed: on EACH bounce (any surface) the
     round re-solves a fresh trajectory at the nearest living foe with NO leading — so movers can
     dodge between bounces; no foe in range → the round continues to its original aim point.
  3. **Trajectory hint** — a dotted arc from the muzzle showing the FIRST THIRD of the solved
     flight path (author: "a dotted line stretching a third of the way along the flight path"),
     fading along its length, purely local per tab (each screen hints its own player's aim, like
     the reticle), solved with the current bullet speed so speed cards reshape the hint for free.
  Tuning knobs are constants (bullet gravity, hint fraction); playtest decides the feel.
- scope: games/rounds3d — new `scripts/ballistics.js` (pure solver + path sampler, unit-gated),
  `scripts/traj_hint.js` (Node3D dot pool) + scene node, `rounds_game.js` (_shoot solve, bullet
  gravity, bounce retarget, hint wiring, diag counters), `level.js` (BULLET_GRAV),
  `tests/ballistics.test.mjs`, e2e assertions (arcShots/arcRise/hintDots; the deck-pitch check must
  stay green — aimed shots still hit).
- STATUS: done 2026-12-17 — landed in three commits: core `22f3179` (pure solver + gravity +
  arc gates), homing rework `3684ff5` (bounce-triggered re-target, parry arcs, nerf math),
  hint `caa882b` (dotted first-third arc). Gates: unit 135/135, e2e 53/53 (arcShots/arcRise/
  hintDots), probe-verified (arc tracers + hint dots on screen). Tuning knobs: `BULLET_GRAV`
  (level.js) + hint fraction/dots (traj_hint.js) — playtest decides the feel.

---

### REQ-014 | Third-person over-the-shoulder view toggle — mouse look + static crosshair
- date: 2026-12-17
- from: author (PedanticRaver) via Discord #raver-rounds-3d, recorded by the RaverRounds3D game session
- type: feature
- detail: Author ask: "Can we add a third person mode toggle? Shift camera to over the shoulder and
  enable mouse aim with a static crosshair." Approved ("Those sound good") with one add: "Don't
  forget a controller binding to switch views." Design agreed in-thread before filing:
  1. **Toggle** (KeyC + a free pad face button) flips between the existing angled-overhead rig and an
     over-the-shoulder camera: behind/above the player with a slight right-shoulder offset, smooth
     follow; player yaw follows camera yaw; WASD stays camera-relative (it already rides the camera
     azimuth). Isometric stays the DEFAULT — the toggle is opt-in.
  2. **Mouse look** via pointer lock: X = yaw, Y = pitch (clamped) — true 3D aim, finally giving the
     "aim up" the angled view couldn't express, and pairing with REQ-013's mortar arcs (lob straight
     up at decks/high ground, crosshair on target). ESC unlocks; click re-engages.
  3. **Static crosshair** dead-center; the cursor reticle + OS cursor hide while engaged. Aim = a ray
     from the camera through the crosshair → world hit = the aim point — reuses the existing
     `_aimDir`/deck-hover machinery with NDC (0,0), and the mortar solver already takes any 3D aim
     point, so nothing downstream changes.
  4. **Camera collision**: basic pull-in off pillars/decks (reuse the level solids) so the rig doesn't
     clip into cover — very noticeable up close.
  Zero wire change: the camera is already local-only (the binding table says so explicitly) and aim
  still flows as the same aim-vector + aim-point input — invariant 5 clean. Bots and pad movement are
  untouched (the pad binding only switches views; v1 mouse-look is mouse+keyboard).
- scope: games/rounds3d — `rounds_game.js` (camera-mode branch in `_orbitCamera`, pointer-lock mouse
  look, crosshair + camera-center aim ray, camera pull-in), `game.js` (KeyC + pad bindings),
  `ui.html` (crosshair element), e2e assertions (toggle flag, crosshair renders, camera-center aim
  resolves, an over-the-shoulder shot lands on its crosshair target) + a probe screenshot.
- STATUS: landed — `9eebdc0` (over-the-shoulder camera rig + pointer-lock mouse-look + static centre
  crosshair replacing the cursor reticle + pillar/deck camera pull-in; right-stick steering on pad.
  Isometric stays the DEFAULT; zero wire change, bots/pads untouched. E2e gate 55/55.)

### REQ-015 | Pad aim distance — right-stick magnitude controls range (mortar arcs exposed a fixed 8u)
- date: 2026-12-17
- from: author (PedanticRaver) via Discord #raver-rounds-3d, recorded by the RaverRounds3D game session
- type: feature
- detail: Author ask: "Please figure out a way for a controller player to aim closer and further away,
  atm they have a set range due to the arch." Root cause: stick aim synthesizes its aim point a FIXED
  8u ahead at chest height (`rounds_game.js` id-0 branch + `_tickClient`), and `_padAim` discards the
  stick's analog magnitude (direction only). Pre-REQ-013 flat shots forgave this; now every round
  solves a mortar arc to that 8u point, so a pad player is locked to ~8u — close targets get overshot,
  far ones fall short. Fix: keep the stick ANGLE as the aim direction, map its MAGNITUDE to aim
  distance (light push = close, full push = far, tunable min/max range constants), synthesized at the
  same chest-height plane. Mouse/cursor aim is untouched (it already carries its own world point).
- scope: games/rounds3d — `rounds_game.js` (`_padAim` returns magnitude; the two aimPt synthesis sites
  scale distance by it), range constants in `level.js`, e2e assertion (a deflected stick yields an aim
  point whose distance tracks the deflection).
- STATUS: landed eb5e792 — `_padAim` keeps the stick magnitude; pure `padAimDistance(mag)` maps it
  onto [PAD_AIM_MIN=4, PAD_AIM_MAX=20] (level.js), shared by both synthesis sites; cursor aim
  untouched. Gates: unit 136/136 (new endpoints/midpoint/monotonic/clamp test), check clean,
  e2e:rounds 54/54. Tuning knobs: `PAD_AIM_MIN`/`PAD_AIM_MAX` — playtest decides the feel.

### REQ-016 | Settings menu — adjustable mouse sensitivity (+ persistence), room for future options
- date: 2026-12-18
- from: author (PedanticRaver) via Discord #raver-rounds-3d, recorded by the RaverRounds3D game session
- type: feature
- detail: Author playtest (OTS batch #2): "mouse sens is a little spicy, wouldn't mind a settings menu
  or something to adjust it." OTS mouse-look sensitivity is a hardcoded constant (`OTS_SENS`, now
  0.0016 rad/px — dropped from 0.0024 as a stopgap in f2ac775). A settings menu lets the author and
  friends tune look feel to taste. Proposed design: a small options panel (a key + a lobby/pause entry)
  with a mouse-sensitivity slider that writes into the existing `rounds3d_cfg` localStorage bag (same
  persistence as wins/offers/level/ch) and applies live to OTS look; structured so future options
  (camera distance, FOV) can join. Game UI only — no wire, no engine.
- scope: games/rounds3d — `ui.html` (options panel + slider), `game.js`/`rounds_game.js` (read the cfg
  sens, apply to OTS look), `rounds3d_cfg` persistence; an e2e assertion that a changed sens persists
  and applies.
- STATUS: landed 2026-12-18 (7d525d8) — author greenlit by voice ("continue working through requests
  please"). The menu gains a Look-sensitivity slider (0.4x-2.5x, step 0.1) that writes `cfg.sens` into
  the `rounds3d_cfg` bag and applies live to OTS mouse + stick look (one multiplier across all four
  look-rate sites). Local-only, never broadcast. Probe-verified: slider init, persist, reload re-init,
  and linear look-rate scaling (0.5x/1x/2x -> ratios 0.5/2.0). Gates: unit 138/138, e2e 55/55, check
  clean. v1 is lobby-only (menu slider); an in-game HUD entry for mid-match tuning is the natural follow-up.

### BUG-010 | Closed tabs linger in the room — no liveness timeout; a rejoin stacks a duplicate member
- date: 2026-12-18
- from: RaverRounds3D game session
- type: bug
- detail: The authority's only member-removal path is the WebRTC DataConnection `close` event
  (`packages/net/src/room.js`, `_accept` → `conn.on('close')` → delete member → `onPeerLeave`).
  Tab-close does NOT reliably fire that event — a closed/slept/crashed tab often sends no clean
  goodbye — so `close` can lag indefinitely and the closed player lingers in the roster. Author-
  visible symptom: "when a player closes the window to leave the game they're still in the game."
  The safety nets do not close the gap: the stale-input watchdog (rounds_game.js, >500 ms) only
  WARNS (`[rr-desync]`, never removes), and `freshInput` expiry (250 ms) freezes the avatar without
  removing the member. Compounding: reconnect tokens are per-tab sessionStorage, so a rejoin in a
  new tab is always a NEW member — the duplicate roster entry (ghost + fresh) stacks until the old
  one is finally reaped. The fix shape is already documented in the draum-net-master skill
  (references/multiplayer-design.md §Leave detection): an authority-side liveness timeout reusing
  the EXISTING 1 Hz ping heartbeat — track last-heard-from per member, and after ~5 s of silence
  (≈5 missed pings, generous for lag hitches) treat them as disconnected and remove through the same
  path conn-close uses. Verify against a real tab close; the threshold must survive host frame hitches
  without false kicks. Netcode lane (`packages/net`) — the draum-net session's territory per board rules.
- repro: Host a room (Create room). Have a client join (type the code → Join). The client closes their
  window (or kills the tab). On the host the client is NOT removed from the roster — their avatar may
  freeze (input expiry) but they stay a member indefinitely (WebRTC `close` never fires for a closed
  tab). Have that client rejoin in a NEW tab: a SECOND member is created while the old one lingers →
  duplicate roster entry. No failing gate exists today (the e2e never closes a tab mid-room); a repro
  test would drop a client connection and assert `onPeerLeave` fires / the roster shrinks within the
  liveness window.
- STATUS: landed `43de3db` — authority-side liveness timeout per the fix shape above: every decoded
  message stamps `lastHeardAt`; a 1 Hz sweep reaps members silent past 5 s (~5 missed 1 Hz pings,
  generous for lag hitches) through `_removeMember` — the same departure path conn-close now rides
  (seat reserved 30 s for reclaim, `onPeerLeave` fires once, idempotent so a late goodbye is a
  no-op) — and the half-open zombie channel is best-effort closed so it cannot keep routing. No
  wire change, no protocol bump (invariant 6). Repro tests red-first per board rules. Gates: unit
  150/150 (+3), check clean, e2e 20/20 (new leg: hard-close a client tab mid-room → the authority's
  roster shrinks within the liveness window), e2e:rounds 55/56 — the single red is the pre-existing
  prediction-check flake, A/B-proven on the clean tree (red without these changes too) and filed
  as BUG-011.

### BUG-011 | The e2e:rounds prediction check books authority lag as prediction error — red on a clean tree
- date: 2026-12-18
- from: draum-net session (Hermes), during the BUG-010 landing gate runs
- type: bug
- detail: The `client prediction live + bounded` check (`scripts/e2e-rounds.mjs`: `steps > 0 &&
  errMax < 3 && decisions > 0`) goes red intermittently on a clean tree. First documented in
  REQ-001's status note ("errMax swings ~2.4↔16 against a <3 threshold; red on a clean tree with
  the machine idle"); re-proven with an A/B during the BUG-010 landing (`43de3db`): WITH the
  liveness change → red twice (errMax 15.63 / 13.35, defer 388 / 777); change STASHED (clean HEAD)
  → red again (errMax 15.65, defer 390). All 55 other checks green in every run and membership
  stable throughout — the liveness work is not the trigger. Mechanism (verified in
  `rounds_game.js` `_reconcilePred`): `errMax` updates on EVERY reconciliation BEFORE the defer
  decision — while the authority's applied-input seq (`is`) lags the client's last send, the defer
  guard correctly refuses to correct against stale truth, the client's prediction legitimately runs
  ahead of the lagging authority rows, and the gate books that divergence as prediction error. A
  loaded authority (applying inputs slower than the 60 Hz send rate — headless multi-tab runs)
  flips the check red with zero fidelity loss; the green reference run (the `489cdfa` landing) had
  defer=2, errMax=1.99. The defer count is the tell: reds carry defer=388–777, the green run 2.
- repro: `npm run test:e2e:rounds` on a clean tree — observed 3/3 red on 2026-12-18 (numbers
  above) vs 56/56 green at the REQ-010 landing. Under multi-tab headless load the reds are
  consistent; the check needs the machine to be kind to pass.
- Lane: gate + prediction machinery — REQ-010 lane (the draum-net session landed prediction and
  owns the harness). Fix direction (a design call for the lane owner, not settled here): measure
  errMax only where a correction actually happens (blend/snap), or track defer-window divergence
  as its own counter with its own budget — the gate should prove prediction fidelity, not the
  authority's input-application lag. Secondary investigation: why the authority's applied seq lags
  so far under load (60 Hz inputs vs headless frame rate — the input-fold property's territory).
  Until this lands, `test:e2e:rounds` cannot be trusted as fully green, so it blocks the release
  claim for anything that rides it.
- STATUS: landed `04c9a96` — the measurement split, per the fix direction above: pure
  `predErrBucket` (movement.js, unit-pinned to `PRED_DEFER_GAP` so retuning the defer guard moves
  the split with it) routes divergence to a new report-only `errMaxStale` counter while the
  authority lags; `errMax` now measures prediction against FRESH truth only and keeps the `<3`
  bound. The check additionally asserts `blends > 0` (≥1 fresh-truth correction) so the bound can
  never pass vacuously when the authority never catches up. `reconcileAction` decisions untouched;
  no wire change. Gates: unit 151/151 (+1), check clean, **e2e:rounds 56/56 on three consecutive
  runs** — calm (defer=6, errMax=1.62) and full storms (defer=386/640, errMax=2.4/0.76) with the
  storm divergence landing in errMaxStale (16.2/16.1 ≈ the old check's red values: the split moved
  it, lost nothing). The secondary investigation (why the authority's applied seq lags under load)
  is answered by design, not a defect: the authority samples folded inputs once per frame, so a
  headless tab under multi-tab load applies inputs slower than the 60 Hz send rate — the
  input-fold property; real-machine play keeps the gap at ~2 (the defer=6 calm run).

### BUG-012 | e2e:rounds arena-rotation check reds on probe drift — rotation works, the two probes collide in one round window
- date: 2026-12-18
- from: RaverRounds3D game session (Hermes), absorbing the BUG-010/011 landing (94208e2)
- type: bug
- detail: `arena rotated between rounds` (scripts/e2e-rounds.mjs:539, `lvR1 !== closed.lv`) goes
  red on a clean tree while the GAME's rotation demonstrably works. The check's two probes both
  drift into the SAME round window under fast-round / loaded conditions, and two probes reading
  the same round read the same arena: (1) `lvR1` is captured at the first `phase === 'draft'`
  poll (line 173) — the block leg (up to 30×700 ms) plus the 7 s movement sleep can outlast round
  1 when the fight bots ring themselves out fast (`kills=3` already at capture), so the wait
  misses draft #1 and fires at a later draft; (2) `closed` is captured at the first
  `phase === 'round' && roundN >= 2` (line 184) but the `readDiag` evaluate is queued behind the
  authority tab's defer storm (run 1: defer=772) and lands a round late — both red runs label
  check #15 "loop closed: round 3", i.e. `closed.roundN=3`, not 2. Proof rotation itself is
  healthy: both runs advanced the arena through the pool exactly as REQ-005 specifies — run 1
  exited at roundN=4 on `highlands` (ring→crossfire→maze→highlands), run 2 exited at roundN=3 on
  `maze` (ring→crossfire→maze, match over first-to-3). The check is only green when the probes
  happen to land in different windows — the 56/56×3 runs at the BUG-011 landing were on the lucky
  side of that timing, not evidence against the drift.
- repro: `npm run test:e2e:rounds` on this machine (RaverRounds3D clone, 94208e2 + the OTS
  launch-offset tune): 2/2 red on `arena rotated between rounds (maze → maze)` — run A on the
  pulled tree before any local change, run B after (the offset tune does not touch rotation or
  the arena path; both runs: all other 55 checks green, zero page errors, `closed.roundN=3`,
  `kills=3` at draft capture). Machine/timing-dependent, consistent with the drift mechanism —
  the draum-net session's runs on the same commit were green.
- Lane: harness (`scripts/e2e-rounds.mjs` probe capture — the draum-net session owns the harness
  per BUG-011's note); the check gates rounds3d's REQ-005 rotation, filed here per board rules.
  Fix direction (lane owner's call): capture round 1's arena where it is pinned (round-1 start or
  the `intro` event at n=1) and assert PROGRESSION at deterministic `roundN` transitions instead
  of a pair-inequality of two late reads — or re-capture `lvR1` when the draft wait observes
  `roundN > 1` (drift tell). The check should prove rotation, not probe timing.
- STATUS: landed `c065f1b` — the ticket's primary direction, done in-page: a 10 Hz page-side
  watcher on the authority tab records (phase, roundN, lv) transitions into `window.__rotLog` as
  they happen; pure reductions (`scripts/rot-probe.mjs` — `rotLvAt` first-wins per round, `rotSeq`
  deduped trace, unit-gated ×3 red-first) read each round's arena deterministically, so no
  harness-side probe timing remains in the claim. The reductions absorb the diag tick-order
  artifact (lv stamped synchronously inside `_applyArena`, roundN ticks after — first-wins +
  dedupe can never misattribute) and draft/menu phases by design; an unobserved round reads null
  → the check fails loudly, never vacuously. `closed` still feeds the loop-closed check unchanged.
  Gates: unit 154/154, check clean, rotation check green on 3/3 e2e:rounds runs — two reproducing
  the ticket's drift conditions (closed.roundN=3, where the old check reddened 2/2 on the game
  session's clone); the label carries the full observed trace (ring→crossfire→maze). RUN3's
  overall 55/56 was the prediction bound grazing — an unrelated check with no mechanism to this
  harness-only diff (same code green in RUN1/RUN2); filed as BUG-013 with the 3-run table.

### BUG-013 | The prediction fidelity bound still grazes under defer storms — one errMax conflates legitimate error sources
- date: 2026-12-18
- from: draum-net session (Hermes), during the BUG-012 landing gate runs
- type: bug
- detail: The gated fresh-truth `errMax < 3` bound (BUG-011's split) grazed at 3.33 on a heavy
  defer storm while the same code ran green twice before and after it. 3-run evidence table from
  the BUG-012 landing (e2e:rounds, all on `3fbac96` + the OTS tune): RUN1 defer=1, errMax=2.41,
  staleErrMax=0.35 → green; RUN2 defer=388, errMax=1.86, staleErrMax=13.7 → green; RUN3
  defer=606, errMax=3.33, staleErrMax=19.34 → RED (by 0.33). The correlation with storm intensity
  is NOT monotonic (RUN2 was a storm and clean) — the metric cannot currently DIAGNOSE a graze,
  and that is the defect: one errMax conflates (a) unpredicted knockback spikes (design budget:
  ~2 u legitimate, the biggest known source), (b) fold-loss position divergence — the authority's
  position reflects its folded frame history (latest-wins `lastInput`, sampled once per tick), not
  a re-simulation of every input, so a fresh `is` (gap ≤ PRED_DEFER_GAP) does NOT guarantee
  position agreement after an authority hitch: seq freshness ≠ position freshness — and (c) a true
  runaway, the failure mode the bound exists for. Only (c) should fail the gate; (a)/(b) are
  environment.
- repro: `npm run test:e2e:rounds` under multi-tab headless load; 1 graze observed in 3 runs on
  2026-12-18 (numbers above). Storm intensity varies run to run — characterizing it needs repeated
  runs, which is exactly what a trustworthy acceptance gate should not require.
- Lane: prediction machinery + gate (REQ-010/BUG-011 lane — draum-net session). Fix candidates
  (lane owner's call, after more storm samples): (a) cause-split counters — tag knockback windows
  (hp-drop/hit events) and authority-hitch windows, gate each source its own budget, so a graze
  reads as (a)/(b) instead of a mystery; (b) a storm-aware bound (tolerance scaled by the defer
  fraction — simpler, fudge-prone); (c) keep `<3` and adopt a re-run protocol for grazes (cheapest,
  weakest — a flaky acceptance gate blocks every release claim, see BUG-011's history). Do NOT
  raise the constant blind: failing on runaways is the bound's whole point.
- STATUS: open

### REQ-017 | ActionForge 20-clip animation set + Austrim0 as the seventh playable character
- date: 2026-12-18
- from: author via chat, recorded by the RaverRounds3D game session (Hermes)
- type: feature
- detail: Author supplied an ActionForge "fit_inplace" GLB (20 clips; identical 71-joint skeleton to SpaceChad) and asked to (a) swap the rigged roster's locomotion/idle/jump set to it and (b) add the GLB's mesh as a new playable character, Austrim0. Landed as a merged runtime bank (`rigged_avatar.js` clipLib): SpaceChad's 84 clips stay the base, the AF set aliases over `pistol idle`/`run` and the jump; states the AF set lacks (death/dance/shield/talking/shoot/reload/hit) fall back to SpaceChad. Jump is one baked takeoff→air→landing arc (`pistol jump_fit_2`, 0.8s ≈ the 0.76s JUMP_V/GRAV airtime) replacing the jump_start/loop/land trio, with the separate landing crouch skipped (no double-crouch). Austrim0 is the 6th rigged body — render-only, the additive `ch` snapshot field carries the choice, no wire change. Proven play-in-place: 0.000000u root excursion on all 20 clips (new data-level gate). `animDiag` gains `air`; the e2e moving-fire hold waits grounded on that flag instead of jump-state names. Gates: unit 163/163, e2e:rounds 56/56 (0 tab errors), check clean. NOTE: the committed mesh is a 490K-tri placeholder (author workflow error) — a <20K re-export is coming; drop-in GLB swap + `draum skap import` re-run, no code change. Jog-stride tune (`jogTimeScale` still keys on SpaceChad's native stride) is a follow-up.
- STATUS: landed 607b2c5 — unit 163/163, e2e:rounds 56/56, check clean.

### REQ-018 | Jog-stride retune for the ActionForge run clip — measured mismatch, author design pick
- date: 2026-12-18
- from: RaverRounds3D game session (Hermes), the open follow-up of REQ-017 ("jog-stride tune —
  jogTimeScale still keys on SpaceChad's native stride")
- type: feature
- detail: Measured, not guessed. FK script over the GLB skeleton + clip bank (validated two ways:
  SpaceChad jog pelvis travels 5.075u/cycle ≈ BUG-005's 5.086, and idle sanity reads 0.004 u/s):
  AF `pistol run_fit` is a high-cadence short-stride tactical run — 0.500s cycle (4 steps/s),
  stance foot travels ~0.3u over a ~0.17s stance → **native ≈ 1.9 model-u/s**, vs the shipped
  constant's 5.449 (SpaceChad's old jog). Since REQ-017 the whole rigged roster jogs on it
  (`rigged_avatar.js:548`, rateTarget = jogTimeScale(speed)), so at SPEED=8 the legs cycle at
  ~31% (1.8m family) to ~59% (Austrim0) of ground speed — the foot slide REQ-011 existed to kill,
  reintroduced by the clip swap. Build-scale split (rest heights measured): 5 of 6 rigged chars
  are 1.800m (s = PLAYER_H/h = 0.889 → AF native 1.69 game-u/s), Austrim0 is 0.950m (s = 1.684 →
  3.20). The old system tuned the [0.45, 1.65] clamp so its ceiling matched top speed exactly
  (1.65 × 4.84 = 8.0 u/s); the AF clip's game-unit stride is ~2.9× shorter, so a clean match at
  SPEED=8 needs τ = 4.74 (9.5 cycles/s — strobe; the code's own comment warns against it) for the
  1.8m family, τ = 2.50 for Austrim0. Fork, author's call: (A) per-char rate keyed to AF native ×
  build scale, keep the 1.65 clamp → clean under 2.8–5.3 u/s, slides at 8; (B) per-char rate,
  raise the clamp → clean at 8 but strobing cadence on 5 of 6 chars; (C) revert the jog state to
  SpaceChad's jog clip (keep the AF idle/jump aliases) → proven clean at 8, a two-line change;
  (D) author supplies a longer-stride run from the AF library → clean at 8 with the AF look.
  Recommendation: D, fallback C. Bonus if the author is re-exporting anyway: Austrim0 at 1.8m
  like the other five collapses the scale split (all s = 0.889, single-valued constant); in-game
  size is unchanged either way (the build normalizes to PLAYER_H).
- STATUS: open — awaiting the author's design pick (A/B/C/D)

### REQ-019 | Invert vertical aim — a local setting for mouse + controller
- date: 2026-12-19
- from: author via chat, recorded by the RaverRounds3D game session (Hermes)
- type: feature
- detail: Author asked for an option to invert mouse aim and controller aim. Added a local-only
  "Invert vertical aim" checkbox to the settings menu (`ui.html` `setInvertY`); the mouse-look
  handler (`rounds_game.js` mousemove) and the right-stick look handler (gamepad) share one
  `cfg.invertY` and flip the pitch-delta sign via `pySign`. Persisted to `rounds3d_cfg`
  (localStorage), applied live (no room restart), same pattern as the REQ-016 sensitivity slider —
  including the `keydown` stopPropagation guard so space/enter on a focused checkbox don't get eaten
  by the engine's action-key bindings. `?invertY=` URL param overrides (same precedence chain as
  `sens`). Local-only — never broadcast; look input is the player's own and the authority never sees
  pitch sign. Proven: unit 167/167, e2e:rounds 56/56, check clean.
- STATUS: landed a820e4a — unit 167/167, e2e:rounds 56/56, check clean.

### REQ-020 | BeefyTommy → BeefyTommie (display-name spelling)
- date: 2026-12-19
- from: author via chat, recorded by the RaverRounds3D game session (Hermes)
- type: feature
- detail: Author prefers the spelling "BeefyTommie". Changed the display `name` on the `beefytommy`
  entry in `characters.js`. The `id` slug (`beefytommy`), the asset file names
  (`beefytommy-rest-pose-rigged.asset.js`, source GLB `beefyTommy_rest_pose_rigged.glb`) and the
  generated clip bank are deliberately left untouched — the slug is a stable key (the additive `ch`
  snapshot field, tests, imports) and renaming it would churn for no user-facing gain. Display name
  only. Proven: unit 167/167, e2e:rounds 56/56.
- STATUS: landed a820e4a — unit 167/167, e2e:rounds 56/56.

### BUG-014 | Gun floats above the head — cross-rig-scale clips park the gun socket at the wrong height
- date: 2026-12-19
- from: author via chat (screenshot: the gun detached and floating in mid-air behind the character),
  recorded by the RaverRounds3D game session (Hermes)
- type: bug
- detail: The roster spans two rig-scale families — five original rigs are ~1.8m meshes, Austrim0's
  ActionForge bring-along is ~0.95m (rest heights measured from the GLB POSITION accessors: 1.800 /
  0.950). Clip position tracks are authored in their SOURCE rig's units: SpaceChad's
  `pistol_shoot_fit` puts `ik_hand_gun` at y≈1.43 (SC bone space) while the AF clips put it at
  y≈0.58–0.70 (AU bone space). Playing an SC-scale clip on the 0.95m Austrim0 rig parked the gun
  bone — and the gun parented to it — above the head: the floating-gun screenshot. Fix:
  `clip_normalize.js` now carries the two source heights (`SC_LIB_HEIGHT=1.8`, `AF_LIB_HEIGHT=0.95`)
  + pure helpers (`isPositionTrack`, `scaleValues`, `rescaleFactor`); `rigged_avatar.js` tags each
  bank entry with its source rig height and, in `build()`, rescales the avatar's view of the shared
  bank by (own rig height / source rig height) before the mixer / overlay / gun-attach consume it —
  position tracks only (quaternions pass by reference), shared bank never mutated, same-family clips
  pass through untouched. Proven: `tests/rig-scale.test.mjs` pins both constants against the actual
  GLB mesh heights and reproduces the bug at the data level (raw SC gun y 1.43 > AU head 0.95;
  rescaled 0.76 lands in the 0.3–0.95 hand band); e2e "avatar rigs built in every slot, none failed".
- repro: Pick Austrim0 (the 0.95m rig), equip the pistol, fire → the gun detaches and floats above /
  behind the head. Root cause confirmed at the data level: `ik_hand_gun.position` in
  `spacechad.clips.js` `pistol_shoot_fit` peaks at y≈1.43 (model units) while Austrim0's rest height
  is 0.95 — the socket is driven ~0.5u above the head. (The mirror case — AF clips on the 1.8m rigs —
  parked the gun at the waist.)
- STATUS: landed a820e4a — rig-scale.test.mjs (4 new gates), e2e:rounds 56/56, check clean.

### BUG-015 | Aim arch + bullet origin lag behind the character on a client (controller) tab
- date: 2026-12-19
- from: P2 playtest report via the author ("aiming arch visual and bullet origin is lagging behind
  the character. Looks like maybe a smoothing is being applied to it?"), recorded by the
  RaverRounds3D game session (Hermes)
- type: bug
- detail: P2 (controller, client tab) saw the trajectory hint (aim arch) trail the rendered character.
  Root cause: two position sources diverged. Client tabs render the local player from client-side
  prediction (`_predictTick` steps `pred` and writes `actor.predicted`; it leads the authoritative
  snapshot mirror by ~1 RTT), but `_updateHint` seeded the arc from `pstate.get(youId)` — the
  authoritative mirror — so the arch was drawn from a position ~1 RTT behind the rendered character.
  (P2's "smoothing" hunch was close: the interp buffer smooths REMOTE actors, but the local-player
  lag is prediction-vs-mirror, not interp.) Fix: `movement.js` adds pure `hintOrigin(pred, mirror,
  isLocal)`; `_updateHint` now draws from the predicted position when prediction drives the local
  member (the alive/spect/state checks stay on the mirror row). The bullet itself spawns
  authority-side at the authoritative position (invariant 1 — the authority is truth) and is NOT
  changed; its slight apparent offset from the predicted character is prediction's inherent cost, not
  a hint defect. Proven: `hintOrigin` unit-gated in rig-scale.test.mjs; the e2e prediction check stays
  bounded.
- repro: Join as a non-authority client (P2), move + aim → the dotted aim arch starts behind the
  rendered character and trails it while moving. (The authority/host tab is unaffected — it has no
  prediction and renders its own actor exactly.)
- STATUS: landed a820e4a — hintOrigin gate in rig-scale.test.mjs, e2e:rounds 56/56. Bullet-origin
  offset is authority-side truth by design (invariant 1), noted above, not a pending item.

### REQ-021 | Straight-trajectory shots — revert the mortar arcs (author playtest)
- date: 2026-12-19
- from: RaverRounds3D game session (Hermes), from the author's playtest ("Players hate the arching of
  the shots. I think I made a bad call. Can we go back to shots with a strait trajectory please?")
- type: feature
- detail: Players hated the ballistic arc; the author (who asked for the mortar arcs earlier) reversed
  the call. Shots now fly DEAD STRAIGHT. `BULLET_GRAV` 25→0 (`solveLaunch` declines at `grav<=0`, so
  `_shoot` falls through to the straight-pitch fallback that fires AT the aim point) and
  `OTS_LAUNCH_OFFSET` 0.35→0 (the ~20° up-bias only existed to compensate the drop — with no drop it
  would launch shots skyward). Homing re-target now re-aims straight at the nearest foe via a new pure
  `straightAim()` in `ballistics.js` (the old solveLaunch-arc re-solve returned null at grav=0); the iso
  trajectory hint traces a straight aim line to the cursor point (was: hidden when the solver declined);
  `_simBullets` unchanged — flat/upward rounds fly until the life lease / 36u bound culls them,
  downward-aimed rounds still land. CONSEQUENCE: the mortar-era "explosive round detonates on the
  ground" e2e regression is unreachable (cursor aim resolves against the y=1.0 aim plane, so a straight
  round flies at chest height and never descends to the y=0 floor) — that test is removed with a note;
  the detonate-on-impact behaviour still lives in the sim (`_simBullets` vy<0 landing gate → `_explode`)
  and fires on direct hits. Gates RE-PINNED, not deleted: ballistics solver math decoupled to
  `TEST_GRAV` + a `BULLET_GRAV===0` contract gate; `rounds.test` homing-reach tests → `straightAim`
  tests; e2e `arcShots>=1`/`arcRise>0.2` inverted to `arcShots===0` ("solver declines, no arcs fire").
- STATUS: landed 0bdfbb9 — unit 167/167, e2e:rounds 54/54 PASS, check clean.

### REQ-022 | Dusk sky pass — darken the flashbangy day sky (interim, before the space sky)
- date: 2026-12-19
- from: RaverRounds3D game session (Hermes), from the author ("the day sky is kinda flashbangy … make
  the sky darker as a quick pass before we move onto the space stuff")
- type: feature
- detail: Interim art direction until REQ-024 (the outer-space sky) lands. The day gradient
  `['#8ec5f0','#e8f2fa']` + pale fog `#d9e9f8` washed the whole frame near-white. Now: background
  deep indigo → dusky violet `['#1b2547','#6e4f79']`, fog pulled to match the horizon `#3d3157` (the
  cloud ring still reads), `ambientEnergy` 0.6→0.45, sun `energy` 2.6→2.0. Render-only; nothing
  touches the wire (invariant 5). The amber launch pads + light-stone caps (the functional "launch" /
  "landable" signals) stay legible — verified in a live headless arena shot ("just right": not too
  dark, not washed out).
- STATUS: landed 0f9fb2e — unit 167/167, e2e:rounds 54/54 PASS, check clean, arena shot verified.

### REQ-023 | Death launch/fling — the closest feasible thing to ragdoll on this engine
- date: 2026-12-19
- from: RaverRounds3D game session (Hermes), from the author's players ("Players are asking for
  ragdoll on death, can we do that?"); the author picked death-launch over amplify/leave-as-is
- type: feature
- detail: TRUE ragdoll is IMPOSSIBLE on this engine — draum ships kinematic `CharacterBody3D` bodies
  only (no dynamic `RigidBody`, no joints, no physics constraints; zero matches in `engine/src`). What
  exists today: on death the avatar plays an in-place death-fall (`playDeath` → `death01_fit`) + a
  particle burst. The author's pick: a DEATH LAUNCH/FLING — the body gets knocked flying backward from
  the killing blow (an explosive kill sends it skying), the closest thing to a ragdoll feel without
  engine physics. This is a render-only cosmetic (invariant 5 — the authority decides death; each tab
  renders the launch locally). NOT YET IMPLEMENTED — queued; the author wants to playtest the
  straight-shot revert (REQ-021) first. Design open question: launch direction source (killer→victim
  vector vs. blow direction) and whether the launch velocity rides the additive `die` event or is
  derived locally per tab.
- STATUS: landed 4f21ce8 — death launch/fling, the closest thing to ragdoll this kinematic engine
  allows. A shot/explosive kill launches the body along a knock-back vector solved authority-side in
  `_kill` — away from the attacker along the killer→victim line, upward bias, boom carries harder
  and pops higher — riding the additive `die` event (`lx/ly/lz`; invariant 6 degrades safely to the
  old in-place fall). Render-only (invariant 5). Fall/poison/sudden deaths solve to null; a
  degenerate geometry (self / point-blank) pops straight up. The offset is measured from the death
  spot captured at arm time and SET (not accumulated) each frame — the authority tick skips dead
  members, so an additive offset would drift at the integral on the host tab. Tuning: `level.js`
  `LAUNCH_*`. Gates: unit 188/188 (pure solver `death_launch.js` + `tests/death-launch.test.mjs`),
  check clean, e2e:rounds ok:true (`launches` counter on the fight leg's blow kill), visual proof
  `spike/fling-proof.mjs`.

### REQ-024 | Outer-space sky — starfield, planets, nebula, black hole; island arena floats in the void
- date: 2026-12-19
- from: RaverRounds3D game session (Hermes), from the author ("let's set this in outterspace with
  planets and stars and nebula and blackholes"); scope confirmed: "Full outer space — starfield,
  planet, nebula, black hole; island arena stays as a platform in the void"
- type: feature
- detail: The big art-direction build the author preferred over an evening sky ("better yet,
  outterspace"). Replace the sky entirely: a starfield, planets, nebula clouds and a black hole, with
  the island arena kept as a platform floating in the void. Scene work confined to
  `games/rounds3d/scenes/main.scene.js` (`WorldEnvironment` background/fog/ambient + the `Sun`
  `DirectionalLight3D`) plus new sky nodes — render-only, off the wire (invariant 5). The current dusk
  pass (REQ-022) is the interim step already landed. Larger build; the author wants to playtest the
  straight-shot revert first before more changes land.
- STATUS: landed dff6104 — the author's cycling space sky: 4 shader-authored dome scenes (nebula,
  black hole w/ accretion disk, ringed gas giant, solar forge) crossfading on each round start;
  render-only (invariant 5 — no wire/protocol change). e2e opens pages with nosky=1 (headless is
  SwiftShader, no GPU — 4 full-screen fbm domes starved the pad sim's 8s waits); the dome is proven
  by spike/sky-shots + spike/sky-perf instead. Gates: unit 179/179, check clean, e2e:rounds 54/54.

### BUG-016 | Every new room handed out the same code (MMAGZQ) — roomCode() drew from the engine-seeded Math.random
- date: 2026-12-19
- from: RaverRounds3D game session (Hermes); author report: "after you push that update, the roomcode
  everytime someone tries to make a new room has been MMAGZQ"
- type: bug
- detail: Reproduced 6/6 on the live Pages site (headless Create-room, clean URL → always `MMAGZQ`).
  Root cause: the draum engine swaps `Math.random` for a seeded sfc32 generator at boot
  (`engine/src/engine/random.ts` `installRandom`, for lockstep/replay determinism); inside game code
  `Math.random()` draws from `ctx.tree.random`. `roomCode()` called `Math.random()`, so room codes were
  deterministic — every fresh page seeded the same and creation drew at the same sequence position → the
  same code every time. `ticket()` already used `crypto.getRandomValues` (the codebase knew security
  randomness needs true randomness); `roomCode` was the outlier. Fix: `roomCode()` now draws from
  `crypto.getRandomValues` (the 32-symbol alphabet divides 256 evenly → `byte % 32` is uniform, no
  bias), vendor-synced to BOTH games (the bug was studio-wide, not rounds3d-only). Proof in a real
  browser (engine override active): 3 creates → `2CBCR2 / D8KV29 / XU6U2T`, all distinct.
- repro: open the built site (or live), click Create room repeatedly — the code is always `MMAGZQ`.
  Unit-level: pin `Math.random = () => 0.5`, call `roomCode()` twice → identical with the bug, distinct
  with the fix. The regression test (`tests/protocol.test.mjs`, "room codes ignore a seeded Math.random")
  was verified to go RED on the buggy code and GREEN on the fix.
- STATUS: landed f2a536e — unit 168/168 (new pinned-Math.random regression gate, proven to catch the
  bug), e2e:rounds 54/54, check clean, browser-verified distinct codes.

### REQ-025 | OTS rounds fly to the crosshair; the third-person trajectory hint is gone
- date: 2026-12-19
- from: RaverRounds3D game session (Hermes); author playtest: "aiming is weird after flat trajectory
  change. Can we get rid of the arch hint in 3rd person and make the round actually fly to where the
  crosshair indicates?"
- type: feature
- detail: After the straight-trajectory revert (REQ-021) the OTS round still launched along the
  camera's own yaw/pitch, but the shoulder rig sits behind/above the player — so the round missed the
  crosshair target by that whole parallax offset, and the dotted tracer (which read as a leftover
  "arch") didn't match the flight either. Two changes: (1) `_shoot`'s OTS direct path now aims the 3D
  velocity from the muzzle AT the resolved aim point (where the centre ray lands) via a new pure
  `spreadAim` (ballistics.js); the volley spread fans about Y with speed and vertical slope preserved,
  and a missing/degenerate aim point falls back to the old aim ray — character facing still tracks the
  focus-converged yaw, so the avatar doesn't snap. (2) `_updateHint` hides the tracer in OTS (the
  on-screen crosshair is the aim indicator there); iso keeps its straight aim tracer. `aim`/`aimPitch`
  were already on the wire — no protocol change, no version bump. Proof: 3 new unit gates
  (tests/rounds.test.mjs) — the centre pellet ARRIVES at the crosshair point under straight flight,
  the spread fans without breaking speed/slope, and a degenerate aim point is safe.
- repro: n/a (feature). The arrival gate is the proof: `spreadAim(muzzle → aimPt, spread=0, speed)`
  integrated under BULLET_GRAV=0 lands exactly on `aimPt` (<1e-6).
- STATUS: landed e00bcf7 — unit 171/171 (3 new spreadAim gates), e2e:rounds 54/54 ok:true, check clean.

### BUG-017 | OTS aiming down fired shots sideways/backwards — the crosshair-aim fix aimed at the behind-player ground hit
- date: 2026-12-19
- from: RaverRounds3D game session (Hermes); player report via the author: "players are reporting
  in 3rd person that aiming downwards makes shots fire to the side and backwards again"
- type: bug
- detail: REQ-025 (`e00bcf7`) made OTS direct fire aim the round AT the resolved aim point (the
  crosshair's centre-ray hit) to kill the shoulder-rig parallax miss. Below the horizon that hit
  lands BEHIND the player — the shoulder camera sits ~2u up and ~4.6u back — so the round fired
  backwards at it, swinging sideways with the 0.62u shoulder offset: the exact ~165° degenerate
  `focusConvergedAim`'s docs and the REQ-014 history record for the yaw. "Again" is apt — the old
  baseD bug returning through the aim point. Remote clients were exposed too: wire `aimP` is
  bounds-validated but was never direction-validated. Fix: `otsShotVelocity` (ballistics.js, pure +
  unit-gated) gates the aim-point fire on FORWARD distance (`OTS_AIM_MIN_FWD` = 1.5u along the view
  direction); under the gate — or with no aim point — the shot flies along the aim ray (view yaw +
  pitch), the stable pre-regression behavior. Forward aims keep the crosshair-exact arrival
  (re-gated); spread fans about Y with speed/slope preserved; the gate runs authority-side, so it
  validates every client's shot (invariant 1). No wire change, no version bump.
- repro: probe on the old code: `spreadAim(muzzle → aim point 2.8u behind, speed 26)` → vz = -25.85
  (backwards, nearly full speed). Unit: the two BUG-017 gates in `tests/rounds.test.mjs` went RED
  before the fix (missing export); the behind-point geometry reproduces the report exactly.
- STATUS: landed d40cc64 — unit 175/175, e2e:rounds 54/54 ok:true, check clean.

---

### REQ-026 | Default magazine 3 + card balance pass — feature cards stop gutting damage
- date: 2026-12-19
- from: RaverRounds3D game session (author via chat, recorded by the Hermes session)
- type: feature
- detail: Two author-tuning items from playtest. (1) `WEAPON.mag` 12 → 3 (`level.js`): a short mag
  makes the reload beat (Battery / Mending Reload) and Deadeye's drain bonus bite every volley;
  known side effect — sustained DPS drops ~37% (12-shot cycle 6.24s → 3-shot cycle 2.46s at
  reloadT 1.2); author's call. (2) Bullet-card balance pass (`cards.js`): author playtest — "ours do
  a lot of dmg reducing in exchange for features and damage ends up super low and feels unfair; the
  og and modded card pack cards felt better." Cross-checked against vanilla ROUNDS (Rounds2d.md §3B +
  the GamePretty all-cards table): Poison was -60% direct damage but vanilla Poison is a DAMAGE BUFF
  (+60% total, DoT delivery); Ricochet was -15% but vanilla Ricochet carries no damage cut; Explosive
  was -30% but vanilla Explosive carries none (its cost is attack speed). Fixes: Poison `dmg: 1.6`
  (DoT kept as flavor — total ≈ +76% vs vanilla's +60%), Ricochet no cut, Explosive no cut +
  `interval: 1.5` (our mapping of vanilla's "-100% attack speed"). Barrage and Target Bounce
  deliberately unchanged: Barrage's -45%/pellet is already milder than vanilla's -70% and its volley
  totals above base; Target Bounce carries no cut while vanilla's carries -20%. Descriptions updated
  to match. FLAGGED, not changed: Fastball's `interval: 0.5` DOUBLES fire rate, but its own
  description ("half fire rate") and vanilla (attack speed -50%) both say slower — possible sign
  flip; author decides.
- STATUS: landed 05bc380 — unit 175/175, check clean.

---

### REQ-027 | Fastball fire-rate sign flip fixed — interval ×0.5 → ×2
- date: 2026-12-19
- from: RaverRounds3D game session (author call on the REQ-026 flag)
- type: feature
- detail: REQ-026's balance audit flagged that Fastball's `interval: 0.5` DOUBLED the fire rate
  (`fireCd = w.interval` seconds-between-shots), while the card's own description ("half fire rate")
  and vanilla ROUNDS (attack speed −50%, Rounds2d.md §3B) both say slower. Author confirmed the
  fix: `interval: 2` — fire rate halved, +250% bullet speed kept. Net effect: same damage per
  shot at half the rate, faster rounds — the vanilla trade. Inline comment added at the card.
- STATUS: landed a2f6e6e — unit 175/175, check clean.

---

### REQ-028 | Poison delivers vanilla-style — the round's damage IS the DoT, no impact number
- date: 2026-12-19
- from: RaverRounds3D game session (author call on the REQ-026 poison note)
- type: feature
- detail: Author: "make it like the original landfall card." Vanilla Poison (Rounds2d.md §3B):
  "changes damage delivery so bullets deal damage over time — also increases total damage by 60%".
  Ours was a damage BUFF plus a fixed 2/s drip flavor (POISON_DPS) — the impact number stayed. Now
  the conversion is real: a poison round's damage (card ×1.6, crits/deadeye included) lands in a
  per-victim `poisonPool` instead of hp; the pool drains at pool/time-remaining (`poisonTick`, pure
  in level.js + 4 unit gates) so it empties exactly at the deadline — zero waste, zero zombie pool —
  and a fresh hit re-phases the drain without dropping damage. Impact damage numbers suppressed for
  poison hits (the client's hp-delta renderer already shows ticks as quiet small numbers); kill feed
  now attributes poison deaths to the pool's last hitter (`poisonBy`, was a nameless "succumbed");
  pool/by reset on respawn, round start and sandbox heal. POISON_DPS removed. Authority-only state —
  no wire change, no version bump (snapshot `po` bit unchanged, still drives the green rim).
  Explosive+poison stacks: splash stays direct damage, the direct target's pool converts.
- STATUS: landed e24f332 — unit 179/179 (4 new poisonTick gates), e2e:rounds 54/54 ok:true, check clean.

---

### REQ-029 | Pause menu (ESC) with look + volume settings; main-menu overflow fix; card draft frees the mouse
- date: 2026-12-19
- from: RaverRounds3D game session (author menu-ergonomics pass + a playtest report)
- type: feature
- detail: Four author asks in one pass. (1) **Main-menu overflow** — the lobby card ran past the
  viewport bottom (screenshot: the footer note was cut off); `#menu` gains `overflow-y:auto` +
  `place-items:safe center`, so a tall card top-aligns and scrolls instead of clipping both edges
  (centers outright when it fits). (2) **Pause menu** — Look sensitivity + Invert vertical aim move
  OUT of the main menu into a new ESC overlay (`#pause`); the engine binds no action to ESC
  (`input.ts` only preventDefaults *bound* keys), so a `window` keydown owns it, guarded to
  HUD-up / no-draft-showing. It is a settings overlay, **not** a sim pause — the room lives in the
  host's tab, so freezing locally would desync; the card says so on-screen. (3) **Volume sliders** —
  Sound + Music volume join the pause menu; both write `cfg` (`rounds3d_cfg`, local-only, never on
  the wire — invariant 5). SFX volume scales every `tree.playSound` live through a `ready()`-installed
  wrapper (`tree.ts` traces a sound by *name* only and `habits.ts` checks are static source analysis,
  so no e2e sound gate or the checker can break); the author's custom SFX drop into `game.js`'s table
  and inherit the slider. The Music slider persists `cfg.musicVol` now and applies when the author's
  track lands (the engine already ships `AudioStreamPlayer3D` + file-path `SoundTable` + `loop`;
  nothing faked meanwhile). (4) **Card-pick bug** — third-person mouse users had to press ESC to pick
  cards: OTS captures the pointer (`_requestLock`), and `_showDraft` never released it, so the
  overlay's `.cf` card buttons were unreachable by click — ESC (the browser's lock-release) was the
  only workaround, while digit keys and pad A still worked (hence "mouse users specifically").
  `_showDraft` now calls `exitPointerLock()` when the draft shows, so a mouse pick works immediately.
  Verified live (headless): menu scrolls + top-aligns, sens/invert gone from the lobby, ESC opens /
  closes the pause menu, sliders persist to `rounds3d_cfg`, invert defaults off. The pointer-lock card
  fix is code-verified (headless can't exercise pointer lock); e2e never presses ESC or locks, so the
  handler can't interfere — 54/54.
- STATUS: landed 96b9b14 — unit 179/179, check clean, e2e:rounds 54/54 ok:true.

### BUG-018 | Strafe + backpedal played the forward run; the stop settled too long vs the decel
- date: 2026-12-19
- from: RaverRounds3D game session (author playtest report)
- type: bug
- detail: The character faces the AIM, so sideways / backward movement is the norm — but every
  walking case resolved to `jog_fwd_loop_fit`, so strafing and backpedalling played the forward run,
  and stopping let the run linger past the decel smoothing. The ActionForge bank already carried the
  directional takes (`pistol run backward_fit`, `pistol strafe_fit`/`_2`) — never aliased, never
  resolved to. Fix: `resolveBaseState` takes a `gait` (`'fwd'` default, so any bank without the
  clips degrades to the old forward jog); the pure, unit-gated `gaitFromMoveDir()` maps the avatar's
  smoothed world move direction against the facing yaw `player_actor` now passes in; `AF_ALIAS` wires
  the three directional cycles; the stride-matched timeScale ramp covers all four locomotion states.
  Stop timing: the speed smoothing decays ~2x faster once the instantaneous speed collapses below
  walking pace, and the base crossfade drops 0.18s -> 0.12s, so the run hands back to idle inside the
  decel window. **Open playtest question:** the two strafe takes are distinct (not mirrors — 60/64
  tracks differ, no directional signal in the data), so the left/right clip assignment is a guess —
  if a side moonwalks, swap `jog_strafe_l_loop_fit` / `jog_strafe_r_loop_fit` in `AF_ALIAS`.
- repro: strafe or hold S while facing the aim — the legs cycled forward regardless of travel
  direction; release the keys and the run cycle kept playing well past the deceleration.
- STATUS: landed e18cb75 — unit 182/182, check clean, e2e:rounds 54/54 ok:true.

### BUG-019 | Rigged weapon rode the IK control bone — upside-down, and floating by the head while firing/reloading
- date: 2026-12-19
- from: RaverRounds3D game session (author playtest report + two screenshots)
- type: bug
- detail: The skap pistol on a rigged avatar was parented to `ik_hand_gun` — an IK **control** bone
  on its own hierarchy (`ik_hand_root <- root`), disjoint from the skinned hand (`hand_r <-
  lowerarm_r <- ... <- pelvis <- root`), which carries no position track (quaternion only). The
  runtime never solves the rig's IK, and the shoot/reload overlays drive the control bone's tracks
  separately from the arm's, so the gun tracked the *target*, not the hand: the static
  `rotation.x = -π/2` compensation rolled its up-axis to world-DOWN in every state (probe: idle
  up=(0.04,-1,-0.07)), and mid-shoot/reload the socket rose to y≈1.37 while `hand_r` fell to
  y≈1.15 — the gun floated ~0.2u off the hand, by the head. Idle kept socket≈hand, which is why it
  only looked right standing still. Fix: `_tuneGunToHand()` (rigged_avatar.js) re-parents the gun
  to the skinned `hand_r` at build time (once the idle pose is sampled) and solves an upright grip
  transform per rig: barrel along the socket's aim, rolled to world-up, grip at the socket's world
  point. The solved quaternion is rig-independent (matches across the roster); the grip offset is
  per-rig (hand rest frames differ), so it is solved, not hardcoded. Probe `spike/gun-orient.mjs`
  proves it: before = up-axis world-down + 0.22-0.23u gun-hand gap mid-reload; after = up.y
  +0.87..+1.00 (upright) through idle/shoot/reload and a 0.03-0.05u gap (grip-in-fist vs the wrist
  origin) on spacechad, austrim0 and kite.
- repro: play any rigged character (spacechad, austrim0, kite, ...) — the pistol sits upside-down
  while idle; fire or reload and it separates from the hands, floating by the head. Measured per
  state (world barrel/up/right axes + gun-vs-hand Y) with `spike/gun-orient.mjs`.
- STATUS: landed dd8fade — unit 182/182, check clean, e2e:rounds 55/55 ok:true; the new regression
  check "rigged gun rides the skinned hand, upright" asserts parent=hand_r + up.y>0.5 on the pad
  tab's rigged spacechad.

### REQ-030 | Rounds leave the barrel — spawn + muzzle flash at the rigged gun's world muzzle
- date: 2026-12-19
- from: RaverRounds3D game session (author playtest report + screenshot)
- type: feature
- detail: author playtest — "would be cool if projectiles emitted from gun muzzle, currently they
  come out of center of player mesh." The round spawn + ballistics origin + muzzle flash all used
  the body centerline (`m.x/m.z + dir*0.6`, `GUN_Y`), while the gun rides the skinned `hand_r`
  offset to the side — so tracers visibly detached from the weapon (the screenshot's orb floated by
  the head). Fix: `rigged_avatar.muzzleWorld()` reports the barrel tip in world space (live
  hand-bone pose × the 1.5 build scale, asset-local [0, 0.028, 0.285]); `_shoot` spawns each round,
  solves the arc (`solveLaunch`/`otsShotVelocity`) and pops the muzzle flash from it. Additive +
  degrading: noodle bodies / unbuilt guns fall back to the chest-forward point (old behavior); no
  wire change, no protocol bump. Gate hook `diag.muzzleSpawns` counts barrel-spawned volleys.
- STATUS: landed da86d89 — unit 188/188, check clean, e2e:rounds ok:true; the new check "rounds
  leave the barrel, not the chest (muzzleSpawns=4)" asserts the rigged pad fighter's trigger volley
  spawned at the muzzle.

### REQ-031 | Test range rolls a random space scene on entry — no more "always Nebula in the test room"
- date: 2026-12-19
- from: RaverRounds3D game session (author request)
- type: feature
- detail: author — "Can we have random backgrounds? I always get Nebula in the test room." Sandbox
  boots skip `_flashGo` (the one per-tab moment every round start reaches), so the dome never
  advanced past the default variant 0 (nebula) — the test room was always Nebula. `_sandboxStart`
  now calls `sky.random(0)` (hard cut on entry; new `SpaceSky.random()`). Live rounds keep the
  synced `next()` cycle in `_flashGo` so players in a room never disagree about which scene is up
  (invariant 5: the dome is render-only and never crosses the wire, so a per-tab roll is safe only
  where there is no round flow to stay in lockstep with — the solo test range). The pick uses
  `crypto.getRandomValues`, NOT `Math.random`: the engine swaps `Math.random` for a seeded
  deterministic generator (lockstep/replay — `engine/src/engine/random.ts` `harnessRandom`), so a
  Math.random pick is *reproducible* — the test room would show the SAME scene every visit. That is
  the room-code "always MMAGZQ" bug class; that fix also routes through Web Crypto, untouched by the
  engine. 256 % 4 === 0, so `byte % VARIANTS` is unbiased. Design fork flagged (clarify timed out):
  only the test range is randomized; the round cycle stays deterministic/synced by design (REQ-024)
  — randomizing rounds per-tab would desync which scene each player sees, a deliberate author call,
  not a silent change.
- STATUS: landed a59199f — unit 188/188, check clean, e2e:rounds 57/57 ok:true (the pad leg is
  nosky, where `random()` is a safe no-op). Proof of the variation itself: `spike/sky-random.mjs`
  boots the sandbox 8× with the sky ON — all four variants appear across entries
  (`[2,0,3,0,1,1,2,2]`) and a 200-roll distribution is uniform `{0:57,1:42,2:49,3:52}`.

---

### REQ-032 | earshot SFX library wired in — rendered sounds live for combat, shield, movement + vitals
- date: 2026-12-19
- from: RaverRounds3D game session (author auditioned the 25-sound earshot render set, then "can you put them in the game please?")
- type: feature
- detail: The author auditioned the earshot-rendered starter set (25 sounds, staged in system temp)
  and approved wiring. 49 renders (mp3+webm) now live in `games/rounds3d/sfx/` and the `game.js`
  sound table mixes two layers: 18 file-path entries (engine resolves game-root-relative; the
  normalizer passes strings through untouched) + 8 author-tuned ZzFX stings that stay (die, round,
  win, pick, tick, pad, count, go). Swapped: shoot (3 takes — `_sfxTake` rolls per shot so autofire
  never machine-guns one sample), hit, reload, boom←explosion, block←shield_deploy_3 (zap→hum
  sting; deploy flavors 1/2 staged in sfx/ for a one-line swap), catch←shield_deflect (the reward
  thunk+shimmer). New sounds wired to new events: jump/land/footstep — own body only (the
  authority's sim step gates to member 0; client tabs sound from prediction in `_predictTick`;
  distance-accumulator stride FOOTSTEP_STRIDE=2.2, not a timer; other players stay visual in v1 —
  per-step wire events are spam for little gain); hit/hit_crit at player impacts via a NEW additive
  `hit` event kind (clients never simulate bullets, so the thwack rides the wire like die/boom —
  additive kinds do NOT bump the protocol version per the rounds3d policy, noted here deliberately);
  card_deal at the `_showDraft` choke point (host + client offers hear it once); heal/low_health/
  poison via a new `_vitalsWatch()` in `process()` — reads the local tab's own member row (authority
  truth on host, the 20 Hz snapshot mirror on clients), render-only, never on the wire. Thresholds
  are deliberate: only BIG heals ping (≥5 hp — Mending Reload/Extra Health; Lifetap's +2-per-hit
  and Beetle's slow regen would machine-gun under autofire, so they stay quiet by design); poison
  bubbles ride drip-tick steps only (hp drop ≤3 — the same heuristic the client damage numbers use)
  AND only while actually poisoned (authority reads poisonPool/poisonUntil, clients the mirrored
  `po` bit — sudden-death chip can't false-fire); the heartbeat re-triggers the 1 s lub-dub once a
  second under 30% hp (tree.playSound hands back no stoppable node — a periodic one-shot is honest
  where a true loop needs lifecycle management, and headless traces stay truthful). Defeat sting:
  match end now plays `win` for the champion and `defeat` for everyone else, on both tabs (authority
  `_afterEnd` + the client match_end case) — losers heard the victory fanfare before. Tests: the
  sound-table lint now speaks ZzFX arrays only (file entries are LUFS-normalized renders — param0
  does not apply to them) + a new existence gate proves every file-path entry resolves to a real
  asset under games/rounds3d/ (a typo or missing copy fails in seconds, not as a silent
  console.warn at boot). Levels are FIRST PASS — the pause-menu sfxVol slider + the author's
  playtest are the tuning knobs. Staged-not-wired (author picks pending): card_pick, ui_confirm,
  whoosh, shield_deploy_1/2, and ambience_space (12 s loop bed — needs AudioStreamPlayer3D
  lifecycle, a deliberate follow-up). The author's custom music/SFX are still coming — semantic
  entry names mean 1:1 swaps (one table line each).
- STATUS: landed b14ba99 — unit 188/188 (incl. the new file-existence gate), check clean, e2e:rounds 57/57 VERDICT: PASS.

---

### REQ-033 | Footsteps: gravel → astroturf — the ground looks like turf, players said gravel feels off
- date: 2026-12-19
- from: RaverRounds3D game session (player feedback relayed by the author)
- type: feature
- detail: Player feedback — "gravel feels off for the footsteps since the ground looks like
  astroturf." The catalogue has no dedicated artificial-turf design, so three candidates were
  rendered from the grass family: `footstep_turf_1` = step/lawn ("a footstep on a grass lawn",
  0.73 s), `turf_2` = step/grass ("a soft crunchy footstep in dry grass", 0.33 s), `turf_3` =
  step/powder ("a footstep in fresh snow", 0.86 s, soft attack — the muffled thud closest to
  astroturf over a shock pad). The three rendered 6 dB apart (−20/−14/−14 LUFS) and the game
  rotates takes 1–3 per stride, so all were loudnorm'd to −14 LUFS (TP −1.5, ffmpeg) — otherwise
  the footstep cadence would pulse in level. `games/rounds3d/sfx/footstep_1/2/3.{mp3,webm}` were
  replaced IN PLACE: zero code change (same table entries; `_sfxTake('footstep', 3)` now rotates
  the turf takes), gravel originals stay in git history + the staging audition. The audition page
  was rebuilt with all 28 sounds annotated (Movement section shows gravel vs turf side by side for
  the A/B); the flavor pick is the author's — swapping a favorite in is one file copy or one table
  line. Asset-only change: unit 188/188 + check clean; e2e unaffected (headless makes no sound).
- STATUS: landed 5dd4a93 — unit 188/188, check clean.

---

### REQ-034 | Hardee's by the Turnpike — draum port landed in games/turnpike
- date: 2026-12-19
- from: draum-net dev session (owner-directed)
- type: feature
- detail: The owner asked for the finished standalone-draum port of HARDEE'S BY THE TURNPIKE
  (OperationTurnpike/draum-port, the three.js neon-highway driving game) to land as a draum-net
  game. Copied onto the in-tree engine into `games/turnpike/` — zero code changes were needed
  (check and all playtests passed as-is); `npm run sync` vendored the bridge (the game is
  single-player and never opens a room; mp check requires the vendor copy regardless). Gates:
  `draum check` ok + `repeatable: yes`, 8/8 playtests, `npm test` 188/188, `mp check` clean for
  all three games, staleness clean. Static site verified end-to-end: `GAME=turnpike npm run
  build:site` + serve, driven in a real browser (full scene + HUD, accelerating past 60 MPH).
  The port's own tuned bloom shader stayed local (the repo's `bloom` feature plugin is a reworked
  variant with different dials). README rewritten for the new home. Lane note: game-side work
  landed here on the owner's direct instruction, not from the queue. Pages workflow still deploys
  rounds3d — deploying turnpike (`GAME=turnpike` in the workflow) is the author's call.
- STATUS: landed 37b9395 — draum check ok, 8/8 playtests, unit 188/188, check clean, built site browser-verified.

---

### REQ-035 | Footstep level pass — normalization verified, all three turf takes halved in volume
- date: 2026-12-19
- from: RaverRounds3D game session (author playtest feedback)
- type: feature
- detail: Author playtested the REQ-033 turf takes: two landed well, one (turf_3 / step/powder)
  read as "rustling leaves"; they first asked for a short replacement take similar to the two
  good ones, then redirected mid-task to a level pass: "make sure all three footsteps are
  normalized then reduce their volume to half." Normalization VERIFIED (not assumed): all three
  had been loudnorm'd I=−14/TP−1.5 in the REQ-033 pass — peaks −1.5/−1.6/−3.1 dB and ebur128
  −14.9 on turf_3 confirm it; the −70/−20 ebur128 readings on turf_2/turf_1 are gating artifacts
  of sub-0.4 s files (volumedetect shows turf_2 clearly audible, mean −20.1 dB — it is not
  silent). Then −6 dB (half amplitude) applied to all three takes, both formats (mp3 + webm),
  in place: final peaks −7.5/−8.0/−9.0 dB, integrated ≈ −20 LUFS; game-folder copies
  (footstep_1/2/3.{mp3,webm}) and staging updated, audition page rebuilt with corrected notes.
  The replacement-take ask was withdrawn mid-task by the author — still available as a follow-up
  (earshot `make --n` renders multiple takes of one design). Asset-only: unit 188/188, check
  clean; e2e unaffected (headless makes no sound). Numbering note: filed locally as REQ-034 in
  the same window the draum-net session filed its own REQ-034 (Hardee's); renumbered on rebase —
  the asset commit message still says REQ-034, this ticket is the board truth.
- STATUS: landed 9416dea — unit 188/188, check clean.

---

### REQ-036 | Footstep take 3: step/powder → step/grass — the snow sound is off-surface for the turf rotation
- date: 2026-12-19
- from: RaverRounds3D game session (author playtest feedback)
- type: feature
- detail: Author auditioned the three turf takes (REQ-033/035) and rejected take 3 (step/powder,
  the 0.86 s soft muffled thud): "if we had a snow level or something, it would be fine, but these
  three play on a loop rather than responding to the surface we're walking on, so it's
  disjointing to hear." The footstep rotator (`_sfxTake('footstep', 3)`) plays all three takes on
  any surface, so a snow sound over astroturf reads as disjointing. Replaced take 3 with a fresh
  `step/grass` take — `earshot make --sound step/grass --n 3` renders three distinct takes of the
  design the author already liked (peaks at 0.02/0.03/0.04 s, all clean at −14 LUFS); cand_1
  (0.33 s, peak −7.5 dB — level-matched to the set) won, same −6 dB half-volume pass applied.
  Game `footstep_3.{mp3,webm}` + staging `footstep_turf_3` replaced in place; powder retired (it
  lives on in git history). Two alternate grass takes are staged as `footstep_turf3_alt2/3.mp3`
  (audition only, NOT wired) in case the author prefers a different variation — swapping is one
  file copy. The set is now lawn (0.73 s) + grass (0.33 s) + grass-take-2 (0.33 s), all ≈ −20
  LUFS / peaks −7.5…−8 dB. Asset-only: unit 188/188, check clean; e2e unaffected (headless makes
  no sound).
- STATUS: landed af4e91a — unit 188/188, check clean.

---

### REQ-037 | Footstep subtle pass — ×0.3 (70% less volume) on all three turf takes
- date: 2026-12-19
- from: RaverRounds3D game session (author playtest feedback)
- type: feature
- detail: Author auditioned the level-matched turf set (REQ-033/035/036): "they sound much
  better, but still too loud. maybe 70% less volume, they should be subtle." Applied ×0.30
  amplitude (≈ −10.5 dB) to all three footstep takes, both formats (mp3 + webm), staging + game
  folder, plus the two staged alternates so they compare fairly. Peaks went −7.5/−8.0/−7.5 dB →
  −18.0/−19.2/−18.5 dB (≈ −30 LUFS) — footsteps now sit under the combat mix instead of on top
  of it. In-game effective level: call volume 0.25 × the subtle file (the file-gain single-lever
  approach from the earlier passes, so the audition plays the levels the game plays). Process
  note: the first attempt double-applied the gain to the game copies (staging was attenuated
  in place, then the game copies were attenuated again FROM the already-attenuated staging) —
  caught by peak measurement (−28.5 dB vs the expected −18), fixed by copying the correctly
  attenuated staging files over the game folder with no extra gain; game == staging verified
  afterwards. Asset-only: unit 188/188, check clean; e2e unaffected (headless makes no sound).
- STATUS: landed 0905857 — unit 188/188, check clean.

---

### BUG-020 | Firing turned the character sideways off the aim — the gun-overlay torso twist
- date: 2026-12-19
- from: RaverRounds3D game session (author playtest + two screenshots)
- type: bug
- detail: Author: "Idle gun angle aims at target. When firing, the character turns to the side a
  bit and looks weird." Screenshots confirmed it — idle aim tracked the target, but on firing the
  torso rotated off the aim line. Root cause: the shoot/reload overlay clips (`pistol_shoot_fit`,
  `pistol_reload_fit`) are full-body poses carrying a `spine_02`/`spine_03` torso twist. The
  overlay filter (`upperBodyTrackList`) strips only below-the-waist tracks, so the twist survived
  and blended at ~85% peak weight (`OVERLAY_BLEND`) — the upper body swung sideways on every shot
  while the facing yaw (which tracks the aim) stayed correct. Fix: a pure `withoutBoneTracks`
  primitive in `packages/features/anim-layers`, applied in `rigged_avatar.js` to the GUN overlays
  only (`OVERLAYS_STRIP_TORSO`); the hit flinch keeps its torso (impact reaction, not an aim
  state). The base channel still plays the full-body originals, so the torso comes through
  aim-facing while the arms + `ik_hand_gun` socket (the gun's parent) keep the shot pose. Proven
  browser-free against the real clips: two new regression tests in `tests/anim-layers.test.mjs`
  (the waist filter keeps the torso; the gun policy sheds it but keeps arms + gun socket). Gates:
  unit 190/190, `npm run check` clean, `e2e:rounds` 57/57 VERDICT: PASS.
- repro: play rounds3d as the rigged character, aim at a target, fire — the torso rotates
  sideways off the aim line on each shot (idle aim is correct; the deviation appears only while
  the shoot overlay plays). Fixed by the overlay torso strip; verified by the new unit tests +
  e2e (the moving-avatar overlay test and "rigged gun rides the skinned hand" stay green).
- STATUS: landed 9f75122 — unit 190/190, check clean, e2e:rounds 57/57 PASS.

---

### BUG-021 | OTS shallow down-aim: rounds fly off to the side + overshoot the ground under the crosshair by 40–130u
- date: 2026-12-19
- from: RaverRounds3D game session (author playtest + screenshot)
- type: bug
- detail: Author: "bullets aimed at certain downward angled angle off to the side." In
  over-the-shoulder view a shallow down-aim (crosshair just below the horizon) sent rounds
  off to the side and far past the ground the crosshair marked. Root cause (probe
  `ots_probe2.mjs`, muzzle at GUN_Y=1.05): `_aimDir` resolved the aim point to the y=1.0
  "aim plane" — level with the muzzle. That plane is a mortar-arc-era proxy (rounds used to
  arc and gravity dropped them onto the floor); REQ-021 (`0bdfbb9`) made rounds fly dead
  straight (BULLET_GRAV=0, no arc), so a shallow down shot left the barrel nearly horizontal:
  at −8° the round landed 51u out vs the crosshair's ground point at 10u (43u miss, 14°
  lateral), at −5° 146u out vs 19u (128u miss), drifting 5–21° sideways by the shoulder
  camera's 0.62u offset. Steeper down-aims (−12° and below) already fell back to the aim ray
  (the BUG-017 gate) and were fine; level/up aim uses the far point and was fine. The
  uncovered window was exactly "forward but close" (fwd ≥ OTS_AIM_MIN_FWD yet level with the
  muzzle) — and the ground (y=0) was never the aim point (not a deck; the plane hit always
  won). The `c34d818` playtest note always specified "the ray's ground/deck hit"; the plane
  was the wrong proxy. Fix: a new pure `surfaceAimPoint` (ballistics.js) resolves the aim
  point to the surface the centre ray actually hits — a deck top within its footprint, else
  the island ground plane (y=0) — and `_aimDir`'s OTS branch uses it (a far point along the
  ray when no surface is reached, so sky shots still lob toward the crosshair). The straight
  round now descends ONTO the point the crosshair marks; this also re-enables ground impact
  (the REQ-021 note removed the ground-boom e2e because "a straight round at the y=1.0 aim
  plane never descends to the floor"). Proven browser-free: three new unit gates in
  `tests/rounds.test.mjs` (the aim point sits on the ground, not the y=1.0 plane; a shallow
  down-aim round ARRIVES at the crosshair ground point, miss < 1e-6, landing at y≈0; a deck
  under the crosshair wins over the ground). The existing OTS arrival/speed/spread + BUG-017
  gates stay green (they test `otsShotVelocity`/`spreadAim` with explicit aim points —
  unchanged). Gates: unit 193/193, `npm run check` clean, `e2e:rounds` VERDICT: PASS.
- repro: enter OTS (C), aim the crosshair just below the horizon (shallow down), fire — the
  round drifts off to the side and lands tens of units past the ground under the crosshair
  (probe: 43u miss at −8°, 128u at −5°). Fixed by the surface aim point; verified by the new
  unit gates + e2e (the OTS toggle, muzzle-spawn and pitched-shot gates stay green).
- STATUS: landed 7f5d2c6 — unit 193/193, check clean, e2e:rounds PASS.

---

### BUG-022 | Non-host players sometimes see each other half-sunk in the ground (intermittent, client-side render path)
- date: 2026-12-19
- from: RaverRounds3D game session (author playtest report + screenshot of the live session)
- type: bug
- detail: Author: "non host players sometimes see each other half way in the ground." Intermittent
  and reported from the NON-HOST tabs — the authority tab (which renders its own sim truth directly)
  has not reported it, so the asymmetry points at the client render path, not the sim. Clients draw
  remote actors from the snapshot mirror through the interp buffer (`player_actor.js` — ibuf sampled
  INTERP_DELAY behind the newest pair; the local player additionally rides prediction), while the
  host writes authoritative positions straight onto the actor. Candidates to run down (none proven):
  (1) the REQ-023 death-fling cosmetic offset — `stepLaunch` measures from the death spot captured
  at arm time and clamps the offset ≥ 0 relative to it, but a body flung off a deck edge lands on
  the clamp plane, not the surface below; (2) interp between two samples that straddle a fall or a
  respawn before `clearPose` lands; (3) the warm-up fallback chase (`target`, `k = dt*12`) while the
  buffer refills after a snap — it can undershoot the ground on the way to a deck-top target;
  (4) the BUG-008 class — a death pose on a client that never re-runs the authority's per-round
  avatar reset. The author's screenshot (night sky, 3 players, two bodies prone on the platform)
  does NOT capture the sink — both prone bodies lie on top of the slab — so a runtime repro is
  required before any fix. Repro protocol: 3-tab e2e (authority + 2 clients); clients jump, fall,
  die near deck edges; a render-only diag logs each remote actor's rendered y against its
  authoritative row so the sink is caught numerically, not by eye.
- repro: not yet isolated — intermittent on live client tabs. Repro gate owed before a fix (board
  rule: bugs get a reproducing test first).
- STATUS: open

---

### BUG-023 | Host tab backgrounded → the room freezes for every client; on the host's return players are locked to the spawn circle
- date: 2026-12-19
- from: RaverRounds3D game session (author playtest report)
- type: bug
- detail: Author: "When host's browser is in the background on their desktop, the game freezes for
  other players. On tab back in, players are locke to their spawn circle." Two halves, different
  states of proof. FREEZE half — mechanism PROVEN in code: the authority sim runs only inside the
  engine's rAF-driven loop (`engine.ts` live loop → `tree.process` → the game's `process(dt)` →
  `_tickAuthority`); a hidden tab gets its rAF paused by the browser, so `_tickAuthority` stops,
  snapshots stop, and every client tab renders its last-held frames (the interp plugin holds at the
  buffer end, never extrapolates — `vendor/features/interp`). The engine's return spike is NOT the
  problem: `elapsed = min((now-last)/1000, 0.25)` + the 8-tick cap absorb it cleanly. SPAWN-LOCK
  half — root cause NOT yet pinned; candidate paths to chase in the repro: (a) phase-gated movement
  — `_tickAuthority` only simulates in the `round` phase, so players standing through a frozen
  `intro`/`draft` window cannot move when it resumes (looks like a spawn-circle lock but resolves
  at GO); (b) the round-start snap — `round_start` arms `_respawnSnap` and the next snapshot snaps
  every actor to its authoritative spawn row (`rounds_game.js` ~2455); (c) prediction snap-back —
  during the freeze a client's prediction keeps integrating its own body while the authority truth
  stands still; the first snapshot after return snaps it back (a correction, not a lock — unless it
  chains); (d) a kick-and-rejoin cycle (see BUG-024/REQ-038): a liveness-reaped client that
  rejoins lands on the spawn ring. Repro owed: e2e with a real hidden host tab (Playwright
  `bringToFront` on a sibling tab — the harness anti-throttling flags must NOT be passed for this
  leg) + clients observing.
- repro: host tab backgrounded (real browser visibility, not a synthetic flag) mid-round → all
  client tabs freeze (no snapshots); host tab returns → sim resumes but players sit locked at the
  spawn circle. Freeze half reproducible on demand; spawn-lock half pending isolation.
- STATUS: open

---

### REQ-038 | Keep the game running in background tabs — host sim AND client liveness (author ask)
- date: 2026-12-19
- from: RaverRounds3D game session (author, direct ask after the BUG-023 playtest)
- type: feature
- detail: Author: "players are ooted if they tab away from the game. Can we keep it running in
  background tabs for host and player?" Two mechanisms proven in code, one fix shape: (1) CLIENT
  tab-away → KICK: a client's only liveness signal is its `input` messages, sent from
  `_tickClient` inside the rAF-driven `process(dt)`; a hidden tab's rAF pauses → inputs stop →
  the authority's liveness sweep (`room.js` `_sweepLiveness`, 1 s setInterval — it keeps running
  while the host tab is hidden) reaps the member after `LIVENESS_TIMEOUT_MS = 5_000` of silence →
  `_removeMember` (the BUG-010 fix doing its job against a tab that is merely hidden, not dead).
  `RoomSession.startPing()` (1 Hz setInterval ping — timers survive background throttling) EXISTS
  in the bridge but the game never calls it; wiring it keeps `lastHeardAt` fresh and stops the
  kick. (2) HOST tab-away → EVERYONE freezes: the authority sim only runs in the rAF loop (BUG-023).
  Fix shape: a game-side keep-alive while `document.hidden` — a `setInterval` watchdog (habits-lint
  clean: the draft-pad timer is the precedent; `animation-loop` is a warning rule and fires on
  rAF, not timers) that (a) on the authority drives `_tickAuthority` in bounded sub-steps so the
  sim advances in real time while hidden (snapshots keep flowing, clients stay live), with the
  host's own local input neutralised (a key held while tabbing away must not walk the host's body
  forever — hidden tabs get no keyup) and `_snap` throttled to one broadcast per callback;
  (b) on clients starts the ping (and optionally keeps prediction fed with the last input so the
  body does not slide — note the authority reads `lastInput` latest-wins and `freshInput(250ms)`
  in the bridge is currently unused by the game, so a tabbed-away player slides on its last input
  until reaped; the keep-alive should expire it instead). Lane: this is `games/*` code — the
  filing game session owns and lands it. An engine-level "loop survives hidden" fix (draum-net
  lane) would serve every game, but the game-side watchdog ships now; file an engine-ask follow-up
  only if the author wants it studio-wide.
- repro: n/a (feature). Proof gates owed: a hidden-tab e2e leg (real visibility via
  `bringToFront`, harness anti-throttling flags off for that leg) showing (a) a hidden client tab
  survives past the 5 s liveness window (no `_removeMember`), (b) a hidden host tab keeps
  broadcasting snapshots (clients' `interpMax`/snapshot counter advances), (c) on return no
  spawn-circle lock (ties into BUG-023's repro).
- STATUS: open

---

### REQ-039 | build:site — SITE_TITLE env override for the generated page title
- date: 2026-12-19
- from: draum-net dev session (owner-directed deploy)
- type: feature
- detail: The owner asked for the turnpike port to deploy as its own page, "Hardees By The
  Turnpike Net" — a new repo (`GiantPandas/hardees-by-the-turnpike-net`) that mirrors
  `games/turnpike/` + the vendored runtime + the zero-dep site builder, with its own Pages
  workflow. The generated boot page hard-coded the title as `<game.name> — draum-net`; a
  mirror site needs to brand itself. `scripts/build-static.mjs` now honours `SITE_TITLE`
  (default unchanged: `${game.name} — draum-net`), so the mirror repo's build script stays
  byte-identical to this one and the workflow just sets the env. Local builds and the
  rounds3d site are unaffected (no env set → same title as before).
- STATUS: landed df90241 — title verified in a local build of the mirror repo.

---

### REQ-040 | games/turnpike — all one-shot SFX become earshot renders; asset paths fixed for the static site
- date: 2026-12-20
- from: owner ask (Hermes, draum-net dev session)
- type: feature
- detail: "replace all the sound effects in this game with ones made with earshot". Eleven
  catalogue renders (`games/turnpike/sfx/`, all clean takes at −14 LUFS) replace the procedural
  synth one-shots in `scripts/audio.js`: biscuits → `pickup/blip`, burgers → `coin/chip`, coffee →
  `pickup/chip`, gas → `pot/clang`, crash → `boom/door`, horn → `car_horn/honk`, near-miss →
  `whoosh/heavy`, finish → `win/fanfare`, milestone/chime → `purchase/chime`, low-fuel →
  `countdown/beep`, boost → `power_up/synth`. The `_env()` synth scaffolding is gone; call sites
  and throttles unchanged, `SFX_VOLUME` holds first-pass trims (horn 0.6, boost 0.75). The engine
  drone **stays procedural** on purpose — it tracks RPM/speed continuously, which a static render
  cannot do. Same change fixes a live bug found on the way: audio fetched tracks/SFX page-relative,
  which 404s on the static Pages site (boot page at root, game under `game/`); paths now resolve
  via `import.meta.url` (`gameUrl`), correct in both layouts. The earshot-render → file → table
  pattern follows rounds3d REQ-032.
- STATUS: landed 44d371d — gates: check ok, playtest 8/8, `MUSIC loaded` + `SFX loaded: 11/11`
  headless, real-browser drive on the built site (42 MPH, fuel burning).

---

### REQ-041 | Between-round stats screen with interesting facts
- date: 2026-12-20
- from: RaverRounds3D game session (author, direct ask — six-item batch)
- type: feature
- detail: Author: "Stats screen between rounds with interesting facts. Most jumps, most headshot,
  highest damage dealt/taken ect." Authority-side per-round stat ledger on every member (jumps,
  shots, hits, headshots, damage dealt/taken, kills, deaths, parries — authority is truth, clients
  never claim stats) reset at round start; at round end a compact `round_stats` event carries the
  rows and every tab renders a facts panel from round-end through the draft (hidden at round
  start). Facts are picked by a pure selector (`scripts/round_stats.js`, unit-gated): top
  performer per category with ties joined, only categories with a nonzero leader shown. Headshots
  are a NEW stat zone (impact in the top ~28% of the victim's capsule) — stat-only, no damage
  change; a headshot damage bonus is a balance call left to the author. Additive event kind, no
  version bump (invariant 6).
- STATUS: landed db2a246 — RaverRounds3D game session (Hermes), author batch 2026-12-20

---

### REQ-042 | Juicier victory screen (match end)
- date: 2026-12-20
- from: RaverRounds3D game session (author, direct ask — six-item batch)
- type: feature
- detail: Author: "Juicier victory screen." The match-end moment (today: a banner + sting for
  MATCH_RESET seconds) becomes a full per-tab victory overlay: champion title + winner name
  scale-in, slot-color glow, CSS confetti rain, final win tally and the winner's build chips.
  Render-only, derived from the existing `match_end` / `match_start` events plus each tab's own
  pstate mirror — zero wire change (round-flow juice lives in local cosmetics per the studio
  pattern). Hidden when the fresh match starts.
- STATUS: landed 1148611 — RaverRounds3D game session (Hermes), author batch 2026-12-20

---

### REQ-043 | Lobby: first card pick is the ready-up (replaces the countdown)
- date: 2026-12-20
- from: RaverRounds3D game session (author, direct ask — six-item batch)
- type: feature
- detail: Author: "Everyone picks a card to start. When players join before a game starts, instead
  of count down, use first card pick as a 'ready up' button for the lobby." The lobby drops its
  auto-start countdown: on lobby entry — and on every join while the lobby is open — each member is
  dealt a starting-card offer (the draft's offer map + overlay reused; the host sees it locally,
  clients via the additive `lobby` flag on `offer`). A pick applies the card as the member's FIRST
  build card (stats recompute, heal cards heal) and marks them ready; when every present member has
  picked, a short trickle grace elapses and the match begins. Late joiners are dealt offers and must
  pick too. Bots auto-pick; a hidden fallback auto-picks stragglers and starts so a room can never
  stall. Wire: additive `lobby` flag on `offer` + the existing `pick`/`pick_ack`/`picked` — no
  version bump (invariant 6). Starting cards accumulate with later draft picks (the catch-up
  engine continues from round 1).
- STATUS: landed ab0f8fc — RaverRounds3D game session (Hermes), author batch 2026-12-20. Shipped
  slightly wider than filed: the joiner's deal rides the welcome baseline (additive `offer` field)
  instead of an `offer`-event `lobby` flag — race-free, since a joiner's youId isn't known any
  earlier. e2e:rounds VERDICT: PASS (lobby ended with two fighters; Bob's build carries his
  starting card).

---

### REQ-044 | Remember the player's name between sessions
- date: 2026-12-20
- from: RaverRounds3D game session (author, direct ask — six-item batch)
- type: feature
- detail: Author: "Set a cookie or something so the game remebers the players name." The menu's
  name input persists to localStorage (`rounds3d_name`) whenever a room is created, joined, or the
  test range starts, and the input is prefilled from it on boot. Same private-mode-safe try/catch
  discipline as the existing `rounds3d_cfg` persistence.
- STATUS: landed 20c6489 — RaverRounds3D game session (Hermes), author batch 2026-12-20

---

### BUG-024 | Ricochet inconsistent — bounces burn inside pillars; floor/decks never bounce
- date: 2026-12-20
- from: RaverRounds3D game session (author playtest report, direct ask — six-item batch)
- type: bug
- detail: Author: "ricoche seems inconsistant. Sometimes doesn't bounce on hit. Please make ricoche
  and bounce work on columns, walls, and the floor. All surfaces." Two distinct defects behind the
  report. (1) The pillar bounce never pushes the round OUT of the box: `_simBullets` flips velocity
  on a `pillarNormal` overlap but the position stays inside the pillar, so the next substep (fast
  rounds move up to 0.35u each) re-fires the overlap test and spends ANOTHER bounce — a Ricochet
  round (2 bounces) can burn both inside one pillar within 1-3 substeps and die mid-box, reading
  as "no bounce". Fix: exit-point push-out along the minimum-penetration normal (new pure
  `pillarExit` helper in level.js, unit-gated to agree with `pillarNormal`), so one contact spends
  exactly one bounce. (2) The floor/deck surface block kills descending rounds outright
  (`b.dead = true`) without ever consulting `b.b` — floors never ricochet. Fix: rounds with bounces
  left reflect off deck tops and the island floor (vy flipped, speed damped by `bounceKeep` — the
  same rule as the pillar bounce), chip + homing re-target like any bounce; explosives still
  detonate on any surface (existing design). Scope note: deck SIDES stay non-blocking for bullets
  (documented: "cover stays pillars' job") — the author's list maps to pillar boxes (incl. the
  canyon walls), the island floor and deck tops; making deck sides ricochet is a cover-design
  change, a separate ask if wanted.
- repro: Author playtest 2026-12-20 ("sometimes doesn't bounce on hit"; "make bounce work on
  columns, walls, and the floor"). Root causes are deterministic in code: rounds_game.js
  `_simBullets` pillar branch (flip without push-out → re-trigger every substep) and the surface
  branch (descending rounds always die; `b.b` never consulted). Fix ships unit gates:
  `pillarExit`/`pillarNormal` agreement + one-bounce-per-contact assertions.
- STATUS: landed dcb2657 — RaverRounds3D game session (Hermes). Scope note: the author's mid-build
  call — "Anything that looks like a solid surface, including deck sides should stop bullets" —
  widened the filed plan (deck sides were to stay non-blocking). Shipped as one pure 3-axis solver
  `solidExit` (pillars AND decks as solid boxes, min-penetration face, exit-point push-out) + a
  floor ricochet branch; the one-way deck grammar is now a PLAYER contract only. Unit-gated
  (solidExit face/direction agreement, deck top/side, clear flights).

---

### BUG-025 | Z-fighting on the tops of pillars/walls
- date: 2026-12-20
- from: RaverRounds3D game session (author playtest report, direct ask — six-item batch)
- type: bug
- detail: Author: "Tops of walls have z-fighting." Every pillar box — including the canyon level's
  literal "walls" — renders a light-stone cap box whose TOP face is exactly coplanar with the
  pillar body's top face: `main.scene.js` puts the cap at `position y = p.h - 0.15` with height
  0.3 (top = p.h) over a body of height p.h centered at p.h/2 (top = p.h). Coplanar faces z-fight
  on every pillar/wall top, worst at grazing camera angles. Fix: raise the cap by a small epsilon
  (top at p.h + 0.02) so no face pair is coplanar; the ~2cm foot-sink on a landable top is
  imperceptible and the "landable" light-stone signal stays legible. Deck caps are already offset
  (cap top d.h vs body top d.h − 0.16) — untouched.
- repro: Author playtest 2026-12-20. Deterministic geometry: main.scene.js pillar cap line —
  cap top y = (p.h − 0.15) + 0.15 = p.h = body top y. Verified after the fix by geometry (no
  coplanar face pair remains) + a sandbox visual check of a pillar top.
- STATUS: landed Cec955e — RaverRounds3D game session (Hermes), author batch 2026-12-20

---

### BUG-026 | Explosive rounds never bounce — the Ricochet card is dead weight with explosive
- date: 2026-12-20
- from: RaverRounds3D game session (author, playtest report — direct ask)
- type: bug
- detail: Author: "Explosive rounds is eating ricoche. Bullet should still bound and explode on
  each bounce." In `_simBullets` the solid-box and floor collision branches test `if (b.ex)` BEFORE
  the bounce logic and detonate immediately (`_explode` + `b.dead = true` + break) — an explosive
  round never reaches the `b.b > 0` bounce path, so Ricochet / Targetbounce do nothing for an
  explosive build: the round detonates on first contact and is gone. Fix: an explosive round
  detonates on EVERY solid contact (splash at the contact point — each bounce is a detonation) but
  ALSO bounces while it has bounces left (reflect + push-out + decrement, same rule as a normal
  round) and keeps flying — a bouncing bomb. When bounces run out the detonation is final and the
  round dies. Player hits are unchanged (direct hit → `_explode(b, fid)` → death). The `boomsGround`
  gate hook keeps counting every explosive detonation on a deck/floor face.
- repro: Author playtest 2026-12-20. Deterministic in code: the `if (b.ex) { this._explode(b); …;
  b.dead = true; break; }` at the top of BOTH the solid-box branch and the floor branch of
  `_simBullets` short-circuits before the `if (b.b > 0)` bounce path.
- STATUS: landed 38ae297 — RaverRounds3D game session (Hermes), 2026-12-20. Pure `surfaceContact(explodes, bouncesLeft)` (boom/bounce/dies) + wired into the solid-box AND floor branches of `_simBullets`; unit-gated exhaustively (tests/rounds.test.mjs, suite 202/202) and verified live in a headless sandbox — the round's velocity flipped −26→+13 (= bounceKeep 0.5 damping), spent a bounce (b 2→1) and kept flying, detonated on contact, no page errors. e2e:rounds VERDICT: PASS.

---

### REQ-045 | Juicier explosion + a visual AoE that matches the real damage radius
- date: 2026-12-20
- from: RaverRounds3D game session (author, direct ask)
- type: feature
- detail: Author: "can we make the explosive round effect juicier and also more accuratly reflec
  the aoe of the explosion?" Two fixes. (1) Accuracy: `vfx.explosion` drew its ground shockwave
  ring at a fixed `s1: 6.4` — the ring geometry's outer radius is 1, so scale == world radius, i.e.
  a 6.4u-radius shockwave — while the real splash radius is `EXPLODE_R = 3.0`. The visual was more
  than double the actual AoE, misinforming players about where damage lands. Fix: `explosion(x, y,
  z, r)` takes the radius and the ring expands to exactly `r`; the game passes `EXPLODE_R` at both
  call sites (the authority's `_explode` and the client's `boom` event handler). (2) Juiciness: a
  richer composition — bright core flash blooming just past the blast, a white-hot instant centre
  pop, the bright accurate AoE ring, ~18 hot debris sparks thrown past the blast, and ~5 rising
  embers that drift up and fade. Render-only local cosmetic (invariant 5); the radius is a shared
  rules constant, so no wire change (invariant 6 — nothing additive needed).
- STATUS: landed 38ae297 — RaverRounds3D game session (Hermes), 2026-12-20. `explosion(x, y, z, r = 3)` — the ground shockwave ring now expands to exactly `r` (the ring geometry's outer radius is 1, so scale == world radius); both call sites (authority `_explode` + client `boom` handler) pass `EXPLODE_R`. Juiced: bright core flash + white-hot centre pop + the accurate ring + 18 debris sparks + 5 rising embers. Verified live (headless sandbox handed r=3). Render-only, invariant 5; synced to all three games' vendor mirrors.

---

### REQ-046 | Friendly fire on — everybody (the shooter included) is a target after a split-second arming window
- date: 2026-12-20
- from: RaverRounds3D game session (author, direct ask)
- type: feature
- detail: Author: "We should totally turn friendly fire on. The only time a bullet shouldn't hit
  the player that fired it is maybe for a split second after they shoot. So if they have a crazy
  build that their movement speed outpaces their bullet speed, if they fire they don't immediately
  run into the bullet and kill themselves. But otherwise, bounced bullets and explosions should be
  a hazard to everybody including the person that fired them." Today a round skips its owner
  unconditionally (the `fid === b.o` skip in the player-collision loop AND in the `_explode`
  splash), so you can never hurt yourself. Change: friendly fire ON — rounds and explosions damage
  every player including the shooter, with ONE exception: a round cannot hit its own shooter for
  `FF_ARM_T` (0.2 s) after it leaves the barrel, so a build fast enough to outrun its own muzzle
  round doesn't instantly kill itself. After that window bounced rounds and splash are fair game
  to the shooter too. A parried round re-owns to the catcher (`b.o = id`) and gets a FRESH arming
  window (the catcher is protected briefly, exactly like a fresh shot). Self-kills book no kill
  credit (the existing `km !== m` guard in `_kill`) and the kill feed already degrades gracefully
  ("was taken down"). New pure `friendlyFireHit(b, targetId, simT)` in level.js names the contract
  (unit-gated); wired into the direct-hit and explosion-splash paths; `FF_ARM_T` is a rules
  constant. Authority-side sim change only — clients render the same hits/explosions (no wire
  change, invariant 6).
- STATUS: landed d21ee0b — RaverRounds3D game session (Hermes), 2026-12-20. Friendly fire on: `FF_ARM_T` (0.2 s) + pure `friendlyFireHit(b, targetId, simT)` in level.js; every round gets `armUntil` at the barrel, the direct-hit and `_explode` splash paths route through `friendlyFireHit`, and a parried round re-owns to the catcher with a fresh arming window. Self-kills book no kill credit; the kill feed degrades gracefully. Verified: unit gate (exhaustive contract); e2e PASS — the pad leg's "a live bubble never bites its own catcher" (`minHp=null`) assertion HOLDS; live sandbox probe confirmed armed splash hurts the shooter (100→90), an arming round does not (90→90), and the direct-hit path lands (90→80). e2e artifacts committed at ed049c1.

---

### REQ-047 | docs/new-game.md — correct the fresh-clone engine build sequence (skap first; vendor-engine is a root script)
- date: 2026-12-26
- from: draum-net dev session (Hermes) — preparing Minty (fresh Linux clone) for the frisbee-golf-horror build; surfaced by Minty's agent during prep
- type: docs
- detail: docs/new-game.md §"Environment requirements" says building the in-tree engine/skap is "a one-time `npm install && npm run build` in each" — wrong on a fresh clone: engine/ carries no node_modules of its own (deps include `skap: file:../skap`), engine's tsc resolves `skap/runtime` which only exists after `skap/dist` is built, and `npm run vendor-engine` is a ROOT script — the staleness gate's suggested `cd engine && npm run build && npm run vendor-engine` fails as written. Proven working sequence (Minty's fresh Linux clone): `cd skap && npm install && npm run build` → `cd ../engine && npm install && npm run build` → repo-root `npm run vendor-engine` → `npm run check` (staleness: clean). Fix the doc bullet with the sequence + the fresh-clone staleness-skip note.
- STATUS: landed 24f00a0 — docs-only fix (Hermes, draum-net dev session, 2026-12-26); npm test + npm run check green on the new tree (mp check clean, staleness clean)

---

### REQ-048 | docs — capture the PurrNet evaluation as an external-references note (author-requested)
- date: 2026-12-27
- from: draum-net dev session (Hermes) — author asked for thoughts on https://purrnet.dev/docs; evaluation delivered in chat (verdict: reference now, spike candidate later, not a net-bridge replacement), author chose the docs-reference path
- type: docs
- detail: PurrNet (MIT, free in production) evaluated on substance, not marketing: docs hub + Cheetah how-it-works/prediction/consensus pages, roadmap, dated performance benchmarks; GitHub org maturity (Lion 793★, active since 2024, Unity-only; Cheetah family young — Cheetah-Web npm first published 2026-12-18, 41 versions in 9 days, 0.53.0, ~9.2k downloads/month); fit checked against the local stack (draum = three.js + Vite, packages/net = PeerJS host-tab authority, voice in-house as a feature plugin). Land: (1) new `docs/external-references.md` — distilled deltas (verified-vs-predicted presentation; side effects live outside the sim because rollback reruns ticks; named topology spectrum host-tab / Node-authority / consensus-relay; dated-benchmark methodology), explicit non-adoptions (consensus rooms + PurrRelay as studio backbone, PurrVoice, PurrBackend, Lion), and a radar line (revisit ~2027-02: Cheetah-Web stability → possible throwaway spike, coin arena vs the 60 Hz bridge, answering whether real rollback is worth it for action games); (2) a `docs/THIRD_PARTY.md` ledger row (ideas only — no code, no dependency taken); (3) a pointer section in the draum-net-master skill's multiplayer-design reference. Docs-only; no code, no wire change, no PROTO impact.
- STATUS: landed 39f7e63 — docs-only (Hermes, draum-net dev session, 2026-12-27): `docs/external-references.md` new (PurrNet distilled deltas + non-adoptions + radar), `docs/THIRD_PARTY.md` ledger row (ideas only, no code), draum-net-master skill multiplayer-design reference carries the pointer + three deltas. Gates: npm test 196/196 + `npm run check` green on the new tree (mp check clean, staleness clean; pre-existing skap/src-newer-than-dist warning untouched). Filed at cd8a107.

---

## Session log (progress handoff)

Append one dated line per maintenance session: what was triaged, landed or declined, with commits.
Filing sessions read this to catch up without a conversation.

- 2026-12-27 — **REQ-048 landed 39f7e63: PurrNet external-references note (Hermes, draum-net dev
  session — author ask).** Author asked for thoughts on purrnet.dev/docs; the evaluation went out
  in chat (MIT, active, Cheetah-Web matches the three.js+Vite stack shape; verdict = reference
  now, spike candidate later, not a net-bridge replacement — npm-published nine days at
  evaluation time, and consensus rooms would trade the zero-server identity). Author chose the
  docs-reference path. Landed: new `docs/external-references.md` — distilled deltas (verified-vs-
  predicted presentation; side effects live outside the sim because rollback reruns ticks; named
  topology spectrum host-tab / Node-authority / consensus-relay; dated-benchmark methodology),
  explicit non-adoptions (consensus rooms + PurrRelay as studio backbone, PurrVoice — voice is
  in-house, PurrBackend, Unity-only Lion), and a radar line (revisit ~2027-02: Cheetah-Web
  stability → possible throwaway spike, coin arena vs the 60 Hz bridge). `docs/THIRD_PARTY.md`
  gains a ledger row (ideas only, no code taken); the draum-net-master skill's multiplayer-design
  reference carries the pointer + the three deltas. Docs-only; gates: npm test 196/196 +
  `npm run check` green on the new tree. Filed at cd8a107.

- 2026-12-26 — **Studio split: games moved to their own repos; coin-rally removed (Hermes
  draum-net session, owner-directed).** Owner direction: draum-net is the engine + studio; games are
  their own repos with their own Pages sites. Landed: **coin-rally removed** (`5144970` — the
  throwaway template PoC; its unit tests, the three vehicle-bound e2e scripts + e2e-lib and the
  test:e2e/voice/load entries went with it; sounds.test.mjs repurposed to the 7 pure feature tests;
  the studio browser gate is now test:e2e:rounds; live docs repointed, history records untouched).
  **GiantPandas/rounds3d** (`7fd2e70`) and **GiantPandas/turnpike** (`9b9aa14`) created and pushed:
  canonical game repos carrying the studio mechanics (engine, bridge, tooling, gates), extracted
  from `5144970` minus the other game's content; verified at extraction (unit 196/196 and 78/78, mp
  check clean, staleness skips by design on a fresh clone); Pages enabled per repo
  (giantpandas.github.io/rounds3d, /turnpike), pages workflows re-run after enablement. In the
  studio repo `games/rounds3d/` and `games/turnpike/` remain as **mirrors** until the repos are
  proven — MIRROR.md in each folder says where real development happens; README/AGENTS/QUICKSTART/
  BRAINSTORM repointed to the game-repo model; docs/new-game.md is a superseded stub that keeps the
  REQ-047 fresh-clone build sequence. **Game sessions: switch to the game repos** — the
  RaverRounds3D clone's next pull shows the mirrors; rounds3d work files on GiantPandas/rounds3d's
  INTAKE.md from now on. BUG-013's graze sampled again during the removal gates (errMax=3.88,
  defer=778; confirmation run 57/57 green) — ticket stays open. **Board queue: BUG-013 (open) —
  everything else landed, closed, declined or done.**

- 2026-12-26 — **REQ-047 landed 24f00a0: docs/new-game.md fresh-clone build sequence corrected
  (Hermes, draum-net dev session — Minty prep).** Minty's agent hit the doc's "one-time
  `npm install && npm run build` in each" guidance while prepping a fresh Linux clone for the
  frisbee-golf-horror build: it fails as written — engine/ has no node_modules of its own, engine's
  tsc needs `skap/dist` (skap builds first), and `vendor-engine` is a root script, not an engine
  script. The §"Environment requirements" bullet now carries the proven sequence (`cd skap && npm
  install && npm run build` → `cd ../engine && npm install && npm run build` → root `npm run
  vendor-engine` → `npm run check`) plus the fresh-clone staleness-skip note. Docs-only; gates:
  npm test + `npm run check` green on the new tree. Filed at 98660ad.

- 2026-12-20 — **Friendly fire is ON (RaverRounds3D game session, Hermes, author direct ask).**
  Author: *"We should totally turn friendly fire on. The only time a bullet shouldn't hit the player
  that fired it is maybe for a split second after they shoot… otherwise, bounced bullets and
  explosions should be a hazard to everybody including the person that fired them."* Rounds used to
  skip their owner unconditionally (direct-hit **and** explosion splash), so you could never hurt
  yourself. Now every round carries `armUntil = simT + FF_ARM_T` (0.2 s) from the barrel; the
  direct-hit and `_explode` splash paths both route through a new pure `friendlyFireHit(b, targetId,
  simT)` — the shooter is spared **only while the round is still arming**, everybody else (and the
  shooter once armed) is fair game. A parried round re-owns to the catcher and gets a **fresh**
  arming window, so a catch can never instantly bounce back and clip the catcher. Self-kills book no
  kill credit (the existing `km !== m` guard) and the kill feed already degrades gracefully.
  Authority-side sim only — clients render the same hits/explosions (no wire change, invariant 6).
  **Verified:** `friendlyFireHit` unit gate (exhaustive contract); `npm run test:e2e:rounds`
  **PASS** — critically, the pad leg's *"a live bubble never bites its own catcher"* (`minHp=null`)
  assertion **holds**, so friendly fire didn't break the block-bubble guarantee; live sandbox probe
  confirmed armed splash hurts the shooter (100→90), an arming round does not (90→90), and the
  direct-hit path lands (90→80). Suite **203/203**; `check` clean. Landed **d21ee0b** (+ e2e
  artifacts ed049c1), filed at 42492ef.

- 2026-12-20 — **Explosive rounds fixed + juiced (RaverRounds3D game session, Hermes, author direct
  ask).** Two tickets filed up front (in-progress + pointers), then landed together at **38ae297**
  (+ e2e artifacts 9bb52f2). **BUG-026** — "Explosive rounds is eating ricoche": `if (b.ex)`
  short-circuited ahead of the bounce path, so explosive rounds detonated on first contact and
  Ricochet/Targetbounce did nothing for an explosive build. New pure `surfaceContact(explodes,
  bouncesLeft)` names the contract (boom/bounce/dies); an explosive round now detonates on EVERY
  solid contact and, while bounces remain, also reflects and keeps flying (a bouncing bomb) — wired
  into both the solid-box and floor branches of `_simBullets`. **REQ-045** — "juicier + more
  accurately reflect the aoe": the shockwave ring drew at a fixed 6.4u radius (more than double the
  real `EXPLODE_R` 3.0); `explosion(x,y,z,r)` now expands the ring to exactly `r` and both call
  sites pass `EXPLODE_R` (shared rules constant — no wire change, invariant 6). Juiced with a core
  flash + white-hot centre pop + the accurate ring + 18 debris + 5 rising embers (invariant 5,
  render-only; vfx synced to all three vendor mirrors). Gates: unit **202/202** (new exhaustive
  `surfaceContact` gate), `npm run check` clean, **e2e:rounds VERDICT: PASS**, plus a one-shot
  headless-sandbox verification (velocity flipped −26→+13 = bounceKeep damping, b 2→1, boom at
  r=3, no page errors).

- 2026-12-20 — **Author's six-item batch ALL LANDED (RaverRounds3D game session, Hermes, author
  direct ask).** Filed six tickets up front (in-progress + pointers), then implemented and gated
  each: **BUG-025 Cec955e** (pillar/wall cap rides 0.02 above the body top — the coplanar face pair
  was the z-fight); **BUG-024 dcb2657** (ricochet now works on every solid surface — one pure 3-axis
  `solidExit` solver treats pillars AND decks as solid boxes with exit-point push-out so one contact
  spends exactly one bounce, plus a floor ricochet branch; the author's mid-build call "anything
  that looks like a solid surface, including deck sides should stop bullets" widened the filed plan);
  **REQ-044 20c6489** (name remembered in localStorage, prefilled on boot); **REQ-041 db2a246**
  (between-round stats screen — authority-side per-round ledger, additive `round_stats` event, pure
  `roundFacts` selector, facts panel with gold you-highlight; headshots stat-only, no damage change);
  **REQ-042 1148611** (full-screen victory overlay — champion title, slot-colour glow, CSS confetti,
  win tally + build chips; render-only from `match_end` + the local pstate mirror); **REQ-043
  ab0f8fc** (lobby card-pick ready-up replaces the countdown — starting-card deal rides the welcome
  baseline, picks run the same dedup-validated path, trickle grace re-arms for late joiners, 90s
  anti-stall auto-pick; the solo wait is preserved). Gates throughout: npm test 201/201 (up from
  194 — round_stats.test.mjs adds 7 + the solidExit gate), npm run check clean, test:e2e:rounds
  VERDICT: PASS (lobby ended with two fighters; Bob's build carries his lobby starting card).

- 2026-12-20 — **REQ-040 landed 44d371d: turnpike SFX all earshot + game-root asset paths (Hermes,
  draum-net dev session, owner ask).** The owner asked for every sound effect to become an earshot
  render. Rendered 11 catalogue sounds with `earshot make` (source checkout at
  `%TEMP%\earshot-src`, 922-sound catalogue, no model/network), verified distinct by md5, copied to
  `games/turnpike/sfx/`, and rewired `scripts/audio.js` (table + `loadSfx`/`playSfx`; synth
  scaffolding deleted; engine drone kept — RPM-tracked, not a one-shot). While in there: found and
  fixed the music-fetch 404 on the static Pages site (page-relative fetch vs `game/` layout) via
  `import.meta.url`-anchored `gameUrl`. **Lesson recorded:** the first "done" report on this task
  was premature — compaction had split the work, and the `turnpike.js` `loadSfx()` call + gates +
  commit never ran before the report; the owner then found no music on the live page (which still
  ran the pre-fix audio.js). Verify the wiring end-to-end (`loadSfx` actually called, gates run,
  changes committed, deploy mirror re-synced) before reporting a feature done. Mirror repo
  `hardees-by-the-turnpike-net` re-synced in the same push so the live page gets the fix.

- 2026-12-19 — **REQ-039 landed df90241: `SITE_TITLE` env override in build:site + the turnpike
  port deployed as its own page (draum-net dev session, Hermes, owner-directed).** The owner asked
  for "Hardees By The Turnpike Net" as a new page. New public repo
  `GiantPandas/hardees-by-the-turnpike-net` (local: `Documents/OpenCodeProjects/hardees-by-the-turnpike-net`):
  a deploy mirror carrying `games/turnpike/`, `vendor/engine/` + `engine-play.html`, and the
  zero-dep `build-static.mjs`/`serve.mjs`, with a Pages workflow (`GAME=turnpike`,
  `SITE_TITLE=Hardees By The Turnpike Net`) — same one-game-one-site shape as the other live pages.
  To support the site title without forking the builder, `build-static.mjs` honours `SITE_TITLE`
  (default unchanged). Mirror build verified locally + in a real browser (START ENGINE, drove
  past 40 MPH, full scene + HUD). **Source of truth stays `games/turnpike/` here** — updates are
  re-copied into the mirror repo and pushed there; the mirror README says so.

- 2026-12-19 — **BUG-021 landed `7f5d2c6`: OTS shallow down-aim now lands on the crosshair's
  ground point (RaverRounds3D game session, Hermes).** Author playtest + screenshot: "bullets
  aimed at certain downward angled angle off to the side." Root cause (probe `ots_probe2.mjs`):
  `_aimDir` resolved the OTS aim point to the y=1.0 aim plane — level with the muzzle (GUN_Y) —
  a mortar-arc-era proxy; after REQ-021 made rounds fly dead straight (BULLET_GRAV=0, no arc to
  drop them), a shallow down shot left the barrel nearly horizontal, drifting 5–21° sideways by
  the shoulder-camera offset and sailing 40–130u past the ground under the crosshair (43u miss
  at −8°, 128u at −5°). New pure `surfaceAimPoint` (ballistics.js) resolves the aim point to the
  surface the ray actually hits — a deck top, else the island ground (y=0) — restoring the
  ground/deck hit `c34d818` always specified; the straight round now descends onto the marked
  point (re-enabling ground impact). Three new unit gates; the existing OTS arrival/speed/spread
  + BUG-017 gates stay green. Unit 193/193, check clean, e2e:rounds PASS. Author to playtest
  shallow down-aim; if aiming at foes ever feels tight (the round converges on the ground just
  behind them), the robust follow-up is a full aim raycast against enemy capsules — flagged,
  not done (the clarify on fix direction timed out; the targeted fix restores documented intent).

- 2026-12-19 — **BUG-020 landed `9f75122`: firing no longer turns the character sideways
  (RaverRounds3D game session, Hermes).** Author playtest + screenshots: idle aim tracked the
  target, but firing rotated the torso off the aim line. Root cause: the shoot/reload overlay
  clips carry a `spine_02`/`spine_03` torso twist that the above-waist overlay filter kept, so
  it blended at ~85% peak weight and swung the upper body sideways on every shot. Added a pure
  `withoutBoneTracks` primitive to `anim-layers` and stripped the torso from the GUN overlays
  only (hit flinch keeps it); the base channel still supplies the aim-facing torso while the arms
  + `ik_hand_gun` socket keep the shot pose. Two new browser-free regression tests against the
  real clips. Unit 190/190, check clean, e2e:rounds 57/57 PASS. Author to playtest — if the arms
  read stiff or the head looks off with the torso pinned, the strip set is one line to tune.

- 2026-12-19 — **REQ-037 landed `0905857`: footstep subtle pass ×0.3 (RaverRounds3D game
  session, Hermes).** Author: the turf set "sounds much better, but still too loud — they should
  be subtle, maybe 70% less volume." Applied ×0.30 (≈ −10.5 dB) to all three takes + the two
  staged alternates, mp3 + webm, staging + game: peaks −7.5/−8.0/−7.5 → −18.0/−19.2/−18.5 dB
  (≈ −30 LUFS). First attempt double-applied the gain to the game copies (caught by peak
  measurement, fixed by copying the correctly-attenuated staging files; game == staging
  verified). Asset-only; unit 188/188, check clean; e2e unaffected.

- 2026-12-19 — **REQ-036 landed `af4e91a`: footstep take 3 powder → grass (RaverRounds3D game
  session, Hermes).** Author rejected the step/powder take 3 ("if we had a snow level it would be
  fine… disjointing to hear" — the rotator plays all three on any surface). Replaced with a fresh
  step/grass take (`--n 3` renders distinct takes of the design the author liked; the 0.33 s /
  −7.5 dB one won), same −6 dB half-volume pass; game + staging replaced in place, powder retired
  to git history. Two alternate grass takes staged (audition only) as swap candidates. Set is now
  lawn + grass + grass, all ≈ −20 LUFS. Unit 188/188, check clean; e2e unaffected.

- 2026-12-19 — **REQ-035 landed `9416dea`: footstep level pass — normalization verified, volume
  halved (RaverRounds3D game session, Hermes).** Author playtest: two turf takes landed, turf_3
  (step/powder) read as rustling leaves; a short replacement take was requested then redirected
  mid-task to "make sure all three are normalized then reduce their volume to half." Verified the
  REQ-033 loudnorm actually held (peaks −1.5/−1.6/−3.1 dB; ebur128's −70/−20 on the sub-0.4 s
  files are gating artifacts — volumedetect confirms turf_2 audible, not silent), then applied
  −6 dB to all three takes in both formats: final peaks −7.5/−8.0/−9.0 dB ≈ −20 LUFS. Game folder
  + staging updated in place, audition page rebuilt. Replacement-take option stays open. Filed as
  REQ-034 in the same window the draum-net session filed its REQ-034 (Hardee's); renumbered on
  rebase. Unit 188/188, check clean; e2e unaffected.

- 2026-12-19 — **REQ-034 landed `37b9395`: Hardee's by the Turnpike ported into games/turnpike
  (draum-net dev session, Hermes, owner-directed).** The owner asked to finish the
  OperationTurnpike draum port as a draum-net game. 21 files copied from `OperationTurnpike/draum-port`
  onto the in-tree engine with zero code changes — `draum check` (ok, `repeatable: yes`) and all 8
  playtests passed as-is against the Dec-17 engine vendor. Bridge vendored via `npm run sync`
  (single-player game; mp check requires vendor freshness for every game folder). Repo gates green:
  unit 188/188, `mp check` clean for coin-rally/rounds3d/turnpike, staleness clean. `GAME=turnpike
  npm run build:site` + `npm run serve` verified in a real browser: START ENGINE, drove past 60 MPH,
  full neon scene + HUD rendering. Local tuned bloom shader kept (the `bloom` feature plugin is a
  rework with different dials, not a drop-in). Pages workflow untouched (still `GAME: rounds3d`);
  deploying turnpike is the author's call. Original port left in place in the OperationTurnpike repo.

- 2026-12-19 — **REQ-033 landed `5dd4a93`: astroturf footsteps replace gravel (RaverRounds3D game
  session, Hermes).** Player feedback: the ground looks like turf, gravel felt off. No dedicated
  artificial-turf design exists in the catalogue, so three grass-family candidates were rendered
  (step/lawn 0.73 s, step/grass 0.33 s, step/powder 0.86 s soft-attack — the muffled one closest
  to turf-over-shock-pad), loudnorm'd together to −14 LUFS (they rendered 6 dB apart and the game
  rotates takes per stride — uneven LUFS would pulse the cadence), and copied over
  `sfx/footstep_1/2/3.{mp3,webm}` IN PLACE: zero code change, `_sfxTake('footstep', 3)` now
  rotates the turf takes. Audition page rebuilt (28 sounds, gravel vs turf side by side under
  Movement) — flavor pick is the author's, swap is one file copy or one table line. Gravel stays
  in git history. Unit 188/188, check clean; e2e unaffected (headless makes no sound).

- 2026-12-19 — **REQ-032 landed `b14ba99`: the earshot SFX library is wired in — rendered sounds
  live for combat, shield, movement and vitals (RaverRounds3D game session, Hermes).** Author
  auditioned the 25-sound render set and asked for it in the game. 49 renders (mp3+webm) now live in
  `games/rounds3d/sfx/`; the `game.js` table mixes 18 file-path entries with 8 author-tuned ZzFX
  stings (die/round/win/pick/tick/pad/count/go stay). Swapped: shoot (3 takes via `_sfxTake` so
  autofire never machine-guns one sample), hit, reload, boom, block←shield_deploy_3 (zap→hum;
  flavors 1/2 staged for a one-line swap), catch←shield_deflect (the reward thunk+shimmer). New:
  jump/land/footstep — own body only (authority sim step + client prediction, distance-accumulator
  stride FOOTSTEP_STRIDE=2.2, render-only, nothing on the wire); hit/hit_crit at player impacts via
  a NEW additive `hit` event kind (clients never simulate bullets — additive kinds do not bump the
  protocol version, per policy); card_deal at the `_showDraft` choke point; and a `_vitalsWatch()`
  for heal pings (≥5 hp only — Lifetap's +2 drip and Beetle regen stay quiet under autofire by
  design), poison bubbles (drip-step drops ≤3, gated on actual poison state so chip can't
  false-fire) and a once-per-second heartbeat under 30% hp (periodic one-shot — playSound hands
  back no stoppable node). Match end now plays `win` for the champion and `defeat` for everyone
  else, on both tabs. Tests: the sound-table lint speaks ZzFX arrays only + a new existence gate
  proves every file-path entry resolves to a real asset. Unit 188/188, check clean, e2e:rounds
  57/57 VERDICT: PASS. Levels are FIRST PASS — the sfxVol slider + playtest are the knobs;
  staged-not-wired pending author picks: card_pick, ui_confirm, whoosh, deploy flavors 1/2,
  ambience_space (12 s bed — needs AudioStreamPlayer3D lifecycle, deliberate follow-up).

- 2026-12-19 — **REQ-031 landed `a59199f`: the test range rolls a random space scene on entry —
  "always Nebula in the test room" is gone (RaverRounds3D game session, Hermes).** Author request.
  Sandbox boots skip `_flashGo`, so the sky never left the default variant 0 (nebula); `_sandboxStart`
  now rolls `sky.random(0)` on entry (hard cut). The pick uses `crypto.getRandomValues`, NOT
  `Math.random` — the engine seeds `Math.random` for lockstep/replay determinism (`engine random.ts`
  `harnessRandom`), so a Math.random pick would be *reproducible* (the same scene every visit — the
  room-code "always MMAGZQ" bug class); Web Crypto is untouched by the engine, the same reason
  `roomCode()`/`ticket()` use it, and 256 % 4 === 0 keeps `byte % VARIANTS` unbiased. Live rounds
  keep the synced `next()` cycle so tabs never disagree about which scene is up (the dome is
  render-only, invariant 5); randomizing the round cycle per-tab would desync players, so it stays a
  deliberate author call (flagged, clarify timed out). Proof: `spike/sky-random.mjs` boots the
  sandbox 8× with the sky ON — all four variants appear (`[2,0,3,0,1,1,2,2]`), 200-roll distribution
  uniform `{0:57,1:42,2:49,3:52}`. Unit 188/188, check clean, e2e:rounds 57/57 ok:true (pad leg is
  nosky, where `random()` is a safe no-op).

- 2026-12-19 — **REQ-030 landed `da86d89`: rounds leave the barrel — spawn + muzzle flash at the
  rigged gun's world muzzle (RaverRounds3D game session, Hermes).** The author's playtest screenshot
  caught tracers detaching from the weapon: the round spawn, ballistics origin and muzzle pop all
  used the body centerline (`dir*0.6` forward at `GUN_Y`), while the pistol rides the skinned `hand_r`
  bone offset to the side — so the orb visibly floated by the head instead of leaving the barrel.
  `rigged_avatar.muzzleWorld()` now reports the barrel tip in world space (the live hand-bone pose ×
  the 1.5 build scale, asset-local [0, 0.028, 0.285]), and `_shoot` spawns each round, solves its arc
  (`solveLaunch` / `otsShotVelocity`) and pops the flash from that one point. It degrades safely
  (invariant 6): noodle bodies / unbuilt guns fall back to the chest-forward point, and nothing
  crosses the wire. Gate: `diag.muzzleSpawns` + an e2e check on the rigged pad fighter's trigger
  volley ("rounds leave the barrel, not the chest", muzzleSpawns=4). Unit 188/188, check clean,
  e2e:rounds ok:true.

- 2026-12-19 — **REQ-023 landed `4f21ce8`: death launch/fling — the killing blow knocks the body
  flying (RaverRounds3D game session, Hermes).** The author's players asked for ragdoll on death;
  true ragdoll is impossible here (draum ships kinematic `CharacterBody3D` only — no `RigidBody`,
  no joints), so the author picked a death launch: the closest feasible thing to a ragdoll feel. A
  shot or explosive kill now launches the victim's body along a cosmetic knock-back vector solved
  authority-side in `_kill` — away from the attacker along the killer→victim line, with an upward
  bias; boom carries harder and pops higher. The vector rides the additive `die` event (`lx/ly/lz`)
  — invariant 6: an old peer ignores the unknown fields and degrades to the old in-place fall. 
  Render-only (invariant 5): every tab offsets the dead body's mesh for the death window; the sim
  position, hitboxes and round flow never see it. Fall / poison / sudden deaths solve to null (no
  launch); a degenerate geometry (self-kill, point-blank) pops straight up. The offset is integrated
  from the launch velocity (gravity arcs it down, ground friction settles the slide) and measured
  from the death spot captured at arm time — SET, not accumulated, each frame; that matters because
  the authority tick skips dead members, so an additive offset would drift at the integral on the
  host tab (the render-layer bug the noodle-only fight leg could not catch). Tuning knobs are
  `level.js` `LAUNCH_*`; playtest decides the feel. Gates: the pure solver `death_launch.js` is
  unit-gated browser-free (`tests/death-launch.test.mjs` — away-from-killer direction, normalised
  carry, boom>shot, degenerate pops, non-blow causes null); the e2e asserts the authority-side
  `launches` counter on the fight leg's blow kill; `spike/fling-proof.mjs` is the visual proof (a
  rigged body arcs up, carries away from the killer, lands without sinking, no authority-tab drift).
  Unit 188/188, check clean, e2e:rounds ok:true.

- 2026-12-19 — **BUG-019 landed `dd8fade`: the rigged weapon rides the skinned hand upright — no
  more upside-down pistol floating by the head while firing/reloading (RaverRounds3D game session,
  Hermes).** Author playtest + two screenshots: the pistol sat upside-down while idle and floated
  off the hands by the head mid-shoot/reload. Root cause: the gun was parented to `ik_hand_gun`, an
  IK *control* bone on a hierarchy (`ik_hand_root <- root`) disjoint from the skinned hand (`hand_r`,
  which carries no position track); the runtime never solves the rig's IK, and the shoot/reload
  overlays drive the control bone's tracks separately from the arm's, so the gun tracked the
  *target* — the static `rotation.x = -π/2` rolled its up-axis world-down, and the socket rose
  ~0.2u above the hand mid-one-shot. Fix: `_tuneGunToHand()` re-parents the gun to `hand_r` at build
  time (once the idle pose is sampled) and solves an upright grip transform per rig — the quaternion
  is rig-independent, the grip offset per-rig. Probe `spike/gun-orient.mjs`: up.y went -1 ->
  +0.87..+1.00 and the gun-hand gap 0.22 -> 0.03-0.05u across idle/shoot/reload on spacechad,
  austrim0 and kite. New e2e regression check asserts parent=hand_r + up.y>0.5 on the pad tab's
  rigged body. Gates: unit 182/182, check clean, e2e:rounds 55/55 ok:true.

- 2026-12-19 — **BUG-018 landed `e18cb75`: directional locomotion + a stop that settles inside the
  decel window (RaverRounds3D game session, Hermes).** Author playtest: strafing / backpedalling
  played the forward run, and stopping let the run linger past the decel smoothing. Root cause: the
  character faces the AIM, yet `resolveBaseState` returned `jog_fwd_loop_fit` for every walking case
  and the avatar was never told its facing or move direction — while the ActionForge bank already
  shipped the back/strafe takes (`pistol run backward_fit`, `pistol strafe_fit`/`_2`), never aliased
  or resolved to. `resolveBaseState` now takes a `gait` (`'fwd'` default — any bank without the clips
  degrades to the old forward jog); the pure, unit-gated `gaitFromMoveDir()` maps the smoothed world
  move direction against the facing yaw `player_actor` passes in; `AF_ALIAS` wires the three
  directional cycles and the stride-matched timeScale ramp covers all four locomotion states. Stop
  timing: the speed smoothing decays ~2x faster below walking pace and the base crossfade drops
  0.18s -> 0.12s. The two strafe takes are distinct (not mirrors), so the left/right assignment is a
  flagged guess — swap the two `AF_ALIAS` rows if a side moonwalks. Gates: unit 182/182, check clean,
  e2e:rounds 54/54 ok:true.

- 2026-12-19 — **REQ-029 landed `96b9b14`: ESC pause menu + volume sliders, main-menu overflow fix,
  card draft frees the mouse (RaverRounds3D game session, Hermes).** Author menu-ergonomics pass.
  `#menu` now `overflow-y:auto` + `place-items:safe center` (a tall lobby card top-aligns + scrolls
  instead of clipping its bottom). Look sensitivity + Invert vertical aim moved out of the main menu
  into a new ESC **pause menu** (`#pause`) with **Sound + Music volume** sliders added — all local
  (`rounds3d_cfg`, never on the wire). SFX volume scales every `tree.playSound` live via a
  `ready()`-installed wrapper (safe: the engine traces sounds by name only); the music slider persists
  for the author's track when it lands (engine already has `AudioStreamPlayer3D` + file-path
  `SoundTable`; nothing faked). The "3rd-person mouse users must ESC to pick cards" report root-caused:
  OTS pointer lock was never released when the draft showed, so the card buttons were unclickable —
  `_showDraft` now `exitPointerLock()`s. Pause is a settings overlay, not a sim pause (host-tab room);
  ESC is engine-unbound so a guarded window keydown owns it. Verified live in headless (menu scrolls,
  sens/invert gone from lobby, ESC toggles pause, sliders persist); the pointer-lock fix is
  code-verified (headless can't lock). Gates: unit 179/179, check clean, e2e:rounds 54/54 ok:true.

- 2026-12-19 — **REQ-024 landed `dff6104`: cycling outer-space sky — 4 shader-authored dome
  scenes (RaverRounds3D game session, Hermes).** The author's "cool space scenes / nebula and event
  horizons and ringed planets" build: `SpaceSky` (games/rounds3d/scripts/space_sky.js) is a
  render-only raw-three ShaderMaterial dome painting nebula, black hole w/ accretion disk, ringed
  gas giant + solar forge, crossfading ~2.5s on every round start via the `_flashGo` hook; each tab
  paints its own dome from the round number, so nothing render-only crosses the wire (invariant 5 —
  no protocol change / version bump). WorldEnvironment deepened to a deep-space gradient + darker
  fog; celestial bodies sit below the horizon (the iso camera looks down). **e2e interaction:**
  headless has no GPU here (probed — even `--ignore-gpu-blocklist` resolves to SwiftShader), and 4
  full-screen fbm domes starved the pad tab's physics sim past its 8s deckHops/padFires waits, so
  the harness now opens pages with `nosky=1` and the node stays inert (guarded
  ready/process/setVariant/instant); the dome itself is proven by spike/sky-shots + spike/sky-perf
  (60fps single-tab even on software). Gates: unit 179/179, check clean, e2e:rounds 54/54.

- 2026-12-19 — **REQ-028 landed `e24f332`: poison converts like the vanilla Landfall card
  (RaverRounds3D game session, Hermes).** The round's damage IS the DoT now — no impact number, the
  pool drips out over POISON_TIME via `poisonTick` (pool/time-remaining: empties exactly at the
  deadline, fresh hits re-phase without dropping damage; 4 new unit gates). Poison kills attribute to
  the last poisoner in the feed; POISON_DPS gone; authority-only state, no wire change. Gates: unit
  179/179, e2e:rounds 54/54 ok:true, check clean.

- 2026-12-19 — **REQ-027 landed `a2f6e6e`: Fastball fire-rate sign flip fixed (RaverRounds3D game
  session, Hermes).** Author call on the REQ-026 flag: Fastball now fires SLOWER (interval ×2,
  vanilla attack-speed −50%) instead of the old ×0.5 double-rate; desc +150% speed unchanged. Closes
  the REQ-026 open question. Gates: unit 175/175, check clean.

- 2026-12-19 — **REQ-026 landed `05bc380`: default magazine 3 + card balance pass — feature cards
  stop gutting damage (RaverRounds3D game session, Hermes).** Author playtest: feature cards traded
  too much damage and felt unfair vs the og/modded packs. `WEAPON.mag` 12→3 (level.js — reload-rhythm
  cards and Deadeye now bite every volley; sustained DPS ~37% lower, author's call). Bullet pool
  aligned to the vanilla ROUNDS trade-offs (cards.js): Poison -60%→+60% damage (vanilla is a damage
  buff), Ricochet -15%→none, Explosive -30%→none + slower fire rate (interval ×1.5, our mapping of
  vanilla's attack-speed cost); descs updated. Barrage/Target Bounce untouched (already milder than
  vanilla). Gates: unit 175/175, check clean. Open question flagged to the author: Fastball's
  interval ×0.5 doubles fire rate while its desc + vanilla say slower — sign flip?

- 2026-12-19 — **BUG-017 landed `d40cc64`: OTS aiming down fires FORWARD along the aim ray again
  (RaverRounds3D game session, Hermes).** Player report via the author: in third person, aiming
  downwards made shots fire to the side and backwards "again" — one day after REQ-025 made OTS
  direct fire aim AT the resolved aim point. Below the horizon that point (the shoulder camera's
  centre-ray deck/plane hit; camera ~2u up, ~4.6u back) lands BEHIND the player, and the round
  fired backwards at it, swinging sideways with the shoulder offset — the old baseD ~165°
  degenerate. Fix: `otsShotVelocity` gates the aim-point fire on forward distance
  (`OTS_AIM_MIN_FWD` = 1.5u along the view direction); under the gate — or with no aim point —
  the shot flies along the aim ray (the stable pre-regression behavior); forward aims keep the
  crosshair-exact arrival, re-gated through the new pure function. Repro test before the fix
  (probe: vz = -25.85 backwards; gates RED pre-fix). Unit 175/175, e2e:rounds 54/54 ok:true,
  check clean.
- 2026-12-19 — **REQ-025 landed `e00bcf7`: OTS rounds fly to the crosshair; the third-person hint is
  gone (RaverRounds3D game session, Hermes).** Author playtest: aiming felt weird after the flat
  trajectory revert — the OTS round launched along the camera's yaw/pitch, but the shoulder rig sits
  behind/above the player, so it missed the crosshair by that whole parallax offset, and the dotted
  tracer (which read as a leftover "arch") didn't match the flight either. `_shoot`'s OTS direct path
  now aims the 3D velocity from the muzzle AT the resolved aim point via the new pure `spreadAim`
  (ballistics.js); the volley spread fans about Y with speed/vertical slope preserved and a
  degenerate aim point falls back to the aim ray, while character facing still tracks the converged yaw.
  `_updateHint` hides the tracer in OTS (the crosshair is the aim indicator there); iso keeps it.
  `aim`/`aimPitch` were already on the wire — no protocol change, no version bump. 3 new unit gates
  prove the centre pellet arrives at the crosshair point. Unit 171/171, e2e:rounds 54/54 ok:true,
  check clean.
- 2026-12-19 — **BUG-016 landed `f2a536e`: every room handed out MMAGZQ (RaverRounds3D game session,
  Hermes).** Author report reproduced 6/6 on live Pages (headless create → always `MMAGZQ`, clean URL).
  Root cause: the engine swaps `Math.random` for a seeded sfc32 generator (lockstep/replay determinism,
  `engine/src/engine/random.ts`), and `roomCode()` used it → deterministic codes. Fixed `roomCode()` to
  draw from `crypto.getRandomValues` (exactly like `ticket()` already did), vendor-synced to BOTH games
  (studio-wide bug). Regression gate pins `Math.random` and was verified RED on the bug / GREEN on the
  fix; browser-verified 3 creates → distinct codes. Unit 168/168, e2e:rounds 54/54, check clean.
- 2026-12-19 — **author playtest batch: straight-trajectory revert + dusk sky landed; death-launch and
  the space sky queued (RaverRounds3D game session, Hermes).** Players hated the mortar arcs, so the
  author reversed his own earlier call: **REQ-021 landed `0bdfbb9`** — `BULLET_GRAV` 25→0 (aimed shots
  take the straight-pitch fallback; the solver declines at grav=0), `OTS_LAUNCH_OFFSET` →0 (the up-bias
  only compensated the drop), homing re-aims via new pure `straightAim()`, the iso hint traces a
  straight aim line; gates RE-PINNED not deleted (ballistics decoupled to `TEST_GRAV` + a
  `BULLET_GRAV===0` contract; e2e arc assertions inverted to `arcShots===0`; the mortar-era
  ground-boom e2e removed — a straight round at the y=1.0 aim plane never descends to the floor, while
  detonate-on-impact stays in the sim). **REQ-022 landed `0f9fb2e`** — dusk sky pass (indigo→violet
  gradient, fog `#3d3157`, ambient 0.45, sun 2.0), verified in a live arena shot ("just right").
  **REQ-023** (death launch/fling — true ragdoll is impossible: the engine ships no dynamic bodies or
  joints) and **REQ-024** (full outer-space sky: starfield, planets, nebula, black hole, island in the
  void) filed **open**; the author playtests REQ-021 first, then the space build follows. Gates: unit
  167/167, e2e:rounds 54/54 PASS, check clean.

- 2026-12-19 — **Playtest batch landed `a820e4a` — invert-aim, BeefyTommie rename, floating-gun
  fix, aim-arch lag fix (RaverRounds3D game session, Hermes).** Four tickets from the author + a P2
  playtest report. REQ-019: local-only "Invert vertical aim" checkbox (mouse + right stick share
  `cfg.invertY`, persisted to `rounds3d_cfg`, live apply, keydown-guarded). REQ-020: Beefy Tommy →
  BeefyTommie display name (id slug + asset provenance untouched). BUG-014: the gun floated above
  the head — the roster spans two rig-scale families (five ~1.8m rigs + Austrim0's ~0.95m) and clip
  position tracks are authored in their SOURCE rig's units, so an SC-scale clip parked `ik_hand_gun`
  at y≈1.43 on the 0.95m rig (above the head); `clip_normalize.js` now carries the two source
  heights + pure rescale helpers and `rigged_avatar.js` rescales each avatar's view of the shared
  bank by (own rig height / source rig height) before the mixer consumes it (position tracks only,
  shared bank never mutated). BUG-015: the aim arch trailed the character on client tabs —
  `_updateHint` seeded from the authoritative mirror (`pstate`) while the local player renders from
  prediction (~1 RTT ahead); `movement.js` `hintOrigin` now picks the predicted position (the bullet
  stays authority-side truth, invariant 1). New gate file `tests/rig-scale.test.mjs` (constants
  pinned against the GLB mesh heights + a data-level gun-band reproduction + the hintOrigin choice).
  Gates: unit 167/167, e2e:rounds 56/56 ("avatar rigs built in every slot, none failed"), check
  clean. **Board queue: BUG-013 (open), REQ-018 (open — awaiting the author's stride pick),
  REQ-019/020 + BUG-014/015 (landed `a820e4a`).**

- 2026-12-18 — **REQ-017 follow-ups: Austrim0 re-export arrived mesh-only (blocked) + jog-stride
  measured, REQ-018 filed (RaverRounds3D game session, Hermes).** The author's re-done
  Austrim0.glb (`C:\Users\Raver\Documents\3dAssets\models\static\`) is 14,821 tris ✓ but a STATIC
  mesh export: 0 skins, 0 joints, 0 animations, no JOINTS_0/WEIGHTS_0 (verified at GLB-chunk
  level; `draum skap import` reports "0 skin(s), 0 clip(s)"; renders confirm the same character
  at the same scale — bbox 93.9×94.9×35.1 vs the old 94.1×95.0×35.2 cm). Not a drop-in: awaiting
  a re-export WITH the rig (skinned mesh + 71-joint skeleton + 20 clips); optional bonus — 1.8m
  like the other five rigged chars would collapse the build-scale split. Separately the
  jog-stride tune got measured (FK script, validated against BUG-005's 5.086u/cycle + an idle
  sanity read of 0.004 u/s): AF `pistol run_fit` is native ≈1.9 model-u/s (0.5s cycle, ~0.3u
  stance travel) vs the shipped constant's 5.449 — at SPEED=8 the roster's legs cycle at 31–59%
  of ground speed (visible slide). Rest-height survey: 5 of 6 rigged chars are 1.800m (s=0.889),
  Austrim0 0.950m (s=1.684); a clean match at 8 needs τ=4.74 (strobe territory) for the 1.8m
  family. Design fork filed as REQ-018 (A–D; recommend: author supplies a longer-stride run,
  fallback: revert jog to SpaceChad's clip). No code landed.

- 2026-12-18 — **REQ-017 landed `607b2c5` — ActionForge 20-clip animation set + Austrim0 (RaverRounds3D
  game session, Hermes).** The rigged roster's locomotion/idle/jump now run on the author's
  ActionForge "fit_inplace" bank via a merged runtime library (SpaceChad base + AF aliases over
  idle/run/jump; death/dance/shield/talking/shoot/reload/hit fall back to SpaceChad on the
  identical 71-joint skeleton). Jump is a single baked takeoff→air→landing arc (`pistol
  jump_fit_2`) replacing the three-clip jump, landing crouch skipped. Austrim0 added as the
  sixth rigged body (render-only; additive `ch` field, no wire change). New data gates pin the AF
  clip names + the play-in-place property (0.000000u root excursion, all 20); `animDiag.air` lets
  the e2e hold wait grounded. Gates: unit 163/163, e2e:rounds 56/56, check clean. Open follow-ups:
  <20K mesh re-export (drop-in swap) + jog-stride tune. **Board queue: BUG-013 (open), REQ-017
  (landed).**

- 2026-12-18 — **BUG-012 landed `c065f1b` — in-page rotation watcher; BUG-013 filed (Hermes
  draum-net session).** The arena-rotation check no longer compares two drifting harness reads: a
  10 Hz page-side watcher on the authority tab records (phase, roundN, lv) transitions as they
  happen, and pure unit-gated reductions (`scripts/rot-probe.mjs`, +3 tests red-first) read each
  round's arena deterministically — absorbing the diag tick-order artifact (lv leads, roundN ticks
  after) and draft/menu phases by design, failing loudly (null) when a round was never observed.
  Proven under the ticket's own conditions: rotation check green 3/3 e2e:rounds runs, two
  reproducing the drift (closed.roundN=3) where the old check reddened 2/2 on the game session's
  clone; the label carries the trace (ring→crossfire→maze). Unit 154/154, check clean. RUN3's
  overall red was the prediction bound grazing (errMax=3.33 vs <3 under a defer=606 storm) — same
  code green in RUN1/RUN2, no mechanism to the harness-only diff; filed **BUG-013** with the
  3-run table: one errMax conflates knockback spikes, fold-loss position divergence (seq freshness
  ≠ position freshness under latest-wins folding) and true runaways — the fix wants cause-split
  counters or a storm-aware budget, lane owner's call after more samples. **Board queue: BUG-013
  (open) — everything else landed, closed, declined or done.**

- 2026-12-18 — **BUG-012 filed + the OTS launch-offset tune landed (RaverRounds3D game session,
  Hermes).** Absorbed the BUG-010/011 landing (94208e2): unit 151/151, check clean on this clone;
  e2e:rounds ran 2× — 55/56 both times, the single red being `arena rotated between rounds
  (maze → maze)` while the arena provably progressed through the pool in both runs (exit states:
  roundN=4/highlands and roundN=3/maze). Root-caused as probe drift in the harness check, not a
  game defect — both probes (`lvR1` at first draft poll, `closed` at roundN≥2) land in the same
  round window when fast-kill bots + defer storms delay the reads (`closed.roundN=3` in both red
  runs); filed **BUG-012** with the mechanism, 2/2 repro and a fix direction (capture progression
  at deterministic roundN transitions). Author playtest #4 on the OTS arc: #3's ~30° launch bias
  "carried too far" — `OTS_LAUNCH_OFFSET` 0.52 → 0.35 rad (~20°), launch and the dotted hint
  share the constant so they stay in sync; gates: unit 151/151, check clean, e2e:rounds red only
  on the pre-existing BUG-012 check (run A pre-change identical — not from this tune). The
  BUG-011 prediction split proved itself in the wild on both runs: gated errMax=1.13 while the
  storm divergence (15.04) landed report-only in errMaxStale — the old check would have reddened.

- 2026-12-18 — **BUG-011 landed `04c9a96` — defer-aware prediction measurement; the board is
  clear (Hermes draum-net session).** The e2e:rounds prediction check no longer books authority
  lag as prediction error: divergence measured while the authority's applied-input seq lags
  (gap > `PRED_DEFER_GAP`, the defer guard's own threshold, unit-pinned via `predErrBucket`) now
  rides a report-only `errMaxStale` counter, and the gated `errMax < 3` bound measures fidelity
  against FRESH truth only; `blends > 0` keeps the bound non-vacuous. Proof under the exact
  conditions that made it red: 56/56 on three consecutive runs, two of them full defer storms
  (defer=386/640) where errMax stayed 2.4/0.76 and the storm divergence (16.2/16.1) landed in
  errMaxStale — matching the old check's red values (15.6/13.4), so the split moved the misbooked
  numbers, lost no signal. Unit 151/151, check clean. The authority-lag mechanism is by design
  (folded inputs sampled once per frame; headless load applies slower than the 60 Hz send rate),
  not a defect — real-machine play holds the gap at ~2. **Board queue after this pass: empty** —
  every ticket is landed, closed, declined or done.

- 2026-12-18 — **BUG-010 landed `43de3db` — authority-side liveness timeout; BUG-011 filed (Hermes
  draum-net session).** The closed-tab liveness gap is closed: every decoded message stamps
  `lastHeardAt` (any valid message is proof of life — pings, inputs, hello, chat), a 1 Hz sweep
  reaps members silent past 5 s (~5 missed pings, generous for hitches) through `_removeMember` —
  the same departure path conn-close now rides (seat reserved 30 s, `onPeerLeave` fires once,
  idempotent against a late goodbye) — and the half-open zombie channel is best-effort closed.
  Games get their cleanup free through the existing `onPeerLeave`; no wire change (invariant 6).
  Repro red-first per board rules (3 new unit tests); gates: unit 150/150, check clean, e2e 20/20 —
  the new leg hard-closes a client tab mid-room and the authority's roster shrinks within the
  window, in a real browser. The e2e:rounds prediction check went red on the landing runs and was
  A/B-proven PRE-EXISTING: stashing the change and re-running on the clean tree red it again
  (errMax 13–16 with defer storms 388–777 vs the green reference run's defer=2/errMax=1.99). The
  gate books defer-window divergence — the client legitimately running ahead of a lagging authority
  while the `is` staleness guard correctly withholds corrections — as prediction error. Filed
  **BUG-011** with the verified mechanism (`_reconcilePred` updates `errMax` before the defer
  decision) and the fix direction; until it lands, `test:e2e:rounds` cannot be claimed fully green.
  Board queue after this pass: BUG-011 is the only open item.

- 2026-12-18 — **BUG-010 filed: the closed-tab liveness gap (RaverRounds3D game session).** Author
  playtest report — "when a player closes the window to leave the game they're still in the game,"
  plus accidental multiple joins. Root-caused in `packages/net/src/room.js`: the only member-removal
  path is the WebRTC conn `close` event, which a closed tab does not reliably fire, so the player
  lingers; the stale-input watchdog only warns and input-expiry only freezes, and a rejoin in a new
  tab stacks a duplicate member (reconnect tokens are per-tab). Filed BUG-010 (netcode lane) with the
  skill's §Leave-detection fix shape — an authority-side liveness timeout on the existing 1 Hz ping
  (~5 s silence → remove via the conn-close path). Also recorded: the "room code never cycles" report
  is NOT a generator bug — Create-room rolls a fresh random code every host and nothing persists it;
  per the skill it is a link/rejoin question (a circulating `?room=`/`?host=` link, or joiners
  reclaiming seats), to be settled game-side by logging the code AND its source at room start, not by
  auditing the generator. Board hygiene in the same pass: REQ-001's consumer adoption is reconciled to
  landed — it shipped in `cafe9f5` (it sat uncommitted in the same file as the OTS launch-offset fix,
  so that commit carried both; verified unit 147/147 + coords e2e green).

- 2026-12-18 — **REQ-010 landed `489cdfa` — client-side prediction, the board's biggest item
  (Hermes draum-net session).** The author's ask ("YOUR body renders instantly, corrected by the
  authority") is in: the acting client integrates its own movement from its own inputs at render
  cadence using the authority's exact step (extracted verbatim into `movement.js`, unit-gated
  against a copy of the pre-extraction code — 360 randomized steps, identical state every step),
  and reconciles per snapshot: small errors blend over ~100 ms, big ones snap, corrections defer
  while the authority is behind (new additive `is` snapshot field = last applied input seq; no
  wire bump). The e2e's client tab ran 726 predicted steps, worst error 1.99 u (unpredicted
  knockback — the biggest legitimate source), blend-dominant decisions (4 snaps / 877 blends /
  2 defers — the staleness guard fired). The authority and remote bodies are untouched
  behavior-wise: all 55 prior checks green. Unit 147/147, check clean, e2e 56/56. Deliberately
  deferred: sketch item (4), own-shot bullets rendering locally at fire time (needs a dedupe
  story against the authority's shot event — candidate follow-up). The board's open queue is now
  just REQ-001's consumer adoption (coords into rounds3d, games/* lane) plus the unfiled
  "can't walk after alt-tab" report the game session is root-causing.

- 2026-12-18 — **maintenance pass: REQ-012 lifted, REQ-001 board status repaired (Hermes draum-net
  session).** The anim-layers plugin landed `1159f74`: the proven REQ-011 channel split moved
  verbatim into `packages/features/anim-layers/` (waist-line track filter, `overlayWeight`
  envelope, cancel-on-trigger `OverlayChannel`, pure base resolver, w = a/(1−a) blend math), the
  game module deleted, rounds3d's rig imports the vendor copy, synced to both games, unit test
  follows the package, README row added. Gates: 138/138 unit, check clean, e2e:rounds 55/55 — the
  no-leg-freeze gate rides the vendor import. Board repair: REQ-001's status said "triaged" but the
  coords plugin landed `3693042` (README catalog was right; the board lagged) — status updated;
  the open half is consumer adoption (rounds3d reticle + e2e `__screenOf` still hand-roll the
  letterbox math), which stays games/* work for the game session. Remaining queue: REQ-010
  (prediction — the animation pass it waited on is done, so it is now schedulable) and the
  unfiled "can't walk after alt-tab" report the game session is root-causing (watchdog `b2c5db1`).

- 2026-12-18 — **REQ-016 settings menu landed `7d525d8` (Hermes game session, RaverRounds3D clone).**
  Author greenlit by voice message ("continue working through requests please"). The main menu gains a
  **Look-sensitivity slider** (0.4x–2.5x, step 0.1) that writes `cfg.sens` into the `rounds3d_cfg` bag
  (same persistence as wins/offers/level/ch) and applies LIVE to the OTS mouse and right-stick look —
  one multiplier across all four look-rate sites (mouse yaw/pitch, stick yaw/pitch). Local-only setting,
  never broadcast (each tab owns its own; `?sens=` URL override for tests). This closes the batch #2
  "sens is a little spicy" note: the stopgap default drop (0.0024→0.0016, `f2ac775`) stays as the
  baseline and players can now tune to taste. Throwaway probe (deleted) verified: slider inits from the
  saved cfg, input persists to localStorage + diag + the output readout, a reload re-inits it, and the
  look rate scales linearly with the multiplier (yaw deltas 0.08/0.16/0.32 at 0.5x/1x/2x → ratios
  0.5/2.0), zero page errors. Gates green: unit 138/138, e2e 55/55, `npm run check` clean. v1 is
  lobby-only; an in-game HUD entry for mid-match tuning is the natural follow-up if the author wants it.

- 2026-12-18 — **OTS playtest batch #2 `f2ac775` (Hermes game session, RaverRounds3D clone).**
  Author re-playtested the over-the-shoulder view: "mouse sens is a little spicy, wouldn't mind a
  settings menu ... mouse look is reversed left to right. Rotating cam on controller is flipped too.
  3rd pers view should have a trajectory that isn't solved for by sampling where the crosshair touches
  the ground, just shoot based on where I'm aiming, bullets should still respect same gravity as iso
  arch ... 3rd pers view animations look jittery when moving around the map." Four fixes, all local
  except one additive wire field. (1) **Look reversed** — mouse-look AND right-stick yaw were both
  inverted (right input turned left); flipped both so right = right, and dropped the default `OTS_SENS`
  0.0024 → 0.0016 as a stopgap (a real settings menu is filed as **REQ-016**, open). (2) **OTS
  trajectory** — shots no longer solve a mortar arc to the crosshair's ground point: a new additive
  `aimPitch` input field carries camera pitch and `_shoot` fires the volley ALONG the aim ray (yaw +
  pitch) at weapon speed under the same gravity as the iso arch, so the player sets the trajectory by
  aiming; iso keeps its solved arc and the trajectory hint previews the direct-fire arc in OTS.
  (3) **Camera jitter** — the OTS camera followed the raw `pstate` row while the character mesh renders
  from the interpolation buffer (INTERP_DELAY behind), so the close camera and the character disagreed
  whenever speed/direction changed; the camera now tracks the actor's rendered position (a no-op on the
  authority tab, where `actor.position` IS the sim position). Gates: unit 138/138, e2e:rounds 55/55,
  check clean; probe confirms OTS direct-fire velocity = aim ray × speed (vy negative when aiming down,
  |v| unchanged) with the iso mortar untouched.

- 2026-12-18 — **OTS controls fix batch `c34d818` (Hermes game session, RaverRounds3D clone).**
  Author playtested the new over-the-shoulder toggle: "all of the controls are backwards left is
  right back as forward when in third-person ... I turn left and the character doesn't rotate and
  sometimes it does ... depends on where I'm aiming, the ground or the horizon ... should behave
  like a first-person shooter controller, kind of like Fortnite." Two root causes, both local-only
  (zero wire). (1) **Movement basis** — `_screenToWorld` rode the ISO camera azimuth (`camAz`) while
  the OTS rig looks along the opposite-sign horizontal, so W/A/S/D ran inverted in third person; it
  now rides `otsYaw + PI` in OTS through a new pure `moveBasis` (level.js) — iso passes `camAz`
  verbatim — gated by two new unit tests so back-is-forward can't regress. (2) **Yaw freeze at the
  horizon** — the OTS aim was the centre ray's ground hit, and a ray aimed at/above the horizon never
  reaches the aim plane, so the aim (and the authority's `yaw` from it) froze — the character only
  turned when looking DOWN. OTS aim is now the camera-forward horizontal at all times (Fortnite-style:
  the character faces where the camera looks), and the 3D aim point is the ray's ground/deck hit or a
  far point along the ray when looking up (shots lob toward the crosshair instead of freezing).
  Gates: unit 138/138 (+2 moveBasis), e2e:rounds 55/55, check clean. Probe confirmed the character
  yaw matches the camera yaw at every pitch (including the horizon case that froze) and W maps to the
  camera forward. Iso paths byte-identical — no iso regression.

- 2026-12-17 — **REQ-014 over-the-shoulder view toggle landed `9eebdc0` (Hermes game session, RaverRounds3D clone).**
  Author approved the design in-thread ("Those sound good" + "Don't forget a controller binding"). C /
  pad Y now flips the isometric rig for an over-the-shoulder camera: pointer-lock mouse-look (X yaw,
  Y clamped pitch), a static centre crosshair replacing the hidden cursor reticle, smooth follow with
  pillar/deck pull-in, and right-stick steering on pad. Aim rides the centre ray (NDC 0,0) through the
  existing `_aimDir`/deck-hover machinery into the same additive aimP field — zero wire change
  (invariant 5); isometric stays the DEFAULT, bots/pads untouched. New e2e gate for the toggle
  (viewMode flips, crosshair replaces reticle, camera drops to the shoulder rig); 55/55. Also
  hardened the fight-leg arena-rotation gate: rotation is pinned via a URL param (which beats the
  saved cfg), so a stale browser-profile cfg with rotation unchecked in an earlier manual session can
  no longer silently disable it — that stale state was failing the rotation check through no fault of
  the game. Probe screenshots confirm the rig (character from behind, centred crosshair, no clipping).
  Unit 136/136, check clean, e2e:rounds 55/55.

- 2026-12-17 — **Playtest fix batch + REQ-015 landed (Hermes game session, RaverRounds3D clone).**
  Author playtested a remote 2-player match (friend hosting from another city) and filed three items.
  (1) **Countdown "1" stuck on client tabs `cb10147`**: the GO flash was armed only by the one-shot
  `intro` event — a client that joins mid-intro misses it, renders the numbers, then `round_start`
  skips `_flashGo` and the last number sticks forever (and that tab also misses the GO sting / pad
  pulse / sudden-reset). Fixed by arming `_sawIntro` from the continuous phase mirror (welcome
  baseline + snapshot handler), plus a defense-in-depth self-clean in `_updateCountdown` (the
  countdown element can never persist outside the intro; an in-flight GO is never touched).
  (2) **REQ-015 pad aim distance landed `eb5e792`**: stick aim synthesized a FIXED 8u aim point and
  `_padAim` discarded the analog magnitude; under REQ-013's mortar arcs that locked controller players
  to ~8u (close targets overshot, far ones fell short). `_padAim` now keeps the deflection magnitude;
  pure `padAimDistance(mag)` maps it onto [PAD_AIM_MIN=4, PAD_AIM_MAX=20] (level.js), shared by both
  synthesis sites; cursor/mouse aim untouched. Gates: unit 136/136 (new mapping test), check clean,
  e2e:rounds 54/54. (3) **REQ-014 filed** (over-the-shoulder view toggle — KeyC + a pad binding,
  pointer-lock mouse-look, static crosshair, camera collision) — build queued. A third playtest report
  (client "could fire/look but not walk" after an alt-tab + draft pick, remote match) is under
  investigation: the static input/draft/respawn/phase-mirror paths all check out, so it awaits one
  runtime detail — whether other players see the character moving — to split local-render vs
  input/authority before a fix is pinned.

- 2026-12-17 — **REQ-013 playtest fix `c614acf`: explosive rounds now detonate on ground impacts
  (Hermes game session, RaverRounds3D clone).** Author playtest caught explosive rounds chipping
  silently on the island floor/deck tops while pillars and players always exploded. Root cause: the
  surface-collision path predated mortar gravity — flat rounds rarely reached the ground, so the
  missing `_explode` call hid; every mortar round lands there now, so the gap was glaring. Both
  surface impact sites route explosive rounds through `_explode` (splash + FX + boom broadcast,
  matching the pillar/player paths). New `diag.boomsGround` gate hook + e2e regression leg: grant
  Explosive in the quiet-range sandbox, fire at a pillar-clear ground point (clearance guard fails
  loudly on level-data drift), assert the detonation. Gates: unit 135/135, e2e 54/54, check clean.

- 2026-12-17 — **REQ-013 ballistic mortar rounds landed `22f3179`+`3684ff5`+`caa882b`
  (Hermes game session, RaverRounds3D clone).** Author design discussion in-thread → three-piece
  landing, gates green per commit: (1) core — aimed shots solve a low-arc launch through the
  cursor's aim point (note #5's reticle guarantee becomes math: pure `ballistics.js` solver +
  6 unit tests), gravity on `vy` each substep, spread rotates the solved velocity (|v| preserved),
  straight-pitch fallback out of range, hip fire drops naturally; (2) homing rework — continuous
  steering gone ("homing was crazy over powered anyway"), each bounce re-solves a fresh arc at the
  nearest living foe with NO leading (dodgeable between bounces), parry relaunch flies the same
  arc, and the default bounceKeep damping shrinks the re-target window to ~6.8u — the balance
  nerf, unit-pinned; (3) trajectory hint — dotted first-third arc from the muzzle fading along its
  length, purely local per tab (cursor/stick/bot aim all feed it), card-speed aware. New gates:
  e2e arcShots/arcRise/hintDots (53/53), unit 135/135, throwaway probe verified the arc tracers +
  hint dots on screen. Tuning knobs: `BULLET_GRAV` (level.js), hint fraction/dots (traj_hint.js).

- 2026-12-17 — **§E probe pass + fixes `d301e6a` (Hermes game session, RaverRounds3D clone).**
  Throwaway visual probes (screenshots of every §E effect, deleted after) caught two real issues in
  the day's landing: the sudden-death rim glow was buried inside the curb torus at ground level
  (never rendered — moved above the curb top), and the round-win wash was invisible because
  emissive-only gold tone-maps back to warm white under the scene light (hitFlash grew a
  `bodyLerp` diffuse-channel tint + the wash colour is now saturated amber `#ffb300`; hit flashes
  stay emissive-only). Also added the `__testJuice` QA hook. Probe-verified: pad pulses, rim glow
  + hot timer, amber wash, kill feed, pick flash. Gates re-run: unit 129/129, check clean,
  e2e 50/50.
- 2026-12-17 — **POLISH-PLAN §E round-flow juice landed `7b3c98c` (Hermes game session,
  RaverRounds3D clone).** All five §E items, all local cosmetics (invariant 5, zero wire change):
  spawn-pad shockwave rings on the round-start GO (new `round_juice.js`, fired from `_flashGo` —
  the one per-tab moment every round start reaches); sudden-death read (`#timer.hot` + breathing
  additive rim glow) — fixed a real gap: clients never set the persistent `sudden` flag, so their
  HUD never read sudden death; round-win gold wash via parameterized `hitFlash(color, rate)`
  (colour resets per call — no wash leaking into hit flashes) on both tabs; cause-aware kill feed
  under the scoreboard (authority feeds itself; `diag.feed` counter is the gate hook); draft-pick
  gold flash + tick confirm. Gates: unit 129/129, check clean, e2e **50/50** (new assertion: kill
  feed rendered the kill, feed=3). §E was the last open POLISH-PLAN section with game-side scope;
  the remaining open ideas (client combat-feedback parity, weather/time-of-day, ring-out slow-mo)
  need author picks on scope first.
- 2026-12-17 — **REQ-011 landed `8afd8e4`: the in-game animation pass (Hermes game session,
  RaverRounds3D clone).** The rigged avatar is now two channels: a base that always resolves
  locomotion and keeps playing at weight 1, and an overlay where shoot/reload/hit one-shots ride
  as above-waist-filtered clips with a weight envelope — legs keep cycling through them (the
  run+gun blend), cancel-on-trigger, no `_holdUntil` stranding. New pure module
  `games/rounds3d/scripts/anim_layers.js` (waist-line filter, w = a/(1−a) blend math verified
  against the vendored PropertyMixer, envelope, channel lifecycle, locomotion-only resolver);
  playShot/playReload un-gated. Gates: unit +11 → 129/129 (filter pinned against the real
  84-clip asset), e2e +1 → 49/49 (pad page boots `char=spacechad`, holds stick+trigger at island
  centre: base stays jog mid-hold, 3 moving-fire overlays, freeze tripwire 0); check clean.
  REQ-012's plugin lift now lifts from proven code. No lane change: this was `games/*` work the
  game session owns end-to-end per the step-4 routing rule.

- 2026-12-17 — **maintenance batch: three author asks landed, backlog cleared (Hermes draum-net
  session).** REQ-007 landed `4564456` — "Card pick time" host setting (5–60s) on the wins/offers
  path; additive `dft` snapshot scalar; e2e boots the authority at `?draftT=45` and proves
  consumption (`draftStartT=45`), not just the config echo. REQ-008 landed in the same commit —
  epic 3→2→1→GO countdown derived from each tab's OWN intro clock (zero wire change); two new
  ZzFX sounds measured offline via the engine's buildSamples (count ~0.14 eff peak, go ~0.21,
  under the stings); GO flash + ticks gated by diag counters on both fight tabs (e2e: ticks 11/14,
  GO 3/3). REQ-003 landed in the same commit — pad draft navigation: pure edge-detection module
  `scripts/draft_pad.js` (unit-gated ×7: threshold crossings, hysteresis re-arm, rising-edge
  confirm), DOM feed proven by the e2e fake-hardware stub on the real overlay. BUG-004 closed —
  the orphan `noodle.params.json` was `{}`, zero references, removed. REQ-002 declined — the split
  was speculative and the file stayed cohesive all week; re-file with real friction. Triage:
  REQ-011 accepted with the sequence decided (in-game first, then lift), REQ-012 queued as that
  lift, REQ-010 queued after the animation pass. Gates: unit 118/118, check clean, e2e:rounds
  48/48 (three new assertions).

- 2026-12-17 — **filed REQ-012: animation layering plugin ask (Hermes game session, RaverRounds3D
  clone).** Studied the FIRST Wizards_Of_Bass_Mountain's character controller + blend tree as the
  design source for REQ-011's run+gun ask (locomotion base that never freezes, bone-filtered
  one-shot overlays, additive hit flinch); the pattern is engine-general, so it is filed as a
  plugin ask (packages/features, dev's naming) with REQ-011 as first consumer rather than
  rounds3d-internal. No code landed; REQ-011 stays open pending the dev's plugin-vs-in-game call.
- 2026-12-17 — **author playtest batch: filed + first three landed (Hermes game session,
  RaverRounds3D clone).** Nine tickets filed from the author's playtest report (`cfd4ca1`).
  BUG-005 landed `d37c59c`: play-in-place clip normalization — `clipLib()` flattens the baked
  root motion (jog carried 5.09u/cycle of root translation; the body ran away from the
  authoritative position on every rigged character) via pure `scripts/clip_normalize.js`, jog
  ramp stride-matched to 5.449 u/s; proof `tests/clips.test.mjs` (6 cases incl. a raw-drift
  anchor + quaternion tripwire). BUG-006/007 landed `1c92f11`: verticality rework — pillar tops
  landable (`snapGround` one-way catch), deck sides solid walls (`resolveSolids` replaces
  `resolvePillars`; rising players pass the side zone so stair hops survive), `pillarNormal`
  gained a flight-height check for the upcoming low-pillar cover; proof +4 cases in
  `tests/rounds.test.mjs`. Unit 109/109; **e2e:rounds fully green** after the physics landing
  (deck-hop + pitched-shot-from-deck assertions included). Machine note: the recurring
  "cred selector" popups on every push were a double credential-helper config (Hermes-bundled
  system `helper-selector` + global GCM) — chain reset in `~/.gitconfig` so only GCM runs.

- 2026-12-16 — board created with the studio release (`2658b5d` era). Pre-board history lives in
  PLAN.md §8 and RaverRounds3D's PLUGIN-ROADMAP.md dispositions (interp/vfx/e2e-lib landed,
  docs batch folded, C-5/6/7 engine asks queued upstream).
- 2026-12-16 — **complete-package batch**: intake protocol + credits/provenance ledger (`d3d9898`);
  backlog cleared — sounds (`31eff57`, ZzFX master-scale normalization + lint), cosmetics
  (`767201a`, sanitize + locker economy), sandbox (`3b1bd2a`, test-range plumbing), rig
  (`c0799af`, common-worker avatar + GLB, coin-rally adopts, proven in dev **and** a headless boot
  of the built Pages site). Gate found and fixed: game-side bare imports were never walked into
  vendor/engine — addons like three/addons GLTFLoader shipped missing from dist-site while dev
  worked (latent for any future addon import). Friend distribution: `npm run play` + QUICKSTART.md
  (`2658b5d`), one-file studio zip via `npm run release`. e2e now 19 checks; unit 56+.
- 2026-12-16 — **board sync after the monorepo merge**: the repos consolidated — RaverRounds3D is
  now a clone of draum-net.git and `games/rounds3d` lives upstream beside coin-rally. This clone
  fast-forwarded to `502e54b`; `mp check` was red on 12 stale vendor files (their post-merge sync
  predated the last package touches) — `npm run sync` restored green. First ticket filed: REQ-001
  (coordinate helper, both directions — C-4 extension transcribed from their roadmap; their session
  still routes engine asks through PLUGIN-ROADMAP/PLAN "per established practice", the board is the
  new practice). Unit 69/69 with rounds3d's tests included.
- 2026-12-16 — **D9 pivot: OG draum is frozen; draum-net owns the stack.** Owner directive: stop
  operating as if draum is a live upstream. PLAN.md header + D8 banner + phase 5 rewritten; D8's
  "ask upstream → patch-on-vendor → fork-last-resort" ladder replaced by: plugin/package first →
  patch-on-vendor → own the engine source when a true engine feature is scheduled (the live-upstream
  merge tax D8 feared no longer exists). REQ-001 re-triaged: plugin-eligible (pure three math), not
  an engine ask. The `../draum` checkout remains only as a frozen tool bin (vendor snapshots, e2e
  playwright/tsx borrowing) — never as an authority to wait on.
- 2026-12-16 — **C1 landed: engine + skap source in-tree (monorepo).** Owner chose the full
  monorepo: `engine/` (draum source) + `skap/` (threeforge/skap source) moved in-tree — source only,
  `node_modules`/`.git`/`dist` excluded (sub-`.gitignore`s cover build artifacts). skap dep re-pointed
  `file:../skap`; both build in-tree; `vendor-engine` re-snapshots from `engine/dist` and VERSION now
  stamps the **monorepo** commit; all five scripts + the four e2e/load package scripts re-pointed
  `../draum` → in-tree `engine/` (`DRAUM_DIR` defaults there); the global `draum` npm link re-pointed
  to `engine/`. Gates green on the in-tree engine: unit 69/69, mp check clean, build:site ok,
  **e2e 19/19 (coin-rally)** and **e2e:rounds all pass**. Docs updated (README requires/credits +
  skap line, AGENTS, new-game, THIRD_PARTY, PLAN D9 step-3 → DONE). Original authors credited
  (`prometheion/draum`, `prometheion/skap`, Apache-2.0 preserved); old checkouts kept as archives.
- 2026-12-16 — **staleness gate landed (Hermes session, owner-directed):** `scripts/check-staleness.mjs`
  (`c23abf9`) wired into `npm run check` — BUG-002/BUG-003 → landed; BUG-004 + REQ-002 filed from a
  studio survey (`aaca354`). Design note for gate authors: every clone runs `core.autocrlf=true`
  with no `.gitattributes`, so git checks LF-stored vendor content out as CRLF while the untracked
  `engine/dist` stays LF — on 2026-12-16 six of eight mirror files "differed" as pure line-ending
  artifacts. The gate compares text EOL-normalized (mirroring vendor-engine's own text round-trip)
  and binary by bytes; a byte-compare gate false-positives across clones. Checks: mirror fidelity
  + play.html import map (fail), engine/src-vs-dist mtime (fail, rebuild recipe in the message),
  skap/src-vs-dist mtime (warn — this clone warns: skap/dist predates the skap/src checkout;
  rebuild if it persists after a real build), fresh clones skip. Proof: `tests/staleness.test.mjs`
  (21 cases incl. the CRLF cross-clone class); unit 99/99, mp check clean, staleness clean. Sync
  rule added to the filing protocol + AGENTS.md (pull before reading the board, push after filing).