import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as acorn from "acorn";
import { describe, expect, it } from "vitest";
import { applyOps, formatValue, nodeCode, outline, SceneEditError, type Call, type Outline, type SceneOp } from "../src/node/scene-source.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Every real scene: [game folder, game-relative file]. */
function realScenes(): [string, string][] {
  const games = [
    ...readdirSync(path.join(ROOT, "examples")).map((g) => path.join(ROOT, "examples", g)),
    path.join(ROOT, "templates", "starter"),
    path.join(ROOT, "test", "fixtures", "engine"),
  ];
  const out: [string, string][] = [];
  for (const g of games) {
    let files: string[] = [];
    try {
      files = readdirSync(path.join(g, "scenes"));
    } catch {
      continue;
    }
    for (const f of files.filter((f) => f.endsWith(".scene.js")).sort()) out.push([g, `scenes/${f}`]);
  }
  return out;
}

function read(game: string, file: string) {
  return readFileSync(path.join(game, file), "utf8");
}

function parses(text: string) {
  acorn.parse(text, { ecmaVersion: "latest", sourceType: "module" });
}

function ok(text: string, file = "scenes/main.scene.js"): Outline {
  const o = outline(text, file);
  if (!o.ok) throw new Error(`does not parse: ${o.error?.line}:${o.error?.column} ${o.error?.message}\n${text}`);
  return o;
}

/** Applies ops and checks the result parses and outlines. */
function edit(text: string, ops: SceneOp[], file = "scenes/main.scene.js") {
  const r = applyOps(text, file, ops);
  parses(r.text);
  return { ...r, o: ok(r.text, file) };
}

/** The id of the call whose props say name: `name`. */
function named(o: Outline, name: string): string {
  const found = Object.values(o.calls).filter((c) => c.props.entries.some((e) => e.key === "name" && e.value === name));
  if (found.length !== 1) throw new Error(`${found.length} calls named ${name}`);
  return found[0].id;
}

function call(o: Outline, name: string): Call {
  return o.calls[named(o, name)];
}

function value(o: Outline, id: string, key: string): unknown {
  return o.calls[id].props.entries.find((e) => e.key === key)?.value;
}

/** The children of a call, by name (or type text when unnamed; expr/spread items by their text). */
function kids(o: Outline, id: string): string[] {
  return o.calls[id].children.items.map((it) => {
    if (it.kind !== "call") return it.text;
    const c = o.calls[it.id];
    return String(c.props.entries.find((e) => e.key === "name")?.value ?? c.type.text);
  });
}

function fails(fn: () => unknown): SceneEditError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(SceneEditError);
    return e as SceneEditError;
  }
  throw new Error("expected a SceneEditError");
}

/** The offset of a "line:col" id. */
function offsetOf(text: string, id: string): number {
  const [line, col] = id.split(":").map(Number);
  let off = 0;
  for (let l = 1; l < line; l++) off = text.indexOf("\n", off) + 1;
  return off + col - 1;
}

// ---- outline --------------------------------------------------------------------------------------------------

describe("outline of the real scenes", () => {
  const scenes = realScenes();

  it("finds the scenes", () => {
    const names = scenes.map(([g, f]) => `${path.basename(g)}/${f}`);
    expect(names).toContain("chest-run/scenes/level1.scene.js");
    expect(names).toContain("horde/scenes/arena.scene.js");
    expect(names).toContain("starter/scenes/main.scene.js");
    expect(scenes.length).toBeGreaterThanOrEqual(11);
  });

  it.each(scenes.map(([g, f]) => [`${path.basename(g)}/${f}`, g, f]))("%s: ids, ranges and tree links are consistent", (_label, game, file) => {
    const text = read(game, file);
    const o = ok(text, file);
    for (const c of Object.values(o.calls)) {
      expect(c.id).toMatch(/^\d+:\d+$/);
      expect(text.startsWith("node", offsetOf(text, c.id))).toBe(true);
      expect(text.slice(c.start, c.end)).toMatch(/\)$/);
      expect(text.slice(c.type.start, c.type.end)).toBe(c.type.text);
      if (c.props.kind !== "none") expect(text.slice(c.props.start, c.props.end)).toMatch(c.props.kind === "object" ? /^\{[\s\S]*\}$/ : /./);
      for (const e of c.props.entries) {
        expect(text.slice(e.valueStart, e.valueEnd)).toBe(e.valueText);
        if ("value" in e) expect(new Function(`return (${e.valueText})`)()).toEqual(e.value);
      }
      for (const it of c.children.items) if (it.kind === "call") expect(o.calls[it.id].parent).toBe(c.id);
      if (c.parent) expect(o.calls[c.parent].children.items.some((it) => it.kind === "call" && it.id === c.id)).toBe(true);
      if (c.inTree) expect(c.parent === null ? c.id === o.root : o.calls[c.parent].inTree).toBe(true);
      expect(c.editable).toBe(c.inTree && c.props.kind !== "expr");
      if (!c.editable) expect(c.reason).toBeTruthy();
      else expect(c.reason).toBeUndefined();
    }
    if (o.root) expect(o.calls[o.root].parent).toBeNull();
  });

  it("chest-run level1: literal calls are editable, helper-made ones are not", () => {
    const file = "scenes/level1.scene.js";
    const text = read(path.join(ROOT, "examples/chest-run"), file);
    const o = ok(text, file);
    const root = o.calls[o.root!];
    expect(o.root).toBe("65:16");
    expect(root.type).toMatchObject({ text: "Level", name: "Level", kind: "identifier", import: { from: "../scripts/level.js", path: "scripts/level.js", imported: "Level" } });
    expect(root.editable).toBe(true);

    const player = call(o, "Player");
    expect(player.editable).toBe(true);
    expect(player.parent).toBe(o.root);
    expect(player.type.import).toEqual({ from: "../scripts/player.js", path: "scripts/player.js", imported: "Player" });
    expect(value(o, player.id, "position")).toEqual([0, 1, 0]);
    expect(value(o, player.id, "stepHeight")).toBe(0.5);
    expect(kids(o, player.id)).toEqual(["CollisionShape3D", "Model"]);
    const model = o.calls[(player.children.items[1] as { id: string }).id];
    const rot = model.props.entries.find((e) => e.key === "rotation")!;
    expect(rot.valueText).toBe("[0, Math.PI / 2, 0]");
    expect("value" in rot).toBe(false);

    // the ground blocks come from ground(): the calls inside it are not in the tree, and the root lists the helper calls as expressions
    const helper = text.indexOf("function ground(");
    const helperEnd = text.indexOf("\n}\n", helper);
    const inHelper = Object.values(o.calls).filter((c) => c.start > helper && c.end < helperEnd);
    expect(inHelper.length).toBe(4);
    for (const c of inHelper) expect(c).toMatchObject({ inTree: false, editable: false, reason: "made in a loop or a helper function" });
    expect(root.children.items).toContainEqual(expect.objectContaining({ kind: "expr", text: "ground('Ground1', -8, 12)" }));
    expect(root.children.items).toContainEqual(expect.objectContaining({ kind: "expr", text: "tree(-4, -1.3, 1.1)" }));

    // sub-scene instances: the type is the imported scene
    const coins = Object.values(o.calls).filter((c) => c.type.text === "coin");
    expect(coins.length).toBe(14);
    for (const c of coins) {
      expect(c.type.import).toEqual({ from: "./coin.scene.js", path: "scenes/coin.scene.js", imported: "default" });
      expect(c.editable).toBe(true);
    }
    expect(o.imports.find((im) => im.default === "checkpoint")).toMatchObject({ from: "./checkpoint.scene.js", path: "scenes/checkpoint.scene.js" });
    const idv = o.imports.find((im) => im.from === "draum")!;
    expect(idv.names.map((n) => n.local)).toContain("WorldEnvironment");
    expect(o.imports.find((im) => im.from === "three")).toMatchObject({ namespace: "THREE", path: null });

    // a multi-line props object
    const env = Object.values(o.calls).find((c) => c.type.text === "WorldEnvironment")!;
    expect(env.props.entries.map((e) => e.key)).toEqual(["background", "ambientColor", "groundColor", "ambientEnergy", "fog", "environment", "exposure"]);
    expect(value(o, env.id, "fog")).toEqual({ color: "#cfe6f5", near: 45, far: 160 });
    const water = call(o, "Water");
    expect(water.editable).toBe(true);
    expect("value" in water.props.entries.find((e) => e.key === "mesh")!).toBe(false);
  });

  it("horde: a scene made by a function has no root and nothing editable", () => {
    const game = path.join(ROOT, "examples/horde");
    const arena = ok(read(game, "scenes/arena.scene.js"), "scenes/arena.scene.js");
    expect(arena.root).toBeNull();
    const calls = Object.values(arena.calls);
    expect(calls.length).toBeGreaterThan(10);
    for (const c of calls) expect(c).toMatchObject({ inTree: false, editable: false, reason: "made in a loop or a helper function" });
    // the pillars come from a map inside a spread
    const pillar = calls.find((c) => c.type.text === "pillar")!;
    expect(pillar.type.import).toMatchObject({ path: "scenes/pillar.scene.js", imported: "default" });
    const top = calls.find((c) => c.type.text === "Arena")!;
    expect(top.children.items.find((it) => it.kind === "spread")).toMatchObject({ text: expect.stringContaining("pillars.map(") });
    // spreads in props
    const horde = calls.find((c) => c.type.text === "Horde")!;
    expect(horde.props.spread).toBe(true);
    expect(horde.props.entries.map((e) => e.key)).toEqual(["name", "src", "count", "params"]);

    const stress = ok(read(game, "scenes/stress.scene.js"), "scenes/stress.scene.js");
    expect(stress.root).toBeNull();
    expect(stress.calls).toEqual({});
    expect(stress.imports).toEqual([expect.objectContaining({ from: "./arena.scene.js", path: "scenes/arena.scene.js", names: [{ imported: "arena", local: "arena" }] })]);

    const pillarScene = ok(read(game, "scenes/pillar.scene.js"), "scenes/pillar.scene.js");
    expect(kids(pillarScene, pillarScene.root!)).toEqual(["CollisionShape3D", "Plinth", "Shaft", "Capital"]);
    expect(Object.values(pillarScene.calls).every((c) => c.editable)).toBe(true);
  });

  it("starter: every call is editable", () => {
    const o = ok(read(path.join(ROOT, "templates/starter"), "scenes/main.scene.js"));
    expect(Object.values(o.calls).every((c) => c.editable)).toBe(true);
    expect(kids(o, o.root!)).toEqual(expect.arrayContaining(["Ground", "Step", "Player", "Coin1", "Coin2", "Coin3", "Camera"]));
    expect(call(o, "Coin2").type.import).toMatchObject({ path: "scenes/coin.scene.js", imported: "default" });
  });

  it("reports a parse error with its place", () => {
    const o = outline("import { node } from 'draum';\nexport default node(Node3D, {\n", "scenes/x.scene.js");
    expect(o.ok).toBe(false);
    expect(o.error).toMatchObject({ line: 3, column: 1 });
    expect(o.error!.message).not.toMatch(/\(\d+:\d+\)$/);
    const e = fails(() => applyOps("export default node(", "scenes/x.scene.js", []));
    expect(e.code).toBe("parse");
  });

  it("knows other reasons and shapes", () => {
    const text = `import { node, Node3D } from 'draum';
const props = { name: 'P' };
const lamp = node(Node3D, { name: 'Lamp' });
for (const i of [1]) node(Node3D, { name: 'Loop' });
export default node(Node3D, { name: 'Main' }, [
  node(Node3D, props),
  lamp,
  ...[node(Node3D, { name: 'InSpread' })],
  true ? node(Node3D, { name: 'InTernary' }) : null,
  node(Node3D, { name: 'Kids' }, kidsList()),
  node(...args),
]);
function kidsList() { return []; }
`;
    const o = ok(text);
    const byText = (t: string) => Object.values(o.calls).find((c) => text.slice(c.start, c.end) === t)!;
    expect(byText("node(Node3D, props)")).toMatchObject({ inTree: true, editable: false, reason: "its props are not an object literal", props: { kind: "expr" } });
    expect(call(o, "Lamp")).toMatchObject({ inTree: false, reason: expect.stringContaining("not in a children list") });
    expect(call(o, "Loop")).toMatchObject({ inTree: false, reason: "made in a loop or a helper function" });
    expect(call(o, "InSpread").inTree).toBe(false);
    expect(call(o, "InTernary").inTree).toBe(false);
    expect(call(o, "Kids")).toMatchObject({ editable: true, children: { kind: "expr", items: [] } });
    expect(byText("node(...args)")).toMatchObject({ editable: false, reason: "its arguments use a spread" });
    expect(kids(o, o.root!).slice(1, 4)).toEqual(["lamp", "...[node(Node3D, { name: 'InSpread' })]", "true ? node(Node3D, { name: 'InTernary' }) : null"]);
    expect(o.calls[o.root!].children.items[2].kind).toBe("spread");

    const noRoot = ok(`import { node, Node3D } from 'draum';\nconst s = node(Node3D);\nexport default s;\n`);
    expect(Object.values(noRoot.calls)[0].reason).toBe("the file does not `export default node(…)`");
  });

  it("recognises node only as draum's node: aliases and namespaces count, other functions do not", () => {
    const text = `import { node as n, Node3D } from 'draum';
import * as idv from 'draum';
import { node } from './my-helpers.js';
export default n(Node3D, {}, [idv.node(idv.Node3D, { name: 'Member' }), node(Node3D, { name: 'NotOurs' }), other.node(Node3D)]);
`;
    const o = ok(text);
    expect(Object.keys(o.calls)).toEqual(["4:16", "4:35"]);
    expect(o.calls["4:35"].type).toMatchObject({ kind: "member", name: "Node3D", text: "idv.Node3D", import: { from: "draum", imported: "Node3D" } });
    expect(kids(o, o.root!)).toEqual(["Member", "node(Node3D, { name: 'NotOurs' })", "other.node(Node3D)"]);
  });
});

