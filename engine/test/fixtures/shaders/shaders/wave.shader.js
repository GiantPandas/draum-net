// A ShaderMaterial of its own: colour bands that move with game time.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Wave', tags: ['test'] };
export const params = {
  deep: { type: 'color', default: '#0a3d62' },
  shallow: { type: 'color', default: '#3ec1d3' },
  speed: { type: 'number', default: 1, min: 0, max: 5 },
  bands: { type: 'int', default: 6, min: 1, max: 32 },
};

export default function material(p, { time }) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: time,
      uDeep: { value: new THREE.Color(p.deep) },
      uShallow: { value: new THREE.Color(p.shallow) },
      uSpeed: { value: p.speed },
      uBands: { value: p.bands },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uDeep;
      uniform vec3 uShallow;
      uniform float uSpeed;
      uniform float uBands;
      varying vec2 vUv;
      void main() {
        float w = 0.5 + 0.5 * sin((vUv.x + vUv.y) * uBands * 3.14159 - uTime * uSpeed * 3.0);
        gl_FragColor = vec4(mix(uDeep, uShallow, w), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}
