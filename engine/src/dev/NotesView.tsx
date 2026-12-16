import { Check, CornerDownRight, Pin, RotateCcw, StickyNote } from "lucide-react";
import { useEffect, useState } from "react";
import type { Note, Recording } from "./api.ts";
import { Empty } from "./ui.tsx";

/** A rectangle drawn on the frame, in 0–1 coordinates of the game view (x/y top-left). */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A note being written: the moment it is pinned to, and what it points at. */
export interface Draft {
  node: string;
  point?: [number, number, number];
  /** A region dragged around on the frame; burned into the saved screenshot. */
  box?: Box;
  at: { t: number; tick: number };
  screenshot: string;
  recording: Recording;
  wasHeld: boolean;
}

export function NotesView({ notes, draft, onSave, onCancel, onStatus, onEditText }: { notes: Note[]; draft: Draft | null; onSave: (t: string) => void; onCancel: () => void; onStatus: (id: number, s: "open" | "done") => void; onEditText: (id: number, text: string) => void }) {
  const [text, setText] = useState("");
  const [all, setAll] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editText, setEditText] = useState("");
  useEffect(() => setText(""), [draft?.at.tick]);
  const list = (all ? notes : notes.filter((n) => n.status === "open")).slice().reverse();
  return (
    <div className="notes">
      {draft && (
        <div className="draft">
          <div className="draft-shot">
            <img src={draft.screenshot} alt="" />
            {draft.box && (
              <div
                className="draft-box"
                style={{ left: `${draft.box.x * 100}%`, top: `${draft.box.y * 100}%`, width: `${draft.box.w * 100}%`, height: `${draft.box.h * 100}%` }}
              />
            )}
          </div>
          <div className="sub">
            <Pin size={12} />
            on <b>{draft.node}</b> at {draft.at.t.toFixed(2)} s{draft.point ? ` · (${draft.point.map((x) => x.toFixed(1)).join(", ")})` : ""}
          </div>
          <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="What should change? The agent reads this with draum feedback, with the screenshot and a recording of the run up to here." />
          <div className="buttons">
            <button className="primary" disabled={!text.trim()} onClick={() => onSave(text)}>
              <Check />
              Save note
            </button>
            <button onClick={onCancel}>Cancel</button>
          </div>
        </div>
      )}
      <label className="all">
        <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> show closed notes
      </label>
      {list.length === 0 && (
        <Empty icon={StickyNote} title={`No ${all ? "" : "open "}notes`}>
          Note (in Play) pins one to a moment of the game for the agent.
        </Empty>
      )}
      {list.map((n) => (
        <div key={n.id} className={`note-card ${n.status}`}>
          <div className="head">
            <b>#{n.id}</b> <span className="node-path">{n.node}</span> {n.at ? <span className="dim">{n.at.t.toFixed(2)} s</span> : null}
            <button onClick={() => onStatus(n.id, n.status === "open" ? "done" : "open")}>
              {n.status === "open" ? <Check size={12} /> : <RotateCcw size={12} />}
              {n.status === "open" ? "Close" : "Reopen"}
            </button>
          </div>
          {editingId === n.id ? (
            <>
              <textarea autoFocus value={editText} onChange={(e) => setEditText(e.target.value)} className="note-edit" />
              <div className="buttons">
                <button className="primary" disabled={!editText.trim()} onClick={() => { onEditText(n.id, editText); setEditingId(null); }}>
                  <Check size={12} />
                  Save
                </button>
                <button onClick={() => setEditingId(null)}>Cancel</button>
              </div>
            </>
          ) : (
            <>
              <div className="text">{n.text}</div>
              <button className="note-edit-btn" onClick={() => { setEditingId(n.id); setEditText(n.text); }}>
                Edit
              </button>
            </>
          )}
          {n.screenshot && <img src={`/api/notes/${n.id}/screenshot`} alt="" loading="lazy" />}
          {n.reply && (
            <div className="reply">
              <CornerDownRight size={13} />
              <span>{n.reply}</span>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