// ---- ids are V8's stack positions ------------------------------------------------------------------------------

describe("ids are the positions V8 reports for the call", () => {
  it("matches new Error().stack in node for every shape of call", () => {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "draum-sites-")));
    const pkg = path.join(dir, "node_modules", "draum");
    mkdirSync(pkg, { recursive: true });
    mkdirSync(path.join(dir, "scenes", "levels"), { recursive: true });
    writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "draum", type: "module", exports: "./index.js" }));
    writeFileSync(
      path.join(pkg, "index.js"),
      `export const sites = [];
export function node(type, props = {}, children = []) {
  const frame = new Error().stack.split("\\n").slice(1).find((l) => !l.includes("/node_modules/draum/"));
  const m = /(file:\\/\\/[^\\s)]+):(\\d+):(\\d+)/.exec(frame);
  sites.push([m[1], m[2] + ":" + m[3]]);
  return { isScene: true, type, props, children };
}
export class Node3D {}
export class MeshInstance3D extends Node3D {}
`,
    );
    const files: Record<string, string> = {
      "scenes/coin.scene.js": `import { node, Node3D } from 'draum';
export default node(Node3D, { groups: ['coin'] }, [
  node(Node3D),
]);
`,
      "scenes/main.scene.js": `// a header comment
import { node, Node3D, MeshInstance3D } from 'draum';
import * as idv from 'draum';
import { node as n } from 'draum';
import coin from './coin.scene.js';
import level from './levels/one.scene.js';

const lamp = () => node(Node3D, { name: 'Lamp' });
function wall(name) {
  return node(Node3D, { name }, [
    node(MeshInstance3D),
  ]);
}

export default node(Node3D, { name: 'Main' }, [
  node(MeshInstance3D, { name: 'A', position: [0, 1, 0] }),
  node(
    MeshInstance3D,
    {
      name: 'Multi',
    },
  ),
  node
    (Node3D),
  idv.node(Node3D, { name: 'Member' }),
  idv
    .node(Node3D, { name: 'MemberMultiline' }),
  n(Node3D, { name: 'Alias' }),
  ...[1, 2, 3].map((i) => node(Node3D, { name: \`M\${i}\` })),
  wall('W1'), wall('W2'),
  lamp(),
  node(coin, { name: 'Coin' }), node(coin, { name: 'Coin2' }),
  /* inline comment */ node(Node3D, { name: 'AfterComment' }, [node(MeshInstance3D, {}, [node(Node3D)])]),
	node(Node3D, { name: 'Tab' }),
  /* 🙂 é */ node(Node3D, { name: 'Emoji' }),
  node(level),
]);
`,
      "scenes/levels/one.scene.js": `import { node, Node3D } from 'draum';

export default node(Node3D, { name: 'One' }, [node(Node3D, { name: 'Deep' }), node(Node3D, { name: 'Deeper' })]);
`,
      "run.mjs": `import { sites } from 'draum';
await import('./scenes/main.scene.js');
console.log(JSON.stringify(sites));
`,
    };
    for (const [f, t] of Object.entries(files)) writeFileSync(path.join(dir, f), t);
    const out = execFileSync(process.execPath, [path.join(dir, "run.mjs")], { cwd: dir, encoding: "utf8" });
    const sites: [string, string][] = JSON.parse(out);
    const byFile = new Map<string, string[]>();
    for (const [url, id] of sites) {
      const rel = path.relative(dir, fileURLToPath(url)).split(path.sep).join("/");
      byFile.set(rel, [...(byFile.get(rel) ?? []), id]);
    }
    expect([...byFile.keys()].sort()).toEqual(["scenes/coin.scene.js", "scenes/levels/one.scene.js", "scenes/main.scene.js"]);
    for (const [file, ids] of byFile) {
      const o = ok(files[file], file);
      // every call ran, so the recorded positions are exactly the outline's ids
      expect([...new Set(ids)].sort()).toEqual(Object.keys(o.calls).sort());
    }
    const main = ok(files["scenes/main.scene.js"], "scenes/main.scene.js");
    const mainIds = byFile.get("scenes/main.scene.js")!;
    const count = (id: string) => mainIds.filter((x) => x === id).length;
    // a call inside .map(...) gives one id for every node it made; a helper called twice, two
    const mapped = Object.values(main.calls).find((c) => c.type.text === "Node3D" && c.props.entries[0]?.valueText.startsWith("`M"))!;
    expect(count(mapped.id)).toBe(3);
    expect(mapped.reason).toBe("made in a loop or a helper function");
    const wallCalls = Object.values(main.calls).filter((c) => c.reason && files["scenes/main.scene.js"].slice(c.start, c.end).includes("name }"));
    expect(wallCalls.length).toBe(1);
    expect(count(wallCalls[0].id)).toBe(2);
    expect(main.root).toBe("15:16");
    expect(named(main, "Member")).toBe("25:7");
    expect(named(main, "MemberMultiline")).toBe("27:6");
    expect(named(main, "Multi")).toBe("17:3");
    expect(named(main, "Alias")).toBe("28:3");
    expect(named(main, "Tab")).toBe("34:2");
    expect(call(main, "Emoji").editable).toBe(true);
    expect(main.calls["23:3"]).toMatchObject({ type: { text: "Node3D" }, props: { kind: "none" } });
    expect(kids(main, main.root!)).toContain("level");
    expect(main.calls[named(main, "AfterComment")].editable).toBe(true);
  });
});

// ---- set ------------------------------------------------------------------------------------------------------

const ONE = `import { node, Node3D, MeshInstance3D } from 'draum';

export default node(Node3D, { name: 'Main' }, [node(MeshInstance3D, { name: 'A', position: [0, 1, 0] }), node(Node3D, { name: 'B' }), node(Node3D, { name: 'C' })]);
`;

