import { GameState } from './scripts/game_state.js';

// Twin-stick arena: WASD / left stick to move, arrow keys / right stick to aim and shoot.
export const game = {
  format: 1,
  name: 'Crate Arena',
  main: 'scenes/arena.scene.js',
  seed: 7,
  view: [1280, 720],
};

export const input = {
  left: ['KeyA', 'pad:lx-'],
  right: ['KeyD', 'pad:lx+'],
  up: ['KeyW', 'pad:ly-'],
  down: ['KeyS', 'pad:ly+'],
  aim_left: ['ArrowLeft', 'pad:rx-'],
  aim_right: ['ArrowRight', 'pad:rx+'],
  aim_up: ['ArrowUp', 'pad:ry-'],
  aim_down: ['ArrowDown', 'pad:ry+'],
  restart: ['KeyR', 'Enter', 'pad:start', 'pad:a'],
};

export const sounds = {
  shoot: [0.35, 0.05, 620, , 0.02, 0.06, 2, 2, -22, , , , , , , , , 0.6],
  hit: [0.5, 0.1, 240, , 0.01, 0.05, 4, 1.5, , , , , , 2],
  enemyDie: [0.9, 0.1, 110, 0.01, 0.1, 0.32, 4, 2, -5, , , , , 1.5, , 0.3],
  hurt: [1.1, , 170, , 0.05, 0.2, 3, 2.5, -8, , , , , 1],
  crate: [0.6, 0.1, 90, , 0.02, 0.1, 4, 1, , , , , , 3],
  wave: [0.9, , 523, 0.05, 0.2, 0.3, 1, 1.5, , , 262, 0.1],
  gameOver: [1.3, , 300, 0.05, 0.4, 0.8, 2, 1, -3, , , , , , , 0.2],
};

export const autoload = { GameState };
