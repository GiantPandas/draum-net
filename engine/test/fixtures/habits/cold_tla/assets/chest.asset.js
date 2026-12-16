// A treasure chest: a hollow plank body with iron corners, straps, side handles and a lock plate, and a rounded
// (half-cylinder) lid that swings open on a hinge at its back edge. Optional gold pile inside.
// Wood UVs are in metres (one texture tile = TILE m), so planks keep their size whatever the width.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvasTexture } from 'skap/kit';

export const asset = {
  format: 1,
  type: 'prop',
  name: 'Treasure chest',
  tags: ['dungeon', 'loot', 'container', 'interactive'],
  budget: { triangles: 3000, materials: 3, texture: 1024 },
  lods: [0.5, 0.25],
};

export const params = {
  width: { type: 'number', default: 0.9, min: 0.5, max: 1.6, step: 0.05, label: 'Width (m)' },
  depth: { type: 'number', default: 0.55, min: 0.35, max: 0.9, step: 0.05, label: 'Depth (m)' },
  height: { type: 'number', default: 0.45, min: 0.25, max: 0.8, step: 0.05, label: 'Body height (m)' },
  wood: { type: 'color', default: '#8a5a2e', label: 'Wood' },
  metal: { type: 'color', default: '#4a4a52', label: 'Metal' },
  gold: { type: 'boolean', default: true, label: 'Gold inside' },
  openAngle: { type: 'number', default: 105, min: 30, max: 110, step: 1, label: 'Open angle (deg)' },
};

const TILE = 0.6; // metres of wood per texture tile: 4 planks of 15 cm
const WHITE = '#ffffff';
const DARK = '#0a0a0a';

