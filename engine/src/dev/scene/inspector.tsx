import { Axis3d, Braces, ChevronsLeftRight, FileCode, Lock, MousePointerClick, PencilLine, RotateCcw, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { readShaderParams, SHADER_FILE } from "../../engine/shader-format.ts";
import type { Call } from "../../node/scene-source.ts";
import { fmt, type GameApi } from "../api.ts";
import { NodeIcon } from "../nodeIcons.tsx";
import { Empty } from "../ui.tsx";
import type { EditProps } from "./index.tsx";
import { authored } from "./model.ts";
import { sceneStore, useMapping, useSceneState } from "./store.ts";

/** CollisionShape3D's shapes (src/engine/physics.ts ShapeKind). */
const SHAPES = ["box", "sphere", "capsule", "cylinder", "convex", "trimesh"];
const TRANSFORM = new Set(["position", "rotation", "scale"]);
const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

interface Inspected {
  id: number;
  path: string;
  type: string;
  script?: string;
  at: string | null;
  class?: { name: string };
  props?: Record<string, unknown>;
  params?: Record<string, unknown>;
}

const isVector = (v: unknown): v is number[] => Array.isArray(v) && v.length >= 2 && v.length <= 4 && v.every((x) => typeof x === "number");
/** A plain literal the file can hold: numbers, strings, booleans, null, arrays and plain objects of those. */
const isLiteral = (v: unknown): boolean =>
  v === null || ["number", "string", "boolean"].includes(typeof v) || (Array.isArray(v) && v.every(isLiteral)) || (!!v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype && Object.values(v).every(isLiteral));

/** A value the node has now that the file could write as it is: a number, string, boolean, vector or list of strings. Anything else is the game's own. */
const plainRuntime = (v: unknown) => ["number", "string", "boolean"].includes(typeof v) || isVector(v) || (Array.isArray(v) && v.every((x) => typeof x === "string"));

/**
 * The Inspector in Edit mode: the selected node's props as the scene file writes them (from its outline), with typed
 * widgets that write ops to the file. Values the file does not write are the node's values now, read-only; a prop its
 * type declares can be written in the file from there (✎).
 */
export function EditInspector(props: EditProps) {
  const { tree } = props;
  const st = useSceneState();
  const doc = st.doc;
  const mapping = useMapping(tree);
  // while a new page loads (api null) the inspector reads the old page, which stays on screen until the new one
  // replaces it: its fields stay, so what is being typed in one stays too (the selection is the old page's meanwhile)
  const last = useRef<GameApi | null>(null);
  if (props.api) last.current = props.api;
  const api = props.api ?? last.current;
  const { selected } = props;
  if (!api || selected === null)
    return (
      <Empty icon={MousePointerClick} title="Nothing selected">
        Select a node in the Scene tree or click one in the view.
      </Empty>
    );
  let data: Inspected | null = null;
  try {
    data = api.inspect(selected) as unknown as Inspected | null;
  } catch {
    data = null;
  }
  if (!data) return <p className="dim pad">…</p>;
  const m = mapping.get(selected);
  const call = m?.call && doc ? doc.outline.calls[m.call] : undefined;
  const runtime = data.props ?? {};
  const keys = Object.keys(runtime);
  for (const e of call?.props.entries ?? []) if (!keys.includes(e.key)) keys.push(e.key);
  // every node's props, then the built-in type's, then the script's fields (from the engine's own lists)
  const nodeKeys = new Set(Object.keys(api.editor?.propsOf("Node3D") ?? {}));
  const typeKeys = new Set(Object.keys(api.editor?.propsOf(data.type) ?? {}));
  const groups: [string, string[], React.ReactNode][] = [
    ["Node", keys.filter((k) => nodeKeys.has(k)), <Axis3d />],
    [data.type, keys.filter((k) => !nodeKeys.has(k) && typeKeys.has(k)), <NodeIcon type={data.type} />],
    [data.script ? `${data.script} fields` : "Other", keys.filter((k) => !nodeKeys.has(k) && !typeKeys.has(k)), data.script ? <FileCode className="script-icon" /> : <Braces />],
  ];
  const editable = !!call && !!m?.editable;
  const declared = new Set(Object.keys(api.editor?.propsOf(data.class?.name ?? data.type) ?? {}));
  const open = call && call.id === st.selectedCall ? st.opened : [];
  const name = data.path.split("/").at(-1) ?? "";
  const set = (key: string, value: unknown) =>
    void sceneStore.edit([{ op: "set", id: call!.id, key, value }], { label: `set ${key} of ${name}`, written: { call: call!.id, values: { [key]: key === "scale" && typeof value === "number" ? [value, value, value] : value } } });
  const unset = (key: string) => void sceneStore.edit([{ op: "unset", id: call!.id, key }], { label: `reset ${key} of ${name}` });
  return (
    <div className="inspector edit-inspector" data-node={data.id}>
      <h3>
        <NodeIcon type={data.type} size={16} />
        {data.path}
      </h3>
      <div className="sub">
        {data.script ? `${data.script} · ${data.type}` : data.type}
        {m?.source ? (
          <>
            {" · "}
            <a className="src" href="#" onClick={(e) => (e.preventDefault(), props.openSource(m.source!.path, m.source!.line))} title="Open the call that made it">
              {m.source.path}:{m.source.line}
            </a>
          </>
        ) : null}
      </div>
      {!editable ? (
        <div className="locked-why">
          <Lock size={13} />
          <strong>Not editable here:</strong> {m?.reason ?? "unknown"}.{" "}
          {m?.source ? (
            <a className="src" href="#" onClick={(e) => (e.preventDefault(), props.openSource(m.source!.path, m.source!.line))}>
              Open source
            </a>
          ) : null}
          {m?.sub ? (
            <>
              {" · "}
              <a className="src" href="#" onClick={(e) => (e.preventDefault(), props.onScene(m.sub!))}>
                Open {m.sub}
              </a>
            </>
          ) : null}
        </div>
      ) : m?.sub ? (
        <div className="sub">
          instances{" "}
          <a className="src" href="#" onClick={(e) => (e.preventDefault(), props.onScene(m.sub!))}>
            {m.sub}
          </a>
        </div>
      ) : null}
      {groups.map(([title, ks, icon]) =>
        ks.length ? (
          <div key={title}>
            <h4>
              {icon}
              {title}
            </h4>
            <table>
              <tbody>
                {ks.map((k) => (
                  <PropRow key={k} k={k} call={call} runtime={runtime[k]} hasRuntime={k in runtime} type={data!.type} editable={editable} declared={declared.has(k)} open={open.includes(k)} onOpen={(key) => sceneStore.open(key)} api={api} id={selected} onSet={set} onUnset={unset} />
                ))}
              </tbody>
            </table>
          </div>
        ) : null,
      )}
      {"params" in runtime || authored(call, "params") ? (
        <ParamsEditor api={api} call={call} module={moduleOf(call, runtime)} runtime={(data.params ?? runtime.params) as Record<string, unknown> | undefined} editable={editable} onSet={(v) => set("params", v)} />
      ) : null}
    </div>
  );
}

/** The module whose `params` schema the node's params follow: its shader, else its src. */
function moduleOf(call: Call | undefined, runtime: Record<string, unknown>): string | null {
  for (const key of ["shader", "src"]) {
    const a = authored(call, key);
    // written as code (a variable): the node's value now names it
    const v = a?.literal ? a.value : runtime[key];
    if (typeof v === "string" && v) return v;
  }
  return null;
}

function PropRow(props: {
  k: string;
  call: Call | undefined;
  runtime: unknown;
  hasRuntime: boolean;
  type: string;
  editable: boolean;
  /** The node's type declares it (a prop its scene call can take). */
  declared: boolean;
  /** Not in the file, and the person chose to write it (✎). */
  open: boolean;
  onOpen: (key: string) => void;
  api: GameApi;
  id: number;
  onSet: (key: string, v: unknown) => void;
  onUnset: (key: string) => void;
}) {
  const { k, call, runtime, editable } = props;
  const a = authored(call, k);
  const value = a ? a.value : runtime;
  // the file's values are edited; a value it does not write is the game's now (a default, or what a script set), shown
  // read-only unless the person chooses to write that prop in the file
  const writable = !a && editable && props.declared && plainRuntime(value);
  let cell: React.ReactNode;
  if (a && !a.literal) cell = <code className="expr" title="Written as code in the file: change it in the Script tab">{a.text}</code>;
  else if (editable && a && isLiteral(value)) cell = <Widget {...props} value={value} />;
  else if (writable && props.open) cell = <Widget {...props} value={value} />;
  else
    cell = (
      <>
        <span className="ro">{fmt(value)}</span>
        {writable ? (
          <button className="write" title={`Write ${k} in the scene file (it is not there: this is the node's value now)`} aria-label={`Write ${k} in the scene file`} onClick={() => props.onOpen(k)}>
            <PencilLine size={12} />
          </button>
        ) : null}
      </>
    );
  return (
    <tr className={a ? "authored" : ""} data-key={k}>
      <th title={`${k}${a ? ": written in the scene file" : props.hasRuntime ? ": the node's value now (not written in the file)" : ""}`}>{k}</th>
      <td>
        <div className="cell">
          {cell}
          {a && editable && k !== "name" ? (
            <button className="unset" title={`Remove ${k} from the file (back to the default)`} aria-label={`Remove ${k} from the file`} onClick={() => props.onUnset(k)}>
              <RotateCcw size={12} />
            </button>
          ) : null}
        </div>
      </td>
    </tr>
  );
}

function Widget(props: { k: string; value: unknown; type: string; api: GameApi; id: number; onSet: (key: string, v: unknown) => void }) {
  const { k, value, api, id } = props;
  const set = (v: unknown) => props.onSet(k, v);
  const live = TRANSFORM.has(k) ? (v: unknown) => api.editor?.setTransform(id, { [k]: typeof v === "number" ? [v, v, v] : v }) : undefined;
  if (k === "shape" && props.type === "CollisionShape3D" && typeof value === "string") return <Select value={value} options={SHAPES} onSet={set} />;
  if ((k === "src" || k === "shader") && typeof value === "string") return <FilePick value={value} kind={k === "src" ? "asset" : "shader"} onSet={set} />;
  if (typeof value === "boolean") return <input type="checkbox" checked={value} onChange={(e) => set(e.target.checked)} />;
  if (typeof value === "number") return <NumberField value={value} onSet={set} onLive={live} />;
  if (typeof value === "string" && COLOR.test(value)) return <ColorField value={value} onSet={set} />;
  if (typeof value === "string") return <TextField value={value} onSet={set} />;
  if (isVector(value)) return <VectorField value={value} onSet={set} onLive={live} />;
  return <JsonField value={value} onSet={set} />;
}

// ---- widgets ------------------------------------------------------------------------------------------------------

const show = (v: number) => String(Math.round(v * 10000) / 10000);

/** A number: type it, or drag its handle left and right to scrub (live preview, one write on release). */
export function NumberField({ value, onSet, onLive, step = 0.01, min, max, int }: { value: number; onSet: (v: number) => void; onLive?: (v: number) => void; step?: number; min?: number; max?: number; int?: boolean }) {
  const [text, setText] = useState(show(value));
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setText(show(value));
  }, [value]);
  const clamp = (v: number) => {
    let x = int ? Math.round(v) : v;
    if (min !== undefined) x = Math.max(min, x);
    if (max !== undefined) x = Math.min(max, x);
    return x;
  };
  const commit = () => {
    editing.current = false;
    const v = Number(text);
    if (text.trim() === "" || !Number.isFinite(v)) return setText(show(value));
    if (clamp(v) !== value) onSet(clamp(v));
  };
  const scrub = (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const v0 = value;
    let v = v0;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      v = clamp(v0 + Math.round((ev.clientX - x0) / 2) * step * (ev.shiftKey ? 10 : 1));
      setText(show(v));
      onLive?.(v);
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      if (v !== v0) onSet(Number(v.toFixed(4)));
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };
  return (
    <span className="num">
      <span className="scrub" onPointerDown={scrub} title="Drag left or right (Shift: ×10)">
        <ChevronsLeftRight size={11} />
      </span>
      <input
        className="field"
        value={text}
        onFocus={() => (editing.current = true)}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
    </span>
  );
}

