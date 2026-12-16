import { useEffect, useSyncExternalStore } from "react";
import type * as M from "monaco-editor/editor";
import { lineEdits, merge3, withEol } from "./text.ts";

/**
 * The state the explorer (FilesPanel) and the code editor (ScriptPanel) share: the game's files from /api/files kept
 * live from the watcher, the open files (Monaco models) with the disk text each buffer started from, and every write
 * (save, new, rename, delete) through the files API. The file on disk is the source of truth: a save sends the hash it
 * started from, and a change on disk (the agent's write) is taken into a clean buffer, merged into a dirty one, or
 * shown as a conflict.
 */

type Monaco = typeof import("./monaco.ts");
type Editor = M.editor.IStandaloneCodeEditor;
type DiffEditor = M.editor.IStandaloneDiffEditor;

export type FileKind = "game" | "scene" | "script" | "asset" | "params" | "shader" | "playtest" | "ui" | "notes" | "doc" | "image" | "audio" | "other";

export interface FileEntry {
  path: string;
  size: number;
  mtime: number;
  hash: string;
  kind: FileKind;
  /** Whether the editor can open it. */
  text: boolean;
}

export interface FileProblem {
  level: "error" | "warning";
  line?: number;
  column?: number;
  message: string;
}

interface Change {
  path: string;
  event: "add" | "change" | "unlink" | "addDir" | "unlinkDir";
  hash?: string;
}

/** An open file. */
export interface Doc {
  path: string;
  model: M.editor.ITextModel;
  /** The disk text the buffer started from (with the model's line breaks): the base of a 3-way merge. */
  base: string;
  /** The hash of that text on disk, or null when the file is not on disk (deleted there, kept here). */
  hash: string | null;
  dirty: boolean;
  /** The model version that matches base (a cheap clean check before comparing text). */
  cleanVersion: number;
  problems: FileProblem[];
  /** The disk changed lines the buffer changed too: the disk's text until Keep mine or Take disk. */
  conflict: { text: string; hash: string } | null;
  /** The file was deleted on disk while open. */
  deleted: boolean;
  notice: { text: string; level: "info" | "error"; until: number } | null;
  view: M.editor.ICodeEditorViewState | null;
  /** Saves and disk changes of this file, one at a time. */
  queue: Promise<unknown>;
}

export interface Ask {
  title: string;
  text: string;
  buttons: { label: string; value: string; kind?: "primary" | "danger" }[];
  resolve(value: string): void;
}

const JS = /\.m?js$/;
const FLASH_MS = 1600;
/** Background models: every game JS file up to this size, so imports between files resolve before they are opened. */
const MAX_BACKGROUND = 512 * 1024;

