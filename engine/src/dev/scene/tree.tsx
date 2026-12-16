import { Copy, ExternalLink, FileCode, FilePlus, Link, ListTree, Lock, Pencil, Plus, Trash2, type LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Call, Outline, SceneOp } from "../../node/scene-source.ts";
import type { GameApi, TreeEntry } from "../api.ts";
import { NodeIcon, ScriptBadge } from "../nodeIcons.tsx";
import { Empty, MOD, Twisty } from "../ui.tsx";
import type { EditProps } from "./index.tsx";
import { attachScript } from "./actions.ts";
import { nameOf, type Mapped } from "./model.ts";
import { sceneStore, useMapping, useSceneState } from "./store.ts";

type Zone = "before" | "after" | "into";

/** The move op that drops call `src` before, after or into call `target`; null when that is not a place. */
export function moveOp(outline: Outline, src: string, target: string, zone: Zone): SceneOp | null {
  const s = outline.calls[src];
  const t = outline.calls[target];
  if (!s || !t || src === target) return null;
  if (zone === "into") {
    const n = t.children.items.length;
    return { op: "move", id: src, parent: target, index: s.parent === target ? n - 1 : n };
  }
  if (!t.parent) return null;
  const items = outline.calls[t.parent].children.items;
  const at = (id: string) => items.findIndex((it) => it.kind === "call" && it.id === id);
  let index = at(target) + (zone === "after" ? 1 : 0);
  if (s.parent === t.parent && at(src) < index) index--;
  return { op: "move", id: src, parent: t.parent, index };
}

interface Menu {
  x: number;
  y: number;
  id: number;
}

