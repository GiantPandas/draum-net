import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { outline } from "../src/node/scene-source.ts";
import { startServer, type Running } from "../src/node/server.ts";
import { hashOf } from "../src/node/workspace.ts";

/** The scene editor's routes: GET /api/scene (the outline of a scene file) and POST /api/scene/edit (ops in place). */

const SCENE = `import { node, Node3D, MeshInstance3D } from 'draum';
import { Player } from '../scripts/player.js';

// a helper: its nodes are not editable from the outline
function post(x) {
  return node(Node3D, { name: 'Post', position: [x, 0, 0] });
}

export default node(Node3D, { name: 'Main' }, [
  node(Player, { name: 'Player', position: [0, 1, 0] }),
  node(Node3D, { name: 'Box', scale: 2 }),
  post(3),
]);
`;

const FILES: Record<string, string> = {
  "game.js": "export const game = { format: 1, name: 'T', main: 'scenes/main.scene.js' };\n",
  "scenes/main.scene.js": SCENE,
  "scenes/broken.scene.js": "import { node, Node3D } from 'draum';\nexport default node(Node3D, { name: ,\n",
  "scripts/player.js": "import { CharacterBody3D } from 'draum';\nexport class Player extends CharacterBody3D {}\n",
};

function game(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "draum-scene-"));
  for (const [f, data] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), data);
  }
  return dir;
}

interface Reply {
  status: number;
  json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** A request with the Host header set by hand (fetch drops it), as the dev page on localhost sends it. */
function call(s: Running, method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
  return new Promise((ok, fail) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = request(`${s.url}${url}`, { method, headers: { host: `localhost:${s.port}`, ...(data ? { "content-type": "application/json" } : {}), ...headers } }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (text += c));
      res.on("end", () => {
        let json: unknown = text;
        try {
          json = JSON.parse(text);
        } catch {}
        ok({ status: res.statusCode ?? 0, json });
      });
    });
    req.on("error", fail);
    req.end(data);
  });
}

const WRITE = { "x-draum": "1" };
const q = encodeURIComponent;
const main = "scenes/main.scene.js";
/** The id of the call named `name` in a scene's outline. */
const idOf = (o: ReturnType<typeof outline>, name: string) => Object.values(o.calls).find((c) => c.props.entries.some((e) => e.key === "name" && e.value === name))!.id;

