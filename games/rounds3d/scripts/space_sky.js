// Space sky — the procedural background dome (REQ-024). Render-only cosmetics:
// one raw-three ShaderMaterial sphere at the arena centre paints deep-space scenes (nebula, black
// hole with accretion disk + photon ring, ringed gas giant, solar forge) straight from the view
// direction — no textures, no wire traffic (invariant 5: local-only state never travels; every tab
// paints its own dome from the same round number, so they never disagree about WHICH scene is up).
//
// Cycle: RoundsGame advances the variant on every round start (the _flashGo hook — the one per-tab
// moment every round start reaches, authority AND clients), crossfading over ~2.5 s — so players in
// a room always see the SAME scene each round (they never disagree about WHICH scene is up). The
// lobby sits on variant 0; the test range (solo sandbox) rolls a RANDOM scene on entry
// (`_sandboxStart` -> `sky.random(0)`, REQ-031) — there is no round flow to stay in lockstep with,
// so "always Nebula in the test room" is gone. `window.__testSky(i)` hard-cuts a variant for
// art/QA screenshots.
//
// Dome geometry: radius 900 inside the Camera3D far plane (2000), camera orbits ~42 u from centre,
// so the dome always encloses the view. BackSide + depthWrite:false + renderOrder -1000 → drawn
// first as the backdrop; arena geometry (closer) always wins the depth test. ShaderMaterial ignores
// scene.fog (fog:false default) so stars stay crisp past the fog line.
import * as THREE from 'three';
import { Node3D } from 'draum';

const VARIANTS = 4; // 0 nebula · 1 black hole · 2 ringed planet · 3 solar forge
const R = 900; // dome radius — must stay < Camera3D.far (2000) minus the camera's ~42 u orbit
const FADE_S = 2.5; // crossfade length on a round change

const VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position); // dome is centred + unrotated at the origin: object dir == world dir
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uSceneA; // scene faded OUT of (or the only one when uFade >= 1)
  uniform float uSceneB; // scene faded IN to
  uniform float uFade;   // 0..1 crossfade progress
  varying vec3 vDir;

  const float DOME = 900.0;

  // Placement rule for celestial bodies: the iso camera looks DOWN at the island (top of frame is
  // still ~4° below the horizon), so anything above the horizon is never on screen. Bodies live in
  // the visible band — negative elevation, spread around the island's silhouette in the frame
  // corners (verified against the default view frustum: top-of-frame ≈ -4°, island blocks the
  // centre). The camera orbits (Q/E), so orbiting reveals more of the band — that's a feature.

  // ---- noise + stars --------------------------------------------------------------------------------

  float hash13(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  float vnoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = mix(mix(hash13(i), hash13(i + vec3(1.0, 0.0, 0.0)), f.x),
                  mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), f.x), f.y);
    float b = mix(mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), f.x),
                  mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), f.x), f.y);
    return mix(a, b, f.z);
  }

  float fbm(vec3 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      s += a * vnoise(p);
      p = p * 2.03 + 11.5;
      a *= 0.5;
    }
    return s;
  }

  // One cell per star: hash picks the star, its in-cell offset gives size, two hash layers tint it.
  vec3 starLayer(vec3 dir, float scale, float density, float bright) {
    vec3 p = dir * scale;
    vec3 cell = floor(p);
    vec3 fp = fract(p);
    float h = hash13(cell + 17.17);
    if (h > density) return vec3(0.0);
    vec3 sp = vec3(hash13(cell + 3.1), hash13(cell + 7.7), hash13(cell + 11.3));
    float d = length(fp - sp);
    float core = smoothstep(0.12, 0.0, d);
    float tw = 0.72 + 0.28 * sin(uTime * (0.8 + 2.5 * h) + h * 50.0); // twinkle
    vec3 tint = mix(vec3(0.72, 0.82, 1.0), vec3(1.0, 0.88, 0.72), hash13(cell + 23.3));
    return vec3(core * tw * bright) * tint;
  }

  vec3 starField(vec3 dir, float density) {
    return starLayer(dir, 55.0, density, 1.0) + starLayer(dir, 130.0, density * 0.8, 0.45);
  }

  // ---- scene 0: nebula -------------------------------------------------------------------------------

  vec3 sceneNebula(vec3 dir) {
    vec3 col = vec3(0.010, 0.012, 0.028); // deep-space base
    col += starField(dir, 0.75);
    // domain-warped fbm: two cloud layers drifting at different rates, purple→teal ramp + magenta wisps
    vec3 q = dir * 2.4 + vec3(uTime * 0.006, uTime * 0.002, -uTime * 0.004);
    float warp = fbm(q * 1.6 + 4.0);
    float n1 = fbm(q + warp * 0.9);
    float n2 = fbm(dir * 4.5 + vec3(9.0, -uTime * 0.005, 2.0) + warp * 0.5);
    float c1 = smoothstep(0.42, 0.90, n1);
    float c2 = smoothstep(0.50, 0.95, n2);
    vec3 nebA = mix(vec3(0.30, 0.14, 0.52), vec3(0.10, 0.42, 0.48), smoothstep(0.30, 0.70, warp));
    col += c1 * nebA * 0.50;
    col += c2 * vec3(0.45, 0.16, 0.30) * 0.30;
    col *= 1.0 - 0.35 * smoothstep(0.55, 0.80, fbm(dir * 3.1 - 7.0)); // dust lanes eat the glow
    return col;
  }

  // ---- scene 1: black hole ---------------------------------------------------------------------------
  // Event horizon = pure black angular disk; photon ring = thin bright annulus; accretion disk =
  // ray/plane intersection at the hole's depth with differential-rotation bands + Doppler beaming.
  // The horizon occludes disk segments whose sight-line passes through it (segment test, not just
  // perpendicular distance — the near side of the disk must stay visible in front of the hole).

  vec3 sceneBlackHole(vec3 dir) {
    vec3 col = vec3(0.008, 0.009, 0.022);
    col += starField(dir, 0.70) * 0.85;
    vec3 c = normalize(vec3(0.54, -0.30, -0.78)); // hole direction — upper-right, clear of the HP panel, below the horizon line
    vec3 n = normalize(vec3(0.30, 0.88, 0.36));  // disk plane normal (tilted → wide ellipse)
    float ang = acos(clamp(dot(dir, c), -1.0, 1.0));
    float holeR = 0.155; // event-horizon angular radius (~8.9°)
    float horizon = 1.0 - smoothstep(holeR * 0.94, holeR * 1.02, ang);
    float ring = exp(-pow((ang - holeR * 1.07) / 0.013, 2.0)); // photon ring just outside the horizon
    vec3 P = c * DOME;
    float sP = dot(P, dir); // hole centre's distance along this sight-line
    vec3 disk = vec3(0.0);
    float dn = dot(dir, n);
    if (abs(dn) > 0.015) {
      float t = dot(P, n) / dn; // sight-line ∩ disk plane
      if (t > 1.0 && t < 6000.0) {
        vec3 v = dir * t - P; // in-plane vector from the hole centre
        float rho = length(v);
        float rIn = 205.0;
        float rOut = 630.0;
        if (rho > rIn && rho < rOut) {
          float rr = (rho - rIn) / (rOut - rIn); // 0 inner … 1 outer
          vec3 e1 = normalize(cross(n, vec3(0.0, 1.0, 0.0)));
          vec3 e2 = cross(n, e1);
          float phi = atan(dot(v, e2), dot(v, e1));
          float spin = uTime * (0.15 + 0.30 * (1.0 - rr)); // differential rotation: inner faster
          float bands = fbm(vec3(cos(phi + spin) * 3.2, sin(phi + spin) * 3.2, rr * 8.0));
          float heat = pow(clamp(1.0 - rr, 0.0, 1.0), 1.5);
          vec3 hot = mix(vec3(1.0, 0.42, 0.10), vec3(1.0, 0.93, 0.78), heat); // deep orange → white-hot
          float doppler = 0.55 + 1.05 * (0.5 + 0.5 * cos(phi - 2.0)); // approaching side beams brighter
          disk = hot * (0.30 + 0.70 * bands) * (0.25 + 0.75 * heat) * doppler * 1.25;
          // horizon occlusion: hole between camera and this disk point, and the sight-line misses it
          float between = step(sP, t) * step(0.0, sP);
          float pd = length(P - dir * sP);
          disk *= 1.0 - between * (1.0 - smoothstep(136.0, 146.0, pd));
        }
      }
    }
    col += disk;
    col += ring * vec3(1.0, 0.78, 0.48) * 1.7;
    col = mix(col, vec3(0.0), horizon); // the horizon swallows stars + far-side disk
    return col;
  }

  // ---- scene 2: ringed gas giant ---------------------------------------------------------------------
  // Sphere-shaded banded disk + ring plane with Cassini-style gaps. Two occlusion rules, both cheap:
  //  - the planet hides ring segments behind it (sphere entry distance along the sight-line),
  //  - the planet's shadow cone (cylinder along the light axis) darkens ring segments in it.

  vec3 scenePlanet(vec3 dir) {
    vec3 col = vec3(0.009, 0.010, 0.024);
    col += starField(dir, 0.72);
    vec3 pc = normalize(vec3(-0.46, -0.31, -0.83)); // planet direction — open sky between the card panel and the island, below the horizon line
    vec3 nr = normalize(vec3(0.12, 0.86, -0.49));  // ring plane normal (tilted)
    vec3 L = normalize(vec3(0.70, 0.32, -0.64));   // key light — raking, so a terminator shows
    float angP = acos(clamp(dot(dir, pc), -1.0, 1.0));
    float prAng = 0.20;          // planet angular radius (~11.5° — a big gas giant)
    float prW = 178.0;           // planet world radius at 880 u depth
    vec3 Pp = pc * 880.0;
    float planetMask = 1.0 - smoothstep(prAng * 0.985, prAng * 1.005, angP);
    if (planetMask > 0.001) {
      vec3 e1 = normalize(cross(pc, vec3(0.0, 1.0, 0.0)));
      vec3 e2 = cross(pc, e1);
      vec2 q = vec2(dot(dir, e1), dot(dir, e2)) / prAng; // disk-local coords, ≈ -1..1
      float r2 = dot(q, q);
      vec3 nrm = normalize(e1 * q.x + e2 * q.y + pc * sqrt(max(0.0, 1.0 - r2)));
      float bands = fbm(vec3(q.x * 2.2, q.y * 6.5 + fbm(vec3(q * 3.0, uTime * 0.01)) * 0.9, uTime * 0.006));
      vec3 base = mix(vec3(0.78, 0.62, 0.44), vec3(0.92, 0.84, 0.68), bands);
      base = mix(base, vec3(0.60, 0.38, 0.28), smoothstep(0.58, 0.85, fbm(vec3(q * 5.0, 2.0)))); // rust splotches
      float diff = clamp(dot(nrm, L), 0.0, 1.0);
      float term = smoothstep(-0.12, 0.30, diff);
      vec3 pcol = base * (0.10 + 0.98 * term);
      float rim = smoothstep(0.80, 1.0, sqrt(r2)) * (0.30 + 0.70 * diff); // atmosphere rim
      pcol += rim * vec3(0.45, 0.62, 0.95) * 0.5;
      col = mix(col, pcol, planetMask);
    }
    // rings — depth-tested against the planet: front segments draw over it, hidden ones don't
    float dn = dot(dir, nr);
    if (abs(dn) > 0.02) {
      float t = dot(Pp, nr) / dn; // sight-line ∩ ring plane
      if (t > 1.0 && t < 5000.0) {
        vec3 v = dir * t - Pp;
        float rho = length(v);
        float rIn = 240.0;
        float rOut = 455.0;
        if (rho > rIn && rho < rOut) {
          // planet entry distance along this sight-line (sphere intersect), ∞ when it misses
          float b = dot(Pp, dir);
          float cc = dot(Pp, Pp) - prW * prW;
          float disc = b * b - cc;
          float tFront = disc > 0.0 ? b - sqrt(disc) : 1e9;
          if (t < tFront || planetMask < 0.5) { // front of the planet, or outside its silhouette
            float rr = (rho - rIn) / (rOut - rIn);
            float bands = fbm(vec3(rr * 26.0, 0.0, 3.0)) * 0.6 + fbm(vec3(rr * 70.0, 5.0, 0.0)) * 0.4;
            float gap = 1.0 - smoothstep(0.30, 0.42, abs(fract(rr * 3.0 + bands * 0.35) - 0.5)); // gaps
            float alpha = (0.22 + 0.55 * bands) * (0.30 + 0.70 * gap);
            // planet shadow cone: ring point behind the planet (along the light) and inside its cylinder
            vec3 vs = dir * t - Pp;
            float along = dot(vs, L);
            float perp = length(vs - L * along);
            float shadow = step(along, 0.0) * (1.0 - smoothstep(prW * 0.85, prW * 1.05, perp));
            vec3 rc = mix(vec3(0.62, 0.55, 0.45), vec3(0.86, 0.81, 0.71), bands);
            rc *= (1.0 - 0.78 * shadow) * (0.45 + 0.55 * abs(dot(nr, L)));
            col = mix(col, rc, clamp(alpha, 0.0, 1.0));
          }
        }
      }
    }
    return col;
  }

  // ---- scene 3: solar forge -------------------------------------------------------------------------
  // A big warm giant low in the frame: granulated disk, exponential corona, faint warm wisps.

  vec3 sceneForge(vec3 dir) {
    vec3 col = vec3(0.012, 0.010, 0.020);
    col += starField(dir, 0.60);
    vec3 s = normalize(vec3(-0.41, -0.23, -0.88)); // star — upper-left of centre, clear of the top banner
    float ang = acos(clamp(dot(dir, s), -1.0, 1.0));
    float sr = 0.085; // star angular radius (~4.9°)
    float out_ = max(0.0, ang - sr);
    float corona = exp(-out_ * 9.0) * 0.85 + exp(-out_ * 2.2) * 0.25;
    col += corona * mix(vec3(1.0, 0.55, 0.20), vec3(1.0, 0.85, 0.50), exp(-out_ * 4.0));
    float disk = 1.0 - smoothstep(sr * 0.96, sr * 1.0, ang);
    if (disk > 0.001) {
      float gran = fbm(dir * 220.0 + vec3(uTime * 0.05));
      vec3 scol = mix(vec3(1.0, 0.62, 0.25), vec3(1.0, 0.92, 0.70), gran);
      col = mix(col, scol * 1.6, disk);
    }
    float w = fbm(dir * 2.0 + 8.0); // warm wisps on the far side
    col += smoothstep(0.55, 0.90, w) * vec3(0.35, 0.12, 0.10) * 0.35;
    return col;
  }

  vec3 sceneFor(float id, vec3 dir) {
    int i = int(id + 0.5);
    if (i == 1) return sceneBlackHole(dir);
    if (i == 2) return scenePlanet(dir);
    if (i == 3) return sceneForge(dir);
    return sceneNebula(dir);
  }

  void main() {
    vec3 dir = normalize(vDir);
    vec3 col;
    if (uFade >= 0.999) {
      col = sceneFor(uSceneB, dir); // settled: one scene only
    } else {
      col = mix(sceneFor(uSceneA, dir), sceneFor(uSceneB, dir), clamp(uFade, 0.0, 1.0));
    }
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class SpaceSky extends Node3D {
  _t = 0;
  _variant = 0; // scene fully on screen
  _to = 0; // scene the current fade is bringing in
  _fade = 1; // 0..1 progress of the current fade
  _fadeDur = FADE_S;

  ready() {
    // Test-harness gate: `npm run test:e2e:rounds` runs 4 tabs under SwiftShader (headless has no
    // GPU here — probed: even --ignore-gpu-blocklist resolves to SwiftShader), and 4 full-screen fbm
    // domes starve the physics sim until the pad leg's 8s deckHops/padFires waits expire. The sky is
    // render-only (never on the wire) and is proven by spike/sky-shots + spike/sky-perf, so the e2e
    // opens pages with nosky=1 and this node stays inert. Players never pass the flag — dome renders.
    this._skyOff = new URLSearchParams(location.search).has('nosky');
    if (this._skyOff) return;
    this.group = new THREE.Group();
    this.add(this.group);
    this._mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSceneA: { value: 0 },
        uSceneB: { value: 0 },
        uFade: { value: 1 },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(R, 48, 24), this._mat);
    dome.name = 'SkyDome';
    dome.renderOrder = -1000; // first opaque draw = the backdrop
    dome.frustumCulled = false;
    this.group.add(dome);
  }

  process(dt) {
    if (this._skyOff) return;
    this._t += dt;
    this._mat.uniforms.uTime.value = this._t;
    if (this._fade < 1) {
      this._fade = Math.min(1, this._fade + dt / this._fadeDur);
      if (this._fade >= 1) this._variant = this._to;
      this._mat.uniforms.uFade.value = this._fade;
    }
  }

  /** Crossfade the dome to variant `i` over `fadeS` seconds. Mid-fade calls snap the outgoing side
   *  to whatever was fading in (rounds are ≥90 s apart, so this is a rare edge, never the norm). */
  setVariant(i, fadeS = FADE_S) {
    if (this._skyOff) return;
    i = ((i % VARIANTS) + VARIANTS) % VARIANTS;
    if (this._fade < 1) this._variant = this._to; // snap: the incoming scene becomes the base
    this._to = i;
    this._fadeDur = fadeS;
    this._fade = 0;
    this._mat.uniforms.uSceneA.value = this._variant;
    this._mat.uniforms.uSceneB.value = i;
    this._mat.uniforms.uFade.value = 0;
  }

  /** Hard cut — art/QA hook (window.__testSky), no fade. */
  instant(i) {
    if (this._skyOff) return;
    i = ((i % VARIANTS) + VARIANTS) % VARIANTS;
    this._variant = i;
    this._to = i;
    this._fade = 1;
    this._mat.uniforms.uSceneA.value = i;
    this._mat.uniforms.uSceneB.value = i;
    this._mat.uniforms.uFade.value = 1;
  }

  /** Advance the cycle by one — called on every round start, on every tab (render-only, no wire). */
  next() {
    this.setVariant((this._fade < 1 ? this._to : this._variant) + 1);
  }

  /** Roll a RANDOM scene (REQ-031) — `fadeS <= 0` hard-cuts (test-range entry), else crossfades.
   *  Render-only and per-tab: the dome never crosses the wire, so this is safe anywhere there is no
   *  round flow to stay in lockstep with (the solo test range). NOT used on round start — rounds keep
   *  `next()` so every tab shows the same scene.
   *  crypto.getRandomValues, NOT Math.random: the engine swaps Math.random for a seeded, deterministic
   *  generator (lockstep/replay — see engine random.ts harnessRandom), so a Math.random pick is
   *  reproducible — the test range would show the SAME scene every visit. This pick must be UNPREDICTABLE
   *  (variety per entry), not reproducible; Web Crypto is untouched by the engine (same reason roomCode()
   *  and ticket() use it). 256 % VARIANTS === 0 for VARIANTS=4, so byte % VARIANTS is uniform (no bias). */
  random(fadeS = FADE_S) {
    const b = new Uint8Array(1);
    crypto.getRandomValues(b);
    const i = b[0] % VARIANTS;
    if (fadeS <= 0) this.instant(i);
    else this.setVariant(i, fadeS);
  }
}