/** A request to the dev server; writes carry the header that cross-site pages cannot send. */
async function req<T>(method: string, url: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await fetch(url, {
    method,
    headers: method === "GET" ? {} : { "content-type": "application/json", "x-draum": "1" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) {
    location.href = "/login";
    throw new Error("sign in first");
  }
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { error: text.slice(0, 200) };
  }
  return { status: res.status, body: parsed as T };
}

const errorOf = (r: { status: number; body: unknown }) => (r.body as { error?: string } | null)?.error ?? `error ${r.status}`;
const under = (path: string, dir: string) => path === dir || path.startsWith(dir + "/");

export class CodeStore {
  files: FileEntry[] = [];
  dirs: string[] = [];
  listed = false;
  docs: Doc[] = [];
  active: string | null = null;
  /** Files changed on disk by someone else, with when (for a short highlight in the explorer). */
  flashes = new Map<string, number>();
  /** The path shown in the diff view (disk vs mine), or null. */
  compare: string | null = null;
  /** A question for the person (the modal), or null. */
  ask: Ask | null = null;
  /** A message about an open that failed, or null. */
  error: string | null = null;
  loading = false;
  version = 0;

  private listeners = new Set<() => void>();
  private started = false;
  private m: Monaco | null = null;
  private loadingMonaco: Promise<Monaco> | null = null;
  private host: HTMLElement | null = null;
  private diffHost: HTMLElement | null = null;
  private editor: Editor | null = null;
  private diff: DiffEditor | null = null;
  private diffOriginal: M.editor.ITextModel | null = null;
  /** Models of game JS files that are not open, for the TS service. */
  private background = new Map<string, { model: M.editor.ITextModel; hash: string }>();
  private opening = new Map<string, Promise<Doc | null>>();
  /** Paths this page wrote lately (no highlight for its own writes), with until when. */
  private own = new Map<string, number>();
  /** The file operation in flight: watcher messages wait for it, so a rename is not seen as a delete. */
  private busy: Promise<unknown> = Promise.resolve();
  private listTimer: ReturnType<typeof setTimeout> | undefined;
  private listWait: { promise: Promise<void>; resolve: () => void } | null = null;
  private flashTimer: ReturnType<typeof setTimeout> | undefined;
  private decorations = new Map<string, string[]>();

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getVersion = () => this.version;
  private emit() {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  doc(path: string | null): Doc | undefined {
    return path === null ? undefined : this.docs.find((d) => d.path === path);
  }
  get activeDoc(): Doc | undefined {
    return this.doc(this.active);
  }
  get unsaved(): number {
    return this.docs.filter((d) => d.dirty).length;
  }

  // ---- start: the listing and the watcher -----------------------------------------------------------------------
  start() {
    if (this.started) return;
    this.started = true;
    void this.refreshList();
    this.connect();
    window.addEventListener("beforeunload", (e) => {
      if (this.unsaved) e.preventDefault();
    });
    // Cmd/Ctrl+S anywhere in the explorer or the Script tab (Monaco handles it itself while it has the focus)
    window.addEventListener("keydown", (e) => {
      if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || e.code !== "KeyS") return;
      const scriptShown = !!document.querySelector(".pane.script.shown");
      const inCode = document.activeElement instanceof Element && !!document.activeElement.closest(".code-files, .code-script");
      if (!scriptShown && !inCode) return;
      e.preventDefault();
      if (e.altKey) void this.saveAll();
      else if (this.active) void this.save(this.active);
    });
  }

  private connect(again = false) {
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
    ws.onopen = () => {
      if (!again) return;
      // what changed while the socket was down: the listing and every open file
      void this.refreshList();
      for (const d of this.docs) this.enqueue(d, () => this.checkDisk(d));
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data as string) as { type: string; changes?: Change[] };
      if (msg.type === "files" && msg.changes?.length) void this.onChanges(msg.changes);
    };
    ws.onclose = () => setTimeout(() => this.connect(true), 1000);
  }

  /** Lists the files again (calls close together share one request). */
  refreshList(): Promise<void> {
    clearTimeout(this.listTimer);
    if (!this.listWait) {
      let resolve!: () => void;
      const promise = new Promise<void>((r) => (resolve = r));
      this.listWait = { promise, resolve };
    }
    const wait = this.listWait;
    this.listTimer = setTimeout(async () => {
      this.listWait = null;
      try {
        const r = await req<{ files: FileEntry[]; dirs: string[] }>("GET", "/api/files");
        if (r.status === 200) {
          this.files = r.body.files;
          this.dirs = r.body.dirs;
          this.listed = true;
          this.emit();
        }
      } catch {
        /* the server is restarting; the socket's reconnect lists again */
      }
      wait.resolve();
    }, 60);
    return wait.promise;
  }

  private isOwn(path: string) {
    const until = this.own.get(path);
    return until !== undefined && until > Date.now();
  }
  private markOwn(...paths: string[]) {
    const now = Date.now();
    for (const [p, until] of this.own) if (until <= now) this.own.delete(p);
    for (const p of paths) this.own.set(p, now + 3000);
  }

  private async onChanges(changes: Change[]) {
    await this.busy;
    const now = Date.now();
    for (const c of changes) {
      const own = this.isOwn(c.path) || [...this.own.keys()].some((p) => this.isOwn(p) && c.path.startsWith(p + "/"));
      if (!own && (c.event === "add" || c.event === "change")) this.flashes.set(c.path, now);
      const d = this.doc(c.path);
      if (c.event === "add" || c.event === "change") {
        if (d) this.enqueue(d, () => this.checkDisk(d, c.hash));
        else void this.refreshBackground(c.path, c.hash);
      } else if (c.event === "unlink") {
        if (d) this.enqueue(d, () => this.goneOnDisk(d));
        this.dropBackground(c.path);
      } else if (c.event === "unlinkDir") {
        for (const x of this.docs.filter((x) => under(x.path, c.path))) this.enqueue(x, () => this.goneOnDisk(x));
        for (const p of [...this.background.keys()]) if (under(p, c.path)) this.dropBackground(p);
      }
    }
    void this.refreshList();
    this.emit();
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => {
      const t = Date.now();
      for (const [p, at] of this.flashes) if (t - at >= FLASH_MS) this.flashes.delete(p);
      this.emit();
    }, FLASH_MS + 50);
  }

  private enqueue(d: Doc, fn: () => Promise<unknown>) {
    const next = d.queue.then(fn, fn);
    d.queue = next.catch(() => undefined);
    return next;
  }

  // ---- Monaco ---------------------------------------------------------------------------------------------------
  /** Where the editor and the diff view go (ScriptPanel's elements). */
  mount(host: HTMLElement, diffHost: HTMLElement) {
    this.host = host;
    this.diffHost = diffHost;
    if (this.m && !this.editor) this.createEditor(this.m);
  }

  private monaco(): Promise<Monaco> {
    if (this.m) return Promise.resolve(this.m);
    if (!this.loadingMonaco) {
      this.loading = true;
      this.emit();
      this.loadingMonaco = import("./monaco.ts").then(
        (m) => {
          this.m = m;
          this.loading = false;
          m.loadTypes().catch((e: Error) => console.warn(`draum: no types for the editor: ${e.message}`));
          if (this.host && !this.editor) this.createEditor(m);
          void this.loadBackground();
          this.emit();
          return m;
        },
        (e) => {
          this.loadingMonaco = null;
          this.loading = false;
          this.emit();
          throw e;
        },
      );
    }
    return this.loadingMonaco;
  }

  private createEditor(m: Monaco) {
    const opts: M.editor.IStandaloneEditorConstructionOptions = {
      model: null,
      theme: "draum",
      automaticLayout: true,
      // a textarea takes the keys (not an EditContext element), so the dev page knows a text field has the focus and a
      // reload of the game does not take the keyboard
      editContext: false,
      fixedOverflowWidgets: true,
      fontSize: 13,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      tabSize: 2,
      insertSpaces: true,
      scrollBeyondLastLine: false,
      renderWhitespace: "selection",
    };
    const ed = m.monaco.editor.create(this.host!, opts);
    const save = () => this.active && void this.save(this.active);
    const saveAll = () => void this.saveAll();
    ed.addCommand(m.monaco.KeyMod.CtrlCmd | m.monaco.KeyCode.KeyS, save);
    ed.addCommand(m.monaco.KeyMod.CtrlCmd | m.monaco.KeyMod.Alt | m.monaco.KeyCode.KeyS, saveAll);
    this.editor = ed;
    const diff = m.monaco.editor.createDiffEditor(this.diffHost!, {
      theme: "draum",
      automaticLayout: true,
      editContext: false,
      fixedOverflowWidgets: true,
      fontSize: opts.fontSize,
      fontFamily: opts.fontFamily,
      scrollBeyondLastLine: false,
      originalEditable: false,
      renderSideBySide: true,
    });
    diff.getModifiedEditor().addCommand(m.monaco.KeyMod.CtrlCmd | m.monaco.KeyCode.KeyS, save);
    this.diff = diff;
    const d = this.activeDoc;
    if (d) this.show(d);
  }

  /** Every game JS file as a model, so `import { Player } from '../scripts/player.js'` has types in any open file. */
  private async loadBackground() {
    if (!this.listed) await this.refreshList();
    await Promise.all(this.files.filter((f) => JS.test(f.path) && f.size <= MAX_BACKGROUND).map((f) => this.refreshBackground(f.path, f.hash)));
  }

  private async refreshBackground(path: string, hash?: string) {
    const m = this.m;
    if (!m || !JS.test(path) || this.doc(path) || this.opening.has(path)) return;
    const bg = this.background.get(path);
    if (bg && hash && bg.hash === hash) return;
    const r = await req<{ text: string; hash: string }>("GET", `/api/file?path=${encodeURIComponent(path)}`).catch(() => null);
    if (!r || r.status !== 200 || r.body.text.length > MAX_BACKGROUND || this.doc(path) || this.opening.has(path)) return;
    const cur = this.background.get(path);
    if (cur) {
      if (cur.model.getValue() !== r.body.text) cur.model.setValue(r.body.text);
      cur.hash = r.body.hash;
    } else {
      const uri = m.uriOf(path);
      const model = m.monaco.editor.getModel(uri) ?? m.monaco.editor.createModel(r.body.text, m.languageOf(path), uri);
      this.background.set(path, { model, hash: r.body.hash });
    }
  }

  private dropBackground(path: string) {
    const bg = this.background.get(path);
    if (!bg) return;
    this.background.delete(path);
    bg.model.dispose();
  }

  // ---- open, show, close ----------------------------------------------------------------------------------------
  /** Opens a file (at a line) in the editor and makes it the active tab. */
  async open(path: string, line?: number) {
    this.error = null;
    const m = await this.monaco().catch((e: Error) => {
      this.error = `The editor did not load: ${e.message}`;
      this.emit();
      return null;
    });
    if (!m) return;
    const d = this.doc(path) ?? (await this.load(path));
    if (!d) return;
    this.activate(d.path);
    if (line) this.goto(line);
    else this.focus();
  }

  private load(path: string): Promise<Doc | null> {
    const busy = this.opening.get(path);
    if (busy) return busy;
    const p = (async () => {
      const m = this.m!;
      const r = await req<{ path: string; text: string; hash: string }>("GET", `/api/file?path=${encodeURIComponent(path)}`);
      if (r.status !== 200) {
        this.error = `${path}: ${errorOf(r)}`;
        this.emit();
        return null;
      }
      // the server answers with the path in the disk's case
      const real = r.body.path;
      const open = this.doc(real);
      if (open) return open;
      const uri = m.uriOf(real);
      const bg = this.background.get(real);
      this.background.delete(real);
      const model = bg?.model ?? m.monaco.editor.getModel(uri) ?? m.monaco.editor.createModel(r.body.text, m.languageOf(real), uri);
      if (model.getValue() !== withEol(r.body.text, model.getEOL())) model.setValue(r.body.text);
      const d: Doc = {
        path: real,
        model,
        base: model.getValue(),
        hash: r.body.hash,
        dirty: false,
        cleanVersion: model.getAlternativeVersionId(),
        problems: [],
        conflict: null,
        deleted: false,
        notice: null,
        view: null,
        queue: Promise.resolve(),
      };
      this.watchModel(d);
      this.docs.push(d);
      this.emit();
      return d;
    })().finally(() => this.opening.delete(path));
    this.opening.set(path, p);
    return p;
  }

  private watchModel(d: Doc) {
    d.model.onDidChangeContent(() => this.updateDirty(d));
  }

  private updateDirty(d: Doc) {
    const dirty = d.hash === null || (d.model.getAlternativeVersionId() !== d.cleanVersion && d.model.getValue() !== d.base);
    if (dirty !== d.dirty) {
      d.dirty = dirty;
      this.emit();
    }
  }

  /** The buffer now matches the disk text `text` (hash `hash`). */
  private synced(d: Doc, text: string, hash: string | null) {
    d.base = text;
    d.hash = hash;
    d.cleanVersion = d.model.getValue() === text ? d.model.getAlternativeVersionId() : -1;
    this.updateDirty(d);
  }

  activate(path: string) {
    const d = this.doc(path);
    if (!d) return;
    if (this.active !== path) {
      const cur = this.activeDoc;
      if (cur && this.editor?.getModel() === cur.model) cur.view = this.editor.saveViewState();
      this.active = path;
      if (this.compare && this.compare !== path) this.endCompare();
    }
    this.show(d);
    this.emit();
  }

  /** The cursor in the active file, or null. */
  position(): { line: number; column: number } | null {
    const p = (this.compare ? this.diff?.getModifiedEditor() : this.editor)?.getPosition();
    return p ? { line: p.lineNumber, column: p.column } : null;
  }

  /** The keyboard to the editor. */
  focus() {
    (this.compare ? this.diff?.getModifiedEditor() : this.editor)?.focus();
  }

  /** Puts the cursor on a line of the active file (and the keyboard in the editor). */
  goto(line: number, column?: number) {
    const d = this.activeDoc;
    const ed = this.compare ? this.diff?.getModifiedEditor() : this.editor;
    if (!d || !ed) return;
    const ln = Math.min(Math.max(1, line), d.model.getLineCount());
    ed.setPosition({ lineNumber: ln, column: column ?? (d.model.getLineFirstNonWhitespaceColumn(ln) || 1) });
    ed.revealLineInCenter(ln);
    ed.focus();
  }

  private show(d: Doc) {
    const ed = this.editor;
    if (!ed) return;
    if (ed.getModel() !== d.model) {
      ed.setModel(d.model);
      if (d.view) ed.restoreViewState(d.view);
    }
  }

  /** Closes a tab; asks first when it has unsaved changes. */
  async close(path: string, ask = true) {
    const d = this.doc(path);
    if (!d) return;
    if (ask && d.dirty) {
      const choice = await this.question(`Close ${path}?`, "It has changes that are not saved.", [
        { label: "Save", value: "save", kind: "primary" },
        { label: "Don't save", value: "discard", kind: "danger" },
        { label: "Cancel", value: "cancel" },
      ]);
      if (choice === "cancel") return;
      if (choice === "save" && !(await this.save(path))) return;
    }
    if (this.compare === path) this.endCompare();
    const i = this.docs.indexOf(d);
    this.docs.splice(i, 1);
    if (this.active === path) {
      const next = this.docs[Math.min(i, this.docs.length - 1)];
      this.active = null;
      if (next) this.activate(next.path);
      else this.editor?.setModel(null);
    }
    this.m?.monaco.editor.setModelMarkers(d.model, "draum", []);
    if (JS.test(d.path) && d.hash !== null && !d.deleted) {
      // stays for the TS service, as it is on disk
      if (d.model.getValue() !== d.base) d.model.setValue(d.base);
      this.background.set(d.path, { model: d.model, hash: d.hash });
    } else d.model.dispose();
    this.emit();
  }

  // ---- save -----------------------------------------------------------------------------------------------------
  /** Saves a file with the hash it started from; true when it was written. */
  save(path: string): Promise<boolean> {
    const d = this.doc(path);
    if (!d) return Promise.resolve(false);
    return this.enqueue(d, async () => {
      if (d.conflict) {
        this.notify(d, "Resolve the change on disk first: Keep mine or Take disk.", "error");
        return false;
      }
      if (d.deleted) {
        this.notify(d, "The file was deleted on disk: Keep mine to save it again, or Close.", "error");
        return false;
      }
      const text = d.model.getValue();
      let r: { status: number; body: unknown };
      try {
        this.markOwn(d.path);
        r = await req("PUT", "/api/file", { path: d.path, text, base: d.hash });
      } catch (e) {
        this.notify(d, `Not saved: ${(e as Error).message}`, "error");
        return false;
      }
      if (r.status === 200) {
        const b = r.body as { hash: string; problems: FileProblem[] };
        d.deleted = false;
        this.synced(d, text, b.hash);
        this.setProblems(d, b.problems);
        this.emit();
        return true;
      }
      if (r.status === 409) {
        // the disk changed since this buffer read it: handled as a disk change, then the person saves again
        const b = r.body as { text: string | null; hash: string | null };
        if (b.text === null || b.hash === null) this.goneOnDiskNow(d);
        else this.diskText(d, b.text, b.hash);
        return false;
      }
      this.notify(d, `Not saved: ${errorOf(r)}`, "error");
      return false;
    }) as Promise<boolean>;
  }

  async saveAll() {
    await Promise.all(this.docs.filter((d) => d.dirty).map((d) => this.save(d.path)));
  }

  private setProblems(d: Doc, problems: FileProblem[]) {
    d.problems = problems;
    const m = this.m;
    if (!m) return;
    const S = m.monaco.MarkerSeverity;
    m.monaco.editor.setModelMarkers(
      d.model,
      "draum",
      problems.map((p) => {
        const line = Math.min(Math.max(1, p.line ?? 1), d.model.getLineCount());
        const col = p.column ?? 1;
        return {
          severity: p.level === "error" ? S.Error : S.Warning,
          message: p.message,
          source: "draum check",
          startLineNumber: line,
          startColumn: col,
          endLineNumber: line,
          endColumn: p.column ? Math.max(col + 1, d.model.getWordAtPosition({ lineNumber: line, column: col })?.endColumn ?? col + 1) : d.model.getLineMaxColumn(line),
        };
      }),
    );
  }

  private notify(d: Doc, text: string, level: "info" | "error" = "info") {
    const notice = { text, level, until: Date.now() + (level === "error" ? 8000 : 4000) };
    d.notice = notice;
    this.emit();
    setTimeout(() => {
      if (d.notice !== notice) return;
      d.notice = null;
      this.emit();
    }, notice.until - Date.now());
  }

  // ---- disk changes ---------------------------------------------------------------------------------------------
  /** The file may have changed on disk: read it and take it in (unless it is what this buffer already started from). */
  private async checkDisk(d: Doc, hash?: string) {
    if (!this.docs.includes(d)) return;
    if (hash && hash === d.hash && !d.deleted && !d.conflict) return;
    const r = await req<{ text: string; hash: string }>("GET", `/api/file?path=${encodeURIComponent(d.path)}`).catch(() => null);
    if (!r) return;
    if (r.status === 404) return this.goneOnDiskNow(d);
    if (r.status !== 200) return;
    if (r.body.hash === d.hash && !d.deleted && !d.conflict) return;
    this.diskText(d, r.body.text, r.body.hash);
  }

  /**
   * The disk now has `text`. A clean buffer takes it as edits (cursor, scroll and undo stay) with the changed lines
   * highlighted; a dirty one gets the 3-way merge with the text it started from, or a conflict.
   */
  private diskText(d: Doc, disk: string, hash: string) {
    const eol = d.model.getEOL();
    const theirs = withEol(disk, eol);
    const mine = d.model.getValue();
    d.deleted = false;
    if (mine === theirs) {
      d.conflict = null;
      this.synced(d, theirs, hash);
    } else if (!d.dirty) {
      d.conflict = null;
      this.applyText(d, theirs);
      this.synced(d, theirs, hash);
      this.setProblems(d, []);
    } else {
      const m = merge3(mine, d.base, theirs, eol);
      if (m.conflict) {
        d.conflict = { text: theirs, hash };
        if (this.compare === d.path) this.startCompare(d.path);
      } else {
        d.conflict = null;
        this.applyText(d, m.text);
        this.synced(d, theirs, hash);
        this.setProblems(d, []);
        this.notify(d, "Merged changes from disk.");
      }
    }
    this.emit();
  }

  /** Replaces the buffer's text by edits of the changed lines only, and highlights them for a moment. */
  private applyText(d: Doc, next: string) {
    const m = this.m!;
    const eol = d.model.getEOL();
    const { edits, changed } = lineEdits(d.model.getLinesContent(), next.split(eol), eol);
    if (!edits.length) return;
    const R = m.monaco.Range;
    d.model.pushStackElement();
    d.model.pushEditOperations(
      [],
      edits.map((e) => ({ range: new R(...e.range), text: e.text, forceMoveMarkers: false })),
      () => null,
    );
    d.model.pushStackElement();
    const old = this.decorations.get(d.path) ?? [];
    const ids = d.model.deltaDecorations(
      old,
      changed.map(([s, e]) => ({ range: new R(s, 1, e, 1), options: { isWholeLine: true, className: "disk-changed", linesDecorationsClassName: "disk-changed-gutter" } })),
    );
    this.decorations.set(d.path, ids);
    setTimeout(() => {
      if (this.decorations.get(d.path) !== ids || d.model.isDisposed()) return;
      d.model.deltaDecorations(ids, []);
      this.decorations.delete(d.path);
    }, 2000);
  }

  private async goneOnDisk(d: Doc) {
    // a delete can be half of a rename by another tool, or an atomic write: look again
    const r = await req("GET", `/api/file?path=${encodeURIComponent(d.path)}`).catch(() => null);
    if (r && r.status === 200) return this.checkDisk(d);
    this.goneOnDiskNow(d);
  }

  private goneOnDiskNow(d: Doc) {
    if (!this.docs.includes(d) || d.deleted) return;
    d.deleted = true;
    d.conflict = null;
    this.emit();
  }

  /** Conflict: keep the buffer; the next save overwrites the disk's version (it is the new base). */
  keepMine(path: string) {
    const d = this.doc(path);
    if (!d) return;
    if (d.conflict) {
      const { text, hash } = d.conflict;
      d.conflict = null;
      d.base = text;
      d.hash = hash;
      d.cleanVersion = -1;
      this.updateDirty(d);
    } else if (d.deleted) {
      // saving recreates the file
      d.deleted = false;
      d.hash = null;
      this.updateDirty(d);
    }
    this.endCompare();
    this.emit();
  }

  /** Conflict: take the disk's version (as an edit, so undo brings the buffer back). */
  takeDisk(path: string) {
    const d = this.doc(path);
    if (!d?.conflict) return;
    const { text, hash } = d.conflict;
    d.conflict = null;
    this.applyText(d, text);
    this.synced(d, text, hash);
    this.setProblems(d, []);
    this.endCompare();
    this.emit();
  }

  /** The diff view: the disk's version on the left, the buffer (editable) on the right. */
  startCompare(path: string) {
    const d = this.doc(path);
    const m = this.m;
    if (!d?.conflict || !m || !this.diff) return;
    this.activate(path);
    const original = m.monaco.editor.createModel(d.conflict.text, m.languageOf(path));
    this.diff.setModel({ original, modified: d.model });
    this.diffOriginal?.dispose();
    this.diffOriginal = original;
    this.compare = path;
    this.emit();
  }

  endCompare() {
    if (!this.compare) return;
    this.compare = null;
    this.diff?.setModel(null);
    this.diffOriginal?.dispose();
    this.diffOriginal = null;
    const d = this.activeDoc;
    if (d) this.show(d);
    this.emit();
  }

  // ---- the explorer's file operations ---------------------------------------------------------------------------
  private op<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.busy.then(fn, fn);
    this.busy = p.catch(() => undefined);
    return p;
  }

  /** Writes a new file (it must not exist); returns an error message or null. */
  create(path: string, text: string): Promise<string | null> {
    return this.op(async () => {
      this.markOwn(path);
      const r = await req<{ path: string }>("PUT", "/api/file", { path, text, base: null });
      if (r.status === 409) return `${path} already exists`;
      if (r.status !== 200) return errorOf(r);
      await this.refreshList();
      return null;
    });
  }

  mkdir(path: string): Promise<string | null> {
    return this.op(async () => {
      this.markOwn(path);
      const r = await req("POST", "/api/fs", { op: "mkdir", path });
      if (r.status !== 200) return errorOf(r);
      await this.refreshList();
      return null;
    });
  }

  /** Renames a file or folder; open files under it follow. */
  rename(path: string, to: string): Promise<string | null> {
    return this.op(async () => {
      if (path === to) return null;
      const moved = (p: string) => (p === path ? to : to + p.slice(path.length));
      this.markOwn(path, to);
      const r = await req("POST", "/api/fs", { op: "rename", path, to });
      if (r.status !== 200) return errorOf(r);
      const m = this.m!; // a file is open only once Monaco is loaded
      for (const d of this.docs.filter((x) => under(x.path, path))) {
        const np = moved(d.path);
        // a model's URI is fixed: a new model at the new path with the same text and state
        const wasActive = this.active === d.path;
        const view = wasActive && this.editor?.getModel() === d.model ? this.editor.saveViewState() : d.view;
        if (this.compare === d.path) this.endCompare();
        this.dropBackground(np);
        m.monaco.editor.getModel(m.uriOf(np))?.dispose();
        const model = m.monaco.editor.createModel(d.model.getValue(), m.languageOf(np), m.uriOf(np));
        const old = d.model;
        d.model = model;
        d.path = np;
        d.view = view;
        d.cleanVersion = d.dirty ? -1 : model.getAlternativeVersionId();
        this.watchModel(d);
        this.setProblems(d, d.problems);
        if (wasActive) {
          this.active = np;
          this.editor?.setModel(model);
          if (view) this.editor?.restoreViewState(view);
        }
        old.dispose();
      }
      for (const [p] of [...this.background]) if (under(p, path)) this.dropBackground(p);
      await this.refreshList();
      for (const f of this.files) if (under(f.path, to)) void this.refreshBackground(f.path, f.hash);
      this.emit();
      return null;
    });
  }

  /** Moves a file or folder to .draum/trash; its open tabs close. */
  remove(path: string): Promise<string | null> {
    return this.op(async () => {
      const f = this.files.find((x) => x.path === path);
      this.markOwn(path);
      const r = await req("POST", "/api/fs", f ? { op: "delete", path, base: f.hash } : { op: "delete", path });
      if (r.status === 409) {
        await this.refreshList();
        return `${path} changed on disk since the list was read; it was not deleted. Look at it and try again.`;
      }
      if (r.status !== 200) return errorOf(r);
      for (const d of this.docs.filter((x) => under(x.path, path))) {
        d.deleted = true;
        await this.close(d.path, false);
      }
      for (const [p] of [...this.background]) if (under(p, path)) this.dropBackground(p);
      await this.refreshList();
      return null;
    });
  }

  // ---- the modal ------------------------------------------------------------------------------------------------
  question(title: string, text: string, buttons: Ask["buttons"]): Promise<string> {
    return new Promise((resolve) => {
      this.ask?.resolve("cancel");
      this.ask = {
        title,
        text,
        buttons,
        resolve: (v) => {
          this.ask = null;
          this.emit();
          resolve(v);
        },
      };
      this.emit();
    });
  }
}

/** The one store of the dev page (also `window.draumCode`, for tests and the browser console). */
export const code = new CodeStore();
(window as unknown as { draumCode: CodeStore }).draumCode = code;

/** Re-renders on every store change; starts the store (listing and watcher) on first use. */
export function useCode(): CodeStore {
  useEffect(() => code.start(), []);
  useSyncExternalStore(code.subscribe, code.getVersion);
  return code;
}

/** How many open files have unsaved changes (for the Script tab's badge). */
export function useUnsaved(): number {
  useEffect(() => code.start(), []);
  return useSyncExternalStore(code.subscribe, () => code.unsaved);
}
