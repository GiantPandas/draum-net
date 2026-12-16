import { CircleCheck, CircleX, Columns2, FileCode, FileX, LoaderCircle, Save, SaveAll, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Empty, IconButton, MOD } from "../ui.tsx";
import { Icon } from "./icons.tsx";
import type { CodeProps } from "./index.tsx";
import { code, useCode, type Ask, type Doc } from "./store.ts";

/**
 * The Script tab: open files as tabs over one Monaco editor, Save / Save all, the banners of a change on disk
 * (conflict, deleted, merged), the diff view (disk vs mine) and the problems of the last save.
 */
export function Editor({ request }: CodeProps) {
  const s = useCode();
  const host = useRef<HTMLDivElement>(null);
  const diffHost = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const els = [host.current!, diffHost.current!];
    code.mount(els[0], els[1]);
    // typing in the editor stays in the editor: no window listener (the dev page's keys, a game shortcut) sees it
    const stop = (e: Event) => e.stopPropagation();
    for (const el of els) for (const t of ["keydown", "keyup", "keypress"]) el.addEventListener(t, stop);
    return () => {
      for (const el of els) for (const t of ["keydown", "keyup", "keypress"]) el.removeEventListener(t, stop);
    };
  }, []);

  useEffect(() => {
    if (request) void code.open(request.path, request.line);
  }, [request]);

  const d = s.activeDoc;
  const kindOf = (path: string) => s.files.find((f) => f.path === path)?.kind ?? "other";

  return (
    <div className="code-script">
      <div className="tabs">
        <div className="tablist" role="tablist">
          {s.docs.map((doc) => (
            <div
              key={doc.path}
              className={`tab${doc.path === s.active ? " on" : ""}${doc.dirty ? " dirty" : ""}`}
              data-path={doc.path}
              title={doc.path}
              role="tab"
              onClick={() => (code.activate(doc.path), code.focus())}
              onMouseDown={(e) => {
                if (e.button !== 1) return;
                e.preventDefault();
                void code.close(doc.path);
              }}
            >
              <Icon kind={kindOf(doc.path)} />
              <span className="nm">{doc.path.slice(doc.path.lastIndexOf("/") + 1)}</span>
              <span className="dot" title="Unsaved changes">
                ●
              </span>
              <button
                className="x"
                title="Close"
                aria-label="Close"
                onClick={(e) => {
                  e.stopPropagation();
                  void code.close(doc.path);
                }}
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
        <div className="tools">
          <button onClick={() => d && void code.save(d.path)} disabled={!d?.dirty} title={`Save (${MOD}S)`} data-action="save">
            <Save />
            Save
          </button>
          <IconButton icon={SaveAll} label="Save all" tip="Save every file" keys={`${MOD}Alt+S`} onClick={() => void code.saveAll()} disabled={!s.unsaved} data-action="save-all" />
        </div>
      </div>
      {d && <Banners doc={d} comparing={s.compare === d.path} />}
      <div className="editors">
        <div ref={host} className="monaco main" style={{ display: s.compare ? "none" : undefined }} />
        <div ref={diffHost} className="monaco diff" style={{ display: s.compare ? undefined : "none" }} />
        {!d && (
          <div className="empty">
            {s.error ? (
              <Empty icon={CircleX} title="The editor did not load">
                <span className="err">{s.error}</span>
              </Empty>
            ) : s.loading ? (
              <Empty icon={LoaderCircle} title="Loading the editor…" />
            ) : (
              <Empty icon={FileCode} title="No file open">
                Open a file from Files, or a file:line link in the console.
              </Empty>
            )}
          </div>
        )}
      </div>
      {d && s.error && (
        <div className="banner notice error">
          <CircleX />
          {s.error}
        </div>
      )}
      {d && d.problems.length > 0 && (
        <div className="problems">
          {d.problems.map((p, i) => (
            <div key={i} className={`p ${p.level}`} onClick={() => p.line && code.goto(p.line, p.column)}>
              {p.level} {p.line ? `${p.line}${p.column ? `:${p.column}` : ""}  ` : ""}
              {p.message}
            </div>
          ))}
        </div>
      )}
      {s.ask && createPortal(<Modal ask={s.ask} />, document.body)}
    </div>
  );
}

function Banners({ doc, comparing }: { doc: Doc; comparing: boolean }) {
  if (doc.conflict) {
    return (
      <div className="banner conflict">
        <TriangleAlert />
        <span className="msg">{comparing ? "Left: the file on disk. Right: yours, which you can edit here." : `${doc.path} changed on disk in lines you changed too.`}</span>
        <button onClick={() => (comparing ? code.endCompare() : code.startCompare(doc.path))} data-action="compare">
          <Columns2 size={13} />
          {comparing ? "Close compare" : "Compare"}
        </button>
        <button onClick={() => code.keepMine(doc.path)} data-action="keep-mine" title="Keep your version; saving writes it over the disk's">
          Keep mine
        </button>
        <button onClick={() => code.takeDisk(doc.path)} data-action="take-disk" title="Take the disk's version (undo brings yours back)">
          Take disk
        </button>
      </div>
    );
  }
  if (doc.deleted) {
    return (
      <div className="banner deleted">
        <FileX />
        <span className="msg">{doc.path} was deleted on disk.</span>
        <button onClick={() => code.keepMine(doc.path)} data-action="keep-mine" title="Keep this text; saving recreates the file">
          Keep mine
        </button>
        <button onClick={() => void code.close(doc.path, false)} data-action="close">
          Close
        </button>
      </div>
    );
  }
  if (doc.notice)
    return (
      <div className={`banner notice ${doc.notice.level}`}>
        {doc.notice.level === "error" ? <CircleX /> : <CircleCheck />}
        <span className="msg">{doc.notice.text}</span>
      </div>
    );
  return null;
}

/** A question with buttons (close a dirty file, delete to trash). Enter picks the first button, Escape cancels. */
function Modal({ ask }: { ask: Ask }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), [ask]);
  return (
    <div className="code-modal-back" onMouseDown={(e) => e.target === e.currentTarget && ask.resolve("cancel")}>
      <div
        className="code-modal"
        role="dialog"
        aria-label={ask.title}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") ask.resolve("cancel");
        }}
      >
        <h4>{ask.title}</h4>
        <p>{ask.text}</p>
        <div className="buttons">
          {ask.buttons.map((b, i) => (
            <button key={b.value} ref={i === 0 ? first : undefined} className={b.kind ?? ""} onClick={() => ask.resolve(b.value)} data-value={b.value}>
              {b.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
