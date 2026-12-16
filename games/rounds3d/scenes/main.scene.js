import { node, Node3D, MeshInstance3D, DirectionalLight3D, WorldEnvironment, Camera3D } from 'draum';
import { PlayerActor } from '../scripts/player_actor.js';
import { BulletView } from '../scripts/bullet_view.js';
import { RoundsGame } from '../scripts/rounds_game.js';
import { Decor } from '../scripts/decor.js';
import { Vfx } from '../vendor/features/vfx/index.js'; // upstream plugin — lifted from this game's rig
import { ISLAND, SATS, PILLARS, SPAWNS, SLOT_COLORS, MAX_BULLETS, WEAPON, CAM_DIST, CAM_HEIGHT } from '../scripts/level.js';

// The arena is the same file in every tab, so layout agrees everywhere without sync. Player slots and
// the bullet pool are pre-placed and hidden; rooms are bounded by the scene (AGENTS.md invariant 5).
const PLAYER_COLORS = SLOT_COLORS;

// Shared materials (engine shares equal literals): grass tiles the walkable tops, stone trims the
// rims and pillars, rock faces the underside. Textures are baked by scripts/make-textures.mjs.
const GRASS = { map: 'textures/grass.png', repeat: [10, 10], roughness: 0.9 };
const GRASS_SAT = { map: 'textures/grass.png', repeat: [3, 3], roughness: 0.9 };
const STONE = { map: 'textures/stone.png', repeat: [24, 1], roughness: 0.85 };
const ROCK = { map: 'textures/rock.png', repeat: [3, 2], roughness: 1, flatShading: true };

export default node(Node3D, { name: 'Main' }, [
  // fog gives the cloud ring depth and softens the horizon; near=70 keeps the whole arena crisp
  node(WorldEnvironment, { background: ['#8ec5f0', '#e8f2fa'], ambientEnergy: 0.6, fog: { color: '#d9e9f8', near: 70, far: 220 } }),
  // One sun. shadowRange covers the WHOLE arena from the light's focus point: the engine centers the
  // shadow box on cameraPos + forward×12 (~17u up, near the island's front edge for our isometric vantage)
  // and follows it as the camera orbits — the default 20 left the far half of the island (pillars, south
  // satellite) with no shadows at all, drifting with Q/E. 50 covers every orbit angle; ~49mm per texel
  // on the engine's fixed 2048 map, fine for these stylized shapes.
  node(DirectionalLight3D, { energy: 2.6, shadowRange: 50 }),

  // The floating island: textured grassy disc with a faceted rocky underside; walkable top at y = 0.
  node(Node3D, { name: 'Island' }, [
    node(MeshInstance3D, { mesh: { shape: 'cylinder', radius: ISLAND.r, height: 1.6 }, position: [0, -0.8, 0], material: GRASS }),
    node(MeshInstance3D, { mesh: { shape: 'cone', radius: ISLAND.r * 0.72, height: 9, segments: 10 }, position: [0, -6.1, 0], rotation: [Math.PI, 0, 0], material: ROCK }),
    // rim curb: reads the arena edge at a glance — the ring-out boundary is now visible, not implied
    node(MeshInstance3D, { name: 'IslandRim', mesh: { shape: 'torus', radius: ISLAND.r - 0.15, tube: 0.3, segments: 64 }, position: [0, 0.02, 0], material: STONE }),
    // spawn pads: each slot's colour on the ground so players find their bodies fast
    ...SPAWNS.map((spawn, i) =>
      node(MeshInstance3D, { name: `Pad${i + 1}`, mesh: { shape: 'cylinder', radius: 0.85, height: 0.06 }, position: [spawn[0], 0.01, spawn[1]], material: { color: PLAYER_COLORS[i % PLAYER_COLORS.length], roughness: 0.7 } })),
  ]),

  // Satellite platforms: reachable only by jumping the 4u gaps — miss and it's a ring-out.
  ...SATS.map((s, i) =>
    node(Node3D, { name: `Sat${i + 1}` }, [
      node(MeshInstance3D, { mesh: { shape: 'cylinder', radius: s.r, height: 1.2 }, position: [s.x, -0.6, s.z], material: GRASS_SAT }),
      node(MeshInstance3D, { mesh: { shape: 'cone', radius: s.r * 0.7, height: 3.5, segments: 8 }, position: [s.x, -2.95, s.z], rotation: [Math.PI, 0, 0], material: ROCK }),
      node(MeshInstance3D, { mesh: { shape: 'torus', radius: s.r - 0.12, tube: 0.22, segments: 48 }, position: [s.x, 0.02, s.z], material: STONE }),
    ])),

  // Ricochet pillars: solid boxes bullets bounce off; too tall to jump over. Stone with a plinth and
  // cap so they read as built cover rather than floating crates.
  ...PILLARS.map((p, i) =>
    node(Node3D, { name: `Pillar${i + 1}` }, [
      node(MeshInstance3D, { mesh: { shape: 'box', size: [p.hw * 2, p.h, p.hd * 2] }, position: [p.x, p.h / 2, p.z], material: { map: 'textures/stone.png', repeat: [1, 2], roughness: 0.8 } }),
      node(MeshInstance3D, { mesh: { shape: 'box', size: [p.hw * 2 + 0.34, 0.3, p.hd * 2 + 0.34] }, position: [p.x, p.h - 0.15, p.z], material: { color: '#b9c1cd', roughness: 0.7 } }),
      node(MeshInstance3D, { mesh: { shape: 'box', size: [p.hw * 2 + 0.34, 0.36, p.hd * 2 + 0.34] }, position: [p.x, 0.18, p.z], material: { color: '#7d8695', roughness: 0.8 } }),
    ])),

  // Ambient drift below the island + pooled combat VFX (both purely local cosmetics — never synced)
  node(Decor, { name: 'Decor' }),
  node(Vfx, { name: 'Vfx', groups: ['vfx'] }),

  node(RoundsGame, { name: 'Game' }),

  // One rigged character + gun per slot; the script sets position (feet at m.y) and rotation.y
  // (facing). The rig is the MIT "common worker" from friendslop-base — see scripts/avatar.js.
  ...SPAWNS.map((spawn, i) =>
    node(PlayerActor, { name: `P${i + 1}`, index: i, color: PLAYER_COLORS[i % PLAYER_COLORS.length], groups: ['player'], position: [spawn[0], 0, spawn[1]] }, [
      node(MeshInstance3D, { mesh: { shape: 'box', size: [0.14, 0.14, 0.75] }, position: [0, 1.05, 0.42], material: { color: '#2b2f36', roughness: 0.4, metalness: 0.5 } }),
    ])),

  // Pooled bullet visuals — the script builds each one's look (core, glow, streak) and tints it by
  // card kind; decoration only, the authority resolves every hit (invariants 1-2).
  ...Array.from({ length: MAX_BULLETS }, (_, i) =>
    node(BulletView, { name: `B${i + 1}`, groups: ['bullet'], position: [0, -50, 0] })),

  // Angled-overhead camera (Coin Rally's vantage); Q/E orbit it locally — the script drives position/lookAt.
  node(Camera3D, { name: 'Camera', groups: ['camera'], position: [0, CAM_HEIGHT, CAM_DIST], fov: 62 }),
]);