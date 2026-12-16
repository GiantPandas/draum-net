import { node, Node3D, StaticBody3D, RigidBody3D, CharacterBody3D, CollisionShape3D, Camera3D, DirectionalLight3D, MultiMesh3D, RayCast3D } from 'draum';
import { Probe, FieldVelocity, FieldLinearVelocity } from '../scripts/vectors.js';

// Twin nodes for each call scripts/vectors.js makes with an array and with a Vector3. The bodies float (no gravity),
// one twin 3 m beside the other.
const body = (name, x, z) => node(RigidBody3D, { name, position: [x, 5, z], gravityScale: 0 }, [node(CollisionShape3D, { shape: 'box', size: [1, 1, 1] })]);
const capsule = () => node(CollisionShape3D, { shape: 'capsule', radius: 0.4, height: 1.8 });
// characters just above a floor, for upDirection
const standing = (name, x) => node(CharacterBody3D, { name, position: [x, 0.95, 40] }, [capsule()]);

export default node(Node3D, { name: 'Main' }, [
  node(Node3D, { name: 'Parent', position: [5, 0, 0], rotation: [0, 0.5, 0] }, [node(Node3D, { name: 'P1' }), node(Node3D, { name: 'P2' }), node(Node3D, { name: 'P3' })]),
  node(Node3D, { name: 'L1', position: [0, 1, 0] }),
  node(Node3D, { name: 'L2', position: [0, 1, 0] }),
  node(Node3D, { name: 'L3', position: [0, 1, 0] }),
  node(Node3D, { name: 'L4', position: [0, 1, 0] }),
  node(Camera3D, { name: 'C1', position: [0, 1, 5] }),
  node(Camera3D, { name: 'C2', position: [0, 1, 5] }),
  body('Ia', 0, 0),
  body('Ib', 3, 0),
  body('Ja', 0, 4),
  body('Jb', 3, 4),
  body('Ta', 0, 8),
  body('Tb', 3, 8),
  body('Fa', 0, 12),
  body('Fb', 3, 12),
  body('Qa', 0, 16),
  body('Qb', 3, 16),
  body('Va', 0, 20),
  body('Vb', 3, 20),
  body('Vc', 6, 20),
  body('Wa', 0, 24),
  body('Wb', 3, 24),
  node(CharacterBody3D, { name: 'Ca', position: [0, 5, 28] }, [node(CollisionShape3D, { shape: 'capsule', radius: 0.4, height: 1.8 })]),
  node(CharacterBody3D, { name: 'Cb', position: [3, 5, 28] }, [node(CollisionShape3D, { shape: 'capsule', radius: 0.4, height: 1.8 })]),
  node(DirectionalLight3D, { name: 'S1', shadows: false }),
  node(DirectionalLight3D, { name: 'S2', shadows: false }),
  node(DirectionalLight3D, { name: 'S3', shadows: false }),
  node(StaticBody3D, { name: 'Block', position: [-8, 0, -6] }, [node(CollisionShape3D, { shape: 'box', size: [1, 1, 1] })]),
  node(MultiMesh3D, { name: 'Crowd', src: 'assets/one.asset.js', count: 4, position: [-12, 0, 0] }),
  node(RayCast3D, { name: 'R1', position: [-8, 3, -6] }),
  node(RayCast3D, { name: 'R2', position: [-8, 3, -6] }),
  node(RayCast3D, { name: 'R3', position: [-8, 3, -6] }),
  node(StaticBody3D, { name: 'UFloor', position: [3, -0.5, 40] }, [node(CollisionShape3D, { shape: 'box', size: [12, 1, 4] })]),
  standing('Ua', 0),
  standing('Ub', 3),
  standing('Uc', 6),
  // a class field velocity = [1, 0, 0], and linearVelocity = { x: 0, y: 2, z: 0 }
  node(FieldVelocity, { name: 'FV', position: [0, 5, 32] }, [capsule()]),
  node(FieldLinearVelocity, { name: 'FL', position: [0, 5, 36], gravityScale: 0 }, [node(CollisionShape3D, { shape: 'box', size: [1, 1, 1] })]),
  node(Probe, { name: 'Probe' }),
]);