/** The Scene tab in Edit mode: the running tree, with what the edited scene file can change and why not for the rest. */
export function EditTree(props: EditProps) {
  const { tree, selected, api } = props;
  const st = useSceneState();
  const doc = st.doc;
  const mapping = useMapping(tree);
  const [menu, setMenu] = useState<Menu | null>(null);
  /** The name being typed while the selected call is renamed (st.renaming); its row may remount on a page reload. */
  const [renameText, setRenameText] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: number; zone: Zone } | null>(null);
  const startRename = (call: Call) => {
    setRenameText(nameOf(call) ?? "");
    sceneStore.setRenaming(true);
  };

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  // the selected node's ancestors are opened
  const above = useMemo(() => {
    const out = new Set<number>();
    const walk = (e: TreeEntry, up: number[]): boolean => {
      if (e.id === selected) return (up.forEach((id) => out.add(id)), true);
      return (e.children ?? []).some((c) => walk(c, [...up, e.id]));
    };
    if (tree && selected !== null) walk(tree, []);
    return out;
  }, [tree, selected]);

  if (!tree)
    return (
      <Empty icon={ListTree} title="No node tree">
        The nodes show here once the game page has loaded.
      </Empty>
    );
  const renaming = st.renaming && renameText !== null ? { call: st.selectedCall, text: renameText, setText: setRenameText, start: startRename } : { call: null, text: "", setText: setRenameText, start: startRename };
  const ctx: Ctx = { mapping, doc: doc?.outline ?? null, selected, above, renaming, setMenu, drop, setDrop, api };
  return (
    // focusable, so a click on a row gives the tree the keys (Delete, Ctrl+D, Q W E R act on the tree, not elsewhere)
    <div className="tree edit" tabIndex={0} data-scene={doc?.path ?? ""} data-hash={doc?.hash ?? ""}>
      {st.error ? <p className="scene-error">{st.error}</p> : null}
      {doc && !doc.outline.ok ? (
        <p className="scene-error">
          {doc.path} does not parse ({doc.outline.error?.line}:{doc.outline.error?.column}: {doc.outline.error?.message}){" "}
          <a className="src" href="#" onClick={(e) => (e.preventDefault(), props.openSource(doc.path, doc.outline.error?.line))}>
            open it
          </a>
        </p>
      ) : null}
      <Row entry={tree} depth={0} ctx={ctx} />
      {menu ? <ContextMenu menu={menu} mapping={mapping} props={props} onRename={startRename} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}

interface Ctx {
  mapping: Map<number, Mapped>;
  doc: Outline | null;
  selected: number | null;
  /** The selected node's ancestors. */
  above: Set<number>;
  /** The call being renamed (the selected one) and the name typed so far. */
  renaming: { call: string | null; text: string; setText: (t: string) => void; start: (call: Call) => void };
  setMenu: (m: Menu | null) => void;
  drop: { id: number; zone: Zone } | null;
  setDrop: (d: { id: number; zone: Zone } | null) => void;
  api: GameApi | null;
}

const DRAG = "application/x-draum-call";

function Row({ entry, depth, ctx }: { entry: TreeEntry; depth: number; ctx: Ctx }) {
  const [open, setOpen] = useState(depth < 2);
  const kids = entry.children ?? [];
  const holds = ctx.above.has(entry.id);
  useEffect(() => {
    if (holds) setOpen(true);
  }, [holds]);
  const el = useRef<HTMLDivElement>(null);
  const sel = ctx.selected === entry.id;
  useEffect(() => {
    if (sel) el.current?.scrollIntoView({ block: "nearest" });
  }, [sel]);
  const m = ctx.mapping.get(entry.id);
  const call = m?.call && ctx.doc ? ctx.doc.calls[m.call] : undefined;
  const movable = !!call?.parent;
  const zoneOf = (e: React.DragEvent): Zone => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    return y < 0.25 && movable ? "before" : y > 0.75 && movable ? "after" : "into";
  };
  const dropHere = ctx.drop?.id === entry.id ? ctx.drop.zone : null;
  return (
    <div className="node">
      <div
        ref={el}
        className={`row ${sel ? "sel" : ""} ${m?.editable ? "editable" : "locked"} ${dropHere ? `drop-${dropHere}` : ""}`}
        style={{ "--depth": depth } as React.CSSProperties}
        data-id={entry.id}
        data-name={entry.name}
        data-call={m?.call ?? ""}
        title={m?.editable ? `${m.source?.path}:${m.source?.line}` : m?.reason}
        draggable={m?.editable && movable}
        onClick={() => sceneStore.select(entry.id)}
        onDoubleClick={() => call && m?.editable && ctx.renaming.start(call)}
        onContextMenu={(e) => {
          e.preventDefault();
          sceneStore.select(entry.id);
          ctx.setMenu({ x: e.clientX, y: e.clientY, id: entry.id });
        }}
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG, m!.call!);
          e.dataTransfer.effectAllowed = "move";
        }}
        onDragOver={(e) => {
          if (!m?.editable || !e.dataTransfer.types.includes(DRAG)) return;
          e.preventDefault();
          const zone = zoneOf(e);
          if (dropHere !== zone) ctx.setDrop({ id: entry.id, zone });
        }}
        onDragLeave={() => dropHere && ctx.setDrop(null)}
        onDrop={(e) => {
          e.preventDefault();
          ctx.setDrop(null);
          const src = e.dataTransfer.getData(DRAG);
          if (!src || !m?.call || !ctx.doc) return;
          const op = moveOp(ctx.doc, src, m.call, zoneOf(e));
          if (op) void sceneStore.edit([op], { label: `move ${nameOf(ctx.doc.calls[src]) ?? "node"} in the tree`, select: "result" });
        }}
      >
        <Twisty open={kids.length ? open : undefined} onToggle={() => setOpen(!open)} />
        <NodeIcon type={entry.type} />
        {call && ctx.renaming.call === call.id ? (
          <RenameInput
            text={ctx.renaming.text}
            onText={ctx.renaming.setText}
            onDone={(name) => {
              sceneStore.setRenaming(false);
              if (name === null || name === (nameOf(call) ?? "")) return;
              const op: SceneOp = name ? { op: "set", id: call.id, key: "name", value: name } : { op: "unset", id: call.id, key: "name" };
              void sceneStore.edit([op], { label: `rename ${entry.name} to ${name || entry.type}` });
            }}
          />
        ) : (
          <span className="nm">{entry.name}</span>
        )}
        {entry.script ? <ScriptBadge name={entry.script} /> : null}
        <span className="ty">{entry.script ? `${entry.script}` : entry.type}</span>
        {entry.status && entry.status !== "ok" ? <span className={`st ${entry.status}`}>{entry.status}</span> : null}
        {!m?.editable && entry !== undefined && depth > 0 ? (
          <span className="why">
            <Lock size={11} />
            <span>{m?.reason}</span>
          </span>
        ) : null}
      </div>
      {open && kids.map((k) => <Row key={k.id} entry={k} depth={depth + 1} ctx={ctx} />)}
      {open && entry.more ? (
        <div className="row more" style={{ "--depth": depth + 1 } as React.CSSProperties}>
          <span className="twisty" />… {entry.more} more
        </div>
      ) : null}
    </div>
  );
}

