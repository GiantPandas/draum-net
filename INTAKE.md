# INTAKE.md — request & bug ticket board for draum-net

Every session on this machine that wants something from draum-net — a feature, a plugin lift, a bug
report, an engine ask — files it here. This file is the contract; conversation alone does not count
as filed. Tickets are **append-only**: you add at the bottom, and only the STATUS line of any ticket
may be edited afterwards (by anyone, with the new state and a pointer).

## How to file a ticket

1. Take the next free id: features/plugins/docs/engine-asks use `REQ-`, defects use `BUG-`
   (increment from the highest existing number in this file).
2. Append this template at the bottom, above the Session log:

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

*(no tickets yet — the first one starts here)*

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