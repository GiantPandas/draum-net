// Extends the material it replaces with GLSL that does not compile (glowColour is never declared).
export const shader = { format: 1, kind: 'material', name: 'Bad glow' };

export default function material(p, { base }) {
  const m = base.clone();
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += glowColour;',
    );
  };
  return m;
}
