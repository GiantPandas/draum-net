# New game — superseded (2026-12-26)

The in-repo template workflow (copy the reference game folder, reshape it inside this repo) is gone.
**Games now ship as their own repositories**: `rounds3d` and `turnpike` have canonical homes outside
this repo and remain here as mirrors until those repos are proven (see the README).

To start a new game: create a repo from this studio's mechanics — it carries the engine, the net
bridge, the build/serve tooling and the gates, and `npm run play` works from a fresh clone with zero
npm dependencies. The engine/studio source of truth stays here (`GiantPandas/draum-net`); engine
updates reach game repos by re-vendoring.

The old reference game has been removed; the studio's browser acceptance gate is now
`npm run test:e2e:rounds` against the rounds3d mirror (and, in each game repo, that game's own e2e).

## Fresh clone / engine build — the proven sequence (REQ-047)

Playing and building the site need **nothing installed**: the engine runtime is vendored
(`vendor/engine/`, pinned commit in `vendor/engine/VERSION`). Building the engine and its asset tool
(the e2e gates, studio work) is a one-time sequence — **skap builds BEFORE engine, and
`vendor-engine` is a ROOT script**. engine/ carries no node_modules of its own (its deps include
`skap: file:../skap`), and engine's tsc resolves `skap/runtime`, which only exists once `skap/dist`
is built; the staleness gate's suggested `cd engine && npm run build && npm run vendor-engine` is
incomplete. The proven sequence:

```bash
cd skap && npm install && npm run build
cd ../engine && npm install && npm run build
npm run vendor-engine   # repo root
npm run check           # ends `staleness: clean`
```

Until the engine is built, the staleness gate skips with a warning — by design on fresh clones.
