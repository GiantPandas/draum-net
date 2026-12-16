/**
 * Voice gate: two headless tabs with synthesized mics, proximity voice on.
 *
 *   tab A  ?host=VOC001&name=Ada&voice=1&talk=1   authority, PTT forced open
 *   tab B  ?join=VOC001&name=Bob&voice=1&talk=1   joins in range (spawns ~6u apart, range 15)
 *
 * Proves: mic capture + listen graph boot, the pair forms and WebRTC connects, audio bytes flow
 * from B to A, the PTT gate actually stops transmission (setTalk(false) → inbound stops), the
 * status string reaches the game callback, and speaking indicators relay both ways. Shared
 * plumbing lives in e2e-lib.mjs. The synth mic is mandatory: headless Chromium has no getUserMedia
 * at all — fake-device flags do nothing.
 */
import path from 'node:path';
import { openHarness, repoRoot, sleep, stamp, realErrors, report } from './e2e-lib.mjs';

const ROOM = 'VOC001';
const log = (...a) => console.log(stamp(), ...a);

// A real MediaStream from a 440 Hz tone: track.enabled gating and the RMS speaking detector stay genuine.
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

const h = await openHarness({ initScript: SYNTH_MIC });
log(`game server up at ${h.origin}`);

const voicePairs = () => {
  const v = window.__voiceTest;
  if (!v) return null;
  return { status: v.diag.status, mic: v.diag.mic, talk: v.diag.talk, pairs: v.diag.pairs };
};

let verdict = { ok: false, name: 'VOICE', checks: [], note: '', errors: {} };

try {
  const ada = await h.open(`host=${ROOM}&name=Ada&voice=1&talk=1`);
  const bob = await h.open(`join=${ROOM}&name=Bob&voice=1&talk=1`);
  await ada.page.waitForFunction(() => window.__rally?.role === 'authority', { timeout: 25000 });
  await bob.page.waitForFunction(() => window.__rally?.connected === true, { timeout: 25000 });
  log('room up; both tabs booting voice');

  // mic gates: synthesized device must be captured by both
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

  await ada.page.screenshot({ path: path.join(repoRoot, 'e2e-voice-ada.png') });
  await bob.page.screenshot({ path: path.join(repoRoot, 'e2e-voice-bob.png') });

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
    [`no page errors on Ada`, realErrors(ada.errors).length === 0],
    [`no page errors on Bob`, realErrors(bob.errors).length === 0],
  ];
  verdict.ok = verdict.checks.every(([, pass]) => pass);
  verdict.errors = { ada: ada.errors.slice(0, 10), bob: bob.errors.slice(0, 10) };
} catch (e) {
  verdict.note = String(e?.stack ?? e?.message ?? e);
  log('FAILED:', verdict.note.slice(0, 600));
}

report(verdict, 'e2e-voice-result.json');
await h.close();
process.exit(verdict.ok ? 0 : 1);