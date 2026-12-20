import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const draumDir = process.env.DRAUM_DIR ?? path.join(root, 'engine');
const { chromium } = await import(pathToFileURL(path.join(draumDir, 'node_modules', 'playwright', 'index.mjs')).href);
const { startServer } = await import(pathToFileURL(path.join(draumDir, 'src', 'node', 'server.ts')).href);
const server = await startServer({ root: path.join(root, 'games', 'rounds3d') });
const browser = await chromium.launch({ headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('PAGEERROR:', e.message));
await page.goto(`${server.url}/play.html?sandbox&name=Ada`, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForFunction(() => window.draumReady !== undefined, { timeout: 30000 });
await page.waitForFunction(() => typeof window.__testJuice === 'function', { timeout: 20000 });
await page.evaluate((c) => { const g = window.__testJuice().game; const m = g.pstate.get(0); if (m) m.ch = c; }, process.argv[2] || 'spacechad');
await page.waitForFunction(() => { const a = window.__actorOf?.(0); return a?.charId && a?.avatar?.built && a.avatar.gun; }, { timeout: 25000 });
await page.waitForTimeout(700);

const axes = () => page.evaluate(() => {
  const av = window.__actorOf(0).avatar;
  const gun = av.gun; gun.updateWorldMatrix(true, false);
  const m = gun.matrixWorld.elements; // col-major: [0..3]=X(right) [4..7]=Y(up) [8..11]=Z(barrel) [12..15]=pos
  const n = (a, b, c) => { const l = Math.hypot(m[a], m[b], m[c]) || 1; return [+(m[a] / l).toFixed(2), +(m[b] / l).toFixed(2), +(m[c] / l).toFixed(2)]; };
  const socket = gun.parent; socket.updateWorldMatrix(true, false);
  const sm = socket.matrixWorld.elements;
  const hand = av.body.getObjectByName('hand_r'); hand.updateWorldMatrix(true, false);
  const hm = hand.matrixWorld.elements;
  return {
    gunY: +m[13].toFixed(3), socketY: +sm[13].toFixed(3), handY: +hm[13].toFixed(3),
    barrel: n(8, 9, 10), up: n(4, 5, 6), right: n(0, 1, 2),
  };
});
const fmt = (r) => `gunY=${r.gunY} sockY=${r.socketY} handY=${r.handY} | barrel=${r.barrel} up=${r.up} right=${r.right}`;
console.log('idle  :', fmt(await axes()));
await page.evaluate(() => window.__actorOf(0).avatar.playShot());
await page.waitForTimeout(200); console.log('shoot :', fmt(await axes()));
await page.waitForTimeout(900);
await page.evaluate(() => window.__actorOf(0).avatar.playReload());
await page.waitForTimeout(300); console.log('reload:', fmt(await axes()));
await page.waitForTimeout(400); console.log('reload2:', fmt(await axes()));
await browser.close();
await server.close?.();