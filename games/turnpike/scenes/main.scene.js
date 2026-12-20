// scenes/main.scene.js — the whole game, as a tree of named nodes.
// The fog matches the original scene.fog = new THREE.Fog(0x0a0118, 60, 460).
// Bloom replaces the page's UnrealBloomPass as a screen shader over the frame.
//
// Hitbox math: the Truck's collider is [2.4, 2.6, 3.0] (half-width 1.2,
// half-length 1.5 — the original's player half-length). Pickup and car boxes
// are sized so their overlap with it reproduces the original centre-distance
// thresholds exactly (pickup dx < 1.7, crash dx < 1.95, crash z within
// halfLen + 2.7 − 1.2), which is why the truck's box is shorter than the
// truck: the window lives in the hitboxes, not the visuals.
import { node, Node3D, WorldEnvironment, ScreenEffect, Asset, CollisionShape3D } from 'draum';
import { Turnpike } from '../scripts/turnpike.js';
import { Truck } from '../scripts/truck.js';
import { Pickup, KINDS } from '../scripts/pickup.js';
import { TrafficCar } from '../scripts/traffic_car.js';

const CAR_KINDS = ['sedan', 'sedan', 'van', 'semi'];
const CAR_COLORS = ['#00b3ff', '#ff7a1a', '#9b30ff', '#2fdc80', '#ffd23f', '#ff2bd6'];
const PICKUP_COUNT = 14;
const RAIN_COUNT = 8;
const CAR_COUNT = 12;

// Pool parking: idle pickups and cars wait here — below the world, 4 m apart
// so no two parked colliders touch. The scene declares the slot, each node's
// ready() remembers it, and the directors park() back to it. Colliders are
// never switched off: toggling `disabled` births the collider at the body's
// stale place and fires a false bodyEntered (AGENT_FRUSTRATIONS 2026-12-12).
// Slots: ground pickups 0-13, rain pickups 14-21, cars 30-41.
const PARK_Y = -500;
const parkX = (slot) => slot * 4;

export default node(Node3D, { name: 'Main' }, [
  node(WorldEnvironment, { fog: { color: '#0a0118', near: 60, far: 460 } }),
  node(ScreenEffect, {
    name: 'Bloom',
    shader: 'shaders/bloom.shader.js',
    params: { strength: 1.1, threshold: 0.6, radius: 14 },
  }),

  // Game state, input, camera, world, FX, audio, lyrics, HUD, leaderboard.
  node(Turnpike, { name: 'Turnpike' }),

  // The player's truck: a skap asset on a body that watches layer 4.
  node(Truck, { name: 'Truck', groups: ['player'] }, [
    node(Asset, { name: 'Model', src: 'assets/truck.asset.js' }),
    node(CollisionShape3D, { name: 'Shape', shape: 'box', size: [2.4, 2.6, 3.0], position: [0, 1.3, 0] }),
  ]),

  // Pickup pool: 14 ground slots + 8 rain slots, all Area3D triggers on
  // layer 4 (the Truck), parked below the world until spawned. The director
  // is scripts/pickups.js, wired by Turnpike.
  node(Node3D, { name: 'Pickups' }, [
    ...Array.from({ length: PICKUP_COUNT }, (_, i) =>
      node(Pickup, { name: `Pickup${i}`, kind: KINDS[i % KINDS.length], position: [parkX(i), PARK_Y, 0], groups: ['pickup'] }, [
        node(CollisionShape3D, { name: 'Shape', shape: 'box', size: [1.0, 3.0, 1.2], position: [0, 1.5, 0] }),
      ])),
    ...Array.from({ length: RAIN_COUNT }, (_, j) =>
      node(Pickup, { name: `Rain${j}`, kind: 'biscuit', rain: true, position: [parkX(PICKUP_COUNT + j), PARK_Y, 0], groups: ['pickup'] }, [
        node(CollisionShape3D, { name: 'Shape', shape: 'box', size: [1.0, 3.0, 1.2], position: [0, 1.5, 0] }),
      ])),
  ]),

  // Traffic pool: crash hitboxes sized per kind (sedan/van 5.0, semi 11.2
  // along z; 1.5 across) so overlap with the Truck's box equals the original
  // crash window. Parked below the world until spawned. The director is
  // scripts/traffic.js, wired by Turnpike.
  node(Node3D, { name: 'Traffic' }, [
    ...Array.from({ length: CAR_COUNT }, (_, i) => {
      const kind = CAR_KINDS[i % CAR_KINDS.length];
      return node(TrafficCar, {
        name: `Car${i}`, kind, color: CAR_COLORS[i % CAR_COLORS.length],
        position: [parkX(30 + i), PARK_Y, 0], groups: ['traffic'],
      }, [
        node(CollisionShape3D, {
          name: 'Shape', shape: 'box',
          size: kind === 'semi' ? [1.5, 2.6, 11.2] : [1.5, 2.6, 5.0],
          position: [0, 1.3, 0],
        }),
      ]);
    }),
  ]),
]);