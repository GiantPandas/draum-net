/**
 * Shared end-to-end harness scaffolding — every gate used to re-carry the same playwright import,
 * server boot, chromium flags, error watcher and boot check (the rounds3d roadmap's B-2: this is a
 * pure win, zero risk). Gates keep their own scenarios and assertions; this is only the plumbing.
 *
 *   const h = await openHarness({ gameDir, initScript });     // server + browser + tab opener
 *   const { page, errors } = await h.open('?host=CODE&name=Ada');
 *   ... assertions ...
 *   await h.close();
 *
 * `E2E_BASE=<url>` points every gate at an already-served site instead of booting one — the same
 * trick smoke-tests a live Pages deploy after pushing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Console/WebGL noise every headless swiftshader run produces by design — filtered, not errors. */
export const NOISE = /THREE\.WebGLRenderer|GPU stall|GroupMarkerNotSet|Automatic fallback to software WebGL|\[\.WebGL-|^Failed to load resource: /;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const stamp = () => new Date().toISOString().slice(11, 19);

const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.join(here, '..');

/** The sibling draum checkout: playwright, the static server and tsx all come from it. */
export function draumDir() {
  return process.env.DRAUM_DIR ?? path.join(repoRoot, '..', 'draum');
}

// Windows absolute paths are not importable as-is: every dynamic import needs a file:// URL
async function loadDraum() {
  const dir = draumDir();
  const { chromium } = await import(pathToFileURL(path.join(dir, 'node_modules', 'playwright', 'index.mjs')).href);
  const { startServer } = await import(pathToFileURL(path.join(dir, 'src', 'node', 'server.ts')).href);
  return { chromium, startServer };
}

/** Flags that keep headless Chromium honest: software GL + no background throttling. */
export const CHROMIUM_ARGS = [
  '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  '--autoplay-policy=no-user-gesture-required',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
];

/** Collect pageerror + console errors, filtering the known-benign noise (config.json 404 by design). */
export function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const url = m.location()?.url ?? '';
    if (/config\.json$/.test(url)) return; // the optional site config 404s by design on plain hosts
    errors.push(`console: ${m.text()}`);
  });
  return errors;
}

export const realErrors = (list) => list.filter((e) => !NOISE.test(e));

/**
 * Boot one run's harness. Returns { origin, open(query, opts), close }.
 * initScript (optional) is added to every tab — voice gates use it to synthesize mics.
 */
export async function openHarness({ gameDir = path.join(repoRoot, 'games', 'coin-rally'), initScript } = {}) {
  const { chromium, startServer } = await loadDraum();
  const baseUrl = process.env.E2E_BASE ?? null;
  const server = baseUrl ? null : await startServer({ root: gameDir });
  const origin = baseUrl ?? server.url;
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_ARGS });

  const open = async (query, { viewport = { width: 1280, height: 720 } } = {}) => {
    const page = await browser.newPage({ viewport });
    if (initScript) await page.addInitScript(initScript);
    const errors = watchErrors(page);
    await page.goto(`${origin}/play.html?${query}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => window.draumReady !== undefined, { timeout: 30000 });
    const boot = await page.evaluate(() => window.draumReady);
    if (!boot?.ok) throw new Error(`tab did not boot (${query}): ${JSON.stringify(boot?.error ?? boot).slice(0, 400)}`);
    return { page, errors };
  };

  const close = async () => {
    await browser.close();
    await server?.close();
  };
  return { origin, open, close };
}

/** Standard verdict shape + printer every gate writes: checks, ok flag, note, then a JSON result file. */
export function report(verdict, fileName) {
  fs.writeFileSync(path.join(repoRoot, fileName), JSON.stringify(verdict, null, 2) + '\n');
  verdict.ok ? console.log(`${stamp()} ${verdict.name ?? 'VERDICT'} VERDICT: PASS`) : console.log(`${stamp()} ${verdict.name ?? 'VERDICT'} VERDICT: FAIL`);
  for (const [name, pass] of verdict.checks ?? []) console.log(`  ${pass ? '✓' : '✗'} ${name}`);
}