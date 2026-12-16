// A collectible gold coin standing on its edge: a lathed disc with a raised milled rim, a recessed field and a
// raised five-pointed star on both faces. The faces look along ±Z, so the coin faces +Z; it stands on y = 0.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

export const asset = {
  format: 1,
  type: 'prop',
  name: 'Gold coin',
  tags: ['collectible', 'pickup', 'treasure', 'platformer'],
  budget: { triangles: 1500, materials: 1 },
};

export const params = {
  diameter: { type: 'number', default: 0.6, min: 0.2, max: 1.2, step: 0.05, label: 'Diameter (m)' },
  thickness: { type: 'number', default: 0.09, min: 0.03, max: 0.2, step: 0.01, label: 'Thickness (m)' },
  color: { type: 'color', default: '#f6c445', label: 'Gold' },
  notches: { type: 'int', default: 36, min: 0, max: 72, step: 1, label: 'Rim notches' },
};

/** A five-pointed star outline of outer radius r. */
function star(r) {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    const k = i % 2 === 0 ? r : r * 0.45;
    if (i === 0) s.moveTo(Math.cos(a) * k, Math.sin(a) * k);
    else s.lineTo(Math.cos(a) * k, Math.sin(a) * k);
  }
  s.closePath();
  return s;
}

export default function build({ diameter, thickness, color, notches }) {
  const R = diameter / 2;
  const T = thickness / 2; // half thickness at the rim
  const F = T * 0.55; // half thickness of the recessed field
  const RIM = R * 0.16; // rim width

  const gold = new THREE.MeshStandardMaterial({ name: 'gold', color, metalness: 0.85, roughness: 0.28, emissive: color, emissiveIntensity: 0.12 });

  // Profile in (radius, z) for a lathe about Y; the result turns so the lathe axis is Z (the faces look along ±Z).
  const prof = [
    [0, F],
    [R - RIM, F],
    [R - RIM * 0.8, T],
    [R - RIM * 0.2, T],
    [R, T * 0.6],
    [R, -T * 0.6],
    [R - RIM * 0.2, -T],
    [R - RIM * 0.8, -T],
    [R - RIM, -F],
    [0, -F],
  ]
    .reverse() // from the back face to the front: the lathe then winds its faces outward
    .map(([r, z]) => new THREE.Vector2(r, z));
  const disc = new THREE.LatheGeometry(prof, 40).rotateX(Math.PI / 2);

  // Milled notches round the edge: thin boxes standing proud of the rim.
  const parts = [disc];
  for (let i = 0; i < notches; i++) {
    const a = (i / notches) * Math.PI * 2;
    parts.push(
      new THREE.BoxGeometry(R * 0.03, R * 0.03, T * 1.1)
        .translate(0, R, 0)
        .rotateZ(a),
    );
  }

  // The star, raised on both faces.
  const starDepth = (T - F) * 0.9;
  const starGeo = new THREE.ExtrudeGeometry(star(R * 0.55), {
    depth: starDepth,
    bevelEnabled: true,
    bevelThickness: starDepth * 0.4,
    bevelSize: R * 0.02,
    bevelSegments: 1,
  });
  parts.push(starGeo.clone().translate(0, 0, F));
  parts.push(starGeo.clone().rotateY(Math.PI).translate(0, 0, -F));

  const geo = mergeVertices(mergeGeometries(parts.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    n.deleteAttribute('uv');
    return n;
  })));
  // Faceted on purpose (a stamped, low-poly look) and baked into the normals so an engine shows it too.
  const faceted = geo.toNonIndexed();
  faceted.computeVertexNormals();

  faceted.computeBoundingBox();
  const coin = new THREE.Mesh(faceted, gold);
  coin.name = 'coin';
  coin.position.y = -faceted.boundingBox.min.y; // stands on its edge (the notches included) on y = 0
  coin.userData.restY = coin.position.y;

  const root = new THREE.Group();
  root.name = 'coin-root';
  root.add(coin);
  return root;
}

export const clips = {
  // A full turn about the vertical axis with a little bob; a game can also turn the node itself.
  spin: {
    duration: 1.6,
    loop: true,
    animate(root, t) {
      const coin = root.getObjectByName('coin');
      coin.rotation.y = (t / 1.6) * Math.PI * 2;
      coin.position.y = coin.userData.restY + 0.04 * (1 - Math.cos((t / 1.6) * Math.PI * 2)); // up and back down
    },
  },
};
