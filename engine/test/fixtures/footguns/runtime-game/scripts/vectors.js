import { CharacterBody3D, Node3D, RigidBody3D } from 'draum';
import * as THREE from 'three';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const same = (a, b) => (a.isQuaternion ? a.angleTo(b) < 1e-6 : a.distanceTo(b) < 1e-6);

/**
 * Calls each method that takes a point or a vector with an array, an { x, y, z } object and a Vector3 on twin nodes,
 * and prints whether they came out the same.
 */
export class Probe extends Node3D {
  ticks = 0;
  threw = {};
  hits = {};
  given = null;
  physicsProcess() {
    this.ticks++;
    const n = (name) => this.$(`../${name}`);
    const run = (what, fn) => {
      try {
        fn();
      } catch (e) {
        this.threw[what] = e.message;
      }
    };
    if (this.ticks === 1) {
      run('globalPosition', () => {
        n('P1').globalPosition = [1, 2, 3];
        n('P2').globalPosition = { x: 1, y: 2, z: 3 };
        n('P3').globalPosition = V(1, 2, 3);
      });
      run('lookAt', () => {
        n('L1').lookAt([3, 1, -2]);
        n('L2').lookAt({ x: 3, y: 1, z: -2 });
        n('L3').lookAt(V(3, 1, -2));
        n('L4').lookAt(3, 1, -2);
      });
      run('camera lookAt', () => {
        n('C1').lookAt([3, 1, -2]);
        n('C2').lookAt(V(3, 1, -2));
      });
      run('applyCentralImpulse', () => {
        n('Ia').applyCentralImpulse([1, 2, 0]);
        n('Ib').applyCentralImpulse(V(1, 2, 0));
      });
      run('applyImpulse', () => {
        n('Ja').applyImpulse([0, 1, 0], [0.5, 5, 4]);
        n('Jb').applyImpulse(V(0, 1, 0), V(3.5, 5, 4));
      });
      run('applyTorqueImpulse', () => {
        n('Ta').applyTorqueImpulse([0, 1, 0]);
        n('Tb').applyTorqueImpulse(V(0, 1, 0));
      });
      run('applyCentralForce', () => {
        n('Fa').applyCentralForce([0, 50, 0]);
        n('Fb').applyCentralForce(V(0, 50, 0));
      });
      run('applyTorque', () => {
        n('Qa').applyTorque({ x: 0, y: 5, z: 0 });
        n('Qb').applyTorque(V(0, 5, 0));
      });
      // live, the test reads where each of the three sounds plays; at: null plays it where the listener is
      run('playSound', () => {
        this.tree.playSound('jump', { at: [1, 2, 3] });
        this.tree.playSound('jump', { at: { x: 1, y: 2, z: 3 } });
        this.tree.playSound('jump', { at: V(1, 2, 3) });
        this.tree.playSound('jump', { at: null });
      });
      run('light target', () => {
        n('S1').target = [3, 0, -2];
        n('S2').target = { x: 3, y: 0, z: -2 };
        n('S3').target = V(3, 0, -2);
      });
      run('light direction', () => {
        n('S1').direction = [0, -1, 1];
        n('S2').direction = { x: 0, y: -1, z: 1 };
        n('S3').direction = V(0, -1, 1);
      });
      run('linearVelocity', () => {
        this.given = V(0, 2, 0);
        n('Va').linearVelocity = [0, 2, 0];
        n('Vb').linearVelocity = { x: 0, y: 2, z: 0 };
        n('Vc').linearVelocity = this.given;
      });
      run('angularVelocity', () => {
        n('Wa').angularVelocity = [0, 1, 0];
        n('Wb').angularVelocity = V(0, 1, 0);
      });
      run('velocity', () => {
        n('Ca').velocity = [1, 0, 0];
        n('Cb').velocity = V(1, 0, 0);
        n('Ca').moveAndSlide();
        n('Cb').moveAndSlide();
      });
      run('bad velocity', () => {
        n('Wa').linearVelocity = [0, 2];
      });
      // instance 3 from a typed array
      run('multimesh', () => {
        const c = n('Crowd');
        c.set(0, { position: [1, 2, 3], rotation: [0, 0.5, 0], scale: [2, 2, 2] });
        c.set(1, { position: { x: 1, y: 2, z: 3 }, rotation: new THREE.Euler(0, 0.5, 0), scale: { x: 2, y: 2, z: 2 } });
        c.set(2, { position: V(1, 2, 3), rotation: V(0, 0.5, 0), scale: V(2, 2, 2) });
        c.set(3, { position: new Float32Array([1, 2, 3]), rotation: [0, 0.5, 0], scale: 2 });
      });
      run('bad multimesh', () => {
        n('Crowd').set(0, { position: [1, 2] });
      });
      run('targetPosition', () => {
        n('R1').targetPosition = [0, -5, 0];
        n('R2').targetPosition = { x: 0, y: -5, z: 0 };
        n('R3').targetPosition = V(0, -5, 0);
      });
      run('bad targetPosition', () => {
        n('R1').targetPosition = [0, -5];
      });
      // each moves down onto the floor at the next tick: with an upDirection that works, each is on it then
      run('upDirection', () => {
        n('Ua').upDirection = [0, 1, 0];
        n('Ub').upDirection = { x: 0, y: 1, z: 0 };
        n('Uc').upDirection = V(0, 1, 0);
      });
      run('velocity field', () => n('FV').moveAndSlide());
    }
    if (this.ticks === 2) {
      const phys = this.tree.physics;
      run('upDirection', () => {
        for (const u of ['Ua', 'Ub', 'Uc']) {
          n(u).velocity = [0, -3, 0];
          n(u).moveAndSlide();
        }
      });
      run('raycast', () => {
        const a = phys.raycast([-8, 10, -6], [-8, -10, -6]);
        const b = phys.raycast(V(-8, 10, -6), V(-8, -10, -6));
        this.hits.raycast = !!a && !!b && a.node === b.node && same(a.point, b.point) && a.point.isVector3;
      });
      run('overlapSphere', () => {
        const a = phys.overlapSphere([-8, 0, -6], 1).map((o) => o.name);
        const b = phys.overlapSphere(V(-8, 0, -6), 1).map((o) => o.name);
        this.hits.overlapSphere = a.length > 0 && a.join() === b.join();
      });
      const pair = (a, b, f) => same(f(n(a)), f(n(b)));
      const out = {
        globalPosition: pair('P1', 'P3', (o) => o.globalPosition) && pair('P2', 'P3', (o) => o.globalPosition) && same(n('P3').globalPosition, V(1, 2, 3)),
        lookAt: pair('L1', 'L3', (o) => o.quaternion) && pair('L2', 'L3', (o) => o.quaternion) && pair('L4', 'L3', (o) => o.quaternion),
        'camera lookAt': pair('C1', 'C2', (o) => o.quaternion),
        applyCentralImpulse: pair('Ia', 'Ib', (o) => o.linearVelocity) && n('Ib').linearVelocity.length() > 0.1,
        applyImpulse: pair('Ja', 'Jb', (o) => o.linearVelocity) && pair('Ja', 'Jb', (o) => o.angularVelocity) && n('Jb').angularVelocity.length() > 0.1,
        applyTorqueImpulse: pair('Ta', 'Tb', (o) => o.angularVelocity) && n('Tb').angularVelocity.length() > 0.1,
        applyCentralForce: pair('Fa', 'Fb', (o) => o.linearVelocity) && n('Fb').linearVelocity.length() > 0.1,
        applyTorque: pair('Qa', 'Qb', (o) => o.angularVelocity) && n('Qb').angularVelocity.length() > 0.01,
        raycast: this.hits.raycast,
        overlapSphere: this.hits.overlapSphere,
        playSound: true,
        'light target': same(V(...n('S1').target), n('S3').target) && same(n('S2').target, n('S3').target) && n('S2').target.isVector3,
        'light direction': same(V(...n('S1').direction), n('S3').direction) && same(n('S2').direction, n('S3').direction),
        // the body keeps its own vector: the one given is copied in
        linearVelocity: pair('Va', 'Vc', (o) => o.linearVelocity) && pair('Vb', 'Vc', (o) => o.linearVelocity) && n('Vc').linearVelocity !== this.given && n('Va').position.y > 5.01,
        angularVelocity: pair('Wa', 'Wb', (o) => o.angularVelocity) && n('Wa').quaternion.y > 0.001 && Math.abs(n('Wa').quaternion.y - n('Wb').quaternion.y) < 1e-6,
        velocity: pair('Ca', 'Cb', (o) => o.velocity) && same(n('Ca').position.clone().setX(n('Ca').position.x + 3), n('Cb').position) && n('Ca').position.x > 0.01,
        'bad velocity': false,
        multimesh: [0, 1, 2, 3].every((i) => {
          const c = n('Crowd');
          const k = i * 3;
          const at = (a) => [...a.slice(k, k + 3)].map((x) => +x.toFixed(4)).join(' ');
          return at(c.positions) === '1 2 3' && at(c.rotations) === '0 0.5 0' && at(c.scales) === '2 2 2';
        }),
        'bad multimesh': false,
        targetPosition:
          ['R1', 'R2', 'R3'].every((r) => n(r).targetPosition.isVector3 && n(r).isColliding() && n(r).getCollider() === n('Block')) &&
          pair('R1', 'R3', (o) => o.getCollisionPoint()) &&
          pair('R2', 'R3', (o) => o.getCollisionPoint()),
        'bad targetPosition': false,
        upDirection: ['Ua', 'Ub', 'Uc'].every((u) => n(u).upDirection.isVector3 && same(n(u).upDirection, V(0, 1, 0)) && n(u).isOnFloor()),
        // the class fields went into the body's own vectors
        'velocity field': n('FV').velocity.isVector3 && same(n('FV').velocity, V(1, 0, 0)) && n('FV').position.x > 0.01,
        'linearVelocity field': n('FL').linearVelocity.isVector3 && same(n('FL').linearVelocity, V(0, 2, 0)) && n('FL').position.y > 5.01,
      };
      for (const [k, v] of Object.entries(out)) this.tree.print(`${k}: ${this.threw[k] ? `threw ${this.threw[k]}` : v ? 'same' : 'differs'}`);
    }
  }
}

export class FieldVelocity extends CharacterBody3D {
  velocity = [1, 0, 0];
}

export class FieldLinearVelocity extends RigidBody3D {
  linearVelocity = { x: 0, y: 2, z: 0 };
}
