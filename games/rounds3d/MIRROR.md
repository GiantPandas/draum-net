# ⚠️ MIRROR — do not develop here

The canonical home of **Rounds 3D** is <https://github.com/GiantPandas/rounds3d> — real development
happens **there**. This folder is a read-only mirror kept in the studio repo so the studio's build,
gates (`npm run test:e2e:rounds`) and engine work keep proving against real game content until the
game repo is proven (retirement is the owner's call).

- To change this game: work in the game's repo, not here. Edits landing here will be overwritten by
  the next mirror refresh.
- Engine/bridge updates flow the other way: studio repo (`GiantPandas/draum-net`) → game repo via
  re-vendoring (`npm run vendor-engine` / `npm run sync`).
- Game-session intake for this game: the game repo's own `INTAKE.md`; studio/engine work files on
  the studio repo's board.
