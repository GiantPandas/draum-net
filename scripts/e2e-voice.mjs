/**
 * Voice gate: two headless tabs with fake mic devices, proximity voice on.
 *
 *   tab A  ?host=VOC001&name=Ada&voice=1&talk=1   authority, PTT forced open
 *   tab B  ?join=VOC001&name=Bob&voice=1&talk=1   joins in range (spawns ~6u apart, range 15)
 *
 * Proves: mic capture + listen graph boot, the pair forms and WebRTC connects, audio bytes flow
 * from B to A, and the PTT gate actually stops transmission (setTalk(false) → inbound stops).
 * Fake devices make the run deterministic: Chrome's fake mic emits a continuous tone.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const draumDir = process.env.DRAUM_DIR ?? path.join(root, '..', 'draum');
const ROOM = 'VOC001';
const NOISE = /THREE\.WebGLRenderer|GPU stall|GroupMarkerNotSet|Automatic fallback to software WebGL|\[\.WebGL-|Failed to load resource/;

const { chromium } = await import(pathToFileURL(path.join(draumDir, 'node_modules', 'playwright', 'index.mjs')).href);
const { startServer } = await import(pathToFileURL(path.join(draumDir, 'src', 'node', 'server.ts')).href);

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = await startServer({ root: path.join(root, 'games', 'coin-rally') });
log(`game server up at ${server.url}`);

const browser = await chromium.launch({
  headless: true,
  args: [
    '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  ],
});

// Playwright's headless shell has no media capture at all, so the mic is synthesized: a real
// MediaStream from a 440 Hz tone. track.enabled gating and the RMS speaking detector stay genuine.
const SYNTH_MIC = () => {
  const ctx = new AudioContext();
  const dest = ctx.createMediaStreamDestination();
  const osc = ctx.createOscillator();
  osc.frequency.value = 440;
  const gain = ctx.createGain();
  gain.gain.value = 0.3;
  osc.connect(gain).connect(dest);
  osc.start();
  navigator.mediaDevices.getUserMedia = async () => {
    await ctx.resume().catch(() => {});
    return dest.stream;
  };
};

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

async function open(query) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.addInitScript(SYNTH_MIC);
  const errors = watch(page);
  await page.goto(`${server.url}/play.html?${query}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.draumReady !== undefined, { timeout: 30000 });
  const boot = await page.evaluate(() => window.draumReady);
  if (!boot?.ok) throw new Error(`tab did not boot (${query}): ${JSON.stringify(boot?.error ?? boot).slice(0, 400)}`);
  return { page, errors };
}

const voicePairs = () => {
  const v = window.__voiceTest;
  if (!v) return null;
  return { status: v.diag.status, mic: v.diag.mic, talk: v.diag.talk, pairs: v.diag.pairs };
};

let verdict = { ok: false, checks: [], note: '', errors: {} };

try {
  const ada = await open(`host=${ROOM}&name=Ada&voice=1&talk=1`);
  const bob = await open(`join=${ROOM}&name=Bob&voice=1&talk=1`);
  await ada.page.waitForFunction(() => window.__rally?.role === 'authority', { timeout: 25000 });
  await bob.page.waitForFunction(() => window.__rally?.connected === true, { timeout: 25000 });
  log('room up; both tabs booting voice');

  // mic gates: fake device must be captured by both
  await ada.page.waitForFunction(() => window.__voiceTest?.diag?.mic === true, { timeout: 15000 });
  await bob.page.waitForFunction(() => window.__voiceTest?.diag?.mic === true, { timeout: 15000 });
  log('mics captured on both tabs');

  // the pair forms and WebRTC connects (spawns are ~6u apart, range 15)
  await ada.page.waitForFunction(
    () => Object.values(window.__voiceTest?.diag?.pairs ?? {}).some((p) => p.state === 'connected'),
    { timeout: 20000 },
  );
  await bob.page.waitForFunction(
    () => Object.values(window.__voiceTest?.diag?.pairs ?? {}).some((p) => p.state === 'connected'),
    { timeout: 10000 },
  );
  log('voice pair connected on both sides');

  // audio flows B -> A: Ada's inbound from Bob grows while Bob talks
  const adaIn = () => ada.page.evaluate(() => Object.values(window.__voiceTest?.diag?.pairs ?? {}).reduce((s, p) => s + (p.inBytes ?? 0), 0));
  await sleep(1500);
  const inA = await adaIn();
  await sleep(2500);
  const inB = await adaIn();
  const flowing = inB - inA;

  // speaking indicators: each side relays its own activity edge; both flags prove the relay path
  const adaT = await ada.page.evaluate(() => window.__rally?.talkers ?? {});
  const bobT = await bob.page.evaluate(() => window.__rally?.talkers ?? {});

  // the gate works: Bob stops talking, Ada's inbound from him stops growing
  await bob.page.evaluate(() => window.__voiceTest.setTalk(false));
  await sleep(1200); // let the last packets drain
  const gatedA = await adaIn();
  await sleep(2500);
  const gatedB = await adaIn();
  const gatedDelta = gatedB - gatedA;

  await ada.page.screenshot({ path: path.join(root, 'e2e-voice-ada.png') });
  await bob.page.screenshot({ path: path.join(root, 'e2e-voice-bob.png') });

  const adaV = await ada.page.evaluate(voicePairs);
  const bobV = await bob.page.evaluate(voicePairs);
  verdict.checks = [
    [`mic captured on Ada`, adaV?.mic === true],
    [`mic captured on Bob`, bobV?.mic === true],
    [`pair connected on both sides`,
      Object.values(adaV?.pairs ?? {}).some((p) => p.state === 'connected') &&
      Object.values(bobV?.pairs ?? {}).some((p) => p.state === 'connected')],
    [`audio flowed B→A (+${flowing} bytes in 2.5s)`, flowing > 1000],
    // onStatus must actually reach the game callback — it sat silently dead until the talk-relay
    // gate exposed it (plugin read callbacks from opts while games passed them on the game object)
    [`Ada's voice status reached the HUD ("${adaV?.status}"?)`, typeof adaV?.status === 'string' && adaV.status.startsWith('Voice on')],
    [`authority relayed Bob's speaking flag (${JSON.stringify(adaT)})`, adaT['1'] === true],
    [`Bob sees the authority talking (${JSON.stringify(bobT)})`, bobT['0'] === true],
    // track.enabled=false stops capture; WebRTC still emits tiny Opus silence frames (and Ada's
    // getStats polls lag up to 500 ms), so the gate is proven by collapse: muted flow must be
    // under 10% of the talking rate AND under a hard 1.5 KB cap. A leaky gate fails both.
    [`PTT gate collapses transmission (${gatedDelta} B muted vs ${flowing} B talking)`, gatedDelta < flowing / 10 && gatedDelta < 1500],
    [`no page errors on Ada`, ada.errors.filter((e) => !NOISE.test(e)).length === 0],
    [`no page errors on Bob`, bob.errors.filter((e) => !NOISE.test(e)).length === 0],
  ];
  verdict.ok = verdict.checks.every(([, pass]) => pass);
  verdict.errors = { ada: ada.errors.slice(0, 10), bob: bob.errors.slice(0, 10) };
} catch (e) {
  verdict.note = String(e?.stack ?? e?.message ?? e);
  log('FAILED:', verdict.note.slice(0, 600));
}

verdict.ok ? log('VOICE VERDICT: PASS') : log('VOICE VERDICT: FAIL');
for (const [name, pass] of verdict.checks) log(`  ${pass ? '✓' : '✗'} ${name}`);
fs.writeFileSync(path.join(root, 'e2e-voice-result.json'), JSON.stringify(verdict, null, 2) + '\n');
await browser.close();
await server.close();
process.exit(verdict.ok ? 0 : 1);