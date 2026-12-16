import { defineConfig } from "vite";

/**
 * The engine as plain ES modules, with its libraries left as imports (the import map or a game's bundler resolves
 * them): draum (what games import), draum/test (playtests) and draum/page (the game page). They share chunks, so
 * a page has one copy of the engine's state.
 */
export default defineConfig({
  build: {
    outDir: "dist/lib",
    emptyOutDir: true,
    target: "es2022",
    minify: false,
    lib: {
      entry: { draum: "src/engine/index.ts", test: "src/engine/test.ts", page: "src/engine/page.ts" },
      formats: ["es"],
      fileName: (_format, name) => `${name}.js`,
    },
    rolldownOptions: {
      external: [/^three(\/|$)/, /^@dimforge\//, "@three.ez/instanced-mesh", "zzfx", /^skap\//],
    },
  },
});
