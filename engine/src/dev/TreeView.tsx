import { ListTree } from "lucide-react";
import { useState } from "react";
import type { RawRow, StudioEntry } from "../engine/report.ts";
import type { StudioMode } from "./Header.tsx";
import { NodeIcon, ScriptBadge } from "./nodeIcons.tsx";
import { Empty, Twisty } from "./ui.tsx";

/** The Scene tab: the running game's node tree, with the three.js objects scripts added as greyed rows. */
export function SceneTree({ tree, selected, onSelect, mode }: { tree: StudioEntry | null; selected: number | null; onSelect: (id: number) => void; mode: StudioMode }) {
  if (!tree)
    return (
      <Empty icon={ListTree} title="No node tree">
        The nodes show here once the game page has loaded.
      </Empty>
    );
  return (
    <div className={`tree ${mode}`}>
      <TreeView entry={tree} selected={selected} onSelect={onSelect} depth={0} />
      {tree.outside ? <Outside rows={tree.outside} more={tree.outsideMore} /> : null}
    </div>
  );
}

const depthStyle = (depth: number) => ({ "--depth": depth }) as React.CSSProperties;
const moreRaw = (n: number) => `… ${n} more raw object${n > 1 ? "s" : ""}`;

/** "+3 raw" on a collapsed row. */
function RawCount({ n }: { n: number }) {
  return <span style={{ flex: "none", color: "var(--dim)", fontSize: 11 }}>+{n} raw</span>;
}

function TreeView({ entry, selected, onSelect, depth }: { entry: StudioEntry; selected: number | null; onSelect: (id: number) => void; depth: number }) {
  const [open, setOpen] = useState(depth < 2);
  const kids = entry.children ?? [];
  const raw = entry.raw ?? [];
  const rawCount = raw.length + (entry.rawMore ?? 0);
  return (
    <div className="node">
      <div className={`row ${selected === entry.id ? "sel" : ""}`} style={depthStyle(depth)} onClick={() => onSelect(entry.id)}>
        <Twisty open={kids.length || raw.length ? open : undefined} onToggle={() => setOpen(!open)} />
        <NodeIcon type={entry.type} />
        <span className="nm">{entry.name}</span>
        {entry.script ? <ScriptBadge name={entry.script} /> : null}
        <span className="ty">{entry.script ? `${entry.script}` : entry.type}</span>
        {entry.status && entry.status !== "ok" ? <span className={`st ${entry.status}`}>{entry.status}</span> : null}
        {!open && rawCount ? <RawCount n={rawCount} /> : null}
      </div>
      {open && kids.map((k) => <TreeView key={k.id} entry={k} selected={selected} onSelect={onSelect} depth={depth + 1} />)}
      {open && raw.map((r) => <RawLine key={r.id} row={r} depth={depth + 1} />)}
      {open && entry.rawMore ? <MoreLine text={moreRaw(entry.rawMore)} depth={depth + 1} /> : null}
      {open && entry.more ? <MoreLine text={`… ${entry.more} more`} depth={depth + 1} /> : null}
    </div>
  );
}

/** A three.js object a script added: greyed, and not selectable (the inspector shows nodes). */
function RawLine({ row, depth }: { row: RawRow; depth: number }) {
  return (
    <div className="row more" style={depthStyle(depth)} title="a three.js object a script added, not a node: read-only">
      <span className="twisty" />
      <span className="nm">{row.name || row.type}</span>
      <span className="ty">{row.type} (raw)</span>
    </div>
  );
}

function MoreLine({ text, depth }: { text: string; depth: number }) {
  return (
    <div className="row more" style={depthStyle(depth)}>
      <span className="twisty" />
      {text}
    </div>
  );
}

/** The objects added to tree.scene itself, outside every node. */
function Outside({ rows, more }: { rows: RawRow[]; more?: number }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="node">
      <div className="row more" style={depthStyle(0)} onClick={() => setOpen(!open)}>
        <Twisty open={open} onToggle={() => setOpen(!open)} />
        <span className="nm">tree.scene (outside nodes)</span>
        <span className="ty">objects added to tree.scene, not to a node</span>
        {!open ? <RawCount n={rows.length + (more ?? 0)} /> : null}
      </div>
      {open && rows.map((r) => <RawLine key={r.id} row={r} depth={1} />)}
      {open && more ? <MoreLine text={moreRaw(more)} depth={1} /> : null}
    </div>
  );
}
