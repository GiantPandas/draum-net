// Texture params and ctx.texture: the param's image as the map, a fixed one from the game folder blended over it.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Textured' };
export const params = {
  map: { type: 'texture', default: 'textures/checker.png' },
  tint: '#ffffff',
  grid: false,
};

export default function material(p, { texture }) {
  const overlay = p.grid ? texture('textures/grid.png') : null;
  if (overlay) {
    overlay.magFilter = THREE.NearestFilter;
    overlay.wrapS = overlay.wrapT = THREE.RepeatWrapping;
    overlay.repeat.set(4, 4);
  }
  return new THREE.MeshBasicMaterial({ map: p.map, color: p.tint, alphaMap: overlay, transparent: !!overlay });
}
