// Assembles the static Pages site into dist-site/:
//   lib/     the draum runtime (vendored copy, else the sibling checkout's dist/lib)
//   game/    the game folder, vendor included — every file the boot manifest lists
//   play.html + index.html   a generated boot page: relative import map + frozen file manifest
// No server anywhere: the room lives in the host player's tab (PLAN.md D1/D5).
// GAME=<folder> picks which game under games/ the site serves (default coin-rally).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist-site');
const gameName = process.env.GAME ?? 'coin-rally';
const gameDir = path.join(root, 'games', gameName);
if (!fs.existsSync(path.join(gameDir, 'game.js'))) {
  console.error(`no game at games/${gameName} (set GAME=<folder>)`);
  process.exit(1);
}
const gameHeader = (await import(pathToFileURL(path.join(gameDir, 'game.js')).href)).game;
// SITE_TITLE overrides the generated page title (a deploy site can brand itself differently
// from the studio default); the workflow of a mirror repo sets it, local builds keep the default.
const siteTitle = process.env.SITE_TITLE ?? `${gameHeader.name ?? gameName} — draum-net`;
const draumDir = process.env.DRAUM_DIR ?? path.join(root, 'engine');
// vendor/engine mirrors the server's URL space (lib/, node_modules/, skap/); a bare dist/lib copy
// serves only engine chunks, which is enough when the game imports nothing else.
const vendored = path.join(root, 'vendor', 'engine');
const libSource = fs.existsSync(path.join(vendored, 'lib'))
  ? vendored
  : path.join(draumDir, 'dist', 'lib');
if (!fs.existsSync(libSource)) {
  console.error('no engine runtime: run npm run vendor-engine (or point DRAUM_DIR at a built draum)');
  process.exit(1);
}

function copyDir(from, to, skip = []) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (skip.includes(entry.name)) continue;
    const s = path.join(from, entry.name);
    const d = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(s, d, skip);
    else fs.copyFileSync(s, d);
  }
}

function scan(dir, rel = '') {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['.draum', 'node_modules'].includes(entry.name)) continue;
    const r = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...scan(path.join(dir, entry.name), r));
    else files.push(r);
  }
  return files;
}

fs.rmSync(out, { recursive: true, force: true });
if (libSource === vendored) {
  // copy the whole URL mirror: lib/, node_modules/, skap/ land directly in the site root
  for (const entry of fs.readdirSync(vendored)) {
    if (entry === 'VERSION') continue;
    copyDir(path.join(vendored, entry), path.join(out, entry));
  }
} else {
  copyDir(libSource, path.join(out, 'lib'));
}
copyDir(gameDir, path.join(out, 'game'), ['.draum', 'node_modules']);

const files = scan(gameDir).filter((f) => !f.startsWith('vendor/') || f.endsWith('.js'));
const scenes = files.filter((f) => f.endsWith('.scene.js'));

// the import map of the engine's own play page, made relative so any Pages path works
const mapSource = [path.join(root, 'vendor', 'engine-play.html'), path.join(draumDir, 'dist', 'app', 'play.html')]
  .map((p) => (fs.existsSync(p) ? p : null))
  .find(Boolean);
if (!mapSource) {
  console.error('no engine play page found: run npm run vendor-engine');
  process.exit(1);
}
const builtPlay = fs.readFileSync(mapSource, 'utf8');
const mapMatch = builtPlay.match(/<script type="importmap">(.*?)<\/script>/s);
if (!mapMatch) {
  console.error('could not find the import map in the engine play page');
  process.exit(1);
}
const importMap = mapMatch[1].replaceAll('"/lib/', '"./lib/');

const boot = `<script type="module">
  import { bootPage } from 'draum/page';
  const BASE = './game/';
  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
  const files = ${JSON.stringify(files)};
  const scenes = ${JSON.stringify(scenes)};
  // Static source: every game file is right here; reimport cannot hot-reload (that is the deal with a CDN)
  const source = {
    scenes,
    files,
    import: (p) => import(BASE + enc(p)),
    reimport: (p) => import(BASE + enc(p)),
    url: (p) => BASE + enc(p),
    text: async (p) => {
      if (!files.includes(p)) return null;
      const r = await fetch(BASE + enc(p));
      return r.ok ? r.text() : null;
    },
  };
  window.draumReady = bootPage({ source, mode: 'play' });
</script>`;

const page = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${siteTitle}</title>
    <style>html,body{background:#0e0f11;height:100%;margin:0;overflow:hidden}#stage{position:absolute;top:0;left:0}</style>
    <script type="importmap">${importMap}</script>
    ${boot}
  </head>
  <body>
    <div id="stage"></div>
  </body>
</html>
`;
fs.writeFileSync(path.join(out, 'play.html'), page);
fs.writeFileSync(path.join(out, 'index.html'), page);

// optional net overrides (TURN credentials, self-hosted broker), editable after deploy without a
// rebuild; the game fetches this relative to the page and falls back to peerjs defaults when absent
const publicConfig = path.join(root, 'public', 'config.json');
if (fs.existsSync(publicConfig)) fs.copyFileSync(publicConfig, path.join(out, 'config.json'));
else fs.writeFileSync(path.join(out, 'config.json'), '{}\n');

const kb = (p) => Math.round(fs.statSync(p).size / 1024);
console.log(`site built: ${out} (${files.length} game files, ${kb(path.join(out, 'lib', 'draum', 'draum.js'))}KB draum runtime)`);