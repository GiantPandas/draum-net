// Vendors everything the static Pages build needs into vendor/engine/, mirroring the draum server's
// /lib URL space exactly (the import map in the engine's play page references files under different
// roots: draum's dist/lib, node_modules packages, linked skap). Resolution mirrors the server's:
// import-map exact/prefix hits, relative specifiers, and new URL(...) siblings (the Rapier wasm).
// Re-run after updating the engine: npm run vendor-engine
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const draumDir = process.env.DRAUM_DIR ?? path.join(root, '..', 'draum');
const require = createRequire(path.join(draumDir, 'package.json'));
const distLib = path.join(draumDir, 'dist', 'lib');
if (!fs.existsSync(distLib)) {
  console.error(`no dist/lib at ${distLib} — build the engine first (npm run build in the draum checkout)`);
  process.exit(1);
}

const out = path.join(root, 'vendor', 'engine');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// the engine's own play page carries the import map; build-static rewrites it to relative paths
const playPage = path.join(draumDir, 'dist', 'app', 'play.html');
if (!fs.existsSync(playPage)) {
  console.error('no dist/app/play.html in the draum checkout');
  process.exit(1);
}
fs.copyFileSync(playPage, path.join(root, 'vendor', 'engine-play.html'));
const mapJson = fs.readFileSync(playPage, 'utf8').match(/<script type="importmap">(.*?)<\/script>/s)[1];
const parsed = JSON.parse(mapJson);
const map = parsed.imports ?? parsed;

/** Where an import-map target's files live on disk (mirrors the server's resolution). */
function diskBaseFor(key, target) {
  if (target.startsWith('/lib/draum/')) return distLib;
  let bare = key.replace(/\/$/, '');
  while (bare) {
    try {
      return path.dirname(require.resolve(`${bare}/package.json`));
    } catch (e) {
      // some packages (three >= 0.18x) do not export ./package.json — fall back to the folder
      if (e?.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED') {
        const dir = path.join(draumDir, 'node_modules', bare);
        if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
      }
      const cut = bare.lastIndexOf('/');
      if (cut <= 0) break;
      bare = bare.slice(0, cut);
    }
  }
  return null;
}

