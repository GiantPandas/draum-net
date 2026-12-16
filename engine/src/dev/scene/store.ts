import { useMemo, useSyncExternalStore } from "react";
import type { Outline, SceneOp } from "../../node/scene-source.ts";
import type { GameApi, TreeEntry } from "../api.ts";
import { callMap, mapTree, nodeOfCall, remapOps, type Mapped } from "./model.ts";

/**
 * The scene editor's state, shared by its parts (header tools, tree, inspector) and kept across game page reloads:
 * the edited scene file as last read or written, the selection by call id, undo and redo, the tool settings.
 * Every change is an ordinary write to the scene file through the server; the watcher's reload shows it.
 */

export type Tool = "select" | "move" | "rotate" | "scale";

export interface SceneDoc {
  path: string;
  text: string;
  hash: string;
  outline: Outline;
}

/** One write the person made, undone by writing `before` back (when the file still hashes to `afterHash`). */
export interface UndoEntry {
  path: string;
  label: string;
  before: string;
  beforeHash: string;
  after: string;
  afterHash: string;
}

export interface Notice {
  text: string;
  level: "info" | "warn" | "error";
}

export interface Snap {
  on: boolean;
  /** Metres. */
  move: number;
  /** Degrees. */
  rotate: number;
  scale: number;
}

export interface Dialog {
  /** The call the new node goes into. */
  parent: string;
  what: "node" | "scene";
}

export interface SceneState {
  doc: SceneDoc | null;
  /**
   * The text the live page was made from, as far as the editor knows (the file as read when the page was set up).
   * Its nodes' call ids are this text's; the mapping follows them into `doc` when the file changed since.
   */
  page: SceneDoc | null;
  /** Why the scene file could not be read. */
  error: string | null;
  selectedCall: string | null;
  undo: UndoEntry[];
  redo: UndoEntry[];
  notice: Notice | null;
  tool: Tool;
  space: "local" | "world";
  snap: Snap;
  busy: boolean;
  dialog: Dialog | null;
  /** The selected call is being renamed in the tree (kept across page reloads, as the selection is). */
  renaming: boolean;
  /** Props of the selected call that the file does not write and the person chose to write (the Inspector's ✎). */
  opened: string[];
}