const MULTI = `import { node, Node3D, MeshInstance3D } from 'draum';
import { Player } from '../scripts/player.js';

export default node(Node3D, { name: 'Main' }, [
  // the player
  node(Player, { name: 'Player', position: [0, 1, 0] }, [
    node(MeshInstance3D, { name: 'Body' }),
  ]),
  node(Node3D, {
    name: 'Env',
    energy: 1, // bright
  }),
  node(Node3D, { name: 'Empty' }, []),
  node(Node3D),
  node(Node3D, { name: 'Last' }),
]);
`;

const BARE = `import { node, Node3D } from "draum"

export default node(Node3D, { name: "Main" }, [
  node(Node3D, { name: "A" }),
  node(Node3D, {
    name: "B",
    size: 2
  }),
  node(Node3D, { name: "C" })
])
`;

describe("set", () => {
  it("replaces a value in place and keeps everything else", () => {
    const o = ok(ONE);
    const r = edit(ONE, [{ op: "set", id: named(o, "A"), key: "position", value: [1.5, -2, 3.14159] }]);
    expect(r.text).toBe(ONE.replace("position: [0, 1, 0]", "position: [1.5, -2, 3.1416]"));
    expect(value(r.o, named(r.o, "A"), "position")).toEqual([1.5, -2, 3.1416]);
    expect(r.results).toEqual([{ op: "set", id: named(r.o, "A"), changed: true }]);
  });

  it("inserts into a one-line object before the brace", () => {
    const o = ok(ONE);
    const r = edit(ONE, [{ op: "set", id: named(o, "B"), key: "visible", value: false }]);
    expect(r.text).toBe(ONE.replace("{ name: 'B' }", "{ name: 'B', visible: false }"));
  });

  it("inserts into a multi-line object on a new line, after a trailing comment, with the trailing comma", () => {
    const o = ok(MULTI);
    const r = edit(MULTI, [{ op: "set", id: named(o, "Env"), key: "color", value: "#ffcc00" }]);
    expect(r.text).toBe(MULTI.replace("    energy: 1, // bright\n", "    energy: 1, // bright\n    color: '#ffcc00',\n"));
    expect(value(r.o, named(r.o, "Env"), "color")).toBe("#ffcc00");
  });

  it("follows a file without trailing commas, in its quote style", () => {
    const o = ok(BARE);
    const r = edit(BARE, [{ op: "set", id: named(o, "B"), key: "label", value: "it's \"x\"" }]);
    expect(r.text).toBe(BARE.replace('    size: 2\n', '    size: 2,\n    label: "it\'s \\"x\\""\n'));
    expect(value(r.o, named(r.o, "B"), "label")).toBe('it\'s "x"');
  });

  it("adds the props when they are missing, and fills an empty object", () => {
    const o = ok(MULTI);
    const bare = Object.values(o.calls).find((c) => c.props.kind === "none" && c.parent === o.root)!;
    const r = edit(MULTI, [{ op: "set", id: bare.id, key: "name", value: "Named" }]);
    expect(r.text).toBe(MULTI.replace("  node(Node3D),\n", "  node(Node3D, { name: 'Named' }),\n"));
    const empty = `import { node, Node3D } from 'draum';\nexport default node(Node3D, {});\n`;
    const r2 = edit(empty, [{ op: "set", id: ok(empty).root!, key: "scale", value: 2 }]);
    expect(r2.text).toBe(`import { node, Node3D } from 'draum';\nexport default node(Node3D, { scale: 2 });\n`);
    const none = `import { node, Node3D } from 'draum';\nexport default node(Node3D);\n`;
    expect(edit(none, [{ op: "set", id: "2:16", key: "name", value: "R" }]).text).toBe(`import { node, Node3D } from 'draum';\nexport default node(Node3D, { name: 'R' });\n`);
  });

  it("writes params objects and vectors as literals, keys unquoted when they can be", () => {
    const o = ok(MULTI);
    const params = { cloth: "#7d1a17", size: 0.30000000000000004, "two words": true, nested: { a: [1, 2], b: null }, empty: {} };
    const r = edit(MULTI, [
      { op: "set", id: named(o, "Body"), key: "params", value: params },
      { op: "set", id: named(o, "Body"), key: "scale", value: [2, 2, 2] },
    ]);
    expect(r.text).toContain(
      "node(MeshInstance3D, { name: 'Body', params: { cloth: '#7d1a17', size: 0.3, 'two words': true, nested: { a: [1, 2], b: null }, empty: {} }, scale: [2, 2, 2] })",
    );
    expect(value(r.o, named(r.o, "Body"), "params")).toEqual({ ...params, size: 0.3 });
    // replacing a whole multi-line value
    const r2 = edit(r.text, [{ op: "set", id: named(r.o, "Body"), key: "params", value: { cloth: "#000" } }]);
    expect(value(r2.o, named(r2.o, "Body"), "params")).toEqual({ cloth: "#000" });
  });

  it("replaces a shorthand or method property whole, and quoted keys keep their quotes", () => {
    const text = `import { node, Node3D } from 'draum';\nconst name = 'X';\nexport default node(Node3D, { name, 'my-key': 1, get g() { return 1; } });\n`;
    const id = ok(text).root!;
    const r = edit(text, [
      { op: "set", id, key: "name", value: "Y" },
      { op: "set", id, key: "my-key", value: 2 },
      { op: "set", id, key: "g", value: 3 },
      { op: "set", id, key: "new-key", value: 4 },
    ]);
    expect(r.text).toContain("node(Node3D, { name: 'Y', 'my-key': 2, g: 3, 'new-key': 4 })");
  });

  it("sets after a spread so the new value wins, and changes the last of repeated keys", () => {
    const text = `import { node, Node3D } from 'draum';\nconst sun = {};\nexport default node(Node3D, { name: 'A', ...sun, name: 'B' });\n`;
    const id = ok(text).root!;
    expect(ok(text).calls[id].props.spread).toBe(true);
    const r = edit(text, [
      { op: "set", id, key: "name", value: "C" },
      { op: "set", id, key: "energy", value: 2 },
    ]);
    expect(r.text).toContain("{ name: 'A', ...sun, name: 'C', energy: 2 }");
  });

  it("does nothing when the value is already written so", () => {
    const o = ok(ONE);
    const r = edit(ONE, [{ op: "set", id: named(o, "A"), key: "position", value: [0, 1, 0] }]);
    expect(r.text).toBe(ONE);
    expect(r.results[0].changed).toBe(false);
  });

  it("refuses values that are not literals", () => {
    const o = ok(ONE);
    for (const v of [NaN, Infinity, undefined, new Date(), () => 1, { a: undefined }]) {
      expect(fails(() => applyOps(ONE, "scenes/main.scene.js", [{ op: "set", id: named(o, "A"), key: "k", value: v }])).code).toBe("bad-value");
    }
  });

  it("refuses helper-made, map-made and non-object-props calls with the reason", () => {
    const text = read(path.join(ROOT, "examples/chest-run"), "scenes/level1.scene.js");
    const o = ok(text, "scenes/level1.scene.js");
    const helperMade = Object.values(o.calls).find((c) => !c.inTree)!;
    const e = fails(() => applyOps(text, "scenes/level1.scene.js", [{ op: "set", id: helperMade.id, key: "name", value: "X" }]));
    expect(e).toMatchObject({ code: "not-editable", index: 0 });
    expect(e.message).toContain("made in a loop or a helper function");

    const horde = read(path.join(ROOT, "examples/horde"), "scenes/arena.scene.js");
    const ho = ok(horde, "scenes/arena.scene.js");
    const mapMade = Object.values(ho.calls).find((c) => c.type.text === "pillar")!;
    expect(fails(() => applyOps(horde, "scenes/arena.scene.js", [{ op: "set", id: mapMade.id, key: "name", value: "X" }])).message).toContain(
      "made in a loop or a helper function",
    );

    const exprProps = `import { node, Node3D } from 'draum';\nconst p = {};\nexport default node(Node3D, {}, [node(Node3D, p)]);\n`;
    const id = Object.values(ok(exprProps).calls).find((c) => c.props.kind === "expr")!.id;
    expect(fails(() => applyOps(exprProps, "scenes/main.scene.js", [{ op: "set", id, key: "a", value: 1 }])).message).toContain("its props are not an object literal");
    expect(fails(() => applyOps(ONE, "scenes/main.scene.js", [{ op: "set", id: "99:1", key: "a", value: 1 }])).code).toBe("not-found");
  });
});

// ---- unset ----------------------------------------------------------------------------------------------------

describe("unset", () => {
  it("removes a property with its comma on one line (first, middle, last, only)", () => {
    const text = `import { node, Node3D } from 'draum';\nexport default node(Node3D, { a: 1, b: 2, c: 3 }, [node(Node3D, { only: 1 })]);\n`;
    const o = ok(text);
    const child = (o.calls[o.root!].children.items[0] as { id: string }).id;
    const cases: [string, string, string][] = [
      [o.root!, "a", "{ b: 2, c: 3 }"],
      [o.root!, "b", "{ a: 1, c: 3 }"],
      [o.root!, "c", "{ a: 1, b: 2 }"],
      [child, "only", "node(Node3D, {})"],
    ];
    for (const [id, key, want] of cases) {
      const r = edit(text, [{ op: "unset", id, key }]);
      expect(r.text).toContain(want);
      expect(r.o.calls[r.ids[id]!].props.entries.some((e) => e.key === key)).toBe(false);
    }
  });

  it("removes a property's line in a multi-line object, comment and all", () => {
    const o = ok(MULTI);
    const r = edit(MULTI, [{ op: "unset", id: named(o, "Env"), key: "energy" }]);
    expect(r.text).toBe(MULTI.replace("    energy: 1, // bright\n", ""));
    const r2 = edit(MULTI, [{ op: "unset", id: named(o, "Env"), key: "name" }]);
    expect(r2.text).toBe(MULTI.replace("    name: 'Env',\n", ""));
  });

  it("keeps a file's no-trailing-comma style when the last property goes", () => {
    const o = ok(BARE);
    const r = edit(BARE, [{ op: "unset", id: named(o, "B"), key: "size" }]);
    expect(r.text).toBe(BARE.replace('    name: "B",\n    size: 2\n', '    name: "B"\n'));
  });

  it("removes every copy of a repeated key, and is a no-op for a missing key", () => {
    const text = `import { node, Node3D } from 'draum';\nexport default node(Node3D, {\n  a: 1,\n  b: 2,\n  a: 3,\n});\n`;
    const r = edit(text, [{ op: "unset", id: "2:16", key: "a" }]);
    expect(r.text).toBe(`import { node, Node3D } from 'draum';\nexport default node(Node3D, {\n  b: 2,\n});\n`);
    const r2 = edit(text, [{ op: "unset", id: "2:16", key: "zzz" }]);
    expect(r2.text).toBe(text);
    expect(r2.results[0].changed).toBe(false);
  });
});

