import { natives } from "./harness/natives.js";

/**
 * Where a game's files come from. In the dev page and headless runs the server serves the folder under a generation
 * prefix (`/g/<gen>/scenes/level1.scene.js`): a new prefix re-imports every file. A static build has them bundled.
 */
export interface GameSource {
  /** Imports a game file by its path from the game folder. */
  import(path: string): Promise<Record<string, unknown>>;
  /** Imports a file again, fresh, with every file it imports (an asset that changed). */
  reimport(path: string): Promise<Record<string, unknown>>;
  /** The URL of a game file (sounds, images). */
  url(path: string): string;
  /** A text file of the game, or null when it is not there. */
  text(path: string): Promise<string | null>;
  /** Every scene file (`*.scene.js`), by path from the game folder. */
  scenes: string[];
  /** Every file of the game, by path from the game folder: text() asks for no file that is not here. */
  files: string[];
  /** Where a scene whose import failed with an error that names no file failed (the server checks its files). */
  loadSite?(scene: string, message: string): Promise<{ at: string; message: string } | null>;
}

function encodePath(p: string) {
  return p.split("/").map(encodeURIComponent).join("/");
}

/** The server's game folder under /g/<gen>/. */
export function serverSource(gen: number, scenes: string[], files: string[], nextGen: () => Promise<number>): GameSource {
  const known = new Set(files);
  return {
    scenes,
    files,
    import: (p) => import(/* @vite-ignore */ `/g/${gen}/${encodePath(p)}`),
    reimport: async (p) => import(/* @vite-ignore */ `/g/${await nextGen()}/${encodePath(p)}`),
    url: (p) => `/g/${gen}/${encodePath(p)}`,
    text: async (p) => {
      if (!known.has(p)) return null;
      const r = await natives.fetch(`/g/${gen}/${encodePath(p)}`);
      return r.ok ? r.text() : null;
    },
    loadSite: async (scene, message) => {
      const r = await natives.fetch(`/api/load-site?${new URLSearchParams({ scene, message })}`);
      return r.ok ? ((await r.json()) as { site: { at: string; message: string } | null }).site : null;
    },
  };
}
