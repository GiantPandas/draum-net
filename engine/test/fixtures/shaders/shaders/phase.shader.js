// update() adds up dt: stripes that slide by speed × game time, whichever frames were drawn.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Phase' };
export const params = { speed: { type: 'number', default: 0.3, min: 0, max: 4 } };

export default function material() {
  return new THREE.ShaderMaterial({
    uniforms: { uPhase: { value: 0 } },
    vertexShader: `varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform float uPhase;
varying vec2 vUv;
void main() { float s = step(0.5, fract(vUv.x * 6.0 + uPhase)); gl_FragColor = vec4(vec3(s), 1.0); }`,
  });
}

export function update(material, p, { dt }) {
  material.uniforms.uPhase.value += p.speed * dt;
}