/** A small seeded random, so the texture and the coins are the same on every build. */
function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Horizontal planks with gaps, wavy grain and a few knots; tiles seamlessly in u and v. */
function woodTexture(color) {
  const tex = canvasTexture(1024, (ctx, size) => {
    const rand = rng(11);
    const planks = 4;
    const ph = size / planks;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < planks; i++) {
      const top = i * ph;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, top, size, ph);
      ctx.clip();
      // Each plank a slightly different tone.
      const tone = (rand() - 0.5) * 0.3;
      ctx.fillStyle = tone < 0 ? `rgba(0,0,0,${-tone})` : `rgba(255,230,200,${tone * 0.5})`;
      ctx.fillRect(0, top, size, ph);
      // Grain: wavy lines along the plank, periodic across the tile width.
      for (let g = 0; g < 46; g++) {
        const y0 = top + rand() * ph;
        const k1 = 1 + Math.floor(rand() * 2);
        const k2 = 3 + Math.floor(rand() * 4);
        const a1 = rand() * ph * 0.07;
        const a2 = rand() * ph * 0.015;
        const p1 = rand() * Math.PI * 2;
        const p2 = rand() * Math.PI * 2;
        ctx.strokeStyle = `rgba(45,22,6,${0.06 + rand() * 0.16})`;
        ctx.lineWidth = 1 + rand() * 3;
        ctx.beginPath();
        for (let x = 0; x <= size; x += 8) {
          const y = y0 + a1 * Math.sin((2 * Math.PI * k1 * x) / size + p1) + a2 * Math.sin((2 * Math.PI * k2 * x) / size + p2);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      // Knots, wrapped across the tile edge.
      const knots = Math.floor(rand() * 2.2);
      for (let k = 0; k < knots; k++) {
        const kx = rand() * size;
        const ky = top + ph * (0.3 + rand() * 0.4);
        const rx = 14 + rand() * 14;
        const ry = rx * (0.4 + rand() * 0.2);
        for (const ox of [-size, 0, size]) {
          const grad = ctx.createRadialGradient(kx + ox, ky, 1, kx + ox, ky, rx);
          grad.addColorStop(0, 'rgba(35,16,4,0.85)');
          grad.addColorStop(1, 'rgba(35,16,4,0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.ellipse(kx + ox, ky, rx, ry, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = 'rgba(40,18,5,0.25)';
          ctx.lineWidth = 2;
          for (let ring = 1; ring <= 3; ring++) {
            ctx.beginPath();
            ctx.ellipse(kx + ox, ky, rx * (1 + ring * 0.55), ry * (1 + ring * 0.45), 0, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }
      // Darker toward the plank edges.
      const edge = ctx.createLinearGradient(0, top, 0, top + ph);
      edge.addColorStop(0, 'rgba(0,0,0,0.28)');
      edge.addColorStop(0.15, 'rgba(0,0,0,0)');
      edge.addColorStop(0.85, 'rgba(0,0,0,0)');
      edge.addColorStop(1, 'rgba(0,0,0,0.28)');
      ctx.fillStyle = edge;
      ctx.fillRect(0, top, size, ph);
      ctx.restore();
    }
    // The gaps between planks, centred on each boundary (the one at the tile edge is split over top and bottom).
    ctx.fillStyle = 'rgba(18,8,2,0.9)';
    for (let i = 0; i <= planks; i++) ctx.fillRect(0, i * ph - 4, size, 8);
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** A box placed at (x, y, z). */
function box(w, h, d, x, y, z) {
  return new THREE.BoxGeometry(w, h, d).translate(x, y, z);
}

/** Box-projected UVs in metres: each face takes the two axes it spans, unmirrored seen from outside, v up on walls. */
function boxUV(g) {
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const nx = n.getX(i);
    const ny = n.getY(i);
    const nz = n.getZ(i);
    const x = p.getX(i) / TILE;
    const y = p.getY(i) / TILE;
    const z = p.getZ(i) / TILE;
    if (Math.abs(nx) >= Math.abs(ny) && Math.abs(nx) >= Math.abs(nz)) uv.setXY(i, -Math.sign(nx) * z, y);
    else if (Math.abs(ny) >= Math.abs(nz)) uv.setXY(i, x, -Math.sign(ny) * z);
    else uv.setXY(i, Math.sign(nz) * x, y);
  }
  return g;
}

/** A vertex colour over the whole geometry (metal parts are white; the keyhole is dark). */
function paint(g, hex) {
  const c = new THREE.Color(hex);
  const a = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < a.length; i += 3) a.set([c.r, c.g, c.b], i);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

/** Merge pieces into one indexed geometry. */
function merge(geos) {
  return mergeVertices(mergeGeometries(geos.map((g) => (g.index ? g.toNonIndexed() : g))));
}

/** An untextured iron piece: no UVs, a vertex colour (white takes the metal colour as it is). */
function ironPiece(g, hex = WHITE) {
  g.deleteAttribute('uv');
  return paint(g, hex);
}

/** Iron pieces merged into one part. */
function iron(...geos) {
  return merge(geos.map((g) => ironPiece(g)));
}

/** A low rivet dome of radius r facing along dir. */
function dome(r, dir) {
  const g = new THREE.SphereGeometry(r, 6, 2, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.6, 1);
  return g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...dir)));
}

/** A half disc in the profile plane (shape x = depth z, shape y = height), centred at cz on the floor line. */
function halfDisc(cz, r) {
  const s = new THREE.Shape();
  s.moveTo(cz - r, 0);
  s.absarc(cz, 0, r, Math.PI, 0, true);
  return s;
}

/** A half ring (radii r0 < r1) in the same profile plane. */
function halfRing(cz, r0, r1) {
  const s = new THREE.Shape();
  s.moveTo(cz - r1, 0);
  s.absarc(cz, 0, r1, Math.PI, 0, true);
  s.absarc(cz, 0, r0, 0, Math.PI, false);
  return s;
}

/** Extrude a profile along x from x0 to x1 (shape x → z, shape y → y). Flat-shaded: every face its own normal. */
function extrudeX(shape, x0, x1) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: x1 - x0, bevelEnabled: false, curveSegments: 6 });
  g.rotateY(-Math.PI / 2);
  g.translate(x1, 0, 0);
  return g;
}

/** Lid UVs in metres: end boards planar, the curved skin unrolled around the axis (planks run along x). */
function lidUV(g, cz, R) {
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1);
    c.fromBufferAttribute(p, i + 2);
    const n = c.clone().sub(b).cross(a.clone().sub(b)).normalize();
    const rim = Math.abs(n.y) > 0.9 && Math.max(a.y, b.y, c.y) < 1e-4;
    for (let k = 0; k < 3; k++) {
      const x = p.getX(i + k);
      const y = p.getY(i + k);
      const z = p.getZ(i + k);
      if (Math.abs(n.x) > 0.9) uv.setXY(i + k, (-Math.sign(n.x) * z) / TILE, y / TILE);
      else if (rim) uv.setXY(i + k, x / TILE, z / TILE);
      else uv.setXY(i + k, x / TILE, (R * Math.atan2(Math.abs(y), z - cz)) / TILE);
    }
  }
  return g;
}