// ---- add ------------------------------------------------------------------------------------------------------

describe("add", () => {
  it("appends to a multi-line children list at the siblings' indent with a trailing comma", () => {
    const o = ok(MULTI);
    const r = edit(MULTI, [{ op: "add", parent: o.root!, code: "node(Node3D, { name: 'New' })" }]);
    expect(r.text).toBe(MULTI.replace("  node(Node3D, { name: 'Last' }),\n", "  node(Node3D, { name: 'Last' }),\n  node(Node3D, { name: 'New' }),\n"));
    expect(kids(r.o, r.o.root!).at(-1)).toBe("New");
    expect(r.results[0].id).toBe(named(r.o, "New"));
  });

  it("inserts at an index: first (above the first item's comment), middle", () => {
    const o = ok(MULTI);
    const at = (index: number) => edit(MULTI, [{ op: "add", parent: o.root!, index, code: "node(Node3D, { name: 'New' })" }]);
    const r0 = at(0);
    expect(r0.text).toBe(MULTI.replace("  // the player\n", "  node(Node3D, { name: 'New' }),\n  // the player\n"));
    expect(kids(r0.o, r0.o.root!)[0]).toBe("New");
    const r2 = at(2);
    expect(kids(r2.o, r2.o.root!)).toEqual(["Player", "Env", "New", "Empty", "Node3D", "Last"]);
    expect(r2.text).toContain("  }),\n  node(Node3D, { name: 'New' }),\n  node(Node3D, { name: 'Empty' }, []),\n");
  });

  it("appends to a one-line list and inserts into one", () => {
    const o = ok(ONE);
    const r = edit(ONE, [{ op: "add", parent: o.root!, code: "node(Node3D, { name: 'D' })" }]);
    expect(r.text).toBe(ONE.replace("node(Node3D, { name: 'C' })]", "node(Node3D, { name: 'C' }), node(Node3D, { name: 'D' })]"));
    const r1 = edit(ONE, [{ op: "add", parent: o.root!, index: 1, code: "node(Node3D, { name: 'D' })" }]);
    expect(kids(r1.o, r1.o.root!)).toEqual(["A", "D", "B", "C"]);
    expect(r1.text).toContain("node(Node3D, { name: 'D' }), node(Node3D, { name: 'B' })");
  });

  it("follows a no-trailing-comma list", () => {
    const o = ok(BARE);
    const r = edit(BARE, [{ op: "add", parent: o.root!, code: 'node(Node3D, { name: "D" })' }]);
    expect(r.text).toBe(BARE.replace('  node(Node3D, { name: "C" })\n', '  node(Node3D, { name: "C" }),\n  node(Node3D, { name: "D" })\n'));
  });

  it("fills an empty list and creates missing children (and props) as a multi-line list", () => {
    const o = ok(MULTI);
    const r = edit(MULTI, [{ op: "add", parent: named(o, "Empty"), code: "node(Node3D, { name: 'Kid' })" }]);
    expect(r.text).toContain("  node(Node3D, { name: 'Empty' }, [\n    node(Node3D, { name: 'Kid' }),\n  ]),\n");
    expect(kids(r.o, named(r.o, "Empty"))).toEqual(["Kid"]);
    const last = edit(MULTI, [{ op: "add", parent: named(o, "Last"), code: "node(Node3D, { name: 'Kid' })" }]);
    expect(last.text).toContain("  node(Node3D, { name: 'Last' }, [\n    node(Node3D, { name: 'Kid' }),\n  ]),\n]);");
    const bare = Object.values(o.calls).find((c) => c.props.kind === "none")!;
    const none = edit(MULTI, [{ op: "add", parent: bare.id, code: "node(Node3D, { name: 'Kid' })" }]);
    expect(none.text).toContain("  node(Node3D, {}, [\n    node(Node3D, { name: 'Kid' }),\n  ]),\n");
    expect(none.o.calls[none.ids[bare.id]!].editable).toBe(true);
    // the root of a one-line scene
    const flat = `import { node, Node3D } from 'draum';\nexport default node(Node3D, { name: 'R' });\n`;
    expect(edit(flat, [{ op: "add", parent: "2:16", code: "node(Node3D)" }]).text).toBe(
      `import { node, Node3D } from 'draum';\nexport default node(Node3D, { name: 'R' }, [\n  node(Node3D),\n]);\n`,
    );
  });

  it("indents multi-line code where it lands, using the file's indent", () => {
    const tabs = `import { node, Node3D } from 'draum';\nexport default node(Node3D, {}, [\n\tnode(Node3D, {}, [\n\t\tnode(Node3D),\n\t]),\n]);\n`;
    const o = ok(tabs);
    const inner = (o.calls[o.root!].children.items[0] as { id: string }).id;
    const r = edit(tabs, [{ op: "add", parent: inner, code: "node(Node3D, {\n\tname: 'M',\n})" }]);
    expect(r.text).toBe(`import { node, Node3D } from 'draum';\nexport default node(Node3D, {}, [\n\tnode(Node3D, {}, [\n\t\tnode(Node3D),\n\t\tnode(Node3D, {\n\t\t\tname: 'M',\n\t\t}),\n\t]),\n]);\n`);
    const r2 = edit(r.text, [{ op: "add", parent: named(r.o, "M"), code: "node(Node3D)" }]);
    expect(r2.text).toContain("\t\tnode(Node3D, {\n\t\t\tname: 'M',\n\t\t}, [\n\t\t\tnode(Node3D),\n\t\t]),\n");
  });

  it("adds an import to the existing draum import, keeping a multi-line import's layout", () => {
    const file = "scenes/level1.scene.js";
    const text = read(path.join(ROOT, "examples/chest-run"), file);
    const o = ok(text, file);
    const r = edit(text, [{ op: "add", parent: named(o, "Lift"), code: "node(Timer, { name: 'Clock' })", imports: [{ name: "Timer", from: "draum" }] }], file);
    expect(r.text).toContain("  node, Node3D, Asset, StaticBody3D, CollisionShape3D, MeshInstance3D, DirectionalLight3D, OmniLight3D, WorldEnvironment, Timer,\n} from 'draum';");
    expect(r.o.imports.find((im) => im.from === "draum")!.names.map((n) => n.local)).toContain("Timer");
    expect(kids(r.o, named(r.o, "Lift")).at(-1)).toBe("Clock");
    expect(r.text).toContain("    node(MeshInstance3D, { mesh: box(3.1, 0.14, 0.16), material: iron, position: [0, -0.15, -1.1] }),\n    node(Timer, { name: 'Clock' }),\n  ]),");
    // everything above the import's end and below the insert is untouched
    const before = text.split("\n");
    const after = r.text.split("\n");
    expect(after.length).toBe(before.length + 1);
    expect(after.slice(0, 3)).toEqual(before.slice(0, 3));
    expect(after.slice(100)).toEqual(before.slice(99));
    // already imported: nothing added
    const again = edit(r.text, [{ op: "add", parent: named(r.o, "Lift"), code: "node(Timer)", imports: [{ name: "Timer", from: "draum" }] }], file);
    expect(again.o.imports.flatMap((im) => im.names).filter((n) => n.local === "Timer").length).toBe(1);
    expect(again.text.slice(0, again.text.indexOf("} from 'draum';"))).toBe(r.text.slice(0, r.text.indexOf("} from 'draum';")));
  });

  it("adds new relative imports from a nested scene, grouped and never twice", () => {
    const file = "scenes/levels/forest.scene.js";
    const text = `import { node, Node3D } from 'draum';\nimport * as THREE from 'three';\n\nexport default node(Node3D, { name: 'Forest' }, [\n  node(Node3D, { name: 'A' }),\n]);\n`;
    const o = ok(text, file);
    const ops: SceneOp[] = [
      { op: "add", parent: o.root!, code: "node(Bat, { name: 'Bat' })", imports: [{ name: "Bat", from: "scripts/enemies.js" }, { name: "Wolf", from: "scripts/enemies.js" }] },
      { op: "add", parent: o.root!, code: "node(Wolf, { name: 'Wolf' })", imports: [{ name: "Wolf", from: "scripts/enemies.js" }] },
      { op: "add", parent: o.root!, code: "node(coin, { name: 'Coin' })", imports: [{ name: "coin", from: "scenes/coin.scene.js" }] },
      { op: "add", parent: o.root!, code: "node(coin, { name: 'Coin2' })", imports: [{ name: "coin", from: "scenes/coin.scene.js" }] },
      { op: "add", parent: o.root!, code: "node(Rock, { name: 'Rock' })", imports: [{ name: "Rock", from: "scenes/levels/props/rock.js" }] },
    ];
    const r = edit(text, ops, file);
    expect(r.text.split("\n").slice(0, 6)).toEqual([
      "import { node, Node3D } from 'draum';",
      "import * as THREE from 'three';",
      "import { Bat, Wolf } from '../../scripts/enemies.js';",
      "import coin from '../coin.scene.js';",
      "import { Rock } from './props/rock.js';",
      "",
    ]);
    expect(kids(r.o, r.o.root!)).toEqual(["A", "Bat", "Wolf", "Coin", "Coin2", "Rock"]);
    expect(call(r.o, "Coin").type.import).toEqual({ from: "../coin.scene.js", path: "scenes/coin.scene.js", imported: "default" });
    expect(call(r.o, "Wolf").type.import).toMatchObject({ path: "scripts/enemies.js", imported: "Wolf" });
    // an existing import of the same module, written another way, is reused
    const odd = r.text.replace("'../../scripts/enemies.js'", "'./../levels/../../scripts/enemies.js'");
    const r2 = edit(odd, [{ op: "add", parent: r.o.root!, code: "node(Bat)", imports: [{ name: "Bat", from: "scripts/enemies.js" }, { name: "Owl", from: "scripts/enemies.js" }] }], file);
    expect(r2.text.match(/import/g)!.length).toBe(5);
    expect(r2.text).toContain("import { Bat, Wolf, Owl } from './../levels/../../scripts/enemies.js';");
  });

  it("adds to an import that has only a default, and puts the first import of a file at the top", () => {
    const text = `import { node, Node3D } from 'draum';\nimport thing from '../scripts/thing.js';\nexport default node(Node3D, {});\n`;
    const r = edit(text, [{ op: "add", parent: "3:16", code: "node(Helper)", imports: [{ name: "Helper", from: "scripts/thing.js" }] }]);
    expect(r.text).toContain("import thing, { Helper } from '../scripts/thing.js';");
    const scene = `import { node, Node3D } from 'draum';\nimport { other } from './coin.scene.js';\nexport default node(Node3D, {});\n`;
    const r2 = edit(scene, [{ op: "add", parent: "3:16", code: "node(coin)", imports: [{ name: "coin", from: "scenes/coin.scene.js" }] }]);
    expect(r2.text).toContain("import coin, { other } from './coin.scene.js';");
    expect(r2.o.imports[1]).toMatchObject({ default: "coin", names: [{ imported: "other", local: "other" }] });
  });

  it("imports node when the file has none, from a namespace-only file", () => {
    const text = `import * as idv from 'draum';\n\nexport default idv.node(idv.Node3D, { name: 'Main' });\n`;
    const o = ok(text);
    expect(o.root).toBe("3:20");
    const r = edit(text, [{ op: "add", parent: o.root!, code: "node(Node3D, { name: 'Kid' })", imports: [{ name: "Node3D", from: "draum" }] }]);
    expect(r.text).toBe(
      `import * as idv from 'draum';\nimport { Node3D, node } from 'draum';\n\nexport default idv.node(idv.Node3D, { name: 'Main' }, [\n  node(Node3D, { name: 'Kid' }),\n]);\n`,
    );
    expect(kids(r.o, r.o.root!)).toEqual(["Kid"]);
  });

  it("refuses bad code, bad indexes, names that are not imported or taken, and non-list children", () => {
    const o = ok(MULTI);
    const bad = (op: SceneOp) => fails(() => applyOps(MULTI, "scenes/main.scene.js", [op]));
    expect(bad({ op: "add", parent: o.root!, code: "node(Node3D," }).code).toBe("bad-op");
    expect(bad({ op: "add", parent: o.root!, code: "Node3D" }).code).toBe("bad-op");
    expect(bad({ op: "add", parent: o.root!, code: "node(Node3D); node(Node3D)" }).code).toBe("bad-op");
    expect(bad({ op: "add", parent: o.root!, code: "foo(Node3D)" }).code).toBe("bad-op");
    expect(bad({ op: "add", parent: o.root!, index: 99, code: "node(Node3D)" }).code).toBe("bad-op");
    expect(bad({ op: "add", parent: o.root!, index: -1, code: "node(Node3D)" }).code).toBe("bad-op");
    expect(bad({ op: "add", parent: o.root!, code: "node(Timer)" })).toMatchObject({ code: "unbound", message: expect.stringContaining("Timer") });
    expect(bad({ op: "add", parent: o.root!, code: "node(Player)", imports: [{ name: "Player", from: "scripts/other.js" }] }).code).toBe("import");
    expect(bad({ op: "add", parent: o.root!, code: "node(Bad)", imports: [{ name: "Bad", from: "../outside.js" }] }).code).toBe("import");
    const exprKids = `import { node, Node3D } from 'draum';\nconst k = [];\nexport default node(Node3D, {}, k);\n`;
    expect(fails(() => applyOps(exprKids, "scenes/main.scene.js", [{ op: "add", parent: "3:16", code: "node(Node3D)" }])).message).toContain(
      "children are not an array literal",
    );
    const taken = `import { node, Node3D } from 'draum';\nimport coinScene from './coin.scene.js';\nexport default node(Node3D, {});\n`;
    expect(
      fails(() => applyOps(taken, "scenes/main.scene.js", [{ op: "add", parent: "3:16", code: "node(coin)", imports: [{ name: "coin", from: "scenes/coin.scene.js" }] }])).message,
    ).toContain("already imported as coinScene");
  });

  it("refuses a type that is not a name or a dotted name", () => {
    const o = ok(MULTI);
    for (const code of ["node(makeType())", "node(42)", "node()", "node(...types)", "node((Node3D, Player))", "node(this.Thing)", "node(idv['Node3D'])", "node(idv?.Node3D)"]) {
      const e = fails(() => applyOps(MULTI, "scenes/main.scene.js", [{ op: "add", parent: o.root!, code }]));
      expect(e, code).toMatchObject({ code: "bad-op", message: expect.stringContaining("must be a name or a dotted name") });
    }
  });

  it("refuses imports that are not a library or a game-relative .js path, and a scene importing itself", () => {
    const file = "scenes/levels/forest.scene.js";
    const text = `import { node, Node3D } from 'draum';\n\nexport default node(Node3D, { name: 'Forest' });\n`;
    const o = ok(text, file);
    const add = (from: string, name = "X") => applyOps(text, file, [{ op: "add", parent: o.root!, code: `node(${name})`, imports: [{ name, from }] }]);
    const refused = [
      "https://evil.example/x.js",
      "//evil.example/x.js",
      "node:fs",
      "c:/x.js",
      "/etc/x.js",
      "scripts\\x.js",
      "./scripts/x.js",
      "../scripts/x.js",
      "scripts/../x.js",
      "scripts//x.js",
      ".draum/x.js",
      "scripts/.hidden/x.js",
      "node_modules/x/index.js",
      "dist/x.js",
      "exports/x.js",
      "thumbs/x.js",
      "scripts/x",
      "scripts/x.ts",
      "data/level.json",
      "",
    ];
    for (const from of refused) expect(fails(() => add(from)), from).toMatchObject({ code: "import", message: expect.stringContaining("game-relative path to a .js file") });
    // a scene can not import itself, as a child or as a type (the import would throw at load)
    expect(fails(() => add(file, "forest"))).toMatchObject({ code: "import", message: `${file} can not import itself` });
    const self = fails(() => applyOps(text, file, [{ op: "setType", id: o.root!, type: "forest", import: { name: "forest", from: file } }]));
    expect(self.code).toBe("import");
    // the text is untouched when an op is refused: a later good op in the same list never runs
    expect(() => applyOps(text, file, [{ op: "set", id: o.root!, key: "visible", value: false }, { op: "add", parent: o.root!, code: "node(X)", imports: [{ name: "X", from: "node:fs" }] }])).toThrow(SceneEditError);
    // what is allowed: libraries by bare name, .js and .mjs files anywhere in the game, other scenes
    const r = edit(
      text,
      [
        { op: "add", parent: o.root!, code: "node(A)", imports: [{ name: "A", from: "scripts/a.mjs" }] },
        { op: "add", parent: o.root!, code: "node(B)", imports: [{ name: "B", from: "scenes/levels/props/b.js" }] },
        { op: "add", parent: o.root!, code: "node(cave)", imports: [{ name: "cave", from: "scenes/cave.scene.js" }] },
        { op: "add", parent: o.root!, code: "node(OrbitControls)", imports: [{ name: "OrbitControls", from: "three/addons/controls/OrbitControls.js" }] },
      ],
      file,
    );
    expect(r.text.split("\n").slice(0, 5)).toEqual([
      "import { node, Node3D } from 'draum';",
      "import { A } from '../../scripts/a.mjs';",
      "import { B } from './props/b.js';",
      "import cave from '../cave.scene.js';",
      "import { OrbitControls } from 'three/addons/controls/OrbitControls.js';",
    ]);
    expect(r.o.imports.map((im) => im.path)).toEqual([null, "scripts/a.mjs", "scenes/levels/props/b.js", "scenes/cave.scene.js", null]);
  });
});