/** 2 to 4 numbers, each with its own scrub handle. */
export function VectorField({ value, onSet, onLive }: { value: number[]; onSet: (v: number[]) => void; onLive?: (v: number[]) => void }) {
  const axes = ["x", "y", "z", "w"];
  return (
    <span className="vec">
      {value.map((x, i) => (
        <label key={i} className={`axis ${axes[i]}`}>
          <i>{axes[i]}</i>
          <NumberField
            value={x}
            onSet={(v) => onSet(value.map((y, j) => (j === i ? v : y)))}
            onLive={onLive ? (v) => onLive(value.map((y, j) => (j === i ? v : y))) : undefined}
          />
        </label>
      ))}
    </span>
  );
}

export function TextField({ value, onSet }: { value: string; onSet: (v: string) => void }) {
  const [text, setText] = useState(value);
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setText(value);
  }, [value]);
  return (
    <input
      className="field"
      value={text}
      onFocus={() => (editing.current = true)}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        editing.current = false;
        if (text !== value) onSet(text);
      }}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

export function ColorField({ value, onSet }: { value: string; onSet: (v: string) => void }) {
  const full = value.length === 4 ? `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}` : value;
  return (
    <span className="color">
      <input type="color" defaultValue={full} key={full} onBlur={(e) => e.target.value !== full && onSet(e.target.value)} onChange={() => undefined} />
      <TextField value={value} onSet={onSet} />
    </span>
  );
}

