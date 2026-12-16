// Fades to the scene's fog colour: the scene has fog.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Mist' };

export default function material() {
  return new THREE.ShaderMaterial({
    fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uBase: { value: new THREE.Color('#ffffff') } }]),
    vertexShader: `#include <fog_pars_vertex>
void main() { vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;
#include <fog_vertex>
}`,
    fragmentShader: `#include <fog_pars_fragment>
uniform vec3 uBase;
void main() { gl_FragColor = vec4(mix(uBase, fogColor, 0.5), 1.0); }`,
  });
}
