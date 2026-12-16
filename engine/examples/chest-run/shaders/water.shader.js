// The lake behind the level: a ShaderMaterial of its own. Three sine waves lift the surface with game time, the
// crests turn light and catch the sun, and the scene's fog fades the far water as it fades the hills.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Water', tags: ['water', 'waves'] };
export const params = {
  deep: { type: 'color', default: '#1d5d96', label: 'Deep' },
  crest: { type: 'color', default: '#5ec2e6', label: 'Crests' },
  foam: { type: 'color', default: '#eaf7ff', label: 'Foam' },
  height: { type: 'number', default: 0.35, min: 0, max: 1.5, step: 0.05, label: 'Wave height (m)' },
  length: { type: 'number', default: 7, min: 1, max: 30, step: 0.5, label: 'Wave length (m)' },
  speed: { type: 'number', default: 1, min: 0, max: 4, step: 0.1, label: 'Speed' },
  sun: { type: 'vec3', default: [-0.45, 0.75, 0.5], min: -1, max: 1, label: 'Sun direction' },
  opacity: { type: 'number', default: 0.9, min: 0.2, max: 1, step: 0.01, label: 'Opacity' },
};

export default function material(p, { time }) {
  return new THREE.ShaderMaterial({
    transparent: p.opacity < 1,
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uTime: time,
      uDeep: { value: new THREE.Color(p.deep) },
      uCrest: { value: new THREE.Color(p.crest) },
      uFoam: { value: new THREE.Color(p.foam) },
      uHeight: { value: p.height },
      uLength: { value: p.length },
      uSpeed: { value: p.speed },
      uSun: { value: new THREE.Vector3(...p.sun).normalize() },
      uOpacity: { value: p.opacity },
    },
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      uniform float uTime;
      uniform float uHeight;
      uniform float uLength;
      uniform float uSpeed;
      varying float vWave;
      varying vec3 vNormal;
      varying vec3 vToEye;

      // -1 to 1: three waves at angles to each other, so the pattern does not repeat in rows
      float wave(vec2 p) {
        float k = 6.28318 / uLength;
        float t = uTime * uSpeed;
        return sin(p.x * k + t * 1.3) * 0.5
          + sin((p.x * 0.6 + p.y * 0.8) * k * 1.7 - t * 1.1) * 0.3
          + sin((p.y - p.x * 0.3) * k * 2.9 + t * 2.1) * 0.2;
      }

      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        float h = wave(world.xz);
        float e = 0.25;
        float dx = (wave(world.xz + vec2(e, 0.0)) - h) * uHeight / e;
        float dz = (wave(world.xz + vec2(0.0, e)) - h) * uHeight / e;
        world.y += h * uHeight;
        vWave = h;
        vNormal = normalize(vec3(-dx, 1.0, -dz));
        vToEye = cameraPosition - world.xyz;
        vec4 mvPosition = viewMatrix * world;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform vec3 uDeep;
      uniform vec3 uCrest;
      uniform vec3 uFoam;
      uniform vec3 uSun;
      uniform float uOpacity;
      varying float vWave;
      varying vec3 vNormal;
      varying vec3 vToEye;

      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(vToEye);
        vec3 c = mix(uDeep, uCrest, smoothstep(-0.6, 0.9, vWave));
        // the water looks lighter at a glancing angle, as it reflects the sky
        float fresnel = pow(1.0 - max(dot(n, v), 0.0), 4.0);
        c = mix(c, uCrest * 1.3, fresnel * 0.45);
        c += vec3(1.0, 0.95, 0.85) * pow(max(dot(reflect(-uSun, n), v), 0.0), 80.0) * 0.9;
        c = mix(c, uFoam, smoothstep(0.7, 0.95, vWave) * 0.55);
        gl_FragColor = vec4(c, uOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}
