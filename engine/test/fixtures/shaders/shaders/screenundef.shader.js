// A pass whose tint uniform has no value (p.tnt for p.tint): three throws when it draws it.
export const shader = { format: 1, kind: 'screen', name: 'Screen no value' };
export const params = { tint: '#ffcc88' };

export default function pass(p) {
  return {
    uniforms: { tDiffuse: { value: null }, uTint: { value: p.tnt } },
    fragmentShader: `uniform sampler2D tDiffuse;
uniform vec3 uTint;
varying vec2 vUv;
void main() { gl_FragColor = texture2D(tDiffuse, vUv) * vec4(uTint, 1.0); }`,
  };
}
