/**
 * Load gate: one authority + seven bot clients in a single room — phase 4's "8-bot soak".
 *
 *   tab A  ?host=LOAD01&name=Ada                          authority (the room lives here)
 *   tabs B..H  ?join=LOAD01&name=BotN&auto=coin           staggered joins, bots steer to coins
 *
 * Proves at full table size: membership converges for everyone, the room keeps deciding pickups,
 * RTT telemetry stays alive on every client and no tab errors under load. Default soak is 15 s;
 * the honest phase-4 acceptance (10 minutes stable) is `LOAD_SOAK_MS=600000 npm run test:load`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const draumDir = process.env.DRAUM_DIR ?? path.join(root, '..', 'draum');
const ROOM = 'LOAD01';
const BOTS = 7; // + the authority = a full 8-player table
const SOAK_MS = Number(process.env.LOAD_SOAK_MS ?? 15_000);
const NOISE = /THREE\.WebGLRenderer|GPU stall|GroupMarkerNotSet|Automatic fallback to software WebGL|\[\.WebGL-|^Failed to load resource: /;

// Windows absolute paths are not importable as-is: every dynamic import needs a file:// URL
const { chromium } = await import(pathToFileURL(path.join(draumDir, 'node_modules', 'playwright', 'index.mjs')).href);
const { startServer } = await import(pathToFileURL(path.join(draumDir, 'src', 'node', 'server.ts')).href);

const baseUrl = process.env.E2E_BASE ?? null;
const server = baseUrl ? null : await startServer({ root: path.join(root, 'games', 'coin-rally') });
const origin = baseUrl ?? server.url;

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
log(`${baseUrl ? `testing the served site at ${origin}` : 'game server up'} — soaking ${SOAK_MS} ms with ${BOTS + 1} tabs`);

const browser = await chromium.launch({
  headless: true,
  args: [
    '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  ],
});

function watch(page) {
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

const readDiag = () => {
  const d = window.__rally;
  if (!d) return null;
  return {
    role: d.role, connected: d.connected, memberCount: d.memberCount, youId: d.youId,
    scores: d.scores, coinsCollected: d.coinsCollected, ping: d.ping ?? null, errors: d.errors,
  };
};

async function open(query) {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  const errors = watch(page);
  await page.goto(`${origin}/play.html?${query}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.draumReady !== undefined, { timeout: 30000 });
  const boot = await page.evaluate(() => window.draumReady);
  if (!boot?.ok) throw new Error(`tab did not boot (${query}): ${JSON.stringify(boot?.error ?? boot).slice(0, 400)}`);
  return { page, errors };
}

let verdict = { ok: false, checks: [], tabs: {}, errors: {}, note: '', soakMs: SOAK_MS };

try {
  const ada = await open(`host=${ROOM}&name=Ada`);
  await ada.page.waitForFunction(() => window.__rally?.role === 'authority', { timeout: 25000 });
  log('authority up; joining bots staggered');

  // staggered joins: dial storms are part of what a real lobby looks like
  const bots = [];
  for (let i = 1; i <= BOTS; i++) {
    const bot = await open(`join=${ROOM}&name=Bot${i}&auto=coin`);
    await bot.page.waitForFunction(() => window.__rally?.connected === true, { timeout: 25000 });
    bots.push(bot);
    log(`Bot${i} connected`);
  }
  await ada.page.waitForFunction((n) => window.__rally?.memberCount >= n, BOTS + 1, { timeout: 15000 });

  // the room must keep deciding pickups under full load
  await ada.page.waitForFunction(() => window.__rally?.coinsCollected > 0, { timeout: 30000 });
  log(`soaking ${SOAK_MS} ms at full table size`);
  await sleep(SOAK_MS);

  const a = await ada.page.evaluate(readDiag);
  const botDiags = [];
  for (const bot of bots) botDiags.push(await bot.page.evaluate(readDiag));

  const allErrors = [
    ...ada.errors.map((e) => ({ tab: 'Ada', e })),
    ...bots.flatMap((b, i) => b.errors.map((e) => ({ tab: `Bot${i + 1}`, e }))),
  ].filter(({ e }) => !NOISE.test(e));

  verdict.checks = [
    [`authority holds the full table (${a.memberCount})`, a.memberCount === BOTS + 1],
    [`every bot converged on the roster`, botDiags.every((d) => d?.connected === true && d.memberCount === BOTS + 1)],
    [`the room keeps deciding pickups under load (collected=${a.coinsCollected})`, a.coinsCollected > 0],
    [`bots keep scoring across rounds`, botDiags.some((d) => Object.values(d?.scores ?? {}).some((s) => s > 0))],
    [`every bot measures the round trip`, botDiags.every((d) => typeof d?.ping === 'number' && d.ping >= 0)],
    [`no page errors across ${BOTS + 1} tabs`, allErrors.length === 0],
  ];
  verdict.ok = verdict.checks.every(([, pass]) => pass);
  verdict.tabs = { ada: a, bots: botDiags };
  verdict.errors = Object.fromEntries(allErrors.slice(0, 20).map(({ tab, e }) => [tab, e]));
} catch (e) {
  verdict.note = String(e?.stack ?? e?.message ?? e);
  log('FAILED:', verdict.note.slice(0, 600));
}

verdict.ok ? log('LOAD VERDICT: PASS') : log('LOAD VERDICT: FAIL');
for (const [name, pass] of verdict.checks) log(`  ${pass ? '✓' : '✗'} ${name}`);
fs.writeFileSync(path.join(root, 'load-result.json'), JSON.stringify(verdict, null, 2) + '\n');
await browser.close();
await server?.close();
process.exit(verdict.ok ? 0 : 1);