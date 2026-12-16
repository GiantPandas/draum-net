import { Axis3d, Boxes, FileCode, MousePointerClick, Package, Play } from "lucide-react";
import { useEffect, useState } from "react";
import { fmt, type GameApi, type Inspected } from "./api.ts";
import { NodeIcon } from "./nodeIcons.tsx";
import { ShaderSection } from "./ShaderParams.tsx";
import { Empty } from "./ui.tsx";

/** The Inspector tab in Play mode: the selected node's live state; script fields can be set. */
export function InspectorView({ data, instance, api }: { data: Inspected | null; instance: Record<string, unknown> | null; api: GameApi | null }) {
  if (!data)
    return (
      <Empty icon={MousePointerClick} title="Nothing selected">
        Pick a node in the tree, or Inspect and click a thing in the game.
      </Empty>
    );
  const d = data as Inspected & Record<string, unknown>;
  const fields = (d.fields ?? {}) as Record<string, unknown>;
  const editable = new Set(d.editable as string[]);
  const node = api?.engine.tree?.root.getObjectById(d.id) as unknown as { play?: (n: string) => void } | undefined;
  return (
    <div className="inspector">
      <h3>
        <NodeIcon type={String(d.type)} size={16} />
        {String(d.path)}
      </h3>
      <div className="sub">{d.script ? `${String(d.script)} · ${String(d.type)}` : String(d.type)}</div>
      <h4>
        <Axis3d />
        Node
      </h4>
      <table>
        <tbody>
          <Row k="position" v={d.position} />
          {"velocity" in d ? <Row k="velocity" v={d.velocity} /> : null}
          {"onFloor" in d ? <Row k="on floor" v={d.onFloor} /> : null}
          {"sleeping" in d ? <Row k="sleeping" v={d.sleeping} /> : null}
          <Row k="local rotation" v={(d.local as { rotation: unknown }).rotation} />
          <Row k="local scale" v={(d.local as { scale: unknown }).scale} />
          {(d.groups as string[]).length ? <Row k="groups" v={(d.groups as string[]).join(", ")} /> : null}
          {(d.signals as string[]).length ? <Row k="listening" v={(d.signals as string[]).join(", ")} /> : null}
          {"collision" in d ? <Row k="layer / mask" v={`${(d.collision as { layer: number }).layer} / ${(d.collision as { mask: number }).mask}`} /> : null}
          {"instances" in d ? <Row k="instances" v={`${d.active} active of ${d.instances}`} /> : null}
        </tbody>
      </table>
      {Object.keys(fields).length > 0 && (
        <>
          <h4>
            <FileCode className="script-icon" />
            Fields
          </h4>
          <table>
            <tbody>
              {Object.entries(fields).map(([k, v]) => (
                <tr key={k}>
                  <th title={k}>{k}</th>
                  <td>{editable.has(k) ? <FieldEdit value={v} onSet={(x) => api?.setField(d.id, k, x)} /> : fmt(v)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {api ? <ShaderSection api={api} id={d.id} /> : null}
      {"asset" in d && (
        <>
          <h4>
            <Package />
            Asset
          </h4>
          <table>
            <tbody>
              <Row k="file" v={d.asset} />
              {"status" in d ? <Row k="status" v={d.status} /> : null}
              {"playing" in d ? <Row k="playing" v={d.playing} /> : null}
              {d.params ? Object.entries(d.params as Record<string, unknown>).map(([k, v]) => <Row key={k} k={k} v={v} />) : null}
            </tbody>
          </table>
          {Array.isArray(d.clips) && d.clips.length > 0 && node?.play && (
            <div className="clips">
              {(d.clips as string[]).map((c) => (
                <button key={c} onClick={() => node.play!(c)} title={`Play the ${c} clip`}>
                  <Play size={12} />
                  {c}
                </button>
              ))}
            </div>
          )}
          {Array.isArray(d.problems) && (d.problems as string[]).map((p) => <div key={p} className="problem">{p}</div>)}
        </>
      )}
      {instance && (
        <>
          <h4>
            <Boxes />
            Instance {String(instance.index)}
          </h4>
          <table>
            <tbody>
              {Object.entries(instance).map(([k, v]) => (k === "index" ? null : <Row key={k} k={k} v={v} />))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

function Row({ k, v }: { k: string; v: unknown }) {
  return (
    <tr>
      <th title={k}>{k}</th>
      <td>{fmt(v)}</td>
    </tr>
  );
}

function FieldEdit({ value, onSet }: { value: unknown; onSet: (v: unknown) => void }) {
  const [text, setText] = useState(String(value));
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(typeof value === "number" ? String(Math.round(value * 1000) / 1000) : String(value));
  }, [value, editing]);
  if (typeof value === "boolean") return <input type="checkbox" checked={value} onChange={(e) => onSet(e.target.checked)} />;
  const commit = () => {
    setEditing(false);
    onSet(typeof value === "number" ? Number(text) : text);
  };
  return (
    <input
      className="field"
      value={text}
      onFocus={() => setEditing(true)}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
    />
  );
}
