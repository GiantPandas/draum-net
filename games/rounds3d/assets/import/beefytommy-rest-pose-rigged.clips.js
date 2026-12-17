// beefyTommy_rest_pose_rigged.glb — keyframed clips, extracted at import time by `draum skap import`.
// The loop flag is guessed from each clip's name (loops say "loop"); fix it here if one is wrong.
import * as THREE from "three";

const DATA = "";
const META = [];

const RAW = new Float32Array(Uint8Array.from(atob(DATA), (c) => c.charCodeAt(0)).buffer);

function track(t) {
  const times = RAW.subarray(t.t, t.t + t.tl);
  const values = RAW.subarray(t.v, t.v + t.vl);
  const tr = t.name.endsWith(".quaternion")
    ? new THREE.QuaternionKeyframeTrack(t.name, times, values)
    : new THREE.VectorKeyframeTrack(t.name, times, values);
  if (t.i === "step") tr.setInterpolation(THREE.InterpolateDiscrete);
  return tr;
}

export const clips = Object.fromEntries(
  META.map((c) => [c.name, { duration: c.d, loop: c.loop, clip: new THREE.AnimationClip(c.name, c.d, c.tracks.map(track)) }]),
);
