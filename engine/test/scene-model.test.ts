import { describe, expect, it } from "vitest";
import { callMap, mapTree, remapOps, scriptTemplate } from "../src/dev/scene/model.ts";
import type { TreeEntry } from "../src/dev/api.ts";
import { outline, type SceneOp } from "../src/node/scene-source.ts";

/**
 * The scene editor's model (src/dev/scene/model.ts): following calls from one text of a scene file into another, so a
 * retried edit and the selection stay on the node the person picked when the agent's write shifts lines.
 */

const FILE = "scenes/level.scene.js";
const SCENE = `import { node, Node3D } from 'draum';
import coin from './coin.scene.js';

export default node(Node3D, { name: 'Level' }, [
  // ---- coins ----
  node(coin, { name: 'Coin', position: [3, 1, 0] }),
  node(coin, { name: 'Coin', position: [5, 1, 0] }),
  node(coin, { name: 'Coin', position: [7, 1, 0] }),
  node(Node3D, {
    name: 'Box',
    position: [0, 2, 0],
  }, [
    node(Node3D, { name: 'A' }),
    node(Node3D, { name: 'B' }),
  ]),
]);
`;

const doc = (text: string) => ({ text, outline: outline(text, FILE) });
/** The id of the n-th call of a type with a name, in source order. */
const idOf = (d: ReturnType<typeof doc>, type: string, name: string, nth = 0) =>
  Object.values(d.outline.calls)
    .filter((c) => c.type.text === type && c.props.entries.some((e) => e.key === "name" && e.value === name))
    .sort((a, b) => a.start - b.start)[nth].id;

describe("callMap", () => {
  const before = doc(SCENE);

  it("moves a call with its line when the agent inserts a line above it; the sibling on the old line is not it", () => {
    const after = doc(SCENE.replace("  // ---- coins ----\n", "  // ---- coins ----\n  // placed by hand\n"));
    const third = idOf(before, "coin", "Coin", 2);
    const ids = callMap(before, after);
    expect(ids[third]).toBe(idOf(after, "coin", "Coin", 2));
    expect(ids[third]).not.toBe(third);
    expect(after.outline.calls[third].props.entries.find((e) => e.key === "position")!.value).toEqual([5, 1, 0]);
  });

  it("follows a call whose own line the agent changed, when the changed lines hold as many calls of its type", () => {
    const after = doc(SCENE.replace("position: [5, 1, 0]", "position: [6, 1, 0]"));
    expect(callMap(before, after)[idOf(before, "coin", "Coin", 1)]).toBe(idOf(after, "coin", "Coin", 1));
  });

  it("gives null for a call that went, and for one a move put elsewhere", () => {
    const second = idOf(before, "coin", "Coin", 1);
    const removed = doc(SCENE.replace("  node(coin, { name: 'Coin', position: [5, 1, 0] }),\n", ""));
    expect(callMap(before, removed)[second]).toBeNull();
    const line = "  node(coin, { name: 'Coin', position: [3, 1, 0] }),\n";
    const swapped = doc(SCENE.replace(line, "").replace("  node(coin, { name: 'Coin', position: [7, 1, 0] }),\n", `  node(coin, { name: 'Coin', position: [7, 1, 0] }),\n${line}`));
    const ids = callMap(before, swapped);
    // one of the two swapped lines is kept by the diff, the other one is a delete and an insert
    const first = ids[idOf(before, "coin", "Coin", 0)];
    const third = ids[idOf(before, "coin", "Coin", 2)];
    expect([first, third].filter((x) => x === null).length).toBe(1);
    if (first) expect(swapped.outline.calls[first].props.entries.find((e) => e.key === "position")!.value).toEqual([3, 1, 0]);
    if (third) expect(swapped.outline.calls[third].props.entries.find((e) => e.key === "position")!.value).toEqual([7, 1, 0]);
  });
});

describe("remapOps", () => {
  const before = doc(SCENE);

  it("rewrites a set op for the same call after the agent shifted lines", () => {
    const after = doc(SCENE.replace("  // ---- coins ----\n", "  // ---- coins ----\n  // placed by hand\n"));
    const op: SceneOp = { op: "set", id: idOf(before, "coin", "Coin", 2), key: "position", value: [99, 1, 0] };
    const r = remapOps([op], before, after)!;
    expect(r.ops).toEqual([{ ...op, id: idOf(after, "coin", "Coin", 2) }]);
  });

  it("refuses when the call itself changed, or went", () => {
    const op: SceneOp = { op: "set", id: idOf(before, "coin", "Coin", 1), key: "position", value: [99, 1, 0] };
    expect(remapOps([op], before, doc(SCENE.replace("position: [5, 1, 0]", "position: [6, 1, 0]")))).toBeNull();
    expect(remapOps([op], before, doc(SCENE.replace("  node(coin, { name: 'Coin', position: [5, 1, 0] }),\n", "")))).toBeNull();
  });

  it("applies to a parent whose children changed, unless the op has an index into them", () => {
    const after = doc(SCENE.replace("    node(Node3D, { name: 'B' }),\n", "    node(Node3D, { name: 'B' }),\n    node(Node3D, { name: 'C' }),\n"));
    const box = idOf(before, "Node3D", "Box");
    const add: SceneOp = { op: "add", parent: box, code: "node(Node3D, { name: 'D' })" };
    expect(remapOps([add], before, after)!.ops).toEqual([{ ...add, parent: idOf(after, "Node3D", "Box") }]);
    expect(remapOps([{ ...add, index: 1 }], before, after)).toBeNull();
    const move: SceneOp = { op: "move", id: idOf(before, "coin", "Coin", 0), parent: box, index: 2 };
    expect(remapOps([move], before, after)).toBeNull();
    expect(remapOps([move], before, doc(SCENE.replace("// ---- coins ----", "// ---- the coins ----")))!.ops).toEqual([move]);
  });
});

describe("mapTree", () => {
  it("maps a page made from an older text to the calls of the file as it is now", () => {
    const before = doc(SCENE);
    const after = doc(SCENE.replace("  // ---- coins ----\n", "  // ---- coins ----\n  // placed by hand\n"));
    const site = (id: string) => `${FILE}:${id}`;
    const coins = [0, 1, 2].map((i) => idOf(before, "coin", "Coin", i));
    const tree: TreeEntry = {
      id: 1,
      name: "root",
      type: "Node3D",
      sites: [],
      children: [
        { id: 2, name: "Level", type: "Node3D", sites: [site(before.outline.root!)], children: coins.map((c, i) => ({ id: 10 + i, name: "Coin", type: "Coin", sites: [site(c), "scenes/coin.scene.js:5:16"] })) },
      ],
    };
    const ids = callMap(before, after);
    const m = mapTree(tree, FILE, after.outline, ids);
    expect(m.get(12)!.call).toBe(idOf(after, "coin", "Coin", 2));
    expect(m.get(12)!.editable).toBe(true);
    // without the translation the third coin's old line is the second coin's now
    expect(mapTree(tree, FILE, after.outline).get(12)!.call).toBe(idOf(after, "coin", "Coin", 1));
    expect(m.get(1)!.own).toBe(false);
    expect(m.get(2)!.own).toBe(true);
  });
});

describe("scriptTemplate", () => {
  it("calls the base class's ready() and physicsProcess(), so a script it extends keeps working", () => {
    const t = scriptTemplate("PlayerScript", { name: "Player", importLine: "import { Player } from './player.js';" });
    expect(t).toContain("export class PlayerScript extends Player {");
    expect(t).toContain("super.ready();");
    expect(t).toContain("super.physicsProcess(dt);");
  });
});
