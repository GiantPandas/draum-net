/**
 * The libraries a game imports by name. The server serves them from the engine's own install, so a game folder needs
 * no package.json; a static build bundles the same ones. One list for the import map, the server's /lib routes, the
 * static check of a game's imports and the build's aliases.
 */
export interface Lib {
  /** The URL prefix under /lib/. */
  prefix: string;
  /** The npm package it comes from. */
  pkg: string;
  /** The files or folders of the package that are served. */
  allow: string[];
}

export const LIBS: Lib[] = [
  { prefix: "three", pkg: "three", allow: ["build/", "examples/jsm/"] },
  { prefix: "three-mesh-bvh", pkg: "three-mesh-bvh", allow: ["build/"] },
  { prefix: "three-bvh-csg", pkg: "three-bvh-csg", allow: ["build/"] },
  { prefix: "manifold-3d", pkg: "manifold-3d", allow: ["manifold.js", "manifold.wasm"] },
  { prefix: "rapier", pkg: "@dimforge/rapier3d-deterministic-compat", allow: ["dist/rapier.mjs"] },
  { prefix: "instanced-mesh", pkg: "@three.ez/instanced-mesh", allow: ["build/"] },
  { prefix: "bvh.js", pkg: "bvh.js", allow: ["build/"] },
  { prefix: "zzfx", pkg: "zzfx", allow: ["ZzFX.js"] },
  { prefix: "skap", pkg: "skap", allow: ["dist/lib/"] },
  // the engine itself, built into dist/lib
  { prefix: "draum", pkg: "draum", allow: [""] },
];

/** Bare import names → URLs: the page's import map. */
export const IMPORT_MAP: Record<string, string> = {
  three: "/lib/three/build/three.module.js",
  "three/addons/": "/lib/three/examples/jsm/",
  "three/examples/jsm/": "/lib/three/examples/jsm/",
  "three-mesh-bvh": "/lib/three-mesh-bvh/build/index.module.js",
  "three-bvh-csg": "/lib/three-bvh-csg/build/index.module.js",
  "manifold-3d": "/lib/manifold-3d/manifold.js",
  "@dimforge/rapier3d-deterministic-compat": "/lib/rapier/dist/rapier.mjs",
  // the usual Rapier name gets the deterministic build too: one physics world, same results everywhere
  "@dimforge/rapier3d-compat": "/lib/rapier/dist/rapier.mjs",
  "@three.ez/instanced-mesh": "/lib/instanced-mesh/build/index.js",
  "bvh.js": "/lib/bvh.js/build/index.js",
  zzfx: "/lib/zzfx/ZzFX.js",
  "skap/runtime": "/lib/skap/dist/lib/runtime.js",
  "skap/kit": "/lib/skap/dist/lib/kit.js",
  draum: "/lib/draum/draum.js",
  "draum/test": "/lib/draum/test.js",
  "draum/page": "/lib/draum/page.js",
};

/** The bare names a game's files may import (checked before anything runs). */
export function allowedImport(spec: string): boolean {
  if (spec in IMPORT_MAP) return true;
  return spec.startsWith("three/addons/") || spec.startsWith("three/examples/jsm/");
}
