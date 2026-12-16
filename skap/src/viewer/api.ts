import type { ParamValue } from "../runtime/params.js";

export type Vec3 = [number, number, number];

export interface Note {
  id: number;
  status: "open" | "done";
  part: string;
  time: string;
  point?: Vec3;
  screenshot?: string;
  camera?: { position: Vec3; target: Vec3 };
  text: string;
  reply?: string;
}

const WRITE = { "content-type": "application/json", "x-skap": "1" };

async function json<T>(res: Response): Promise<T> {
  if (res.status === 401) {
    location.href = "/login";
    throw new Error("signed out");
  }
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? `${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
}

const q = (entry: string) => `entry=${encodeURIComponent(entry)}`;

export const api = {
  models: () => fetch("/api/models").then((r) => json<{ models: string[]; entry: string | null; root: string; gen: number }>(r)),
  model: (entry: string) => fetch(`/api/model?${q(entry)}`).then((r) => json<{ params: Record<string, ParamValue>; notes: Note[]; files: string[] | null; gen: number }>(r)),
  saveParams: (entry: string, values: Record<string, ParamValue>) =>
    fetch(`/api/params?${q(entry)}`, { method: "PUT", headers: WRITE, body: JSON.stringify({ values }) }).then((r) => json<{ ok: true }>(r)),
  addNote: (entry: string, note: { part: string; text: string; point: Vec3; camera: Note["camera"]; screenshot: string }) =>
    fetch(`/api/notes?${q(entry)}`, { method: "POST", headers: WRITE, body: JSON.stringify(note) }).then((r) => json<{ note: Note }>(r)),
  setNote: (entry: string, id: number, patch: { status: Note["status"] }) =>
    fetch(`/api/notes?${q(entry)}`, { method: "PATCH", headers: WRITE, body: JSON.stringify({ id, ...patch }) }).then((r) => json<{ note: Note }>(r)),
};

export interface FilesMessage {
  type: "files";
  files: string[];
  gen: number;
}

/** The server's change feed, reconnecting after a drop. Returns what stops it. */
export function connect(onMessage: (m: FilesMessage) => void, onState: (connected: boolean) => void): () => void {
  let ws: WebSocket | null = null;
  let stopped = false;
  let retry: number | undefined;
  const open = () => {
    ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
    ws.onopen = () => onState(true);
    ws.onmessage = (e) => {
      try {
        onMessage(JSON.parse(e.data));
      } catch {
        /* not ours */
      }
    };
    ws.onclose = () => {
      onState(false);
      if (!stopped) retry = window.setTimeout(open, 1500);
    };
  };
  open();
  return () => {
    stopped = true;
    clearTimeout(retry);
    ws?.close();
  };
}