// ---- remove ---------------------------------------------------------------------------------------------------

describe("remove", () => {
  it("removes the first, middle, last and only child of a multi-line list with their lines", () => {
    const o = ok(MULTI);
    const rm = (name: string) => edit(MULTI, [{ op: "remove", id: named(o, name) }]);
    expect(rm("Player").text).toBe(MULTI.replace("  node(Player, { name: 'Player', position: [0, 1, 0] }, [\n    node(MeshInstance3D, { name: 'Body' }),\n  ]),\n", ""));
    expect(rm("Empty").text).toBe(MULTI.replace("  node(Node3D, { name: 'Empty' }, []),\n", ""));
    expect(rm("Last").text).toBe(MULTI.replace("  node(Node3D, { name: 'Last' }),\n", ""));
    const only = rm("Body");
    expect(only.text).toContain("node(Player, { name: 'Player', position: [0, 1, 0] }, []),");
    expect(kids(only.o, named(only.o, "Player"))).toEqual([]);
    expect(kids(rm("Env").o, o.root!)).toEqual(["Player", "Empty", "Node3D", "Last"]);
  });

  it("keeps a no-trailing-comma list without one", () => {
    const o = ok(BARE);
    const r = edit(BARE, [{ op: "remove", id: named(o, "C") }]);
    expect(r.text).toBe(BARE.replace('  }),\n  node(Node3D, { name: "C" })\n', "  })\n"));
    const r2 = edit(BARE, [{ op: "remove", id: named(o, "A") }]);
    expect(r2.text).toBe(BARE.replace('  node(Node3D, { name: "A" }),\n', ""));
  });

  it("removes from one-line lists: first, middle, last, only", () => {
    const o = ok(ONE);
    expect(edit(ONE, [{ op: "remove", id: named(o, "A") }]).text).toContain("[node(Node3D, { name: 'B' }), node(Node3D, { name: 'C' })]");
    expect(edit(ONE, [{ op: "remove", id: named(o, "B") }]).text).toContain("[node(MeshInstance3D, { name: 'A', position: [0, 1, 0] }), node(Node3D, { name: 'C' })]");
    expect(edit(ONE, [{ op: "remove", id: named(o, "C") }]).text).toContain("[node(MeshInstance3D, { name: 'A', position: [0, 1, 0] }), node(Node3D, { name: 'B' })]");
    const r = edit(ONE, [
      { op: "remove", id: named(o, "A") },
      { op: "remove", id: named(o, "B") },
      { op: "remove", id: named(o, "C") },
    ]);
    expect(r.text).toContain("node(Node3D, { name: 'Main' }, [])");
    expect(r.results.map((x) => x.id)).toEqual([null, null, null]);
  });

  it("takes a comment at the end of its line, keeps comments above, and leaves one blank line", () => {
    const text = `import { node, Node3D } from 'draum';
export default node(Node3D, {}, [
  node(Node3D, { name: 'A' }),

  // about B
  node(Node3D, { name: 'B' }), // B's note

  node(Node3D, { name: 'C' }),
]);
`;
    const r = edit(text, [{ op: "remove", id: named(ok(text), "B") }]);
    expect(r.text).toBe(`import { node, Node3D } from 'draum';
export default node(Node3D, {}, [
  node(Node3D, { name: 'A' }),

  // about B

  node(Node3D, { name: 'C' }),
]);
`);
    const plain = `import { node, Node3D } from 'draum';\nexport default node(Node3D, {}, [\n  node(Node3D, { name: 'A' }),\n\n  node(Node3D, { name: 'B' }),\n\n  node(Node3D, { name: 'C' }),\n]);\n`;
    expect(edit(plain, [{ op: "remove", id: named(ok(plain), "B") }]).text).toBe(
      `import { node, Node3D } from 'draum';\nexport default node(Node3D, {}, [\n  node(Node3D, { name: 'A' }),\n\n  node(Node3D, { name: 'C' }),\n]);\n`,
    );
  });

  it("refuses the root and calls that are not editable", () => {
    const o = ok(MULTI);
    expect(fails(() => applyOps(MULTI, "scenes/main.scene.js", [{ op: "remove", id: o.root! }])).code).toBe("bad-op");
    const horde = read(path.join(ROOT, "examples/horde"), "scenes/arena.scene.js");
    const id = Object.keys(ok(horde, "scenes/arena.scene.js").calls)[0];
    expect(fails(() => applyOps(horde, "scenes/arena.scene.js", [{ op: "remove", id }])).code).toBe("not-editable");
  });

  it("maps the ids of the calls after it", () => {
    const o = ok(MULTI);
    const r = edit(MULTI, [{ op: "remove", id: named(o, "Player") }]);
    expect(r.ids[named(o, "Player")]).toBeNull();
    expect(r.ids[named(o, "Body")]).toBeNull();
    expect(r.ids[named(o, "Last")]).toBe(named(r.o, "Last"));
    expect(r.ids[o.root!]).toBe(r.o.root);
    expect(named(r.o, "Last")).not.toBe(named(o, "Last"));
  });
});

