/**
 * three gives every object a uuid made from Math.random. In the game page Math.random is the game's seeded stream, so
 * a decorative `new THREE.Object3D()` would use up the game's numbers. This transform of three.core.js makes its
 * generateUUID call the browser's own Math.random, taken when three.core.js loads: before the engine replaces it.
 */
export function patchThreeCore(code: string): string {
  const start = code.indexOf("function generateUUID() {");
  const end = start < 0 ? -1 : code.indexOf("\n}", start);
  const body = end < 0 ? "" : code.slice(start, end);
  const n = body.split("Math.random()").length - 1;
  if (n !== 4) throw new Error(`three.core.js: generateUUID has ${n} Math.random() calls, expected 4; update src/node/three-uuid.ts for this three version`);
  return `${code.slice(0, start)}const _draumNativeRandom = Math.random;\n${body.replaceAll("Math.random()", "_draumNativeRandom()")}${code.slice(end)}`;
}
