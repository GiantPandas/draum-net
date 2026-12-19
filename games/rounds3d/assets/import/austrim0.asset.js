// Austrim0 — imported from austrim0.glb by `draum skap import` on 2026-12-19.
// A rigged, skinned character: 20 keyframed clips, 490749 tris, 1 materials, 1 textures.
// The loop flag is guessed from each clip's name; fix it in austrim0.clips.js or per game.
// Regenerate after changing the GLB:  draum skap import "<the glb>" --out <folder> --name Austrim0
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clips } from "./austrim0.clips.js";

export const asset = {
  format: 1,
  type: "character",
  name: "Austrim0",
  tags: ["imported","rigged","animated"],
  budget: { triangles: 588900, materials: 2 },
};

export { clips };

export default async function build() {
  const buf = await (await fetch(new URL("./austrim0.glb", import.meta.url))).arrayBuffer();
  const gltf = await new GLTFLoader().parseAsync(buf, "");
  return gltf.scene;
}
