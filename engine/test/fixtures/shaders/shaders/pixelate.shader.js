export const shader = { format: 1, kind: 'screen', name: 'Pixelate' };
export const params = { size: { type: 'int', default: 8, min: 1, max: 64 } };

// no vertexShader: the engine's gives vUv
export default function pass(p, { resolution }) {
  return {
    uniforms: { uResolution: resolution, uSize: { value: p.size } },
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform vec2 uResolution;
      uniform float uSize;
      varying vec2 vUv;
      void main() {
        vec2 cell = uSize / uResolution;
        gl_FragColor = texture2D(tDiffuse, (floor(vUv / cell) + 0.5) * cell);
      }`,
  };
}
