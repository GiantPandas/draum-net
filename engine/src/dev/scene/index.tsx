import { Box, CircleX, Clapperboard, Globe, Info, LoaderCircle, Magnet, MousePointer2, Move3d, Redo2, Rotate3d, Scale3d, TriangleAlert, Undo2, X, type LucideIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import type { GameApi, TreeEntry } from "../api.ts";
import type { OpenSource } from "../links.tsx";
import { IconButton, MOD } from "../ui.tsx";
import { AddNodeDialog } from "./addnode.tsx";
import { authored } from "./model.ts";
import "./scene.css";
import { sceneStore, useSceneState, type Tool } from "./store.ts";

export { EditInspector } from "./inspector.tsx";
export { EditTree } from "./tree.tsx";

export interface EditProps {
  /** The live game page's API; null while a page loads or when it failed to load. */
  api: GameApi | null;
  ready: boolean;
  /** The scene file being edited. */
  scene: string | null;
  scenes: string[];
  onScene: (path: string) => void;
  /** The selected runtime node id (shared with the Scene tree). */
  selected: number | null;
  onSelect: (id: number | null) => void;
  openSource: OpenSource;
  /** The live page's node tree (polled by the studio). */
  tree?: TreeEntry | null;
}

/** Edit mode on a page (App calls it when Edit starts, after every reload, and when the edited scene changes). */
export const setupEditPage = (api: GameApi, scene: string) => sceneStore.setup(api, scene);
/** Before a page reload: keeps the editor camera for the next page. */
export const captureEditPage = (api: GameApi) => sceneStore.capture(api);
/** Back to Play mode: the editor off and the game running again (with no page, on the page that loads next). */
export const leaveEditPage = (api: GameApi | null) => sceneStore.leave(api);
/** A page loaded in Play mode: it runs the game when Play was chosen while it loaded. */
export const resumePlayPage = (api: GameApi) => sceneStore.resume(api);

const TOOLS: { tool: Tool; label: string; key: string; icon: LucideIcon }[] = [
  { tool: "select", label: "Select", key: "Q", icon: MousePointer2 },
  { tool: "move", label: "Move", key: "W", icon: Move3d },
  { tool: "rotate", label: "Rotate", key: "E", icon: Rotate3d },
  { tool: "scale", label: "Scale", key: "R", icon: Scale3d },
];

/** A text field, list or editable element has the keys (in the studio or the game page: no instanceof across frames). */
const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  const tag = el.tagName;
  return tag === "TEXTAREA" || tag === "SELECT" || (tag === "INPUT" && !["checkbox", "radio", "button"].includes((el as HTMLInputElement).type)) || el.isContentEditable;
};

type Zone = "view" | "tree" | "tools" | "inspector";

/**
 * Where the studio's keys are, for the edit shortcuts: the game view (its page has the keys), the Scene tree, the
 * header's edit tools, the Inspector, or somewhere else (another tab, the Files panel, the Script tab), where they do
 * nothing.
 */
function zoneOf(target: EventTarget | null): Zone | null {
  const el = target instanceof Element ? target : null;
  if (el?.closest(".tree.edit")) return "tree";
  if (el?.closest(".edit-tools")) return "tools";
  if (el?.closest(".edit-inspector")) return "inspector";
  return null;
}

const round = (v: number) => Number(v.toFixed(4));

