// A ShaderMaterial that asks for lights without three's light uniforms: three throws when it draws it.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'No light uniforms' };

export default function material() {
  return new THREE.ShaderMaterial({
    lights: true,
    uniforms: { uTint: { value: new THREE.Color('#88ccff') } },
    vertexShader: `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 uTint;
void main() { gl_FragColor = vec4(uTint, 1.0); }`,
  });
}
