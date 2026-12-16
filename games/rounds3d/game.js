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
// which skips ZzFX's 0.3 master scale, so effective peak ≈ param0 × play volume. Every entry
// lands at ~0.25–0.3 — stings sit just above combat sounds, never over them, never clip.
export const sounds = {
  shoot: [0.55, , 520, 0.01, 0.03, 0.06, , 1.2, 9],
  hit: [0.5, , 240, 0.02, 0.05, 0.1, , 1.4, 11],
  die: [0.5, , 160, 0.03, 0.12, 0.3, , 0.9, 14],
  boom: [0.55, , 88, 0.01, 0.07, 0.38, , 0.6, 16], // explosive detonation: low weight, fast decay
  catch: [0.45, , 720, 0.01, 0.04, 0.08, , 1.35, 12], // block catch: a tight metallic tok — the round stuck
  block: [0.5, , 320, 0.01, 0.06, 0.14, , 0.9, 9],    // bubble activation: a low pressurised pop
  round: [0.5, , 1046, , 0.03, 0.18, 1, 1.4, , , 520, 0.05],
  win: [0.5, , 784, , 0.04, 0.25, 1, 1.2, , , 392, 0.06],
  pick: [0.5, , 660, , 0.02, 0.12, 1, 1.5, , , 880, 0.04],
  reload: [0.45, , 480, 0.01, 0.03, 0.09, , 1.2, 10], // magazine refill: a dry mechanical clack
};