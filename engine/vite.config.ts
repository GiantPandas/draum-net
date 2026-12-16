import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { IMPORT_MAP } from "./src/shared/importmap.ts";

/** Puts the import map first in each page's head, so the pages and the game share one three.js and one engine. */
function importMap(): Plugin {
  return {
    name: "draum-import-map",
    transformIndexHtml: {
      order: "pre",
      handler: () => [{ tag: "script", attrs: { type: "importmap" }, children: JSON.stringify({ imports: IMPORT_MAP }), injectTo: "head-prepend" }],
    },
  };
}

export default defineConfig({
  plugins: [importMap(), react()],
  // Monaco's workers (src/dev/code/monaco.ts imports them with ?worker) are ES modules bundled next to the page.
  worker: { format: "es" },
  build: {
    outDir: "dist/app",
    emptyOutDir: true,
    target: "es2022",
    // Monaco is one lazy chunk of about 4 MB (and its TypeScript worker 7 MB), loaded when a file is first opened
    chunkSizeWarningLimit: 6000,
    rolldownOptions: {
      input: { dev: "index.html", play: "play.html" },
      // Served by the server and resolved by the import map, never bundled.
      external: [/^three(\/|$)/, /^draum(\/|$)/, /^skap\//, /^@dimforge\//, "@three.ez/instanced-mesh", "zzfx"],
    },
  },
});
