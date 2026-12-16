import { node, Node3D, Asset, MultiMesh3D, MeshInstance3D, DirectionalLight3D, WorldEnvironment, Camera3D } from 'draum';

export const knight = 'assets/knight.asset.js';

/** A knight that walks on the spot. */
export class Walker extends Asset {
  ready() {
    this.play('walk');
  }
}

/** Knights in a grid, each turned its own way and at its own point of the walk. */
export class Crowd extends MultiMesh3D {
  ready() {
    const side = Math.ceil(Math.sqrt(this.count));
    for (let i = 0; i < this.count; i++) {
      const x = ((i % side) - (side - 1) / 2) * 1.3;
      const z = (Math.floor(i / side) - (side - 1) / 2) * 1.3;
      this.set(i, { position: [x, 0, z], rotation: [0, 0.4 * i, 0] });
      this.play(i, 'walk', (i * 0.37) % 1);
    }
  }
}

/** Sky, sun, a ground that takes shadows and a camera, around the given nodes. */
export function stage(children, camera = { position: [0, 1.5, 4], rotation: [-0.18, 0, 0] }) {
  return node(Node3D, { name: 'Stage' }, [
    node(WorldEnvironment, { background: ['#7fb2e5', '#dfe9f2'], ambientEnergy: 0.5 }),
    node(DirectionalLight3D, { name: 'Sun', energy: 2.6, rotation: [-0.9, 0.7, 0] }),
    node(MeshInstance3D, { name: 'Ground', mesh: { shape: 'plane', size: [30, 30] }, material: { color: '#8f9a7a', roughness: 0.9 } }),
    node(Camera3D, { name: 'Cam', ...camera }),
    ...children,
  ]);
}