export function Select({ value, options, onSet }: { value: string; options: string[]; onSet: (v: string) => void }) {
  return (
    <select value={value} onChange={(e) => onSet(e.target.value)}>
      {!options.includes(value) ? <option value={value}>{value}</option> : null}
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  );
}

/** A game file of a kind (asset, shader, image), from the files API. */
export function FilePick({ value, kind, onSet }: { value: string; kind: string; onSet: (v: string) => void }) {
  const [files, setFiles] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    void sceneStore.files().then((f) => live && setFiles(f.filter((x) => x.kind === kind).map((x) => x.path)));
    return () => {
      live = false;
    };
  }, [kind]);
  return <Select value={value} options={files ?? []} onSet={onSet} />;
}

/** Arrays and objects of literals, as JSON: written back when it parses. */
function JsonField({ value, onSet }: { value: unknown; onSet: (v: unknown) => void }) {
  const json = JSON.stringify(value);
  const [text, setText] = useState(json);
  const [bad, setBad] = useState(false);
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setText(json);
  }, [json]);
  return (
    <input
      className={`field ${bad ? "bad" : ""}`}
      value={text}
      title="JSON"
      onFocus={() => (editing.current = true)}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        editing.current = false;
        try {
          const v = JSON.parse(text);
          setBad(false);
          if (JSON.stringify(v) !== json) onSet(v);
        } catch {
          setBad(true);
        }
      }}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

