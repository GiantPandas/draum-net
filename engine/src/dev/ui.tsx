import { ChevronRight, type LucideIcon } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

/** The modifier of the studio's shortcuts as the keyboard shows it (the keys take Ctrl or Cmd either way). */
export const MOD = navigator.userAgent.includes("Mac") ? "⌘" : "Ctrl+";

/**
 * A button that shows only an icon. Its name (aria-label) is `label`; its tooltip is `tip` (else the label) with the
 * shortcut, when it has one.
 */
export function IconButton({ icon: Icon, label, tip, keys, className, ...rest }: { icon: LucideIcon; label: string; tip?: string; keys?: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...rest} className={`icon${className ? ` ${className}` : ""}`} aria-label={label} title={`${tip ?? label}${keys ? ` (${keys})` : ""}`}>
      <Icon />
    </button>
  );
}

/**
 * A tree row's toggle: a chevron that turns when the row is open. The state is also its text (▸ closed, ▾ open), which
 * is what scripts reading the tree look at. No `open`: a row with nothing to open (the space stays, for alignment).
 */
export function Twisty({ open, onToggle }: { open?: boolean; onToggle?: () => void }) {
  if (open === undefined) return <span className="twisty" />;
  return (
    <span
      className={`twisty${open ? " open" : ""}`}
      aria-hidden="true"
      onClick={
        onToggle &&
        ((e) => {
          e.stopPropagation();
          onToggle();
        })
      }
    >
      <ChevronRight size={12} strokeWidth={2.25} />
      <span className="glyph">{open ? "▾" : "▸"}</span>
    </span>
  );
}

/** What an empty panel shows: an icon, what is (not) there, and one line of help. */
export function Empty({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <Icon size={22} strokeWidth={1.5} />
      <p className="title">{title}</p>
      {children ? <p className="help">{children}</p> : null}
    </div>
  );
}
