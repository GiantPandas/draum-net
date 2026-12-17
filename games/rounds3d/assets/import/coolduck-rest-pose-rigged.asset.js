// Coolduck-rest-pose-rigged — imported from coolduck_rest_pose_rigged.glb by `draum skap import` on 2026-12-17.
// A rigged, skinned character: no clips (rigged only), 11998 tris, 1 materials, 3 textures.
// The loop flag is guessed from each clip's name; fix it in coolduck-rest-pose-rigged.clips.js or per game.
// Regenerate after changing the GLB:  draum skap import "<the glb>" --out <folder> --name Coolduck-rest-pose-rigged
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clips } from "./coolduck-rest-pose-rigged.clips.js";

export const asset = {
  format: 1,
  type: "character",
  name: "Coolduck-rest-pose-rigged",
  tags: ["imported","rigged"],
  budget: { triangles: 14400, materials: 2 },
};

export { clips };

export default async function build() {
  const buf = await (await fetch(new URL("./coolduck_rest_pose_rigged.glb", import.meta.url))).arrayBuffer();
  const gltf = await new GLTFLoader().parseAsync(buf, "");
  return gltf.scene;
}