/** The header's tools in Edit mode: tool, space, snap, undo, redo and the scene being edited. */
export function EditTools(props: EditProps) {
  const { api, ready, scene, scenes } = props;
  const st = useSceneState();
  sceneStore.onSelect = props.onSelect;
  if (api && ready) sceneStore.api = api;
  const propsRef = useRef(props);
  propsRef.current = props;

  // the scene file of the edited scene
  useEffect(() => {
    if (scene && sceneStore.get().doc?.path !== scene) void sceneStore.refresh(scene);
  }, [scene]);

  // the page's editor events: a gizmo release writes the transform; a click in the view selects
  useEffect(() => {
    const ed = api?.editor;
    if (!api || !ready || !ed) return;
    return ed.on((ev) => {
      if (ev.type === "pick") return sceneStore.select(sceneStore.pickTarget(api, ev.id));
      if (ev.type !== "commit") return;
      const m = sceneStore.mapping(api).get(ev.id);
      const doc = sceneStore.get().doc;
      if (!m?.editable || !m.call || !doc) return;
      const call = doc.outline.calls[m.call];
      const ops: { op: "set"; id: string; key: string; value: unknown }[] = [];
      const values: Record<string, unknown> = {};
      for (const key of ["position", "rotation", "scale"] as const) {
        const after = ev.after[key].map(round);
        if (after.every((v, i) => v === round(ev.before[key][i]))) continue;
        const uniform = key === "scale" && typeof authored(call, "scale")?.value === "number" && after.every((v) => v === after[0]);
        ops.push({ op: "set", id: m.call, key, value: uniform ? after[0] : after });
        values[key] = after;
      }
      if (!ops.length) return;
      const name = (api.inspect(ev.id) as { path?: string } | null)?.path?.split("/").at(-1) ?? "node";
      const verb = ops.length > 1 ? "transform" : ops[0].key === "position" ? "move" : ops[0].key === "rotation" ? "rotate" : "scale";
      void sceneStore.edit(ops, { label: `${verb} ${name}`, written: { call: m.call, values } });
    });
  }, [api, ready]);

  // keys, like Godot's: Ctrl+Z / Ctrl+Shift+Z where the editor is (the view, the tree, the header's tools, the
  // Inspector); Q W E R also in the header's tools; Delete, Ctrl+D and F only in the view and the tree. Elsewhere (the
  // Files panel, the Script tab, a tab button) the keys are those panels' own.
  useEffect(() => {
    const onKey = (e: KeyboardEvent, zone: Zone | null) => {
      if (!zone || typing(e.target) || e.altKey) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const p = propsRef.current;
      const undoKey = mod && (k === "z" || k === "y");
      const toolKey = !mod && TOOLS.some((t) => t.key.toLowerCase() === k);
      if ((zone === "inspector" && !undoKey) || (zone === "tools" && !undoKey && !toolKey)) return;
      if (mod && k === "z") {
        e.preventDefault();
        void (e.shiftKey ? sceneStore.redo() : sceneStore.undo());
      } else if (mod && k === "y") {
        e.preventDefault();
        void sceneStore.redo();
      } else if (mod && k === "d") {
        e.preventDefault();
        if (sceneStore.get().selectedCall) void sceneStore.edit([{ op: "duplicate", id: sceneStore.get().selectedCall! }], { label: "duplicate", select: "result" });
      } else if (mod) return;
      else if ((k === "delete" || k === "backspace") && sceneStore.get().selectedCall) {
        const call = sceneStore.get().doc?.outline.calls[sceneStore.get().selectedCall!];
        if (call?.parent) void sceneStore.edit([{ op: "remove", id: call.id }], { label: "delete", select: "none" });
      } else if (k === "f" && p.selected !== null) p.api?.editor?.focus(p.selected);
      else {
        const t = TOOLS.find((x) => x.key.toLowerCase() === k);
        if (t) sceneStore.setTool(t.tool);
      }
    };
    const inStudio = (e: KeyboardEvent) => onKey(e, zoneOf(e.target));
    const inView = (e: KeyboardEvent) => onKey(e, "view");
    window.addEventListener("keydown", inStudio);
    const w = api?.engine.stage.ownerDocument.defaultView;
    w?.addEventListener("keydown", inView, true);
    return () => {
      window.removeEventListener("keydown", inStudio);
      w?.removeEventListener("keydown", inView, true);
    };
  }, [api]);

  const undo = st.undo.at(-1);
  const redo = st.redo.at(-1);
  return (
    <div className="group edit-tools">
      <div className="group tools seg" role="radiogroup" title="Tools (Q W E R)">
        {TOOLS.map((t) => (
          <IconButton key={t.tool} icon={t.icon} label={t.label} keys={t.key} className={st.tool === t.tool ? "on" : ""} onClick={() => sceneStore.setTool(t.tool)} data-tool={t.tool} aria-pressed={st.tool === t.tool} />
        ))}
      </div>
      <button className="space" onClick={() => sceneStore.setSpace(st.space === "local" ? "world" : "local")} data-space={st.space} title="The gizmo's axes: the node's own (Local) or the world's (World)">
        {st.space === "local" ? <Box /> : <Globe />}
        {st.space === "local" ? "Local" : "World"}
      </button>
      <div className="group snap seg" title="Snap the gizmo to steps">
        <IconButton icon={Magnet} label="Snap" tip="Snap the gizmo to steps" className={st.snap.on ? "on" : ""} onClick={() => sceneStore.setSnap({ on: !st.snap.on })} data-snap={st.snap.on ? "on" : "off"} aria-pressed={st.snap.on} />
        <SnapInput value={st.snap.move} unit="m" onSet={(move) => sceneStore.setSnap({ move })} title="Move step (metres)" />
        <SnapInput value={st.snap.rotate} unit="°" onSet={(rotate) => sceneStore.setSnap({ rotate })} title="Rotate step (degrees)" />
        <SnapInput value={st.snap.scale} unit="×" onSet={(scale) => sceneStore.setSnap({ scale })} title="Scale step" />
      </div>
      <div className="group seg" role="group" aria-label="History">
        <IconButton icon={Undo2} label="Undo" onClick={() => void sceneStore.undo()} disabled={!undo || st.busy} tip={undo ? `Undo ${undo.label}` : "Nothing to undo"} keys={undo ? `${MOD}Z` : undefined} data-action="undo" />
        <IconButton icon={Redo2} label="Redo" onClick={() => void sceneStore.redo()} disabled={!redo || st.busy} tip={redo ? `Redo ${redo.label}` : "Nothing to redo"} keys={redo ? `${MOD}Shift+Z` : undefined} data-action="redo" />
      </div>
      <label className="picker" title="The scene being edited">
        <Clapperboard />
        <select className="edit-scene" value={scene ?? ""} onChange={(e) => props.onScene(e.target.value)} aria-label="The scene being edited">
          {scene && !scenes.includes(scene) ? <option value={scene}>{scene}</option> : null}
          {scenes.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      {st.busy ? (
        <span className="busy">
          <LoaderCircle className="spin" />
          <span className="dim">writing…</span>
        </span>
      ) : null}
      {st.notice ? (
        <span className={`scene-notice ${st.notice.level}`} onClick={() => sceneStore.dismiss()} title="Dismiss">
          {st.notice.level === "error" ? <CircleX /> : st.notice.level === "warn" ? <TriangleAlert /> : <Info />}
          <span className="text">{st.notice.text}</span>
          <X size={12} />
        </span>
      ) : null}
      {st.dialog && (api ?? sceneStore.api) ? <AddNodeDialog api={(api ?? sceneStore.api)!} scenes={scenes} dialog={st.dialog} /> : null}
    </div>
  );
}

function SnapInput({ value, unit, onSet, title }: { value: number; unit: string; onSet: (v: number) => void; title: string }) {
  return (
    <label className="snap-value" title={title}>
      <input
        type="number"
        min={0}
        step="any"
        defaultValue={value}
        onBlur={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v) && v > 0) onSet(v);
          else e.target.value = String(value);
        }}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
      {unit}
    </label>
  );
}
