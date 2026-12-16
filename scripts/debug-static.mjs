// Debug helper: open the static site in headless Chromium and report everything the page says.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const draumDir = process.env.DRAUM_DIR ?? path.join(root, '..', 'draum');
const base = process.env.E2E_BASE ?? 'http://127.0.0.1:8099';
const { chromium } = await import(pathToFileURL(path.join(draumDir, 'node_modules', 'playwright', 'index.mjs')).href);

const browser = await chromium.launch({ headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
const page = await browser.newPage();
page.on('console', (m) => console.log(`[${m.type()}]`, m.text()));
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('response', (r) => {
  if (!r.ok()) console.log(`[http ${r.status()}]`, r.url());
});
page.on('requestfailed', (r) => console.log('[requestfailed]', r.url(), r.failure()?.errorText));
await page.goto(`${base}/play.html?host=DBGR01&name=X`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 8000));
console.log('draumReady:', await page.evaluate(() => (typeof window.draumReady === 'undefined' ? 'undefined' : 'set')));
console.log('boot result:', await page.evaluate(() => window.draumReady ?? null).catch((e) => String(e)));
await browser.close();