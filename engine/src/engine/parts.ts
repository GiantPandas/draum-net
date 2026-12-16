import type * as THREE from "three";

/** Objects the engine made for a node (a mesh, a lens, a light, debug lines): not game objects. */
const parts = new WeakSet<THREE.Object3D>();

export function markPart(...objs: THREE.Object3D[]): void {
  for (const o of objs) parts.add(o);
}

export function isPart(o: THREE.Object3D): boolean {
  return parts.has(o);
}
