import * as THREE from 'three';
import { Camera3D, Node3D } from 'draum';

/** A Camera3D that looks at the origin. */
export class LookAtOrigin extends Camera3D {
  ready() {
    this.lookAt(0, 0, 0);
  }
}

/** A Camera3D that frees itself at `leaveAt` seconds. */
export class LeavingCamera extends Camera3D {
  leaveAt = 0.5;
  ready() {
    this.lookAt(0, 0, 0);
  }
  process() {
    if (this.tree.time >= this.leaveAt) this.queueFree();
  }
}

/** Plain three.js: its own camera, added to the node. */
export class RawCamera extends Node3D {
  ready() {
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    cam.position.set(5, 2, 5);
    cam.lookAt(0, 0, 0);
    this.add(cam);
    this.cam = cam;
  }
}

/**
 * Plain three.js: a camera made with the page's size, as most three.js examples make it, and each tick a mouse-pick
 * ray through `probe` (a point of the canvas, -1 to 1), as click code casts it.
 */
export class WindowCamera extends Node3D {
  probe = null;
  hit = '';
  ready() {
    const cam = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 100);
    this.madeAspect = cam.aspect;
    cam.position.set(0, 3, 8);
    cam.lookAt(0, 0, 0);
    this.add(cam);
    this.cam = cam;
  }
  process() {
    if (!this.probe) return;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(this.probe[0], this.probe[1]), this.cam);
    const h = ray.intersectObject(this.tree.scene, true).find((i) => i.object.isMesh);
    this.hit = h ? h.object.parent.name : 'nothing';
  }
}

/** Plain three.js: a red hemisphere light and a camera, with no light node in the scene. */
export class RawLights extends Node3D {
  ready() {
    this.add(new THREE.HemisphereLight(0xff0000, 0xff0000, 2));
    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
    cam.position.set(4, 4, 6);
    cam.lookAt(0, 0, 0);
    this.add(cam);
  }
}

/**
 * Plain three.js: a square camera, and each tick a check whether a point is on screen through it, as HUD or mouse-pick
 * code does. The camera takes the game's 16:9 at the first tick, whether frames are drawn or not.
 */
export class AspectProbe extends Node3D {
  ready() {
    this.cam = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    this.cam.position.set(0, 0, 6);
    this.add(this.cam);
    this.hits = 0;
    this.aspect = 0;
  }
  process() {
    const p = new THREE.Vector3(3, 0, 0).project(this.cam);
    if (Math.abs(p.x) < 0.8) this.hits++;
    this.aspect = this.cam.aspect;
  }
}

/** A Camera3D whose script projects a point through its own lens each tick, as HUD code does. */
export class LensProbe extends Camera3D {
  hits = 0;
  aspect = 0;
  process() {
    const p = new THREE.Vector3(4.8, 0, 0).project(this.camera);
    if (Math.abs(p.x) < 0.8) this.hits++;
    this.aspect = this.camera.aspect;
  }
}

/** Plain three.js: a CubeCamera that draws the scene into a cube map, for reflections. */
export class Mirror extends Node3D {
  ready() {
    this.cubeCam = new THREE.CubeCamera(0.1, 50, new THREE.WebGLCubeRenderTarget(64));
    this.add(this.cubeCam);
  }
}

/** Plain three.js: loads the level first, then makes its camera (after an await in ready). */
export class LateCamera extends Node3D {
  async ready() {
    const level = await (await fetch('level.json')).json();
    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
    cam.position.set(level.x, 2, 6);
    cam.lookAt(0, 0, 0);
    this.add(cam);
    this.cam = cam;
  }
}
