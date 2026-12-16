import { ChevronDown, ChevronsDownUp, FilePen, Pencil, PencilRuler, Plus, Trash2, type LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconButton, Twisty } from "../ui.tsx";
import { Icon } from "./icons.tsx";
import type { CodeProps } from "./index.tsx";
import { code, useCode, type FileEntry } from "./store.ts";
import { NEW, stemOf, templateFor, type NewKind } from "./templates.ts";

/**
 * The Files tab: the game folder as a tree, live from the watcher. Click opens a file in the Script tab; the context
 * menu makes new scripts, scenes, shaders, playtests, files and folders, renames, deletes (to .draum/trash) and opens
 * a scene in Edit mode.
 */

interface Folder {
  path: string;
  name: string;
  folders: Folder[];
  files: FileEntry[];
}

function buildTree(files: FileEntry[], dirs: string[]): Folder {
  const root: Folder = { path: "", name: "", folders: [], files: [] };
  const map = new Map<string, Folder>([["", root]]);
  const folder = (p: string): Folder => {
    const have = map.get(p);
    if (have) return have;
    const i = p.lastIndexOf("/");
    const f: Folder = { path: p, name: p.slice(i + 1), folders: [], files: [] };
    folder(i < 0 ? "" : p.slice(0, i)).folders.push(f);
    map.set(p, f);
    return f;
  };
  for (const d of dirs) folder(d);
  for (const f of files) folder(dirOf(f.path)).files.push(f);
  const sort = (f: Folder) => {
    f.folders.sort((a, b) => a.name.localeCompare(b.name));
    f.files.sort((a, b) => nameOf(a.path).localeCompare(nameOf(b.path)));
    f.folders.forEach(sort);
  };
  sort(root);
  return root;
}

const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const nameOf = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const parents = (p: string) => {
  const out: string[] = [];
  for (let d = dirOf(p); d; d = dirOf(d)) out.push(d);
  return out;
};

const COLLAPSED = "draum.files.collapsed";

type Target = { type: "root" } | { type: "folder"; path: string } | { type: "file"; file: FileEntry };
type Editing = { mode: "new"; kind: NewKind; dir: string; value: string } | { mode: "rename"; path: string; folder: boolean };

