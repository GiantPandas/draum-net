import { Clapperboard, Link, Plus, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { GameApi } from "../api.ts";
import { builtinOf, NodeIcon, ScriptBadge } from "../nodeIcons.tsx";
import { addNode, type Addable } from "./actions.ts";
import { sceneStore, useSceneState, type Dialog } from "./store.ts";

/** The Add node dialog: search the node classes (draum's and the game's scripts) and the scene files. */
export function AddNodeDialog({ api, scenes, dialog }: { api: GameApi; scenes: string[]; dialog: Dialog }) {
  const st = useSceneState();
  const [classes, setClasses] = useState<Addable[]>([]);
  const [assets, setAssets] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [pick, setPick] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState<string>("");
  /** Scenes that import the edited one: instancing them in it would make an import cycle. Null while it is worked out. */
  const [cyclic, setCyclic] = useState<Set<string> | null>(null);
  const close = () => sceneStore.openDialog(null);

  useEffect(() => {
    let live = true;
    void api.editor?.classes().then((list) => live && setClasses(list.map((c) => ({ kind: c.kind, name: c.name, from: c.from, base: c.base, export: c.export }))));
    void sceneStore.files().then((files) => {
      if (!live) return;
      const a = files.filter((f) => f.kind === "asset").map((f) => f.path);
      setAssets(a);
      setSrc((s) => s || a[0] || "");
    });
    return () => {
      live = false;
    };
  }, [api]);

  const edited = st.doc?.path;
  useEffect(() => {
    let live = true;
    setCyclic(null);
    if (edited) void sceneStore.importers(edited, scenes).then((s) => live && setCyclic(s));
    return () => {
      live = false;
    };
  }, [edited, scenes]);
  const all = useMemo<Addable[]>(() => {
    const ok = (s: string) => s !== edited && !!cyclic && !cyclic.has(s);
    const sc: Addable[] = scenes.filter(ok).map((s) => ({ kind: "scene", name: s.replace(/^.*\//, "").replace(/\.scene\.m?js$/, ""), from: s, base: null }));
    return dialog.what === "scene" ? sc : [...classes.filter((c) => c.kind === "script"), ...classes.filter((c) => c.kind === "builtin"), ...sc];
  }, [classes, scenes, edited, cyclic, dialog.what]);
  const q = query.trim().toLowerCase();
  // the name itself first (exactly, then at the start, then inside it), then the file or the base class
  const rank = (a: Addable) => {
    const n = a.name.toLowerCase();
    if (!q) return 0;
    if (n === q) return 1;
    if (n.startsWith(q)) return 2;
    if (n.includes(q)) return 3;
    return a.from.toLowerCase().includes(q) || (a.base ?? "").toLowerCase().includes(q) ? 4 : 0;
  };
  const shown = all
    .map((a, i) => ({ a, i, r: rank(a) }))
    .filter((x) => !q || x.r > 0)
    .sort((x, y) => x.r - y.r || x.i - y.i)
    .map((x) => x.a);
  const chosen = shown[Math.min(pick, shown.length - 1)];
  // the arrow keys keep the chosen one in view
  useEffect(() => {
    list.current?.querySelector(".choice.on")?.scrollIntoView({ block: "nearest" });
  }, [chosen]);
  const type = chosen ? (chosen.kind === "builtin" ? chosen.name : chosen.base) : null;
  const needsSrc = type === "Asset" || type === "MultiMesh3D";
  const parentName = st.doc?.outline.calls[dialog.parent] ? (st.doc.outline.calls[dialog.parent].props.entries.find((e) => e.key === "name")?.value as string | undefined) : undefined;

  const add = async (a: Addable | undefined) => {
    if (!a || (needsSrc && !src)) return;
    close();
    await addNode(dialog.parent, a, needsSrc ? src : null);
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal add-node" role="dialog" aria-label={dialog.what === "scene" ? "Instance a scene" : "Add a node"}>
        <h3>
          {dialog.what === "scene" ? <Link /> : <Plus />}
          {dialog.what === "scene" ? "Instance a scene" : "Add a node"} {parentName ? <span className="dim">in {parentName}</span> : null}
        </h3>
        <label className="search-box">
          <Search />
          <input
            className="search"
            autoFocus
            placeholder="Search: MeshInstance3D, Player, coin…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPick(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") (e.preventDefault(), setPick((p) => Math.min(p + 1, shown.length - 1)));
              else if (e.key === "ArrowUp") (e.preventDefault(), setPick((p) => Math.max(p - 1, 0)));
              else if (e.key === "Enter") void add(chosen);
              else if (e.key === "Escape") close();
            }}
          />
        </label>
        <div className="choices" ref={list}>
          {shown.map((a, i) => (
            <div
              key={`${a.kind}:${a.from}:${a.name}`}
              className={`choice ${a === chosen ? "on" : ""}`}
              data-kind={a.kind}
              data-name={a.name}
              onClick={() => setPick(i)}
              onDoubleClick={() => void add(a)}
            >
              {a.kind === "scene" ? <Clapperboard className="scene-icon" /> : <NodeIcon type={(a.kind === "builtin" ? a.name : builtinOf(a.base, classes)) ?? ""} />}
              <span className="nm">{a.name}</span>
              {a.kind === "script" ? <ScriptBadge name={a.name} /> : null}
              <span className="dim">{a.kind === "builtin" ? (a.base ?? "") : a.kind === "script" ? `${a.from} · extends ${a.base}` : a.from}</span>
              <span className={`kind ${a.kind}`}>{a.kind === "builtin" ? "node" : a.kind}</span>
            </div>
          ))}
          {!shown.length ? <p className="dim pad">{cyclic === null && dialog.what === "scene" ? "…" : "Nothing matches."}</p> : null}
        </div>
        {cyclic?.size ? (
          <p className="dim cyclic" title="A scene cannot instance a scene that imports it: neither would load">
            Not offered (they import {edited ? edited.replace(/^.*\//, "") : "this scene"}): {[...cyclic].map((s) => s.replace(/^.*\//, "")).join(", ")}
          </p>
        ) : null}
        {needsSrc ? (
          <label className="src-pick">
            src
            <select value={src} onChange={(e) => setSrc(e.target.value)}>
              {assets.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
            {!assets.length ? <span className="dim">no *.asset.js files in the game</span> : null}
          </label>
        ) : null}
        <div className="buttons">
          <span className="keys">
            <kbd>↑</kbd>
            <kbd>↓</kbd> choose · <kbd>Enter</kbd> add · <kbd>Esc</kbd> close
          </span>
          <button onClick={close}>Cancel</button>
          <button className="primary" disabled={!chosen || (needsSrc && !src)} onClick={() => void add(chosen)} data-action="add">
            <Plus />
            Add {chosen?.name ?? ""}
          </button>
        </div>
      </div>
    </div>
  );
}
