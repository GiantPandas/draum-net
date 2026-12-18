// The game header: a plain literal tools read without running it, plus input bindings and sounds.
export const game = {
  format: 1,
  name: 'Rounds 3D',
  main: 'scenes/main.scene.js',
  seed: 7,
  view: [1280, 720],
};

// Actions scripts read with Input.isActionPressed / getVector. Camera rotation is local cosmetics:
// each client's Q/E (or shoulder buttons) turn their own view; nothing about the camera is networked.
export const input = {
  left: ['KeyA', 'ArrowLeft', 'pad:lx-'],
  right: ['KeyD', 'ArrowRight', 'pad:lx+'],
  back: ['KeyS', 'ArrowDown', 'pad:ly+'],
  forward: ['KeyW', 'ArrowUp', 'pad:ly-'],
  jump: ['Space', 'pad:a'],
  fire: ['mouse:left', 'pad:rt'],
  block: ['mouse:right', 'pad:lt'],
  camleft: ['KeyQ', 'pad:lb'],
  camright: ['KeyE', 'pad:rb'],
  // REQ-014: over-the-shoulder third-person toggle. Y is the one face button no combat binding
  // claims (A jump / RT fire / LT block / LB-RB camera / X talk / select mute) — a deliberate reach,
  // not a thumb rest, so it never trips mid-fight. Local cosmetic view switch; nothing is networked.
  view: ['KeyC', 'pad:y'],
  // right stick = twin-stick aim. The engine has no raw-axis read (PLUGIN-ROADMAP wish C-6), so the
  // stick's half-axes become pseudo-actions; game code composes them into a vector and maps it through
  // the camera basis — stick up aims screen-up, same frame as movement. Engine applies the 0.2 deadzone.
  aimleft: ['pad:rx-'],
  aimright: ['pad:rx+'],
  aimup: ['pad:ry-'],
  aimdown: ['pad:ry+'],
  // pad push-to-talk + mute for the voice plugin (its own KeyV/KeyM listeners stay — both devices work).
  // select mutes: it's the one pad button no combat binding claims.
  talk: ['pad:x'],
  mute: ['pad:select'],
};

// ZzFX parameter lists (https://killedbyapixel.github.io/ZzFX/) — short blips for v1 juice.
// Normalized loudness: param 0 is the buffer volume and the engine builds via buildSamples(),
// which skips ZzFX's 0.3 master scale, so effective peak ≈ param0 × play volume. Measured offline
// (ZzFX.buildSamples in node) — combat sounds land ~0.20 eff peak as tight transients (60–165ms,
// pitch DOWN: slide/pitchJump negative = crack-then-thump; a lowpass tames the fizz), stings sit
// just above at 0.25–0.27, and `die` is deliberately the quietest loud thing (~0.15) — it fires on
// every kill and must never dominate. The old tables chirped UP (positive slide) and sustained
// ~0.26 eff RMS for 100–450ms: that bloom was the "blooy and harsh" report; do not reintroduce it.
export const sounds = {
  // FPS gun: 1ms attack, powder crackle, 800Hz one-shot drop, body at 70%, LP 4.2k — 61ms crunch
  shoot: [0.48, , 1300, 0.001, 0, 0.06, , 1, -3, , -800, 0.005, , 0.03, , , , 0.7, , 4200],
  // impact thwack (called at pitch 0.6 → lands ~120ms meatier than designed)
  hit: [0.5, , 520, 0.003, 0, 0.07, , 1, -2.5, , -260, 0.006, , 0.03, , , , 0.7, , 2600],
  // death: quietest combat-adjacent sound — short fall-off, no bloom (was 450ms at eff 0.30)
  die: [0.35, , 480, 0.006, 0, 0.17, , 1, -1.5, , -240, 0.02, , , , , , 0.55, , 2000],
  // explosive detonation: low weight thump without the old 460ms swell
  boom: [0.45, , 200, 0.004, 0, 0.16, , 1, -3, , -120, 0.02, , 0.03, , , , 0.5, , 1800],
  // block catch: the reward clang — a metallic ring (was a 67ms tok; author 2026-12-16 asked for
  // "a clang sound for a successful block"). Sits in the sting band on purpose: it is the payoff.
  catch: [0.5, , 1350, 0.002, 0.04, 0.14, 1, 1.1, , , -70, 0.004, , 0.03, , , , 0.65, , 5200],
  // bubble activation: a pressurised pop falling into place
  block: [0.45, , 600, 0.002, 0, 0.08, , 1, -4, , -350, 0.008, , 0.02, , , , 0.65, , 3000],
  // stings: musical, unchanged — they sit just above combat sounds by design
  round: [0.5, , 1046, , 0.03, 0.18, 1, 1.4, , , 520, 0.05],
  win: [0.5, , 784, , 0.04, 0.25, 1, 1.2, , , 392, 0.06],
  pick: [0.5, , 660, , 0.02, 0.12, 1, 1.5, , , 880, 0.04],
  // magazine refill: a dry mechanical clack
  reload: [0.42, , 380, 0.002, 0.01, 0.05, , 1, -2, , -140, 0.006, , 0.02, , , , 0.6, , 2200],
  // round striking a wall/pillar: a quiet 26ms click (author 2026-12-16: impacts were silent).
  // Deliberately the softest sound in the game — ricochets fire it per bounce under autofire.
  tick: [0.25, , 800, 0.001, 0, 0.025, , 1, , , -250, 0.003, , 0.06, , , , 0.35, , 5000],
  // launch pad firing: a rising whoosh (rising is the POINT — not in the combat no-chirp set),
  // every tab hears it riding the additive `pad` event
  pad: [0.42, , 380, 0.004, 0.01, 0.08, , 1.1, 10, , 500, 0.02, , 0.03, , , , 0.55, , 3600],
  // countdown tick (REQ-008): dry high blip per number — measured eff peak ~0.14 (56ms), sits
  // between the wall tick and the combat band: present on every tab, never harsh on repeat
  count: [0.42, , 950, 0.001, 0, 0.055, , 1, -2, , -300, 0.004, , 0.02, , , , 0.75, , 4200],
  // GO (REQ-008): the launch sting — rising IS the point (pad precedent, wider band); measured
  // eff peak ~0.21 (145ms), deliberately under the round/win stings so the layer reads as launch
  go: [0.5, , 300, 0.005, 0.02, 0.12, , 1.1, 12, , 600, 0.03, , 0.04, , , , 0.6, , 3800],
};