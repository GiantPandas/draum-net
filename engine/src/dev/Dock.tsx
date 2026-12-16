import type { LucideIcon } from "lucide-react";

export interface DockTab<T extends string> {
  id: T;
  label: string;
  icon: LucideIcon;
  badge?: number;
}

/**
 * A dock with tabs. Every pane stays mounted and the ones not shown are hidden, so a tab keeps its state (and the
 * game page keeps running) while another is in front.
 */
export function Dock<T extends string>({ area, tabs, active, onTab, panes }: { area: string; tabs: DockTab<T>[]; active: T; onTab: (t: T) => void; panes: Record<T, React.ReactNode> }) {
  return (
    <section className={`dock ${area}`}>
      <nav>
        {tabs.map((t) => (
          <button key={t.id} className={t.id === active ? "on" : ""} onClick={() => onTab(t.id)} data-tab={t.id}>
            <t.icon size={14} />
            {t.label}
            {t.badge ? <span className="badge">{t.badge}</span> : null}
          </button>
        ))}
      </nav>
      <div className="panes">
        {tabs.map((t) => (
          <div key={t.id} className={`pane ${t.id}${t.id === active ? " shown" : ""}`}>
            {panes[t.id]}
          </div>
        ))}
      </div>
    </section>
  );
}
