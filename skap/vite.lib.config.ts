import { defineConfig } from "vite";

/**
 * The package's public modules, skap/runtime and skap/kit, as plain ES modules with three.js left as an
 * import. Built after the pages, into dist/lib (the server serves the kit from there to models in the browser).
 */
export default defineConfig({
  build: {
    outDir: "dist/lib",
    emptyOutDir: true,
    target: "es2022",
    minify: false,
    lib: {
      entry: { runtime: "src/runtime/index.ts", kit: "src/kit/index.ts" },
      formats: ["es"],
      fileName: (_format, name) => `${name}.js`,
    },
    rolldownOptions: {
      external: [/^three(\/|$)/],
    },
  },
});
