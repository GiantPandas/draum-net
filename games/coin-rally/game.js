// The game header: a plain literal tools read without running it, plus input bindings and sounds.
export const game = {
  format: 1,
  name: 'Coin Rally',
  main: 'scenes/main.scene.js',
  seed: 7,
  view: [1280, 720],
};

// Actions scripts read: Input.getVector('left', 'right', 'forward', 'back'). The pad bindings make
// gamepads work through the same actions (stick halves carry the engine's deadzone; D-pad binds as
// 'pad:left' etc. if you want those too).
export const input = {
  left: ['KeyA', 'ArrowLeft', 'pad:lx-'],
  right: ['KeyD', 'ArrowRight', 'pad:lx+'],
  forward: ['KeyW', 'ArrowUp', 'pad:ly-'],
  back: ['KeyS', 'ArrowDown', 'pad:ly+'],
};

// ZzFX parameter lists (design at https://killedbyapixel.github.io/ZzFX/). Sounds are local-only
// cosmetics triggered by authority decisions — they never cross the wire (invariant 5).
// Volumes are pre-normalized: draum builds ZzFX samples at gain 1 while upstream zzfx() applies a
// 0.3 master scale as playback gain, so author tables through normalizedSounds() (vendor/features/
// sounds) and paste the result — the raw design value here was 1.4, which lands raw and clips.
export const sounds = {
  coin: [0.42, , 1046, , 0.03, 0.18, 1, 1.4, , , 520, 0.05],
};