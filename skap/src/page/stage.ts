import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { Sky } from "three/addons/objects/Sky.js";

export type ViewMode = "shaded" | "wire" | "normals" | "clay" | "uv";
export type Preset = "studio" | "sun" | "dark";
export const PRESETS: Preset[] = ["studio", "sun", "dark"];
export const MODES: ViewMode[] = ["shaded", "wire", "normals", "clay", "uv"];

/** A step of 1, 2 or 5 × 10ⁿ metres that splits `size` into about `parts` cells. */
export function niceStep(size: number, parts = 10): number {
  const raw = Math.max(size, 1e-6) / parts;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * pow;
}

/**
 * A UV checker: 8 × 8 numbered cells in two shades per row colour, so stretching, flipped islands and seams show.
 */
function uvChecker(): THREE.Texture {
  const size = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const cell = size / 8;
  const hues = [0, 30, 55, 120, 175, 210, 260, 310];
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `bold ${cell * 0.34}px sans-serif`;
  for (let row = 0; row < 8; row++)
    for (let col = 0; col < 8; col++) {
      ctx.fillStyle = `hsl(${hues[row]}, 55%, ${(row + col) % 2 ? 38 : 62}%)`;
      ctx.fillRect(col * cell, row * cell, cell, cell);
      ctx.fillStyle = (row + col) % 2 ? "#f4f4f4" : "#1b1b1b";
      // Rows count up from the bottom, as V does.
      ctx.fillText(`${String.fromCharCode(65 + col)}${8 - row}`, col * cell + cell / 2, row * cell + cell / 2);
    }
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** World-space bounds of the visible meshes, lines and points under `root`. */
export function boundsOf(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  root.traverseVisible((o) => {
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (!g || !g.attributes?.position) return;
    if (!g.boundingBox) g.computeBoundingBox();
    if (!g.boundingBox || g.boundingBox.isEmpty()) return;
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) {
      // Where the bones have moved it, not its bind pose.
      const sm = o as THREE.SkinnedMesh;
      sm.computeBoundingBox();
      if (sm.boundingBox) box.union(sm.boundingBox.clone().applyMatrix4(o.matrixWorld));
      return;
    }
    if ((o as THREE.InstancedMesh).isInstancedMesh) {
      const im = o as THREE.InstancedMesh;
      if (!im.boundingBox) im.computeBoundingBox();
      if (im.boundingBox) box.union(im.boundingBox.clone().applyMatrix4(o.matrixWorld));
      return;
    }
    box.union(g.boundingBox.clone().applyMatrix4(o.matrixWorld));
  });
  return box;
}

/**
 * The scene around a model, the same for the CLI's renders and the viewer: lighting presets, a metric grid on the ground,
 * a shadow catcher, and the view modes. Helpers live in `overlay`, drawn after the scene, so a mode's override material
 * never touches them.
 */
