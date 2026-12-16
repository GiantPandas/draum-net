// A uniform whose value is undefined (p.colour is a typo of p.color): three throws when it draws it.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'No value' };
export const params = { color: '#ff3020' };

export default function material(p) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: p.colour },
    },
    vertexShader: `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 uColor;
void main() { gl_FragColor = vec4(uColor, 1.0); }`,
  });
}
