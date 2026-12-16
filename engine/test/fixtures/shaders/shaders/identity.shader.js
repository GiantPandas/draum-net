// The frame as it is: a frame through it must look like one without effects.
export const shader = { format: 1, kind: 'screen', name: 'Identity' };

export default function pass() {
  return {
    uniforms: { tDiffuse: { value: null } },
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      varying vec2 vUv;
      void main() { gl_FragColor = texture2D(tDiffuse, vUv); }`,
  };
}
