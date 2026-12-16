import { AssetError, load, type Asset, type Problem } from "../runtime/index.js";

/**
 * The pages' side of loading: imports an asset file fresh from the server and builds it through the runtime, with
 * errors located in the asset's own files where the browser says where.
 */

/** A model error, located in the model's own files where the browser says where. */
export interface ModelError {
  message: string;
  file?: string;
  line?: number;
  column?: number;
}

export interface Model extends Asset {
  entry: string;
  gen: number;
  rebuild(values?: Record<string, unknown>): Promise<Model>;
}

export class ModelFailure extends Error {
  constructor(
    public detail: ModelError,
    public problems: Problem[] = [],
  ) {
    super(detail.message);
  }
}

/** Finds the first frame of an error's stack in the model's files (served under /m/<gen>/). */
export function locate(err: unknown): ModelError {
  const e = err as Error;
  const message = e && typeof e === "object" && "message" in e ? `${e.name && e.name !== "Error" ? e.name + ": " : ""}${e.message}` : String(err);
  const stack = (e && typeof e === "object" && typeof e.stack === "string" ? e.stack : "") || "";
  const m = stack.match(/\/m\/\d+\/([^\s)]+?):(\d+):(\d+)/);
  if (!m) return { message };
  return { message, file: decodeURIComponent(m[1]), line: Number(m[2]), column: Number(m[3]) };
}

/** A runtime failure as a located error: build()'s own error where it threw one, else the asset file. */
function failure(e: unknown, entry: string): ModelFailure {
  if (e instanceof ModelFailure) return e;
  if (e instanceof AssetError) {
    const errors = e.problems.filter((p) => p.level === "error").map((p) => p.message);
    const where = e.cause ? locate(e.cause) : { message: "" };
    return new ModelFailure({ ...where, message: e.cause ? where.message : errors.join("; "), file: where.file ?? entry }, e.problems);
  }
  return new ModelFailure(locate(e));
}

function wrap(asset: Asset, entry: string, gen: number, rebuild: (values?: Record<string, unknown>) => Promise<Asset>): Model {
  return {
    ...asset,
    entry,
    gen,
    rebuild: async (values) => {
      try {
        return wrap(await rebuild(values), entry, gen, rebuild);
      } catch (e) {
        throw failure(e, entry);
      }
    },
  };
}

/**
 * Imports the model fresh (every file of it, under a new /m/<gen>/ prefix) and builds it with the given values.
 * A failed import is explained by the server's syntax check, which knows the file and line.
 */
export async function loadModel(entry: string, gen: number, values: Record<string, unknown>): Promise<Model> {
  let mod: Record<string, unknown>;
  try {
    mod = (await import(/* @vite-ignore */ `/m/${gen}/${entry.split("/").map(encodeURIComponent).join("/")}`)) as Record<string, unknown>;
  } catch (e) {
    const explained = await fetch(`/api/syntax?entry=${encodeURIComponent(entry)}`, { headers: { "x-skap": "1" } })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (explained?.error) throw new ModelFailure(explained.error as ModelError);
    throw new ModelFailure(locate(e));
  }
  try {
    const asset = await load(mod, values);
    return wrap(asset, entry, gen, (v) => load(mod, v ?? {}));
  } catch (e) {
    throw failure(e, entry);
  }
}

/** Runs a clip pose, with an error from the clip located in the model's files. */
export function poseAt(model: Model, clip: string | null, t = 0) {
  try {
    model.pose(clip, t);
  } catch (e) {
    throw new ModelFailure(locate(e));
  }
}

export function formatError(e: ModelError): string {
  const where = e.file ? `${e.file}${e.line ? `:${e.line}${e.column ? `:${e.column}` : ""}` : ""}: ` : "";
  return `${where}${e.message}`;
}
