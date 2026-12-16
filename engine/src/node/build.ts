import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { build, type Plugin } from "vite";
import { IMPORT_MAP, LIBS } from "../shared/importmap.js";
import { checkGame } from "./check.js";
import { listFiles } from "./files.js";
import { packageDir, PKG_ROOT, shown } from "./paths.js";
import { patchThreeCore } from "./three-uuid.js";

/**
 * `draum build`: the game as a static folder. Vite bundles the game's JS files (every file, each its own chunk, so
 * scenes and assets import the same way they do from the server) with the engine and its libraries; other files
 * (ui.html, sounds, images) are copied as they are.
 */

const ENTRY = "\0draum-game";

/** Bare names → files on disk: the import map, resolved to the installed packages. */
function aliases(): { find: RegExp; replacement: string }[] {
  const out: { find: RegExp; replacement: string }[] = [];
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  for (const [spec, url] of Object.entries(IMPORT_MAP)) {
    const rest = url.slice("/lib/".length);
    const lib = LIBS.find((l) => rest.startsWith(l.prefix + "/"))!;
    const file = path.join(packageDir(lib.pkg), rest.slice(lib.prefix.length + 1));
    if (spec.endsWith("/")) out.push({ find: new RegExp(`^${esc(spec)}(.*)$`), replacement: file + "$1" });
    else out.push({ find: new RegExp(`^${esc(spec)}$`), replacement: file });
  }
  return out;
}

/** The parts of the JS a build reports, by the package a module comes from. */
const PARTS = ["rapier", "three", "draum", "skap", "game", "other"] as const;
type Part = (typeof PARTS)[number];

/**
 * Splits the bytes of each chunk the bundle writes by part, in the shares of its modules' rendered lengths (their code
 * before minifying); a chunk with no module code goes to other.
 */
function sizes(root: string, into: Record<Part, number>): Plugin {
  const real = (dir: string) => realpathSync(dir) + path.sep;
  const dirs: [Part, string][] = [
    ["rapier", real(packageDir(LIBS.find((l) => l.prefix === "rapier")!.pkg))],
    ["three", real(packageDir("three"))],
    ["draum", real(packageDir("draum"))],
    ["skap", real(packageDir("skap"))],
    ["game", real(root)],
  ];
  return {
    name: "draum-sizes",
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        const bytes = Buffer.byteLength(chunk.code);
        const modules = Object.entries(chunk.modules);
        const rendered = modules.reduce((n, [, m]) => n + m.renderedLength, 0);
        if (!rendered) into.other += bytes;
        else for (const [id, m] of modules) into[dirs.find(([, d]) => id.startsWith(d))?.[0] ?? "other"] += (bytes * m.renderedLength) / rendered;
      }
    },
  };
}

const mb = (bytes: number) => (bytes / 1e6).toFixed(2);

const isTestFile = (f: string) => /\.test\.m?js$/.test(f);

