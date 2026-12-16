export const shader = { format: 1, kind: 'screen', name: 'Scanlines' };
export const params = { strength: { type: 'number', default: 0.3, min: 0, max: 1 } };

export default function pass(p) {
  return {
    uniforms: { tDiffuse: { value: null }, uStrength: { value: p.strength } },
    fragmentShader: `uniform sampler2D tDiffuse;
uniform float uStrength;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(tDiffuse, vUv);
  c.rgb *= 1.0 - uStrength * step(0.5, fract(gl_FragCoord.y / 4.0));
  gl_FragColor = c;
}`,
  };
}
