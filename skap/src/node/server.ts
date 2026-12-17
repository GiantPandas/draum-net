import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import { watch, type FSWatcher } from "chokidar";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import type { WebSocket } from "ws";
import { LIB_FOLDERS } from "../shared/importmap.js";
import { addNote, listModels, readNotes, readParams, updateNote, workDir, writeAtomic, writeParams, type Vec3 } from "./files.js";
import { checkGraph, inside } from "./graph.js";
import { runJob, type Job } from "./jobs.js";
import { DIST, packageDir, VERSION } from "./paths.js";
import { Renderer } from "./renderer.js";

export interface ServeOptions {
  /** The folder served as the model's: the model file's folder, or a folder of models. */
  root: string;
  /** The model to open first (relative to root), when started on a file. */
  entry?: string;
  port?: number;
  host?: string;
  /** Required when the host is not loopback. */
  password?: string;
  /** Watch the folder and tell the viewer about changes (the viewer). The CLI's one-shot server does not. */
  watch?: boolean;
  /** Write .skap/server.json so CLI commands use this server's warm renderer. */
  advertise?: boolean;
}

export interface Running {
  url: string;
  port: number;
  token: string;
  root: string;
  renderer: Renderer;
  nextGen(): number;
  close(): Promise<void>;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

function same(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const LOGIN_PAGE = (failed: boolean) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>skap · sign in</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#1b1c1f;color:#e6e6e6;font:14px system-ui,sans-serif}
form{background:#26282c;padding:28px;border-radius:10px;display:grid;gap:12px;min-width:260px}
input,button{font:inherit;padding:9px 11px;border-radius:6px;border:1px solid #3a3d43;background:#1b1c1f;color:inherit}
button{background:#e0913a;border:0;color:#111;font-weight:600;cursor:pointer}.err{color:#f08a7a}
</style></head><body><form method="post" action="/login"><strong>skap</strong>
<input type="password" name="password" placeholder="Password" autofocus>${failed ? '<span class="err">Wrong password</span>' : ""}<button>Sign in</button></form></body></html>`;

export async function startServer(opts: ServeOptions): Promise<Running> {
  const root = path.resolve(opts.root);
  const host = opts.host ?? "127.0.0.1";
  const loopback = LOOPBACK.has(host);
  if (!loopback && !opts.password) {
    throw new Error(`listening on ${host} needs a password: set SKAP_PASSWORD (the viewer would be open to the network without one)`);
  }
  const token = randomBytes(24).toString("hex");
  const sessions = new Set<string>();
  let gen = 0;
  const nextGen = () => ++gen;

  const app = Fastify({ bodyLimit: 64 * 1024 * 1024 });
  await app.register(cookie);
  await app.register(websocket);
  await app.register(fastifyStatic, { root: path.join(DIST, "app"), prefix: "/", index: false, cacheControl: false });

  // Made once the port is known; the job route is only reached after that.
  let renderer: Renderer | null = null;

  const authed = (req: FastifyRequest) => {
    const t = req.headers["x-skap-token"];
    if (typeof t === "string" && same(t, token)) return true;
    if (!opts.password) return true;
    const auth = req.headers.authorization;
    if (auth?.startsWith("Bearer ") && same(auth.slice(7), opts.password)) return true;
    const sid = req.cookies?.sk_session;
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
    // Writes need a header a cross-site form or image cannot send, so only the viewer's own script can write.
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers["x-skap"] !== "1" && !req.headers["x-skap-token"]) {
      return reply.code(403).send({ error: "missing x-skap header" });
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
    reply.setCookie("sk_session", sid, { path: "/", httpOnly: true, sameSite: "strict", maxAge: 30 * 24 * 3600 });
    return reply.redirect("/");
  });

  app.get("/", async (_req, reply) => reply.sendFile("index.html"));

  // The libraries of the import map, straight from the installed npm packages: only the folders listed.
  const libDirs = new Map(Object.keys(LIB_FOLDERS).map((name) => [name, name === "skap" ? path.join(DIST, "lib") : packageDir(name)]));
  app.get("/lib/*", async (req, reply) => {
    const rest = (req.params as { "*": string })["*"];
    const name = Object.keys(LIB_FOLDERS).find((n) => rest.startsWith(n + "/"));
    if (!name) return reply.code(404).send();
    const file = rest.slice(name.length + 1);
    if (file.includes("..") || !LIB_FOLDERS[name].some((f) => (f.endsWith("/") ? file.startsWith(f) : file === f))) return reply.code(404).send();
    return reply.header("cache-control", name === "skap" ? "no-cache" : "public, max-age=3600").sendFile(file, libDirs.get(name)!);
  });

  // The model's files, under a generation prefix: a new prefix re-imports every file of the model.
  app.get("/m/:gen/*", async (req, reply) => {
    const rel = (req.params as { "*": string })["*"];
    if (!inside(root, rel)) return reply.code(404).send();
    return reply.header("cache-control", "no-store").sendFile(rel, root);
  });

  const entryParam = (req: FastifyRequest) => {
    const entry = (req.query as { entry?: string }).entry ?? "";
    const abs = inside(root, entry);
    if (!entry || !abs || !existsSync(abs)) throw Object.assign(new Error(`no model "${entry}"`), { statusCode: 404 });
    return entry;
  };

  app.get("/api/ping", async () => ({ ok: true, version: VERSION, root }));
  app.get("/api/syntax", async (req) => checkGraph(root, entryParam(req)));
  app.get("/api/models", async () => ({
    models: opts.entry && !existsSync(path.join(root, opts.entry)) ? [] : statSync(root).isDirectory() ? listModels(root) : [],
    entry: opts.entry ?? null,
    root: path.basename(root),
    gen: nextGen(),
  }));
  app.get("/api/model", async (req) => {
    const entry = entryParam(req);
    // The files the asset is made of, so the page reloads for those alone; none when the import graph is broken.
    const graph = checkGraph(root, entry);
    return { params: readParams(root, entry), notes: readNotes(root, entry), files: graph.error ? null : graph.files, gen: nextGen() };
  });
  app.put("/api/params", async (req) => {
    const entry = entryParam(req);
    const values = (req.body as { values?: Record<string, never> })?.values;
    if (!values || typeof values !== "object") throw Object.assign(new Error("values must be an object"), { statusCode: 400 });
    writeParams(root, entry, values);
    return { ok: true };
  });
  app.post("/api/notes", async (req) => {
    const entry = entryParam(req);
    const b = req.body as { part?: string; text?: string; point?: Vec3; camera?: { position: Vec3; target: Vec3 }; screenshot?: string };
    if (!b?.text?.trim()) throw Object.assign(new Error("a note needs text"), { statusCode: 400 });
    const note = addNote(root, entry, { part: (b.part || "model").slice(0, 120), text: b.text.slice(0, 4000), point: b.point, camera: b.camera }, b.screenshot ? Buffer.from(b.screenshot, "base64") : undefined);
    return { note };
  });
  app.patch("/api/notes", async (req) => {
    const entry = entryParam(req);
    const b = req.body as { id: number; status?: "open" | "done"; reply?: string };
    return { note: updateNote(root, entry, Number(b.id), { status: b.status, reply: b.reply }) };
  });
  app.post("/api/job", async (req, reply) => {
    if (req.headers["x-skap-token"] !== token) return reply.code(401).send({ error: "token" });
    return runJob({ renderer: renderer!, root, nextGen }, req.body as Job);
  });

  // Viewer pages listen here for changes to the model's files.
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
    let timer: NodeJS.Timeout | undefined;
    watcher = watch(root, {
      ignoreInitial: true,
      ignored: (p) => {
        const rel = path.relative(root, p);
        if (!rel) return false;
        const parts = rel.split(path.sep);
        return parts.some((s) => s.startsWith(".") || s === "node_modules" || s === "exports" || s === "thumbs") || rel === "assets.manifest.json";
      },
      awaitWriteFinish: { stabilityThreshold: 60, pollInterval: 20 },
    });
    watcher.on("all", (_event, p) => {
      changed.add(path.relative(root, p).split(path.sep).join("/"));
      clearTimeout(timer);
      timer = setTimeout(() => {
        const files = [...changed];
        changed.clear();
        broadcast({ type: "files", files, gen: nextGen() });
      }, 80);
    });
    // Windows refuses a watch on a file that is still being written (EBUSY — a large .glb landing
    // in the folder mid-copy); an unhandled 'error' would kill the viewer, so warn and carry on.
    watcher.on("error", (e: unknown) => {
      const err = e as NodeJS.ErrnoException | undefined;
      console.warn(`watch: ${err?.code ?? String(e)} on a file; keeping watching`);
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
    nextGen,
    async close() {
      if (opts.advertise) rmSync(serverFile, { force: true });
      await watcher?.close();
      for (const s of sockets) s.close();
      await ready.close();
      await app.close();
    },
  };
}
