/**
 * End-to-end gate for Rounds 3D: three headless tabs against the real game.
 *
 *   tab A  ?host=R3D001&name=Ada&auto=fight     authority, bot fights (the room lives here)
 *   tab B  ?join=R3D001&name=Bob&auto=fight     joins, bot fights too — proves inputs up / sim down
 *   tab C  ?join=R3D001&name=Cleo               joins late: must get the welcome baseline and spectate
 *
 * Proves the whole loop headlessly: join + welcome baseline, authority integrates movement, bullets
 * fire and mirror in snapshots, a held client block bit catches rounds authority-side and parries
 * them back, hits/kills end the round, losers get card offers and picks apply (dedup-validated),
 * the next round starts, and a third peer resyncs onto a running room.
 * Runs through the in-tree engine (DRAUM_DIR, default engine/) for its server + playwright.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rotLvAt, rotSeq, ROT_WATCHER } from './rot-probe.mjs'; // BUG-012: page-side rotation watcher + its pure reduction (unit-gated)

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const draumDir = process.env.DRAUM_DIR ?? path.join(root, 'engine');
const ROOM = 'R3D001';
const NOISE = /THREE\.WebGLRenderer|GPU stall|GroupMarkerNotSet|Automatic fallback to software WebGL|\[\.WebGL-|^Failed to load resource: /;

// Windows absolute paths are not importable as-is: every dynamic import needs a file:// URL
const { chromium } = await import(pathToFileURL(path.join(draumDir, 'node_modules', 'playwright', 'index.mjs')).href);
const { startServer } = await import(pathToFileURL(path.join(draumDir, 'src', 'node', 'server.ts')).href);

// E2E_BASE points the run at an already-served site (static Pages build) instead of booting one
const baseUrl = process.env.E2E_BASE ?? null;
const server = baseUrl ? null : await startServer({ root: path.join(root, 'games', 'rounds3d') });
const origin = baseUrl ?? server.url;
// arena data straight from the source — the verticality leg places on real deck/pad coordinates
const { levelById } = await import(pathToFileURL(path.join(root, 'games', 'rounds3d', 'scripts', 'levels.js')).href);

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Playwright's headless shell has no media capture, so the mic is synthesized: a real
// MediaStream from a 440 Hz tone. track gating and the plugin's RMS speaking detector stay genuine
// (same trick as scripts/e2e-voice.mjs).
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
  const d = window.__rounds3d;
  if (!d) return null;
  return {
    role: d.role, code: d.code, youId: d.youId, connected: d.connected, memberCount: d.memberCount,
    phase: d.phase, roundN: d.roundN, wins: d.wins, hp: d.hp, builds: d.builds, kills: d.kills,
    bulletsFired: d.bulletsFired, maxBulletsSeen: d.maxBulletsSeen, seesBaseline: d.seesBaseline,
    caught: d.caught ?? 0, blocks: d.blocks ?? 0, reloads: d.reloads ?? 0, lastJoinPhase: d.lastJoinPhase ?? null,
    wn: d.wn ?? null, of: d.of ?? null, lv: d.lv ?? null, dft: d.dft ?? null, draftStartT: d.draftStartT ?? null,
    countTicks: d.countTicks ?? 0, countGo: d.countGo ?? 0, feed: d.feed ?? 0,
    arcShots: d.arcShots ?? 0, arcRise: d.arcRise ?? 0, // REQ-013 gate hooks (authority-only)
    launches: d.launches ?? 0, // REQ-023 gate hook: deaths that armed a death-fling (authority-only)
    muzzleSpawns: d.muzzleSpawns ?? 0, // gate hook: volleys spawned at the rigged gun's muzzle (authority-only)
    hintDots: d.hintDots ?? 0, // REQ-013: trajectory-hint dots rendered on THIS tab
    viewMode: d.viewMode ?? 'iso', otsLocked: d.otsLocked ?? false, // REQ-014: camera mode + pointer-lock state
    movedFrom: d.movedFrom, positions: d.positions ?? null, spect: d.spect, talkers: d.talkers, cos: d.cos, bucks: d.bucks,
    warpMax: d.warpMax, interpMax: d.interpMax ?? 0, roundStartResets: d.roundStartResets ?? 0, movedPath: d.movedPath ?? {},
    pred: d.pred ?? null, // REQ-010: client prediction health (steps/errMax/snap-blend-defer counts)
    sandbox: d.sandbox === true, dummies: d.dummies ?? 0,
    rigsBuilt: d.rigsBuilt, rigsFailed: d.rigsFailed, rigsLastError: d.rigsLastError, errors: d.errors,
  };
};

// Bob's locker arrives pre-owned so the gate can exercise equip → wire → mirror without a shop grind
const LOCKER_INIT = () => {
  localStorage.setItem('r3d.locker', JSON.stringify({
    bucks: 500, owned: { skins: ['classic', 'melon'], hats: ['cap'] }, equipped: { skin: 'classic', hat: null },
  }));
};

async function open(query, inits = []) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.addInitScript(SYNTH_MIC);
  for (const init of inits) await page.addInitScript(init);
  const errors = watch(page);
  // nosky=1 keeps the SpaceSky dome inert in the software-rendered harness (see the gate comment in
  // games/rounds3d/scripts/space_sky.js). Players and the sky spikes never pass it — the dome renders.
  await page.goto(`${origin}/play.html?${query ? query + '&' : ''}nosky=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  // Boot-stall diagnostics: window.draumReady is assigned the instant play-main.ts evaluates, so a
  // waitForFunction timeout means the module graph never ran (a failed/slow module load), not a game
  // hang. Capture WHY — failed requests + recent console + readyState — instead of a bare "Timeout".
  const reqfail = []; const consoleLog = [];
  page.on('requestfailed', (r) => reqfail.push(`${r.url().slice(-55)} :: ${r.failure()?.errorText}`));
  page.on('console', (m) => { if (consoleLog.length < 40) consoleLog.push(`[${m.type()}] ${m.text().slice(0, 110)}`); });
  try {
    await page.waitForFunction(() => window.draumReady !== undefined, { timeout: 30000 });
  } catch (e) {
    const rs = await page.evaluate(() => document.readyState).catch(() => '?');
    throw new Error(`draumReady STALL (${query}): readyState=${rs}; reqfail=[${reqfail.slice(-6).join(' | ') || 'none'}]; console=[${consoleLog.slice(-8).join(' | ') || 'none'}]`);
  }
  const boot = await page.evaluate(() => window.draumReady);
  if (!boot?.ok) throw new Error(`tab did not boot (${query}): ${JSON.stringify(boot?.error ?? boot).slice(0, 400)}`);
  return { page, errors };
}

let verdict = { ok: false, checks: [], tabs: {}, errors: {}, note: '' };

try {
  // draftT=45 rides Ada's boot (REQ-007): the room's draft time must mirror to clients and the
  // authority's draft phase must actually START at it (diag.draftStartT — the consumption proof).
  // rotate=1 pins arena rotation ON (params beat savedCfg): the rotation gate below reads the
  // authority's cfg, and a stale rounds3d_cfg in the browser profile (rotate unchecked in some
  // earlier manual session) would otherwise silently disable it and fail the gate through no
  // fault of the game. The authority governs rotation; clients inherit the arena via snapshots.
  const ada = await open(`host=${ROOM}&name=Ada&auto=fight&draftT=45&rotate=1`, [ROT_WATCHER]);
  await ada.page.waitForFunction(() => window.__rounds3d?.role === 'authority' && window.__rounds3d?.code, { timeout: 25000 });
  log(`Ada hosts room ${ROOM}`);

  // Bob also carries the voice + cosmetics legs: auto-enable voice, PTT held open, pre-owned locker
  const bob = await open(`join=${ROOM}&name=Bob&auto=fight&voice=1&talk=1`, [LOCKER_INIT]);
  await bob.page.waitForFunction(() => window.__rounds3d?.connected === true, { timeout: 25000 });
  await ada.page.waitForFunction(() => window.__rounds3d?.memberCount >= 2, { timeout: 10000 });
  log('Bob joined; authority sees 2 members');
  // the lobby ends when a second player is in — deterministic start for both bots
  await ada.page.waitForFunction(() => ['intro', 'round'].includes(window.__rounds3d?.phase), { timeout: 15000 });
  log('lobby ended; round 1 starting with two fighters');

  // movement: the authority integrates Bob's bot inputs — cumulative path length per round is
  // monotonic, so the check can't flake on WHERE the wanderer happens to be at sampling time
  await sleep(7000);
  let a = await ada.page.evaluate(readDiag);
  const bobMoved = a.movedPath?.[1] ?? 0;

  // bullets: the authority fires them (bots hold fire from round start) and snapshots mirror them
  await ada.page.waitForFunction(() => window.__rounds3d?.bulletsFired > 0, { timeout: 30000 });
  await bob.page.waitForFunction(() => window.__rounds3d?.maxBulletsSeen > 0, { timeout: 10000 });

  // block leg, wire half: fire Bob's block as single pulses (the bubble is edge-triggered) while Ada's
  // bot keeps shooting at him. The check here is TRANSPORT — the press bit crossing the wire and popping
  // the bubble authority-side. Parry mechanics (caught rounds returning) get their deterministic proof
  // in the sandbox leg instead: bot-vs-bot tempo cannot guarantee a bullet meets a live bubble, but the
  // sandbox shooter dummy fires at a fixed cadence straight at the player, every time.
  log('block leg: Bob pulses block bubbles while Ada shoots…');
  // One arm per iteration: the game-side hook holds block=true for ~250 ms of CONSECUTIVE sends
  // (a real press spans many inputs; room.js folds latest-wins, so a lone 16 ms pulse at
  // INPUT_HZ 60 can be overwritten before the authority's tick samples it — single-pulse harness
  // was deterministic-red). The held window is caught at any authority tick rate; the edge-
  // triggered bubble pops once per hold — one charge, same economy.
  let blocksSeen = 0;
  for (let i = 0; i < 30 && blocksSeen < 1; i++) {
    await sleep(700);
    await bob.page.evaluate(() => { window.__forceBlock = true; });
    const d = await ada.page.evaluate(readDiag);
    blocksSeen = d.blocks ?? 0;
  }
  await bob.page.evaluate(() => { window.__forceBlock = false; }); // safety: disarm any armed pulse

  // the fight ends in kills (or the sudden-death backstop), then the losers draft cards
  log('waiting for the first round to end into a card draft…');
  await ada.page.waitForFunction(() => window.__rounds3d?.phase === 'draft', { timeout: 150000 });
  a = await ada.page.evaluate(readDiag);
  const killedOk = a.kills >= 1;

  // picks are validated and applied: someone's build must have grown, then round 2 starts
  await ada.page.waitForFunction(
    () => Object.values(window.__rounds3d?.builds ?? {}).some((b) => b.length > 0),
    { timeout: 40000 },
  );
  log('a card pick applied; waiting for round 2…');
  await ada.page.waitForFunction(
    () => window.__rounds3d?.phase === 'round' && window.__rounds3d?.roundN >= 2,
    { timeout: 60000 },
  );
  // capture the moment the loop closed — later phases (another round ending) must not fail this check
  const closed = await ada.page.evaluate(readDiag);
  // BUG-012: the rotation check reads the page-side watcher's transition log (10 Hz, in-page —
  // harness-side probes drifted into the SAME round window under fast rounds + defer storms and
  // reddened a healthy rotation). Reduction is per-round deterministic; unobserved rounds read
  // null and the check fails loudly rather than passing vacuously.
  const rotLog = await ada.page.evaluate(() => window.__rotLog ?? []);
  const lvR1 = rotLvAt(rotLog, 1);
  const lvR2 = rotLvAt(rotLog, 2);
  const rotTrace = rotSeq(rotLog).map((s) => s.lv).join('→');

  // card faces: whoever LOST the round was dealt real offers and rendered them; faces stay in #drow
  // after the overlay hides (bots pick instantly, idle humans auto-pick at timeout), so at round-2
  // time the drafted tab's DOM still carries the svgs. The old check assumed Bob always lost —
  // when the fight bot rings itself out, Ada is the loser and Bob is legitimately undrafted (the
  // 2026-12-16 face-check failure). Assert against `drafted` (the authority's record of who got
  // offers) instead of betting on a tempo: at least one fighter is always dealt, every time.
  const drafted = await ada.page.evaluate(() => window.__rounds3d?.drafted ?? []);
  const draftTab = drafted.includes(await bob.page.evaluate(() => window.__rounds3d?.youId ?? -1)) ? bob : ada;
  const bobFaces = await draftTab.page.evaluate(() => document.querySelectorAll('#drow .cf svg').length);

  // third peer mid-run: welcome baseline must carry the room that already exists; his seating
  // mirrors the authority's join-phase decision (asserted with `a` below)
  const cleo = await open(`join=${ROOM}&name=Cleo`);
  await cleo.page.waitForFunction(() => window.__rounds3d?.connected === true, { timeout: 25000 });
  await ada.page.waitForFunction(() => window.__rounds3d?.memberCount === 3, { timeout: 10000 });
  const c = await cleo.page.evaluate(readDiag);

  await sleep(2000);
  await ada.page.screenshot({ path: path.join(here, '..', 'e2e-rounds-ada.png') });
  await bob.page.screenshot({ path: path.join(here, '..', 'e2e-rounds-bob.png') });
  await cleo.page.screenshot({ path: path.join(here, '..', 'e2e-rounds-cleo.png') });

  // voice leg: Bob's plugin runs on the synth mic with the PTT gate held open — his speaking
  // edge must reach the authority (relay) and his own tab (local mark)
  await ada.page.waitForFunction(() => window.__rounds3d?.talkers && Object.keys(window.__rounds3d.talkers).length > 0, { timeout: 20000 });

  // cosmetics leg: Bob equips melon + cap through the locker UI; the authority sanitises,
  // mirrors it in snapshots, and both tabs must render the same look key
  log('equipping Bob cosmetics (melon + cap)…');
  const clickRow = (section, label) => bob.page.evaluate(
    ([sec, lab]) => [...document.querySelectorAll(`#lsec-${sec} .lrow`)]
      .find((r) => r.textContent.includes(lab))?.querySelector('button')?.click(),
    [section, label],
  );
  await clickRow('skins', 'Melon');
  await sleep(300);
  await clickRow('hats', 'Baseball Cap');
  await ada.page.waitForFunction(() => window.__rounds3d?.cos?.['1'] === 'melon:cap', { timeout: 15000 });
  // wait on Bob's own tab too — his snapshot round-trip is independent of the authority's
  await bob.page.waitForFunction(() => window.__rounds3d?.cos && Object.entries(window.__rounds3d.cos).some(([id, k]) => Number(id) === window.__rounds3d.youId && k === 'melon:cap'), { timeout: 15000 });

  // reticle leg: letterbox the window (viewport not 16:9 — the engine centers/scales the stage).
  // The crosshair must land under the cursor in hud view units; raw client px would drift by the
  // bars and the scale. A point at 25%/50% across the canvas maps to exactly vw/4, vh/2.
  await ada.page.setViewportSize({ width: 1000, height: 800 });
  await sleep(400);
  const ret = await ada.page.evaluate(() => {
    const cv = document.querySelector('canvas');
    const r = cv.getBoundingClientRect();
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + r.width * 0.25, clientY: r.top + r.height * 0.5 }));
    const el = document.getElementById('xh');
    return { left: parseFloat(el.style.left), top: parseFloat(el.style.top), vw: cv.clientWidth, vh: cv.clientHeight };
  });

  a = await ada.page.evaluate(readDiag);
  const b = await bob.page.evaluate(readDiag);

  // test-range leg: the solo sandbox boots straight into a fight with dummy targets and the card
  // panel grants cards instantly (authority-local — no wire involved). auto=fight makes the sandbox
  // player a bot that fights the dummies — sustained combat longer than one magazine, so the reload
  // cycle is proven where the fight leg's short rounds cannot reach it.
  // arena param swaps the whole level (geometry + physics bindings) — prove a non-default one here
  const sandbox = await open('sandbox=1&auto=fight&level=quarry&name=Tester');
  await sandbox.page.waitForFunction(() => window.__rounds3d?.phase === 'round' && (window.__rounds3d?.dummies ?? 0) >= 4, { timeout: 25000 });
  await sandbox.page.evaluate(() => document.querySelector('#scards button')?.click());
  // grant one card from the expanded pool through its data-card handle — proves every new entry is
  // reachable and applicable (the derivation itself is unit-tested; this covers the UI path)
  await sandbox.page.evaluate(() => document.querySelector('#scards [data-card="moonboots"]')?.click());
  const chips = await sandbox.page.evaluate(() => document.querySelectorAll('#scards .chip svg').length);
  // sustained bot combat: the magazine must empty and auto-reload fire — combat tempo makes this a
  // bounded wait, not an instant guarantee; generous cap so a slow round can't flake it red
  await sandbox.page.waitForFunction(() => window.__rounds3d?.reloads >= 1, { timeout: 60000 });
  const s = await sandbox.page.evaluate(readDiag);
  const sandboxShot = path.join(here, '..', 'e2e-rounds-sandbox.png');
  await sandbox.page.screenshot({ path: sandboxShot });
  // REQ-014 over-the-shoulder gate: flip the OTS rig on the live sandbox and assert the view-mode
  // flag flips, the static crosshair replaces the cursor reticle, and the camera drops from the iso
  // rig (34u out, 24u up) to the shoulder rig (a few u behind the player). Toggled back so the rest
  // of the leg runs on the iso default. Purely local — zero wire, invariant 5 untouched.
  await sandbox.page.evaluate(() => window.__testJuice().game._toggleView());
  await sandbox.page.waitForFunction(() => window.__rounds3d?.viewMode === 'ots', { timeout: 5000 });
  await sleep(700); // camera snap + settle
  const ots = await sandbox.page.evaluate(() => {
    const g = window.__testJuice().game;
    const me = g.pstate.get(0);
    const xh = document.getElementById('xh');
    const cross = document.getElementById('otsCross');
    const cam = g.camNode ? [g.camNode.position.x, g.camNode.position.y, g.camNode.position.z] : null;
    let camDist = null;
    if (cam && me) camDist = Math.hypot(cam[0] - me.x, cam[1] - (me.y + 1), cam[2] - me.z);
    return {
      viewMode: g.viewMode,
      reticleHidden: xh ? getComputedStyle(xh).display === 'none' : false,
      crossShown: cross ? getComputedStyle(cross).display === 'block' : false,
      camDist,
    };
  });
  await sandbox.page.evaluate(() => window.__testJuice().game._toggleView()); // back to iso
  await sandbox.page.waitForFunction(() => window.__rounds3d?.viewMode === 'iso', { timeout: 5000 });
  // live arena swap through the panel select: physics bindings flip mid-session and every member is
  // re-seated onto the new spawn ring. The swap persists cfg.level — tabs opened after this one get
  // ring explicitly in their URL so no leg inherits a surprise arena (params beat savedCfg).
  await sandbox.page.evaluate(() => {
    const el = document.getElementById('sLevel');
    el.value = 'crossfire';
    el.dispatchEvent(new Event('change'));
  });
  await sandbox.page.waitForFunction(() => window.__rounds3d?.lv === 'crossfire', { timeout: 5000 });
  const lvAfter = await sandbox.page.evaluate(() => window.__rounds3d?.lv ?? null);

  // gamepad leg: headless chromium has no physical pad, so the stub IS the hardware — the engine reads
  // navigator.getGamepads() every tick, and a fake pad with mutable buttons/axes feeds it exactly like
  // a controller would (same code path, same deadzone). Human-input sandbox (no auto=fight), so keys/pad
  // input runs live authority-side. Proof points: left stick moves + right trigger fires (bindings),
  // right stick swings the aim vector (the twin-stick mapping), pad x/select drive the voice gate (shim).
  // parry mechanics ride this human-input page: no bot, so the player stands still and the shooter
  // dummy's fixed-cadence volleys walk into live bubbles. Sandbox refill (0.2s) + a FAST pulse
  // cadence keeps charged bubbles overlapping even when frame rate lags wall clock (duty >100%:
  // worst case gap ≈ refill + pulse spacing < the 0.35s window). Once catches are proven, the panel's
  // shooter toggle silences the range — the gamepad leg then runs against a quiet target, so no
  // volley can kill the player mid-leg (a death freezes aim0 and reads as a swing failure) and the
  // zero-hit assertion stays meaningful across the whole page.
  // NOTE on the assertion below: minHp is player-scoped ON PURPOSE — in sandbox the shooter dummy
  // dies to its own parried round every ~4s (a caught round relaunching point-blank is correct
  // game behavior); a global floor would read that suicide as "the bubble bit the catcher".
  const pad = await open('sandbox=1&level=ring&name=Padder&char=spacechad'); // ring pinned: the rim math below assumes it, and the sandbox leg's panel swap persists cfg.level for later boots. char pinned: the REQ-011 anim leg needs a RIGGED body (noodle has no animation channels); every other pad proof here is character-agnostic (sim-driven movement, aim, voice)
  await pad.page.waitForFunction(() => window.__rounds3d?.phase === 'round' && (window.__rounds3d?.dummies ?? 0) >= 4, { timeout: 25000 });
  // BUG-019 regression read: the weapon must ride the SKINNED hand (`hand_r`), solved upright — not
  // the `ik_hand_gun` IK control bone, which rolled the gun upside-down AND floated it off the hand
  // under the shoot/reload overlays (probe spike/gun-orient.mjs: socket y≈1.37 vs hand y≈1.17 mid-
  // reload, gun up-axis pointing world-DOWN). Player is idle at spawn here — the neutral pose.
  await pad.page.waitForFunction(() => { const a = window.__actorOf?.(0); return a?.avatar?.built && a.avatar.gun; }, { timeout: 20000 });
  const gunDiag = await pad.page.evaluate(() => {
    const gun = window.__actorOf(0).avatar.gun;
    gun.updateWorldMatrix(true, false);
    const m = gun.matrixWorld.elements; // col-major: [4..6] = the Y (up) basis column
    const l = Math.hypot(m[4], m[5], m[6]) || 1;
    return { parent: gun.parent?.name ?? null, upY: m[5] / l };
  });
  // verticality leg: one-way decks catch falls from above and launch pads fire a grounded player
  // straight up. __testPlace drops my fighter with zero velocity so real gravity resolves the
  // landing/pad contact — no mocks. This page is human-input: nobody walks off geometry mid-proof.
  const ringLv = levelById('ring');
  await pad.page.evaluate(([x, z]) => window.__testPlace(x, z, 3), [ringLv.decks[0].x, ringLv.decks[0].z]);
  // wait on BOTH signals: deckHops is the sim fact, the positions row is the broadcast fact —
  // a one-shot read between the two races a stale mid-fall height in
  await pad.page.waitForFunction((h) => (window.__rounds3d?.deckHops ?? 0) >= 1
    && Math.abs((window.__rounds3d?.positions?.['0'] ?? [])[2] - h) < 0.06, ringLv.decks[0].h, { timeout: 8000 });
  const landY = await pad.page.evaluate(() => window.__rounds3d.positions?.['0']?.[2] ?? -99);
  const padFiresBefore = await pad.page.evaluate(() => window.__rounds3d.padFires ?? 0);
  await pad.page.evaluate(([x, z]) => window.__testPlace(x, z, 0), [ringLv.pads[0].x, ringLv.pads[0].z]);
  await pad.page.waitForFunction((n) => (window.__rounds3d?.padFires ?? 0) > n, padFiresBefore, { timeout: 8000 });
  await sleep(400); // mid-flight check: rising off the pad is unambiguous at this point of the arc
  const vert = await pad.page.evaluate(() => ({ hops: window.__rounds3d.deckHops ?? 0, fires: window.__rounds3d.padFires ?? 0 }));
  // pitch leg (author note #5, 2026-12-16): standing on the UPPER deck (muzzle at h+1.05 = 2.45u)
  // a cursor on a grounded dummy must LAND the shot — a flat round cleared the 1.6u capsule by a
  // head, the exact report. __screenOf projects the target to real client pixels and a real mouse
  // move+click drives the genuine cursor-aim path — no stubbed aim, no mocks.
  await pad.page.evaluate(([x, z]) => window.__testPlace(x, z, 3), [ringLv.decks[1].x, ringLv.decks[1].z]);
  await pad.page.waitForFunction((h) => Math.abs((window.__rounds3d?.positions?.['0'] ?? [])[2] - h) < 0.06, ringLv.decks[1].h, { timeout: 8000 });
  // pick the NEAREST grounded dummy with a clear line of fire — the nearest one overall may sit
  // behind a pillar (the probe caught exactly that: the shot died on cover, chips=1, hp flat)
  const pos0 = await pad.page.evaluate(() => window.__rounds3d.positions ?? {});
  const tgt = (() => {
    const me = pos0['0'];
    let best = null;
    for (const [k, p] of Object.entries(pos0)) {
      if (k === '0' || (p[2] ?? 0) > 0.5) continue; // grounded targets only — that's the note's case
      const d = Math.hypot(p[0] - me[0], p[1] - me[1]);
      if (best && d >= best.d) continue;
      let clear = true; // segment-vs-pillar-box test with bullet-radius slack
      for (let s = 0.25; s < d && clear; s += 0.25) {
        const sx = me[0] + ((p[0] - me[0]) * s) / d;
        const sz = me[1] + ((p[1] - me[1]) * s) / d;
        for (const q of ringLv.pillars) {
          if (Math.abs(sx - q.x) <= q.hw + 0.3 && Math.abs(sz - q.z) <= q.hd + 0.3) { clear = false; break; }
        }
      }
      if (clear) best = { k, d };
    }
    return best;
  })();
  if (tgt) tgt.px = await pad.page.evaluate(([x, z]) => window.__screenOf(x, 1.0, z),
    [pos0[tgt.k][0], pos0[tgt.k][1]]);
  const hpBefore = tgt ? await pad.page.evaluate((k) => window.__rounds3d.hp?.[k] ?? 999, tgt.k) : 999;
  let pitchHit = false;
  if (tgt?.px) {
    await pad.page.mouse.move(tgt.px[0], tgt.px[1]);
    await pad.page.mouse.down();
    try {
      await pad.page.waitForFunction((a) => (window.__rounds3d.hp?.[a.k] ?? 999) < a.hp, { k: tgt.k, hp: hpBefore }, { timeout: 6000 });
      pitchHit = true;
    } catch { /* assert below */ }
    await pad.page.mouse.up();
  }
  // REQ-013: the hint gate rides the pitch leg — read BEFORE the reseat (below): right after the
  // mouse-driven hit the pad tab's player is alive, in the round phase, cursor on a real in-range
  // aim point, so the dotted trajectory hint MUST be rendering there (hintDots > 0). Deterministic:
  // no bot-death flake, and the reseat could otherwise push the stale cursor point out of range.
  const hintPitch = await pad.page.evaluate(() => window.__rounds3d?.hintDots ?? 0);
  await pad.page.evaluate(([x, z]) => window.__testPlace(x, z, 0), ringLv.spawns[0]); // reseat for the gamepad leg's rim math
  // Straight-trajectory revert (author playtest 2026-12-19): the old REQ-013 ground-boom regression
  // (grant Explosive, fire at a ground point, expect it to arc down and detonate) is no longer
  // reachable — the cursor ray resolves against the y=1.0 aim plane, so a straight round flies at
  // chest height and never descends to the y=0 floor. The "explosive rounds detonate on ground
  // impact" behaviour itself still lives in the sim (_simBullets' vy<0 landing gate → _explode);
  // it is simply no longer triggerable by ordinary cursor aim from the island floor. Explosive
  // rounds still detonate on direct hits (pillar/player/deck); player-hit blasts are exercised by
  // the fight leg's damage/kill assertions. Revisit a dedicated straight-era boom proof if wanted.
  await pad.page.evaluate(() => { // shooter defaults OFF now (author call) — the parry proof opts in
    const el = document.getElementById('sShooter');
    if (el) { el.checked = true; el.dispatchEvent(new Event('change')); }
  });
  await pad.page.evaluate(() => {
    window.__blockPulse = setInterval(() => { window.__forceBlock = true; }, 100);
  });
  await pad.page.waitForFunction(() => (window.__rounds3d?.caught ?? 0) >= 3, { timeout: 25000 }); // several volleys, not one
  const padHp = await pad.page.evaluate(() => ({ hp: window.__rounds3d.hp?.['0'] ?? null, minHp: window.__rounds3d.minHp ?? null, caught: window.__rounds3d.caught ?? 0 }));
  await pad.page.evaluate(() => clearInterval(window.__blockPulse));
  await pad.page.evaluate(() => { // dogfood the test-range toggle: quiet range for the pad leg below
    const el = document.getElementById('sShooter');
    if (el) { el.checked = false; el.dispatchEvent(new Event('change')); }
  });
  await pad.page.evaluate(() => {
    const g = { buttons: Array.from({ length: 17 }, () => ({ value: 0 })), axes: [0, 0, 0, 0] };
    window.__gpad = g;
    navigator.getGamepads = () => [g];
  });
  const padStart = await pad.page.evaluate(() => window.__rounds3d.positions?.[0]);
  // left stick right (lx+) + fire trigger (rt) held ~0.3s: movement integrates and the magazine
  // drains, but the run stays well inside the island — spawns sit on a ring at r≈12.75 of an r≈18
  // island (since the ×1.5 arena scale-up), so a 0.3s hold (~2.4u worst case outward) cannot walk
  // off the rim into a ring-out
  // death (a dead player freezes aim0 → both aim reads identical → a phantom swing failure).
  await pad.page.evaluate(() => { window.__gpad.axes[0] = 1; window.__gpad.buttons[7].value = 1; });
  await new Promise((r) => setTimeout(r, 300));
  await pad.page.evaluate(() => { window.__gpad.axes[0] = 0; window.__gpad.buttons[7].value = 0; }); // recentre: no drift into the aim window
  const p = await pad.page.evaluate(readDiag);
  // aim steering: right stick hard left then hard right — authority-side aim must swing across both
  await pad.page.evaluate(() => { window.__gpad.axes[0] = 0; window.__gpad.axes[2] = -1; });
  await new Promise((r) => setTimeout(r, 300));
  const aimL = await pad.page.evaluate(() => window.__rounds3d.aim0);
  await pad.page.evaluate(() => { window.__gpad.axes[2] = 1; });
  await new Promise((r) => setTimeout(r, 300));
  const aimR = await pad.page.evaluate(() => window.__rounds3d.aim0);
  // voice shim: hold pad:x (talk), release + tap select (mute) — the plugin's DOM keys stay out of it
  const vBefore = await pad.page.evaluate(() => ({ talk: window.__voiceTest.diag.talk, muted: window.__voiceTest.diag.muted }));
  await pad.page.evaluate(() => { window.__gpad.buttons[2].value = 1; });
  await new Promise((r) => setTimeout(r, 250));
  const talkHeld = await pad.page.evaluate(() => window.__voiceTest.diag.talk);
  await pad.page.evaluate(() => { window.__gpad.buttons[2].value = 0; window.__gpad.buttons[8].value = 1; });
  await new Promise((r) => setTimeout(r, 250));
  const vAfter = await pad.page.evaluate(() => ({ talk: window.__voiceTest.diag.talk, muted: window.__voiceTest.diag.muted }));
  const padMoved = padStart && p.positions?.[0] ? Math.hypot(p.positions[0][0] - padStart[0], p.positions[0][1] - padStart[1]) : 0;
  const aimDot = aimL && aimR ? aimL[0] * aimR[0] + aimL[1] * aimR[1] : null;
  // draft-overlay pad leg (REQ-003): the SAME fake-hardware stub drives the card pick path —
  // __testDraft opens the real overlay, left stick right cycles the highlight (one step, edge-
  // triggered), A confirms through the same onclick path a mouse pick uses (buttons disable,
  // title flips to "Pick sent"). The pure edge semantics are unit-gated (tests/draft-pad.test.mjs).
  await pad.page.evaluate(() => window.__testDraft(['fastball', 'bigbullet', 'ricochet']));
  await sleep(200); // the overlay is up and its poll armed
  await pad.page.evaluate(() => { window.__gpad.axes[0] = 1; }); // stick right: one cycle step
  await sleep(350);
  const padSel = await pad.page.evaluate(() => [...document.querySelectorAll('#drow .cf')].findIndex((b) => b.classList.contains('sel')));
  await pad.page.evaluate(() => { window.__gpad.axes[0] = 0; window.__gpad.buttons[0].value = 1; }); // recentre + A
  await sleep(350);
  const padPick = await pad.page.evaluate(() => ({
    disabled: [...document.querySelectorAll('#drow .cf')].every((b) => b.disabled),
    title: document.getElementById('dtitle').textContent,
  }));
  await pad.page.evaluate(() => { window.__gpad.buttons[0].value = 0; });
  // REQ-011 anim leg: the overlay channel proves itself on a RIGGED body under real pad input.
  // Reseat at the island centre (clear of decks/pads/pillars; the 12u rim is every direction away),
  // hold stick + trigger ~1.3s: the 0.42s fire interval lands 2-3 shots and the walk commits in
  // the first ~0.3s — so one-shots fire WHILE the base is jog (the un-gated path this ticket adds).
  // Mid-hold sample: the base never left locomotion with an overlay riding it. Final sample: the
  // moving-fire path fired (shotMoving) and the freeze tripwire never tripped (freeze === 0).
  await pad.page.evaluate(() => window.__testPlace(0, 0, 0));
  // the reseat drop resolves through real gravity — wait for any landing one-shot to finish
  // holding the base (jump_land_fit is a FULL-BODY base one-shot by design: a landing needs the
  // legs; its expiry here also proves base one-shots never strand). The hold window then samples
  // pure locomotion.
  await pad.page.waitForFunction(() => {
    const d = window.__rounds3d;
    const a = d?.anim;
    const p = d?.positions?.['0']; // [x, z, y]
    return !!a && !!p && Math.abs(p[0]) < 0.6 && Math.abs(p[1]) < 0.6
      && !a.air // grounded (the ActionForge arc is one clip, so wait on the air flag, not state names)
      && a.base !== 'jump_land_fit' && a.base !== 'jump_start_fit' && a.base !== 'jump_loop_fit';
  }, { timeout: 8000 }); // at centre AND grounded AND out of every air/landing state — pure locomotion
  await pad.page.evaluate(() => { window.__gpad.axes[0] = 1; window.__gpad.buttons[7].value = 1; });
  await sleep(700); // walk committed; shots at ~0.42/~0.84 land mid-hold
  const animMid = await pad.page.evaluate(() => window.__rounds3d.anim);
  await sleep(600);
  await pad.page.evaluate(() => { window.__gpad.axes[0] = 0; window.__gpad.buttons[7].value = 0; });
  await sleep(150); // the last overlay expires; the base settles back to idle
  const anim = await pad.page.evaluate(() => window.__rounds3d.anim);
  await pad.page.close();

  // ---- REQ-038: background keep-alive leg (BUG-023 freeze + the tab-away slide/kick) ----------------
  // Headless Chromium never actually hides a page (probed 2026-12-19: bringToFront leaves every page
  // at document.visibilityState === 'visible', rAF AND timers keep running on all of them), so this
  // leg reproduces the two seams where the browser behaviour actually bites:
  //   HOST side: tree.paused = true stops the engine's process() ticks — a faithful stand-in for
  //     "rAF paused" (the engine loop stops driving the game); the visibilitychange override arms
  //     the game's watchdog. Without the keep-alive the room freezes here; with it the sim advances
  //     and snapshots keep flowing to clients.
  //   CLIENT side: Bob's tree.paused stops his process() — his 60 Hz input stream dies exactly like
  //     it does when his tab is hidden. The authority must EXPIRE that input (freshInput 250 ms —
  //     no slide) and his bridge ping (a native setInterval, immune to tree.paused) must keep his
  //     seat alive well past the 5 s liveness window (no kick).
  // Both restores are asserted clean: the engine resumes, the watchdog stands down, no errors.
  {
    const bobId = await bob.page.evaluate(() => window.__rounds3d?.youId ?? -1);
    const adaRead = () => ada.page.evaluate((bid) => {
      const g = window.__testJuice().game;
      return {
        simT: g.simT, snapSeq: g.snapSeq, memberCount: g.diag.memberCount, phase: g.phase,
        bgTicks: g.diag.bgTicks ?? 0, bgSim: g.diag.bgSim ?? 0,
        freshBob: g.host?.room ? g.host.room.freshInput(bid, 250) : 'no-host',
        bobPos: g.diag.positions?.[bid] ?? null,
      };
    }, bobId);
    const bobRead = () => bob.page.evaluate(() => ({ role: window.__rounds3d?.role ?? null, connected: window.__rounds3d?.connected ?? false }));

    const bgA0 = await adaRead();
    // HOST away: engine loop stalls (process() ticks stop) + visibility says hidden → watchdog arms
    await ada.page.evaluate(() => {
      const g = window.__testJuice().game;
      g.tree.paused = true;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    // CLIENT away at the same moment: his input stream dies (his tab's rAF would pause)
    await bob.page.evaluate(() => { window.__testJuice().game.tree.paused = true; });
    await sleep(6000); // > the 5 s liveness window: a silent tab would be reaped by now

    const bgA1 = await adaRead();
    const bgB1 = await bobRead();
    await sleep(1500); // second sample window: the expired body must stay put, the watchdog keep ticking
    const bgA2 = await adaRead();

    // EVERYONE back: engine resumes, watchdog stands down, inputs flow again
    await ada.page.evaluate(() => {
      const g = window.__testJuice().game;
      delete document.hidden; delete document.visibilityState; // restore the native descriptors
      document.dispatchEvent(new Event('visibilitychange'));
      g.tree.paused = false;
    });
    await bob.page.evaluate(() => { window.__testJuice().game.tree.paused = false; });
    await sleep(1200);
    const bgA3 = await adaRead();
    const bgB3 = await bobRead();

    const bgSimDelta = bgA1.simT - bgA0.simT;
    const bgSnapDelta = bgA1.snapSeq - bgA0.snapSeq;
    const bgBobFreshAfter = bgA1.freshBob; // null once Bob's input has been silent > 250 ms
    const bgBobPosFrozen = bgA1.bobPos && bgA2.bobPos
      ? Math.hypot(bgA2.bobPos[0] - bgA1.bobPos[0], bgA2.bobPos[1] - bgA1.bobPos[1])
      : null;
    const bgResumeDelta = bgA3.simT - bgA2.simT;
    verdict.bg = {
      bobId, bgSimDelta: Number(bgSimDelta.toFixed(2)), bgSnapDelta, bgTicks: bgA1.bgTicks,
      bgBobFreshAfter, bgBobPosFrozen: bgBobPosFrozen === null ? null : Number(bgBobPosFrozen.toFixed(3)),
      bgResumeDelta: Number(bgResumeDelta.toFixed(2)),
      // seat survival is read AUTHORITY-side: a liveness reap drops the member from pstate, so a
      // stable memberCount across the >5 s window is the proof the ping kept him (Bob's own
      // diag.role is not synced by _roomEnded, so it can't be trusted here).
      memberCountBefore: bgA0.memberCount, memberCountAfter: bgA1.memberCount,
      bobRoleAfter: bgB1.role, bgBobFreshBefore: bgA0.freshBob,
    };
  }

  const real = (list) => list.filter((e) => !NOISE.test(e));
  verdict.checks = [
    [`authority hosts and claims the code`, a.role === 'authority' && a.code === ROOM],
    [`second member on the authority (${a.memberCount})`, a.memberCount >= 2],
    [`Bob traveled ${bobMoved.toFixed(2)}u under authority integration`, bobMoved > 1.5],
    [`authority fired bullets (bulletsFired=${a.bulletsFired})`, a.bulletsFired > 0],
    [`Bob mirrors bullets in snapshots (maxBulletsSeen=${b.maxBulletsSeen})`, b.maxBulletsSeen > 0],
    // block bubble: the client's press bit reached the authority, the bubble popped, and a caught
    // round relaunched at its shooter — inputs up, sim truth down, no claims anywhere in the path
    [`block bubbles pop authority-side over the wire (blocks=${a.blocks})`, a.blocks >= 1],
    // ammunition: sustained sandbox combat drains magazines and the auto-reload refills them
    [`magazines drain and auto-reload in sustained combat (reloads=${s.reloads})`, s.reloads >= 1],
    [`the round ended in a kill/draft (kills=${a.kills})`, killedOk && a.kills >= 1],
    // §E: every kill feeds the kill list (the counter, not the DOM — entries expire after 4.5s)
    [`kill feed rendered the kill (feed=${a.feed})`, a.feed >= 1],
    // REQ-023 death launch/fling: the bot fight is a gunfight (the bots avoid the island edge and
    // hold fire at each other's chests), so the round's kill is a SHOT kill — a blow that earns a
    // fling. The counter is authority-side: _kill solves the knock-back vector on every blow kill.
    // The vector itself rides the additive `die` event (tests/death-launch.test.mjs pins the math;
    // this is the wiring proof that a real kill armed it).
    [`death fling armed on the blow kill (launches=${a.launches})`, a.launches >= 1],
    // Straight-trajectory revert (author playtest 2026-12-19): rounds fly DEAD STRAIGHT — the
    // ballistic solver declines at BULLET_GRAV=0, so no arc ever solves and arcShots stays 0. This
    // inverts the old REQ-013 mortar gate: it now proves the straight path is live (the solver is
    // NOT firing arcs — a regression guard if mortar ever creeps back). The straight-shot + re-aim
    // math is pinned in tests/ballistics.test.mjs and tests/rounds.test.mjs (straightAim); this is
    // the sim-level sanity net. Aimed-shot landing is proven separately by the pitch leg's hit.
    [`straight trajectory: solver declines, no arcs fire (arcShots=${a.arcShots})`, a.arcShots === 0],
    // the trajectory hint still renders on the aiming tab — now a STRAIGHT aim tracer to the
    // cursor's aim point (read right after the pitch leg's hit)
    [`trajectory hint dots render while aiming (hintDots=${hintPitch})`, hintPitch > 0],
    [`card picks applied to builds (${JSON.stringify(a.builds)})`, Object.values(a.builds).some((x) => x.length > 0)],
    [`loop closed: round ${closed.roundN} is running after the draft`, closed.phase === 'round' && closed.roundN >= 2],
    [`third peer got a welcome baseline (${c.seesBaseline} players before him)`, c.seesBaseline >= 2],
    [`authority now holds 3 members`, a.memberCount === 3],
    // match settings ride every snapshot (additive): clients mirror the host's first-to and offer count
    [`clients mirror the match settings (first to ${a.wn}, ${a.of} offers)`, b.wn === a.wn && b.of === a.of],
    // REQ-007: the draft time rides the same additive path — clients mirror it, and the authority's
    // draft phase really STARTS at it (draftStartT is the consumption proof, not the config echo)
    [`draft time mirrors and the draft starts at it (dft ${a.dft}/${b.dft}, started at ${a.draftStartT}s)`,
      a.dft === 45 && b.dft === 45 && a.draftStartT === 45],
    // REQ-008: the epic countdown — every tab ticks 3→2→1 off its OWN intro clock and flashes GO
    // at round start (pure render-side derivation; the counters are the proof, zero wire change)
    [`epic countdown ticks on every tab (ticks ${a.countTicks}/${b.countTicks}, GO ${a.countGo}/${b.countGo})`,
      a.countTicks >= 3 && b.countTicks >= 3 && a.countGo >= 1 && b.countGo >= 1],
    // arena: one scalar swaps geometry + physics in lockstep — clients render the authority's level
    [`authority runs level '${a.lv}', Bob mirrors it`, a.lv !== null && b.lv === a.lv],
    // REQ-005: the arena rotates between rounds — round 2 runs a DIFFERENT level than round 1
    // (rotation is on by default; round 1 keeps the host's pick, every later round advances).
    // PROGRESSION AT DETERMINISTIC ROUND TRANSITIONS (BUG-012): both arenas come from the
    // authority's in-page watcher log per roundN — no harness-side probe timing in the claim.
    [`arena rotated between rounds (round1=${lvR1} → round2=${lvR2}; observed ${rotTrace})`,
      lvR1 !== null && lvR2 !== null && lvR1 !== lvR2],
    // BUG-008: a CLIENT tab must reset avatar animation state on the round-start snap. The
    // authority resets every avatar in _startRound, but clients never re-ran that — so a rigged
    // body that died in the previous round stayed pinned in death01_fit on the other screens while
    // the sim moved its fresh spawn ("spawns in a death pose and slides"). This counts the client's
    // round-start resets; before the fix the path didn't exist (0), after it every round_start fires.
    [`client resets avatars on the round-start snap (roundStartResets=${b.roundStartResets})`, (b.roundStartResets ?? 0) > 0],
    // late-join seating is decided authority-side AT JOIN (round/end/draft → spectator, intro/lobby
    // → seated player for the coming round). Which branch fires depends on fight tempo, so the gate
    // proves the mirroring: Cleo's tab must agree with the authority's recorded join-phase decision.
    [`Cleo's seating mirrors the authority's join decision (${c.spect ? 'spectator' : 'player'} · joined in '${a.lastJoinPhase}')`,
      ['round', 'end', 'draft'].includes(a.lastJoinPhase) === !!c.spect],
    [`avatar rigs built in every slot, none failed${a.rigsLastError ? ` (${a.rigsLastError})` : ''}`, a.rigsBuilt >= 8 && a.rigsFailed === 0],
    [`authority relays Bob's speaking state`, a.talkers?.[1] === true],
    [`Bob marks himself talking (plugin edge, local)`, b.talkers?.[b.youId] === true],
    [`authority mirrors Bob's cosmetics (melon + cap)`, a.cos?.['1'] === 'melon:cap'],
    [`Bob renders his own equipped look from the snapshot`, b.cos?.[b.youId] === 'melon:cap'],
    // bullet views track their own bullet: a target hop bigger than speed×snapshot-interval means
    // views were re-matched onto another bullet (the old index bug leapt map-wide)
    [`bullet views never warp on the client tab (warpMax=${b.warpMax}u/hop)`, Number.isFinite(b.warpMax) && b.warpMax < 8],
    // client actors render interpolated between received snapshots (interp plugin — the anti-jitter
    // path): the high-water counts ONLY during a live round, so lobby-time fills can't mask snapping again
    [`client interpolation active during a live round (interpMax=${b.interpMax})`, (b.interpMax ?? 0) >= 2],
    // REQ-010 client-side prediction (Bob's tab): his body integrates locally every frame from his
    // own inputs with the authority's verbatim movement step, reconciled against every snapshot.
    // The counters prove the mechanism is live and bounded — steps ran, the worst FRESH-TRUTH error
    // stayed in correctable range (unpredicted knockback is the biggest legitimate source), and the
    // snap/blend/defer loop actually corrected. BUG-011: errMax is gated only over reconciliations
    // where the authority's truth was fresh (gap <= PRED_DEFER_GAP); divergence while the authority
    // lags is its input-application lag, booked in errMaxStale (report-only — environment, not
    // fidelity; the old check measured it and went red on clean trees under load). `blends > 0`
    // keeps the bound non-vacuous: at least one fresh-truth correction means errMax has samples.
    // Step fidelity itself is unit-gated verbatim.
    [`client prediction live + bounded (steps=${b.pred?.steps}, errMax=${b.pred?.errMax}, staleErrMax=${b.pred?.errMaxStale}, snap/blend/defer=${b.pred?.snaps}/${b.pred?.blends}/${b.pred?.defers})`,
      (b.pred?.steps ?? 0) > 0 && (b.pred?.errMax ?? 99) < 3 && (b.pred?.blends ?? 0) > 0],
    // test range: solo sandbox with dummy targets + instant card grants
    [`test range boots into a fight with dummies (${s.dummies} on ${s.memberCount} members)`, s.sandbox === true && s.dummies >= 4 && s.memberCount >= 5 && s.phase === 'round'],
    [`sandbox card grants apply instantly (${JSON.stringify(s.builds)})`, Object.values(s.builds ?? {}).some((x) => (x?.length ?? 0) > 0)],
    [`the expanded pool's grant path works (moonboots in build)`, (s.builds?.[0] ?? []).includes('moonboots')],
    [`?level= swapped the sandbox arena to quarry ('${s.lv}')`, s.lv === 'quarry'],
    // REQ-014: the over-the-shoulder toggle flips the view mode, swaps the cursor reticle for the
    // static centre crosshair, and drops the camera from the iso rig (34u out) onto the shoulder rig
    // (a few u behind the player) — then toggles cleanly back to iso for the rest of the run
    [`OTS toggle flips view + swaps crosshair + camera drops to the shoulder rig (view=${ots.viewMode}, cross=${ots.crossShown}, reticleHidden=${ots.reticleHidden}, camDist=${ots.camDist?.toFixed?.(1)}u)`, ots.viewMode === 'ots' && ots.crossShown && ots.reticleHidden && ots.camDist !== null && ots.camDist < 12],
    // panel arena picker: the same swap path live, mid-session — bindings flip and diag follows
    [`panel arena swap swaps the practice ground live ('${lvAfter}')`, lvAfter === 'crossfire'],
    // parry mechanics with guaranteed geometry (vs the fight leg's transport-only proof) — the pad
    // page is human-input, so the player stands still and dummy volleys walk into live bubbles
    [`caught rounds parry back at their shooter (caught=${padHp.caught})`, padHp.caught >= 3],
    // ownership regression net: volleys were caught by a live bubble, so NOTHING may ever have hit
    // MY fighter — minHp is player-scoped (dummy suicides don't pollute it), only written by
    // _hitPlayer, so any value here means a relaunched round bit its own owner (the 2026-12-16
    // owner-swap bug) or a duty gap leaked a volley through
    [`a live bubble never bites its own catcher (hp=${padHp.hp}, player minHp=${padHp.minHp})`, padHp.minHp === null],
    // verticality: decks catch a fall at their top surface, pads relaunch a grounded fighter —
    // authority-simulated gravity, not mocks (author ask 2026-12-16)
    [`decks catch falls and launch pads fire (deckHops=${vert.hops}, landY=${landY} of h=${ringLv.decks[0].h}, padFires=${padFiresBefore}→${vert.fires})`,
      vert.hops >= 1 && Math.abs(landY - ringLv.decks[0].h) < 0.06 && vert.fires > padFiresBefore],
    // note #5 (author, 2026-12-16): from the upper deck a cursor on a GROUNDED target must land —
    // the flat round cleared the 1.6u capsule by a head; the real cursor drives the real aim ray
    [`pitched shots hit grounded targets from a deck (note #5, target ${tgt?.k} hp ${hpBefore}→hit=${pitchHit})`, pitchHit === true],
    // gamepad: fake-hardware stub drives the real input path — bindings, twin-stick aim mapping, voice shim
    [`pad left stick moves and trigger fires (${padMoved.toFixed(2)}u, bullets=${p.bulletsFired})`, padMoved > 0.5 && p.bulletsFired >= 1],
    // author playtest 2026-12-19 ("projectiles ... come out of center of player mesh"): rounds must
    // leave the BARREL. The rigged pad fighter's trigger volley is the muzzle-spawn proof — the noodle
    // fight leg falls back to the chest, so only this leg can observe the barrel spawn.
    [`rounds leave the barrel, not the chest (muzzleSpawns=${p.muzzleSpawns})`, p.muzzleSpawns >= 1],
    [`right stick swings the authority aim vector (dot=${aimDot})`, aimDot !== null && aimDot < 0],
    [`pad talk/mute drives the voice gate (talk ${vBefore.talk}→${talkHeld}→${vAfter.talk}, mute flipped)`, talkHeld === true && vAfter.talk === false && vAfter.muted !== vBefore.muted],
    // REQ-003: draft-overlay pad navigation — the stick cycled the highlight one step and A
    // confirmed through the same click path a mouse pick uses (pick sent = buttons disabled)
    [`pad cycles the draft highlight and A confirms the pick (sel=${padSel}, sent=${padPick.disabled}, "${padPick.title.slice(0, 9)}…")`,
      padSel === 1 && padPick.disabled && padPick.title.startsWith('Pick sent')],
    // REQ-011: the overlay channel under real pad input on a rigged body — mid-hold the BASE is
    // still locomotion (legs cycling while a one-shot rides on top: the run+gun blend), the
    // un-gated moving-fire path fired (shotMoving), and the freeze tripwire — a one-shot clip
    // name ever becoming the base state, the old leg-freeze bug — never tripped. Unit-gated
    // contract lives in tests/anim-layers.test.mjs; this is the live-game proof.
    [`moving avatar stays in locomotion while one-shots play (base mid-hold=${animMid?.base}, moving-fire overlays=${anim?.shotMoving}, freeze tripwire=${anim?.freeze})`,
      ['jog_fwd_loop_fit', 'jog_back_loop_fit', 'jog_strafe_l_loop_fit', 'jog_strafe_r_loop_fit'].includes(animMid?.base)
        && (anim?.shotMoving ?? 0) >= 1 && anim?.freeze === 0],
    // BUG-019: the weapon rides the skinned hand upright — not the ik_hand_gun IK control bone,
    // which rolled it upside-down and floated it off the hand under the shoot/reload overlays.
    [`rigged gun rides the skinned hand, upright (parent=${gunDiag?.parent}, up.y=${gunDiag?.upY?.toFixed(2)})`,
      gunDiag?.parent === 'hand_r' && gunDiag?.upY > 0.5],
    // faces: every pool card renders a chip in the sandbox panel; clients render full card faces on offers
    [`every pool card renders a face chip (${chips})`, chips >= 27],
    [`draft overlays render full card faces (${bobFaces} svg on the drafted tab's page, drafted=[${JSON.stringify(drafted)}])`, bobFaces >= 1],
    [`no script errors on the test-range tab`, (s.errors ?? []).length === 0],
    [`no page errors on the test-range tab`, real(sandbox.errors).length === 0],
    [`reticle lands under the cursor in a letterboxed window (${ret.left.toFixed(0)},${ret.top.toFixed(0)} of ${ret.vw}×${ret.vh})`,
      Math.abs(ret.left - ret.vw * 0.25) <= 3 && Math.abs(ret.top - ret.vh * 0.5) <= 3],
    [`no script errors recorded on any tab (diag.errors)`,
      [a, b, c].every((x) => (x.errors ?? []).length === 0)],
    [`no page errors on Ada (live collectors)`, real(ada.errors).length === 0],
    [`no page errors on Bob (live collectors)`, real(bob.errors).length === 0],
    [`no page errors on Cleo`, real(cleo.errors).length === 0],
    // ---- REQ-038: background keep-alive (BUG-023 freeze + the tab-away slide/kick) — leg above ----
    // Headless never hides a page, so the leg simulates both seams in-page (host: tree.paused = the
    // rAF pause + a visibilitychange override; client: tree.paused kills his input stream). These are
    // the proof the fix works: the hidden host's authority keeps simulating and broadcasting, the
    // tabbed-away client keeps his seat on the bridge ping, and his stale input EXPIRES (no slide).
    [`hidden host keeps simulating (ΔsimT=${verdict.bg?.bgSimDelta}s over ~6s hidden, watchdog ticks=${verdict.bg?.bgTicks})`,
      (verdict.bg?.bgSimDelta ?? 0) >= 4 && (verdict.bg?.bgTicks ?? 0) >= 5],
    [`hidden host keeps broadcasting snapshots (ΔsnapSeq=${verdict.bg?.bgSnapDelta})`,
      (verdict.bg?.bgSnapDelta ?? 0) >= 20],
    // the tab-away kick: a silent tab is reaped after LIVENESS_TIMEOUT_MS (5s). The leg holds Bob's
    // input dead for 6s; his native ping must keep the seat. memberCount is read authority-side.
    [`tabbed-away client kept his seat past the 5s liveness window (members ${verdict.bg?.memberCountBefore}→${verdict.bg?.memberCountAfter})`,
      verdict.bg?.memberCountAfter === verdict.bg?.memberCountBefore],
    // the slide: the authority must EXPIRE a silent member's input (freshInput 250ms → null), not
    // keep running the body on its last input. Before: lastInput was latest-wins (never expired).
    [`stale client input expired authority-side — no slide (freshInput ${JSON.stringify(verdict.bg?.bgBobFreshBefore)} → ${JSON.stringify(verdict.bg?.bgBobFreshAfter)})`,
      verdict.bg?.bgBobFreshAfter === null],
    [`engine resumed cleanly after return (ΔsimT=${verdict.bg?.bgResumeDelta}s, no double-tick stall)`,
      (verdict.bg?.bgResumeDelta ?? 0) > 0],
  ];
  verdict.ok = verdict.checks.every(([, pass]) => pass);
  verdict.tabs = { ada: a, bob: b, cleo: c };
  verdict.errors = { ada: ada.errors.slice(0, 10), bob: bob.errors.slice(0, 10), cleo: cleo.errors.slice(0, 10) };
} catch (e) {
  verdict.note = String(e?.stack ?? e?.message ?? e);
  log('FAILED:', verdict.note.slice(0, 600));
}

verdict.ok ? log('E2E ROUNDS VERDICT: PASS') : log(`E2E ROUNDS VERDICT: FAIL`);
for (const [name, pass] of verdict.checks) log(`  ${pass ? '✓' : '✗'} ${name}`);
fs.writeFileSync(path.join(root, 'e2e-rounds-result.json'), JSON.stringify(verdict, null, 2) + '\n');
await browser.close();
await server?.close();
process.exit(verdict.ok ? 0 : 1);