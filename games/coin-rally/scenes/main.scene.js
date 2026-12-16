import { node, Node3D, StaticBody3D, CollisionShape3D, MeshInstance3D, DirectionalLight3D, WorldEnvironment, Camera3D } from 'draum';
import { PlayerActor } from '../scripts/player_actor.js';
import { CoinMarker } from '../scripts/coin_marker.js';
import { RallyGame } from '../scripts/rally_game.js';
import { Vfx } from '../vendor/features/vfx/index.js';
import { COIN_POS, SPAWNS } from '../scripts/level.js';

// The arena is the same file in every tab, so coin ids and positions agree everywhere without sync.
// Player slots are pre-placed and hidden; rooms are bounded by the scene (AGENTS.md invariant 5).
export default node(Node3D, { name: 'Main' }, [
  node(WorldEnvironment, { background: ['#8ec5f0', '#e8f2fa'], ambientEnergy: 0.6 }),
  node(DirectionalLight3D, { energy: 2.6 }),

  node(StaticBody3D, { name: 'Ground', position: [0, -0.5, 0] }, [
    node(CollisionShape3D, { shape: 'box', size: [40, 1, 40] }),
    node(MeshInstance3D, { mesh: { shape: 'box', size: [40, 1, 40] }, material: { color: '#6f9e5a', roughness: 0.9 } }),
  ]),

  node(RallyGame, { name: 'Game' }),

  // pooled local cosmetics (vfx plugin) — bursts fire from authority events at authority positions;
  // nothing here is ever sent over the wire (invariant 5)
  node(Vfx, { name: 'Vfx', groups: ['vfx'] }),

  ...SPAWNS.map((spawn, i) =>
    node(PlayerActor, { name: `P${i + 1}`, index: i, groups: ['player'], position: [spawn[0], 0.8, spawn[1]] }, [
      node(MeshInstance3D, { mesh: { shape: 'capsule', radius: 0.4, height: 1.6 }, material: { color: '#4a7bd0', roughness: 0.5 } }),
    ])),

  ...COIN_POS.map(([x, z], i) =>
    node(CoinMarker, { name: `Coin${i + 1}`, coinId: i + 1, groups: ['coin'], position: [x, 0.7, z] }, [
      node(MeshInstance3D, { mesh: { shape: 'cylinder', radius: 0.45, height: 0.16 }, material: { color: '#ffd166', roughness: 0.25, metalness: 0.6 } }),
    ])),

  node(Camera3D, { name: 'Camera', position: [0, 14, 20], rotation: [-0.55, 0, 0] }),
]);