// game.js — HARDEE'S BY THE TURNPIKE : neon highway driving game
export const game = {
  format: 1,
  name: "Hardee's by the Turnpike",
  main: "scenes/main.scene.js",
  seed: 1,
  view: [1280, 720],
};

// Driving reads raw key listeners (for analog-feel flags); these actions let
// the CLI, playtests and on-screen buttons drive the same keys: --hold gas,
// t.hold('gas'), t.press('steerLeft'). First binding is the key the actions send.
export const input = {
  steerLeft: ["ArrowLeft", "KeyA"],
  steerRight: ["ArrowRight", "KeyD"],
  gas: ["ArrowUp", "KeyW"],
  brake: ["ArrowDown", "KeyS"],
  pause: ["KeyP", "Escape"],
  mute: ["KeyM"],
  remix: ["KeyN"],
};