/** The URL-space root of a vendored file's disk origin. */
function diskFor(urlPath) {
  if (urlPath.startsWith('lib/draum/')) return path.join(distLib, urlPath.slice('lib/draum/'.length));
  for (const key of Object.keys(map)) {
    const target = map[key];
    const base = diskBaseFor(key, target);
    if (!base) continue;
    const sub = target.replace(/^\/lib\/[^/]+\//, '');
    if (key.endsWith('/')) {
      if (!urlPath.startsWith(target)) continue;
      const disk = path.join(base, sub, urlPath.slice(target.length));
      if (fs.existsSync(disk)) return disk;
    } else if (urlPath === target) {
      return path.join(base, sub);
    }
  }
  return path.join(distLib, path.basename(urlPath));
}

const copied = new Set();
const warnings = [];

function copyFrom(diskFile, urlPath) {
  if (copied.has(urlPath)) return;
  if (!fs.existsSync(diskFile)) {
    warnings.push(`missing on disk: ${diskFile}`);
    return;
  }
  const dest = path.join(out, urlPath);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  let text = null;
  if (diskFile.endsWith('.js') || diskFile.endsWith('.mjs')) {
    text = fs.readFileSync(diskFile, 'utf8');
    // the server's Rapier patch: fetch the wasm as a file instead of inlining ~4 MB of base64
    if (/rapier.*\.mjs$/.test(diskFile)) {
      text = text.replace(
        /\w+\.toByteArray\("[A-Za-z0-9+/=]+"\)\.buffer/,
        () => `new URL(${JSON.stringify('rapier_wasm3d_bg.wasm')}, import.meta.url)`,
      );
    }
  }
  fs.writeFileSync(dest, text ?? fs.readFileSync(diskFile));
  copied.add(urlPath);
}

/** Resolve one specifier from a module at urlPath (browser rules: relative or import-map). */
function resolveSpec(spec, urlPath, ownerDisk) {
  const dir = path.posix.dirname(urlPath);
  if (spec.startsWith('.')) {
    const rel = path.posix.normalize(path.posix.join(dir, spec));
    // try the owner's disk dir first, then dist/lib (engine chunks live together)
    for (const c of [path.join(path.dirname(ownerDisk), spec), path.join(distLib, spec)]) {
      if (fs.existsSync(c)) return copyFrom(c, rel);
    }
    warnings.push(`unresolved relative ${spec} from ${urlPath}`);
    return;
  }
  let key = map[spec] ? spec : null;
  if (!key) {
    const prefixes = Object.keys(map).filter((k) => k.endsWith('/') && spec.startsWith(k));
    prefixes.sort((a, b) => b.length - a.length);
    key = prefixes[0] ?? null;
  }
  if (!key) {
    warnings.push(`unresolved bare ${spec} from ${urlPath}`);
    return;
  }
  const target = map[key];
  const base = diskBaseFor(key, target);
  if (!base) {
    warnings.push(`no disk base for import-map key ${key}`);
    return;
  }
  const sub = target.replace(/^\/lib\/[^/]+\//, '');
  const rest = key.endsWith('/') ? spec.slice(key.length) : '';
  const modDisk = path.join(base, sub, rest);
  copyFrom(modDisk, target + rest);
  // the wasm sibling of a patched rapier module (same directory as the module)
  if (/rapier.*\.mjs$/.test(modDisk)) {
    copyFrom(
      path.join(path.dirname(modDisk), 'rapier_wasm3d_bg.wasm'),
      path.posix.join(path.posix.dirname(target + rest), 'rapier_wasm3d_bg.wasm'),
    );
  }
}

/** Walk one vendored module: relative imports, bare imports, new URL siblings. */
function walk(urlPath) {
  const file = path.join(out, urlPath);
  if (!file.endsWith('.js') && !file.endsWith('.mjs')) return;
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return;
  }
  const ownerDisk = diskFor(urlPath);
  // scan comment-free text: skap ships doc comments with example imports that are not real.
  // Line comments strip first (a string can contain "/*" — block-first would swallow real code).
  // The import( lookbehind skips method calls like source.import("game.js"), handled by the page's
  // source object; bundler output uses double quotes, game scripts single — accept both.
  const scan = text.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of scan.matchAll(/from\s+'([^']+)'|from\s+"([^"]+)"/g)) resolveSpec(m[1] ?? m[2], urlPath, ownerDisk);
  for (const m of scan.matchAll(/(?<![.\w])import\(\s*'([^']+)'\s*\)|(?<![.\w])import\(\s*"([^"]+)"\s*\)/g)) resolveSpec(m[1] ?? m[2], urlPath, ownerDisk);
  for (const m of text.matchAll(/new URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g)) {
    const rel = path.posix.normalize(path.posix.join(path.posix.dirname(urlPath), m[1]));
    if (!copied.has(rel) && fs.existsSync(path.join(path.dirname(ownerDisk), m[1]))) {
      copyFrom(path.join(path.dirname(ownerDisk), m[1]), rel);
    }
  }
}

// seed: draum's runtime chunks live under the /lib/draum/ URL namespace (mirrors dist/lib)
for (const name of fs.readdirSync(distLib)) {
  const disk = path.join(distLib, name);
  if (!fs.statSync(disk).isFile()) continue;
  copyFrom(disk, `lib/draum/${name}`);
}

// walk everything until nothing new appears (chunks import chunks)
for (let pass = 0; ; pass++) {
  const before = copied.size;
  for (const urlPath of [...copied]) walk(urlPath);
  if (copied.size === before) break;
  if (pass > 12) {
    warnings.push('walk did not converge after 12 passes');
    break;
  }
}

// Pass 2: game files' bare imports. build-static copies vendor/engine verbatim and pages resolve
// game code through the same import map — so addons engine chunks never pull in (rig's three/addons
// GLTFLoader, for one) must land in the mirror here too, or the deployed site breaks while dev works.
const gamesDir = path.join(root, 'games');
if (fs.existsSync(gamesDir)) {
  const seenModules = new Set(); // urlPaths mirrored in pass 2 (cycle guard; engine copies may repeat harmlessly)

  // strip LINE comments first, then block comments: a string literal can contain "/*" (the rig's
  // header writes 'three/addons/*'), and block-first stripping would swallow real imports from the
  // quote to the next closing marker. Line-first keeps quoted globs out of the way.
  const scanText = (file) => fs.readFileSync(file, 'utf8')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');   // doc comments carry example imports that are not real
  const staticSpecs = (text) => [...text.matchAll(/from\s+'([^']+)'|from\s+"([^"]+)"/g)].map((m) => m[1] ?? m[2]);
  const dynamicSpecs = (text) => [...text.matchAll(/import\(\s*'([^']+)'\s*\)|import\(\s*"([^"]+)"\s*\)/g)].map((m) => m[1] ?? m[2]);

  /** Mirror one module (url space + its disk origin) and everything it imports, recursively. */
  function mirrorModule(urlPath, diskFile) {
    if (seenModules.has(urlPath) || !fs.existsSync(diskFile)) return;
    seenModules.add(urlPath);
    copyFrom(diskFile, urlPath);
    const text = scanText(diskFile);
    const dir = path.dirname(diskFile);
    for (const spec of [...staticSpecs(text), ...dynamicSpecs(text)]) {
      if (spec.startsWith('.')) {
        mirrorModule(path.posix.normalize(path.posix.join(path.posix.dirname(urlPath), spec)), path.resolve(dir, spec));
      } else copyBare(spec);
    }
  }

  function copyBare(spec) {
    if (spec === 'draum' || spec.startsWith('draum/')) return; // engine chunks are seeded above
    let key = map[spec] ? spec : null;
    if (!key) {
      const prefixes = Object.keys(map).filter((k) => k.endsWith('/') && spec.startsWith(k)).sort((a, b) => b.length - a.length);
      key = prefixes[0] ?? null;
    }
    if (!key) {
      // only module-shaped specs are worth a warning: prose inside strings ("... from \"srgb-linear\""
      // in GLTFLoader's own warn text) matches the regex too, and a dot-less word is never an import
      if (spec.includes('/') || spec.startsWith('@')) warnings.push(`unresolved game import: ${spec}`);
      return;
    }
    const base = diskBaseFor(key, map[key]);
    if (!base) { warnings.push(`no disk base for import-map key ${key}`); return; }
    const target = map[key].replace(/^\//, '');
    const sub = map[key].replace(/^\/lib\/[^/]+\//, '');
    const rest = spec.endsWith('/') ? '' : spec.slice(key.length);
    if (seenModules.has(target + rest)) return;
    mirrorModule(target + rest, path.join(base, sub, rest));
  }

  function scanGameDisk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['node_modules', '.draum'].includes(entry.name)) continue;
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) scanGameDisk(p);
      else if (p.endsWith('.js')) {
        const text = scanText(p);
        for (const spec of [...staticSpecs(text), ...dynamicSpecs(text)]) if (!spec.startsWith('.')) copyBare(spec);
      }
    }
  }
  scanGameDisk(gamesDir);
}

fs.writeFileSync(
  path.join(out, 'VERSION'),
  `draum ${execSync('git rev-parse HEAD', { cwd: draumDir }).toString().trim()}\nvendored ${new Date().toISOString()}\nsource ${draumDir}\n`,
);

let total = 0;
const walkSize = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walkSize(p);
    else total += fs.statSync(p).size;
  }
};
walkSize(out);
console.log(`vendored ${copied.size} files (${(total / 1024 / 1024).toFixed(1)} MB) → vendor/engine`);
for (const w of [...new Set(warnings)].slice(0, 10)) console.warn(`  warn: ${w}`);