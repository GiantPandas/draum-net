// mp check — static sanity for every game folder, no browser needed:
//   header parses and points at a scene that exists; every relative import in the scene resolves;
//   ui.html exists; vendor/net is byte-identical to packages/net (run npm run sync if not);
//   the PeerJS bundle is present.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const gamesDir = path.join(root, 'games');
const problems = [];
const notes = [];

for (const game of fs.readdirSync(gamesDir, { withFileTypes: true })) {
  const dir = path.join(gamesDir, game.name);
  if (!game.isDirectory() || !fs.existsSync(path.join(dir, 'game.js'))) continue;

  // header: a plain literal module — node can import it directly
  let gameHeader = null;
  try {
    gameHeader = (await import(pathToFileURL(path.join(dir, 'game.js')).href)).game;
  } catch (e) {
    problems.push(`${game.name}: game.js did not parse (${e.message})`);
    continue;
  }
  if (!gameHeader?.main) problems.push(`${game.name}: game.js has no game.main`);
  else if (!fs.existsSync(path.join(dir, gameHeader.main))) problems.push(`${game.name}: scene ${gameHeader.main} missing`);

  // scene imports resolve inside the folder
  const scenePath = path.join(dir, gameHeader?.main ?? 'scenes/main.scene.js');
  if (fs.existsSync(scenePath)) {
    const text = fs.readFileSync(scenePath, 'utf8');
    for (const m of text.matchAll(/from\s+'(\.[^']+)'/g)) {
      if (!fs.existsSync(path.resolve(path.dirname(scenePath), m[1]))) {
        problems.push(`${game.name}: scene imports missing file ${m[1]}`);
      }
    }
  }

  if (!fs.existsSync(path.join(dir, 'ui.html'))) problems.push(`${game.name}: ui.html missing (menu/HUD)`);

  // vendor freshness: byte-identical copy of the bridge package
  const netSrc = path.join(root, 'packages', 'net', 'src');
  const netVendor = path.join(dir, 'vendor', 'net');
  for (const f of fs.readdirSync(netSrc)) {
    const a = path.join(netSrc, f);
    const b = path.join(netVendor, f);
    if (!fs.existsSync(b)) problems.push(`${game.name}: vendor/net/${f} missing — run npm run sync`);
    else if (!fs.readFileSync(a).equals(fs.readFileSync(b))) problems.push(`${game.name}: vendor/net/${f} stale — run npm run sync`);
  }
  if (!fs.existsSync(path.join(dir, 'vendor', 'peerjs.esm.js'))) {
    problems.push(`${game.name}: vendor/peerjs.esm.js missing — run npm run sync`);
  }

  // feature plugins: every packages/features/* must be byte-identical in the game's vendor/
  const featuresSrc = path.join(root, 'packages', 'features');
  if (fs.existsSync(featuresSrc)) {
    for (const feature of fs.readdirSync(featuresSrc, { withFileTypes: true })) {
      if (!feature.isDirectory()) continue;
      const srcDir = path.join(featuresSrc, feature.name);
      const vendorDir = path.join(dir, 'vendor', 'features', feature.name);
      const walk = (d, rel) => {
        for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
          const r = rel ? `${rel}/${entry.name}` : entry.name;
          if (entry.isDirectory()) walk(path.join(d, entry.name), r);
          else {
            const a = path.join(d, entry.name);
            const b = path.join(vendorDir, r);
            if (!fs.existsSync(b)) problems.push(`${game.name}: vendor/features/${r} missing — run npm run sync`);
            else if (!fs.readFileSync(a).equals(fs.readFileSync(b))) {
              problems.push(`${game.name}: vendor/features/${r} stale — run npm run sync`);
            }
          }
        }
      };
      walk(srcDir, '');
    }
  }
  notes.push(`${game.name}: ${gameHeader?.name ?? game.name} checked`);
}

for (const n of notes) console.log(`✓ ${n}`);
for (const p of problems) console.error(`✗ ${p}`);
console.log(problems.length ? `\nmp check: ${problems.length} problem(s)` : '\nmp check: clean');
process.exit(problems.length ? 1 : 0);