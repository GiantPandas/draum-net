import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { HABIT_RULES } from "../src/node/habits.ts";
import { startServer, type Running } from "../src/node/server.ts";
import { fileProblems, fsOp, gamePath, hashOf, kindOf, listWorkspace, readText, typeLibs, WorkspaceError, writeText } from "../src/node/workspace.ts";

/** The files API of the studio (src/node/workspace.ts and its routes), on a small game in a temporary folder. */

function game(files: Record<string, string | Uint8Array>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "draum-ws-"));
  for (const [f, data] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), data);
  }
  return dir;
}

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const FILES = {
  "game.js": "export const game = { format: 1, name: 'T', main: 'scenes/main.scene.js' };\n",
  "scenes/main.scene.js": "import { node, Node3D } from 'draum';\nexport default node(Node3D, { name: 'Main' });\n",
  "scripts/player.js": "import { CharacterBody3D } from 'draum';\nexport class Player extends CharacterBody3D {}\n",
  "assets/box.asset.js": "export const asset = { format: 1, name: 'Box', type: 'prop' };\nexport default function build() {}\n",
  "assets/box.params.json": '{ "size": 1 }\n',
  "shaders/water.shader.js": "export const shader = { format: 1, kind: 'material', name: 'Water' };\nexport default function material() {}\n",
  "playtests/bot.test.js": "import { test } from 'draum/test';\n",
  "ui.html": "<div id=hud></div>\n",
  "game.feedback.md": "# Feedback\n",
  "textures/grass.png": PNG,
  "node_modules/x/index.js": "x\n",
  "dist/game.js": "x\n",
  ".draum/server.json": '{ "token": "secret" }\n',
};

/** Whether the temporary folder's disk ignores case (the default on macOS and Windows). */
const caseInsensitive = (() => {
  const dir = mkdtempSync(path.join(tmpdir(), "draum-case-"));
  writeFileSync(path.join(dir, "a"), "");
  return existsSync(path.join(dir, "A"));
})();
/** chmod 000 keeps a file from being read (not for root). */
const permissionsHold = process.getuid?.() !== 0 && process.platform !== "win32";

const isRefused = (fn: () => unknown, status: number) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(WorkspaceError);
    expect((e as WorkspaceError).status).toBe(status);
    return;
  }
  throw new Error("not refused");
};

