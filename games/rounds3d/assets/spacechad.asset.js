// SpaceChad — imported from SpaceChad_actionforge_85_clips_fit_rigged_anim.glb by `draum skap import` on 2026-12-17.
// A rigged, skinned character: 84 keyframed clips, 11994 tris, 1 materials, 3 textures.
// The loop flag is guessed from each clip's name; fix it in spacechad.clips.js or per game.
// Regenerate after changing the GLB:  draum skap import "<the glb>" --out <folder> --name SpaceChad
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clips } from "./spacechad.clips.js";

export const asset = {
  format: 1,
  type: "character",
  name: "SpaceChad",
  tags: ["imported","rigged","animated"],
  budget: { triangles: 14400, materials: 2 },
};

export { clips };

export default async function build() {
  const buf = await (await fetch(new URL("./SpaceChad_actionforge_85_clips_fit_rigged_anim.glb", import.meta.url))).arrayBuffer();
  const gltf = await new GLTFLoader().parseAsync(buf, "");
  return gltf.scene;
}