export function Explorer({ request, openSource, onOpenScene }: CodeProps) {
  const s = useCode();
  const tree = useMemo(() => buildTree(s.files, s.dirs), [s.files, s.dirs]);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(JSON.parse(localStorage.getItem(COLLAPSED) ?? "[]") as string[]));
  /** The context menu; `row` is the row it is for and that row's top when it opened. */
  const [menu, setMenu] = useState<{ x: number; y: number; target: Target; row?: { path: string; top: number } } | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);

  const setOpen = (path: string, open: boolean) =>
    setCollapsed((c) => {
      if (open !== c.has(path)) return c;
      const n = new Set(c);
      if (open) n.delete(path);
      else n.add(path);
      localStorage.setItem(COLLAPSED, JSON.stringify([...n]));
      return n;
    });
  const reveal = (path: string) => parents(path).forEach((p) => setOpen(p, true));

  // a file opened from anywhere (console link, tree, inspector) shows in the tree
  useEffect(() => {
    if (!request) return;
    reveal(request.path);
    requestAnimationFrame(() => list.current?.querySelector(`[data-path="${CSS.escape(request.path)}"]`)?.scrollIntoView({ block: "nearest" }));
  }, [request]);

  const open = (f: FileEntry) => {
    if (f.text) openSource(f.path);
  };

  const startNew = (kind: NewKind, target: Target) => {
    setMenu(null);
    setError(null);
    const spec = NEW[kind];
    if (target.type === "root") {
      // on empty space: the kind's usual folder, shown in the name so it can be changed
      setEditing({ mode: "new", kind, dir: "", value: spec.folder ? `${spec.folder}/${spec.name}` : spec.name });
    } else {
      const dir = target.type === "folder" ? target.path : dirOf(target.file.path);
      if (dir) setOpen(dir, true);
      setEditing({ mode: "new", kind, dir, value: spec.name });
    }
  };

  const submitNew = async (e: Extract<Editing, { mode: "new" }>, value: string) => {
    const v = value.trim().replace(/^\/+|\/+$/g, "");
    if (!v) return setEditing(null);
    const path = join(e.dir, join(dirOf(v), NEW[e.kind].complete(nameOf(v))));
    const err = e.kind === "folder" ? await code.mkdir(path) : await code.create(path, templateFor(e.kind, path));
    if (err) return setError(err);
    setEditing(null);
    setError(null);
    reveal(path);
    if (e.kind !== "folder" && e.kind !== "file") openSource(path);
    else if (e.kind === "file" && code.files.find((f) => f.path === path)?.text) openSource(path);
  };

  const submitRename = async (e: Extract<Editing, { mode: "rename" }>, value: string) => {
    const v = value.trim().replace(/^\/+|\/+$/g, "");
    if (!v || v === nameOf(e.path)) return setEditing(null);
    const to = join(dirOf(e.path), v);
    const err = await code.rename(e.path, to);
    if (err) return setError(err);
    if (collapsed.has(e.path)) setOpen(e.path, true);
    setEditing(null);
    setError(null);
    reveal(to);
  };

  const remove = async (path: string, folder: boolean) => {
    setMenu(null);
    const unsaved = code.docs.filter((d) => d.dirty && (d.path === path || d.path.startsWith(path + "/")));
    const choice = await code.question(
      `Delete ${path}${folder ? "/" : ""}?`,
      `It goes to .draum/trash and can be restored from there.${unsaved.length ? ` Unsaved changes in ${unsaved.map((d) => d.path).join(", ")} are lost.` : ""}`,
      [
        { label: "Delete", value: "delete", kind: "danger" },
        { label: "Cancel", value: "cancel" },
      ],
    );
    if (choice !== "delete") return;
    const err = await code.remove(path);
    setError(err);
  };

  // While a name is typed, a press in the list or on its error keeps the focus in the field: the field's blur would
  // close it and the error above the list before the click or the context menu lands, and the row under the pointer
  // would change. The click or the context menu ends the edit instead.
  const endEdit = () => (setEditing(null), setError(null));
  const inField = (e: React.MouseEvent) => (e.target as Element).closest("input.name") !== null;
  const keepFocus = (e: React.MouseEvent) => editing && !inField(e) && e.preventDefault();

  const onContext = (e: React.MouseEvent<HTMLElement>, target: Target) => {
    e.preventDefault();
    e.stopPropagation();
    // the row's top before the edit ends and the list moves
    const row = target.type === "root" ? undefined : { path: target.type === "file" ? target.file.path : target.path, top: e.currentTarget.getBoundingClientRect().top };
    setMenu({ x: e.clientX, y: e.clientY, target, row });
    if (editing && !inField(e)) endEdit();
  };

  // the list moved as the menu opened: the menu moves with its row
  useLayoutEffect(() => {
    if (!menu?.row) return;
    const el = list.current?.querySelector(`.row[data-path="${CSS.escape(menu.row.path)}"]`);
    const dy = el ? el.getBoundingClientRect().top - menu.row.top : 0;
    if (dy) setMenu({ ...menu, y: menu.y + dy, row: { path: menu.row.path, top: menu.row.top + dy } });
  }, [menu]);

  const rows: React.ReactNode[] = [];
  const now = Date.now();
  const input = (key: string, depth: number, kind: NewKind | "rename", value: string, folder: boolean, submit: (v: string) => void) => (
    <div key={key} className="row editing" style={{ "--depth": depth } as React.CSSProperties}>
      <span className="twisty" />
      <Icon kind={folder ? "folder" : kind === "rename" ? "other" : kindIcon(kind)} />
      <NameInput value={value} onSubmit={submit} onCancel={endEdit} />
    </div>
  );
  const walk = (f: Folder, depth: number) => {
    if (editing?.mode === "new" && editing.dir === f.path) {
      rows.push(input(`new:${f.path}`, depth, editing.kind, editing.value, editing.kind === "folder", (v) => void submitNew(editing, v)));
    }
    for (const sub of f.folders) {
      const open = !collapsed.has(sub.path);
      if (editing?.mode === "rename" && editing.path === sub.path) rows.push(input(`ren:${sub.path}`, depth, "rename", sub.name, true, (v) => void submitRename(editing, v)));
      else
        rows.push(
          <div key={sub.path} className="row folder" data-path={sub.path} style={{ "--depth": depth } as React.CSSProperties} onClick={() => setOpen(sub.path, !open)} onContextMenu={(e) => onContext(e, { type: "folder", path: sub.path })} title={sub.path}>
            <Twisty open={open} />
            <Icon kind={open ? "folderOpen" : "folder"} />
            <span className="nm">{sub.name}</span>
          </div>,
        );
      if (open) walk(sub, depth + 1);
    }
    for (const file of f.files) {
      if (editing?.mode === "rename" && editing.path === file.path) {
        rows.push(input(`ren:${file.path}`, depth, "rename", nameOf(file.path), false, (v) => void submitRename(editing, v)));
        continue;
      }
      const doc = s.doc(file.path);
      const flash = s.flashes.get(file.path);
      rows.push(
        <div
          key={file.path}
          className={`row file${s.active === file.path ? " sel" : ""}${file.text ? "" : " binary"}`}
          data-path={file.path}
          style={{ "--depth": depth } as React.CSSProperties}
          onClick={() => open(file)}
          onContextMenu={(e) => onContext(e, { type: "file", file })}
          title={file.text ? file.path : `${file.path} (not a text file)`}
        >
          {flash !== undefined && now - flash < 1600 ? <span className="flash" key={flash} /> : null}
          <span className="twisty" />
          <Icon kind={file.kind} />
          <span className="nm">{nameOf(file.path)}</span>
          {doc?.dirty ? (
            <span className="dot" title="Unsaved changes">
              ●
            </span>
          ) : null}
        </div>,
      );
    }
  };
  walk(tree, 0);

  return (
    <div className="code-files" onContextMenu={(e) => onContext(e, { type: "root" })}>
      <div className="bar">
        <button className="new" onClick={(e) => setMenu({ x: e.currentTarget.getBoundingClientRect().left, y: e.currentTarget.getBoundingClientRect().bottom + 2, target: { type: "root" } })} title="New script, scene, shader, playtest, file or folder">
          <Plus />
          New
          <ChevronDown size={12} />
        </button>
        <IconButton
          icon={ChevronsDownUp}
          label="Collapse"
          tip="Collapse every folder"
          onClick={() => {
            const all = new Set(s.dirs);
            localStorage.setItem(COLLAPSED, JSON.stringify([...all]));
            setCollapsed(all);
          }}
        />
      </div>
      {error && (
        <div className="error" onMouseDown={keepFocus} onClick={() => setError(null)} title="Click to dismiss">
          {error}
        </div>
      )}
      <div className="list" ref={list} onMouseDown={keepFocus} onClick={() => editing && endEdit()}>
        {!s.listed ? <p className="dim pad">…</p> : rows}
      </div>
      {menu && <Menu {...menu} onClose={() => setMenu(null)} items={menuItems(menu.target, { open, onOpenScene, startNew, rename: (path, folder) => (setMenu(null), setError(null), setEditing({ mode: "rename", path, folder })), remove })} />}
    </div>
  );
}

