// Bloom — a cheap single-pass post-process glow over the whole frame. Bright pixels (above
// `threshold`) bleed into their neighbours and add back onto the scene, so tracers, explosions,
// muzzle flashes and emissive materials pop instead of reading flat. This is the "juice" knob the
// rounds3d wishlist asked for; it ships as a screen shader, not engine surgery.
//
// How it works: one draw over the frame. Each output pixel takes `taps` samples on a golden-angle
// spiral around itself, keeps the bright part of each (a soft luminance knee), averages them into a
// blur, and adds `intensity` × that blur to the centre pixel. A golden-angle spiral spreads the
// samples evenly for any tap count, so 8 taps still cover the radius without ring artefacts.
//
// Honest limits (why it is single-pass): the frame it reads (`tDiffuse`) is already tone-mapped and
// sRGB — the engine's EffectStack draws the scene display-referred — so the threshold works on
// display values and the additive result can clip on very bright areas (dial `intensity` down). A
// true multi-mip UnrealBloom (separable blur down a chain, composite up) would need the engine to
// ping-pong render targets and expose the scene texture to later passes; that is an engine change,
// not a shader. For party-game juice this single pass is the right trade: one extra draw call, no
// engine edit, and every dial below is a live uniform.
//
// Mount it as a scene node (the `bloom` feature wraps this): `node(Bloom, { order: 10, params: {
// intensity: 0.7 } })`. The engine loads this file before the game starts because the node declares
// it; a broken GLSL draws the engine's placeholder, never a crash.

export const shader = { format: 1, kind: 'screen', name: 'Bloom', tags: ['post', 'juice'] };
export const params = {
  threshold: { type: 'number', default: 0.72, min: 0, max: 1, step: 0.02, label: 'Threshold' },
  intensity: { type: 'number', default: 0.7, min: 0, max: 2, step: 0.05, label: 'Intensity' },
  radius: { type: 'number', default: 1.3, min: 0.2, max: 4, step: 0.1, label: 'Blur radius' },
  taps: { type: 'int', default: 16, min: 4, max: 32, step: 1, label: 'Sample count' },
};

// No vertexShader: the engine's default supplies `vUv` (and the standard three uniforms).
// `taps` is baked into the GLSL as a literal because GLSL ES 1.0 needs a constant loop bound; the
// engine rebuilds the pass (and recompiles) whenever params change, so the dial is live.
export default function pass(p, { resolution }) {
  const taps = Math.max(4, Math.min(32, Math.round(p.taps ?? 16)));
  return {
    uniforms: {
      uResolution: resolution,
      uThreshold: { value: p.threshold },
      uIntensity: { value: p.intensity },
      uRadius: { value: p.radius },
    },
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform vec2 uResolution;
      uniform float uThreshold;
      uniform float uIntensity;
      uniform float uRadius;
      varying vec2 vUv;

      // Keep only the bright core of a colour: a soft luminance knee above the threshold.
      vec3 bright(vec3 c) {
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        return c * smoothstep(uThreshold, uThreshold + 0.25, l);
      }

      void main() {
        vec4 base = texture2D(tDiffuse, vUv);
        vec2 texel = (uRadius * 2.0) / uResolution;
        vec3 bloom = vec3(0.0);
        const int TAPS = ${taps};
        const float GOLDEN = 2.39996323; // golden angle, radians — even spiral coverage
        for (int i = 0; i < TAPS; i++) {
          float fi = float(i);
          float r = sqrt((fi + 0.5) / float(TAPS)); // bias samples outward, centre-weighted enough
          float a = fi * GOLDEN;
          vec2 off = vec2(cos(a), sin(a)) * r * texel;
          bloom += bright(texture2D(tDiffuse, vUv + off).rgb);
        }
        bloom /= float(TAPS);
        gl_FragColor = vec4(base.rgb + bloom * uIntensity, base.a);
      }`,
  };
}