export default function build({ width: W, depth: D, height: H, wood, metal, gold }) {
  const T = 0.03; // wall, floor and lid end-board thickness
  const TL = 0.022; // lid skin thickness
  const R = D / 2; // the lid is a half cylinder over the full depth
  const HZ = 0.008; // the hinge axis sits behind the back face, outside the iron, so the lid never dips into the body
  const SW = 0.05; // strap width
  const strapX = W * 0.3;
  const sides = [
    [-1, 'left'],
    [1, 'right'],
  ];

  const woodMat = new THREE.MeshStandardMaterial({ name: 'wood', map: woodTexture(wood), roughness: 0.85 });
  const metalMat = new THREE.MeshStandardMaterial({ name: 'iron', color: metal, metalness: 0.75, roughness: 0.45, vertexColors: true });
  const goldMat = new THREE.MeshStandardMaterial({ name: 'gold', color: '#f0b43c', metalness: 0.9, roughness: 0.3 });

  const root = new THREE.Group();
  root.name = 'chest';
  const add = (parent, name, geometry, material) => {
    const m = new THREE.Mesh(geometry, material);
    m.name = name;
    parent.add(m);
    return m;
  };

  // The body: a hollow box of planks (floor and four walls).
  add(
    root,
    'body',
    merge(
      [
        box(W, T, D, 0, T / 2, 0),
        box(W, H - T, T, 0, (H + T) / 2, D / 2 - T / 2),
        box(W, H - T, T, 0, (H + T) / 2, -D / 2 + T / 2),
        box(T, H - T, D - 2 * T, -W / 2 + T / 2, (H + T) / 2, 0),
        box(T, H - T, D - 2 * T, W / 2 - T / 2, (H + T) / 2, 0),
      ].map(boxUV),
    ),
    woodMat,
  );

  // A band of iron around the foot.
  const BB = 0.05;
  const bt = 0.004;
  add(
    root,
    'base-band',
    iron(
      box(W + 2 * bt, BB, bt, 0, BB / 2, D / 2 + bt / 2),
      box(W + 2 * bt, BB, bt, 0, BB / 2, -D / 2 - bt / 2),
      box(bt, BB, D, -W / 2 - bt / 2, BB / 2, 0),
      box(bt, BB, D, W / 2 + bt / 2, BB / 2, 0),
    ),
    metalMat,
  );

  // L-shaped corner irons on the four upright edges, two rivets on each leaf.
  const CW = 0.06;
  const ct = 0.008;
  for (const [sx, sz, name] of [
    [-1, 1, 'front-left'],
    [1, 1, 'front-right'],
    [-1, -1, 'back-left'],
    [1, -1, 'back-right'],
  ]) {
    const rivetsY = [H * 0.25, H * 0.75];
    add(
      root,
      `corner-${name}`,
      iron(
        box(CW + ct, H, ct, sx * (W / 2 - CW / 2 + ct / 2), H / 2, sz * (D / 2 + ct / 2)),
        box(ct, H, CW, sx * (W / 2 + ct / 2), H / 2, sz * (D / 2 - CW / 2)),
        ...rivetsY.map((y) => dome(0.007, [0, 0, sz]).translate(sx * (W / 2 - CW / 2), y, sz * (D / 2 + ct))),
        ...rivetsY.map((y) => dome(0.007, [sx, 0, 0]).translate(sx * (W / 2 + ct), y, sz * (D / 2 - CW / 2))),
      ),
      metalMat,
    );
  }

  // Two straps down the front and back; the lid bands continue them over the top.
  const st = 0.006;
  for (const [sx, side] of sides) {
    const x = sx * strapX;
    add(
      root,
      `strap-${side}`,
      iron(
        box(SW, H, st, x, H / 2, D / 2 + st / 2),
        box(SW, H, st, x, H / 2, -D / 2 - st / 2),
        dome(0.007, [0, 0, 1]).translate(x, H * 0.3, D / 2 + st),
        dome(0.007, [0, 0, 1]).translate(x, H * 0.7, D / 2 + st),
      ),
      metalMat,
    );
    // Hinge knuckle on the lid's axis, at the top of the back strap.
    add(root, `hinge-${side}`, iron(new THREE.CylinderGeometry(0.011, 0.011, 0.07, 8).rotateZ(Math.PI / 2).translate(x, H, -D / 2 - HZ)), metalMat);
    // Side handle: a ring hanging from a staple on a mount plate.
    const hx = sx * (W / 2);
    const hy = H * 0.68;
    add(
      root,
      `handle-${side}`,
      iron(
        box(0.006, 0.05, 0.07, hx + sx * 0.003, hy, 0),
        box(0.014, 0.014, 0.016, hx + sx * 0.01, hy, 0),
        new THREE.TorusGeometry(0.045, 0.0065, 6, 14).rotateY(Math.PI / 2).translate(hx + sx * 0.015, hy - 0.045, 0),
      ),
      metalMat,
    );
  }

  // Lock plate on the front, under the seam, with a dark keyhole.
  const LW = 0.12;
  const LH = 0.13;
  const lt = 0.012;
  const ly = H - 0.005 - LH / 2;
  add(
    root,
    'lock-plate',
    merge([
      ironPiece(box(LW, LH, lt, 0, ly, D / 2 + lt / 2)),
      ...[
        [-1, 1],
        [1, 1],
        [-1, -1],
        [1, -1],
      ].map(([a, b]) => ironPiece(dome(0.006, [0, 0, 1]).translate(a * (LW / 2 - 0.016), ly + b * (LH / 2 - 0.016), D / 2 + lt))),
      ironPiece(new THREE.CylinderGeometry(0.01, 0.01, 0.002, 10).rotateX(Math.PI / 2).translate(0, ly - 0.012, D / 2 + lt + 0.0005), DARK),
      ironPiece(box(0.007, 0.024, 0.002, 0, ly - 0.024, D / 2 + lt + 0.0005), DARK),
    ]),
    metalMat,
  );

  // The lid turns about its back edge: everything on it lives in the hinge group.
  const hinge = new THREE.Group();
  hinge.name = 'lid-hinge';
  hinge.position.set(0, H, -D / 2 - HZ);
  root.add(hinge);
  const cz = HZ + R; // the lid's axis, in hinge space
  add(
    hinge,
    'lid',
    // Smooth round the curve, sharp at the edges.
    mergeVertices(
      toCreasedNormals(
        lidUV(
          mergeGeometries([
            extrudeX(halfRing(cz, R - TL, R), -W / 2 + T, W / 2 - T),
            extrudeX(halfDisc(cz, R), -W / 2, -W / 2 + T),
            extrudeX(halfDisc(cz, R), W / 2 - T, W / 2),
          ]),
          cz,
          R,
        ),
        0.5,
      ),
    ),
    woodMat,
  );
  // Lid bands stay flat-shaded (forged segments): their hard edges keep LODs from sinking them into the lid.
  for (const [sx, side] of sides) {
    const x = sx * strapX;
    add(hinge, `lid-band-${side}`, iron(extrudeX(halfRing(cz, R - 0.004, R + 0.006), x - SW / 2, x + SW / 2)), metalMat);
  }
  // The hasp hangs from the lid front over the top of the lock plate.
  const front = HZ + D;
  add(
    hinge,
    'hasp',
    iron(
      box(0.05, 0.033, lt + 0.005, 0, 0.0185, front - 0.004 + (lt + 0.005) / 2),
      box(0.05, 0.095, 0.008, 0, -0.0125, front + lt + 0.005),
      dome(0.006, [0, 0, 1]).translate(0, -0.035, front + lt + 0.009),
    ),
    metalMat,
  );

  // Gold: a heaped pile filling the body, with loose coins on top.
  if (gold) {
    const iw = W - 2 * T;
    const id = D - 2 * T;
    const pileY = (x, z) => {
      const a = Math.max(0, 1 - ((2 * x) / iw) ** 2);
      const b = Math.max(0, 1 - ((2 * z) / id) ** 2);
      return H - 0.07 + 0.11 * (a * b) ** 0.6 + 0.006 * Math.sin(x * 53) * Math.sin(z * 47);
    };
    // Faceted in the geometry itself (flat normals), not by a material flag, so the GLB looks the same in an engine.
    const grid = new THREE.PlaneGeometry(iw, id, 10, 6).rotateX(-Math.PI / 2);
    const gp = grid.attributes.position;
    const jitter = rng(9);
    for (let i = 0; i < gp.count; i++) {
      // Inner points shift a little so the facets do not line up; the edge stays against the walls.
      const inside = Math.abs(gp.getX(i)) < iw / 2 - 1e-6 && Math.abs(gp.getZ(i)) < id / 2 - 1e-6;
      const x = gp.getX(i) + (inside ? (jitter() - 0.5) * (iw / 10) * 0.6 : 0);
      const z = gp.getZ(i) + (inside ? (jitter() - 0.5) * (id / 6) * 0.6 : 0);
      gp.setXYZ(i, x, pileY(x, z), z);
    }
    grid.deleteAttribute('uv');
    const pile = grid.toNonIndexed();
    pile.computeVertexNormals();
    add(root, 'gold-pile', mergeVertices(pile), goldMat);
    const rand = rng(5);
    const coins = [];
    for (let i = 0; i < 18; i++) {
      const x = (rand() - 0.5) * iw * 0.85;
      const z = (rand() - 0.5) * id * 0.8;
      coins.push(
        new THREE.CylinderGeometry(0.018, 0.018, 0.004, 8)
          .rotateX((rand() - 0.5) * 0.9)
          .rotateZ((rand() - 0.5) * 0.9)
          .translate(x, pileY(x, z) + 0.004, z)
          .deleteAttribute('uv'),
      );
    }
    add(root, 'coins', merge(coins), goldMat);
  }
  return root;
}

const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);

export const clips = {
  open: {
    duration: 1.2,
    animate(root, t, { openAngle }) {
      const k = Math.min(t / 1.2, 1);
      root.getObjectByName('lid-hinge').rotation.x = -THREE.MathUtils.degToRad(openAngle) * ease(k);
    },
  },
};
