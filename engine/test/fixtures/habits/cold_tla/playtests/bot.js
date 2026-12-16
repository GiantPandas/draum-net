// A bot for playtests: holds right, jumps over gaps and onto ledges in the way, and waits at the lift's gap until
// the lift comes close. It reads the world through raycasts, so it keeps working when the level is tweaked.
import * as THREE from 'three';

const from = new THREE.Vector3();
const to = new THREE.Vector3();

function ray(tree, player, ax, ay, bx, by) {
  from.set(ax, ay, 0);
  to.set(bx, by, 0);
  return tree.physics.raycast(from, to, { exclude: [player] });
}

/** Options: `jumps: false` never jumps (to fall into the next gap), `stopAt: x` lets go of right past x. */
export function runner({ jumps = true, stopAt = Infinity } = {}) {
  return (tree) => {
    const p = tree.find('Player');
    const lift = tree.find('Lift');
    const { x, y } = p.position;
    if (x > stopAt) return { right: false, jump: false };
    if (!p.isOnFloor()) return { right: true, jump: jumps && p.velocity.y > 0 }; // hold jump while rising: a full jump

    const groundAhead = ray(tree, p, x + 1.0, y, x + 1.0, y - 3);
    const wallAhead = [-0.5, 0.1, 0.6].some((dy) => ray(tree, p, x, y + dy, x + 1.5, y + dy));
    if (wallAhead) return { right: true, jump: jumps };
    if (groundAhead) return { right: true, jump: false };

    // A gap. Is it the lift's? Then wait until its near edge is close and walk on.
    const liftNear = lift.position.x - 1.5 < x + 1.6;
    const atLiftGap = Math.abs(lift.position.x - x) < 9 && lift.position.x > x;
    if (atLiftGap) return { right: liftNear, jump: false };
    return { right: true, jump: jumps };
  };
}
