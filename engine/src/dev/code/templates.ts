/**
 * What the explorer's New script / scene / shader / playtest / file writes, following the guide's conventions
 * (templates/AGENTS.md) and the shader asset format. Each new file is an ordinary file the agent can read and edit.
 */

export type NewKind = "script" | "scene" | "shader" | "playtest" | "file" | "folder";

export interface NewSpec {
  label: string;
  /** The folder it goes in when the menu was opened on empty space (a habit, not a rule). */
  folder: string;
  /** The name the input starts with; its stem is selected. */
  name: string;
  /** The name completed with the kind's suffix when it was left out. */
  complete(name: string): string;
}

const suffix = (re: RegExp, add: string, strip = /\.m?js$/) => (name: string) => (re.test(name) ? name : name.replace(strip, "") + add);

export const NEW: Record<NewKind, NewSpec> = {
  script: { label: "New script", folder: "scripts", name: "new_script.js", complete: suffix(/\.m?js$/, ".js") },
  scene: { label: "New scene", folder: "scenes", name: "new.scene.js", complete: suffix(/\.scene\.m?js$/, ".scene.js") },
  shader: { label: "New shader", folder: "shaders", name: "new.shader.js", complete: suffix(/\.shader\.m?js$/, ".shader.js") },
  playtest: { label: "New playtest", folder: "playtests", name: "new.test.js", complete: suffix(/\.test\.m?js$/, ".test.js") },
  file: { label: "New file", folder: "", name: "new.txt", complete: (n) => n },
  folder: { label: "New folder", folder: "", name: "new_folder", complete: (n) => n },
};

/** The part of a file name before its kind's suffix: `enemy_ai.js` → `enemy_ai`, `level2.scene.js` → `level2`. */
export const stemOf = (name: string) => name.replace(/(\.(scene|shader|test|asset))?\.m?js$/, "").replace(/\.[^.]+$/, "");

/** `enemy_ai` → `EnemyAi`: the class or node name a file name suggests. */
export function pascal(stem: string): string {
  const words = stem.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const name = words.map((w) => w[0].toUpperCase() + w.slice(1)).join("") || "Thing";
  return /^\d/.test(name) ? `N${name}` : name;
}

/** `water_fall` → `Water fall`: a shader's display name. */
const title = (stem: string) => {
  const s = stem.replace(/[^A-Za-z0-9]+/g, " ").trim() || "Shader";
  return s[0].toUpperCase() + s.slice(1);
};

/** The text of a new file at `path` (game relative). */
export function templateFor(kind: NewKind, path: string): string {
  const stem = stemOf(path.slice(path.lastIndexOf("/") + 1));
  const name = pascal(stem);
  if (kind === "script") {
    return `import { Node3D } from 'draum';

/** ${name}: say what it does here. */
export class ${name} extends Node3D {
  // settings are class fields (speed = 2;): scenes set them, the inspector edits them

  ready() {
    // once, when the node and all its children are in the tree
  }

  physicsProcess(dt) {
    // every tick, before physics steps
  }

  process(dt) {
    // every tick, after physics
  }
}
`;
  }
  if (kind === "scene") {
    return `import { node, Node3D, WorldEnvironment, DirectionalLight3D, Camera3D } from 'draum';

export default node(Node3D, { name: '${name}' }, [
  node(WorldEnvironment, { background: ['#8ec5f0', '#e8f2fa'] }),
  node(DirectionalLight3D, { rotation: [-0.9, 0.5, 0] }),
  node(Camera3D, { position: [0, 4, 10], rotation: [-0.35, 0, 0] }),
]);
`;
  }
  if (kind === "shader") {
    return `import * as THREE from 'three';

export const shader = {
  format: 1,
  kind: 'material', // or 'screen': then the default export returns { uniforms, fragmentShader } for a pass over the frame
  name: '${title(stem)}',
  tags: [],
};

export const params = {
  color: { type: 'color', default: '#3ec1d3' },
  speed: { type: 'number', default: 1, min: 0, max: 5, step: 0.01 },
};

// p: the params. time: a shared { value } uniform of game time in seconds. To keep lighting, shadows, skinning and
// instancing, extend base (the material this replaces) with clone() and onBeforeCompile instead.
export default function material(p, { time }) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: time, uColor: { value: new THREE.Color(p.color) }, uSpeed: { value: p.speed } },
    vertexShader: /* glsl */ \`
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    \`,
    fragmentShader: /* glsl */ \`
      uniform float uTime;
      uniform float uSpeed;
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        float wave = 0.5 + 0.5 * sin((vUv.x + vUv.y) * 12.0 + uTime * uSpeed);
        gl_FragColor = vec4(uColor * (0.6 + 0.4 * wave), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    \`,
  });
}
`;
  }
  if (kind === "playtest") {
    return `import { test } from 'draum/test';

test('${stem.replace(/[_-]+/g, " ")}: the game runs for a second', async (t) => {
  await t.wait(1);
  t.expect(t.tree.ended).toBeNull();
});
`;
  }
  return path.endsWith(".json") ? "{}\n" : "";
}