export class Stage {
  readonly scene = new THREE.Scene();
  readonly overlay = new THREE.Scene();
  readonly content = new THREE.Group();
  private lights = new THREE.Group();
  private ground: THREE.Mesh;
  private grid: THREE.GridHelper | null = null;
  private pmrem: THREE.PMREMGenerator;
  private envs = new Map<Preset, THREE.Texture>();
  private key: THREE.DirectionalLight | null = null;
  private clay = new THREE.MeshStandardMaterial({ color: 0xc8c8c8, roughness: 0.85, metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  private normals = new THREE.MeshNormalMaterial({ polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  private uv = new THREE.MeshBasicMaterial({ map: uvChecker(), polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  private wire = new THREE.MeshBasicMaterial({ color: 0x101010, wireframe: true, transparent: true, opacity: 0.45, depthFunc: THREE.LessEqualDepth });
  preset: Preset = "studio";
  gridStep = 0.1;
  showGrid = true;
  bounds = new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));

  constructor(readonly renderer: THREE.WebGLRenderer) {
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.content.name = "__content";
    this.scene.add(this.content, this.lights);
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.22 }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);
    this.setPreset("studio");
  }

  set exposure(v: number) {
    this.renderer.toneMappingExposure = v;
  }
  get exposure() {
    return this.renderer.toneMappingExposure;
  }

  /** Puts a model's root on the stage, in place of the one before. */
  setModel(root: THREE.Object3D | null) {
    this.content.clear();
    if (root) {
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        // Surfaces sit a hair behind their own edges, so wireframes and selection outlines drawn over them show.
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          if (m && !m.polygonOffset) {
            m.polygonOffset = true;
            m.polygonOffsetFactor = 1;
            m.polygonOffsetUnits = 1;
          }
        }
      });
      this.content.add(root);
    }
    this.fit();
  }

  /** Sizes the grid, the shadow catcher and the key light's shadow to the model. */
  fit() {
    const box = boundsOf(this.content);
    this.bounds = box.isEmpty() ? new THREE.Box3(new THREE.Vector3(-50, 0, -50), new THREE.Vector3(50, 50, 50)) : box;
    const size = this.bounds.getSize(new THREE.Vector3());
    const center = this.bounds.getCenter(new THREE.Vector3());
    const span = Math.max(size.x, size.z, size.y, 1);
    this.gridStep = niceStep(span);
    const cells = Math.ceil((span * 2.2) / this.gridStep / 2) * 2;
    if (this.grid) {
      this.overlay.remove(this.grid);
      this.grid.geometry.dispose();
      (this.grid.material as THREE.Material).dispose();
    }
    this.grid = new THREE.GridHelper(cells * this.gridStep, cells, 0x6b7280, 0x3f444c);
    const gm = this.grid.material as THREE.LineBasicMaterial;
    gm.transparent = true;
    gm.opacity = 0.55;
    this.grid.position.set(Math.round(center.x / this.gridStep) * this.gridStep, this.bounds.min.y, Math.round(center.z / this.gridStep) * this.gridStep);
    this.grid.visible = this.showGrid;
    this.overlay.add(this.grid);
    this.ground.scale.set(span * 8, span * 8, 1);
    this.ground.position.set(center.x, this.bounds.min.y - span * 1e-4, center.z);
    if (this.key) this.aimKey();
  }

  setGrid(on: boolean) {
    this.showGrid = on;
    if (this.grid) this.grid.visible = on;
  }

  private aimKey() {
    const key = this.key!;
    const center = this.bounds.getCenter(new THREE.Vector3());
    const r = Math.max(this.bounds.getSize(new THREE.Vector3()).length() / 2, 1e-3);
    const dir = key.userData.dir as THREE.Vector3;
    key.position.copy(center).addScaledVector(dir, r * 4);
    key.target.position.copy(center);
    const cam = key.shadow.camera;
    cam.left = cam.bottom = -r * 1.5;
    cam.right = cam.top = r * 1.5;
    cam.near = r * 0.5;
    cam.far = r * 8;
    cam.updateProjectionMatrix();
    key.shadow.normalBias = r * 2e-4;
  }

  private env(preset: Preset): THREE.Texture {
    let tex = this.envs.get(preset);
    if (tex) return tex;
    if (preset === "sun") {
      const sky = new Sky();
      sky.scale.setScalar(1000);
      const u = sky.material.uniforms;
      u.turbidity.value = 4;
      u.rayleigh.value = 1.2;
      u.mieCoefficient.value = 0.005;
      u.mieDirectionalG.value = 0.8;
      u.sunPosition.value.setFromSphericalCoords(1, THREE.MathUtils.degToRad(50), THREE.MathUtils.degToRad(35));
      const s = new THREE.Scene();
      s.add(sky);
      tex = this.pmrem.fromScene(s).texture;
    } else {
      tex = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    }
    this.envs.set(preset, tex);
    return tex;
  }

  setPreset(preset: Preset) {
    this.preset = preset;
    this.lights.clear();
    this.scene.environment = this.env(preset);
    const key = new THREE.DirectionalLight(0xffffff, 1);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0004;
    this.lights.add(key, key.target);
    if (preset === "studio") {
      this.scene.background = new THREE.Color(0x2b2d31);
      this.scene.environmentIntensity = 0.8;
      key.intensity = 1.3;
      key.userData.dir = new THREE.Vector3(0.6, 1, 0.8).normalize();
    } else if (preset === "sun") {
      this.scene.background = new THREE.Color(0x9cc3e6);
      this.scene.environmentIntensity = 0.9;
      key.color.set(0xfff2d6);
      key.intensity = 3;
      key.userData.dir = new THREE.Vector3(-0.5, 1.1, 0.7).normalize();
    } else {
      this.scene.background = new THREE.Color(0x0e0f12);
      this.scene.environmentIntensity = 0.25;
      key.color.set(0xffd2a6);
      key.intensity = 2.2;
      key.userData.dir = new THREE.Vector3(0.9, 0.7, 0.6).normalize();
      const rim = new THREE.DirectionalLight(0x7fb2ff, 3.5);
      rim.position.set(-0.8, 0.6, -1).multiplyScalar(1000);
      this.lights.add(rim);
    }
    this.key = key;
    this.aimKey();
  }

  /** Draws the scene in a mode, then the helpers, to the renderer's current target. */
  render(camera: THREE.Camera, mode: ViewMode = "shaded", opts: { ground?: boolean } = {}) {
    const r = this.renderer;
    const ground = this.ground.visible;
    if (opts.ground === false) this.ground.visible = false;
    r.autoClear = false;
    r.clear();
    if (mode === "normals" || mode === "clay" || mode === "uv") {
      this.ground.visible = mode === "clay" && opts.ground !== false;
      this.scene.overrideMaterial = mode === "normals" ? this.normals : mode === "uv" ? this.uv : this.clay;
      r.render(this.scene, camera);
      this.scene.overrideMaterial = null;
    } else {
      r.render(this.scene, camera);
      if (mode === "wire") {
        const bg = this.scene.background;
        const env = this.scene.environment;
        this.ground.visible = false;
        this.scene.background = null;
        this.scene.environment = null;
        this.scene.overrideMaterial = this.wire;
        r.render(this.scene, camera);
        this.scene.overrideMaterial = null;
        this.scene.background = bg;
        this.scene.environment = env;
      }
    }
    this.ground.visible = ground;
    r.render(this.overlay, camera);
    r.autoClear = true;
  }
}
