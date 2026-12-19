/** Throwaway perf probe: rAF frame deltas per sky variant + mid-fade, on swiftshader. */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const draumDir = process.env.DRAUM_DIR ?? path.join(root, 'engine');
const { chromium } = await import(pathToFileURL(path.join(draumDir, 'node_modules', 'playwright', 'index.mjs')).href);
const { startServer } = await import(pathToFileURL(path.join(draumDir, 'src', 'node', 'server.ts')).href);

const server = await startServer({ root: path.join(root, 'games', 'rounds3d') });
const browser = await chromium.launch({
  headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
    '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto(`${server.url}/play.html?sandbox&name=Ada`, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForFunction(() => window.draumReady !== undefined, { timeout: 30000 });
await page.waitForTimeout(4000);

const probe = () => page.evaluate(() => new Promise((res) => {
  const ts = []; let last = performance.now(); let n = 0;
  function loop() {
    const now = performance.now(); ts.push(now - last); last = now;
    if (++n < 24) requestAnimationFrame(loop);
    else { ts.sort((a, b) => a - b); res({ med: Math.round(ts[12]), p95: Math.round(ts[22]) }); }
  }
  requestAnimationFrame(loop);
}));

for (let i = 0; i < 4; i++) {
  await page.evaluate((v) => window.__testSky(v), i);
  await page.waitForTimeout(600);
  console.log(`variant ${i} settled:`, JSON.stringify(await probe()));
}
// mid-fade (worst case: two scenes mixed)
await page.evaluate(() => window.__testSky(0));
await page.evaluate(() => { window.__testJuice().game.sky.setVariant(2, 30); }); // long fade to sample mid-transition
await page.waitForTimeout(1500);
console.log('mid-fade (2 scenes):', JSON.stringify(await probe()));

await browser.close();
await server.close?.();
process.exit(0);