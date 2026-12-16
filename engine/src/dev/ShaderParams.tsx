import { Sparkles } from "lucide-react";
import type { ShaderParamSpec, ShaderParamValue } from "../engine/shader-format.ts";
import type { GameApi } from "./api.ts";
import { ColorField, FilePick, NumberField, Select, TextField, VectorField } from "./scene/inspector.tsx";
import "./shader-params.css";

/** The widget for one shader param, from its spec. `onLive` gets a number or vector while its handle is dragged. */
export function ShaderParamWidget({ spec, value, onSet, onLive }: { spec: ShaderParamSpec; value: ShaderParamValue; onSet: (v: ShaderParamValue) => void; onLive?: (v: ShaderParamValue) => void }) {
  switch (spec.type) {
    case "number":
    case "int":
      return <NumberField value={Number(value)} min={spec.min} max={spec.max} step={spec.step ?? (spec.type === "int" ? 1 : 0.01)} int={spec.type === "int"} onSet={onSet} onLive={onLive} />;
    case "vec2":
    case "vec3":
    case "vec4":
      return <VectorField value={value as number[]} onSet={onSet} onLive={onLive} />;
    case "boolean":
      return <input type="checkbox" checked={!!value} onChange={(e) => onSet(e.target.checked)} />;
    case "color":
      return <ColorField value={String(value)} onSet={onSet} />;
    case "select":
      return <Select value={String(value)} options={spec.options} onSet={onSet} />;
    case "string":
      return <TextField value={String(value)} onSet={onSet} />;
    case "texture":
      // the empty choice is no texture
      return <FilePick value={typeof value === "string" ? value : ""} kind="image" onSet={(v) => onSet(v || null)} />;
  }
}

/**
 * The Play inspector's section for a node drawn with a shader (MeshInstance3D, ScreenEffect): the file, its status and
 * problems, and its params as widgets that set the node's params in this run (Edit mode writes them to the scene).
 */
export function ShaderSection({ api, id }: { api: GameApi; id: number }) {
  const node = api.engine.tree?.root.getObjectById(id) as unknown as { shader?: string | null; params?: Record<string, unknown> } | undefined;
  if (!node?.shader) return null;
  const use = api.engine.shaders.describe(node.shader, node.params ?? {});
  if (!use) return null;
  const own = node.params ?? {};
  const set = (k: string) => (v: ShaderParamValue) => api.setShaderParams(id, { ...own, [k]: v });
  return (
    <div className="shader-params">
      <h4>
        <Sparkles />
        Shader
      </h4>
      <table>
        <tbody>
          <tr>
            <th>file</th>
            <td>{use.path}</td>
          </tr>
          <tr>
            <th>status</th>
            <td>{use.status}</td>
          </tr>
          {Object.entries(use.specs).map(([k, spec]) => (
            <tr key={k} data-param={k} className={k in own ? "authored" : ""} title={k in own ? "set on the node" : use.fromFile.includes(k) ? "from params.json" : "the default"}>
              <th title={k}>{spec.label ?? k}</th>
              <td>
                <ShaderParamWidget spec={spec} value={use.values[k]} onSet={set(k)} onLive={set(k)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {use.problems.map((p) => (
        <div key={p.message} className="problem">
          {p.level}: {p.line ? `${use.path}:${p.line}: ` : ""}
          {p.message}
        </div>
      ))}
      <p className="dim pad">Changes here last for this run; Edit mode writes params to the scene.</p>
    </div>
  );
}
