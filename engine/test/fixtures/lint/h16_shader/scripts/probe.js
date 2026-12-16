import { MeshInstance3D, print } from 'draum';
import * as THREE from 'three';
// Habit: a ShaderMaterial with a time uniform, animated each frame
export class Wobble extends MeshInstance3D {
  ready() {
    this.material = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color('#ff3366') } },
      vertexShader: `uniform float uTime; varying vec3 vN;
        void main() { vN = normal; vec3 p = position; p.y += sin(uTime * 3.0 + position.x * 4.0) * 0.15;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
      fragmentShader: `uniform vec3 uColor; varying vec3 vN;
        void main() { float l = 0.5 + 0.5 * dot(normalize(vN), normalize(vec3(0.5, 1.0, 0.3))); gl_FragColor = vec4(uColor * l, 1.0); }`,
    });
  }
  process(dt) { this.material.uniforms.uTime.value = this.tree.time; }
}
