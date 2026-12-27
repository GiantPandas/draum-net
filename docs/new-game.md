# New game — superseded (2026-12-18)

The in-repo template workflow (copy the reference game folder, reshape it inside this repo) is gone.
**Games now ship as their own repositories**: `rounds3d` and `turnpike` have canonical homes outside
this repo and remain here as mirrors until those repos are proven (see the README).

To start a new game: create a repo from this studio's mechanics — it carries the engine, the net
bridge, the build/serve tooling and the gates, and `npm run play` works from a fresh clone with zero
npm dependencies. The engine/studio source of truth stays here (`GiantPandas/draum-net`); engine
updates reach game repos by re-vendoring (`npm run vendor-engine` / `npm run sync` equivalents).

The old reference game has been removed; the studio's browser acceptance gate is now
`npm run test:e2e:rounds` against the rounds3d mirror (and, in each game repo, that game's own e2e).
