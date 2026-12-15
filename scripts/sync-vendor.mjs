// Copies packages/net and the PeerJS bundle into every game's vendor/ folder.
// Draum serves game folders under /g/<gen>/ and bare imports only resolve through the page import
// map, so the bridge has to live inside each game folder as plain files (no bundler, no build step).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const gamesDir = path.join(root, 'games');
const netSrc = path.join(root, 'packages', 'net', 'src');
const peerjsBundle = path.join(root, 'vendor', 'peerjs.esm.js');

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dest);
    else fs.copyFileSync(src, dest);
  }
}

if (!fs.existsSync(peerjsBundle)) {
  console.error('vendor/peerjs.esm.js missing — rebuild it from peerjs@1.5.5 (see README)');
  process.exit(1);
}

for (const game of fs.readdirSync(gamesDir, { withFileTypes: true })) {
  if (!game.isDirectory()) continue;
  const gameDir = path.join(gamesDir, game.name);
  if (!fs.existsSync(path.join(gameDir, 'game.js'))) continue; // not a draum game folder
  copyDir(netSrc, path.join(gameDir, 'vendor', 'net'));
  fs.copyFileSync(peerjsBundle, path.join(gameDir, 'vendor', 'peerjs.esm.js'));
  console.log(`synced vendor for ${game.name}`);
}