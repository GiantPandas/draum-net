export const shader = { format: 1, kind: 'screen', name: 'Vignette' };
export const params = {
  strength: { type: 'number', default: 0.85, min: 0, max: 1 },
  radius: { type: 'number', default: 0.7, min: 0.1, max: 2 },
};

export default function pass(p) {
  return {
    uniforms: { tDiffuse: { value: null }, uStrength: { value: p.strength }, uRadius: { value: p.radius } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform float uStrength;
      uniform float uRadius;
      varying vec2 vUv;
      void main() {
        vec4 c = texture2D(tDiffuse, vUv);
        float d = length(vUv - 0.5) * 1.41421;
        c.rgb *= 1.0 - uStrength * smoothstep(uRadius * 0.5, uRadius * 1.2, d);
        gl_FragColor = c;
      }`,
  };
}
