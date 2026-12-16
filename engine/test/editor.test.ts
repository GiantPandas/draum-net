import * as acorn from "acorn";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PKG_ROOT } from "../src/node/paths.ts";
import { glArgs } from "../src/node/renderer.ts";
import { startServer, type Running } from "../src/node/server.ts";

/**
 * The engine's support for the studio, in the dev page: where each node was made (sites), what inspect says about
 * props and classes, the prop errors, and edit mode (window.draum.editor) with a real gizmo drag.
 */

let root: string;
let server: Running;
let browser: Browser;
let page: Page;

/** The callee position of every `node(…)` call in a file of the game, as "file:line:col" (1-based), in order. */
function calls(file: string): { at: string; first: string }[] {
  const text = readFileSync(path.join(root, file), "utf8");
  const out: { at: string; first: string }[] = [];
  const walk = (n: unknown): void => {
    if (!n || typeof n !== "object") return;
    const x = n as { type?: string; callee?: { type: string; name?: string; loc: acorn.SourceLocation }; arguments?: acorn.Node[] };
    if (x.type === "CallExpression" && x.callee?.type === "Identifier" && x.callee.name === "node") {
      out.push({ at: `${file}:${x.callee.loc.start.line}:${x.callee.loc.start.column + 1}`, first: text.slice(x.arguments![0].start, x.arguments![0].end) });
    }
    for (const v of Object.values(n)) if (v && typeof v === "object") Array.isArray(v) ? v.forEach(walk) : walk(v);
  };
  walk(acorn.parse(text, { ecmaVersion: "latest", sourceType: "module", locations: true }));
  return out;
}

/** Each engine class's base and the members TypeScript keeps private or protected, read from the built .d.ts files. */
function hiddenMembers(): Map<string, { base: string | null; hidden: string[] }> {
  const dir = path.join(PKG_ROOT, "dist", "types", "engine");
  const out = new Map<string, { base: string | null; hidden: string[] }>();
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".d.ts"))) {
    let cls: { base: string | null; hidden: string[] } | null = null;
    for (const line of readFileSync(path.join(dir, f), "utf8").split("\n")) {
      const c = /^(?:export )?declare (?:abstract )?class (\w+)(?: extends ([\w.]+))?/.exec(line);
      if (c) out.set(c[1], (cls = { base: c[2] ?? null, hidden: [] }));
      else if (line === "}") cls = null;
      else if (cls) {
        const m = /^\s+(?:private|protected) (?:static )?(?:readonly )?(\w+)/.exec(line);
        if (m) cls.hidden.push(m[1]);
      }
    }
  }
  return out;
}

interface Entry {
  id: number;
  name: string;
  at?: string;
  sites: string[];
  children?: Entry[];
}
const flat = (e: Entry): Entry[] => [e, ...(e.children ?? []).flatMap(flat)];

