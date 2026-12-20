// REQ-023 visual proof (throwaway-style diagnostic, kept as the ticket's render-layer proof, the
// same role spike/gun-orient.mjs plays for BUG-019). The e2e `launches` counter proves the SOLVER
// fires on a real blow kill — but the fight leg's deaths are noodle bodies, which leave at once and
// never fly, so the counter can't prove the RENDER layer. This probe boots the test range with a
// RIGGED body, kills it on the authority tab (the tab whose tick loop skips dead members — the one
// place an additive offset would drift), and tracks the rendered position through the flight:
//   rise   — the body pops up along the launch's upward bias (gravity arcs it back down),
//   horiz  — it carries away from the killer (the shooter→victim line),
//   sink   — it never sinks below its death spot (the ground clamp),
//   dirDot — the horizontal displacement points AWAY from the killer (~+1).
// Run: node engine/node_modules/tsx/dist/cli.mjs spike/fling-proof.mjs
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const draumDir = process.env.DRAUM_DIR ?? path.join(root, 'engine');
const { chromium } = await import(pathToFileURL(path.join(draumDir, 'node_modules', 'playwright', 'index.mjs')).href);
const { startServer } = await import(pathToFileURL(path.join(draumDir, 'src', 'node', 'server.ts')).href);
const server = await startServer({ root: path.join(root, 'games', 'rounds3d') });
const browser = await chromium.launch({ headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('PAGEERROR:', e.message));
await page.goto(`${server.url}/play.html?sandbox&name=Ada&char=spacechad&nosky=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForFunction(() => window.draumReady !== undefined, { timeout: 30000 });
await page.waitForFunction(() => typeof window.__testJuice === 'function', { timeout: 20000 });
// The fling is a rigged-body feature — the noodle leaves at once on death (no death window to ride),
// and only the rigged avatar exposes playDeath. Boot char=spacechad (applied at boot, no rebuild
// race) and wait for that rigged method before killing, so the kill arms the fling, not the exit.
await page.waitForFunction(() => { const a = window.__actorOf?.(0); return a?.avatar?.built && typeof a.avatar.playDeath === 'function'; }, { timeout: 25000 });
await page.waitForTimeout(700);

// Kill the player with the FARTHEST dummy as the killer → a directional knock-back away from it.
const setup = await page.evaluate(() => {
  const g = window.__testJuice().game;
  const me = g.pstate.get(0);
  const before = { alive: me?.alive, phase: g.phase, sandbox: g.sandbox, launches0: g.diag.launches };
  let killerId = null, best = -1;
  for (const [id, m] of g.pstate) {
    if (id === 0) continue;
    const d = Math.hypot(m.x - me.x, m.z - me.z);
    if (d > best) { best = d; killerId = id; }
  }
  const km = killerId != null ? g.pstate.get(killerId) : null;
  const P0 = { x: me.x, y: me.y, z: me.z };
  g._kill(0, 'shot', killerId); // the authority solves the fling + arms the actor here
  const actor = window.__actorOf(0);
  return { P0, killer: km ? { x: km.x, y: km.y, z: km.z } : null, before,
    after: { alive: g.pstate.get(0).alive, launches: g.diag.launches, visible: actor.visible,
      hideAt: actor._hideAt, launch: actor._launch ? { vx: actor._launch.vx, vy: actor._launch.vy, vz: actor._launch.vz } : null },
    actorPos: { x: +actor.position.x.toFixed(2), y: +actor.position.y.toFixed(2), z: +actor.position.z.toFixed(2) } };
});

// Sample the rendered position through the flight window (the sandbox hides the body at 1.7s and
// respawns it at ~2s, so 12×100ms stays inside the arc).
const samples = [];
for (let i = 0; i < 12; i++) {
  await page.waitForTimeout(100);
  samples.push(await page.evaluate(() => {
    const a = window.__actorOf(0);
    return { x: +a.position.x.toFixed(2), y: +a.position.y.toFixed(2), z: +a.position.z.toFixed(2) };
  }));
}

const { P0, killer } = setup;
const ys = samples.map((s) => s.y);
const rise = Math.max(...ys) - P0.y;
const horiz = Math.max(...samples.map((s) => Math.hypot(s.x - P0.x, s.z - P0.z)));
const sink = P0.y - Math.min(...ys);
let dirOk = null;
if (killer) {
  const ex = P0.x - killer.x, ez = P0.z - killer.z; // expected: away from the killer, in XZ
  const el = Math.hypot(ex, ez) || 1;
  let far = samples[0], fd = -1;
  for (const s of samples) { const d = Math.hypot(s.x - P0.x, s.z - P0.z); if (d > fd) { fd = d; far = s; } }
  const dx = far.x - P0.x, dz = far.z - P0.z;
  const dl = Math.hypot(dx, dz) || 1;
  dirOk = (dx / dl) * (ex / el) + (dz / dl) * (ez / el); // dot of the two unit vectors
}
console.log('P0     :', JSON.stringify(P0));
console.log('before :', JSON.stringify(setup.before));
console.log('after  :', JSON.stringify(setup.after));
console.log('killer :', JSON.stringify(killer), 'actorPos@kill:', JSON.stringify(setup.actorPos));
console.log('samples:', JSON.stringify(samples));
console.log(`rise=${rise.toFixed(2)}u horiz=${horiz.toFixed(2)}u sinkBelowDeath=${sink.toFixed(2)}u dirDot=${dirOk == null ? 'n/a' : dirOk.toFixed(2)}`);
const pass = !!setup.after.launch && rise > 0.3 && sink < 0.3 && (killer ? horiz > 0.5 && dirOk > 0 : true);
console.log(pass
  ? 'FLING PROOF: PASS — the rigged body pops up, carries away from the killer, and lands without sinking (authority tab, no drift)'
  : 'FLING PROOF: FAIL');
await browser.close();
await server.close?.();
process.exit(pass ? 0 : 1);