/**
 * The name field of a rename. Its row may be remade by a page reload while the person types: the new field takes the
 * keys and the text (kept by the tree). Enter or leaving the field renames, Escape does not; the tree keeps the keys.
 */
function RenameInput({ text, onText, onDone }: { text: string; onText: (t: string) => void; onDone: (name: string | null) => void }) {
  const el = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  useLayoutEffect(() => {
    const input = el.current!;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    alive.current = true;
    return () => {
      // a field that goes away with its row is not a rename
      alive.current = false;
    };
  }, []);
  const toTree = (input: HTMLInputElement) => (input.closest(".tree.edit") as HTMLElement | null)?.focus();
  return (
    <input
      ref={el}
      className="rename"
      value={text}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => onText(e.target.value)}
      onBlur={() => alive.current && onDone(text.trim())}
      onKeyDown={(e) => {
        e.stopPropagation();
        const input = e.target as HTMLInputElement;
        if (e.key === "Enter") toTree(input);
        if (e.key === "Escape") {
          alive.current = false;
          onDone(null);
          toTree(input);
        }
      }}
    />
  );
}

function ContextMenu({ menu, mapping, props, onRename, onClose }: { menu: Menu; mapping: Map<number, Mapped>; props: EditProps; onRename: (call: Call) => void; onClose: () => void }) {
  const st = useSceneState();
  const m = mapping.get(menu.id);
  const call = m?.call ? st.doc?.outline.calls[m.call] : undefined;
  const ed = !!call;
  const child = !!call?.parent;
  const typed = !!call && call.type.kind !== "expr" && !m?.sub;
  // kept inside the window, like the Files menu
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: menu.x, y: menu.y });
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({ x: Math.min(menu.x, innerWidth - r.width - 4), y: Math.min(menu.y, innerHeight - r.height - 4) });
  }, [menu.x, menu.y]);
  // in groups (null between): what goes in it, the node itself, its files
  const items: ({ label: string; on: () => void; ok: boolean; act: string; icon: LucideIcon; keys?: string } | null)[] = [
    { act: "add", label: "Add child…", icon: Plus, ok: ed, on: () => sceneStore.openDialog({ parent: call!.id, what: "node" }) },
    { act: "instance", label: "Instance scene…", icon: Link, ok: ed, on: () => sceneStore.openDialog({ parent: call!.id, what: "scene" }) },
    null,
    { act: "rename", label: "Rename", icon: Pencil, ok: ed, on: () => onRename(call!) },
    { act: "duplicate", label: "Duplicate", icon: Copy, keys: `${MOD}D`, ok: child, on: () => void sceneStore.edit([{ op: "duplicate", id: call!.id }], { label: `duplicate ${nameOf(call) ?? "node"}`, select: "result" }) },
    { act: "delete", label: "Delete", icon: Trash2, keys: "Del", ok: child, on: () => void sceneStore.edit([{ op: "remove", id: call!.id }], { label: `delete ${nameOf(call) ?? "node"}`, select: "none" }) },
    null,
    { act: "script", label: "Attach script", icon: FilePlus, ok: typed && !!props.api, on: () => void attachScript(props.api!, menu.id) },
    { act: "source", label: "Open source", icon: FileCode, ok: !!m?.source, on: () => props.openSource(m!.source!.path, m!.source!.line) },
    { act: "subscene", label: "Open sub-scene", icon: ExternalLink, ok: !!m?.sub, on: () => props.onScene(m!.sub!) },
  ];
  return (
    <div className="context-menu" ref={ref} style={{ left: pos.x, top: pos.y }} onClick={(e) => e.stopPropagation()}>
      {items.map((it, i) =>
        it ? (
          <button
            key={it.act}
            data-act={it.act}
            className={it.act === "delete" ? "danger" : ""}
            disabled={!it.ok}
            onClick={() => {
              onClose();
              it.on();
            }}
          >
            <it.icon />
            <span className="label">{it.label}</span>
            {it.keys ? <kbd>{it.keys}</kbd> : null}
          </button>
        ) : (
          <hr key={i} />
        ),
      )}
    </div>
  );
}
