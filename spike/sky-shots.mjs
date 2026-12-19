/**
 * Throwaway art harness (not a gate): boot rounds3d in sandbox mode, hard-cut each space-sky
 * variant via window.__testSky and screenshot it, for reviewing the procedural dome scenes.
 * Usage: node spike/sky-shots.mjs   → spike/sky-{0..3}.png
 */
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
  args: [
    '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  ],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error' && !m.text().includes('config.json')) errors.push(`console: ${m.text()}`);
});

await page.goto(`${server.url}/play.html?sandbox&name=Ada`, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForFunction(() => window.draumReady !== undefined, { timeout: 30000 });
await page.waitForFunction(() => typeof window.__testSky === 'function', { timeout: 15000 });
await page.waitForTimeout(4000); // scene build + shader compile + a few rendered frames

for (let i = 0; i < 4; i++) {
  await page.evaluate((v) => window.__testSky(v), i);
  await page.waitForTimeout(900);
  const shot = path.join(here, `sky-${i}.png`);
  await page.screenshot({ path: shot });
  console.log('shot', shot);
}

await browser.close();
await server.close?.();
if (errors.length) {
  console.log('ERRORS:');
  for (const e of errors.slice(0, 12)) console.log(' ', e);
  process.exitCode = 1;
} else {
  console.log('no page errors');
}
process.exit(process.exitCode ?? 0);