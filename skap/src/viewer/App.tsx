import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as THREE from "three";
import { exportModel, type Format } from "../page/exporters.js";
import { triangles } from "../page/inspect.js";
import { loadModel, ModelFailure, formatError, type Model, type ModelError } from "../page/model.js";
import { boundsOf, MODES, PRESETS, type Preset, type ViewMode } from "../page/stage.js";
import { sizeText } from "../page/views.js";
import type { ParamSpec, ParamValue } from "../runtime/params.js";
import { api, connect, type FilesMessage, type Note } from "./api.js";
import { Viewport, type Tool } from "./viewport.js";

const stemOf = (entry: string) => entry.replace(/\.asset\.m?js$/, "").replace(/\.m?js$/, "");

function hasSkeleton(root: THREE.Object3D): boolean {
  let found = false;
  root.traverse((o) => (found ||= !!(o as THREE.SkinnedMesh).isSkinnedMesh));
  return found;
}

function asError(e: unknown): ModelError {
  return e instanceof ModelFailure ? e.detail : { message: (e as Error)?.message ?? String(e) };
}

function clock(d = new Date()) {
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

// ---------------------------------------------------------------------------------------------------------------

function ParamControl({ name, spec, value, onChange, onReset }: { name: string; spec: ParamSpec; value: ParamValue; onChange: (v: ParamValue, commit: boolean) => void; onReset: () => void }) {
  const label = spec.label ?? name;
  let control: ReactNode;
  if (spec.type === "number" || spec.type === "int") {
    const hasRange = spec.min !== undefined && spec.max !== undefined;
    const step = spec.step ?? (spec.type === "int" ? 1 : hasRange ? (spec.max! - spec.min!) / 200 : 0.1);
    control = (
      <div className="range">
        {hasRange && <input type="range" min={spec.min} max={spec.max} step={step} value={Number(value)} onChange={(e) => onChange(Number(e.target.value), false)} onPointerUp={(e) => onChange(Number((e.target as HTMLInputElement).value), true)} onKeyUp={(e) => onChange(Number((e.target as HTMLInputElement).value), true)} />}
        <input type="number" min={spec.min} max={spec.max} step={step} value={Number(value)} onChange={(e) => e.target.value !== "" && onChange(Number(e.target.value), true)} />
      </div>
    );
  } else if (spec.type === "boolean") {
    control = <input type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked, true)} />;
  } else if (spec.type === "color") {
    control = <input type="color" value={String(value)} onChange={(e) => onChange(e.target.value, true)} />;
  } else if (spec.type === "select") {
    control = (
      <select value={String(value)} onChange={(e) => onChange(e.target.value, true)}>
        {spec.options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    );
  } else {
    control = <input type="text" value={String(value)} onChange={(e) => onChange(e.target.value, true)} />;
  }
  const isDefault = value === spec.default;
  return (
    <label className="param">
      <span className="param-name" title={name}>
        {label}
        {!isDefault && (
          <button className="reset" title={`Back to ${String(spec.default)}`} onClick={(e) => (e.preventDefault(), onReset())}>
            ↺
          </button>
        )}
      </span>
      {control}
    </label>
  );
}

interface TreeRow {
  object: THREE.Object3D;
  depth: number;
}

function treeRows(root: THREE.Object3D): TreeRow[] {
  const rows: TreeRow[] = [];
  const walk = (o: THREE.Object3D, depth: number) => {
    rows.push({ object: o, depth });
    if (rows.length < 400) for (const c of o.children) walk(c, depth + 1);
  };
  walk(root, 0);
  return rows;
}

function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="section">
      <header>
        <h2>{title}</h2>
        {right}
      </header>
      {children}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------

