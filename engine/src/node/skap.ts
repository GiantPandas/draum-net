import path from "node:path";
import { pathToFileURL } from "node:url";
import { packageDir } from "./paths.js";

/**
 * skap's own check of the game's assets, so `draum check` gives each one the status `draum skap check <asset>`
 * gives: the static check of its files, the build, and the report on the built model (pivot, budget, normals, UVs,
 * watertight parts). Each asset is checked as skap check does it: from its own folder, with its .params.json and the
 * params the scene gives it.
 */

export interface AssetProblem {
  level: "error" | "warning" | "note";
  message: string;
  file?: string;
  line?: number;
  column?: number;
}

export interface AssetCheck {
  status: "ok" | "warn" | "broken";
  problems: AssetProblem[];
}

interface Located {
  message: string;
  file?: string;
  line?: number;
  column?: number;
}
type Answer<T> = ({ ok: true } & T) | { ok: false; error: Located; problems?: AssetProblem[] };

interface SkapServer {
  renderer: { call<T>(fn: string, ...args: unknown[]): Promise<T> };
  nextGen(): number;
  close(): Promise<void>;
}

interface Skap {
  startServer(opts: { root: string }): Promise<SkapServer>;
  checkGraph(root: string, entry: string): { error?: Located; problems: AssetProblem[] };
  readParams(root: string, entry: string): Record<string, unknown>;
  statusOf(problems: AssetProblem[]): AssetCheck["status"];
}

/** skap's node-side modules, from its installed package (it ships its sources). */
async function skap(): Promise<Skap> {
  const dir = packageDir("skap");
  const load = (f: string) => import(pathToFileURL(path.join(dir, "src", f)).href);
  const [server, graph, files, header] = await Promise.all([load("node/server.ts"), load("node/graph.ts"), load("node/files.ts"), load("runtime/header.ts")]);
  return { startServer: server.startServer, checkGraph: graph.checkGraph, readParams: files.readParams, statusOf: header.statusOf };
}

/** Checks each asset (src relative to the game folder, with the params the game uses it with), in order. */
export async function checkAssets(root: string, assets: { src: string; params: Record<string, unknown> }[]): Promise<AssetCheck[]> {
  if (!assets.length) return [];
  const sk = await skap();
  const servers = new Map<string, Promise<SkapServer>>();
  try {
    const out: AssetCheck[] = [];
    for (const a of assets) {
      const folder = path.dirname(path.join(root, a.src));
      const entry = path.basename(a.src);
      const graph = sk.checkGraph(folder, entry);
      if (graph.error) {
        out.push({ status: "broken", problems: [{ level: "error", ...graph.error }, ...graph.problems] });
        continue;
      }
      if (!servers.has(folder)) servers.set(folder, sk.startServer({ root: folder }));
      const s = await servers.get(folder)!;
      const loaded = await s.renderer.call<Answer<object>>("load", entry, s.nextGen(), { ...sk.readParams(folder, entry), ...a.params }, {});
      if (!loaded.ok) {
        const others = (loaded.problems ?? []).filter((p) => p.level === "error" && !loaded.error.message.includes(p.message) && !p.message.includes(loaded.error.message));
        out.push({ status: "broken", problems: [{ level: "error", ...loaded.error }, ...others] });
        continue;
      }
      const c = await s.renderer.call<Answer<{ report: { problems: AssetProblem[] } }>>("check");
      if (!c.ok) {
        out.push({ status: "broken", problems: [{ level: "error", ...c.error }] });
        continue;
      }
      const problems = [...graph.problems, ...c.report.problems];
      out.push({ status: sk.statusOf(problems), problems });
    }
    return out;
  } finally {
    for (const s of servers.values()) await s.then((x) => x.close()).catch(() => undefined);
  }
}