beforeAll(async () => {
  if (!existsSync(path.join(PKG_ROOT, "dist", "lib", "page.js"))) throw new Error("build the engine first: npm run build");
  root = mkdtempSync(path.join(tmpdir(), "draum-editor-"));
  cpSync(path.join(PKG_ROOT, "test", "fixtures", "engine"), root, { recursive: true, filter: (f) => !f.includes(`${path.sep}.draum`) });
  writeFileSync(
    path.join(root, "scenes", "bad.scene.js"),
    `import { node, Node3D } from 'draum';\nimport { Walker } from '../scripts/nodes.js';\n\nexport default node(Node3D, { name: 'Bad' }, [\n  node(Walker, { name: 'W', speeed: 2, jumpp: 1 }),\n]);\n`,
  );
  writeFileSync(
    path.join(root, "scenes", "bad2.scene.js"),
    `import { node, Node3D } from 'draum';\nimport counter from './counter.scene.js';\n\nexport default node(Node3D, { name: 'Bad2' }, [node(counter, { name: 'C', tiks: 1 })]);\n`,
  );
  // a script no scene imports, exported under another name too
  writeFileSync(path.join(root, "scripts", "extra.js"), `import { Node3D } from 'draum';\n\nclass Spinner extends Node3D {\n  rate = 2;\n}\nexport { Spinner as Twirl };\nexport const notAClass = 1;\n`);
  server = await startServer({ root });
  browser = await chromium.launch({ args: glArgs() });
  page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.goto(`${server.url}/play.html?mode=dev`);
  expect(await page.evaluate(() => window.draumReady)).toEqual({ ok: true });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

describe("sites", () => {
  it("name every node(…) call that made a node, outermost first, by the callee's line and column", async () => {
    const main = calls("scenes/main.scene.js");
    const counter = calls("scenes/counter.scene.js");
    const nodes = flat((await page.evaluate(() => window.draum!.snapshot())) as Entry);
    const c1 = nodes.find((e) => e.name === "C1")!;
    const placed = main.filter((c) => c.first === "counter");
    expect(c1.sites).toEqual([placed[0].at, counter[0].at]);
    expect(c1.at).toBe(counter[0].at);
    expect(nodes.find((e) => e.name === "C2")!.sites).toEqual([placed[1].at, counter[0].at]);
    expect(nodes.find((e) => e.name === "Walker")!.sites).toEqual([main.find((c) => c.first === "Walker")!.at]);
    expect(nodes.find((e) => e.name === "Main")!.sites).toEqual([main[0].at]);
    expect(main[0].at).toBe("scenes/main.scene.js:6:16");
    expect(nodes[0].sites).toEqual([]);
  });

  it("are in inspect with the node's props and class", async () => {
    const r = await page.evaluate(() => {
      const api = window.draum!;
      const c1 = api.inspect(api.engine.tree!.find("C2")!.id)!;
      const w = api.inspect(api.engine.tree!.find("Walker")!.id)!;
      return { c1, w };
    });
    const w = r.w as unknown as { sites: string[]; class: unknown; props: Record<string, unknown> };
    expect(w.class).toEqual({ name: "Walker", base: "CharacterBody3D", from: "scripts/nodes.js" });
    expect(w.props).toMatchObject({ name: "Walker", position: [expect.any(Number), expect.any(Number), 0], scale: [1, 1, 1], speed: 4, stepHeight: 0, layer: 1 });
    const c = r.c1 as unknown as { sites: string[]; class: unknown; props: Record<string, unknown> };
    expect(c.sites).toHaveLength(2);
    // the sub-scene's root props under the parent's: groups from counter.scene.js, name and offset from main.scene.js
    expect(c.props).toMatchObject({ name: "C2", groups: ["counters"], offset: [9, 9, 9], position: [1, 0, 0] });
    expect(c.class).toEqual({ name: "Counter", base: "Node3D", from: "scripts/nodes.js" });
  });
});

describe("prop errors", () => {
  const errorOf = async (scene: string) =>
    page.evaluate(async (s) => {
      const api = window.draum!;
      await api.start({ scene: s, input: [] });
      return api.status().errors.map((e) => e.message);
    }, scene);

  it("report every bad prop of the call and the props the node has", async () => {
    const call = calls("scenes/bad.scene.js").find((c) => c.first === "Walker")!;
    const [msg] = await errorOf("scenes/bad.scene.js");
    expect(msg).toContain(
      `${call.at}: Walker has no properties "speeed", "jumpp" (Walker's fields: speed; CharacterBody3D's: layer, mask, friction, bounce, velocity, upDirection, floorMaxAngle, floorSnapLength, stepHeight, platformOnLeave; every node's: name, position, rotation, scale, visible, groups, processMode)`,
    );
  });

  it("name the call that wrote a bad prop on a sub-scene", async () => {
    const call = calls("scenes/bad2.scene.js").find((c) => c.first === "counter")!;
    const [msg] = await errorOf("scenes/bad2.scene.js");
    expect(msg).toContain(`${call.at}: Counter has no property "tiks" (Counter's fields: ticks, offset; every node's: name,`);
  });
});

describe("the editor", () => {
  it("is in the dev page only", async () => {
    const other = await browser.newPage();
    await other.goto(`${server.url}/play.html?mode=headless`);
    await other.evaluate(() => window.draumReady);
    expect(await other.evaluate(() => window.draum!.editor === undefined)).toBe(true);
    await other.close();
  });

  it("lists the built-in classes and the game's script classes, and their props", async () => {
    const { classes, mesh, walker, unknown } = await page.evaluate(async () => {
      const e = window.draum!.editor!;
      return { classes: await e.classes(), mesh: e.propsOf("MeshInstance3D"), walker: e.propsOf("Walker"), unknown: e.propsOf("Nope") };
    });
    const byName = Object.fromEntries(classes.map((c) => [c.name, c]));
    for (const n of ["Node3D", "MeshInstance3D", "CharacterBody3D", "Asset", "MultiMesh3D", "Timer", "Camera3D"]) expect(byName[n]).toMatchObject({ kind: "builtin", from: "draum" });
    expect(byName.CollisionObject3D).toBeUndefined();
    expect(byName.Walker).toEqual({ name: "Walker", kind: "script", from: "scripts/nodes.js", base: "CharacterBody3D", fields: { speed: 4 } });
    expect(byName.Counter).toMatchObject({ base: "Node3D", fields: { ticks: 0, offset: [1, 2, 3] } });
    // two script classes may share a name in different files; both are listed
    const spinners = classes.filter((c) => c.name === "Spinner");
    expect(spinners.find((c) => c.from === "scripts/extra.js")).toEqual({ name: "Spinner", kind: "script", from: "scripts/extra.js", base: "Node3D", export: "Twirl", fields: { rate: 2 } });
    expect(spinners.find((c) => c.from === "scripts/looks.js")).toMatchObject({ kind: "script", base: "MeshInstance3D" });
    expect(byName.MeshInstance3D.fields).toMatchObject({ mesh: null, material: null, shadows: true });
    expect(mesh).toMatchObject({ name: "", position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], visible: true, groups: [], processMode: "inherit", mesh: null, material: null, shadows: true });
    expect(walker).toMatchObject({ speed: 4, velocity: [0, 0, 0], floorMaxAngle: expect.any(Number) });
    expect(unknown).toBeNull();
  });

  it("leave out what a built-in keeps to itself (TypeScript private and protected members)", async () => {
    const decl = hiddenMembers();
    const hiddenOf = (cls: string): string[] => {
      const out: string[] = [];
      for (let c: string | null = cls; c && decl.has(c); c = decl.get(c)!.base) out.push(...decl.get(c)!.hidden);
      return out;
    };
    const { props, inspected } = await page.evaluate(async () => {
      const api = window.draum!;
      const e = api.editor!;
      const props: Record<string, string[]> = {};
      for (const c of await e.classes()) if (c.kind === "builtin") props[c.name] = Object.keys(e.propsOf(c.name)!);
      await api.start({ input: [] });
      await api.advance(5);
      const inspected: Record<string, { cls: { name: string; base: string }; keys: string[] }> = {};
      for (const name of ["Walker", "Ball", "Ray", "Tick", "Box", "Crowd"]) {
        const r = api.inspect(api.engine.tree!.find(name)!.id) as unknown as { class: { name: string; base: string }; props: Record<string, unknown> };
        inspected[name] = { cls: r.class, keys: Object.keys(r.props) };
      }
      return { props, inspected };
    });
    expect(Object.keys(props).length).toBeGreaterThan(15);
    for (const [name, keys] of Object.entries(props)) expect({ name, leaked: keys.filter((k) => hiddenOf(name).includes(k)) }).toEqual({ name, leaked: [] });
    // the fixture's scripts extend built-ins directly
    for (const [name, { cls, keys }] of Object.entries(inspected)) {
      const hidden = hiddenOf(decl.has(cls.name) ? cls.name : cls.base);
      expect({ name, leaked: keys.filter((k) => hidden.includes(k)) }).toEqual({ name, leaked: [] });
    }
    // the check sees the classes that keep the most to themselves
    for (const c of ["CharacterBody3D", "RigidBody3D", "RayCast3D", "MultiMesh3D", "Asset", "Timer", "WorldEnvironment", "AudioStreamPlayer3D"]) expect(hiddenOf(c).length).toBeGreaterThan(0);
    expect(props.CharacterBody3D).toEqual(["name", "position", "rotation", "scale", "visible", "groups", "processMode", "layer", "mask", "friction", "bounce", "velocity", "upDirection", "floorMaxAngle", "floorSnapLength", "stepHeight", "platformOnLeave"]);
  });

  it("holds the game, moves the selection with setTransform and with a gizmo drag, and reports clicks", async () => {
    const id = await page.evaluate(async () => {
      const api = window.draum!;
      await api.start();
      const e = api.editor!;
      (window as unknown as { events: unknown[] }).events = [];
      e.on((ev) => (window as unknown as { events: unknown[] }).events.push(ev));
      e.enable(true);
      const id = api.engine.tree!.find("Walker")!.id;
      expect(e.select(id));
      e.setTool("move");
      e.focus(id);
      return id;
      function expect(ok: boolean) {
        if (!ok) throw new Error("select failed");
      }
    });
    expect(await page.evaluate(() => window.draum!.status().hold)).toBe(true);
    expect(await page.evaluate((i) => window.draum!.editor!.setTransform(i, { position: [0, 1, 0] }), id)).toBe(true);
    expect(await page.evaluate((i) => (window.draum!.inspect(i) as unknown as { local: unknown }).local, id)).toMatchObject({ position: [0, 1, 0] });

    // press on the node's centre (the gizmo's free-move handle) and drag right
    const at = await page.evaluate((i) => {
      const api = window.draum!;
      const n = api.engine.tree!.root.getObjectById(i)!;
      const p = n.getWorldPosition(n.position.clone()).project(api.engine.overrideCamera!);
      const r = api.engine.stage.getBoundingClientRect();
      return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
    }, id);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(at.x + i * 10, at.y);
    await page.mouse.up();
    // a click on the sky
    await page.mouse.click(5, 5);
    const events = (await page.evaluate(() => (window as unknown as { events: unknown[] }).events)) as {
      type: string;
      id: number | null;
      before?: { position: number[] };
      after?: { position: number[] };
    }[];
    const drags = events.filter((e) => e.type === "drag");
    expect(drags.length).toBeGreaterThan(0);
    expect(drags.every((d) => d.id === id)).toBe(true);
    const commit = events.find((e) => e.type === "commit")!;
    expect(commit.id).toBe(id);
    expect(commit.before!.position).toEqual([0, 1, 0]);
    expect(commit.after!.position[0]).toBeGreaterThan(0.2);
    expect(events.at(-1)).toEqual({ type: "pick", id: null, instance: null, point: null });

    // edit-mode pick finds nodes without a name (the ground's mesh), play-mode pick does not
    const picks = await page.evaluate(() => {
      const api = window.draum!;
      api.editor!.setCameraPose({ position: [2, 12, 6], target: [2, 0, 0], fov: 50 });
      const name = (h: { id: number } | null) => h && (api.engine.tree!.root.getObjectById(h.id) as { name: string; type: string });
      const edit = name(api.editor!.pick(0.5, 0.5));
      const same = api.pick(0.5, 0.5)?.id === api.editor!.pick(0.5, 0.5)?.id;
      const pose = api.editor!.cameraPose();
      api.editor!.disable();
      const play = name(api.pick(0.5, 0.75));
      return { edit: edit && { name: edit.name, type: edit.type }, same, pose, play: play && { name: play.name, type: play.type } };
    });
    expect(picks.edit).toEqual({ name: "", type: "MeshInstance3D" });
    expect(picks.same).toBe(true);
    expect(picks.play).toEqual({ name: "Ground", type: "StaticBody3D" });
    expect(picks.pose.fov).toBe(50);
    [...picks.pose.position, ...picks.pose.target].forEach((v, i) => expect(v).toBeCloseTo([2, 12, 6, 2, 0, 0][i], 6));
    expect(await page.evaluate(() => ({ hold: window.draum!.engine.hold, cam: window.draum!.engine.overrideCamera }))).toEqual({ hold: false, cam: null });
  });

  it("does not use the game's random numbers (three gives each object it makes a random uuid)", async () => {
    const r = await page.evaluate(async () => {
      const api = window.draum!;
      await api.start({ input: [] });
      await api.advance(1);
      const plain = Math.random();
      await api.start({ input: [] });
      const e = api.editor!;
      e.enable(true);
      const id = api.engine.tree!.find("Walker")!.id;
      e.select(id);
      e.setTool("rotate");
      e.focus(id);
      api.inspect(id);
      e.propsOf("Walker");
      e.propsOf("MeshInstance3D");
      e.pick(0.5, 0.5);
      e.disable();
      api.setCamera({ position: [0, 5, 10], target: [0, 0, 0] });
      api.setCamera(null);
      await api.advance(1);
      return { plain, edited: Math.random() };
    });
    expect(r.edited).toBe(r.plain);
  });
});