describe("scene routes", () => {
  let root: string;
  let server: Running;
  const disk = (p: string) => readFileSync(path.join(root, p), "utf8");

  beforeAll(async () => {
    root = game(FILES);
    server = await startServer({ root });
  });
  afterAll(async () => {
    await server?.close();
  });

  it("GET /api/scene gives the path, hash, text and outline", async () => {
    const r = await call(server, "GET", `/api/scene?path=${q(main)}`);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ path: main, hash: hashOf(SCENE), text: SCENE, outline: JSON.parse(JSON.stringify(outline(SCENE, main))) });
    const o = r.json.outline;
    expect(o.ok).toBe(true);
    expect(o.root).toBe("9:16");
    const player = o.calls[idOf(o, "Player")];
    expect(player).toMatchObject({ editable: true, parent: "9:16", type: { text: "Player", import: { path: "scripts/player.js" } } });
    const helper = Object.values(o.calls as Record<string, { type: { text: string }; editable: boolean; reason?: string; props: { entries: { key: string; value?: unknown }[] } }>).find((c) => c.props.entries.some((e) => e.value === "Post"))!;
    expect(helper).toMatchObject({ editable: false, reason: "made in a loop or a helper function" });
  });

  it("GET /api/scene of a file that does not parse gives ok: false with where", async () => {
    const r = await call(server, "GET", `/api/scene?path=${q("scenes/broken.scene.js")}`);
    expect(r.status).toBe(200);
    expect(r.json.outline).toMatchObject({ ok: false, error: { line: 2 } });
  });

  it("GET /api/scene refuses what the files API refuses", async () => {
    expect((await call(server, "GET", `/api/scene?path=${q("scenes/nope.scene.js")}`)).status).toBe(404);
    expect((await call(server, "GET", `/api/scene?path=${q("../etc/hosts")}`)).status).toBe(403);
    expect((await call(server, "GET", `/api/scene?path=${q(".draum/x.js")}`)).status).toBe(403);
    expect((await call(server, "GET", "/api/scene")).status).toBe(400);
  });

  it("POST /api/scene/edit applies ops, writes the file and changes only what they touch", async () => {
    const before = await call(server, "GET", `/api/scene?path=${q(main)}`);
    const player = idOf(before.json.outline, "Player");
    const box = idOf(before.json.outline, "Box");
    const r = await call(
      server,
      "POST",
      "/api/scene/edit",
      {
        path: main,
        base: before.json.hash,
        ops: [
          { op: "set", id: player, key: "position", value: [1.23456, 1, -0] },
          { op: "set", id: box, key: "visible", value: false },
        ],
      },
      WRITE,
    );
    expect(r.status).toBe(200);
    const text = disk(main);
    expect(r.json).toMatchObject({ path: main, hash: hashOf(text), text, results: [{ op: "set", id: player, changed: true }, { op: "set", id: box, changed: true }], problems: [] });
    expect(r.json.ids[player]).toBe(player);
    expect(r.json.outline).toEqual(JSON.parse(JSON.stringify(outline(text, main))));
    const a = SCENE.split("\n");
    const b = text.split("\n");
    expect(b.length).toBe(a.length);
    const diff = a.flatMap((l, i) => (l === b[i] ? [] : [[l, b[i]]]));
    expect(diff).toEqual([
      ["  node(Player, { name: 'Player', position: [0, 1, 0] }),", "  node(Player, { name: 'Player', position: [1.2346, 1, 0] }),"],
      ["  node(Node3D, { name: 'Box', scale: 2 }),", "  node(Node3D, { name: 'Box', scale: 2, visible: false }),"],
    ]);
  });

  it("adds a node with its import and gives the new call's id", async () => {
    const cur = await call(server, "GET", `/api/scene?path=${q(main)}`);
    const r = await call(
      server,
      "POST",
      "/api/scene/edit",
      { path: main, base: cur.json.hash, ops: [{ op: "add", parent: cur.json.outline.root, code: "node(MeshInstance3D, { name: 'Mesh' })" }, { op: "add", parent: cur.json.outline.root, code: "node(Area3D)", imports: [{ name: "Area3D", from: "draum" }] }] },
      WRITE,
    );
    expect(r.status).toBe(200);
    expect(r.json.text).toContain("import { node, Node3D, MeshInstance3D, Area3D } from 'draum';");
    const added = r.json.results.map((x: { id: string }) => x.id);
    expect(r.json.outline.calls[added[0]].type.text).toBe("MeshInstance3D");
    expect(r.json.outline.calls[added[1]].type.text).toBe("Area3D");
    expect(disk(main)).toBe(r.json.text);
  });

  it("answers 409 with the disk's text and hash when the base is stale, and writes nothing", async () => {
    const cur = await call(server, "GET", `/api/scene?path=${q(main)}`);
    const player = idOf(cur.json.outline, "Player");
    // the agent writes the file meanwhile
    const agent = cur.json.text.replace("// a helper", "// a helper (the agent was here)");
    writeFileSync(path.join(root, main), agent);
    const r = await call(server, "POST", "/api/scene/edit", { path: main, base: cur.json.hash, ops: [{ op: "set", id: player, key: "name", value: "Hero" }] }, WRITE);
    expect(r).toEqual({ status: 409, json: { error: "changed", path: main, text: agent, hash: hashOf(agent) } });
    expect(disk(main)).toBe(agent);
  });

  it("answers 422 with the op when an op cannot be applied, and writes nothing", async () => {
    const cur = await call(server, "GET", `/api/scene?path=${q(main)}`);
    const o = cur.json.outline;
    const helper = Object.values(o.calls as Record<string, { id: string; editable: boolean }>).find((c) => !c.editable)!.id;
    const ops = [
      { op: "set", id: idOf(o, "Player"), key: "name", value: "Hero" },
      { op: "remove", id: helper },
    ];
    const r = await call(server, "POST", "/api/scene/edit", { path: main, base: cur.json.hash, ops }, WRITE);
    expect(r.status).toBe(422);
    expect(r.json).toMatchObject({ code: "not-editable", op: ops[1], index: 1 });
    expect(r.json.error).toContain("made in a loop or a helper function");
    expect(disk(main)).toBe(cur.json.text);
    const missing = await call(server, "POST", "/api/scene/edit", { path: main, base: cur.json.hash, ops: [{ op: "remove", id: "999:1" }] }, WRITE);
    expect(missing.status).toBe(422);
    expect(missing.json.code).toBe("not-found");
    const broken = await call(server, "GET", `/api/scene?path=${q("scenes/broken.scene.js")}`);
    const parse = await call(server, "POST", "/api/scene/edit", { path: "scenes/broken.scene.js", base: broken.json.hash, ops: [] }, WRITE);
    expect(parse.status).toBe(422);
    expect(parse.json.code).toBe("parse");
  });

  it("refuses edits without ops, of a missing file, or without the write header", async () => {
    const cur = await call(server, "GET", `/api/scene?path=${q(main)}`);
    expect((await call(server, "POST", "/api/scene/edit", { path: main, base: cur.json.hash }, WRITE)).status).toBe(400);
    expect((await call(server, "POST", "/api/scene/edit", { path: "scenes/gone.scene.js", base: null, ops: [] }, WRITE)).status).toBe(404);
    expect((await call(server, "POST", "/api/scene/edit", { path: "scenes/gone.scene.js", base: "0000000000000000", ops: [] }, WRITE)).status).toBe(409);
    const noHeader = await call(server, "POST", "/api/scene/edit", { path: main, base: cur.json.hash, ops: [] });
    expect(noHeader.status).toBe(403);
    expect((await call(server, "POST", "/api/scene/edit", { path: "../x.scene.js", base: null, ops: [] }, WRITE)).status).toBe(403);
    expect(disk(main)).toBe(cur.json.text);
  });
});

describe("scene routes behind a password", () => {
  let root: string;
  let server: Running;
  beforeAll(async () => {
    root = game(FILES);
    server = await startServer({ root, password: "pw" });
  });
  afterAll(async () => {
    await server?.close();
  });

  it("need a session (or the bearer password)", async () => {
    expect((await call(server, "GET", `/api/scene?path=${q(main)}`)).status).toBe(401);
    expect((await call(server, "POST", "/api/scene/edit", { path: main, base: hashOf(SCENE), ops: [] }, WRITE)).status).toBe(401);
    const ok = await call(server, "GET", `/api/scene?path=${q(main)}`, undefined, { authorization: "Bearer pw" });
    expect(ok.status).toBe(200);
    const edit = await call(server, "POST", "/api/scene/edit", { path: main, base: ok.json.hash, ops: [{ op: "set", id: idOf(ok.json.outline, "Box"), key: "scale", value: 3 }] }, { ...WRITE, authorization: "Bearer pw" });
    expect(edit.status).toBe(200);
    expect(readFileSync(path.join(root, main), "utf8")).toContain("node(Node3D, { name: 'Box', scale: 3 }),");
  });
});
