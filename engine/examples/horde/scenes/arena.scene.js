import { node, Asset, StaticBody3D, CollisionShape3D, MeshInstance3D, DirectionalLight3D, WorldEnvironment, ScreenEffect } from 'draum';
import * as THREE from 'three';
import { canvasTexture } from 'skap/kit';
import { Arena } from '../scripts/arena.js';
import { Player } from '../scripts/player.js';
import { Horde } from '../scripts/horde.js';
import { Bolts } from '../scripts/bolts.js';
import { FollowCamera } from '../scripts/follow_camera.js';
import pillar from './pillar.scene.js';

const SIZE = 80; // the arena floor, metres
const WALL_H = 2.2;

// Flagstones: 4 × 4 slabs of 2 m per texture tile, each a slightly different stone, with dark joints.
const flags = canvasTexture(512, (ctx, n) => {
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const slab = n / 4;
  ctx.fillStyle = '#262a31';
  ctx.fillRect(0, 0, n, n);
  for (let y = 0; y < 4; y++) {
    const shift = (y % 2) * slab * 0.5; // running bond: every other row shifted half a slab
    for (let x = -1; x < 4; x++) {
      const x0 = x * slab + shift;
      const l = 48 + rnd() * 12;
      ctx.fillStyle = `hsl(${205 + rnd() * 20}, ${5 + rnd() * 6}%, ${l}%)`;
      ctx.fillRect(x0 + 2, y * slab + 2, slab - 4, slab - 4);
      for (let k = 0; k < 120; k++) {
        ctx.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '255,255,255'},${0.03 + rnd() * 0.05})`;
        const s = 2 + rnd() * 12;
        ctx.fillRect(x0 + 2 + rnd() * (slab - 4 - s), y * slab + 2 + rnd() * (slab - 4 - s), s, s);
      }
    }
  }
});
flags.repeat.set(SIZE / 8, SIZE / 8);
const floor = new THREE.MeshStandardMaterial({ map: flags, roughness: 0.92 });
const wallStone = new THREE.MeshStandardMaterial({ color: '#6b6f78', roughness: 0.9 });
const wallCap = new THREE.MeshStandardMaterial({ color: '#8a8e96', roughness: 0.85 });
const earth = new THREE.MeshStandardMaterial({ color: '#56604a', roughness: 1 });

const wall = (name, x, z, w, d) =>
  node(StaticBody3D, { name, position: [x, WALL_H / 2, z] }, [
    node(CollisionShape3D, { shape: 'box', size: [w, WALL_H, d] }),
    node(MeshInstance3D, { mesh: new THREE.BoxGeometry(w, WALL_H, d), material: wallStone }),
    node(MeshInstance3D, { name: 'Cap', mesh: new THREE.BoxGeometry(w + 0.3, 0.2, d + 0.3), material: wallCap, position: [0, WALL_H / 2 + 0.1, 0] }),
  ]);

const pillars = [
  [-14, -14], [14, -14], [-14, 14], [14, 14], [0, -26], [0, 26], [-26, 0], [26, 0],
];

/** The arena with a horde of the given size (scenes/stress.scene.js builds a bigger one to measure). */
export function arena({ horde = 2000, hordeProps = {}, sun = {} } = {}) {
  return node(Arena, { name: 'Arena' }, [
    node(WorldEnvironment, {
      background: ['#1a2030', '#3d4250'],
      ambientColor: '#b4c0dc',
      groundColor: '#584c40',
      ambientEnergy: 1.1,
      fog: { color: '#2b3040', near: 45, far: 95 },
    }),
    node(DirectionalLight3D, { name: 'Sun', color: '#ffe2bd', energy: 2.8, shadows: true, shadowRange: 40, rotation: [-1.0, 0.6, 0], ...sun }),
    node(DirectionalLight3D, { name: 'Fill', color: '#9fb4e6', energy: 1.3, shadows: false, rotation: [-0.8, -0.5, 0] }),

    node(StaticBody3D, { name: 'Floor', position: [0, -0.5, 0] }, [
      node(CollisionShape3D, { shape: 'box', size: [SIZE + 4, 1, SIZE + 4] }),
      node(MeshInstance3D, { mesh: new THREE.BoxGeometry(SIZE + 4, 1, SIZE + 4), material: floor, shader: 'shaders/ground.shader.js' }),
    ]),
    // the land outside the walls, so the camera never sees the void
    node(MeshInstance3D, { name: 'Outside', mesh: new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), material: earth, position: [0, -0.05, 0] }),
    wall('WallN', 0, -SIZE / 2 - 0.5, SIZE + 2, 1),
    wall('WallS', 0, SIZE / 2 + 0.5, SIZE + 2, 1),
    wall('WallW', -SIZE / 2 - 0.5, 0, 1, SIZE + 2),
    wall('WallE', SIZE / 2 + 0.5, 0, 1, SIZE + 2),
    ...pillars.map(([x, z], i) => node(pillar, { name: `Pillar${i + 1}`, position: [x, 0, z] })),

    node(Player, { name: 'Player', position: [0, 0.95, 0] }, [
      node(CollisionShape3D, { shape: 'capsule', radius: 0.4, height: 1.8 }),
      node(Asset, { name: 'Model', src: 'assets/knight.asset.js', position: [0, -0.9, 0] }),
    ]),
    node(Horde, {
      name: 'Horde',
      src: 'assets/knight.asset.js',
      count: horde,
      params: { cloth: '#7d1a17', trim: '#4a4038', armour: '#8f8a86' },
      ...hordeProps,
    }),
    node(Bolts, { name: 'Bolts', src: 'assets/bolt.asset.js', count: 48, shadows: false }),

    node(FollowCamera, { name: 'Camera', fov: 50, offset: new THREE.Vector3(0, 15, 10) }),
    node(ScreenEffect, { name: 'Vignette', shader: 'shaders/vignette.shader.js' }),
  ]);
}

export default arena();
