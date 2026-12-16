/**
 * Phase-1 end-to-end gate: three headless tabs against the real demo game.
 *
 *   tab A  ?host=E2E001&name=Ada            authority (the room lives here)
 *   tab B  ?join=E2E001&name=Bob&auto=coin  joins, bot steers toward coins
 *   tab C  ?join=E2E001&name=Cleo&auto=coin joins mid-run: must get the welcome baseline
 *
 * Proves: join + welcome baseline, inputs up / authority integrates (movement), coin collection
 * decided by the authority and mirrored to clients, a third peer resyncing onto a running room.
 * Runs through the draum checkout (DRAUM_DIR, default ../draum) for its server + playwright.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const draumDir = process.env.DRAUM_DIR ?? path.join(root, '..', 'draum');
const ROOM = 'E2E001';
const NOISE = /THREE\.WebGLRenderer|GPU stall|GroupMarkerNotSet|Automatic fallback to software WebGL|\[\.WebGL-|^Failed to load resource: /;

// Windows absolute paths are not importable as-is: every dynamic import needs a file:// URL
const { chromium } = await import(pathToFileURL(path.join(draumDir, 'node_modules', 'playwright', 'index.mjs')).href);
const { startServer } = await import(pathToFileURL(path.join(draumDir, 'src', 'node', 'server.ts')).href);

// E2E_BASE points the run at an already-served site (static Pages build) instead of booting one
const baseUrl = process.env.E2E_BASE ?? null;
const server = baseUrl ? null : await startServer({ root: path.join(root, 'games', 'coin-rally') });
const origin = baseUrl ?? server.url;

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
log(baseUrl ? `testing the served site at ${origin}` : `game server up at ${origin}`);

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
    // the optional config.json fetch 404s on a plain static host by design — not an error
    const url = m.location()?.url ?? '';
    if (/config\.json$/.test(url)) return;
    errors.push(`console: ${m.text()}`);
  });
  return errors;
}

const readDiag = () => {
  const d = window.__rally;
  if (!d) return null;
  return {
    role: d.role, code: d.code, youId: d.youId, connected: d.connected, memberCount: d.memberCount,
    scores: d.scores, movedFrom: d.movedFrom, positions: d.positions ?? null,
    coinsCollected: d.coinsCollected, seesBaseline: d.seesBaseline, sounds: d.sounds ?? 0,
    bursts: d.bursts ?? 0, ping: d.ping ?? null, chats: d.chats ?? 0, respawns: d.respawns ?? 0,
    interpMax: d.interpMax ?? 0, errors: d.errors,
  };
};

async function open(query) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = watch(page);
  await page.goto(`${origin}/play.html?${query}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.draumReady !== undefined, { timeout: 30000 });
  const boot = await page.evaluate(() => window.draumReady);
  if (!boot?.ok) throw new Error(`tab did not boot (${query}): ${JSON.stringify(boot?.error ?? boot).slice(0, 400)}`);
  return { page, errors };
}

let verdict = { ok: false, checks: [], tabs: {}, errors: {}, note: '' };

try {
  const ada = await open(`host=${ROOM}&name=Ada`);
  await ada.page.waitForFunction(() => window.__rally?.role === 'authority' && window.__rally?.code, { timeout: 25000 });
  log(`Ada hosts room ${ROOM}`);

  const bob = await open(`join=${ROOM}&name=Bob&auto=coin`);
  await bob.page.waitForFunction(() => window.__rally?.connected === true, { timeout: 25000 });
  await ada.page.waitForFunction(() => window.__rally?.memberCount >= 2, { timeout: 10000 });
  log('Bob joined; authority sees 2 members');

  // movement: the authority integrates Bob's inputs — his position must leave his spawn slot
  const bobSpawn = [6, -6]; // SPAWNS[1], id 1 % 8
  await sleep(6000);
  let a = await ada.page.evaluate(readDiag);
  const bobPos = a.positions?.[1];
  const moved = bobPos ? Math.hypot(bobPos[0] - bobSpawn[0], bobPos[1] - bobSpawn[1]) : 0;

  // collection: the bot walks onto coins; the authority decides, everyone mirrors
  await ada.page.waitForFunction(
    () => Object.values(window.__rally?.scores ?? {}).some((s) => s > 0),
    { timeout: 30000 },
  );
  a = await ada.page.evaluate(readDiag);
  // wait on Bob's own page rather than racing the mirror: his sound counter proves the local
  // playSound call fired when the authority's coin event arrived
  await bob.page.waitForFunction(() => window.__rally?.coinsCollected > 0, { timeout: 10000 });
  const b = await bob.page.evaluate(readDiag);
  const collectedOk = Object.values(b.scores ?? {}).some((s) => s > 0) && b.coinsCollected > 0;

  // chat: Bob sends one line; the authority stamps + relays it, and Cleo will receive it in her backlog
  await bob.page.evaluate(() => window.__rallyChat.send('gg well played'));
  await ada.page.waitForFunction(() => window.__rally?.chats > 0, { timeout: 5000 });

  // respawns: taken coins return at authority-chosen spots a few seconds later
  await ada.page.waitForFunction(() => window.__rally?.respawns > 0, { timeout: 15000 });

  // third peer mid-run: welcome baseline must carry the room that already exists
  const cleo = await open(`join=${ROOM}&name=Cleo&auto=coin`);
  await cleo.page.waitForFunction(() => window.__rally?.connected === true, { timeout: 25000 });
  await cleo.page.waitForFunction(() => window.__rally?.chats > 0, { timeout: 5000 }); // chat backlog
  const c = await cleo.page.evaluate(readDiag);
  a = await ada.page.evaluate(readDiag);

  // reconnect: Bob's tab refresh must reclaim his seat with the welcome token (same member id)
  await bob.page.reload({ waitUntil: 'domcontentloaded' });
  await bob.page.waitForFunction(() => window.draumReady !== undefined, { timeout: 30000 });
  await bob.page.waitForFunction(() => window.__rally?.connected === true, { timeout: 25000 });
  const b2 = await bob.page.evaluate(readDiag);
  log(`Bob refreshed; seat reclaimed as member ${b2.youId} (was ${b.youId})`);

  await sleep(2000);
  await ada.page.screenshot({ path: path.join(here, '..', 'e2e-ada.png') });
  await bob.page.screenshot({ path: path.join(here, '..', 'e2e-bob.png') });
  await cleo.page.screenshot({ path: path.join(here, '..', 'e2e-cleo.png') });

  const real = (list) => list.filter((e) => !NOISE.test(e));
  verdict.checks = [
    [`authority hosts and claims the code`, a.role === 'authority' && a.code === ROOM],
    [`second member on the authority (${a.memberCount})`, a.memberCount >= 2],
    [`Bob moved ${moved.toFixed(2)}u from his spawn under authority integration`, moved > 1.5],
    [`authority decided a coin pickup (scores: ${JSON.stringify(a.scores)})`, Object.values(a.scores).some((s) => s > 0)],
    [`Bob mirrors the collection (coinsCollected=${b.coinsCollected})`, collectedOk],
    [`Bob played the pickup sound locally (sounds=${b.sounds})`, b.sounds >= 1],
    [`Bob burst particles at the pickup spot (${b.bursts})`, b.bursts >= 1],
    [`Bob interpolates remote snapshots (${b.interpMax} buffered)`, b.interpMax >= 2],
    [`Bob measures the round trip (${b.ping} ms)`, typeof b.ping === 'number' && b.ping >= 0],
    [`authority routed Bob's chat and echoed it locally`, a.chats >= 1],
    [`Cleo received the chat backlog on join (${c.chats} lines)`, c.chats >= 1],
    [`authority respawned collected coins at chosen spots (${a.respawns})`, a.respawns >= 1],
    [`third peer got a welcome baseline (${c.seesBaseline} players before him)`, c.seesBaseline >= 2],
    [`authority now holds 3 members`, a.memberCount === 3],
    [`Bob reclaimed his seat after a refresh (youId ${b.youId} -> ${b2.youId})`, b2.connected === true && b2.youId === b.youId],
    [`no page errors on Ada`, real(ada.errors).length === 0],
    [`no page errors on Bob`, real(bob.errors).length === 0],
    [`no page errors on Cleo`, real(cleo.errors).length === 0],
  ];
  verdict.ok = verdict.checks.every(([, pass]) => pass);
  verdict.tabs = { ada: a, bob: b, bobAfterRefresh: b2, cleo: c };
  verdict.errors = { ada: ada.errors.slice(0, 10), bob: bob.errors.slice(0, 10), cleo: cleo.errors.slice(0, 10) };
} catch (e) {
  verdict.note = String(e?.stack ?? e?.message ?? e);
  log('FAILED:', verdict.note.slice(0, 600));
}

verdict.ok ? log('E2E VERDICT: PASS') : log(`E2E VERDICT: FAIL`);
for (const [name, pass] of verdict.checks) log(`  ${pass ? '✓' : '✗'} ${name}`);
fs.writeFileSync(path.join(root, 'e2e-result.json'), JSON.stringify(verdict, null, 2) + '\n');
await browser.close();
await server?.close();
process.exit(verdict.ok ? 0 : 1);