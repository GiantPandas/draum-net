import { node, Node3D, MeshInstance3D, DirectionalLight3D, WorldEnvironment, Camera3D } from 'draum';
import { PlayerActor } from '../scripts/player_actor.js';
import { BulletView } from '../scripts/bullet_view.js';
import { RoundsGame } from '../scripts/rounds_game.js';
import { ISLAND, SATS, PILLARS, SPAWNS, MAX_BULLETS, WEAPON, CAM_DIST, CAM_HEIGHT } from '../scripts/level.js';

// The arena is the same file in every tab, so layout agrees everywhere without sync. Player slots and
// the bullet pool are pre-placed and hidden; rooms are bounded by the scene (AGENTS.md invariant 5).
const PLAYER_COLORS = ['#4a7bd0', '#d9534f', '#5cb85c', '#f0ad4e', '#9b59b6', '#1abc9c', '#e84393', '#fd7f6f'];

export default node(Node3D, { name: 'Main' }, [
  node(WorldEnvironment, { background: ['#8ec5f0', '#e8f2fa'], ambientEnergy: 0.6 }),
  // One sun. shadowRange covers the WHOLE arena from the light's focus point: the engine centers the
  // shadow box on cameraPos + forward×12 (~17u up, near the island's front edge for our isometric vantage)
  // and follows it as the camera orbits — the default 20 left the far half of the island (pillars, south
  // satellite) with no shadows at all, drifting with Q/E. 50 covers every orbit angle; ~49mm per texel
  // on the engine's fixed 2048 map, fine for these stylized shapes.
  node(DirectionalLight3D, { energy: 2.6, shadowRange: 50 }),

  // The floating island: grassy disc with a rocky underside; walkable top at y = 0.
  node(Node3D, { name: 'Island' }, [
    node(MeshInstance3D, { mesh: { shape: 'cylinder', radius: ISLAND.r, height: 1.6 }, position: [0, -0.8, 0], material: { color: '#6f9e5a', roughness: 0.9 } }),
    node(MeshInstance3D, { mesh: { shape: 'cone', radius: ISLAND.r * 0.72, height: 9 }, position: [0, -6.1, 0], rotation: [Math.PI, 0, 0], material: { color: '#5a4a3a', roughness: 1 } }),
  ]),

  // Satellite platforms: reachable only by jumping the 4u gaps — miss and it's a ring-out.
  ...SATS.map((s, i) =>
    node(MeshInstance3D, { name: `Sat${i + 1}`, mesh: { shape: 'cylinder', radius: s.r, height: 1.2 }, position: [s.x, -0.6, s.z], material: { color: '#7fae68', roughness: 0.9 } })),

  // Ricochet pillars: solid boxes bullets bounce off; too tall to jump over.
  ...PILLARS.map((p, i) =>
    node(MeshInstance3D, { name: `Pillar${i + 1}`, mesh: { shape: 'box', size: [p.hw * 2, p.h, p.hd * 2] }, position: [p.x, p.h / 2, p.z], material: { color: '#8a93a6', roughness: 0.6, metalness: 0.2 } })),

  node(RoundsGame, { name: 'Game' }),

  // One rigged character + gun per slot; the script sets position (feet at m.y) and rotation.y
  // (facing). The rig is the MIT "common worker" from friendslop-base — see scripts/avatar.js.
  ...SPAWNS.map((spawn, i) =>
    node(PlayerActor, { name: `P${i + 1}`, index: i, color: PLAYER_COLORS[i % PLAYER_COLORS.length], groups: ['player'], position: [spawn[0], 0, spawn[1]] }, [
      node(MeshInstance3D, { mesh: { shape: 'box', size: [0.14, 0.14, 0.75] }, position: [0, 1.05, 0.42], material: { color: '#2b2f36', roughness: 0.4, metalness: 0.5 } }),
    ])),

  // Pooled bullet visuals — decoration only; the authority resolves every hit (invariants 1-2).
  ...Array.from({ length: MAX_BULLETS }, (_, i) =>
    node(BulletView, { name: `B${i + 1}`, groups: ['bullet'], position: [0, -50, 0] }, [
      node(MeshInstance3D, { mesh: { shape: 'sphere', radius: WEAPON.radius }, material: { color: '#ffb03a', roughness: 0.3 } }),
    ])),

  // Angled-overhead camera (Coin Rally's vantage); Q/E orbit it locally — the script drives position/lookAt.
  node(Camera3D, { name: 'Camera', groups: ['camera'], position: [0, CAM_HEIGHT, CAM_DIST], fov: 62 }),
]);