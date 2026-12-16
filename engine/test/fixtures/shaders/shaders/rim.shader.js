// Extends the material it replaces with GLSL kept in a constant of the module, outside onBeforeCompile.
export const shader = { format: 1, kind: 'material', name: 'Rim' };

const EMIT = `totalEmissiveRadiance += vec3(1.0, 0.0, 0.0);`;

export default function material(p, { base }) {
  const m = base.clone();
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n\t${EMIT}`);
  };
  return m;
}
