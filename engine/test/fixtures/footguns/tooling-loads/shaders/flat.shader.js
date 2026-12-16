import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Flat' };
export const params = { color: '#3080e0', speed: 1 };

export default function material(p, { time }) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: time, uColor: { value: new THREE.Color(p.color) }, uSpeed: { value: p.speed } },
    vertexShader: `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform float uTime;
uniform vec3 uColor;
uniform float uSpeed;
void main() { gl_FragColor = vec4(uColor * (0.75 + 0.25 * sin(uTime * uSpeed)), 1.0); }`,
  });
}