interface Reply {
  status: number;
  json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** A request whose refusals (409, 422) the caller handles. */
async function send(method: string, url: string, body?: unknown): Promise<Reply> {
  const res = await fetch(url, {
    method,
    headers: method === "GET" ? {} : { "content-type": "application/json", "x-draum": "1" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) location.href = "/login";
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

const errorOf = (r: Reply) => (r.json && typeof r.json.error === "string" ? r.json.error : `the server answered ${r.status}`);

/** Values equal as the file writes them (4 decimals). */
export function sameValue(a: unknown, b: unknown, eps = 1e-4): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= eps;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameValue(x, b[i], eps));
  return JSON.stringify(a) === JSON.stringify(b);
}

class SceneStore {
  private state: SceneState = {
    doc: null,
    page: null,
    error: null,
    selectedCall: null,
    undo: [],
    redo: [],
    notice: null,
    tool: "move",
    space: "local",
    snap: { on: false, move: 0.5, rotate: 15, scale: 0.1 },
    busy: false,
    dialog: null,
    renaming: false,
    opened: [],
  };
  private listeners = new Set<() => void>();
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;
  /** The live page and how to select in the studio (set by the edit tools on every render). */
  api: GameApi | null = null;
  onSelect: (id: number | null) => void = () => undefined;
  /** The editor camera, kept across reloads and mode switches. */
  pose: { position: [number, number, number]; target: [number, number, number]; fov?: number } | null = null;
  /** The scene Play mode runs again; set when Edit mode starts. */
  playScene: string | null = null;
  inEdit = false;
  /** What the last edit wrote, to tell after the reload when a script changes it in ready(). */
  written: { path: string; call: string; values: Record<string, unknown> } | null = null;
  /** The page a refresh was started for, so an older answer does not select on a newer page. */
  private pageToken = 0;
  /** Play was chosen while a page loaded: that page runs the game once it is ready. */
  private leaving = false;

  get = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  private set(patch: Partial<SceneState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of [...this.listeners]) fn();
  }

  say(text: string, level: Notice["level"] = "info") {
    clearTimeout(this.noticeTimer);
    this.set({ notice: { text, level } });
    this.noticeTimer = setTimeout(() => this.set({ notice: null }), level === "info" ? 4000 : 9000);
  }
  dismiss() {
    clearTimeout(this.noticeTimer);
    this.set({ notice: null });
  }

  // ---- the scene file -------------------------------------------------------------------------------------------------
  /** Reads the scene file again (outline and hash). Gives the doc, or null when it could not be read. */
  async refresh(path: string): Promise<SceneDoc | null> {
    const r = await send("GET", `/api/scene?path=${encodeURIComponent(path)}`);
    if (r.status !== 200) {
      this.set({ error: `${path}: ${errorOf(r)}`, ...(this.state.doc?.path === path ? { doc: null } : {}) });
      return null;
    }
    const doc: SceneDoc = r.json;
    const old = this.state.doc;
    if (old && old.path === doc.path && old.hash === doc.hash) {
      if (this.state.error) this.set({ error: null });
      return old;
    }
    // the file changed on disk (the agent wrote it): keep the selection on the same call when it can be followed
    const sel = this.state.selectedCall && old?.path === doc.path ? (callMap(old, doc)[this.state.selectedCall] ?? null) : null;
    this.set({ doc, error: null, selectedCall: sel, ...(sel ? {} : { renaming: false }) });
    return doc;
  }

  /** The call ids of the live page's text in the file as it is now; null when they are the same. */
  pageIds(): Record<string, string | null> | null {
    const { doc, page } = this.state;
    if (!doc || !page || page.path !== doc.path || page.hash === doc.hash) return null;
    if (this.idsCache?.from !== page || this.idsCache.to !== doc) this.idsCache = { from: page, to: doc, ids: callMap(page, doc) };
    return this.idsCache.ids;
  }
  private idsCache: { from: SceneDoc; to: SceneDoc; ids: Record<string, string | null> } | null = null;

  /** The runtime tree mapped to the edited scene's calls, for a page. */
  mapping(api: GameApi | null, tree?: TreeEntry | null): Map<number, Mapped> {
    const doc = this.state.doc;
    let t = tree ?? null;
    if (!t && api?.engine.tree) {
      try {
        t = api.snapshot();
      } catch {
        t = null;
      }
    }
    return mapTree(t, doc?.path ?? null, doc?.outline ?? null, this.pageIds());
  }

  /**
   * What a click in the view selects: the node, or for a node no call of the edited file made (a part of a sub-scene,
   * a node a script made) its nearest ancestor that one did, like Godot selects an instanced scene's root.
   */
  pickTarget(api: GameApi, id: number | null): number | null {
    if (id === null) return null;
    const m = this.mapping(api);
    let n = api.engine.tree?.root.getObjectById(id) ?? null;
    while (n && !m.get(n.id)?.own) n = n.parent;
    return n && m.has(n.id) ? n.id : id;
  }

  // ---- selection --------------------------------------------------------------------------------------------------
  /** Selects a runtime node (or none) in the studio and the page; remembers its call for reloads. */
  select(id: number | null) {
    const api = this.api;
    const m = id === null ? undefined : this.mapping(api).get(id);
    if (m?.call !== this.state.selectedCall) this.set({ selectedCall: m?.call ?? null, renaming: false, opened: [] });
    this.applySelection(api, id, m);
    this.onSelect(id);
  }

  /** Shows the selection in the page: its box, and the gizmo only for a node the editor can write. */
  applySelection(api: GameApi | null, id: number | null, m?: Mapped) {
    const ed = api?.editor;
    if (!ed?.enabled) return;
    ed.select(id);
    ed.setTool(id !== null && m?.editable ? this.state.tool : "select");
  }

  /** The runtime node of the remembered call on this page. */
  private restored(api: GameApi): number | null {
    const call = this.state.selectedCall;
    return call ? nodeOfCall(this.mapping(api), call) : null;
  }

  // ---- edit mode on a page --------------------------------------------------------------------------------------------
  /**
   * Puts a page in edit mode on a scene: the scene started and held at tick 0 (ready() has run), the editor camera,
   * the tools as set, and the selection restored by call id. Gives the node to select now; the scene file is read
   * again right after, and the selection follows if it moved.
   */
  async setup(api: GameApi, scene: string): Promise<number | null> {
    const ed = api.editor;
    if (!ed) return null;
    if (!this.inEdit) {
      this.playScene = api.engine.tree?.currentPath ?? null;
      this.inEdit = true;
    }
    this.leaving = false;
    if (this.state.doc && this.state.doc.path !== scene) this.set({ doc: null, page: null, selectedCall: null });
    // the page was made after the last write the editor knows of: its text is most likely the doc (read again below)
    else this.set({ page: this.state.doc });
    this.api = api;
    await api.start({ scene });
    ed.enable(true, this.pose);
    this.applyTools(api);
    const id = this.restored(api);
    this.applySelection(api, id, id === null ? undefined : this.mapping(api).get(id));
    const token = ++this.pageToken;
    void this.refresh(scene).then((doc) => {
      if (!doc || token !== this.pageToken || this.api !== api) return;
      this.set({ page: doc });
      // the selection stays the remembered call; this page only shows it (a page made from an older text must not
      // change which call is selected)
      const now = this.restored(api);
      if (now !== ed.selected()) {
        this.applySelection(api, now, now === null ? undefined : this.mapping(api).get(now));
        this.onSelect(now);
      }
      this.checkWritten(api);
    });
    return id;
  }

  /** Before a reload: what the next page needs (the editor camera). */
  capture(api: GameApi) {
    if (api.editor?.enabled) this.pose = api.editor.cameraPose();
  }

  /**
   * Back to Play: the editor off and the scene that was playing started again, running. Without a page (one is
   * loading) the page that loads next does it (resume).
   */
  leave(api: GameApi | null) {
    if (api) this.capture(api);
    api?.editor?.disable();
    this.inEdit = false;
    this.api = null;
    this.pageToken++;
    this.set({ page: null });
    if (api) void this.play(api);
    else this.leaving = true;
  }

  /** A page loaded in Play mode: when Play was chosen while it loaded, it runs the scene that was playing. */
  resume(api: GameApi) {
    if (!this.leaving) return;
    this.leaving = false;
    void this.play(api);
  }

  private async play(api: GameApi) {
    await api.start({ scene: this.playScene ?? undefined });
    api.setHold(false);
  }

  /** The tool, space and snap as set, on the page's editor. */
  applyTools(api: GameApi | null) {
    const ed = api?.editor;
    if (!ed) return;
    const { space, snap } = this.state;
    ed.setSpace(space);
    ed.setSnap(snap.on ? { move: snap.move, rotate: (snap.rotate * Math.PI) / 180, scale: snap.scale } : null);
    const id = ed.selected();
    this.applySelection(api, id, id === null ? undefined : this.mapping(api).get(id));
  }

  setTool(tool: Tool) {
    this.set({ tool });
    this.applyTools(this.api);
  }
  setSpace(space: "local" | "world") {
    this.set({ space });
    this.applyTools(this.api);
  }
  setSnap(snap: Partial<Snap>) {
    this.set({ snap: { ...this.state.snap, ...snap } });
    this.applyTools(this.api);
  }
  openDialog(dialog: Dialog | null) {
    this.set({ dialog });
  }
  setRenaming(renaming: boolean) {
    this.set({ renaming: renaming && !!this.state.selectedCall });
  }
  /** The Inspector's ✎ on a prop the file does not write: its widget, whose first change writes it. */
  open(key: string) {
    if (!this.state.opened.includes(key)) this.set({ opened: [...this.state.opened, key] });
  }

  /** After a reload: a value the last edit wrote that the node does not have at tick 0 was set by a script in ready(). */
  private checkWritten(api: GameApi) {
    const w = this.written;
    if (!w || w.path !== this.state.doc?.path) return;
    this.written = null;
    const id = nodeOfCall(this.mapping(api), w.call);
    if (id === null) return;
    const props = ((api.inspect(id) as { props?: Record<string, unknown> } | null)?.props ?? {}) as Record<string, unknown>;
    // inspect rounds to 3 decimals
    const differs = Object.entries(w.values).filter(([k, v]) => k in props && !sameValue(props[k], v, 2e-3));
    if (differs.length) this.say(`a script sets ${differs.map(([k]) => k).join(", ")} in ready(): the file has the new value, the game shows the script's`, "warn");
  }

  // ---- writes ---------------------------------------------------------------------------------------------------------
  /**
   * Applies ops to the edited scene file with its base hash. When the file changed on disk meanwhile (409), it reads
   * it again and tries the ops once more if the calls they name are still the same; otherwise it says so. Gives the
   * results, or null when nothing was written.
   */
  async edit(ops: SceneOp[], opts: { label: string; select?: "result" | "keep" | "none"; written?: { call: string; values: Record<string, unknown> } }) {
    const doc = this.state.doc;
    if (!doc) return null;
    this.set({ busy: true });
    try {
      let base = doc;
      let written = opts.written;
      let r = await send("POST", "/api/scene/edit", { path: doc.path, base: doc.hash, ops });
      if (r.status === 409) {
        // the file changed on disk meanwhile: the same ops once more on the new text, under the ids the same calls
        // have there, unless a call they name went or was changed itself
        const fresh = await this.refresh(doc.path);
        if (!fresh) return null;
        const again = remapOps(ops, doc, fresh);
        if (!again) {
          this.say(`${doc.path} changed on disk and the node you edited moved, changed or went: "${opts.label}" was not applied`, "warn");
          return null;
        }
        base = fresh;
        if (written) written = { ...written, call: again.ids[written.call] ?? written.call };
        r = await send("POST", "/api/scene/edit", { path: fresh.path, base: fresh.hash, ops: again.ops });
        if (r.status === 409) {
          await this.refresh(doc.path);
          this.say(`${doc.path} keeps changing on disk: "${opts.label}" was not applied`, "warn");
          return null;
        }
      }
      if (r.status !== 200) {
        this.say(`${opts.label}: ${errorOf(r)}`, "error");
        return null;
      }
      const res = r.json as SceneDoc & { results: { op: string; id: string | null; changed: boolean }[]; ids: Record<string, string | null> };
      const entry: UndoEntry = { path: res.path, label: opts.label, before: base.text, beforeHash: base.hash, after: res.text, afterHash: res.hash };
      const last = res.results.at(-1);
      let sel = this.state.selectedCall;
      if (opts.select === "result") sel = last?.id ?? null;
      else if (opts.select === "none") sel = null;
      else if (sel) sel = res.ids[sel] ?? null;
      if (sel !== this.state.selectedCall && opts.select) this.set({ renaming: false, opened: [] });
      const changed = res.text !== base.text;
      this.written = written ? { path: res.path, call: res.ids[written.call] ?? written.call, values: written.values } : null;
      this.set({
        doc: { path: res.path, text: res.text, hash: res.hash, outline: res.outline },
        selectedCall: sel,
        ...(changed ? { undo: [...this.state.undo, entry].slice(-100), redo: [] } : {}),
      });
      return res;
    } catch (e) {
      this.say(`${opts.label}: ${(e as Error).message}`, "error");
      return null;
    } finally {
      this.set({ busy: false });
    }
  }

  /** Writes a whole text back (undo, redo) when the file still hashes to `base`. */
  private async writeBack(path: string, text: string, base: string): Promise<{ hash: string } | "changed" | null> {
    const r = await send("PUT", "/api/file", { path, text, base });
    if (r.status === 409) return "changed";
    if (r.status !== 200) {
      this.say(`${path}: ${errorOf(r)}`, "error");
      return null;
    }
    return r.json;
  }

  async undo() {
    const e = this.state.undo.at(-1);
    if (!e || this.state.busy) return;
    this.set({ busy: true, undo: this.state.undo.slice(0, -1) });
    try {
      const r = await this.writeBack(e.path, e.before, e.afterHash);
      if (r === "changed") this.say(`${e.path} changed since "${e.label}": undo is no longer possible`, "warn");
      else if (r) {
        this.set({ redo: [...this.state.redo, e] });
        this.say(`undid ${e.label}`);
      }
      if (this.state.doc?.path === e.path) await this.refresh(e.path);
    } finally {
      this.set({ busy: false });
    }
  }

  async redo() {
    const e = this.state.redo.at(-1);
    if (!e || this.state.busy) return;
    this.set({ busy: true, redo: this.state.redo.slice(0, -1) });
    try {
      const r = await this.writeBack(e.path, e.after, e.beforeHash);
      if (r === "changed") this.say(`${e.path} changed since the undo of "${e.label}": redo is no longer possible`, "warn");
      else if (r) {
        this.set({ undo: [...this.state.undo, e] });
        this.say(`redid ${e.label}`);
      }
      if (this.state.doc?.path === e.path) await this.refresh(e.path);
    } finally {
      this.set({ busy: false });
    }
  }

  /** Creates a file that must not exist yet. */
  async create(path: string, text: string): Promise<boolean> {
    const r = await send("PUT", "/api/file", { path, text, base: null });
    if (r.status === 200) return true;
    this.say(`${path}: ${r.status === 409 ? "already exists" : errorOf(r)}`, "error");
    return false;
  }

  /**
   * The scenes among `scenes` that import `target`, directly or through other game modules: instancing one of them
   * in `target` would make an import cycle, and neither scene would load.
   */
  async importers(target: string, scenes: string[]): Promise<Set<string>> {
    const deps = new Map<string, Promise<string[]>>();
    const importsOf = (p: string) => {
      let d = deps.get(p);
      if (!d) {
        d = send("GET", `/api/scene?path=${encodeURIComponent(p)}`).then((r) =>
          r.status === 200 ? (r.json.outline as Outline).imports.flatMap((im) => (im.path && /\.m?js$/.test(im.path) ? [im.path] : [])) : [],
        );
        deps.set(p, d);
      }
      return d;
    };
    const reaches = async (start: string) => {
      const seen = new Set([start]);
      const todo = [start];
      while (todo.length) {
        for (const q of await importsOf(todo.pop()!)) {
          if (q === target) return true;
          if (!seen.has(q)) (seen.add(q), todo.push(q));
        }
      }
      return false;
    };
    const out = new Set<string>();
    await Promise.all(scenes.filter((s) => s !== target).map(async (s) => (await reaches(s)) && out.add(s)));
    return out;
  }

  /** The game's files (path and kind), for the pickers. */
  async files(): Promise<{ path: string; kind: string }[]> {
    const r = await send("GET", "/api/files");
    return r.status === 200 ? r.json.files : [];
  }
}

export const sceneStore = new SceneStore();

export function useSceneState(): SceneState {
  return useSyncExternalStore(sceneStore.subscribe, sceneStore.get);
}

/** The live page's tree mapped to the edited scene's calls (see SceneStore.mapping). */
export function useMapping(tree: TreeEntry | null | undefined): Map<number, Mapped> {
  const st = useSceneState();
  return useMemo(() => sceneStore.mapping(null, tree ?? null), [tree, st.doc, st.page]); // eslint-disable-line react-hooks/exhaustive-deps
}
