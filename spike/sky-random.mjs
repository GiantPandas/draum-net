// REQ-031 verification: the test range (sandbox) rolls a RANDOM space scene on entry.
// The engine seeds Math.random (deterministic), so SpaceSky.random() uses crypto.getRandomValues
// (unpredictable, like roomCode()). Boot the sandbox several times (sky ON) and confirm the dome
// renders and the variant VARIES across entries — "always Nebula in the test room" is gone.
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

const BOOT = 8;
const picks = [];
let domeOk = true;
for (let boot = 0; boot < BOOT; boot++) {
  await page.goto(`${server.url}/play.html?sandbox=1&name=Tester&_=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.draumReady !== undefined, { timeout: 30000 });
  await page.waitForFunction(() => window.__rounds3d?.phase === 'round' && (window.__rounds3d?.dummies ?? 0) >= 4, { timeout: 30000 });
  const r = await page.evaluate(() => {
    const g = window.__testJuice().game;
    const sky = g.sky;
    return { variant: sky?._variant, dome: !!sky?.group?.getObjectByName?.('SkyDome'), off: sky?._skyOff === true };
  });
  if (!r.dome || r.off) domeOk = false;
  picks.push(r.variant);
  console.log(`boot ${boot}:`, JSON.stringify(r));
}
// sanity: crypto-backed random() distributes uniformly over many direct rolls
const dist = await page.evaluate(() => {
  const sky = window.__testJuice().game.sky;
  const d = {}; for (let i = 0; i < 200; i++) { sky.random(0); const v = sky._variant; d[v] = (d[v] || 0) + 1; } return d;
});
console.log('picks across boots:', picks, '| distinct:', new Set(picks).size);
console.log('direct random() dist (200):', dist);
const ok = domeOk && picks.every((v) => v >= 0 && v <= 3) && new Set(picks).size >= 2 && Object.keys(dist).length >= 2;
console.log(ok ? 'PASS: dome renders + test-range sky varies per entry' : 'FAIL: sky not varying / dome missing');
await browser.close();
await server.close?.();