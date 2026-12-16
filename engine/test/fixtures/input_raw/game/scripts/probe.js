import * as THREE from 'three';
import { Input, Node3D, print } from 'draum';

let readies = 0;
const removers = new WeakMap();

// Habit: raw DOM input. Window and canvas listeners, a raycast through the canvas rect, a mouse look under pointer
// lock (as PointerLockControls checks it), a HUD button, and KeyR (bound to no action) to start the level over. The
// listeners go when the node leaves, so a reload adds new ones in their place. It also counts the presses of the
// jump action (a data-action button) and the fire action (mouse:left), and logs the click count of canvas clicks.
export class Probe extends Node3D {
  readyCount = 0;
  hits = 0;
  misses = 0;
  clicks = 0;
  dblclicks = 0;
  moves = 0;
  movedX = 0;
  wheel = 0;
  started = 0;
  jumps = 0;
  fires = 0;
  details = '';
  locked = false;
  yaw = 0;
  keyLog = '';

  ready() {
    this.readyCount = ++readies;
    print('ready at tick', this.tree.tick);
    const tree = this.tree;
    const canvas = tree.canvas;
    const off = [];
    removers.set(this, off);
    const on = (target, type, fn) => {
      target.addEventListener(type, fn);
      off.push(() => target.removeEventListener(type, fn));
    };
    on(window, 'keydown', (e) => {
      this.keyLog += `down ${e.code} ${e.key} ${tree.tick}; `;
      if (e.code === 'KeyR') tree.reloadCurrentScene();
    });
    on(window, 'keyup', (e) => (this.keyLog += `up ${e.code} ${tree.tick}; `));
    on(canvas, 'click', (e) => {
      this.clicks++;
      const r = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      // a headless run draws no frames: bring the world matrices up to date as a frame would
      tree.scene.updateMatrixWorld();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(ndc, tree.camera);
      if (ray.intersectObject(tree.find('Cube'), true).length) this.hits++;
      else this.misses++;
      // a browser without pointer lock (headless Chrome) refuses
      canvas.requestPointerLock()?.catch(() => {});
    });
    on(canvas, 'mousedown', (e) => (this.details += `md${e.detail} `));
    on(canvas, 'click', (e) => (this.details += `c${e.detail} `));
    on(canvas, 'dblclick', () => this.dblclicks++);
    on(canvas, 'mousemove', (e) => {
      this.moves++;
      this.movedX += e.movementX;
    });
    on(canvas, 'wheel', (e) => (this.wheel += e.deltaY));
    on(document, 'pointerlockchange', () => (this.locked = document.pointerLockElement === canvas));
    on(document, 'mousemove', (e) => {
      if (document.pointerLockElement !== canvas) return;
      this.yaw -= e.movementX * 0.002;
    });
    on(document.getElementById('start'), 'click', () => this.started++);
  }

  exitTree() {
    for (const f of removers.get(this) ?? []) f();
  }

  process() {
    this.tree.find('Cam').rotation.y = this.yaw;
    if (Input.isActionJustPressed('jump')) this.jumps++;
    if (Input.isActionJustPressed('fire')) this.fires++;
  }
}

// Moves right while the right action is held (KeyD).
export class Mover extends Node3D {
  process(dt) {
    if (Input.isActionPressed('right')) this.position.x += 2 * dt;
  }
}

// Dispatches a keydown of KeyD from game code at tick 10: an event a person did not make.
export class Faker extends Node3D {
  sent = false;
  process() {
    if (this.tree.tick !== 10) return;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', key: 'd' }));
    this.sent = true;
  }
}