// ---- move -----------------------------------------------------------------------------------------------------

describe("move", () => {
  it("reorders within a parent: up, down, to the start and the end", () => {
    const o = ok(MULTI);
    const mv = (name: string, index: number) => edit(MULTI, [{ op: "move", id: named(o, name), parent: o.root!, index }]);
    expect(kids(mv("Last", 0).o, o.root!)).toEqual(["Last", "Player", "Env", "Empty", "Node3D"]);
    expect(kids(mv("Player", 4).o, o.root!)).toEqual(["Env", "Empty", "Node3D", "Last", "Player"]);
    expect(kids(mv("Env", 2).o, o.root!)).toEqual(["Player", "Empty", "Env", "Node3D", "Last"]);
    expect(kids(mv("Empty", 1).o, o.root!)).toEqual(["Player", "Empty", "Env", "Node3D", "Last"]);
    const toEnd = mv("Player", 4);
    expect(toEnd.text).toContain("  node(Node3D, { name: 'Last' }),\n  node(Player, { name: 'Player', position: [0, 1, 0] }, [\n    node(MeshInstance3D, { name: 'Body' }),\n  ]),\n]);");
    expect(toEnd.text).toContain("  // the player\n  node(Node3D, {\n");
    const still = mv("Env", 1);
    expect(still.text).toBe(MULTI);
    expect(still.results[0]).toMatchObject({ changed: false, id: named(o, "Env") });
  });

  it("reorders one-line lists and no-trailing-comma lists", () => {
    const o = ok(ONE);
    for (const [name, index, want] of [
      ["A", 2, ["B", "C", "A"]],
      ["C", 0, ["C", "A", "B"]],
      ["B", 0, ["B", "A", "C"]],
      ["A", 1, ["B", "A", "C"]],
    ] as const) {
      const r = edit(ONE, [{ op: "move", id: named(o, name), parent: o.root!, index }]);
      expect(kids(r.o, r.o.root!)).toEqual(want);
      expect(r.text.split("\n").length).toBe(ONE.split("\n").length);
    }
    const b = ok(BARE);
    const r = edit(BARE, [{ op: "move", id: named(b, "C"), parent: b.root!, index: 0 }]);
    expect(r.text).toBe(BARE.replace('  node(Node3D, { name: "A" }),', '  node(Node3D, { name: "C" }),\n  node(Node3D, { name: "A" }),').replace('  }),\n  node(Node3D, { name: "C" })\n', "  })\n"));
    const r2 = edit(BARE, [{ op: "move", id: named(b, "A"), parent: b.root!, index: 2 }]);
    expect(kids(r2.o, r2.o.root!)).toEqual(["B", "C", "A"]);
    expect(r2.text).toContain('  node(Node3D, { name: "C" }),\n  node(Node3D, { name: "A" })\n])');
  });

  it("moves between parents, re-indenting the subtree", () => {
    const o = ok(MULTI);
    const r = edit(MULTI, [{ op: "move", id: named(o, "Body"), parent: o.root!, index: 1 }]);
    expect(kids(r.o, r.o.root!)).toEqual(["Player", "Body", "Env", "Empty", "Node3D", "Last"]);
    expect(r.text).toContain("node(Player, { name: 'Player', position: [0, 1, 0] }, []),\n  node(MeshInstance3D, { name: 'Body' }),\n  node(Node3D, {\n");
    // a multi-line subtree into a deeper parent
    const r2 = edit(MULTI, [{ op: "move", id: named(o, "Env"), parent: named(o, "Player"), index: 0 }]);
    expect(r2.text).toContain(
      "  node(Player, { name: 'Player', position: [0, 1, 0] }, [\n    node(Node3D, {\n      name: 'Env',\n      energy: 1, // bright\n    }),\n    node(MeshInstance3D, { name: 'Body' }),\n  ]),\n  node(Node3D, { name: 'Empty' }, []),",
    );
    expect(r2.o.calls[r2.results[0].id!]).toMatchObject({ parent: named(r2.o, "Player"), editable: true });
    // into a parent with no children yet, and back out
    const r3 = edit(MULTI, [{ op: "move", id: named(o, "Player"), parent: named(o, "Last"), index: 0 }]);
    expect(r3.text).toContain(
      "  node(Node3D, { name: 'Last' }, [\n    node(Player, { name: 'Player', position: [0, 1, 0] }, [\n      node(MeshInstance3D, { name: 'Body' }),\n    ]),\n  ]),\n]);",
    );
    expect(r3.ids[named(o, "Body")]).toBe(named(r3.o, "Body"));
    expect(r3.o.calls[named(r3.o, "Body")].parent).toBe(named(r3.o, "Player"));
    const back = edit(r3.text, [{ op: "move", id: named(r3.o, "Player"), parent: r3.o.root!, index: 0 }]);
    // comments stay where they were: the player's comment is now above Env, and index 0 goes above it
    expect(back.text).toBe(
      MULTI.replace("  node(Node3D, { name: 'Last' }),", "  node(Node3D, { name: 'Last' }, []),")
        .replace("  // the player\n", "")
        .replace("  ]),\n  node(Node3D, {\n", "  ]),\n  // the player\n  node(Node3D, {\n"),
    );
  });

  it("does not leave a template string re-indented", () => {
    const text = "import { node, Node3D } from 'draum';\nexport default node(Node3D, {}, [\n  node(Node3D, {}, [\n    node(Node3D, {\n      label: `a\n      b`,\n    }),\n  ]),\n]);\n";
    const o = ok(text);
    const deep = Object.values(o.calls).find((c) => c.props.entries.some((e) => e.key === "label"))!;
    const r = edit(text, [{ op: "move", id: deep.id, parent: o.root!, index: 1 }]);
    expect(r.text).toContain("  node(Node3D, {\n    label: `a\n      b`,\n  }),\n]);");
  });

  it("keeps the comment at the end of the moved line where it was", () => {
    const text = `import { node, Node3D } from 'draum';\nexport default node(Node3D, {}, [\n  node(Node3D, { name: 'A' }), // note\n  node(Node3D, { name: 'B' }),\n]);\n`;
    const o = ok(text);
    const r = edit(text, [{ op: "move", id: named(o, "A"), parent: o.root!, index: 1 }]);
    expect(r.text).toBe(`import { node, Node3D } from 'draum';\nexport default node(Node3D, {}, [\n  // note\n  node(Node3D, { name: 'B' }),\n  node(Node3D, { name: 'A' }),\n]);\n`);
  });

  it("refuses moving into itself, the root, bad indexes and non-editable parents", () => {
    const o = ok(MULTI);
    const bad = (op: SceneOp) => fails(() => applyOps(MULTI, "scenes/main.scene.js", [op]));
    expect(bad({ op: "move", id: named(o, "Player"), parent: named(o, "Body"), index: 0 }).code).toBe("bad-op");
    expect(bad({ op: "move", id: named(o, "Player"), parent: named(o, "Player"), index: 0 }).code).toBe("bad-op");
    expect(bad({ op: "move", id: o.root!, parent: named(o, "Player"), index: 0 }).code).toBe("bad-op");
    expect(bad({ op: "move", id: named(o, "Env"), parent: o.root!, index: 5 }).code).toBe("bad-op");
    const text = read(path.join(ROOT, "examples/chest-run"), "scenes/level1.scene.js");
    const lo = ok(text, "scenes/level1.scene.js");
    const helperMade = Object.values(lo.calls).find((c) => !c.inTree && c.children.kind === "array")!;
    expect(fails(() => applyOps(text, "scenes/level1.scene.js", [{ op: "move", id: named(lo, "Player"), parent: helperMade.id, index: 0 }])).code).toBe("not-editable");
  });
});

