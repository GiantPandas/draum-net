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
- STATUS: triaged — accepted; re-triaged 2026-12-16 under **D9** (OG draum frozen, draum-net owns
  the stack): no longer "queued as a draum-engine ask". Coordinate helper is **plugin-eligible** —
  camera projection + canvas rect is pure three math, so it ships as `packages/features/<name>` when
  scheduled, no engine fork needed. Workarounds stay documented in docs/new-game.md + AGENTS.md so
  no game re-derives them meanwhile.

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
- STATUS: open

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
- STATUS: open

---

## Session log (progress handoff)

Append one dated line per maintenance session: what was triaged, landed or declined, with commits.
Filing sessions read this to catch up without a conversation.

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