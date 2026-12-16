// A sampler with no texture yet (value null) is fine: three binds its empty texture.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Null texture' };

export default function material(p, { time }) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: time, uMap: { value: null } },
    vertexShader: `varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform float uTime;
uniform sampler2D uMap;
varying vec2 vUv;
void main() { gl_FragColor = vec4(0.4, 0.6, 0.8, 1.0) + texture2D(uMap, vUv) * 0.0 + vec4(uTime * 0.0); }`,
  });
}