export function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pinLayerRef = useRef<HTMLDivElement>(null);
  const vpRef = useRef<Viewport | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [rootName, setRootName] = useState("");
  const [entry, setEntry] = useState<string | null>(null);
  const entryRef = useRef<string | null>(null);
  const [model, setModel] = useState<Model | null>(null);
  const modelRef = useRef<Model | null>(null);
  const [error, setError] = useState<ModelError | null>(null);
  const [values, setValues] = useState<Record<string, ParamValue>>({});
  const valuesRef = useRef<Record<string, ParamValue>>({});
  const [notes, setNotes] = useState<Note[]>([]);
  const [selected, setSelected] = useState<THREE.Object3D | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [mode, setMode] = useState<ViewMode>("shaded");
  const [preset, setPreset] = useState<Preset>("studio");
  const [exposure, setExposure] = useState(1);
  const [grid, setGrid] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [clip, setClip] = useState<string | null>(null);
  const [bones, setBones] = useState(false);
  const [lod, setLod] = useState(0);
  const [lodTris, setLodTris] = useState<number | null>(null);
  const lodRef = useRef(0);
  const [draft, setDraft] = useState<{ x: number; y: number; point: THREE.Vector3; part: string } | null>(null);
  const [draftText, setDraftText] = useState("");
  const [measureText, setMeasureText] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [status, setStatus] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [openNote, setOpenNote] = useState<number | null>(null);
  const [, setTick] = useState(0);
  const loadSeq = useRef(0);

  const flash = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => setToast((t) => (t === text ? null : t)), 4000);
  }, []);

  // The 3D view lives as long as the page.
  useEffect(() => {
    const vp = new Viewport(canvasRef.current!, pinLayerRef.current!);
    vpRef.current = vp;
    // For tests and the console: the live view.
    (window as unknown as { skapViewer: Viewport }).skapViewer = vp;
    vp.onTime = (t) => setTime(t);
    vp.onError = (e) => {
      setPlaying(false);
      setError(e);
    };
    vp.onMeasure = (t) => setMeasureText(t);
    vp.onPin = (id) => setOpenNote(id);
    return () => vp.dispose();
  }, []);

  /** The model the camera was last framed on: a new model is framed, a reload of the same one keeps the view. */
  const framedFor = useRef<string | null>(null);
  /** The files the shown asset is made of (null: not known, so every change counts). */
  const filesRef = useRef<string[] | null>(null);
  const show = useCallback((m: Model, label: string) => {
    modelRef.current = m;
    setModel(m);
    valuesRef.current = m.values;
    setValues(m.values);
    setError(null);
    vpRef.current!.setModel(m, framedFor.current !== m.entry);
    framedFor.current = m.entry;
    setSelected(vpRef.current!.selected);
    let tris = 0;
    m.root.traverse((o) => (tris += triangles(o)));
    setStatus(`${label} ${clock()} · ${m.header.type} "${m.header.name}" · built in ${Math.round(m.buildMs)} ms · ${tris.toLocaleString("en")} tris · ${sizeText(boundsOf(m.root))}`);
    setClip(vpRef.current!.clip);
    if (lodRef.current > m.header.lods.length) setLod(0);
  }, []);

  /** Imports the model afresh (new generation) and builds it with the values from its params file. */
  const reload = useCallback(
    async (target: string, label = "loaded") => {
      const seq = ++loadSeq.current;
      try {
        const info = await api.model(target);
        if (seq !== loadSeq.current) return;
        filesRef.current = info.files;
        setNotes(info.notes);
        const m = await loadModel(target, info.gen, info.params);
        if (seq !== loadSeq.current) return;
        show(m, label);
      } catch (e) {
        if (seq === loadSeq.current) setError(asError(e));
      }
    },
    [show],
  );

  // Slider drags rebuild from the same module, newest values winning; the file is written once they settle.
  const building = useRef(false);
  const pendingValues = useRef<Record<string, ParamValue> | null>(null);
  const saveTimer = useRef<number | undefined>(undefined);
  const rebuild = useCallback(
    async (next: Record<string, ParamValue>) => {
      pendingValues.current = next;
      if (building.current) return;
      building.current = true;
      try {
        while (pendingValues.current) {
          const vals = pendingValues.current;
          pendingValues.current = null;
          const m = modelRef.current;
          if (!m) break;
          try {
            show(await m.rebuild(vals), "rebuilt");
          } catch (e) {
            setError(asError(e));
          }
        }
      } finally {
        building.current = false;
      }
    },
    [show],
  );

  const changeParam = useCallback(
    (name: string, value: ParamValue | undefined, commit: boolean) => {
      const next = { ...valuesRef.current };
      if (value === undefined) delete next[name];
      else next[name] = value;
      valuesRef.current = next;
      setValues(next);
      void rebuild(next);
      window.clearTimeout(saveTimer.current);
      const target = entryRef.current;
      if (!target) return;
      // Only what the person changed from the defaults: a default the agent changes later in code then still applies.
      const specs = modelRef.current?.specs ?? {};
      saveTimer.current = window.setTimeout(() => {
        const changed = Object.fromEntries(Object.entries(valuesRef.current).filter(([k, v]) => specs[k] && v !== specs[k].default));
        void api.saveParams(target, changed).catch((e) => flash(`could not save params: ${e.message}`));
      }, commit ? 150 : 600);
    },
    [rebuild, flash],
  );

  // Models in the folder, and which one to show first.
  useEffect(() => {
    void api.models().then((info) => {
      setRootName(info.root);
      const list = info.entry && !info.models.includes(info.entry) ? [info.entry, ...info.models] : info.models;
      setModels(list);
      const fromUrl = new URLSearchParams(location.search).get("model");
      const first = (fromUrl && list.includes(fromUrl) && fromUrl) || info.entry || list[0] || null;
      setEntry(first);
    });
  }, []);

  useEffect(() => {
    entryRef.current = entry;
    if (!entry) return;
    const url = new URL(location.href);
    url.searchParams.set("model", entry);
    history.replaceState(null, "", url);
    document.title = `${entry} · skap`;
    setTime(0);
    void reload(entry);
  }, [entry, reload]);

  // Live: reload when the model's files change; re-read params and notes when theirs do.
  useEffect(
    () =>
      connect(
        (m: FilesMessage) => {
          const cur = entryRef.current;
          if (m.type !== "files" || !cur) return;
          const stem = stemOf(cur);
          if (m.files.some((f) => /\.asset\.m?js$/.test(f))) void api.models().then((i) => setModels(i.entry && !i.models.includes(i.entry) ? [i.entry, ...i.models] : i.models));
          const own = filesRef.current;
          if (m.files.some((f) => (own ? own.includes(f) : !f.endsWith(".params.json") && !f.endsWith(".feedback.md")))) {
            void reload(cur, "reloaded");
            return;
          }
          if (m.files.includes(`${stem}.feedback.md`)) void api.model(cur).then((i) => setNotes(i.notes));
          if (m.files.includes(`${stem}.params.json`)) {
            void api.model(cur).then((i) => {
              const now = valuesRef.current;
              const keys = new Set([...Object.keys(i.params), ...Object.keys(now)]);
              const differs = [...keys].some((k) => i.params[k] !== undefined && i.params[k] !== now[k]);
              if (differs) void rebuild({ ...now, ...i.params });
            });
          }
        },
        setConnected,
      ),
    [reload, rebuild],
  );

  // Viewport state from the toolbar.
  useEffect(() => vpRef.current?.setMode(mode), [mode]);
  useEffect(() => vpRef.current?.setPreset(preset), [preset]);
  useEffect(() => vpRef.current?.setExposure(exposure), [exposure]);
  useEffect(() => vpRef.current?.setGrid(grid), [grid]);
  useEffect(() => {
    if (vpRef.current) vpRef.current.playing = playing;
  }, [playing]);
  useEffect(() => vpRef.current?.setBones(bones), [bones]);
  useEffect(() => {
    lodRef.current = lod;
    let live = true;
    void vpRef.current?.setLod(lod).then((t) => live && setLodTris(t));
    return () => {
      live = false;
    };
  }, [lod, model]);
  useEffect(() => {
    vpRef.current?.setPins(notes.filter((n) => n.point).map((n) => ({ id: n.id, point: n.point!, done: n.status === "done" })));
  }, [notes]);
  useEffect(() => {
    if (tool !== "measure") vpRef.current?.measure(null);
    if (tool !== "note") setDraft(null);
  }, [tool]);

  const select = useCallback((o: THREE.Object3D | null) => {
    vpRef.current?.select(o);
    setSelected(o);
  }, []);

  // Clicks on the canvas (not drags): select, pin a note, or measure.
  const down = useRef<{ x: number; y: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => (down.current = { x: e.clientX, y: e.clientY });
  const onPointerUp = (e: React.PointerEvent) => {
    const d = down.current;
    down.current = null;
    if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4 || e.button !== 0) return;
    const vp = vpRef.current!;
    const hit = vp.pick(e.clientX, e.clientY);
    if (tool === "select") select(hit?.part ?? null);
    else if (tool === "measure") {
      if (hit) vp.measure(hit.point);
    } else if (tool === "note" && hit) {
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setDraft({ x: e.clientX - rect.left, y: e.clientY - rect.top, point: hit.point, part: hit.part.name || hit.part.type });
      setDraftText("");
    }
  };

  const saveNote = async () => {
    if (!draft || !draftText.trim() || !entry) return;
    const vp = vpRef.current!;
    try {
      await api.addNote(entry, { part: draft.part, text: draftText.trim(), point: draft.point.toArray() as [number, number, number], camera: vp.cameraState(), screenshot: vp.screenshot(draft.point) });
      setNotes((await api.model(entry)).notes);
      setDraft(null);
      setTool("select");
      flash("note saved: the agent sees it with `skap feedback`");
    } catch (e) {
      flash(`could not save the note: ${(e as Error).message}`);
    }
  };

  const doExport = async (format: Format) => {
    if (!model || !entry) return;
    try {
      const out = await exportModel(model, format);
      const blob = new Blob([out.bytes as BlobPart], { type: format === "glb" ? "model/gltf-binary" : format === "stl" ? "model/stl" : "text/plain" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${stemOf(entry).split("/").pop()}.${format}`;
      a.click();
      URL.revokeObjectURL(a.href);
      if (out.solid) flash(out.solid.closed === out.solid.meshes ? `STL watertight · ${(out.solid.volume / 1000).toFixed(2)} cm³` : `STL: ${out.solid.problems.join("; ")}`);
      else flash(`${format.toUpperCase()} downloaded`);
    } catch (e) {
      flash(`export failed: ${(e as Error).message}`);
    }
  };

  // Keys, Blender-like where it has one.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select")) return;
      const vp = vpRef.current;
      if (!vp) return;
      const k = e.key.toLowerCase();
      if (k === "f") vp.frame(vp.selected);
      else if (k === "1") vp.frame(null, e.ctrlKey ? "back" : "front");
      else if (k === "3") vp.frame(null, e.ctrlKey ? "left" : "right");
      else if (k === "7") vp.frame(null, e.ctrlKey ? "bottom" : "top");
      else if (k === "0" || k === "5") vp.frame(null, "iso");
      else if (k === "n") setTool((x) => (x === "note" ? "select" : "note"));
      else if (k === "m") setTool((x) => (x === "measure" ? "select" : "measure"));
      else if (k === "escape") {
        setTool("select");
        select(null);
        setOpenNote(null);
      } else if (k === " " && vpRef.current?.clip) {
        e.preventDefault();
        setPlaying((p) => !p);
      } else return;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [select]);

  const rows = useMemo(() => (model ? treeRows(model.root) : []), [model]);
  const openNotes = notes.filter((n) => n.status === "open");
  const focused = notes.find((n) => n.id === openNote) ?? null;
  const selInfo = useMemo(() => {
    if (!selected) return null;
    let tris = 0;
    const mats = new Set<string>();
    selected.traverse((o) => {
      tris += triangles(o);
      const m = (o as THREE.Mesh).material;
      for (const x of Array.isArray(m) ? m : m ? [m] : []) mats.add(`${x.type}${(x as THREE.MeshStandardMaterial).color ? " #" + (x as THREE.MeshStandardMaterial).color.getHexString() : ""}`);
    });
    const box = boundsOf(selected);
    return { tris, mats: [...mats], size: sizeText(box), min: box.min.toArray().map((v) => v.toFixed(3)).join(", ") };
  }, [selected, model]);

  return (
    <div className="app">
      <header className="toolbar">
        <strong className="brand">skap</strong>
        {models.length > 1 ? (
          <select value={entry ?? ""} onChange={(e) => setEntry(e.target.value)} title={`Models in ${rootName}`}>
            {models.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        ) : (
          <span className="file">{entry ?? "no model"}</span>
        )}
        <div className="group">
          {(["select", "note", "measure"] as Tool[]).map((t) => (
            <button key={t} className={tool === t ? "on" : ""} onClick={() => setTool(t)} title={t === "note" ? "Pin a note on the model (N)" : t === "measure" ? "Measure between two points (M)" : "Select parts"}>
              {t === "select" ? "Select" : t === "note" ? "Note" : "Measure"}
            </button>
          ))}
        </div>
        <div className="group">
          {[
            ["front", "Front (1)"],
            ["right", "Right (3)"],
            ["top", "Top (7)"],
            ["iso", "Iso (0)"],
          ].map(([v, title]) => (
            <button key={v} onClick={() => vpRef.current?.frame(null, v)} title={title}>
              {v[0].toUpperCase() + v.slice(1)}
            </button>
          ))}
          <button onClick={() => vpRef.current?.frame(vpRef.current.selected)} title="Frame the selection, or everything (F)">
            Frame
          </button>
        </div>
        <div className="group">
          {MODES.map((m) => (
            <button key={m} className={mode === m ? "on" : ""} onClick={() => setMode(m)} title={m === "uv" ? "A numbered checker through the UVs: shows stretch and seams" : undefined}>
              {m === "uv" ? "UV" : m}
            </button>
          ))}
        </div>
        <select value={preset} onChange={(e) => setPreset(e.target.value as Preset)} title="Lighting">
          {PRESETS.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <label className="inline" title="Exposure">
          ☀
          <input type="range" min={0.2} max={3} step={0.05} value={exposure} onChange={(e) => setExposure(Number(e.target.value))} />
        </label>
        <label className="inline">
          <input type="checkbox" checked={grid} onChange={(e) => setGrid(e.target.checked)} /> grid
        </label>
        {model && hasSkeleton(model.root) && (
          <label className="inline" title="Draw the skeleton over the model">
            <input type="checkbox" checked={bones} onChange={(e) => setBones(e.target.checked)} /> bones
          </label>
        )}
        {model && model.header.lods.length > 0 && (
          <select value={lod} onChange={(e) => setLod(Number(e.target.value))} title="Level of detail (from the header's lods)">
            <option value={0}>LOD0</option>
            {model.header.lods.map((r, i) => (
              <option key={i} value={i + 1}>
                LOD{i + 1} ({Math.round(r * 100)}%)
              </option>
            ))}
          </select>
        )}
        <div className="group">
          {(["glb", "stl", "obj"] as Format[]).map((f) => (
            <button key={f} onClick={() => doExport(f)} disabled={!model} title={`Download ${f.toUpperCase()}`}>
              {f.toUpperCase()}
            </button>
          ))}
        </div>
        <span className={`live ${connected ? "ok" : ""}`} title={connected ? "Watching the files" : "Not connected"} />
      </header>

      <aside className="left">
        <Section title="Parts">
          <div className="tree">
            {rows.map(({ object: o, depth }) => (
              <div key={o.uuid} className={`row ${selected === o ? "sel" : ""}`} style={{ paddingLeft: 8 + depth * 14 }} onClick={() => select(o)} onDoubleClick={() => vpRef.current?.frame(o)}>
                <button
                  className="eye"
                  title="Show or hide here (not saved)"
                  onClick={(e) => {
                    e.stopPropagation();
                    o.visible = !o.visible;
                    vpRef.current?.invalidate();
                    setTick((x) => x + 1);
                  }}
                >
                  {o.visible ? "●" : "○"}
                </button>
                <span className={o.name ? "" : "unnamed"}>{o.name || `(${o.type})`}</span>
                {triangles(o) > 0 && <span className="dim">{triangles(o).toLocaleString("en")}</span>}
              </div>
            ))}
            {!rows.length && <p className="dim pad">Nothing built yet.</p>}
          </div>
        </Section>
      </aside>

      <main className="view">
        <div className="canvas-wrap" onPointerDown={onPointerDown} onPointerUp={onPointerUp} data-tool={tool}>
          <canvas ref={canvasRef} />
          <div className="pins" ref={pinLayerRef} />
          {draft && (
            <div className="draft" style={{ left: Math.min(draft.x, window.innerWidth - 640), top: draft.y }} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
              <div className="dim">
                Note on <b>{draft.part}</b>
              </div>
              <textarea autoFocus value={draftText} onChange={(e) => setDraftText(e.target.value)} placeholder="What should change here?" onKeyDown={(e) => (e.key === "Enter" && (e.metaKey || e.ctrlKey) ? void saveNote() : e.key === "Escape" && setDraft(null))} />
              <div className="actions">
                <button onClick={() => setDraft(null)}>Cancel</button>
                <button className="primary" onClick={() => void saveNote()} disabled={!draftText.trim()}>
                  Save note
                </button>
              </div>
            </div>
          )}
        </div>
        {error && (
          <div className="error" title={error.message}>
            {formatError(error)}
            {model && <span className="dim"> · showing the last good build</span>}
          </div>
        )}
        {model?.problems.some((p) => p.level === "warning") ? (
          <div className="warn">
            {model.problems
              .filter((p) => p.level === "warning")
              .map((p) => p.message)
              .join(" · ")}
          </div>
        ) : null}
        {tool !== "select" && <div className="hint">{tool === "note" ? "Click a point on the model to pin a note there. Esc to stop." : measureText ?? "Click a point on the model to start measuring."}</div>}
        {toast && <div className="toast">{toast}</div>}
        {model && model.clips.length > 0 && (
          <div className="timeline">
            <select
              value={clip ?? ""}
              title="Clip"
              onChange={(e) => {
                const name = e.target.value || null;
                setClip(name);
                setPlaying(!!name);
                vpRef.current?.setClip(name);
              }}
            >
              <option value="">rest pose</option>
              {model.clips.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
            <button disabled={!clip} onClick={() => setPlaying((p) => !p)} title="Play / pause (Space)">
              {playing ? "❚❚" : "▶"}
            </button>
            {(() => {
              const c = model.clips.find((x) => x.name === clip);
              return (
                <>
                  <input type="range" min={0} max={c?.duration ?? 1} step={0.01} value={c ? time : 0} disabled={!c} onChange={(e) => (setPlaying(false), vpRef.current?.setTime(Number(e.target.value)))} />
                  <span className="dim mono">{c ? `${time.toFixed(2)} / ${c.duration.toFixed(2)} s` : ""}</span>
                </>
              );
            })()}
          </div>
        )}
        <footer className="status dim">
          {status}
          {lod > 0 && lodTris !== null ? ` · LOD${lod}: ${lodTris.toLocaleString("en")} tris` : ""}
        </footer>
      </main>

      <aside className="right">
        {model && Object.keys(model.specs).length > 0 && (
          <Section title="Params" right={<span className="dim small">saved to {stemOf(entry ?? "").split("/").pop()}.params.json</span>}>
            {Object.entries(model.specs).map(([name, spec]) => (
              <ParamControl key={name} name={name} spec={spec} value={values[name] ?? spec.default} onChange={(v, commit) => changeParam(name, v, commit)} onReset={() => changeParam(name, undefined, true)} />
            ))}
          </Section>
        )}
        {model && (
          <Section title="Asset" right={<span className={`badge ${model.status}`}>{model.status}</span>}>
            <dl className="facts">
              <dt>type</dt>
              <dd>{model.header.type}</dd>
              <dt>name</dt>
              <dd>{model.header.name}</dd>
              {model.header.tags.length > 0 && (
                <>
                  <dt>tags</dt>
                  <dd>{model.header.tags.join(", ")}</dd>
                </>
              )}
              {Object.keys(model.header.budget).length > 0 && (
                <>
                  <dt>budget</dt>
                  <dd>
                    {Object.entries(model.header.budget)
                      .map(([k, v]) => `${k} ${v.toLocaleString("en")}`)
                      .join(", ")}
                  </dd>
                </>
              )}
              {model.clips.length > 0 && (
                <>
                  <dt>clips</dt>
                  <dd>{model.clips.map((c) => c.name).join(", ")}</dd>
                </>
              )}
            </dl>
          </Section>
        )}
        <Section title="Selection">
          {selected && selInfo ? (
            <dl className="facts">
              <dt>name</dt>
              <dd>{selected.name || <span className="unnamed">(unnamed)</span>}</dd>
              <dt>type</dt>
              <dd>{selected.type}</dd>
              <dt>size</dt>
              <dd>{selInfo.size}</dd>
              <dt>min corner</dt>
              <dd>{selInfo.min}</dd>
              <dt>triangles</dt>
              <dd>{selInfo.tris.toLocaleString("en")}</dd>
              {selInfo.mats.length > 0 && (
                <>
                  <dt>material</dt>
                  <dd>{selInfo.mats.join(", ")}</dd>
                </>
              )}
            </dl>
          ) : (
            <p className="dim pad">Click a part.</p>
          )}
        </Section>
        <Section title={`Notes${openNotes.length ? ` · ${openNotes.length} open` : ""}`} right={<button onClick={() => setTool("note")}>+ Note</button>}>
          {notes.length === 0 && <p className="dim pad">Pin a note on the model (N); the agent reads it with `skap feedback`.</p>}
          {[...notes].sort((a, b) => (a.status === b.status ? b.id - a.id : a.status === "open" ? -1 : 1)).map((n) => (
            <div key={n.id} className={`note ${n.status} ${focused?.id === n.id ? "focus" : ""}`} onClick={() => setOpenNote(n.id)}>
              <div className="note-head">
                <b>#{n.id}</b> <span>{n.part}</span> <span className="dim small">{n.time}</span>
              </div>
              <div className="note-text">{n.text}</div>
              {n.reply && <div className="reply">↳ {n.reply}</div>}
              <div className="actions">
                {n.camera && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      vpRef.current?.setCameraState(n.camera!);
                    }}
                  >
                    View
                  </button>
                )}
                <button
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (!entry) return;
                    await api.setNote(entry, n.id, { status: n.status === "open" ? "done" : "open" });
                    setNotes((await api.model(entry)).notes);
                  }}
                >
                  {n.status === "open" ? "Done" : "Reopen"}
                </button>
              </div>
            </div>
          ))}
        </Section>
      </aside>
    </div>
  );
}
