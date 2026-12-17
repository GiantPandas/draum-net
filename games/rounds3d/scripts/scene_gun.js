import { Node3D } from 'draum';
import { loadSafe } from 'skap/runtime';

/**
 * The noodle's floating sidearm: the skap blaster pistol (assets/gun.asset.js) at the gun hand,
 * barrel +Z like the box gun it replaces. Rigged characters hide this node and carry their own gun
 * on the ik_hand_gun bone instead (player_actor flips the node's visibility on character swap).
 * One loadSafe per slot — the module is cached, build() is 2 ms of primitives.
 */
export class SceneGun extends Node3D {
  ready() {
    loadSafe(() => import('../assets/gun.asset.js'), {}).then((inst) => {
      if (inst.status !== 'ok') {
        console.warn('gun asset not ok:', inst.problems);
        return;
      }
      inst.root.scale.setScalar(1.5); // chunky at third-person distance (same recipe as the socket mount)
      this.add(inst.root);
    }).catch((e) => console.warn('gun load failed:', e?.message ?? e));
  }
}