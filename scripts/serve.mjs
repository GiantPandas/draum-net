// Zero-dependency static server for the built site — the "no tools, just Node" way to play a game
// you are making (or the demo) locally. Serves dist-site/ with correct MIME types (wasm included),
// binds all interfaces so friends on the same Wi-Fi can reach you by LAN IP, and prints both URLs.
//
//   npm run build:site   # assemble the site first (one second; mostly file copies)
//   npm run serve        # then open the printed http://localhost:... URL
//
// Re-run build:site after editing game files and refresh the browser — a static site cannot
// hot-reload, that is the deal with shipping without a dev server. PORT=<n> changes the port.
//
// Honest caveat (QUICKSTART.md repeats it): browsers only allow microphone access on localhost or
// HTTPS. Playing over a plain http://192.168.x.x LAN address works for everything EXCEPT voice;
// use localhost tabs, or deploy the site (GitHub Pages is HTTPS) for voice across machines.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist-site');
if (!fs.existsSync(path.join(root, 'index.html'))) {
  console.error('dist-site/ is missing — run `npm run build:site` first (it takes about a second).');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

const port = Number(process.env.PORT ?? 4173);
const server = http.createServer((req, res) => {
  let urlPath;
  try {
    urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400).end('bad request');
    return;
  }
  if (urlPath.endsWith('/')) urlPath += 'index.html';
  const file = path.normalize(path.join(root, urlPath));
  // never leave the site root, whatever the URL asks for
  if (!file.startsWith(root)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'cache-control': 'no-store', // rebuild-and-refresh is the dev loop; never cache the game
    }).end(data);
  });
});

server.listen(port, '0.0.0.0', () => {
  const ips = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
  console.log(`serving dist-site/ — open http://localhost:${port}`);
  for (const ip of ips) console.log(`  same Wi-Fi friends: http://${ip}:${port}  (voice needs localhost or HTTPS — see QUICKSTART.md)`);
});