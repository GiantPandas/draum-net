import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { IMPORT_MAP } from "./src/shared/importmap.ts";

/** Puts the import map first in each page's head, so the pages and the models share one three.js. */
function importMap(): Plugin {
  return {
    name: "skap-import-map",
    transformIndexHtml: {
      order: "pre",
      handler: () => [{ tag: "script", attrs: { type: "importmap" }, children: JSON.stringify({ imports: IMPORT_MAP }), injectTo: "head-prepend" }],
    },
  };
}

export default defineConfig({
  plugins: [importMap(), react()],
  build: {
    // Its own folder: emptying it leaves the package modules in dist/lib and dist/types alone.
    outDir: "dist/app",
    emptyOutDir: true,
    target: "es2022",
    rolldownOptions: {
      input: { viewer: "index.html", render: "render.html" },
      // Served from npm by the server and resolved by the import map, never bundled.
      external: [/^three(\/|$)/, "three-mesh-bvh", "three-bvh-csg", "manifold-3d", "skap/kit"],
    },
  },
});
