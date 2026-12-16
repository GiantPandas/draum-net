// A float uniform from a misspelt param (p.sped for p.speed): its value is undefined, and three uploads NaN.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Misspelt' };
export const params = { speed: 2, color: '#ff8800' };

export default function material(p, { time }) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: time,
      uSpeed: { value: p.sped },
      uColor: { value: new THREE.Color(p.color) },
      uMap: { value: null },
    },
    vertexShader: `varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform float uTime;
uniform float uSpeed;
uniform vec3 uColor;
uniform sampler2D uMap;
varying vec2 vUv;
void main() { gl_FragColor = vec4(uColor * fract(uTime * uSpeed), 1.0) + texture2D(uMap, vUv) * 0.0; }`,
  });
}
