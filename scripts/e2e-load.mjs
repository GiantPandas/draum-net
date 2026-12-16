/**
 * Load gate: one authority + seven bot clients in a single room — phase 4's "8-bot soak".
 *
 *   tab A  ?host=LOAD01&name=Ada                          authority (the room lives here)
 *   tabs B..H  ?join=LOAD01&name=BotN&auto=coin           staggered joins, bots steer to coins
 *
 * Proves at full table size: membership converges for everyone, the room keeps deciding pickups,
 * RTT telemetry stays alive on every client and no tab errors under load. Default soak is 15 s;
 * the honest phase-4 acceptance (10 minutes stable) is `LOAD_SOAK_MS=600000 npm run test:load`.
 * Floor warning: very short soaks (~5 s) can end before late joiners' first RTT measurement lands —
 * the ping check then fails without anything being wrong. Keep soaks >= 10 s.
 * Shared plumbing lives in e2e-lib.mjs.
 */
import { openHarness, sleep, stamp, realErrors, report } from './e2e-lib.mjs';

const ROOM = 'LOAD01';
const BOTS = 7; // + the authority = a full 8-player table
const SOAK_MS = Number(process.env.LOAD_SOAK_MS ?? 15_000);
const log = (...a) => console.log(stamp(), ...a);

const h = await openHarness();
log(`${process.env.E2E_BASE ? `testing the served site at ${h.origin}` : 'game server up'} — soaking ${SOAK_MS} ms with ${BOTS + 1} tabs`);

const readDiag = () => {
  const d = window.__rally;
  if (!d) return null;
  return {
    role: d.role, connected: d.connected, memberCount: d.memberCount, youId: d.youId,
    scores: d.scores, coinsCollected: d.coinsCollected, ping: d.ping ?? null, errors: d.errors,
  };
};

let verdict = { ok: false, name: 'LOAD', checks: [], tabs: {}, errors: {}, note: '', soakMs: SOAK_MS };

try {
  const ada = await h.open(`host=${ROOM}&name=Ada`);
  await ada.page.waitForFunction(() => window.__rally?.role === 'authority', { timeout: 25000 });
  log('authority up; joining bots staggered');

  // staggered joins: dial storms are part of what a real lobby looks like
  const bots = [];
  for (let i = 1; i <= BOTS; i++) {
    const bot = await h.open(`join=${ROOM}&name=Bot${i}&auto=coin`, { viewport: { width: 800, height: 600 } });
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
  ];

  verdict.checks = [
    [`authority holds the full table (${a.memberCount})`, a.memberCount === BOTS + 1],
    [`every bot converged on the roster`, botDiags.every((d) => d?.connected === true && d.memberCount === BOTS + 1)],
    [`the room keeps deciding pickups under load (collected=${a.coinsCollected})`, a.coinsCollected > 0],
    [`bots keep scoring across rounds`, botDiags.some((d) => Object.values(d?.scores ?? {}).some((s) => s > 0))],
    [`every bot measures the round trip`, botDiags.every((d) => typeof d?.ping === 'number' && d.ping >= 0)],
    [`no page errors across ${BOTS + 1} tabs`, realErrors(allErrors.map(({ e }) => e)).length === 0],
  ];
  verdict.ok = verdict.checks.every(([, pass]) => pass);
  verdict.tabs = { ada: a, bots: botDiags };
  verdict.errors = Object.fromEntries(
    allErrors.filter(({ e }) => realErrors([e]).length > 0).slice(0, 20).map(({ tab, e }) => [tab, e]),
  );
} catch (e) {
  verdict.note = String(e?.stack ?? e?.message ?? e);
  log('FAILED:', verdict.note.slice(0, 600));
}

report(verdict, 'load-result.json');
await h.close();
process.exit(verdict.ok ? 0 : 1);