// ---- duplicate ------------------------------------------------------------------------------------------------

describe("duplicate", () => {
  it("inserts a copy right after it, with a new name", () => {
    const o = ok(MULTI);
    const r = edit(MULTI, [{ op: "duplicate", id: named(o, "Player"), name: "Player2" }]);
    expect(r.text).toContain(
      "  node(Player, { name: 'Player', position: [0, 1, 0] }, [\n    node(MeshInstance3D, { name: 'Body' }),\n  ]),\n  node(Player, { name: 'Player2', position: [0, 1, 0] }, [\n    node(MeshInstance3D, { name: 'Body' }),\n  ]),\n  node(Node3D, {\n",
    );
    expect(kids(r.o, r.o.root!)).toEqual(["Player", "Player2", "Env", "Empty", "Node3D", "Last"]);
    expect(r.results[0].id).toBe(named(r.o, "Player2"));
    expect(r.o.calls[r.results[0].id!].editable).toBe(true);
  });

  it("copies without a name, sets a name on a call that has none, and follows each layout", () => {
    const o = ok(MULTI);
    const bare = Object.values(o.calls).find((c) => c.props.kind === "none")!;
    const r = edit(MULTI, [{ op: "duplicate", id: bare.id, name: "Copy" }]);
    expect(r.text).toContain("  node(Node3D),\n  node(Node3D, { name: 'Copy' }),\n");
    const r2 = edit(MULTI, [{ op: "duplicate", id: named(o, "Last") }]);
    expect(r2.text).toContain("  node(Node3D, { name: 'Last' }),\n  node(Node3D, { name: 'Last' }),\n]);");
    const one = ok(ONE);
    const r3 = edit(ONE, [{ op: "duplicate", id: named(one, "B"), name: "B2" }]);
    expect(kids(r3.o, r3.o.root!)).toEqual(["A", "B", "B2", "C"]);
    const b = ok(BARE);
    const r4 = edit(BARE, [{ op: "duplicate", id: named(b, "C"), name: "D" }]);
    expect(r4.text).toContain('  node(Node3D, { name: "C" }),\n  node(Node3D, { name: "D" })\n])');
  });

  it("refuses the root", () => {
    const o = ok(MULTI);
    expect(fails(() => applyOps(MULTI, "scenes/main.scene.js", [{ op: "duplicate", id: o.root! }])).code).toBe("bad-op");
  });
});

// ---- setType --------------------------------------------------------------------------------------------------

describe("setType", () => {
  it("replaces the type and imports a script class", () => {
    const o = ok(MULTI);
    const r = edit(MULTI, [{ op: "setType", id: named(o, "Env"), type: "Weather", import: { name: "Weather", from: "scripts/weather.js" } }]);
    expect(r.text).toContain("import { Player } from '../scripts/player.js';\nimport { Weather } from '../scripts/weather.js';\n");
    expect(r.text).toContain("  node(Weather, {\n    name: 'Env',");
    expect(call(r.o, "Env").type).toMatchObject({ text: "Weather", kind: "identifier", import: { path: "scripts/weather.js", imported: "Weather" } });
    expect(r.results[0].id).toBe(named(r.o, "Env"));
  });

  it("turns a node into a sub-scene instance, and an import from the same script file joins its line", () => {
    const o = ok(MULTI);
    const r = edit(MULTI, [
      { op: "setType", id: named(o, "Last"), type: "coin", import: { name: "coin", from: "scenes/coin.scene.js" } },
      { op: "setType", id: named(o, "Empty"), type: "Enemy", import: { name: "Enemy", from: "scripts/player.js" } },
    ]);
    expect(call(r.o, "Last").type.import).toEqual({ from: "./coin.scene.js", path: "scenes/coin.scene.js", imported: "default" });
    expect(r.text).toContain("import { Player, Enemy } from '../scripts/player.js';\nimport coin from './coin.scene.js';\n");
  });

  it("refuses a type that does not parse or is not imported", () => {
    const o = ok(MULTI);
    expect(fails(() => applyOps(MULTI, "scenes/main.scene.js", [{ op: "setType", id: named(o, "Env"), type: "Foo(" }])).code).toBe("bad-op");
    expect(fails(() => applyOps(MULTI, "scenes/main.scene.js", [{ op: "setType", id: named(o, "Env"), type: "Weather" }])).code).toBe("unbound");
    // a member type on a namespace is fine
    const text = `import * as idv from 'draum';\nexport default idv.node(idv.Node3D, {});\n`;
    const r = edit(text, [{ op: "setType", id: "2:20", type: "idv.Area3D" }]);
    expect(r.o.calls["2:20"].type).toMatchObject({ kind: "member", name: "Area3D", import: { from: "draum", imported: "Area3D" } });
  });

  it("refuses a type that is not a name or a dotted name, on one-line and multi-line calls", () => {
    const text = `import * as idv from 'draum';\nimport { node, Node3D } from 'draum';\n\nexport default node(Node3D, { name: 'Root' }, [\n  node(Node3D, { name: 'A' }),\n  node(Node3D,\n    { name: 'B' }),\n  node(Node3D),\n]);\n`;
    const o = ok(text);
    const types = [
      "Node3D, { evil: 1 }",
      "Node3D, {}",
      "(Node3D, {})",
      "makeType()",
      "idv.make().Node3D",
      "42",
      "'Node3D'",
      "idv['Node3D']",
      "idv?.Node3D",
      "this.Node3D",
      "new Node3D()",
      "class {}",
      "() => Node3D",
      "",
    ];
    for (const id of [named(o, "A"), named(o, "B"), "8:3"]) {
      for (const type of types) {
        const e = fails(() => applyOps(text, "scenes/main.scene.js", [{ op: "setType", id, type }]));
        expect(e.code, `${id} ${type}`).toBe("bad-op");
      }
    }
    // a comment around the name is not written into the call
    const r = edit(text, [{ op: "setType", id: named(o, "B"), type: " /* the area */ idv.Area3D // trigger " }]);
    expect(r.text).toContain("  node(idv.Area3D,\n    { name: 'B' }),\n");
    expect(call(r.o, "B")).toMatchObject({ type: { text: "idv.Area3D", kind: "member" }, props: { kind: "object" }, children: { kind: "none" } });
    const r2 = edit(text, [{ op: "setType", id: "8:3", type: "idv.Area3D" }]);
    expect(r2.text).toContain("  node(idv.Area3D),\n]);");
  });
});

// ---- lists of ops ---------------------------------------------------------------------------------------------

