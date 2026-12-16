import { node, Node3D, StaticBody3D, RigidBody3D, CollisionShape3D, MeshInstance3D } from 'draum';
import * as THREE from 'three';
import { SizeCheck } from '../scripts/sizes.js';

const cube = () => node(CollisionShape3D, { shape: 'box', size: [1, 1, 1] });

// Floors sized with a Vector3 and by fit (size null), each with a box resting on it; a pad that scripts/sizes.js
// resizes; a body with a bad shape and a good one, and a ball, both falling the whole time.
export default node(Node3D, { name: 'Sizes' }, [
  node(StaticBody3D, { name: 'Floor', position: [0, -0.5, 0] }, [node(CollisionShape3D, { shape: 'box', size: new THREE.Vector3(4, 1, 4) })]),
  node(RigidBody3D, { name: 'Box', position: [0, 0.5, 0] }, [cube()]),
  node(StaticBody3D, { name: 'Slab', position: [6, -0.5, 0] }, [
    node(MeshInstance3D, { name: 'slab', mesh: { shape: 'box', size: [4, 1, 4] } }),
    node(CollisionShape3D, { shape: 'box', size: null, fit: 'slab' }),
  ]),
  node(RigidBody3D, { name: 'Box2', position: [6, 0.5, 0] }, [cube()]),
  node(StaticBody3D, { name: 'Pad', position: [-6, 0, 0] }, [node(CollisionShape3D, { name: 'PadShape', shape: 'box', size: [2, 1, 2] })]),
  node(RigidBody3D, { name: 'Odd', position: [0, 3, 8] }, [
    node(CollisionShape3D, { name: 'BadShape', shape: 'box', size: 'big' }),
    node(CollisionShape3D, { shape: 'sphere', radius: 0.5 }),
  ]),
  node(RigidBody3D, { name: 'Ball', position: [12, 3, 0] }, [node(CollisionShape3D, { shape: 'sphere', radius: 0.5 })]),
  node(SizeCheck, { name: 'Check' }),
]);
