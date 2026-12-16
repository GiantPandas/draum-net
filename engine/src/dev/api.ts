import type { Recording } from "../engine/page.ts";
import type { TreeEntry } from "../engine/inspect.ts";

/** The game page's API (window.draum inside the iframe). */
export type GameApi = NonNullable<Window["draum"]>;
export type Status = ReturnType<GameApi["status"]>;
export type Inspected = NonNullable<ReturnType<GameApi["inspect"]>>;
export type { Recording, TreeEntry };

export interface Note {
  id: number;
  status: "open" | "done";
  node: string;
  time: string;
  at?: { t: number; tick: number };
  point?: [number, number, number];
  screenshot?: string;
  recording?: string;
  text: string;
  reply?: string;
}

/** A request to the dev server; writes carry the header that cross-site pages cannot send. */
export async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: method === "GET" ? {} : { "content-type": "application/json", "x-draum": "1" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) {
    location.href = "/login";
    throw new Error("sign in first");
  }
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
}

export function fmt(v: unknown): string {
  if (Array.isArray(v) && v.length >= 2 && v.length <= 4 && v.every((x) => typeof x === "number")) return `(${v.map((x) => Math.round(x * 100) / 100).join(", ")})`;
  if (typeof v === "number") return String(Math.round(v * 1000) / 1000);
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && "node" in v) return `<${(v as { node: string }).node}>`;
  const s = JSON.stringify(v);
  return s === undefined ? String(v) : s.length > 90 ? s.slice(0, 90) + "…" : s;
}
