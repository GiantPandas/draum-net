import { node, Node3D, StaticBody3D, CollisionShape3D, MeshInstance3D, Camera3D, Asset } from 'draum';
import * as THREE from 'three';
import { Walker } from '../scripts/nodes.js';

export default node(Node3D, { name: 'Main' }, [
  node(StaticBody3D, { name: 'Ground', position: [0, -0.5, 0] }, [
    node(CollisionShape3D, { shape: 'box', size: [40, 1, 10] }),
    node(MeshInstance3D, { mesh: new THREE.BoxGeometry(40, 1, 10) }),
  ]),
  node(Walker, { name: 'Walker', position: [0, 1, 0] }, [node(CollisionShape3D, { shape: 'capsule', radius: 0.4, height: 1.6 })]),
  node(Asset, { name: 'Crate', src: 'assets/sunk.asset.js', position: [3, 0, -2] }),
  node(Camera3D, { name: 'Cam', position: [0, 4, 10], rotation: [-0.3, 0, 0] }),
]);
