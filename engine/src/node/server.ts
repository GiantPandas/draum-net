import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import { watch, type FSWatcher } from "chokidar";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import type { WebSocket } from "ws";
import { LIBS } from "../shared/importmap.js";
import { checkGame } from "./check.js";
import { addNote, freshFile, inside, listFiles, readNotes, sceneFiles, updateNote, workDir, writeAtomic, type Vec3 } from "./files.js";
import { runJob, sceneLoadSite, type Job } from "./jobs.js";
import { DIST, packageDir, VERSION } from "./paths.js";
import { Renderer } from "./renderer.js";
import { patchThreeCore } from "./three-uuid.js";
import { applyOps, outline, SceneEditError, type EditResult, type SceneOp } from "./scene-source.js";
import { expectBase, fsOp, hashFile, hiddenName, listWorkspace, readText, typeLibs, WorkspaceError, writeText, type ChangeEvent, type FileChange } from "./workspace.js";

export interface ServeOptions {
  /** The game folder (with game.js). */
  root: string;
  port?: number;
  host?: string;
  /** Required when the host is not loopback. */
  password?: string;
  /** Watch the folder and tell dev pages about changes. The CLI's one-shot server does not. */
  watch?: boolean;
  /** Write .draum/server.json so CLI commands use this server's warm renderer. */
  advertise?: boolean;
}