describe("layouts", () => {
  it("puts a duplicate right after its original, before the next item's comment", () => {
    const text = `import { node, Node3D } from 'draum';
export default node(Node3D, {}, [
  node(Node3D, { name: 'A' }), // a

  // ---- next section ----
  node(Node3D, { name: 'B' }),
]);
`;
    const r = edit(text, [{ op: "duplicate", id: named(ok(text), "A"), name: "A2" }]);
    expect(r.text).toBe(`import { node, Node3D } from 'draum';
export default node(Node3D, {}, [
  node(Node3D, { name: 'A' }), // a
  node(Node3D, { name: 'A2' }),

  // ---- next section ----
  node(Node3D, { name: 'B' }),
]);
`);
    // inserting at B's index keeps the section comment above B
    const a = edit(text, [{ op: "add", parent: ok(text).root!, index: 1, code: "node(Node3D, { name: 'N' })" }]);
    expect(a.text).toContain("  node(Node3D, { name: 'A' }), // a\n  node(Node3D, { name: 'N' }),\n\n  // ---- next section ----\n");
  });

  it("works around spreads and expressions in a children list, counting them in indexes", () => {
    const text = `import { node, Node3D } from 'draum';
const extra = [];
const make = () => node(Node3D);
export default node(Node3D, {}, [
  node(Node3D, { name: 'A' }),
  ...extra,
  make(),
  node(Node3D, { name: 'B' }),
]);
`;
    const o = ok(text);
    expect(kids(o, o.root!)).toEqual(["A", "...extra", "make()", "B"]);
    const r = edit(text, [
      { op: "remove", id: named(o, "A") },
      { op: "add", parent: o.root!, index: 1, code: "node(Node3D, { name: 'N' })" },
      { op: "move", id: named(o, "B"), parent: o.root!, index: 0 },
    ]);
    expect(kids(r.o, r.o.root!)).toEqual(["B", "...extra", "N", "make()"]);
    expect(r.text).toContain("  node(Node3D, { name: 'B' }),\n  ...extra,\n  node(Node3D, { name: 'N' }),\n  make(),\n]);");
  });

  it("keeps CRLF line endings", () => {
    const text = MULTI.replace(/\n/g, "\r\n");
    const o = ok(text);
    const r = edit(text, [
      { op: "set", id: named(o, "Env"), key: "color", value: "#fff" },
      { op: "add", parent: o.root!, index: 1, code: "node(Node3D, {\n  name: 'N',\n})" },
      { op: "remove", id: named(o, "Empty") },
      { op: "move", id: named(o, "Body"), parent: named(o, "Last"), index: 0 },
      { op: "duplicate", id: named(o, "Last"), name: "Last2" },
    ]);
    expect(r.text.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(kids(r.o, r.o.root!)).toEqual(["Player", "N", "Env", "Node3D", "Last", "Last2"]);
    expect(value(r.o, named(r.o, "Env"), "color")).toBe("#fff");
    expect(r.text).toContain("  node(Node3D, { name: 'Last' }, [\r\n    node(MeshInstance3D, { name: 'Body' }),\r\n  ]),\r\n");
  });

  it("writes new import lines in the file's quotes and without semicolons when it has none", () => {
    const o = ok(BARE);
    const r = edit(BARE, [{ op: "setType", id: named(o, "A"), type: "Bat", import: { name: "Bat", from: "scripts/bat.js" } }]);
    expect(r.text.split("\n").slice(0, 2)).toEqual(['import { node, Node3D } from "draum"', 'import { Bat } from "../scripts/bat.js"']);
  });

  it("adds the first named import of a library on its own line when the file only has a namespace import", () => {
    expect(applyOps("const x = 1;\n", "scenes/x.scene.js", []).text).toBe("const x = 1;\n");
    const scene = `// scene\nimport * as idv from 'draum';\nexport default idv.node(idv.Node3D, {});\n`;
    const r = edit(scene, [{ op: "add", parent: "3:20", code: "node(Thing)", imports: [{ name: "Thing", from: "scripts/thing.js" }] }], "scenes/x.scene.js");
    expect(r.text).toContain("import * as idv from 'draum';\nimport { Thing } from '../scripts/thing.js';\nimport { node } from 'draum';\n");
  });
});

describe("a list of ops", () => {
  it("names calls by the ids of the text given, following them through earlier ops", () => {
    const o = ok(MULTI);
    const r = edit(MULTI, [
      { op: "add", parent: o.root!, index: 0, code: "node(Node3D, {\n  name: 'Top',\n})" },
      { op: "remove", id: named(o, "Env") },
      { op: "set", id: named(o, "Last"), key: "visible", value: false },
      { op: "move", id: named(o, "Body"), parent: named(o, "Empty"), index: 0 },
      { op: "set", id: named(o, "Body"), key: "scale", value: 2 },
      { op: "duplicate", id: named(o, "Last"), name: "Last2" },
    ]);
    expect(kids(r.o, r.o.root!)).toEqual(["Top", "Player", "Empty", "Node3D", "Last", "Last2"]);
    expect(kids(r.o, named(r.o, "Empty"))).toEqual(["Body"]);
    expect(value(r.o, named(r.o, "Body"), "scale")).toBe(2);
    expect(value(r.o, named(r.o, "Last"), "visible")).toBe(false);
    expect(r.results.map((x) => x.id)).toEqual([named(r.o, "Top"), null, named(r.o, "Last"), named(r.o, "Body"), named(r.o, "Body"), named(r.o, "Last2")]);
    expect(r.ids[named(o, "Env")]).toBeNull();
    expect(r.ids[named(o, "Player")]).toBe(named(r.o, "Player"));
  });

  it("fails as a whole with the op that failed, and a removed call can not be used again", () => {
    const o = ok(MULTI);
    const e = fails(() =>
      applyOps(MULTI, "scenes/main.scene.js", [
        { op: "set", id: named(o, "Env"), key: "a", value: 1 },
        { op: "remove", id: named(o, "Player") },
        { op: "set", id: named(o, "Body"), key: "a", value: 1 },
      ]),
    );
    expect(e).toMatchObject({ code: "not-found", index: 2, op: { op: "set", id: named(o, "Body") } });
    expect(fails(() => applyOps(MULTI, "scenes/main.scene.js", [{ op: "nope" } as unknown as SceneOp])).code).toBe("bad-op");
  });
});

// ---- every op on every real scene -----------------------------------------------------------------------------

describe("every op on every editable call of the real scenes", () => {
  const scenes = realScenes();
  const subtree = (o: Outline, id: string): string[] => [id, ...o.calls[id].children.items.flatMap((it) => (it.kind === "call" ? subtree(o, it.id) : []))];
  const sig = (o: Outline, id: string) => {
    const c = o.calls[id];
    return { type: c.type.text, props: c.props.entries.map((e) => [e.key, e.valueText]), kids: c.children.items.length };
  };

  it.each(scenes.map(([g, f]) => [`${path.basename(g)}/${f}`, g, f]))("%s", (_label, game, file) => {
    const text = read(game, file);
    const o = ok(text, file);
    const editableIds = Object.values(o.calls).filter((c) => c.editable).map((c) => c.id);
    for (const id of editableIds) {
      const c = o.calls[id];
      // set: only that call changes
      const s = edit(text, [{ op: "set", id, key: "name", value: "Renamed" }], file);
      expect(value(s.o, s.ids[id]!, "name")).toBe("Renamed");
      for (const other of Object.keys(o.calls)) if (other !== id) expect(sig(s.o, s.ids[other]!)).toEqual(sig(o, other));
      // unset
      const u = edit(s.text, [{ op: "unset", id: s.ids[id]!, key: "name" }], file);
      expect(u.o.calls[u.ids[s.ids[id]!]!].props.entries.some((e) => e.key === "name")).toBe(false);
      // add a child
      if (c.children.kind !== "expr") {
        const a = edit(text, [{ op: "add", parent: id, code: "node(Node3D, { name: 'Added' })", imports: [{ name: "Node3D", from: "draum" }] }], file);
        expect(kids(a.o, a.ids[id]!).at(-1)).toBe("Added");
        expect(Object.keys(a.o.calls).length).toBe(Object.keys(o.calls).length + 1);
      }
      if (c.parent === null) continue;
      const size = subtree(o, id).length;
      // remove
      const r = edit(text, [{ op: "remove", id }], file);
      expect(Object.keys(r.o.calls).length).toBe(Object.keys(o.calls).length - size);
      for (const other of Object.keys(o.calls)) {
        if (subtree(o, id).includes(other)) expect(r.ids[other]).toBeNull();
        else expect(sig(r.o, r.ids[other]!)).toEqual(other === c.parent ? { ...sig(o, other), kids: sig(o, other).kids - 1 } : sig(o, other));
      }
      // duplicate
      const d = edit(text, [{ op: "duplicate", id, name: "Copy" }], file);
      expect(Object.keys(d.o.calls).length).toBe(Object.keys(o.calls).length + size);
      expect(d.o.calls[d.results[0].id!].parent).toBe(d.ids[c.parent]);
      // move to the end of the root
      if (o.root) {
        const m = edit(text, [{ op: "move", id, parent: o.root, index: o.calls[o.root].children.items.length - (c.parent === o.root ? 1 : 0) }], file);
        expect(m.o.calls[m.ids[id]!].parent).toBe(m.o.root);
        expect(m.o.calls[m.o.root!].children.items.at(-1)).toMatchObject({ kind: "call", id: m.ids[id] });
        for (const sub of subtree(o, id)) expect(sig(m.o, m.ids[sub]!)).toEqual(sig(o, sub));
      }
    }
  });
});

// ---- helpers --------------------------------------------------------------------------------------------------

describe("formatValue and nodeCode", () => {
  it("formats numbers to 4 decimals with trailing zeros trimmed", () => {
    expect(formatValue(1.23456)).toBe("1.2346");
    expect(formatValue(0.1 + 0.2)).toBe("0.3");
    expect(formatValue(2.5)).toBe("2.5");
    expect(formatValue(100)).toBe("100");
    expect(formatValue(-0)).toBe("0");
    expect(formatValue(-0.00001)).toBe("0");
    expect(formatValue(-1.00004)).toBe("-1");
    expect(formatValue(0.00005)).toBe("0.0001");
    expect(formatValue(Math.PI / 2)).toBe("1.5708");
    expect(formatValue(1e21)).toBe("1e+21");
    expect(formatValue([0.5, -0.25, 1 / 3])).toBe("[0.5, -0.25, 0.3333]");
  });

  it("quotes strings in either style and escapes what needs it", () => {
    const s = "it's a \"test\"\\ \n\t end";
    expect(formatValue(s)).toBe("'it\\'s a \"test\"\\\\ \\n\\t\\u2028end'");
    expect(formatValue(s, '"')).toBe('"it\'s a \\"test\\"\\\\ \\n\\t\\u2028end"');
    expect(new Function(`return ${formatValue(s)}`)()).toBe(s);
    expect(new Function(`return ${formatValue(s, '"')}`)()).toBe(s);
  });

  it("formats objects, arrays, booleans and null; refuses the rest", () => {
    expect(formatValue({ shape: "box", size: [1, 1, 1], on: true, none: null, "a-b": 1, $x: 2, _y: {} })).toBe("{ shape: 'box', size: [1, 1, 1], on: true, none: null, 'a-b': 1, $x: 2, _y: {} }");
    expect(formatValue([])).toBe("[]");
    expect(formatValue(Object.create(null))).toBe("{}");
    for (const v of [NaN, -Infinity, undefined, () => 1, Symbol("s"), new Map(), 1n]) expect(() => formatValue(v)).toThrow();
  });

  it("writes node calls that the codec reads back", () => {
    expect(nodeCode("Node3D")).toBe("node(Node3D)");
    const code = nodeCode("MeshInstance3D", { name: "Box", mesh: { shape: "box", size: [1, 1, 1] }, material: { color: "#b8bcc4" } });
    expect(code).toBe("node(MeshInstance3D, { name: 'Box', mesh: { shape: 'box', size: [1, 1, 1] }, material: { color: '#b8bcc4' } })");
    expect(nodeCode("Node3D", { name: "x" }, '"')).toBe('node(Node3D, { name: "x" })');
    const o = ok(MULTI);
    const r = edit(MULTI, [{ op: "add", parent: o.root!, code, imports: [{ name: "MeshInstance3D", from: "draum" }] }]);
    expect(value(r.o, named(r.o, "Box"), "mesh")).toEqual({ shape: "box", size: [1, 1, 1] });
  });
});
