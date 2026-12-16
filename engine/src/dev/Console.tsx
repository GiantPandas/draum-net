import { Box, CircleX, Clapperboard, Clock, Cpu, Hash, Keyboard, Layers, MessageSquareText, Network, Power, Radio, Search, Triangle, TriangleAlert, Volume2, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { GameApi, Status } from "./api.ts";
import { LinkText, type OpenSource } from "./links.tsx";

export type Problem = ReturnType<GameApi["info"]>["problems"][number];

const KINDS = ["print", "warn", "error", "signal", "sound", "scene", "quit"] as const;
const KIND_ICONS: Record<(typeof KINDS)[number], LucideIcon> = { print: MessageSquareText, warn: TriangleAlert, error: CircleX, signal: Radio, sound: Volume2, scene: Clapperboard, quit: Power };

function Chip({ icon: Icon, title, className, children }: { icon: LucideIcon; title: string; className?: string; children: React.ReactNode }) {
  return (
    <span className={`chip${className ? ` ${className}` : ""}`} title={title}>
      <Icon size={12} />
      {children}
    </span>
  );
}

export function StatusBar({ status }: { status: Status | null }) {
  if (!status)
    return (
      <div className="statusbar">
        <span className="chip">loading…</span>
      </div>
    );
  return (
    <div className="statusbar">
      <Chip icon={Clock} title="Game time">
        {status.time.toFixed(2)} s
      </Chip>
      <Chip icon={Hash} title="Tick">
        tick {status.tick}
      </Chip>
      {status.perf && (
        <>
          <Chip icon={Cpu} title="Average time per tick">
            {status.perf.avgTickMs.toFixed(2)} ms/tick
          </Chip>
          <Chip icon={Network} title="Nodes in the tree">
            {status.perf.nodes} nodes
          </Chip>
          <Chip icon={Box} title="Physics bodies">
            {status.perf.bodies} bodies
          </Chip>
        </>
      )}
      <Chip icon={Layers} title="Draw calls in the last frame">
        {status.render.drawCalls} draws
      </Chip>
      <Chip icon={Triangle} title="Triangles in the last frame">
        {Math.round(status.render.triangles / 1000)}k tris
      </Chip>
      {Object.keys(status.held).length > 0 && (
        <Chip icon={Keyboard} title="Actions held now" className="held">
          held: {Object.keys(status.held).join(", ")}
        </Chip>
      )}
      {status.errors.length > 0 && (
        <Chip icon={CircleX} title="Errors in this run (in the console)" className="err">
          {status.errors.length} error{status.errors.length > 1 ? "s" : ""}
        </Chip>
      )}
    </div>
  );
}

/** The game's load problems, errors and events, and the dev page's own lines. A game `file:line` opens in the Script tab. */
export function Console({ status, problems, log, files, openSource }: { status: Status | null; problems: Problem[]; log: string[]; files: ReadonlySet<string>; openSource: OpenSource }) {
  const [kinds, setKinds] = useState<Set<string>>(new Set(["print", "warn", "error", "scene", "quit"]));
  const [filter, setFilter] = useState("");
  const events = useMemo(() => {
    const list = status?.events ?? [];
    const f = filter.toLowerCase();
    return list.filter((e) => kinds.has(e.kind) && (!f || `${e.node ?? ""} ${e.name ?? ""} ${e.text ?? ""}`.toLowerCase().includes(f)));
  }, [status, kinds, filter]);

  // the console follows new lines unless it was scrolled up
  const linesRef = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  useEffect(() => {
    const el = linesRef.current;
    if (el && stuck.current) el.scrollTop = el.scrollHeight;
  }, [events, log, status?.errors.length]);

  const link = (text: string) => <LinkText text={text} files={files} openSource={openSource} />;
  return (
    <div className="console">
      <div className="filters">
        {KINDS.map((k) => {
          const Icon = KIND_ICONS[k];
          return (
            <label key={k} className={`kind k-${k}${kinds.has(k) ? " on" : ""}`} title={`Show ${k} lines`}>
              <input type="checkbox" checked={kinds.has(k)} onChange={(e) => setKinds((s) => (e.target.checked ? new Set([...s, k]) : new Set([...s].filter((x) => x !== k))))} />
              <Icon size={12} />
              {k}
            </label>
          );
        })}
        <label className="search-box">
          <Search size={13} />
          <input className="search" placeholder="filter" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter the console" />
        </label>
      </div>
      <div className="lines" ref={linesRef} onScroll={(e) => (stuck.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 30)}>
        {problems.map((p, i) => (
          <div key={`p${i}`} className={`line ${p.level === "error" ? "error" : "warn"}`}>
            <span className="t">load</span> {p.at && !p.message.startsWith(p.at) ? <b>{link(p.at)}</b> : null} {link(p.message)}
          </div>
        ))}
        {status?.errors.map((e, i) => (
          <div key={`e${i}`} className="line error">
            <span className="t">{e.t.toFixed(2)}</span> {e.at ? <b>{link(e.at)}</b> : null} {link(e.message)} {e.node ? `(${e.node}${e.during ? `, in ${e.during}` : ""})` : ""} {e.count > 1 ? `×${e.count}` : ""}
          </div>
        ))}
        {events
          .filter((e) => e.kind !== "error")
          .slice(-80)
          .map((e, i) => (
            <div key={i} className={`line ${e.kind}`}>
              <span className="t">{e.t.toFixed(2)}</span> <span className="k">{e.kind}</span> {e.node ? <b>{e.node}</b> : null} {e.name ?? ""} {link(e.text ?? "")}
            </div>
          ))}
        {log.map((l, i) => (
          <div key={`l${i}`} className="line dev">
            {link(l)}
          </div>
        ))}
      </div>
    </div>
  );
}