export interface Running {
  url: string;
  port: number;
  token: string;
  root: string;
  renderer: Renderer;
  close(): Promise<void>;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

/** Rapier's wasm as a file of its package, next to rapier.mjs. */
const RAPIER_WASM = "dist/rapier_wasm3d_bg.wasm";

/**
 * rapier.mjs as the pages get it: its init fetches the package's wasm file instead of decoding the copy inlined as
 * base64 (the same bytes). A page then loads a module of 0.2 MB instead of 4.4 MB, decodes nothing, and the browser
 * compiles the wasm from its cache.
 */
function rapierByUrl(dir: string): string {
  const text = readFileSync(path.join(dir, "dist/rapier.mjs"), "utf8");
  return text.replace(/\w+\.toByteArray\("[A-Za-z0-9+/=]+"\)\.buffer/, () => `new URL(${JSON.stringify(path.basename(RAPIER_WASM))}, import.meta.url)`);
}

function same(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const LOGIN_PAGE = (failed: boolean) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>draum · sign in</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#16181c;color:#e6e6e6;font:14px system-ui,sans-serif}
form{background:#23262c;padding:28px;border-radius:10px;display:grid;gap:12px;min-width:260px}
input,button{font:inherit;padding:9px 11px;border-radius:6px;border:1px solid #3a3d43;background:#16181c;color:inherit}
button{background:#d9a441;border:0;color:#111;font-weight:600;cursor:pointer}.err{color:#f08a7a}
</style></head><body><form method="post" action="/login"><strong>draum</strong>
<input type="password" name="password" placeholder="Password" autofocus>${failed ? '<span class="err">Wrong password</span>' : ""}<button>Sign in</button></form></body></html>`;

export async function startServer(opts: ServeOptions): Promise<Running> {
  const root = path.resolve(opts.root);
  const host = opts.host ?? "127.0.0.1";
  const loopback = LOOPBACK.has(host);
  if (!loopback && !opts.password) {
    throw new Error(`listening on ${host} needs a password: set DRAUM_PASSWORD (the dev page would be open to the network without one)`);
  }
  const token = randomBytes(24).toString("hex");
  const sessions = new Set<string>();
  let gen = 0;
  const nextGen = () => ++gen;

  const app = Fastify({ bodyLimit: 64 * 1024 * 1024 });
  await app.register(cookie);
  await app.register(websocket);
  await app.register(fastifyStatic, { root: path.join(DIST, "app"), prefix: "/", index: false, cacheControl: false });

  let renderer: Renderer | null = null;

  const authed = (req: FastifyRequest) => {
    const t = req.headers["x-draum-token"];
    if (typeof t === "string" && same(t, token)) return true;
    if (!opts.password) return true;
    const auth = req.headers.authorization;
    if (auth?.startsWith("Bearer ") && same(auth.slice(7), opts.password)) return true;
    const sid = req.cookies?.dr_session;
    return !!sid && sessions.has(sid);
  };

  app.addHook("onRequest", async (req, reply) => {
    // On loopback, refuse other host names (DNS rebinding: a web page that resolves its own name to 127.0.0.1).
    if (loopback) {
      const h = (req.headers.host ?? "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
      if (!LOOPBACK.has(h)) return reply.code(403).send("forbidden host");
    }
    const url = req.url.split("?")[0];
    if (url === "/login") return;
    if (!authed(req)) {
      if (req.method === "GET" && (url === "/" || url.endsWith(".html"))) return reply.redirect("/login");
      return reply.code(401).send({ error: "sign in first" });
    }
    // Writes need a header a cross-site form or image cannot send, so only the dev page's own script can write.
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers["x-draum"] !== "1" && !req.headers["x-draum-token"]) {
      return reply.code(403).send({ error: "missing x-draum header" });
    }
  });

  app.get("/login", async (_req, reply) => reply.type("text/html").send(LOGIN_PAGE(false)));
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });
  app.post("/login", async (req, reply) => {
    const pw = (req.body as { password?: string })?.password ?? "";
    if (!opts.password || !same(pw, opts.password)) return reply.code(401).type("text/html").send(LOGIN_PAGE(true));
    const sid = randomBytes(24).toString("hex");
    sessions.add(sid);
    reply.setCookie("dr_session", sid, { path: "/", httpOnly: true, sameSite: "strict", maxAge: 30 * 24 * 3600 });
    return reply.redirect("/");
  });

  app.get("/", async (_req, reply) => reply.sendFile("index.html"));

  // The libraries of the import map, straight from the installed npm packages: only the folders listed. three.core.js
  // is served with its uuids on the browser's own random numbers (three-uuid.ts), and Rapier loads its wasm file
  // (rapierByUrl).
  const libDirs = new Map(LIBS.map((l) => [l.prefix, packageDir(l.pkg)]));
  let threeCore: string | null = null;
  let rapier: string | null = null;
  app.get("/lib/*", async (req, reply) => {
    const rest = (req.params as { "*": string })["*"];
    const lib = LIBS.find((l) => rest.startsWith(l.prefix + "/"));
    if (!lib) return reply.code(404).send();
    const file = rest.slice(lib.prefix.length + 1);
    if (lib.prefix === "rapier" && file === RAPIER_WASM) return reply.header("cache-control", "public, max-age=3600").sendFile(file, libDirs.get("rapier")!);
    if (file.includes("..") || !lib.allow.some((f) => (f === "" || f.endsWith("/") ? file.startsWith(f) : file === f))) return reply.code(404).send();
    if (lib.prefix === "three" && file === "build/three.core.js") {
      threeCore ??= patchThreeCore(readFileSync(path.join(libDirs.get("three")!, file), "utf8"));
      return reply.header("cache-control", "public, max-age=3600").type("text/javascript; charset=utf-8").send(threeCore);
    }
    if (lib.prefix === "rapier" && file === "dist/rapier.mjs") {
      rapier ??= rapierByUrl(libDirs.get("rapier")!);
      return reply.header("cache-control", "public, max-age=3600").type("text/javascript; charset=utf-8").send(rapier);
    }
    const own = lib.prefix === "draum" || lib.prefix === "skap";
    return reply.header("cache-control", own ? "no-cache" : "public, max-age=3600").sendFile(file, libDirs.get(lib.prefix)!);
  });

  // The game's files, under a generation prefix: a new prefix re-imports every file.
  app.get("/g/:gen/*", async (req, reply) => {
    const rel = (req.params as { "*": string })["*"];
    if (!inside(root, rel) || rel.split("/").some((p) => p.startsWith("."))) return reply.code(404).send();
    return reply.header("cache-control", "no-store").sendFile(rel, root);
  });

  app.get("/api/ping", async () => ({ ok: true, version: VERSION, root }));
  app.get("/api/game", async () => ({ gen: nextGen(), scenes: existsSync(root) ? sceneFiles(root) : [], files: existsSync(root) ? listFiles(root, /./) : [], name: path.basename(root) }));
  app.get("/api/gen", async () => ({ gen: nextGen() }));
  app.get("/api/load-site", async (req) => {
    const q = req.query as { scene?: string; message?: string };
    return { site: q.scene && inside(root, q.scene) ? sceneLoadSite(root, q.scene, q.message ?? "") : null };
  });
  app.get("/api/check", async () => checkGame(root));
  app.get("/api/notes", async () => ({ notes: readNotes(root) }));
  app.post("/api/notes", async (req) => {
    const b = req.body as { node?: string; text?: string; at?: { t: number; tick: number }; point?: Vec3; screenshot?: string; recording?: unknown };
    if (!b?.text?.trim()) throw Object.assign(new Error("a note needs text"), { statusCode: 400 });
    const png = b.screenshot ? Buffer.from(b.screenshot.replace(/^data:image\/png;base64,/, ""), "base64") : undefined;
    const note = addNote(root, { node: (b.node || "game").slice(0, 200), text: b.text.slice(0, 4000), at: b.at, point: b.point }, { screenshotPng: png, recording: b.recording });
    return { note };
  });
  app.get("/api/notes/:id/screenshot", async (req, reply) => {
    const note = readNotes(root).find((n) => n.id === Number((req.params as { id: string }).id));
    if (!note?.screenshot || !existsSync(path.join(root, note.screenshot))) return reply.code(404).send();
    return reply.header("cache-control", "no-store").type("image/png").send(readFileSync(path.join(root, note.screenshot)));
  });
  app.patch("/api/notes", async (req) => {
    const b = req.body as { id: number; status?: "open" | "done"; reply?: string; text?: string };
    if (b.text !== undefined && !b.text.trim()) throw Object.assign(new Error("a note needs text"), { statusCode: 400 });
    return { note: updateNote(root, Number(b.id), { status: b.status, reply: b.reply, text: b.text?.slice(0, 4000) }) };
  });
  app.post("/api/recordings", async (req) => {
    const rec = req.body as { input?: unknown };
    if (!rec || typeof rec !== "object" || !Array.isArray(rec.input)) throw Object.assign(new Error("not a recording"), { statusCode: 400 });
    const file = freshFile(path.join(workDir(root), "recordings"), "recording", "json");
    writeAtomic(file, JSON.stringify(rec) + "\n");
    const rel = path.relative(root, file).split(path.sep).join("/");
    return { path: rel };
  });
  // The files API of the studio's explorer and code editor (src/node/workspace.ts). Refusals reply with { error }.
  const answer = (reply: FastifyReply, fn: () => unknown) => {
    try {
      return fn();
    } catch (e) {
      if (e instanceof WorkspaceError) return reply.code(e.status).send(e.body);
      throw e;
    }
  };
  app.get("/api/files", async () => listWorkspace(root));
  app.get("/api/file", async (req, reply) => answer(reply, () => readText(root, (req.query as { path?: string }).path)));
  app.put("/api/file", async (req, reply) => {
    const b = (req.body ?? {}) as { path?: unknown; text?: unknown; base?: unknown };
    return answer(reply, () => writeText(root, b.path, b.text, b.base));
  });
  app.post("/api/fs", async (req, reply) => answer(reply, () => fsOp(root, req.body)));
  app.get("/api/types", async () => typeLibs());
  // A scene file as the scene editor sees it (src/node/scene-source.ts): its node(…) calls, and edits made in place.
  app.get("/api/scene", async (req, reply) =>
    answer(reply, () => {
      const f = readText(root, (req.query as { path?: string }).path);
      return { path: f.path, hash: f.hash, text: f.text, outline: outline(f.text, f.path) };
    }),
  );
  app.post("/api/scene/edit", async (req, reply) => {
    const b = (req.body ?? {}) as { path?: unknown; base?: unknown; ops?: unknown };
    return answer(reply, () => {
      if (!Array.isArray(b.ops)) return reply.code(400).send({ error: "ops must be a list of edits" });
      const cur = expectBase(root, b.path, b.base);
      if (cur.text === null) return reply.code(404).send({ error: `${cur.path}: no such file` });
      let res: EditResult;
      try {
        res = applyOps(cur.text, cur.path, b.ops as SceneOp[]);
      } catch (e) {
        if (e instanceof SceneEditError) return reply.code(422).send({ error: e.message, code: e.code, op: e.op, index: e.index });
        throw e;
      }
      const w = writeText(root, cur.path, res.text, cur.hash);
      return { path: w.path, hash: w.hash, text: res.text, outline: outline(res.text, w.path), results: res.results, ids: res.ids, problems: w.problems };
    });
  });

  app.post("/api/job", async (req, reply) => {
    if (req.headers["x-draum-token"] !== token) return reply.code(401).send({ error: "token" });
    return runJob({ renderer: renderer!, root }, req.body as Job);
  });

  // Dev pages listen here for changes to the game's files.
  const sockets = new Set<WebSocket>();
  app.get("/ws", { websocket: true }, (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  const broadcast = (msg: unknown) => {
    const data = JSON.stringify(msg);
    for (const s of sockets) if (s.readyState === 1) s.send(data);
  };

  let watcher: FSWatcher | null = null;
  if (opts.watch) {
    const changed = new Set<string>();
    let changes: FileChange[] = [];
    const lastEvent = new Map<string, ChangeEvent>();
    let timer: NodeJS.Timeout | undefined;
    watcher = watch(root, {
      ignoreInitial: true,
      ignored: (p) => {
        const rel = path.relative(root, p);
        if (!rel) return false;
        return rel.split(path.sep).some(hiddenName) || rel.endsWith(".manifest.json");
      },
      awaitWriteFinish: { stabilityThreshold: 60, pollInterval: 20 },
    });
    watcher.on("all", (name, p) => {
      const event = name as ChangeEvent; // "all" carries only add, change, unlink, addDir and unlinkDir
      const rel = path.relative(root, p).split(path.sep).join("/");
      // the notes file changes when a note is added, or the agent closes or answers one: the dev page reloads the notes,
      // not the game, so it is left out of `files`; `changes` has it for the explorer and the code editor
      if (rel === "game.feedback.md") broadcast({ type: "notes" });
      else changed.add(rel);
      // in order, so a client applying them one by one ends where the disk is; a repeated event for a path is dropped
      if (lastEvent.get(rel) !== event) changes.push({ path: rel, event });
      lastEvent.set(rel, event);
      clearTimeout(timer);
      timer = setTimeout(() => {
        const files = [...changed];
        const batch = changes.map((c) => (c.event === "add" || c.event === "change" ? { ...c, hash: hashFile(path.join(root, c.path)) } : c));
        changed.clear();
        changes = [];
        lastEvent.clear();
        broadcast({ type: "files", files, changes: batch });
      }, 80);
    });
  }

  await app.listen({ port: opts.port ?? 0, host });
  const addr = app.server.address();
  const port = typeof addr === "object" && addr ? addr.port : (opts.port ?? 0);
  const urlHost = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host.includes(":") ? `[${host}]` : host;
  const url = `http://${urlHost}:${port}`;
  const ready = new Renderer(url, token);
  renderer = ready;

  const serverFile = path.join(workDir(root), "server.json");
  if (opts.advertise) writeAtomic(serverFile, JSON.stringify({ url, token, pid: process.pid, version: VERSION }, null, 2));

  return {
    url,
    port,
    token,
    root,
    renderer: ready,
    async close() {
      if (opts.advertise) rmSync(serverFile, { force: true });
      await watcher?.close();
      for (const s of sockets) s.close();
      await ready.close();
      await app.close();
    },
  };
}
