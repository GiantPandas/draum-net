import type { OpenSource } from "../links.tsx";
import "./code.css";
import { Explorer } from "./files.tsx";
import { Editor } from "./script.tsx";

export { useUnsaved } from "./store.ts";

/** Asks the Script tab to open a file (at a line). `nonce` changes on every request, so asking twice opens twice. */
export interface OpenRequest {
  path: string;
  line?: number;
  nonce: number;
}

export interface CodeProps {
  /** The latest open request (from a console link, the tree, the inspector or the explorer), or null. */
  request: OpenRequest | null;
  /** Opens a file in the Script tab: App switches the centre to Script and sends a new request. */
  openSource: OpenSource;
  /** Opens a scene file in Edit mode. */
  onOpenScene: (path: string) => void;
}

/** The file explorer (left dock, Files tab). */
export function FilesPanel(props: CodeProps) {
  return <Explorer {...props} />;
}

/** The code editor (centre, Script tab). */
export function ScriptPanel(props: CodeProps) {
  return <Editor {...props} />;
}
