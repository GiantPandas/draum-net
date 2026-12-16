import type { GameApi } from "./api.ts";

/** Where the free camera is and the point it orbits. */
export interface FreePose {
  position: [number, number, number];
  target: [number, number, number];
}

interface Orbit {
  object: { position: { toArray(): number[]; set(x: number, y: number, z: number): void } };
  target: { toArray(): number[]; set(x: number, y: number, z: number): void };
  update(): void;
}
type OrbitWindow = Window & { __draumOrbits?: WeakMap<object, Orbit>; __draumOrbitsReady?: () => void };

/**
 * The game page keeps its free camera's OrbitControls to itself, so the orbit target cannot be read from the API.
 * This adds a module to the game page that records each OrbitControls by its camera when it connects. Call it once
 * the page is ready and before the free camera is turned on.
 */
export function watchOrbits(w: Window): Promise<void> {
  const ow = w as OrbitWindow;
  return new Promise((resolve) => {
    ow.__draumOrbitsReady = resolve;
    const s = w.document.createElement("script");
    s.type = "module";
    s.onerror = () => resolve(); // the free camera then turns on at the game camera after a reload
    s.textContent = `import { OrbitControls } from "three/addons/controls/OrbitControls.js";
const orbits = (window.__draumOrbits = new WeakMap());
const connect = OrbitControls.prototype.connect;
OrbitControls.prototype.connect = function (element) {
  orbits.set(this.object, this);
  return connect.call(this, element);
};
window.__draumOrbitsReady();`;
    w.document.head.appendChild(s);
  });
}

function orbitOf(w: Window, a: GameApi): Orbit | null {
  const cam = a.engine.overrideCamera;
  return (cam && (w as OrbitWindow).__draumOrbits?.get(cam)) || null;
}

/** The free camera's pose, or null when it is off. */
export function freePose(w: Window, a: GameApi): FreePose | null {
  const o = orbitOf(w, a);
  if (!o) return null;
  return { position: o.object.position.toArray() as FreePose["position"], target: o.target.toArray() as FreePose["target"] };
}

/** Turns the free camera on at a pose. */
export function setFreePose(w: Window, a: GameApi, pose: FreePose) {
  a.setFree(true);
  const o = orbitOf(w, a);
  if (!o) return;
  o.object.position.set(...pose.position);
  o.target.set(...pose.target);
  o.update();
}
