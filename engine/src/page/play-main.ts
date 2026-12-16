import { bootPage, natives, serverSource, type PageMode } from "draum/page";

/**
 * The game page as the server serves it: headless for the CLI (stepped from outside), dev inside the dev page, play
 * on its own. The game's files come from the server under a generation prefix, which is also the page's base: a
 * relative URL in game code ('data/level.json') resolves against the game folder. `held=1` boots without starting
 * (the dev page replays a recording first). The page's own requests use the browser's fetch: the global one is the
 * game's once a game runs.
 */
const params = new URLSearchParams(location.search);
const mode = (params.get("mode") ?? "play") as PageMode;
const seed = params.get("seed");
const held = params.get("held") === "1";

window.draumReady = (async () => {
  try {
    const res = await natives.fetch("/api/game");
    if (!res.ok) return { ok: false, error: { message: `the server did not give the game (${res.status})` } };
    const game = (await res.json()) as { gen: number; scenes: string[]; files: string[] };
    const nextGen = async () => ((await (await natives.fetch("/api/gen")).json()) as { gen: number }).gen;
    const base = document.createElement("base");
    base.href = `/g/${game.gen}/`;
    document.head.prepend(base);
    // the base would send a link to a fragment (href="#", "#help") to the game folder: it stays on this page
    natives.listen(
      document,
      "click",
      (e) => {
        const link = (e.target as Element | null)?.closest?.("a[href]");
        const href = link?.getAttribute("href");
        if (!href?.startsWith("#")) return;
        e.preventDefault();
        location.hash = href;
      },
      { capture: true },
    );
    return await bootPage({ source: serverSource(game.gen, game.scenes, game.files, nextGen), mode, seed: seed ? Number(seed) : undefined, held });
  } catch (e) {
    return { ok: false, error: { message: (e as Error).message ?? String(e) } };
  }
})();