const kindIcon = (k: NewKind) => (k === "file" ? "other" : k === "folder" ? "folder" : k);

interface Item {
  label: string;
  run: () => void;
  /** The icon of what New makes (in its file kind's colour), or another icon. */
  icon: NewKind | LucideIcon;
  danger?: boolean;
}

function menuItems(
  t: Target,
  a: {
    open: (f: FileEntry) => void;
    onOpenScene: (path: string) => void;
    startNew: (k: NewKind, t: Target) => void;
    rename: (path: string, folder: boolean) => void;
    remove: (path: string, folder: boolean) => void;
  },
): (Item | null)[] {
  const items: (Item | null)[] = [];
  if (t.type === "file") {
    const f = t.file;
    if (f.text) items.push({ label: "Open", icon: FilePen, run: () => a.open(f) });
    if (f.kind === "scene") items.push({ label: "Open scene in Edit mode", icon: PencilRuler, run: () => a.onOpenScene(f.path) });
    if (items.length) items.push(null);
  }
  for (const k of Object.keys(NEW) as NewKind[]) items.push({ label: `${NEW[k].label}…`, icon: k, run: () => a.startNew(k, t) });
  if (t.type !== "root") {
    const path = t.type === "file" ? t.file.path : t.path;
    const folder = t.type === "folder";
    items.push(null, { label: "Rename…", icon: Pencil, run: () => a.rename(path, folder) }, { label: "Delete…", icon: Trash2, run: () => a.remove(path, folder), danger: true });
  }
  return items;
}

function Menu({ x, y, items, onClose }: { x: number; y: number; items: (Item | null)[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({ x: Math.min(x, innerWidth - r.width - 4), y: Math.min(y, innerHeight - r.height - 4) });
  }, [x, y]);
  useEffect(() => {
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", down, true);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", down, true);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);
  return createPortal(
    <div className="code-menu" ref={ref} style={{ left: pos.x, top: pos.y }} role="menu" onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) =>
        it ? (
          <button
            key={i}
            role="menuitem"
            className={it.danger ? "danger" : ""}
            onClick={() => {
              onClose();
              it.run();
            }}
          >
            {typeof it.icon === "string" ? <Icon kind={kindIcon(it.icon)} /> : <it.icon />}
            {it.label}
          </button>
        ) : (
          <hr key={i} />
        ),
      )}
    </div>,
    document.body,
  );
}

/** The name field of a new or renamed entry: the stem is selected, Enter submits, Escape or leaving cancels. */
function NameInput({ value, onSubmit, onCancel }: { value: string; onSubmit: (v: string) => void; onCancel: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.focus();
    const start = value.lastIndexOf("/") + 1;
    const stem = stemOf(value.slice(start));
    el.setSelectionRange(start, start + (stem.length || value.length - start));
  }, [value]);
  return (
    <input
      ref={ref}
      className="field name"
      defaultValue={value}
      spellCheck={false}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") onSubmit(e.currentTarget.value);
        else if (e.key === "Escape") onCancel();
      }}
      onBlur={onCancel}
    />
  );
}