describe("workspace: paths, kinds, hashes", () => {
  const root = game(FILES);
  const outside = game({ "secret.js": "export const leak = 1;\n" });
  symlinkSync(outside, path.join(root, "linked"));
  symlinkSync(path.join(outside, "secret.js"), path.join(root, "secret.js"));
  symlinkSync(path.join(root, ".draum"), path.join(root, "scripts", "peek"));
  symlinkSync(path.join(root, "scripts", "player.js"), path.join(root, "alias.js"));

  it("refuses paths that leave the game, dot and SKIP segments, absolute paths and links out", () => {
    for (const p of ["..", "../x.js", "scripts/../../x.js"]) isRefused(() => gamePath(root, p), 403);
    for (const p of [".", "./game.js", "scripts/./player.js", ".draum/server.json", ".git/config", "scripts/.hidden.js", "scripts/../.draum/server.json"]) isRefused(() => gamePath(root, p), 403);
    for (const p of ["node_modules/x/index.js", "dist/game.js", "exports/a.glb", "thumbs/a.png", "assets/node_modules/y.js"]) isRefused(() => gamePath(root, p), 403);
    isRefused(() => gamePath(root, path.join(root, "game.js")), 403);
    isRefused(() => gamePath(root, "/etc/hosts"), 403);
    for (const p of ["", "scripts//player.js", "scripts/", undefined, 3]) isRefused(() => gamePath(root, p), 400);
    // links: by real path, for files that exist and for new files under a linked folder
    isRefused(() => gamePath(root, "secret.js"), 403);
    isRefused(() => gamePath(root, "linked/secret.js"), 403);
    isRefused(() => gamePath(root, "linked/new.js"), 403);
    isRefused(() => gamePath(root, "scripts/peek/server.json"), 403);
    expect(gamePath(root, "alias.js")).toBe(path.join(root, "alias.js"));
    expect(gamePath(root, "scripts/new/deeper.js")).toBe(path.join(root, "scripts", "new", "deeper.js"));
    isRefused(() => readText(root, "linked/secret.js"), 403);
    isRefused(() => writeText(root, "linked/new.js", "x", null), 403);
    expect(existsSync(path.join(outside, "new.js"))).toBe(false);
  });

  it("refuses SKIP folders in any case, and hides them from the listing", () => {
    // a folder that is on disk as Dist is the dist folder on a case-insensitive disk
    const r = game({ "game.js": "x\n", "Dist/bundle.js": "built\n", "Node_Modules/pkg/index.js": "x\n", "Thumbs/a.png": PNG, "src/Exports/a.txt": "x\n" });
    for (const p of ["Dist/bundle.js", "DIST/bundle.js", "Node_Modules/pkg/index.js", "NODE_MODULES/pkg/index.js", "Thumbs/a.png", "src/Exports/a.txt", "Dist/new.js"]) isRefused(() => gamePath(r, p), 403);
    isRefused(() => writeText(r, "Dist/bundle.js", "x", hashOf("built\n")), 403);
    expect(readFileSync(path.join(r, "Dist/bundle.js"), "utf8")).toBe("built\n");
    expect(listWorkspace(r)).toEqual({ files: [expect.objectContaining({ path: "game.js" })], dirs: ["src"] });
    // and a link inside the game to one
    symlinkSync(path.join(r, "Dist"), path.join(r, "built"));
    isRefused(() => readText(r, "built/bundle.js"), 403);
  });

  it.runIf(caseInsensitive)("on a case-insensitive disk: refuses SKIP folders typed in another case, and answers with the path as it is on disk", () => {
    for (const p of ["DIST/game.js", "Dist/game.js", "Node_Modules/x/index.js", "NODE_MODULES/x/new.js"]) isRefused(() => readText(root, p), 403);
    expect(readText(root, "SCRIPTS/Player.JS")).toEqual({ path: "scripts/player.js", text: FILES["scripts/player.js"], hash: hashOf(FILES["scripts/player.js"]) });
    expect(gamePath(root, "Scripts/Player.js")).toBe(path.join(root, "scripts", "player.js"));
    // a new file in an existing folder: the folder as on disk, the new name as given
    expect(gamePath(root, "SCRIPTS/NewOne.js")).toBe(path.join(root, "scripts", "NewOne.js"));
    // links keep their own name
    expect(readText(root, "ALIAS.js").path).toBe("alias.js");

    // a save through another case writes the file that is there (its name unchanged) and reports its problems
    const first = writeText(root, "scripts/cased.js", "export const a = 1;\n", null);
    const r = writeText(root, "Scripts/Cased.js", "export const a = ;\n", first.hash);
    expect(r.path).toBe("scripts/cased.js");
    expect(r.problems).toEqual([{ level: "error", line: 1, column: 18, message: "Unexpected token" }]);
    expect(readdirSync(path.join(root, "scripts"))).toContain("cased.js");
    expect(readdirSync(path.join(root, "scripts"))).not.toContain("Cased.js");
    isRefused(() => writeText(root, "SCRIPTS/CASED.JS", "x", null), 409);

    // rename can change only the case of a name
    expect(fsOp(root, { op: "rename", path: "scripts/cased.js", to: "scripts/Cased.js" })).toEqual({ ok: true });
    expect(readdirSync(path.join(root, "scripts"))).toContain("Cased.js");
    expect(readText(root, "scripts/cased.js").path).toBe("scripts/Cased.js");
  });

  it.runIf(permissionsHold)("lists the rest when a file or a folder cannot be read", () => {
    const r = game({ "game.js": "x\n", "locked.txt": "x\n", "closed/a.js": "x\n", "open/b.js": "x\n" });
    chmodSync(path.join(r, "locked.txt"), 0o000);
    chmodSync(path.join(r, "closed"), 0o000);
    try {
      const { files, dirs } = listWorkspace(r);
      expect(files.map((f) => f.path)).toEqual(["game.js", "open/b.js"]);
      expect(dirs).toEqual(["closed", "open"]);
    } finally {
      chmodSync(path.join(r, "locked.txt"), 0o644);
      chmodSync(path.join(r, "closed"), 0o755);
    }
  });

  it("gives each file a kind", () => {
    const kinds: Record<string, string> = {
      "game.js": "game",
      "scenes/main.scene.js": "scene",
      "scripts/player.js": "script",
      "lib/util.js": "script",
      "lib/util.mjs": "script",
      "assets/box.asset.js": "asset",
      "assets/box.params.json": "params",
      "shaders/water.shader.js": "shader",
      "playtests/bot.test.js": "playtest",
      "playtests/helpers.js": "playtest",
      "scripts/math.test.js": "playtest",
      "ui.html": "ui",
      "styles/hud.css": "ui",
      "game.feedback.md": "notes",
      "README.md": "doc",
      "textures/grass.png": "image",
      "playtests/shot.png": "image",
      "sounds/hit.wav": "audio",
      "music/theme.ogg": "audio",
      "data/level.json": "other",
      "notes.txt": "other",
      "menu.html": "other",
      "data.bin": "other",
    };
    for (const [p, k] of Object.entries(kinds)) expect([p, kindOf(p)]).toEqual([p, k]);
  });

  it("lists files with size, hash, kind and text, and folders, without hidden, SKIP or outside paths", () => {
    const { files, dirs } = listWorkspace(root);
    const paths = files.map((f) => f.path);
    expect(paths).toEqual([...paths].sort());
    expect(paths).toEqual(expect.arrayContaining(["game.js", "scenes/main.scene.js", "scripts/player.js", "assets/box.params.json", "textures/grass.png", "alias.js"]));
    for (const p of paths) expect(p).not.toMatch(/(^|\/)(\.|node_modules\/|dist\/)|secret|linked|peek/);
    expect(dirs).toEqual(["assets", "playtests", "scenes", "scripts", "shaders", "textures"]);
    const g = files.find((f) => f.path === "game.js")!;
    expect(g).toMatchObject({ kind: "game", text: true, size: FILES["game.js"].length, hash: createHash("sha1").update(FILES["game.js"]).digest("hex").slice(0, 16) });
    expect(typeof g.mtime).toBe("number");
    expect(files.find((f) => f.path === "textures/grass.png")).toMatchObject({ kind: "image", text: false, size: PNG.length, hash: hashOf(PNG) });
  });

  it("hashes the bytes: the first 16 hex chars of sha1", () => {
    expect(hashOf("abc")).toBe("a9993e364706816a");
    expect(hashOf(Buffer.from("abc"))).toBe("a9993e364706816a");
    expect(readText(root, "game.js").hash).toBe(hashOf(FILES["game.js"]));
  });

  it("reads and writes text files only", () => {
    isRefused(() => readText(root, "textures/grass.png"), 415);
    isRefused(() => writeText(root, "textures/grass.png", "x", hashOf(PNG)), 415);
    isRefused(() => readText(root, "scripts/missing.js"), 404);
    isRefused(() => readText(root, "scripts"), 415);
    isRefused(() => writeText(root, "scripts/big.js", "x".repeat(2 * 1024 * 1024 + 1), null), 413);
    isRefused(() => writeText(root, "scripts/a.js", "x", undefined), 400);
    isRefused(() => writeText(root, "scripts/a.js", 5, null), 400);
  });

  it("reports the static check of the written file", () => {
    const r = writeText(root, "scripts/broken.js", "import { x } from 'lodash';\nimport y from './nope.js';\nexport const a = ;\n", null);
    expect(r.problems).toEqual([{ level: "error", line: 3, column: 18, message: "Unexpected token" }]);
    const imports = writeText(root, "scripts/broken.js", "import { x } from 'lodash';\nimport y from './nope.js';\n", r.hash);
    expect(imports.problems.map((p) => [p.line, p.message.slice(0, 30)])).toEqual([
      [1, 'import "lodash": a game can im'],
      [2, 'import "./nope.js": no such fi'],
    ]);
    expect(writeText(root, "scripts/fine.js", "import { node } from 'draum';\nimport { Player } from './player.js';\n", null).problems).toEqual([]);
    expect(writeText(root, "assets/box.params.json", '{\n  "size": 1\n  "color": "red"\n}\n', hashOf(FILES["assets/box.params.json"])).problems).toEqual([
      { level: "error", line: 3, column: 3, message: "Expected ',' or '}' after property value" },
    ]);
    expect(writeText(root, "notes.md", "# a\n", null).problems).toEqual([]);
    // a shader file: its header, params and default export too
    const shader = writeText(root, "shaders/sea.shader.js", "export const shader = { format: 1, kind: 'mesh', name: 'Water' };\nexport const params = { speed: { type: 'number', default: 9, max: 5 } };\n", null);
    expect(shader.problems.map((p) => [p.level, p.line, p.message.slice(0, 40)])).toEqual([
      ["error", 1, "the header needs kind: 'material' (a mat"],
      ["warning", 2, 'param "speed": default 9 is above max 5'],
      ["error", undefined, "a shader needs `export default function "],
    ]);
  });

  it("reports the habits of the written file, with the rule before the message", () => {
    const code = "import { Node3D } from 'draum';\nlet best = 0;\nexport class Waiter extends Node3D {\n  ready() {\n    while (Date.now() < this.until) {}\n    best++;\n    this.r = new XMLHttpRequest();\n  }\n}\n";
    // busy-wait is an error of the check too: it is listed once
    expect(writeText(root, "scripts/habits.js", code, null).problems).toEqual([
      { level: "error", line: 5, column: 5, message: `busy-wait: ${HABIT_RULES["busy-wait"].message}` },
      { level: "info", line: 6, column: 5, message: `module-state: ${HABIT_RULES["module-state"].message}` },
      { level: "warning", line: 7, column: 14, message: `xhr: ${HABIT_RULES.xhr.message}` },
    ]);
    expect(fileProblems(root, "scripts/habits.js", code).filter((p) => p.message.startsWith("busy-wait"))).toHaveLength(1);
    expect(writeText(root, "ui.html", '<div id=hud></div>\n<input id="name">\n', hashOf(FILES["ui.html"])).problems).toEqual([
      { level: "warning", line: 2, column: 1, message: `ui-text-input: ${HABIT_RULES["ui-text-input"].message}` },
    ]);
  });

  it("marks every habit site of the file, past check's cap of 3 per rule", () => {
    const loops = Array.from({ length: 5 }, () => "    while (performance.now() < this.end) {}");
    const code = ["export class Waiter {", "  ready() {", ...loops, "  }", "}", ""].join("\n");
    expect(writeText(root, "scripts/waits.js", code, null).problems.map((p) => [p.level, p.line, p.message.split(":")[0]])).toEqual([3, 4, 5, 6, 7].map((line) => ["error", line, "busy-wait"]));
  });
});

