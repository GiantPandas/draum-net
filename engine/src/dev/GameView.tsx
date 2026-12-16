import { Crosshair, Flag, Pin, TriangleAlert } from "lucide-react";
import { fmt, type Status } from "./api.ts";
import { LinkText, type OpenSource } from "./links.tsx";

/** A game page. The live one is shown; a page still loading sits hidden on top of it until it is ready. */
export interface Frame {
  key: number;
  live: boolean;
  /** Boots without starting: the dev page replays a recording into it. */
  held?: boolean;
}

export type Pick = "none" | "inspect" | "note";

export function GameView(props: {
  frames: Frame[];
  onFrameLoad: (key: number, el: HTMLIFrameElement) => void;
  pick: Pick;
  hint: string;
  onOverlayClick: (e: React.MouseEvent) => void;
  /** Note mode: dragging a rectangle around a region of the frame. */
  onBoxDown?: (e: React.PointerEvent) => void;
  onBoxMove?: (e: React.PointerEvent) => void;
  onBoxUp?: (e: React.PointerEvent) => void;
  /** The box being drawn / drawn, in viewport pixels, for the live preview. */
  boxPreview?: { left: number; top: number; width: number; height: number } | null;
  loadError: string | null;
  ended: Status["ended"] | null;
  files: ReadonlySet<string>;
  openSource: OpenSource;
}) {
  const { pick, loadError, ended } = props;
  const noting = pick === "note";
  const box = props.boxPreview;
  return (
    <div className="game">
      {props.frames.map((f) => (
        <iframe key={f.key} className={f.live ? "live" : "loading"} src={`/play.html?mode=dev&r=${f.key}${f.held ? "&held=1" : ""}`} onLoad={(e) => props.onFrameLoad(f.key, e.currentTarget)} title="game" />
      ))}
      {pick !== "none" && (
        <div
          className={`overlay ${pick}`}
          onClick={props.onOverlayClick}
          onPointerDown={
            noting
              ? (e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  props.onBoxDown?.(e);
                }
              : undefined
          }
          onPointerMove={noting ? props.onBoxMove : undefined}
          onPointerUp={noting ? props.onBoxUp : undefined}
        >
          <span className="hint">
            {pick === "inspect" ? <Crosshair size={14} /> : <Pin size={14} />}
            {props.hint}
          </span>
          {noting && box && (box.width > 0 || box.height > 0) && (
            <div className="note-box" style={{ left: box.left, top: box.top, width: box.width, height: box.height }} />
          )}
        </div>
      )}
      {loadError && (
        <pre className="load-error">
          <TriangleAlert size={16} />
          The game did not load.{"\n\n"}
          <LinkText text={loadError} files={props.files} openSource={props.openSource} />
        </pre>
      )}
      {ended && (
        <div className="ended">
          <Flag size={14} />
          quit: {fmt(ended.result)} at {ended.time.toFixed(2)} s · Restart to play again
        </div>
      )}
    </div>
  );
}
