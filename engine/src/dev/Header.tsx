import { Clapperboard, Crosshair, Gauge, Mountain, Orbit, Pause, PencilRuler, Pin, Play, RefreshCcwDot, RefreshCw, RotateCcw, Shapes, StepForward } from "lucide-react";
import type { ReactNode } from "react";
import type { Status } from "./api.ts";
import { IconButton } from "./ui.tsx";

export type StudioMode = "play" | "edit";
export type OnChange = "replay" | "restart";

const SPEEDS = [0.1, 0.25, 0.5, 1, 2];

export interface PlayActions {
  togglePause(): void;
  step(): void;
  stepTenth(): void;
  setSpeed(s: number): void;
  restart(): void;
  startScene(path: string): void;
  reload(): void;
  toggleInspect(): void;
  toggleDebug(): void;
  toggleFree(): void;
  startNote(): void;
}

export function Header(props: {
  name: string;
  mode: StudioMode;
  setMode: (m: StudioMode) => void;
  ready: boolean;
  status: Status | null;
  scene: string;
  scenes: string[];
  inspecting: boolean;
  noting: boolean;
  actions: PlayActions;
  editTools: ReactNode;
  onChange: OnChange;
  setOnChange: (c: OnChange) => void;
}) {
  const { name, mode, setMode, ready, status, scene, scenes, inspecting, noting, actions: act } = props;
  const held = status?.hold ?? false;
  return (
    <header>
      <strong className="logo">
        <Mountain size={18} strokeWidth={2} />
        draum
      </strong>
      <span className="name" title={name}>
        {name}
      </span>
      <div className="group switch seg" role="tablist" title="Play the game, or edit its scenes">
        <button className={mode === "play" ? "on" : ""} onClick={() => setMode("play")} data-mode="play">
          <Play />
          Play
        </button>
        <button className={mode === "edit" ? "on" : ""} onClick={() => setMode("edit")} data-mode="edit">
          <PencilRuler />
          Edit
        </button>
      </div>
      <span className="sep" />
      {mode === "play" ? (
        <>
          <div className="group seg" role="group" aria-label="Time">
            <IconButton icon={held ? Play : Pause} label={held ? "Resume" : "Pause"} className={held ? "resume" : ""} onClick={act.togglePause} disabled={!ready} tip={`${held ? "Resume" : "Pause"} the game (the game's own pause is separate)`} />
            <IconButton icon={StepForward} label="Step" onClick={act.step} disabled={!ready || !held} tip="Step one tick" />
            <button className="tenth" onClick={act.stepTenth} disabled={!ready || !held} title="Step a tenth of a second">
              +0.1 s
            </button>
          </div>
          <label className="picker" title="Game speed">
            <Gauge />
            <select value={status?.speed ?? 1} onChange={(e) => act.setSpeed(Number(e.target.value))} disabled={!ready} aria-label="Game speed">
              {SPEEDS.map((s) => (
                <option key={s} value={s}>
                  {s}×
                </option>
              ))}
            </select>
          </label>
          <span className="sep" />
          <div className="group seg" role="group" aria-label="Run">
            <IconButton icon={RotateCcw} label="Restart" onClick={act.restart} disabled={!ready} tip="Restart the game" />
            <IconButton icon={RefreshCw} label="Reload" onClick={act.reload} tip="Reload: load the code again and replay to this moment" />
          </div>
          <label className="picker" title="Start a scene">
            <Clapperboard />
            <select value={scene} onChange={(e) => act.startScene(e.target.value)} disabled={!ready} aria-label="Start a scene">
              {scenes.map((sc) => (
                <option key={sc} value={sc}>
                  {sc.replace(/^scenes\//, "").replace(/\.scene\.m?js$/, "")}
                </option>
              ))}
            </select>
          </label>
          <span className="sep" />
          <div className="group seg" role="group" aria-label="View">
            <IconButton icon={Crosshair} label="Inspect" className={inspecting ? "on" : ""} onClick={act.toggleInspect} disabled={!ready} tip="Inspect: click a thing in the game to inspect it (Esc cancels)" />
            <IconButton icon={Shapes} label="Physics" className={status?.debug ? "on" : ""} onClick={act.toggleDebug} disabled={!ready} tip="Physics: draw the physics shapes" />
            <IconButton icon={Orbit} label="Free camera" className={status?.free ? "on" : ""} onClick={act.toggleFree} disabled={!ready} tip="Free camera: orbit freely with the mouse (the game's camera is unchanged)" />
          </div>
          <button className="note" onClick={act.startNote} disabled={!ready || noting} title="Pin a note for the agent to this moment">
            <Pin />
            Note
          </button>
        </>
      ) : (
        props.editTools
      )}
      <label className="onchange" title="What a code change does">
        <RefreshCcwDot />
        on change
        <select value={props.onChange} onChange={(e) => props.setOnChange(e.target.value as OnChange)}>
          <option value="replay">replay to here</option>
          <option value="restart">start over</option>
        </select>
      </label>
    </header>
  );
}
