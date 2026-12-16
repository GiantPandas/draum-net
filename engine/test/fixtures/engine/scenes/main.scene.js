import { node, Node3D, StaticBody3D, RigidBody3D, CollisionShape3D, MeshInstance3D, Camera3D, Timer, RayCast3D, Asset } from 'draum';
import * as THREE from 'three';
import { Walker, Trigger, Lid, Crowd } from '../scripts/nodes.js';
import counter from './counter.scene.js';

export default node(Node3D, { name: 'Main' }, [
  node(StaticBody3D, { name: 'Ground', position: [0, -0.5, 0] }, [
    node(CollisionShape3D, { shape: 'box', size: [60, 1, 20] }),
    node(MeshInstance3D, { mesh: new THREE.BoxGeometry(60, 1, 20) }),
  ]),
  node(RigidBody3D, { name: 'Ball', position: [-6, 4, 0] }, [
    node(CollisionShape3D, { shape: 'sphere', radius: 0.5 }),
    node(MeshInstance3D, { mesh: new THREE.SphereGeometry(0.5) }),
  ]),
  node(Walker, { name: 'Walker', position: [0, 1, 0] }, [node(CollisionShape3D, { shape: 'capsule', radius: 0.4, height: 1.6 })]),
  node(Trigger, { name: 'Trigger', position: [4, 1.5, 0] }, [node(CollisionShape3D, { shape: 'box', size: [1, 2, 4] })]),
  node(Timer, { name: 'Tick', waitTime: 0.5, autostart: true }),
  node(RayCast3D, { name: 'Ray', position: [10, 5, 0], targetPosition: [0, -10, 0] }),
  node(counter, { name: 'C1', position: [0, 0, 0] }),
  node(counter, { name: 'C2', position: [1, 0, 0], offset: [9, 9, 9] }),
  node(Lid, { name: 'Box', src: 'assets/box.asset.js', params: { size: 0.8 }, position: [-3, 0, -3] }),
  node(Asset, { name: 'Broken', src: 'assets/broken.asset.js', position: [3, 0, -3] }),
  node(Crowd, { name: 'Crowd', src: 'assets/box.asset.js', count: 50 }),
  node(Camera3D, { name: 'Cam', position: [0, 6, 14], rotation: [-0.35, 0, 0] }),
]);