export async function buildGame(root: string, outDir: string): Promise<{ ok: boolean; text: string }> {
  const stat = checkGame(root);
  // the bundle has no playtests: their habit errors (playtest-await) do not stop it
  const habitErrors = stat.habitSites.filter((h) => h.level === "error" && !isTestFile(h.file));
  if (habitErrors.length) {
    const lines = habitErrors.map((h) => `  ${h.file}${h.line ? `:${h.line}:${h.column}` : ""}  ${h.rule}: ${h.message}`);
    return { ok: false, text: [`build: ${habitErrors.length} habit error${habitErrors.length === 1 ? "" : "s"}; fix them or add // habit-ok: <rule> on the line`, ...lines].join("\n") };
  }
  // habit errors are the ones above
  const errors = stat.problems.filter((p) => p.level === "error" && !("rule" in p));
  if (errors.length) {
    return { ok: false, text: ["the game has errors; draum check lists them:", ...errors.map((p) => `  ${p.file}${p.line ? ":" + p.line : ""}  ${p.message}`)].join("\n") };
  }
  if (!existsSync(path.join(PKG_ROOT, "dist", "lib", "page.js"))) throw new Error("the engine is not built (npm run build in the draum folder)");
  const outRel = path.relative(root, outDir);
  const insideOut = (f: string) => !!outRel && !outRel.startsWith("..") && (f === outRel || f.startsWith(outRel + "/"));
  const js = listFiles(root, /\.m?js$/).filter((f) => !isTestFile(f) && !insideOut(f));
  const scenes = js.filter((f) => /\.scene\.m?js$/.test(f));
  // Files that are not code (ui.html, sounds, images, <asset>.params.json) are copied beside the bundle as they are.
  const others = listFiles(root, /./).filter((f) => !/\.(m?js|md)$/.test(f) && !f.endsWith(".manifest.json") && !f.startsWith("playtests/") && !insideOut(f));
  const header = stat.header as { name?: string; view?: [number, number] } | undefined;

  const entryCode = [
    `import { bootPage } from "draum/page";`,
    `const files = {`,
    ...js.map((f) => `  ${JSON.stringify(f)}: () => import(${JSON.stringify(path.join(root, f))}),`),
    `};`,
    `const base = new URL(/* @vite-ignore */ "../", import.meta.url);`,
    `const load = (p) => { const f = files[p]; if (!f) throw new Error("no game file " + p); return f(); };`,
    `const source = {`,
    `  scenes: ${JSON.stringify(scenes)},`,
    `  files: ${JSON.stringify([...js, ...others])},`,
    `  import: load,`,
    `  reimport: load,`,
    `  url: (p) => new URL(p.split("/").map(encodeURIComponent).join("/"), base).href,`,
    // code files are in the bundle, not beside it: there is no text to fetch for them
    `  text: async (p) => { if (!source.files.includes(p) || /\\.m?js$/.test(p)) return null; const r = await fetch(new URL(p, base)); return r.ok ? r.text() : null; },`,
    `};`,
    `const seed = new URLSearchParams(location.search).get("seed");`,
    `window.draumReady = bootPage({ source, mode: "play", seed: seed ? Number(seed) : undefined });`,
  ].join("\n");

  const entry: Plugin = {
    name: "draum-entry",
    resolveId: (id) => (id === ENTRY ? ENTRY : null),
    load: (id) => (id === ENTRY ? entryCode : null),
  };
  // three's uuids on the browser's own random numbers, as the server serves three.core.js
  const threeUuid: Plugin = {
    name: "draum-three-uuid",
    transform: (code, id) => (id.endsWith("three/build/three.core.js") ? { code: patchThreeCore(code), map: null } : null),
  };

  const parts = Object.fromEntries(PARTS.map((p) => [p, 0])) as Record<Part, number>;
  rmSync(outDir, { recursive: true, force: true });
  await build({
    configFile: false,
    root,
    base: "./",
    logLevel: "warn",
    publicDir: false,
    plugins: [entry, threeUuid, sizes(root, parts)],
    resolve: { alias: aliases(), dedupe: ["three"] },
    build: {
      outDir,
      emptyOutDir: true,
      target: "es2022",
      assetsDir: "assets",
      chunkSizeWarningLimit: 8192,
      rolldownOptions: {
        input: { "draum-main": ENTRY },
        output: { entryFileNames: "assets/[name]-[hash].js", chunkFileNames: "assets/[name]-[hash].js" },
      },
    },
  });

  // The page, and the game's other files beside it.
  const main = readdirSync(path.join(outDir, "assets")).find((f) => /^draum-main-[\w-]+\.js$/.test(f));
  if (!main) throw new Error("the bundle has no entry file");
  const [w, h] = header?.view ?? [1280, 720];
  writeFileSync(
    path.join(outDir, "index.html"),
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${(header?.name ?? "game").replace(/[<&]/g, "")}</title>
    <style>html,body{margin:0;height:100%;background:#0e0f11;overflow:hidden}#stage{position:absolute;left:0;top:0;width:${w}px;height:${h}px}</style>
  </head>
  <body>
    <div id="stage"></div>
    <script type="module" src="./assets/${main}"></script>
  </body>
</html>
`,
  );
  for (const f of others) {
    mkdirSync(path.dirname(path.join(outDir, f)), { recursive: true });
    cpSync(path.join(root, f), path.join(outDir, f));
  }
  let copied = 0;
  for (const f of others) copied += statSync(path.join(root, f)).size;
  let total = 0;
  for (const f of readdirSync(path.join(outDir, "assets"))) total += statSync(path.join(outDir, "assets", f)).size;
  // other (the entry, libraries outside the four) when it comes to a hundredth of a MB
  const byPart = PARTS.filter((p) => p !== "other" || mb(parts.other) !== "0.00").map((p) => `${p} ${mb(parts[p])}`);
  return {
    ok: true,
    text: [
      `built ${header?.name ?? "the game"} → ${shown(outDir)}: ${js.length} game files bundled, ${others.length} other file${others.length === 1 ? "" : "s"} copied. Serve the folder with any web server, e.g. npx serve ${shown(outDir)}`,
      `dist: ${mb(total)} MB of JS (${byPart.join(", ")}) and ${mb(copied)} MB of game files`,
    ].join("\n"),
  };
}
