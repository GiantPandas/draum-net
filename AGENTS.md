# AGENTS.md — draum-net operating manual

Read this fully before changing code. The invariants below are the point of the whole template;
everything else is style. Starting a **new game** on this template? `docs/new-game.md` first.

## If you are an agent helping a friend make games (no git knowledge required)

This folder is a complete studio: the engine runtime is vendored, plugins vendor into each game, and
there are zero npm dependencies. Setup is three steps:

1. **Verify Node** — `node --version` (any recent LTS). Never run `npm install`; nothing to install.
2. **Show the human the quickstart** — `QUICKSTART.md` has the whole loop in plain language:
   `npm run play`, open the printed URL, share the room code.
3. **Make their game** — copy `games/coin-rally/` to `games/<their-game>/` and reshape it per
   `docs/new-game.md`. After every change re-run `npm run play` (rebuilds + serves) and have them
   refresh the browser tab; static sites don't hot-reload.

**No game in mind yet?** `docs/BRAINSTORM.md` is the menu — a catalog of proven plugins, game shapes
and combination recipes. Use it to propose 2–4 concrete concepts ("three games you could ship this
week") instead of asking the human what they want.

Your job while building: keep the invariants below true (they are what makes multiplayer honest),
run `npm test` + `npm run check` after changes, and never promise what the caveats section of
QUICKSTART.md rules out (host tab closes → room ends; mic needs localhost/HTTPS).

## Incoming requests & bug tickets (sessions on this machine)

**`INTAKE.md` at the repo root is the only intake channel.** Feature/plugin requests and bug reports
from any workstream — the rounds3d game in this repo, future games, engine work — are filed there,
not in conversation, handoff docs or roadmap sections alone. Those docs keep the *provenance* (the
full story of a request); the ticket carries the status. Protocol:

- **Filing:** any session appends a ticket (`REQ-nnn` / `BUG-nnn`) at the bottom of INTAKE.md using
  its template. Tickets are append-only; nobody edits another session's ticket except its STATUS.
- **Triage:** the draum-net maintenance session reads INTAKE.md at session start, sets STATUS
  (`triaged` → `in-progress` → `landed <commit>` / `declined <reason>`), and records what moved in
  the Session log section of the same file — that log is the progress handoff back to filing sessions.
- **Bugs need a reproducing test before a fix** (unit lane for decision code, e2e for wiring); the
  ticket's STATUS only becomes `landed` when the gate proves it.
- `PLUGIN-ROADMAP.md` and `HANDOFF-draum-net.md` are frozen provenance records — read them for
  context, file on the board for anything new.
- **Sync:** clones share the board only through origin. `git pull --ff-only` before reading the
  board or starting work; commit and push immediately after filing or landing. Tickets are
  append-only so concurrent filings merge cleanly — but "increment from the highest number" is
  only safe on a pulled board (a stale clone re-issues ids that already exist upstream).

> **Studio update landed here 2026-12-16:** upstream re-scoped draum-net as a game studio and lifted
> plugin batches (rig, sandbox, cosmetics, sounds) out of Rounds 3D — merged at `origin/main`.
> **`HANDOFF-draum-net.md`** in this folder's root documents the bridge adoption rules; its known
> merge conflicts (`package.json` scripts, README identity) were resolved in that merge.

## The invariants (authority is truth)

1. **Clients send inputs, never positions.** A client may send movement vectors, look angles and
   action *requests*. It may never send "my position is X", "I hit Y", or "I own Z". The authority
   integrates inputs and decides hits, ownership and scores.
2. **Only the authority simulates the world's truth.** In browser-hosted mode that is the host
   player's tab; in Node mode, the server process. Clients render snapshots and may smooth them, but
   a client's local guess is corrected by the next snapshot, never the other way around.
3. **Everything crossing the wire is encoded explicitly and versioned.** `packages/net/src/protocol.js`
   stamps `v: 1`; decode rejects wrong versions and malformed shapes. PeerJS raw channels deliver
   strings (phase-0 finding W1) — encode on send, decode on receive, never rely on structured clone.
4. **Action requests are deduplicated by request id** and answered with `{accepted: bool}`; a denied
   action changes nothing. Never mutate authority state from a client message without validation
   (finite numbers, bounded queues, plausible sequence numbers — see protocol.js helpers).
5. **Synced state is declared once.** A node type lists what replicates (`sync` in its script) and a
   `$typeName`-style key so clients build the right local instance. Local-only state (particles,
   camera shake, cosmetics) never travels.
6. **Protocol changes bump the version** and update encoders, decode checks, tests and docs together.
   A snapshot a client cannot decode is a resync request, not a crash.
   **Additive fields and event kinds do NOT bump it** (rounds3d's policy, adopted): old peers ignore
   unknown fields on known message types and unknown `kind`s safely — render-only coordinates (`po`,
   `x/y/z` on events) are meant to degrade, not break. Bump only when a change is *subtractive or
   semantic* (a field changes meaning, a required field appears, decoding must reject old shapes).
   Make the call deliberately and note it in the commit, never nervously bump per cosmetic addition.
7. **The bridge lives in `packages/net`, games import it from `vendor/`.** Never put game rules in
   the bridge; never put transport details in game scripts beyond the exported API in
   `packages/net/src/index.js`. Run `npm run sync` after touching the package.

## File ownership

| Change | Files |
| --- | --- |
| Wire format, validation | `packages/net/src/protocol.js` + `tests/` |
| Transport (broker, channels) | `packages/net/src/transport.js` |
| Room/member lifecycle | `packages/net/src/room.js` |
| Game glue (roles, snapshots, HUD) | `games/<game>/scripts/` |
| Scene content | `games/<game>/scenes/` |
| Harnesses | `scripts/e2e.mjs`, `spike/run.mjs` |
| Requests/bug tickets (any workstream) | `INTAKE.md` — board + session log; provenance stays in `PLUGIN-ROADMAP.md` |

Code under `packages/net` must stay browser-safe (no node APIs): it runs inside a game tab.

## Commands and gates

```bash
npm run sync && npm test && npm run check   # after any change to the package or a game
npm run test:e2e                            # the real proof: tabs join, move, collect, resync, reconnect
npm run test:e2e:voice                      # mic synth, pair connect, audio flow, PTT gate, talk relay
npm run test:load                           # 8-tab soak; LOAD_SOAK_MS=600000 for the 10-minute acceptance
```

`test:e2e*` and `test:load` launch headless Chromium through the **in-tree engine** (`engine/`;
`DRAUM_DIR` defaults there). They are the acceptance gates; treat a red gate as a stopped release.

`npm run check` includes the **staleness gate** (`scripts/check-staleness.mjs`, the BUG-002/003
class): it fails when `vendor/engine` drifts from `engine/dist` (re-run `npm run vendor-engine`),
when `engine/src` is newer than `engine/dist` — a pull landed engine changes, so run
`npm run build` in `engine/` and re-vendor **before** `build:site`/Pages — and warns when
`skap/src` outruns `skap/dist`. Comparison is EOL-normalized for text files: every clone runs
`core.autocrlf=true`, so git checks LF-stored content out as CRLF while the untracked `engine/dist`
stays LF — a byte-compare gate false-positives across clones. Fresh clones without `engine/dist`
skip with a warning.

## Context efficiency (agent sessions)

Work turns here are tool-heavy; unbatched tool output once filled a 236K-token session window in an
afternoon (2026-12-18 forensics: ~133K tokens of individual read/search/terminal results vs ~9K of
batched equivalents). Two rules:

- **Batch 3+ related tool operations into one code-execution call** — Hermes `execute_code` (or
  OpenCode Code Mode): filter/aggregate inside the script so only the final result enters context,
  never every intermediate dump.
- **Never whole-file-read a file over ~500 lines** — `search_files` first, then `read_file` with
  `offset`/`limit` around the hits.

## Sharp edges

- **PeerJS raw channels carry strings.** Anything object-shaped must be JSON-encoded by us (W1).
- **draum's CLI renderer blocks all outside requests.** Any harness that needs the broker must launch
  playwright directly with the GL flags and *without* the blocking proxy (W2, see spike/run.mjs).
- **Backgrounded tabs throttle.** Harnesses pass anti-throttling chromium flags (W3).
- **The host tab is the room.** Closing it ends the room; there is no migration. Say so in UI copy.
- **Game folders are served under `/g/<gen>/`** by the draum server: relative imports resolve inside
  the folder, bare imports only through the page import map (`draum`, `three`, …). That is why
  `vendor/` exists — run sync, don't hand-copy.
- **draum scripts hook `ready()` and `process(dt)`**; `physicsProcess(dt)` for bodies. Scene files are
  plain JS built with `node(Type, props, children)`.
- **The HUD overlay eats pointer events and action keys.** The engine mounts ui.html in a
  `pointer-events: none` layer that re-enables only `button`, `[data-action]` and `.interactive` —
  form controls need an explicit `pointer-events: auto` in ui.html CSS. And the engine preventDefaults
  bound action keys on window keydown, so typing "Adam" into a name field eats the `a`/`d`: stop
  propagation on `keydown` at every input (see coin-rally `_wireMenu`). Both found live 2026-12-16.
- **Physics is authority-side truth.** draum ships `CharacterBody3D`, `Area3D` triggers and raycasts;
  static geometry lives in the shared scene file (identical in every tab — nothing to sync). A
  client's local overlap/collision result is an action *request* the authority validates, never a
  truth claim (invariant 1); client-side character movement would be prediction, which v1 excludes.
- **Hot reload during a live room desyncs roles.** `draum dev` hot-swaps scripts/scenes per tab
  independently; editing game files while a room is running reloads each tab on its own schedule —
  an authority-tab reload reboots the whole room (the host tab *is* the room) while client tabs may
  hot-swap into a stale connection. When testing any flow, restart all tabs; never "fix" this with
  host migration (explicitly out of scope, PLAN.md D1).
- **Client pixels ≠ view units.** The engine letterboxes and transform-scales the stage: in any
  non-16:9 window, canvas client px map to a scaled sub-rect of the view. HUD math that projects
  world positions to screen coords (reticles, cursors) must map through
  `canvas.getBoundingClientRect()` — hand-rolled "divide by width" assumptions drift with the window
  shape (rounds3d paid for this).
- **Never chase snapshots with an exponential lerp.** Lerping toward each 20 Hz arrival pulses
  velocity on every packet — the "buttery host, jittery client" report. Clients render *between*
  the last two received snapshots at a bounded delay: `packages/features/interp` is the proven
  buffer (hold-at-ends on stalls, shortest-arc yaw); keep a chase only as warm-up fallback.

## Testing style

Unit tests use node:test against `packages/net` directly (no browser). Browser behaviour is proven by
`scripts/e2e.mjs` assertions, not by unit mocks: a change to sync or roles must keep e2e green.