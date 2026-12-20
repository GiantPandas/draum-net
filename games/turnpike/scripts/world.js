// js/world.js — The neon turnpike environment (winding road, curves, arches)
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export const ROAD_W = 16;
export const LANES = [-6, -2, 2, 6];

const NEON = {
  magenta: 0xff2bd6,
  cyan: 0x00e5ff,
  gold: 0xffc400,
  red: 0xff3355,
  orange: 0xff7a1a,
};

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/* Lateral offset of the road centerline at distance z.
   Straight at the start and at the Hardee's approach, winding in between. */
export function roadCurveX(z, destZ) {
  const rampIn = smoothstep(150, 500, z);
  const rampOut = 1 - smoothstep(destZ - 500, destZ - 120, z);
  const a = rampIn * rampOut;
  return a * (
    14 * Math.sin(z / 160) +
    8 * Math.sin(z / 61 + 1.3) +
    5 * Math.sin(z / 340 + 0.7)
  );
}

/* ---------- text texture helper (neon signs) ---------- */
export function makeTextTexture({
  text, sub = "", w = 1024, h = 256,
  fg = "#00e5ff", glow = "#00e5ff", bg = "#0a0618",
  font = '900 110px "Arial Black", Arial, sans-serif',
  subFont = '700 54px Arial, sans-serif',
}) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d");
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = glow;
  g.lineWidth = 10;
  g.shadowColor = glow;
  g.shadowBlur = 26;
  g.strokeRect(16, 16, w - 32, h - 32);
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.shadowBlur = 34;
  g.shadowColor = glow;
  g.fillStyle = fg;
  g.font = font;
  g.fillText(text, w / 2, sub ? h * 0.36 : h / 2);
  if (sub) {
    g.font = subFont;
    g.fillStyle = "#ffd9a0";
    g.shadowColor = "#ff9a3c";
    g.fillText(sub, w / 2, h * 0.75);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const signMat = (tex) =>
  new THREE.MeshBasicMaterial({
    map: tex, toneMapped: false, side: THREE.DoubleSide,
    color: new THREE.Color(1.5, 1.5, 1.5), // push neon past the bloom threshold
  });

/* Checkered finish-line strip */
function makeCheckerTexture() {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 64;
  const g = c.getContext("2d");
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 2; j++) {
      g.fillStyle = (i + j) % 2 ? "#140420" : "#f4f0ff";
      g.fillRect(i * 32, j * 32, 32, 32);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ---------- palm geometry (merged, instanced) ---------- */
function buildPalmGeometry() {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.13, 0.26, 6, 6);
  trunk.translate(0, 3, 0);
  parts.push(trunk);
  for (let i = 0; i < 7; i++) {
    const frond = new THREE.ConeGeometry(0.5, 3.4, 4);
    frond.scale(1, 1, 0.22);
    frond.translate(0, 1.7, 0);
    const m = new THREE.Matrix4();
    const tilt = new THREE.Matrix4().makeRotationX(-1.22 - (i % 2) * 0.16);
    const yaw = new THREE.Matrix4().makeRotationY((i / 7) * Math.PI * 2);
    const lift = new THREE.Matrix4().makeTranslation(0, 5.9, 0);
    m.copy(lift).multiply(yaw).multiply(tilt);
    frond.applyMatrix4(m);
    parts.push(frond);
  }
  return mergeGeometries(parts);
}

/* Lit-window facade for the distant Cleveland skyline */
function makeCityTexture() {
  const c = document.createElement("canvas");
  c.width = 128; c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = "#0c0916";
  g.fillRect(0, 0, 128, 256);
  for (let y = 8; y < 248; y += 12) {
    for (let x = 6; x < 120; x += 10) {
      const r = Math.random();
      g.fillStyle = r < 0.26 ? "#ffb45e"
        : r < 0.38 ? "#66d9ff"
        : r < 0.5 ? "#241a3a"
        : "#151024";
      g.fillRect(x, y, 6, 7);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class World {
  constructor(scene, destZ) {
    this.scene = scene;
    this.destZ = destZ;
    this.time = 0;
    this.group = new THREE.Group();
    scene.add(this.group);

    // Group that follows the camera (sky, sun, stars, mountains)
    this.follow = new THREE.Group();
    scene.add(this.follow);

    // Road curvature accessors (used by traffic / pickups / main)
    this.curveX = (z) => roadCurveX(z, destZ);
    this.curveTheta = (z) =>
      Math.atan((roadCurveX(z + 2, destZ) - roadCurveX(z - 2, destZ)) / 4);

    this._buildSky();
    this._buildWindfarm();
    this._buildCity();
    this._buildGround();
    this._buildRoad();
    this._buildRoadside();
    this._buildArches();
    this._buildGantries();
    this._buildBillboards();
    this._buildHardees();
    this._buildFinish();
  }

  /* ================= the finish line ================= */

  _buildFinish() {
    const fz = this.destZ;
    const g = new THREE.Group();

    // Checkered strip across the road
    const strip = new THREE.Mesh(
      new THREE.PlaneGeometry(ROAD_W + 2, 4),
      new THREE.MeshBasicMaterial({ map: makeCheckerTexture(), toneMapped: false })
    );
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(0, 0.02, fz);
    g.add(strip);

    // Neon pylons
    const pylonMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.4, 0.25, 1.2), toneMapped: false,
    });
    this._finishPylons = [];
    for (const x of [-(ROAD_W / 2 + 1), ROAD_W / 2 + 1]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, 9, 10), pylonMat);
      p.position.set(x, 4.5, fz);
      g.add(p);
      this._finishPylons.push(p);
    }

    // Overhead banner facing the driver
    const bannerTex = makeTextTexture({
      text: "THE FINISH",
      sub: "HARDEE'S — BETWEEN HERE & CLEVELAND",
      fg: "#ffc400", glow: "#ff2bd6",
      font: '900 120px "Arial Black", Arial, sans-serif',
    });
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_W + 2, 3.4), signMat(bannerTex));
    banner.position.set(0, 8.6, fz);
    banner.rotation.y = Math.PI;
    g.add(banner);

    // Sky pillars of light
    this._finishPillars = [];
    for (const x of [-(ROAD_W / 2 + 1), ROAD_W / 2 + 1]) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(0.2, 1.3, 1.4), toneMapped: false,
        transparent: true, opacity: 0.8,
      });
      const pl = new THREE.Mesh(new THREE.BoxGeometry(0.5, 40, 0.5), mat);
      pl.position.set(x, 20, fz);
      g.add(pl);
      this._finishPillars.push(mat);
    }

    g.visible = false;
    this.group.add(g);
    this.finishGate = g;
    this._flashT = 0;

    // Confetti pool for the crossing burst
    this.confetti = [];
    for (let i = 0; i < 48; i++) {
      const m = new THREE.SpriteMaterial({
        color: 0xffffff, transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const s = new THREE.Sprite(m);
      s.visible = false;
      this.scene.add(s);
      this.confetti.push({ sprite: s, vx: 0, vy: 0, vz: 0, life: 0 });
    }
  }

  finishFlash() {
    this._flashT = 1.4;
  }

  confettiBurst(x, z) {
    const cols = [0xff2bd6, 0x00e5ff, 0xffc400, 0x7dffce, 0xff3355];
    for (const p of this.confetti) {
      p.life = 1.2 + Math.random() * 0.9;
      p.sprite.visible = true;
      p.sprite.material.color.setHex(cols[(Math.random() * cols.length) | 0]);
      p.sprite.material.opacity = 1;
      p.sprite.position.set(
        x + (Math.random() - 0.5) * 4,
        1 + Math.random() * 4,
        z + (Math.random() - 0.5) * 4
      );
      p.vx = (Math.random() - 0.5) * 9;
      p.vy = 5 + Math.random() * 8;
      p.vz = (Math.random() - 0.5) * 7;
      p.sprite.scale.setScalar(0.22 + Math.random() * 0.3);
    }
  }

  /* ================= sky / sun / stars / mountains ================= */

  _buildSky() {
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(2200, 24, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {},
        vertexShader: `
          varying vec3 vPos;
          void main() {
            vPos = position;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          varying vec3 vPos;
          void main() {
            float h = normalize(vPos).y;
            vec3 top = vec3(0.015, 0.0, 0.05);
            vec3 mid = vec3(0.14, 0.02, 0.26);
            vec3 hor = vec3(0.42, 0.07, 0.33);
            vec3 col = mix(hor, mid, smoothstep(0.0, 0.16, h));
            col = mix(col, top, smoothstep(0.14, 0.55, h));
            col = mix(vec3(0.012, 0.0, 0.03), col, smoothstep(-0.12, 0.01, h));
            gl_FragColor = vec4(col, 1.0);
          }`,
      })
    );
    this.follow.add(sky);

    // Retro striped sun
    const sun = new THREE.Mesh(
      new THREE.PlaneGeometry(340, 340),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        fog: false,
        side: THREE.DoubleSide,
        uniforms: {},
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          varying vec2 vUv;
          void main() {
            vec2 p = vUv * 2.0 - 1.0;
            float d = length(p);
            float circle = smoothstep(1.0, 0.965, d);
            if (circle <= 0.001) discard;
            vec3 col = mix(vec3(1.0, 0.13, 0.45), vec3(1.0, 0.78, 0.16), smoothstep(-0.85, 0.85, vUv.y));
            float lower = smoothstep(0.55, 0.02, vUv.y);
            float band = fract(vUv.y * 16.0);
            float gap = lower * 0.42;
            float keep = mix(1.0, smoothstep(gap, gap + 0.09, band), lower);
            float a = circle * keep;
            gl_FragColor = vec4(col * 1.1, a);
          }`,
      })
    );
    sun.position.set(0, 78, 1350);
    this.follow.add(sun);

    // Stars
    const starGeo = new THREE.BufferGeometry();
    const N = 900;
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 0.95);
      const r = 2000;
      pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = Math.abs(r * Math.cos(phi)) + 20;
      pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    starGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const stars = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({
        color: 0xffffff, size: 2, sizeAttenuation: false,
        transparent: true, opacity: 0.8, depthWrite: false, fog: false,
      })
    );
    this.follow.add(stars);

    // Distant mountain silhouettes — wide span so curves don't slide them off
    const mtnMat = new THREE.MeshBasicMaterial({ color: 0x140a26, fog: false });
    const wireMat = new THREE.MeshBasicMaterial({ color: 0x3a1160, wireframe: true, fog: false });
    const defs = [
      [-1500, 1350, 520, 230],
      [-900, 1280, 420, 190],
      [-350, 1320, 340, 150],
      [350, 1280, 380, 170],
      [900, 1350, 460, 210],
      [1500, 1400, 560, 250],
    ];
    const wireOn = new Set([2, 3]);
    defs.forEach(([x, z, r, hgt], i) => {
      const rot = Math.random() * Math.PI;
      // solid body so every pyramid reads filled
      const m = new THREE.Mesh(new THREE.ConeGeometry(r, hgt, 5), mtnMat);
      m.position.set(x, hgt * 0.32, z);
      m.rotation.y = rot;
      this.follow.add(m);
      if (wireOn.has(i)) {
        // synthwave wireframe accent over the solid body
        const w = new THREE.Mesh(new THREE.ConeGeometry(r * 1.003, hgt * 1.003, 5), wireMat);
        w.position.copy(m.position);
        w.rotation.y = rot;
        this.follow.add(w);
      }
    });
  }

  /* ================= distant wind farm ================= */

  _buildWindfarm() {
    this.turbines = [];
    const towerMat = new THREE.MeshBasicMaterial({ color: 0x1a1130, fog: false });
    const bladeMat = new THREE.MeshBasicMaterial({ color: 0x241636, fog: false });
    const lightMat = new THREE.MeshBasicMaterial({ color: 0xff3355, fog: false });

    const defs = [
      [-1150, 1080, 92], [-820, 1010, 80], [-520, 1090, 100],
      [-220, 1110, 105], [80, 1040, 86], [380, 1090, 96],
      [700, 1010, 78], [1000, 1080, 90], [1300, 1120, 102],
      [-1400, 1120, 98],
    ];
    for (const [x, z, h] of defs) {
      const g = new THREE.Group();

      const tower = new THREE.Mesh(
        new THREE.CylinderGeometry(h * 0.012, h * 0.028, h, 6), towerMat);
      tower.position.y = h / 2;
      g.add(tower);

      const nacelle = new THREE.Mesh(
        new THREE.BoxGeometry(h * 0.05, h * 0.04, h * 0.09), towerMat);
      nacelle.position.y = h;
      g.add(nacelle);

      // blinking aircraft-warning light
      const light = new THREE.Mesh(
        new THREE.SphereGeometry(h * 0.014, 6, 5), lightMat);
      light.position.set(0, h + h * 0.035, 0);
      g.add(light);

      // three-blade rotor facing the road
      const rotor = new THREE.Group();
      rotor.position.set(0, h, h * 0.05);
      for (let i = 0; i < 3; i++) {
        const arm = new THREE.Group();
        const blade = new THREE.Mesh(
          new THREE.BoxGeometry(h * 0.022, h * 0.42, h * 0.008), bladeMat);
        blade.position.y = h * 0.21;
        arm.add(blade);
        arm.rotation.z = (i / 3) * Math.PI * 2;
        rotor.add(arm);
      }
      g.add(rotor);

      g.position.set(x, 0, z);
      this.follow.add(g);
      this.turbines.push({
        rotor,
        light,
        speed: 0.12 + Math.random() * 0.14,
        phase: Math.random() * 6,
      });
    }
  }

  /* ================= Cleveland skyline in the distance ================= */

  _buildCity() {
    const mat = new THREE.MeshBasicMaterial({ map: makeCityTexture(), fog: false });
    const spireMat = new THREE.MeshBasicMaterial({ color: 0x1a1130, fog: false });
    this.city = new THREE.Group();
    let x = -1500;
    while (x < 1500) {
      const w = 40 + Math.random() * 70;
      const h = 60 + Math.random() * 180;
      const z = 1480 + Math.random() * 80;
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, 40), mat);
      b.position.set(x + w / 2, h / 2, z);
      this.city.add(b);
      if (Math.random() < 0.3) {
        const a = new THREE.Mesh(
          new THREE.CylinderGeometry(1.5, 2.5, h * 0.3, 4), spireMat);
        a.position.set(x + w / 2, h + h * 0.15, z);
        this.city.add(a);
      }
      x += w + 10 + Math.random() * 40;
    }
    this.follow.add(this.city);
  }

  /* ================= glowing grid ground ================= */

  _buildGround() {
    this.gridUniforms = { uCam: { value: new THREE.Vector3() } };
    const grid = new THREE.Mesh(
      new THREE.PlaneGeometry(3200, 3200),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        extensions: { derivatives: true },
        uniforms: this.gridUniforms,
        vertexShader: `
          varying vec3 vW;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vW = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }`,
        fragmentShader: `
          uniform vec3 uCam;
          varying vec3 vW;
          void main() {
            vec2 p = vW.xz;
            vec2 q = p / 6.0;
            vec2 f = abs(fract(q + 0.5) - 0.5);
            vec2 fw = fwidth(q);
            vec2 l = 1.0 - smoothstep(vec2(0.0), fw * 1.4, f);
            float line = max(l.x, l.y);
            float dist = length(p - uCam.xz);
            float fade = 1.0 - smoothstep(50.0, 260.0, dist);
            vec3 col = mix(vec3(0.95, 0.12, 0.8), vec3(0.0, 0.85, 1.0),
                           smoothstep(-260.0, 260.0, p.x));
            float a = line * fade * fade * 0.9;
            if (a < 0.01) discard;
            gl_FragColor = vec4(col * 1.0, a);
          }`,
      })
    );
    grid.rotation.x = -Math.PI / 2;
    grid.position.y = -0.06;
    this.grid = grid;
    this.scene.add(grid);
  }

  /* ================= winding road (ribbon geometry) ================= */

  _makeRibbon(offsets, y) {
    const rows = 160, seg = 8, cols = offsets.length;
    const pos = new Float32Array(rows * cols * 3);
    const idx = [];
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = r * cols + c, b = a + 1, d = a + cols, e = d + 1;
        idx.push(a, d, b, b, d, e);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setIndex(idx);
    return { geo, offsets, y, rows, seg, cols };
  }

  _updateRibbon(rb, truckZ) {
    const p = rb.geo.attributes.position.array;
    let k = 0;
    for (let r = 0; r < rb.rows; r++) {
      const z = truckZ - 120 + r * rb.seg;
      const cx = this.curveX(z);
      const th = this.curveTheta(z);
      const sx = Math.sin(th), cz = Math.cos(th);
      for (let c = 0; c < rb.cols; c++) {
        const off = rb.offsets[c];
        p[k++] = cx + cz * off;
        p[k++] = rb.y;
        p[k++] = z - sx * off;
      }
    }
    rb.geo.attributes.position.needsUpdate = true;
    rb.geo.computeVertexNormals();
  }

  _buildRoad() {
    // Asphalt ribbon follows the curve
    const asphaltRb = this._makeRibbon([-ROAD_W / 2 - 0.8, ROAD_W / 2 + 0.8], 0);
    const asphalt = new THREE.Mesh(
      asphaltRb.geo,
      new THREE.MeshStandardMaterial({ color: 0x0c0c16, roughness: 0.92, metalness: 0.1 })
    );
    asphalt.frustumCulled = false;
    this.group.add(asphalt);
    this._ribbons = [asphaltRb];

    // Glowing edge lines (thin ribbons)
    const edgeMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.4, 1.05, 0.1), toneMapped: false,
    });
    for (const off of [-ROAD_W / 2 - 0.5, ROAD_W / 2 + 0.5]) {
      const rb = this._makeRibbon([off - 0.16, off + 0.16], 0.03);
      const mesh = new THREE.Mesh(rb.geo, edgeMat);
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this._ribbons.push(rb);
    }

    // Lane dashes (instanced, curve-aware)
    const dashGeo = new THREE.BoxGeometry(0.18, 0.02, 3.4);
    const dashMat = new THREE.MeshBasicMaterial({ color: 0xdfe8ff, toneMapped: false });
    const perLine = 150;
    const dashCount = 3 * perLine;
    const dashes = new THREE.InstancedMesh(dashGeo, dashMat, dashCount);
    dashes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dashes = dashes;
    this.dashZ = new Float32Array(dashCount);
    this.dashLane = new Float32Array(dashCount);
    const dummy = new THREE.Object3D();
    let i = 0;
    for (const lx of [-4, 0, 4]) {
      for (let k = 0; k < perLine; k++) {
        this.dashLane[i] = lx;
        this.dashZ[i] = k * 7;
        i++;
      }
    }
    dashes.frustumCulled = false;
    this.group.add(dashes);
    this._dashDummy = dummy;
    this._dashPerLine = perLine;
    this._placeDashes(0);
  }

  _placeDashes(truckZ) {
    const dummy = this._dashDummy;
    for (let i = 0; i < this.dashZ.length; i++) {
      const z = this.dashZ[i];
      const cx = this.curveX(z);
      const th = this.curveTheta(z);
      dummy.position.set(cx + Math.cos(th) * this.dashLane[i], 0.015, z - Math.sin(th) * this.dashLane[i]);
      dummy.rotation.set(0, th, 0);
      dummy.updateMatrix();
      this.dashes.setMatrixAt(i, dummy.matrix);
    }
    dummy.rotation.set(0, 0, 0);
    this.dashes.instanceMatrix.needsUpdate = true;
  }

  /* ================= poles + palms ================= */

  _buildRoadside() {
    const poleGeo = new THREE.CylinderGeometry(0.09, 0.13, 6.4, 6);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x141425, roughness: 0.7, metalness: 0.6 });
    const poleCount = 34;
    this.poles = new THREE.InstancedMesh(poleGeo, poleMat, poleCount);
    this.poleZ = new Float32Array(poleCount);
    this.poleSide = new Float32Array(poleCount);
    const tipGeo = new THREE.SphereGeometry(0.19, 10, 8);
    const tipMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.5, 1.5, 1.5), toneMapped: false,
    });
    this.tips = new THREE.InstancedMesh(tipGeo, tipMat, poleCount);
    this.tips.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(poleCount * 3), 3);

    const dummy = new THREE.Object3D();
    const cCyan = new THREE.Color(NEON.cyan);
    const cMag = new THREE.Color(NEON.magenta);
    for (let i = 0; i < poleCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      this.poleSide[i] = side;
      const z = Math.floor(i / 2) * 28;
      this.poleZ[i] = z;
      this._placePole(i, dummy, side, z);
      const col = (i / 2) % 2 === 0 ? cCyan : cMag;
      this.tips.setColorAt(i, col);
    }
    this.poles.frustumCulled = false;
    this.tips.frustumCulled = false;
    this.group.add(this.poles, this.tips);
    this._poleDummy = dummy;

    const palmGeo = buildPalmGeometry();
    const palmMat = new THREE.MeshStandardMaterial({ color: 0x060a14, roughness: 1 });
    const palmCount = 28;
    this.palms = new THREE.InstancedMesh(palmGeo, palmMat, palmCount);
    this.palmZ = new Float32Array(palmCount);
    for (let i = 0; i < palmCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const z = Math.floor(i / 2) * 30 + Math.random() * 12;
      this.palmZ[i] = z;
      this._placePalm(i, dummy, side, z);
    }
    this.palms.frustumCulled = false;
    this.group.add(this.palms);
  }

  _placePole(i, dummy, side, z) {
    const cx = this.curveX(z);
    const th = this.curveTheta(z);
    const off = side * (ROAD_W / 2 + 1.6);
    const x = cx + Math.cos(th) * off;
    const zz = z - Math.sin(th) * off;
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.position.set(x, 3.2, zz);
    dummy.updateMatrix();
    this.poles.setMatrixAt(i, dummy.matrix);
    dummy.position.set(x, 6.5, zz);
    dummy.updateMatrix();
    this.tips.setMatrixAt(i, dummy.matrix);
  }

  _placePalm(i, dummy, side, z) {
    const cx = this.curveX(z);
    const off = side * (ROAD_W / 2 + 5 + Math.random() * 8);
    dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
    const s = 0.8 + Math.random() * 0.6;
    dummy.scale.set(s, s, s);
    dummy.position.set(cx + off, 0, z);
    dummy.updateMatrix();
    this.palms.setMatrixAt(i, dummy.matrix);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
  }

  /* ================= neon arch gates ================= */

  _buildArches() {
    this.arches = [];
    const geo = new THREE.TorusGeometry(10, 0.16, 8, 28, Math.PI);
    for (let i = 0; i < 8; i++) {
      const color = i % 2 === 0
        ? new THREE.Color(0.1, 1.3, 1.4)   // cyan
        : new THREE.Color(1.4, 0.22, 1.15); // magenta
      const mat = new THREE.MeshBasicMaterial({ color, toneMapped: false });
      const arch = new THREE.Mesh(geo, mat);
      const g = new THREE.Group();
      g.add(arch);
      g.position.z = 140 + i * 180;
      this._placeOverRoad(g, g.position.z);
      this.group.add(g);
      this.arches.push(g);
    }
    this._archSpan = 1440;
  }

  _placeOverRoad(g, z) {
    g.position.x = this.curveX(z);
    g.rotation.y = this.curveTheta(z);
  }

  /* ================= overhead lyric gantries ================= */

  _buildGantries() {
    this.gantryQuotes = [
      { text: "TAKE THE NEXT RIGHT", sub: "GPS IS INSISTING", glow: "#00e5ff" },
      { text: "GAS ½ MI", sub: "TANK ON E — GRAB A CAN", glow: "#ff3355" },
      { text: "TRUST ME, FRIEND", sub: "THE SPOT IS UP THE ROAD", glow: "#ff2bd6" },
      { text: "SMELL HITS STRONG", sub: "BISCUITS & GRAVY AHEAD", glow: "#ffc400" },
      { text: "FIVE MINUTES", sub: "THEN WE GOTTA ROLL", glow: "#00e5ff" },
      { text: "HEAD EAST • HEAD WEST", sub: "PATIENCE TO THE TEST", glow: "#ff2bd6" },
      { text: "SACRED CUISINE", sub: "ROADSIDE — KEEP DRIVING", glow: "#ffc400" },
    ];
    this.gantries = [];
    const postGeo = new THREE.CylinderGeometry(0.16, 0.2, 7.4, 8);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x18182c, roughness: 0.6, metalness: 0.7 });
    const beamGeo = new THREE.BoxGeometry(ROAD_W + 3.4, 0.45, 0.45);
    const signGeo = new THREE.PlaneGeometry(9.6, 2.5);

    for (let i = 0; i < 3; i++) {
      const g = new THREE.Group();
      for (const x of [-(ROAD_W / 2 + 1.2), ROAD_W / 2 + 1.2]) {
        const post = new THREE.Mesh(postGeo, postMat);
        post.position.set(x, 3.7, 0);
        g.add(post);
      }
      const beam = new THREE.Mesh(beamGeo, postMat);
      beam.position.y = 7.2;
      g.add(beam);
      const mat = signMat(makeTextTexture(this.gantryQuotes[i % this.gantryQuotes.length]));
      const sign = new THREE.Mesh(signGeo, mat);
      sign.position.set(0, 5.7, -0.3);
      sign.rotation.y = Math.PI; // face the approaching driver
      g.add(sign);
      g.position.z = 260 + i * 480;
      this._placeOverRoad(g, g.position.z);
      this.group.add(g);
      this.gantries.push({ group: g, sign, idx: i % this.gantryQuotes.length });
    }
    this._gantrySpan = 1440;
  }

  /* ================= roadside lyric billboards ================= */

  _buildBillboards() {
    this.billboardQuotes = [
      { text: "SMALL-TOWN SOUND", sub: "BIG-TOWN BITES", glow: "#ff2bd6" },
      { text: "JERKY NEARLY BROKE MY HEART", sub: "KEEP ROLLING", glow: "#00e5ff", font: '900 72px "Arial Black", Arial, sans-serif' },
      { text: "COFFEE KEEPING YOU BREATHING", sub: "NEXT EXIT: COMFORT", glow: "#ffc400", font: '900 72px "Arial Black", Arial, sans-serif' },
      { text: "A WHOLE LOTTA HIGHWAY MILES", sub: "SEE YOU AT THE LIGHTS", glow: "#ff2bd6", font: '900 72px "Arial Black", Arial, sans-serif' },
    ];
    this.billboards = [];
    const postGeo = new THREE.CylinderGeometry(0.18, 0.22, 5.4, 8);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x18182c, roughness: 0.6, metalness: 0.7 });
    const boardGeo = new THREE.PlaneGeometry(11, 4.6);

    for (let i = 0; i < 4; i++) {
      const g = new THREE.Group();
      for (const dx of [-3.6, 3.6]) {
        const post = new THREE.Mesh(postGeo, postMat);
        post.position.set(dx, 2.7, 0);
        g.add(post);
      }
      const q = this.billboardQuotes[i % this.billboardQuotes.length];
      const mat = signMat(makeTextTexture(q));
      const board = new THREE.Mesh(boardGeo, mat);
      board.position.y = 6.4;
      g.add(board);
      const side = i % 2 === 0 ? 1 : -1;
      g.position.set(side * (ROAD_W / 2 + 8), 0, 180 + i * 380);
      this.group.add(g);
      this.billboards.push({ group: g, board, idx: i % this.billboardQuotes.length, side });
    }
    this._boardSpan = 1520;
    this._placeBillboards();
  }

  _placeBillboards() {
    for (const bb of this.billboards) {
      const z = bb.group.position.z;
      bb.group.position.x = this.curveX(z) + bb.side * (ROAD_W / 2 + 8);
      // +PI so the painted face looks back down the highway at the driver
      bb.group.rotation.y = this.curveTheta(z) + Math.PI + (bb.side > 0 ? 0.35 : -0.35);
    }
  }

  /* ================= the destination: HARDEE'S ================= */

  _buildHardees() {
    const h = new THREE.Group();

    const lot = new THREE.Mesh(
      new THREE.PlaneGeometry(30, 46),
      new THREE.MeshStandardMaterial({ color: 0x10101c, roughness: 0.9 })
    );
    lot.rotation.x = -Math.PI / 2;
    lot.position.set(-(ROAD_W / 2 + 15), 0.012, 0);
    h.add(lot);

    const body = new THREE.Mesh(
      new THREE.BoxGeometry(22, 7, 13),
      new THREE.MeshStandardMaterial({ color: 0x1c1030, roughness: 0.55, metalness: 0.3 })
    );
    body.position.set(-(ROAD_W / 2 + 20), 3.5, 0);
    h.add(body);

    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(22.6, 0.35, 13.6),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(1.8, 0.35, 0.45), toneMapped: false })
    );
    trim.position.set(-(ROAD_W / 2 + 20), 7.1, 0);
    h.add(trim);

    const winMat = new THREE.MeshBasicMaterial({ color: 0xffc36b, toneMapped: false });
    for (let i = 0; i < 4; i++) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 2.6), winMat);
      win.position.set(-(ROAD_W / 2 + 12 + i * 4.4), 3.2, 6.56);
      win.rotation.y = Math.PI; // windows face the arriving driver
      h.add(win);
    }

    const signTex = makeTextTexture({
      text: "HARDEE'S",
      sub: "BISCUITS • BURGERS • COFFEE",
      fg: "#ff3355", glow: "#ff3355", font: '900 150px "Arial Black", Arial, sans-serif',
    });
    const signBoard = new THREE.Mesh(new THREE.PlaneGeometry(19, 5.4), signMat(signTex));
    signBoard.position.set(-(ROAD_W / 2 + 20), 12.5, 0);
    signBoard.rotation.y = Math.PI; // roof sign faces the highway
    h.add(signBoard);
    for (const dx of [-6, 6]) {
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.26, 5.4, 8),
        new THREE.MeshStandardMaterial({ color: 0x18182c, metalness: 0.7, roughness: 0.5 })
      );
      pole.position.set(-(ROAD_W / 2 + 20) + dx, 9.4, 0);
      h.add(pole);
    }

    const glow = new THREE.PointLight(0xffa040, 60, 70, 1.6);
    glow.position.set(-(ROAD_W / 2 + 18), 8, 4);
    h.add(glow);

    const exitTex = makeTextTexture({
      text: "EXIT ➜", sub: "HARDEE'S — BETWEEN HERE & CLEVELAND",
      fg: "#ffc400", glow: "#ffc400", font: '900 130px "Arial Black", Arial, sans-serif',
    });
    const exitSign = new THREE.Mesh(new THREE.PlaneGeometry(7.5, 2.2), signMat(exitTex));
    exitSign.position.set(-(ROAD_W / 2 + 2.5), 4.6, -30);
    exitSign.rotation.y = Math.PI - 0.5; // faces driver, angled toward the road
    h.add(exitSign);

    h.position.z = this.destZ - 20;
    h.visible = false;
    this.group.add(h);
    this.hardees = h;
  }

  /* ================= per-frame update ================= */

  update(truckZ, camPos, dt = 0.016) {
    this.grid.position.set(camPos.x, -0.06, truckZ + 400);
    this.gridUniforms.uCam.value.copy(camPos);
    this.follow.position.copy(camPos);

    // Finish gate: appears on approach, flashes on crossing
    this.finishGate.visible = truckZ > this.destZ - 520;
    if (this._flashT > 0) {
      this._flashT -= dt;
      const w = 0.5 + 0.5 * Math.sin(this._flashT * 22);
      for (const m of this._finishPillars) {
        m.color.setRGB(0.2 + 1.4 * w, 1.3 + 0.4 * w, 1.4 + 0.3 * w);
      }
    }
    for (const p of this.confetti) {
      if (p.life <= 0) continue;
      p.life -= dt;
      p.vy -= 9.8 * dt;
      p.sprite.position.x += p.vx * dt;
      p.sprite.position.y += p.vy * dt;
      p.sprite.position.z += p.vz * dt;
      p.sprite.material.opacity = Math.max(0, Math.min(1, p.life));
      if (p.life <= 0) p.sprite.visible = false;
    }

    // Wind farm: slow rotor spin + blinking nacelle lights
    for (const tb of this.turbines) {
      tb.rotor.rotation.z += tb.speed * dt;
      const blink = Math.sin(this.time * 1.6 + tb.phase) > 0.55;
      tb.light.visible = blink;
    }
    this.time += dt;

    // Rebuild the winding road ribbon around the truck
    for (const rb of this._ribbons) this._updateRibbon(rb, truckZ);

    const behind = truckZ - 70;

    // Lane dashes
    let dirty = false;
    for (let i = 0; i < this.dashZ.length; i++) {
      if (this.dashZ[i] < behind) {
        this.dashZ[i] += this._dashPerLine * 7;
        dirty = true;
      }
    }
    if (dirty) this._placeDashes(truckZ);

    // Poles
    dirty = false;
    for (let i = 0; i < this.poleZ.length; i++) {
      if (this.poleZ[i] < behind) {
        this.poleZ[i] += (this.poleZ.length / 2) * 28;
        this._placePole(i, this._poleDummy, this.poleSide[i], this.poleZ[i]);
        dirty = true;
      }
    }
    if (dirty) {
      this.poles.instanceMatrix.needsUpdate = true;
      this.tips.instanceMatrix.needsUpdate = true;
    }

    // Palms
    dirty = false;
    for (let i = 0; i < this.palmZ.length; i++) {
      if (this.palmZ[i] < behind) {
        this.palmZ[i] += (this.palmZ.length / 2) * 30;
        this._placePalm(i, this._poleDummy, i % 2 === 0 ? -1 : 1, this.palmZ[i]);
        dirty = true;
      }
    }
    if (dirty) this.palms.instanceMatrix.needsUpdate = true;

    // Arches
    for (const g of this.arches) {
      if (g.position.z < behind) {
        g.position.z += this._archSpan;
        this._placeOverRoad(g, g.position.z);
      }
    }

    // Gantries
    for (const gt of this.gantries) {
      if (gt.group.position.z < behind) {
        gt.group.position.z += this._gantrySpan;
        this._placeOverRoad(gt.group, gt.group.position.z);
        gt.idx = (gt.idx + 1) % this.gantryQuotes.length;
        const old = gt.sign.material.map;
        gt.sign.material.map = makeTextTexture(this.gantryQuotes[gt.idx]);
        gt.sign.material.needsUpdate = true;
        if (old) old.dispose();
      }
    }

    // Billboards
    for (const bb of this.billboards) {
      if (bb.group.position.z < behind) {
        bb.group.position.z += this._boardSpan;
        this._placeBillboards();
        bb.idx = (bb.idx + 1) % this.billboardQuotes.length;
        const old = bb.board.material.map;
        bb.board.material.map = makeTextTexture(this.billboardQuotes[bb.idx]);
        bb.board.material.needsUpdate = true;
        if (old) old.dispose();
      }
    }

    this.hardees.visible = truckZ > this.destZ - 620;
  }

  reset() {
    const dummy = this._dashDummy;
    let i = 0;
    for (const lx of [-4, 0, 4]) {
      for (let k = 0; k < this._dashPerLine; k++) {
        this.dashZ[i] = k * 7;
        this.dashLane[i] = lx;
        i++;
      }
    }
    this._placeDashes(0);

    for (let pi = 0; pi < this.poleZ.length; pi++) {
      this.poleZ[pi] = Math.floor(pi / 2) * 28;
      this.poleSide[pi] = pi % 2 === 0 ? -1 : 1;
      this._placePole(pi, dummy, this.poleSide[pi], this.poleZ[pi]);
    }
    this.poles.instanceMatrix.needsUpdate = true;
    this.tips.instanceMatrix.needsUpdate = true;

    for (let ai = 0; ai < this.arches.length; ai++) {
      this.arches[ai].position.z = 140 + ai * 180;
      this._placeOverRoad(this.arches[ai], this.arches[ai].position.z);
    }
    for (let gi = 0; gi < this.gantries.length; gi++) {
      this.gantries[gi].group.position.z = 260 + gi * 480;
      this._placeOverRoad(this.gantries[gi].group, this.gantries[gi].group.position.z);
    }
    for (let bi = 0; bi < this.billboards.length; bi++) {
      this.billboards[bi].group.position.z = 180 + bi * 380;
    }
    this._placeBillboards();
    this.hardees.visible = false;
    this.finishGate.visible = false;
    this._flashT = 0;
    for (const p of this.confetti) {
      p.life = 0;
      p.sprite.visible = false;
    }
  }
}