// ---- params ---------------------------------------------------------------------------------------------------------

interface Param {
  type: string;
  default?: unknown;
  min?: number;
  max?: number;
  step?: number;
  options?: unknown[];
  label?: string;
}

/** The params of an asset or shader, with widgets from its module's `params` schema (skap's shape). */
function ParamsEditor({ api, call, module, runtime, editable, onSet }: { api: GameApi; call: Call | undefined; module: string | null; runtime: Record<string, unknown> | undefined; editable: boolean; onSet: (v: Record<string, unknown>) => void }) {
  // read again on every page (the module may have changed), keeping the rows of the last read meanwhile
  const [read, setRead] = useState<{ module: string; params: Record<string, Param> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setError(null);
    if (!module) return;
    api.engine.source.import(module).then(
      // a shader's specs as the engine reads them (a bare default is a shorthand for a spec)
      (mod) => live && setRead({ module, params: SHADER_FILE.test(module) ? (readShaderParams(mod.params).specs as Record<string, Param>) : ((mod.params as Record<string, Param> | undefined) ?? {}) }),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [api, module]);
  const schema = read?.module === module ? read.params : null;
  const a = authored(call, "params");
  const written = a?.literal && a.value && typeof a.value === "object" ? (a.value as Record<string, unknown>) : a ? null : {};
  if (!module) return null;
  return (
    <div className="params">
      <h4>
        <SlidersHorizontal />
        Params · {module}
      </h4>
      {error ? <p className="problem">{error}</p> : null}
      {a && !a.literal ? <p className="dim pad">params are written as code in the file</p> : null}
      <table>
        <tbody>
          {Object.entries(schema ?? {}).map(([k, p]) => {
            const v = written && k in written ? written[k] : (runtime?.[k] ?? p.default);
            const put = (x: unknown) => onSet({ ...(written ?? {}), [k]: x });
            const can = editable && written !== null;
            let w: React.ReactNode = <span className="ro">{fmt(v)}</span>;
            if (can) {
              if (p.type === "number" || p.type === "int") w = <NumberField value={Number(v)} min={p.min} max={p.max} step={p.step ?? (p.type === "int" ? 1 : 0.01)} int={p.type === "int"} onSet={put} />;
              else if (p.type === "boolean") w = <input type="checkbox" checked={!!v} onChange={(e) => put(e.target.checked)} />;
              else if (p.type === "color" && typeof v === "string") w = <ColorField value={v} onSet={put} />;
              else if (p.type === "select" && Array.isArray(p.options)) w = <Select value={String(v)} options={p.options.map(String)} onSet={put} />;
              else if (p.type === "texture") w = <FilePick value={typeof v === "string" ? v : ""} kind="image" onSet={(x) => put(x || null)} />;
              else if (isVector(v)) w = <VectorField value={v} onSet={put} />;
              else if (typeof v === "string") w = <TextField value={v} onSet={put} />;
            }
            return (
              <tr key={k} className={written && k in written ? "authored" : ""} data-param={k}>
                <th title={p.label ?? k}>{p.label ?? k}</th>
                <td>{w}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
