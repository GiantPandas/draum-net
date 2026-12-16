// Tinted by the first point light's colour: the scene has a torch.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Torch tint' };

export default function material() {
  return new THREE.ShaderMaterial({
    lights: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.lights, { uBase: { value: new THREE.Color('#ffffff') } }]),
    vertexShader: `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `#include <common>
#include <lights_pars_begin>
uniform vec3 uBase;
void main() { gl_FragColor = vec4(uBase * pointLights[0].color, 1.0); }`,
  });
}
