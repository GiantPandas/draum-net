import { node, Node3D, StaticBody3D, CollisionShape3D, MeshInstance3D, DirectionalLight3D, WorldEnvironment, Camera3D } from 'draum';
import { HostBot } from '../scripts/host_bot.js';
import { GuestSim } from '../scripts/guest_sim.js';
import { InputBot } from '../scripts/local_input.js';

// The same scene in both tabs. The authority simulates Host (scripted patrol) and Guest (from received
// inputs); the client mirrors both from snapshots and sends scripted inputs for Guest.
export default node(Node3D, { name: 'Main' }, [
  node(WorldEnvironment, { background: ['#8ec5f0', '#e8f2fa'], ambientEnergy: 0.6 }),
  node(DirectionalLight3D, { energy: 2.6 }),

  node(StaticBody3D, { name: 'Ground', position: [0, -0.5, 0] }, [
    node(CollisionShape3D, { shape: 'box', size: [24, 1, 24] }),
    node(MeshInstance3D, { mesh: { shape: 'box', size: [24, 1, 24] }, material: { color: '#6f9e5a', roughness: 0.9 } }),
  ]),

  node(HostBot, { name: 'Host', position: [0, 0.6, 0] }, [
    node(MeshInstance3D, { mesh: { shape: 'box', size: [1, 1.2, 1] }, material: { color: '#e8b53a', roughness: 0.4 } }),
  ]),

  node(GuestSim, { name: 'Guest', position: [-4, 0.6, 3] }, [
    node(MeshInstance3D, { mesh: { shape: 'box', size: [1, 1.2, 1] }, material: { color: '#4a7bd0', roughness: 0.4 } }),
  ]),

  node(InputBot, { name: 'InputBot' }),

  node(Camera3D, { name: 'Camera', position: [0, 9, 13], rotation: [-0.55, 0, 0] }),
]);