// ---------------------------------------------------------------------------------------------------------------

interface Reply {
  status: number;
  json: any;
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

describe("the files API", () => {
  let root: string;
  let server: Running;
  const messages: any[] = [];
  let ws: WebSocket;

  beforeAll(async () => {
    root = game(FILES);
    server = await startServer({ root, watch: true });
    ws = new WebSocket(`${server.url.replace(/^http/, "ws")}/ws`);
    ws.on("message", (d) => messages.push(JSON.parse(String(d))));
    await new Promise((ok, fail) => {
      ws.once("open", ok);
      ws.once("error", fail);
    });
  });

  afterAll(async () => {
    ws?.close();
    await server?.close();
  });

  /** The first watcher message (from now on) with a change for path, within 5 s. */
  const nextChange = (p: string, event: string) => {
    const from = messages.length;
    return new Promise<any>((ok, fail) => {
      const t0 = Date.now();
      const look = () => {
        const m = messages.slice(from).find((m) => m.type === "files" && m.changes?.some((c: any) => c.path === p && c.event === event));
        if (m) return ok(m);
        if (Date.now() - t0 > 5000) return fail(new Error(`no ${event} of ${p}; got ${JSON.stringify(messages.slice(from))}`));
        setTimeout(look, 25);
      };
      look();
    });
  };

  it("lists files and folders", async () => {
    const r = await call(server, "GET", "/api/files");
    expect(r.status).toBe(200);
    expect(r.json.dirs).toEqual(["assets", "playtests", "scenes", "scripts", "shaders", "textures"]);
    expect(r.json.files.find((f: any) => f.path === "scenes/main.scene.js")).toMatchObject({ kind: "scene", text: true, hash: hashOf(FILES["scenes/main.scene.js"]) });
    expect(r.json.files.some((f: any) => f.path.startsWith(".draum") || f.path.startsWith("node_modules") || f.path.startsWith("dist"))).toBe(false);
  });

  it("reads a file, refuses bad paths, non-text files and missing files", async () => {
    const r = await call(server, "GET", `/api/file?path=${q("game.js")}`);
    expect(r).toEqual({ status: 200, json: { path: "game.js", text: FILES["game.js"], hash: hashOf(FILES["game.js"]) } });
    expect((await call(server, "GET", `/api/file?path=${q("../etc/hosts")}`)).status).toBe(403);
    expect((await call(server, "GET", `/api/file?path=${q("/etc/hosts")}`)).status).toBe(403);
    const dot = await call(server, "GET", `/api/file?path=${q(".draum/server.json")}`);
    expect(dot.status).toBe(403);
    expect(JSON.stringify(dot.json)).not.toContain("secret");
    expect((await call(server, "GET", `/api/file?path=${q("node_modules/x/index.js")}`)).status).toBe(403);
    expect((await call(server, "GET", `/api/file?path=${q("textures/grass.png")}`)).status).toBe(415);
    expect((await call(server, "GET", `/api/file?path=${q("scripts/nope.js")}`)).status).toBe(404);
    expect((await call(server, "GET", "/api/file")).status).toBe(400);
  });

  it("writes with the base hash, answers 409 with the disk text on a stale base, and creates with base null", async () => {
    const before = await call(server, "GET", `/api/file?path=${q("scripts/player.js")}`);
    const mine = before.json.text + "// mine\n";
    const saved = await call(server, "PUT", "/api/file", { path: "scripts/player.js", text: mine, base: before.json.hash }, WRITE);
    expect(saved).toEqual({ status: 200, json: { path: "scripts/player.js", hash: hashOf(mine), problems: [] } });
    expect(readFileSync(path.join(root, "scripts/player.js"), "utf8")).toBe(mine);

    // the agent edits the file; a save from the old base must not overwrite it
    const theirs = mine + "// theirs\n";
    writeFileSync(path.join(root, "scripts/player.js"), theirs);
    const stale = await call(server, "PUT", "/api/file", { path: "scripts/player.js", text: mine + "// again\n", base: saved.json.hash }, WRITE);
    expect(stale).toEqual({ status: 409, json: { error: "changed", path: "scripts/player.js", text: theirs, hash: hashOf(theirs) } });
    expect(readFileSync(path.join(root, "scripts/player.js"), "utf8")).toBe(theirs);

    const exists = await call(server, "PUT", "/api/file", { path: "game.js", text: "x", base: null }, WRITE);
    expect(exists).toEqual({ status: 409, json: { error: "changed", path: "game.js", text: FILES["game.js"], hash: hashOf(FILES["game.js"]) } });
    const gone = await call(server, "PUT", "/api/file", { path: "scripts/gone.js", text: "x", base: "0123456789abcdef" }, WRITE);
    expect(gone).toEqual({ status: 409, json: { error: "changed", path: "scripts/gone.js", text: null, hash: null } });

    const created = await call(server, "PUT", "/api/file", { path: "scripts/enemies/slime.js", text: "export const hp = ;\n", base: null }, WRITE);
    expect(created.status).toBe(200);
    expect(created.json.problems).toEqual([{ level: "error", line: 1, column: 19, message: "Unexpected token" }]);
    expect(readFileSync(path.join(root, "scripts/enemies/slime.js"), "utf8")).toBe("export const hp = ;\n");
    expect((await call(server, "PUT", "/api/file", { path: "textures/x.png", text: "x", base: null }, WRITE)).status).toBe(415);
    expect((await call(server, "PUT", "/api/file", { path: ".draum/server.json", text: "{}", base: null }, WRITE)).status).toBe(403);
  });

  it("makes folders, renames files and folders, and refuses a target that exists", async () => {
    expect(await call(server, "POST", "/api/fs", { op: "mkdir", path: "levels/forest" }, WRITE)).toEqual({ status: 200, json: { ok: true } });
    expect(existsSync(path.join(root, "levels/forest"))).toBe(true);
    expect((await call(server, "POST", "/api/fs", { op: "mkdir", path: "levels/forest" }, WRITE)).status).toBe(409);

    writeFileSync(path.join(root, "levels/forest/a.js"), "export const a = 1;\n");
    expect((await call(server, "POST", "/api/fs", { op: "rename", path: "levels/forest/a.js", to: "levels/forest/b.js" }, WRITE)).status).toBe(200);
    expect(existsSync(path.join(root, "levels/forest/a.js"))).toBe(false);
    expect(readFileSync(path.join(root, "levels/forest/b.js"), "utf8")).toBe("export const a = 1;\n");

    expect((await call(server, "POST", "/api/fs", { op: "rename", path: "levels", to: "worlds" }, WRITE)).status).toBe(200);
    expect(readFileSync(path.join(root, "worlds/forest/b.js"), "utf8")).toBe("export const a = 1;\n");
    const list = (await call(server, "GET", "/api/files")).json;
    expect(list.dirs).toEqual(expect.arrayContaining(["worlds", "worlds/forest"]));
    expect(list.dirs).not.toContain("levels");
    expect(list.files.map((f: any) => f.path)).toContain("worlds/forest/b.js");

    expect((await call(server, "POST", "/api/fs", { op: "rename", path: "worlds/forest/b.js", to: "game.js" }, WRITE)).status).toBe(409);
    expect((await call(server, "POST", "/api/fs", { op: "rename", path: "worlds", to: "worlds/inner" }, WRITE)).status).toBe(400);
    expect((await call(server, "POST", "/api/fs", { op: "rename", path: "worlds/missing.js", to: "worlds/x.js" }, WRITE)).status).toBe(404);
    expect((await call(server, "POST", "/api/fs", { op: "rename", path: "game.js", to: "../game.js" }, WRITE)).status).toBe(403);
    expect((await call(server, "POST", "/api/fs", { op: "chmod", path: "game.js" }, WRITE)).status).toBe(400);
  });

  it("deletes to .draum/trash/<stamp>/<path>, checking base for a file", async () => {
    const text = "export const old = 1;\n";
    writeFileSync(path.join(root, "scripts/old.js"), text);
    expect((await call(server, "POST", "/api/fs", { op: "delete", path: "scripts/old.js", base: "0123456789abcdef" }, WRITE)).json).toEqual({ error: "changed", path: "scripts/old.js", text, hash: hashOf(text) });
    expect(existsSync(path.join(root, "scripts/old.js"))).toBe(true);
    expect(await call(server, "POST", "/api/fs", { op: "delete", path: "scripts/old.js", base: hashOf(text) }, WRITE)).toEqual({ status: 200, json: { ok: true } });
    expect(existsSync(path.join(root, "scripts/old.js"))).toBe(false);
    const trash = path.join(root, ".draum", "trash");
    const stamps = readdirSync(trash);
    expect(stamps.every((s) => /^\d{8}-\d{6}(-\d+)?$/.test(s))).toBe(true);
    expect(stamps.map((s) => existsSync(path.join(trash, s, "scripts/old.js")) && readFileSync(path.join(trash, s, "scripts/old.js"), "utf8"))).toContain(text);
    expect((await call(server, "GET", "/api/files")).json.files.map((f: any) => f.path)).not.toContain("scripts/old.js");

    // the same path deleted twice keeps both copies; a folder goes whole
    writeFileSync(path.join(root, "scripts/old.js"), "second\n");
    expect((await call(server, "POST", "/api/fs", { op: "delete", path: "scripts/old.js" }, WRITE)).status).toBe(200);
    const copies = readdirSync(trash).flatMap((s) => (existsSync(path.join(trash, s, "scripts/old.js")) ? [readFileSync(path.join(trash, s, "scripts/old.js"), "utf8")] : []));
    expect(copies.sort()).toEqual([text, "second\n"].sort());
    expect((await call(server, "POST", "/api/fs", { op: "delete", path: "worlds" }, WRITE)).status).toBe(200);
    expect(existsSync(path.join(root, "worlds"))).toBe(false);
    expect(readdirSync(trash).some((s) => existsSync(path.join(trash, s, "worlds/forest/b.js")))).toBe(true);
    expect((await call(server, "POST", "/api/fs", { op: "delete", path: "worlds" }, WRITE)).status).toBe(404);
    expect((await call(server, "POST", "/api/fs", { op: "delete", path: ".draum/trash" }, WRITE)).status).toBe(403);
  });

  it("refuses SKIP folders typed in another case", async () => {
    expect((await call(server, "GET", `/api/file?path=${q("DIST/game.js")}`)).status).toBe(403);
    expect((await call(server, "PUT", "/api/file", { path: "Dist/game.js", text: "overwritten\n", base: hashOf("x\n") }, WRITE)).status).toBe(403);
    expect((await call(server, "PUT", "/api/file", { path: "Node_Modules/x/index.js", text: "overwritten\n", base: hashOf("x\n") }, WRITE)).status).toBe(403);
    expect(readFileSync(path.join(root, "dist/game.js"), "utf8")).toBe("x\n");
    expect(readFileSync(path.join(root, "node_modules/x/index.js"), "utf8")).toBe("x\n");
  });

  it.runIf(permissionsHold)("lists the files it can read when one cannot be read", async () => {
    writeFileSync(path.join(root, "locked.txt"), "x\n");
    chmodSync(path.join(root, "locked.txt"), 0o000);
    try {
      const r = await call(server, "GET", "/api/files");
      expect(r.status).toBe(200);
      expect(r.json.files.map((f: any) => f.path)).toContain("game.js");
      expect(r.json.files.map((f: any) => f.path)).not.toContain("locked.txt");
    } finally {
      chmodSync(path.join(root, "locked.txt"), 0o644);
    }
  });

  it("refuses writes without the x-draum header", async () => {
    expect((await call(server, "PUT", "/api/file", { path: "scripts/x.js", text: "x", base: null })).status).toBe(403);
    expect((await call(server, "POST", "/api/fs", { op: "mkdir", path: "nope" })).status).toBe(403);
    expect((await call(server, "POST", "/api/fs", { op: "delete", path: "game.js" })).status).toBe(403);
    expect(existsSync(path.join(root, "scripts/x.js"))).toBe(false);
    expect(existsSync(path.join(root, "nope"))).toBe(false);
    expect(existsSync(path.join(root, "game.js"))).toBe(true);
    // and other host names (DNS rebinding)
    expect((await call(server, "GET", "/api/files", undefined, { host: "evil.example" })).status).toBe(403);
  });

  it("tells dev pages what changed: path, event and hash", async () => {
    const added = nextChange("scripts/live.js", "add");
    const put = await call(server, "PUT", "/api/file", { path: "scripts/live.js", text: "export const live = 1;\n", base: null }, WRITE);
    const m1 = await added;
    expect(m1.files).toContain("scripts/live.js");
    expect(m1.changes).toContainEqual({ path: "scripts/live.js", event: "add", hash: put.json.hash });
    expect(m1.changes.some((c: any) => c.path.endsWith(".tmp"))).toBe(false);

    // the agent's own write
    const changed = nextChange("scripts/live.js", "change");
    writeFileSync(path.join(root, "scripts/live.js"), "export const live = 2;\n");
    expect((await changed).changes).toContainEqual({ path: "scripts/live.js", event: "change", hash: hashOf("export const live = 2;\n") });

    const unlinked = nextChange("scripts/live.js", "unlink");
    await call(server, "POST", "/api/fs", { op: "delete", path: "scripts/live.js" }, WRITE);
    expect((await unlinked).changes).toContainEqual({ path: "scripts/live.js", event: "unlink" });

    const dir = nextChange("maps", "addDir");
    await call(server, "POST", "/api/fs", { op: "mkdir", path: "maps" }, WRITE);
    expect((await dir).changes).toContainEqual({ path: "maps", event: "addDir" });
  });

  it("tells dev pages about the notes file: a notes message, and the change in `changes` (not in `files`)", async () => {
    const changed = nextChange("game.feedback.md", "change");
    const from = messages.length;
    appendFileSync(path.join(root, "game.feedback.md"), "\n## 1 · open\n");
    const m = await changed;
    expect(m.changes).toContainEqual({ path: "game.feedback.md", event: "change", hash: hashOf(readFileSync(path.join(root, "game.feedback.md"))) });
    expect(m.files).not.toContain("game.feedback.md");
    expect(messages.slice(from)).toContainEqual({ type: "notes" });

    const unlinked = nextChange("game.feedback.md", "unlink");
    await call(server, "POST", "/api/fs", { op: "delete", path: "game.feedback.md" }, WRITE);
    await unlinked;
    // the dev page's first note makes the file again
    const added = nextChange("game.feedback.md", "add");
    expect((await call(server, "POST", "/api/notes", { text: "the jump is too floaty" }, WRITE)).status).toBe(200);
    expect((await added).changes).toContainEqual({ path: "game.feedback.md", event: "add", hash: hashOf(readFileSync(path.join(root, "game.feedback.md"))) });
  });

  it("serves the declarations the code editor needs", async () => {
    const r = await call(server, "GET", "/api/types");
    expect(r.status).toBe(200);
    const libs = new Map<string, string>(r.json.libs.map((l: { path: string; text: string }) => [l.path, l.text]));
    for (const p of libs.keys()) expect(p).toMatch(/^file:\/\/\/node_modules\/(draum|@types\/three|@types\/webxr|skap)\//);
    expect(libs.get("file:///node_modules/draum/index.d.ts")).toContain("./dist/types/engine/index.js");
    expect(libs.get("file:///node_modules/draum/test.d.ts")).toContain("./dist/types/engine/test.js");
    expect(JSON.parse(libs.get("file:///node_modules/draum/package.json")!).exports).toEqual({ ".": { types: "./index.d.ts" }, "./test": { types: "./test.d.ts" } });
    expect(libs.get("file:///node_modules/draum/dist/types/engine/physics.d.ts")).toMatch(/export declare class CharacterBody3D\b/);
    expect(libs.get("file:///node_modules/@types/three/src/math/Vector3.d.ts")).toMatch(/export class Vector3\b/);
    expect(libs.has("file:///node_modules/@types/three/examples/jsm/controls/OrbitControls.d.ts")).toBe(true);
    expect(JSON.parse(libs.get("file:///node_modules/@types/three/package.json")!).exports["./addons/*"]).toBe("./examples/jsm/*");
    expect(libs.has("file:///node_modules/skap/dist/types/runtime/index.d.ts")).toBe(true);
    expect(JSON.parse(libs.get("file:///node_modules/skap/package.json")!).exports["./runtime"]).toEqual({ types: "./dist/types/runtime/index.d.ts" });
    expect(typeLibs()).toBe(typeLibs()); // read once
  });

  it("asks for a session in password mode", async () => {
    const s = await startServer({ root, password: "correct horse" });
    try {
      expect((await call(s, "GET", "/api/files")).status).toBe(401);
      expect((await call(s, "GET", `/api/file?path=game.js`)).status).toBe(401);
      expect((await call(s, "GET", "/api/types")).status).toBe(401);
      expect((await call(s, "PUT", "/api/file", { path: "scripts/pw.js", text: "x", base: null }, WRITE)).status).toBe(401);
      expect((await call(s, "POST", "/api/fs", { op: "mkdir", path: "pw" }, WRITE)).status).toBe(401);
      expect(existsSync(path.join(root, "scripts/pw.js"))).toBe(false);
      const auth = { authorization: "Bearer correct horse" };
      expect((await call(s, "GET", "/api/files", undefined, auth)).status).toBe(200);
      expect((await call(s, "PUT", "/api/file", { path: "scripts/pw.js", text: "x", base: null }, { ...WRITE, ...auth })).status).toBe(200);
    } finally {
      await s.close();
    }
  });
});

describe("the declarations in Monaco's TypeScript", () => {
  it("resolve draum, draum/test, three, three/addons and skap/runtime from a game file (moduleResolution bundler)", async () => {
    const lib = "monaco-editor/languages/features/typescript/lib";
    const { typescript: ts } = await import(`${lib}/typescriptServices.js`);
    const { libFileMap } = await import(`${lib}/lib.js`);
    const extra = Object.fromEntries(typeLibs().libs.map((l) => [l.path, l.text]));
    const file = "file:///game/scripts/player.js";
    const files: Record<string, string> = {
      [file]: [
        "import { CharacterBody3D } from 'draum';",
        "import { test } from 'draum/test';",
        "import * as THREE from 'three';",
        "import { OrbitControls } from 'three/addons/controls/OrbitControls.js';",
        "import { resolveParams } from 'skap/runtime';",
        "export class Player extends CharacterBody3D {",
        "  physicsProcess(dt) { this.velocity.copy(new THREE.Vector3(0, 1, 0)); this.moveAndSlide(); }",
        "}",
        "",
      ].join("\n"),
    };
    // the host Monaco's TypeScriptWorker gives the service: models, extra libs and the default libs, no disk
    const text = (f: string): string | undefined => files[f] ?? libFileMap[f] ?? extra[f];
    const options = { target: 99, module: 99, moduleResolution: 100, allowJs: true, checkJs: true, allowNonTsExtensions: true, noEmit: true, lib: ["lib.esnext.full.d.ts"] };
    const service = ts.createLanguageService({
      getCompilationSettings: () => options,
      getScriptFileNames: () => [...Object.keys(files), ...Object.keys(extra)],
      getScriptVersion: () => "1",
      getScriptSnapshot: (f: string) => (text(f) === undefined ? undefined : ts.ScriptSnapshot.fromString(text(f))),
      getCurrentDirectory: () => "",
      getDefaultLibFileName: () => "lib.esnext.full.d.ts",
      readFile: text,
      fileExists: (f: string) => text(f) !== undefined,
    });
    expect(service.getSemanticDiagnostics(file).map((d: any) => ts.flattenDiagnosticMessageText(d.messageText, "\n"))).toEqual([]);
    const info = (word: string) => ts.displayPartsToString(service.getQuickInfoAtPosition(file, files[file].indexOf(word))?.displayParts ?? []);
    expect(info("CharacterBody3D")).toContain("class CharacterBody3D");
    expect(info("velocity")).toContain("Vector3");
    expect(info("OrbitControls")).toContain("class OrbitControls");
    expect(info("resolveParams")).toContain("function resolveParams");
    expect(info("test")).toContain("test(name: string");
  });
});
