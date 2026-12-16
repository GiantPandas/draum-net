// fog: true without three's fog uniforms: three throws when it draws it in a scene with fog.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Foggy' };

export default function material() {
  return new THREE.ShaderMaterial({
    fog: true,
    uniforms: { uTint: { value: new THREE.Color('#88ccff') } },
    vertexShader: `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 uTint;
void main() { gl_FragColor = vec4(uTint, 1.0); }`,
  });
}
