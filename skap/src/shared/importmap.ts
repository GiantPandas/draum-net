/**
 * The libraries a model (and the pages) import by name, as the server serves them from the installed npm packages.
 * One map for the render page, the viewer and the server's /lib routes.
 */
export const IMPORT_MAP: Record<string, string> = {
  three: "/lib/three/build/three.module.js",
  "three/addons/": "/lib/three/examples/jsm/",
  "three/examples/jsm/": "/lib/three/examples/jsm/",
  "three-mesh-bvh": "/lib/three-mesh-bvh/build/index.module.js",
  "three-bvh-csg": "/lib/three-bvh-csg/build/index.module.js",
  "manifold-3d": "/lib/manifold-3d/manifold.js",
  "skap/kit": "/lib/skap/kit.js",
};

/** The folders of each package the server exposes under /lib/<package>/. Nothing else of node_modules is served. */
export const LIB_FOLDERS: Record<string, string[]> = {
  three: ["build/", "examples/jsm/"],
  "three-mesh-bvh": ["build/"],
  "three-bvh-csg": ["build/"],
  "manifold-3d": ["manifold.js", "manifold.wasm"],
  // skap's own kit, built into dist/lib.
  skap: ["kit.js"],
};
