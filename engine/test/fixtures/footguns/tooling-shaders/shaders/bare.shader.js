// Uniforms written as bare values: three uploads them as NaN.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Bare' };
export const params = { speed: 2, color: '#ff8800' };

export default function material(p, { time }) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSpeed: p.speed,
      uTime: time.value,
      uColor: { value: new THREE.Color(p.color) },
    },
    vertexShader: `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform float uTime;
uniform float uSpeed;
uniform vec3 uColor;
void main() { gl_FragColor = vec4(uColor * fract(uTime * uSpeed), 1.0); }`,
  });
}
