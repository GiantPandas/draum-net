/**
 * Phase 0 spike harness.
 *
 * Boots one draum game server, then two headless Chromium tabs of the same game:
 *   tab A  ?role=authority — claims the room code on the PeerJS cloud broker, simulates both markers,
 *           validates and integrates the guest's inputs, broadcasts snapshots at 20 Hz
 *   tab B  ?role=client    — sends scripted inputs at 30 Hz, mirrors snapshots
 *
 * Asserts the full loop (uplink, authority integration, downlink, mirrored motion), screenshots both
 * tabs, and reports. Unlike the draum CLI renderer this browser does NOT block outside requests —
 * the spike needs the broker. No engine changes are involved: it is all game-folder code.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// draum's own playwright + chromium install, and its server module straight from source (via tsx)
import { chromium } from 'file:///C:/Users/Raver/Documents/OpenCodeProjects/draum/node_modules/playwright/index.mjs';
import { startServer } from '../../draum/src/node/server.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOM = 'SPIKE1';
const RUN_SECONDS = 12;
// the CLI renderer's own noise filter (renderer.ts NOISE): not failures
const NOISE = /THREE\.WebGLRenderer|GPU stall|GroupMarkerNotSet|Automatic fallback to software WebGL|\[\.WebGL-|^Failed to load resource: /;

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = await startServer({ root: path.join(here, 'game') });
log(`game server up at ${server.url}`);

const browser = await chromium.launch({
  headless: true,
  args: [
    '--ignore-gpu-blocklist',
    '--enable-unsafe-swiftshader',
    '--use-angle=swiftshader',
    '--autoplay-policy=no-user-gesture-required',
    // both tabs must keep rendering even when one is backgrounded
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
  ],
});

function watch(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  return errors;
}

async function open(role) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = watch(page);
  await page.goto(`${server.url}/play.html?role=${role}&room=${ROOM}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.draumReady !== undefined, { timeout: 30000 });
  const boot = await page.evaluate(() => window.draumReady);
  if (!boot?.ok) throw new Error(`${role} tab did not boot: ${JSON.stringify(boot?.error ?? boot).slice(0, 400)}`);
  log(`${role} tab booted the game`);
  return { page, errors };
}

let verdict = { ok: false, checks: [], authority: null, client: null, errors: {}, note: '' };

try {
  const auth = await open('authority');
  await auth.page.waitForFunction(() => window.__spike?.ready === true, { timeout: 25000 });
  log(`authority claimed room code "${ROOM}" on the PeerJS broker`);

  const cli = await open('client');
  await cli.page.waitForFunction(() => window.__spike?.connected === true, { timeout: 25000 });
  await auth.page.waitForFunction(() => window.__spike?.connected === true, { timeout: 25000 });
  log(`WebRTC data channel open — running the game for ${RUN_SECONDS}s`);

  await sleep(RUN_SECONDS * 1000);

  // read plain fields only: net.conn is a live PeerJS connection with circular refs
  const readSpike = () => {
    const s = window.__spike;
    return {
      role: s.role, ready: s.ready, connected: s.connected,
      sent: s.sent, got: s.got, inSeq: s.inSeq, snapSeq: s.snapSeq,
      errors: s.errors, hostPos: s.hostPos, guestPos: s.guestPos,
      hostRange: s.hostRange, guestRange: s.guestRange,
      lastInput: s.lastInput, lastSnap: s.lastSnap,
    };
  };
  const a = await auth.page.evaluate(readSpike);
  const c = await cli.page.evaluate(readSpike);
  log('authority:', JSON.stringify(a));
  log('client:   ', JSON.stringify(c));

  await auth.page.screenshot({ path: path.join(here, 'shot-authority.png') });
  await cli.page.screenshot({ path: path.join(here, 'shot-client.png') });
  log('screenshots saved');

  const guestMoved = Math.hypot(a.guestPos[0] - (-4), a.guestPos[1] - 3);
  const realErrors = (list) => list.filter((e) => !NOISE.test(e));
  verdict.checks = [
    ['authority booted and claimed the room code', a.ready === true],
    ['WebRTC channel connected on both sides', a.connected === true && c.connected === true],
    [`client sent inputs (uplink): ${c.sent}`, c.sent >= 50],
    [`authority received inputs: ${a.got}`, a.got >= 50],
    [`authority integrated inputs — guest moved ${guestMoved.toFixed(2)}u from spawn`, guestMoved > 1.5],
    [`authority sent snapshots (downlink): ${a.snapSeq}`, a.snapSeq >= 50],
    [`client received snapshots: ${c.got}`, c.got >= 50],
    [`client's mirrored host marker travelled ${(c.hostRange[1] - c.hostRange[0]).toFixed(2)}u in x`, Number.isFinite(c.hostRange[0]) && c.hostRange[1] - c.hostRange[0] > 1.5],
    [`client's mirrored guest marker travelled ${(c.guestRange[1] - c.guestRange[0]).toFixed(2)}u in x`, Number.isFinite(c.guestRange[0]) && c.guestRange[1] - c.guestRange[0] > 1.5],
    [`no page errors on authority (${realErrors(auth.errors).length})`, realErrors(auth.errors).length === 0],
    [`no page errors on client (${realErrors(cli.errors).length})`, realErrors(cli.errors).length === 0],
  ];
  verdict.ok = verdict.checks.every(([, pass]) => pass);
  verdict.authority = a;
  verdict.client = c;
  verdict.errors = { authority: auth.errors.slice(0, 20), client: cli.errors.slice(0, 20) };
} catch (e) {
  verdict.note = String(e?.message ?? e);
  log('FAILED:', verdict.note);
}

verdict.ok ? log('PHASE 0 VERDICT: PASS — the trick works') : log(`PHASE 0 VERDICT: FAIL ${verdict.note ? `(${verdict.note})` : ''}`);
for (const [name, pass] of verdict.checks) log(`  ${pass ? '✓' : '✗'} ${name}`);

fs.writeFileSync(path.join(here, 'result.json'), JSON.stringify(verdict, null, 2) + '\n');
await browser.close();
await server.close();
process.exit(verdict.ok ? 0 : 1);