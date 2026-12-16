// The fragment main's last statement has no semicolon: the GLSL error is on the fragment's closing brace (line 23),
// not the vertex shader's (line 15).
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Semicolon' };

export default function material() {
  return new THREE.ShaderMaterial({
    vertexShader: `
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 p = vec4(position, 1.0);
  gl_Position = projectionMatrix * modelViewMatrix * p;
}
`,
    fragmentShader: `
varying vec2 vUv;
void main() {
  vec3 c = vec3(vUv, 0.5);
  c *= 0.8;
  gl_FragColor = vec4(c, 1.0)
}
`,
  });
}
