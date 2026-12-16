import { existsSync } from "node:fs";
import path from "node:path";
import { rolldown } from "rolldown";
import type { Header } from "../runtime/header.js";
import type { ParamSpecs } from "../runtime/params.js";
import { DIST } from "./paths.js";

/** Libraries a bundled asset keeps as imports: the game installs them, so there is one three.js. */
const EXTERNAL = (id: string) => /^three(\/|$)/.test(id) || id === "three-bvh-csg" || id === "three-mesh-bvh" || id === "manifold-3d";

/**
 * The asset as one ES module for a three.js project without skap: the asset file, the files it imports, the kit
 * and the runtime in one file; three.js and the other libraries left as imports. It exports what the asset exports,
 * plus `create(values)` and `createSafe(values)`.
 */
export async function bundleAsset(root: string, entry: string): Promise<string> {
  const lib = path.join(DIST, "lib");
  for (const f of ["runtime.js", "kit.js"]) {
    if (!existsSync(path.join(lib, f))) throw new Error(`missing ${path.join("dist", "lib", f)}: run npm run build`);
  }
  const abs = path.join(root, entry);
  const ENTRY = "\0skap-module";
  const bundle = await rolldown({
    input: ENTRY,
    external: EXTERNAL,
    logLevel: "silent",
    plugins: [
      {
        name: "skap-module",
        resolveId(id) {
          if (id === ENTRY) return id;
          if (id === "skap/kit") return path.join(lib, "kit.js");
          if (id === "skap/runtime") return path.join(lib, "runtime.js");
          return null;
        },
        load(id) {
          if (id !== ENTRY) return null;
          const at = JSON.stringify(abs);
          return [
            `import * as asset from ${at};`,
            `import { load, loadSafe } from "skap/runtime";`,
            `export * from ${at};`,
            `export { default } from ${at};`,
            `/** Builds the asset with these values; params left out take their defaults. */`,
            `export function create(values = {}) { return load(asset, values); }`,
            `/** Like create(), but never throws: a broken asset comes back with its problems and a placeholder. */`,
            `export function createSafe(values = {}) { return loadSafe(asset, values); }`,
          ].join("\n");
        },
      },
    ],
  });
  try {
    const { output } = await bundle.generate({ format: "es" });
    if (output.length !== 1 || output[0].type !== "chunk") throw new Error("the asset bundled into more than one file");
    return `// ${path.basename(entry)}, bundled by skap. Needs three (and any library the asset uses) installed.\n${output[0].code}`;
  } finally {
    await bundle.close();
  }
}

const ident = (name: string) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));

/** TypeScript types for a bundled asset, from its params and clips. */
export function assetTypes(entry: string, header: Header, specs: ParamSpecs, clips: string[]): string {
  const fields = Object.entries(specs).map(([name, s]) => {
    let type: string;
    let range = "";
    switch (s.type) {
      case "number":
      case "int":
        type = "number";
        range = `${s.type}${s.min !== undefined || s.max !== undefined ? ` ${s.min ?? "…"} to ${s.max ?? "…"}` : ""}`;
        break;
      case "boolean":
        type = "boolean";
        range = "boolean";
        break;
      case "color":
        type = "`#${string}`";
        range = "color";
        break;
      case "select":
        type = s.options.map((o) => JSON.stringify(o)).join(" | ");
        range = "select";
        break;
      default:
        type = "string";
        range = "string";
    }
    const doc = `${s.label ? `${s.label} · ` : ""}${range}, default ${JSON.stringify(s.default)}`;
    return `  /** ${doc.replace(/\*\//g, "* /")} */\n  ${ident(name)}?: ${type};`;
  });
  const clip = clips.length ? clips.map((c) => JSON.stringify(c)).join(" | ") : "never";
  return `// Types for ${path.basename(entry)} (${header.type}: ${header.name}), written by skap.
import type { AnimationClip, Object3D } from "three";

export interface Params {
${fields.join("\n")}
}
export type Clip = ${clip};

export interface Problem {
  level: "error" | "warning" | "note";
  message: string;
  file?: string;
  line?: number;
  column?: number;
}

export interface Asset {
  header: { format: number; type: string; name: string; tags: string[]; description?: string; author?: string; license?: string; units: "m" | "cm" | "mm"; budget: Record<string, number>; lods: number[] };
  /** The built asset, in metres. Add it to a scene. */
  root: Object3D;
  values: Required<Params>;
  clips: { name: Clip; duration: number; fps: number; loop: boolean }[];
  problems: Problem[];
  status: "ok" | "warn";
  buildMs: number;
  /** Rest pose, then the clip at time t (seconds); pose(null) is the rest pose. */
  pose(clip: Clip | null, t?: number): void;
  /** Keyframed clips for an AnimationMixer on root. */
  bake(names?: Clip[]): AnimationClip[];
  rebuild(values?: Params): Promise<Asset>;
}

export declare const asset: Asset["header"];
export declare const params: Record<keyof Params, unknown>;
export default function build(params: Required<Params>): Object3D | Promise<Object3D>;
/** Builds the asset; params left out take their defaults. Throws when the asset is broken. */
export declare function create(values?: Params): Promise<Asset>;
/** Like create(), but never throws: a broken asset comes back with its problems and a placeholder root. */
export declare function createSafe(values?: Params): Promise<{ status: "ok" | "warn" | "broken"; problems: Problem[]; asset: Asset | null; root: Object3D }>;
`;
}
