import { node, Node3D, MeshInstance3D, DirectionalLight3D, WorldEnvironment, Camera3D } from 'draum';
import { PlayerActor } from '../scripts/player_actor.js';
import { BulletView } from '../scripts/bullet_view.js';
import { SceneGun } from '../scripts/scene_gun.js';
import { RoundsGame } from '../scripts/rounds_game.js';
import { Decor } from '../scripts/decor.js';
import { RoundJuice } from '../scripts/round_juice.js';
import { TrajHint } from '../scripts/traj_hint.js';
import { SpaceSky } from '../scripts/space_sky.js';
import { Vfx } from '../vendor/features/vfx/index.js'; // upstream plugin — lifted from this game's rig
import { LEVELS } from '../scripts/levels.js';
// SPAWNS is a live binding now (the arena can swap mid-session) — the rig pool pre-places on the
// default level's slots; scripts move rigs to live spawns at runtime anyway.
import { SPAWNS, SLOT_COLORS, MAX_BULLETS, WEAPON, CAM_DIST, CAM_HEIGHT } from '../scripts/level.js';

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
  // SPACE-SKY pass (REQ-024, landed under REQ-029): the view is painted by the procedural Sky dome
  // (scripts/space_sky.js — nebula / black hole / ringed planet / solar forge, cycling per round).
  // The gradient background is now a deep-space SAFETY NET behind the dome (only visible if the dome
  // fails to draw), and the fog colour is darkened so fogged arena edges blend into the dome base —
  // the violet dusk fog read as a haze over a starfield. Lighting is untouched: the amber pads /
  // light-stone caps stay the functional signals (legibility first).
  node(WorldEnvironment, { background: ['#05070f', '#0c1020'], ambientEnergy: 0.45, fog: { color: '#181c2e', near: 70, far: 220 } }),
  // One sun. shadowAutoRange measures the scene's own bounds and sizes + centers the shadow box on them, so the
  // whole arena stays shadowed from every camera angle. The old camera-focus box (cameraPos + forward×12, ±20)
  // drifted off the island as the camera orbited and the far half (pillars, south satellite) lost all shadows;
  // the hand-guessed shadowRange 50 covered it but wasted the map. Fitting the bounds (~31u, all six levels are
  // concentric) is tighter, so these stylized shapes get sharper shadows on the engine's fixed 2048 map.
  // Energy 2.6 → 2.0 with the dusk pass: low sun reads as evening without dimming the amber pads /
  // light-stone caps (the functional "launch" / "landable" signals must stay legible).
  node(DirectionalLight3D, { name: 'Sun', energy: 2.0, shadowAutoRange: true }),

  // Arena variants: EVERY level exists in the scene once, hidden except the active one. The game
  // swaps visibility off the snapshot's `lv` scalar and calls setActiveLevel — same data in every
  // tab, so layout is shared truth without per-node sync (AGENTS.md invariant 5).
  // Arena variants: EVERY level exists in the scene once, hidden except the active one. The game
  // swaps visibility off the snapshot's `lv` scalar and calls setActiveLevel — same data in every
  // tab, so layout is shared truth without per-node sync (AGENTS.md invariant 5). Each level carries
  // a palette (levels.js PALETTES): filter tints multiplied over the baked maps so a rotating match
  // reads as distinct biomes. Light-stone caps and amber pads stay UNTINTED — the "landable" and
  // "launch" reads are functional signals, not decoration (probe feedback on the old grass-top decks).
  ...LEVELS.map((lv) => {
    const pal = lv.palette ?? {};
    const tint = (base, key) => ({ ...base, color: pal[key] ?? '#ffffff' });
    const M_GRASS = tint(GRASS, 'grass');           // island walkable top
    const M_GRASS_SAT = tint(GRASS_SAT, 'sat');     // satellite tops
    const M_RIM = tint(STONE, 'stone');             // rim curb torus
    const M_ROCK = tint(ROCK, 'rock');              // faceted undersides
    const M_PILLAR = { map: 'textures/stone.png', repeat: [1, 2], roughness: 0.8, color: pal.stone ?? '#ffffff' };
    const M_DECK = { map: 'textures/stone.png', repeat: [1, 1], roughness: 0.8, color: pal.stone ?? '#ffffff' };
    return node(Node3D, { name: `Arena_${lv.id}`, groups: ['arena'], visible: lv.id === 'ring' }, [
      // the island: textured grassy disc with a faceted rocky underside; walkable top at y = 0
      node(MeshInstance3D, { mesh: { shape: 'cylinder', radius: lv.island.r, height: 1.6 }, position: [lv.island.x, -0.8, lv.island.z], material: M_GRASS }),
      node(MeshInstance3D, { mesh: { shape: 'cone', radius: lv.island.r * 0.72, height: 9, segments: 10 }, position: [lv.island.x, -6.1, lv.island.z], rotation: [Math.PI, 0, 0], material: M_ROCK }),
      // rim curb: reads the arena edge at a glance — the ring-out boundary is visible, not implied
      node(MeshInstance3D, { mesh: { shape: 'torus', radius: lv.island.r - 0.15, tube: 0.3, segments: 64 }, position: [lv.island.x, 0.02, lv.island.z], material: M_RIM }),
      // spawn pads: each slot's colour on the ground so players find their bodies fast
      ...lv.spawns.map((spawn, i) =>
        node(MeshInstance3D, { mesh: { shape: 'cylinder', radius: 0.85, height: 0.06 }, position: [spawn[0], 0.01, spawn[1]], material: { color: PLAYER_COLORS[i % PLAYER_COLORS.length], roughness: 0.7 } })),
      // satellites: reachable only by jumping the gap — miss and it's a ring-out
      ...lv.sats.map((s) => node(Node3D, {}, [
        node(MeshInstance3D, { mesh: { shape: 'cylinder', radius: s.r, height: 1.2 }, position: [s.x, -0.6, s.z], material: M_GRASS_SAT }),
        node(MeshInstance3D, { mesh: { shape: 'cone', radius: s.r * 0.7, height: 3.5, segments: 8 }, position: [s.x, -2.95, s.z], rotation: [Math.PI, 0, 0], material: M_ROCK }),
        node(MeshInstance3D, { mesh: { shape: 'torus', radius: s.r - 0.12, tube: 0.22, segments: 48 }, position: [s.x, 0.02, s.z], material: M_RIM }),
      ])),
      // pillars: solid boxes bullets bounce off; TOPS LANDABLE since BUG-006 (one-way catch like decks)
      ...lv.pillars.map((p) => node(Node3D, {}, [
        node(MeshInstance3D, { mesh: { shape: 'box', size: [p.hw * 2, p.h, p.hd * 2] }, position: [p.x, p.h / 2, p.z], material: M_PILLAR }),
        // BUG-025: the cap rides 0.02 ABOVE the body top (cap top = p.h + 0.02, not p.h) — flush
        // caps were exactly coplanar with the body's top face and z-fought on every pillar/wall top.
        // The 2cm foot-sink on a landable top is imperceptible; the light-stone "landable" signal stays.
        node(MeshInstance3D, { mesh: { shape: 'box', size: [p.hw * 2 + 0.34, 0.3, p.hd * 2 + 0.34] }, position: [p.x, p.h - 0.13, p.z], material: { color: '#b9c1cd', roughness: 0.7 } }),
        node(MeshInstance3D, { mesh: { shape: 'box', size: [p.hw * 2 + 0.34, 0.36, p.hd * 2 + 0.34] }, position: [p.x, 0.18, p.z], material: { color: '#7d8695', roughness: 0.8 } }),
      ])),
      // decks: one-way platforms — same light-stone cap pillars wear, so "landable" reads instantly;
      // the grass top blended into the island and nobody could see it (probe feedback)
      ...(lv.decks ?? []).map((d) => node(Node3D, {}, [
        node(MeshInstance3D, { mesh: { shape: 'box', size: [d.hw * 2 - 0.1, d.h - 0.16, d.hd * 2 - 0.1] }, position: [d.x, (d.h - 0.16) / 2, d.z], material: M_DECK }),
        node(MeshInstance3D, { mesh: { shape: 'box', size: [d.hw * 2 + 0.16, 0.18, d.hd * 2 + 0.16] }, position: [d.x, d.h - 0.09, d.z], material: { color: '#b9c1cd', roughness: 0.7 } }),
      ])),
      // launch pads: amber disc with a pale core and a raised rim — distinct from the flat spawn circles
      ...(lv.pads ?? []).map((p) => node(Node3D, {}, [
        node(MeshInstance3D, { mesh: { shape: 'cylinder', radius: p.r, height: 0.1 }, position: [p.x, 0.05, p.z], material: { color: '#ffb02e', emissive: '#7a4a00', roughness: 0.5 } }),
        node(MeshInstance3D, { mesh: { shape: 'torus', radius: p.r - 0.12, tube: 0.12, segments: 32 }, position: [p.x, 0.1, p.z], material: { color: '#fff3d6', roughness: 0.6 } }),
        node(MeshInstance3D, { mesh: { shape: 'cylinder', radius: p.r * 0.45, height: 0.13 }, position: [p.x, 0.065, p.z], material: { color: '#ffe9b8', roughness: 0.5 } }),
      ])),
    ]);
  }),

  // Ambient drift below the island + pooled combat VFX + round-start/sudden-death juice
  // (all three purely local cosmetics — never synced)
  node(SpaceSky, { name: 'Sky', groups: ['sky'] }), // procedural space background — cycles per round (REQ-024/029)
  node(Decor, { name: 'Decor' }),
  node(Vfx, { name: 'Vfx', groups: ['vfx'] }),
  node(RoundJuice, { name: 'Juice', groups: ['juice'] }),
  node(TrajHint, { name: 'Hint', groups: ['hint'] }), // REQ-013: the dotted first-third arc — local per tab

  node(RoundsGame, { name: 'Game' }),

  // One rigged character + gun per slot; the script sets position (feet at m.y) and rotation.y
  // (facing). The rig is the MIT "common worker" from friendslop-base — see scripts/avatar.js.
  ...SPAWNS.map((spawn, i) =>
    node(PlayerActor, { name: `P${i + 1}`, index: i, color: PLAYER_COLORS[i % PLAYER_COLORS.length], groups: ['player'], position: [spawn[0], 0, spawn[1]] }, [
      node(SceneGun, { name: 'Gun', position: [0, 1.05, 0.42] }),
    ])),

  // Pooled bullet visuals — the script builds each one's look (core, glow, streak) and tints it by
  // card kind; decoration only, the authority resolves every hit (invariants 1-2).
  ...Array.from({ length: MAX_BULLETS }, (_, i) =>
    node(BulletView, { name: `B${i + 1}`, groups: ['bullet'], position: [0, -50, 0] })),

  // Angled-overhead camera (Coin Rally's vantage); Q/E orbit it locally — the script drives position/lookAt.
  node(Camera3D, { name: 'Camera', groups: ['camera'], position: [0, CAM_HEIGHT, CAM_DIST], fov: 62 }),
]);