import { AppWindow, AudioLines, Clapperboard, File, FileCode, FileText, FlaskConical, Folder, FolderOpen, Gamepad2, Image, Package, SlidersHorizontal, Sparkles, StickyNote, type LucideIcon } from "lucide-react";
import type { FileKind } from "./store.ts";

/** The icons of the explorer, the editor's tabs and the New menu, one per file kind (colour from the kind, code.css). */
const FILE_ICONS: Record<FileKind | "folder" | "folderOpen", LucideIcon> = {
  folder: Folder,
  folderOpen: FolderOpen,
  game: Gamepad2,
  scene: Clapperboard,
  script: FileCode,
  asset: Package,
  params: SlidersHorizontal,
  shader: Sparkles,
  playtest: FlaskConical,
  ui: AppWindow,
  notes: StickyNote,
  doc: FileText,
  image: Image,
  audio: AudioLines,
  other: File,
};

export function Icon({ kind }: { kind: FileKind | "folder" | "folderOpen" }) {
  const I = FILE_ICONS[kind];
  return <I size={15} className={`icon k-${kind}`} />;
}
