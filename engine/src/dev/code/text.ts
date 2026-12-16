import { diffIndices, merge } from "node-diff3";

/** Pure text helpers of the code editor: line edits between two texts and the 3-way merge of a disk change. */

/** A replacement in the old text, 1-based [startLine, startColumn, endLine, endColumn] as Monaco ranges. */
export interface LineEdit {
  range: [number, number, number, number];
  text: string;
}

/**
 * The edits that turn the lines `a` into the lines `b`, one per changed run of lines (so a cursor, the scroll and the
 * undo stack outside those runs stay), and the 1-based line spans in `b` that changed (for a highlight).
 */
export function lineEdits(a: readonly string[], b: readonly string[], eol: string): { edits: LineEdit[]; changed: [number, number][] } {
  const end = (line: number) => a[line - 1].length + 1;
  const edits: LineEdit[] = [];
  const changed: [number, number][] = [];
  for (const h of diffIndices(a, b)) {
    const [o, n] = h.buffer1;
    const [bo, m] = h.buffer2;
    const text = h.buffer2Content.join(eol);
    if (n > 0 && m > 0) edits.push({ range: [o + 1, 1, o + n, end(o + n)], text });
    else if (n > 0) {
      // whole lines go, with one line break
      if (o + n < a.length) edits.push({ range: [o + 1, 1, o + n + 1, 1], text: "" });
      else if (o > 0) edits.push({ range: [o, end(o), o + n, end(o + n)], text: "" });
      else edits.push({ range: [1, 1, n, end(n)], text: "" });
    } else if (m > 0) {
      // new lines before old line o + 1, or after the last one
      if (o < a.length) edits.push({ range: [o + 1, 1, o + 1, 1], text: text + eol });
      else edits.push({ range: [a.length, end(a.length), a.length, end(a.length)], text: eol + text });
    }
    if (m > 0) changed.push([bo + 1, bo + m]);
  }
  return { edits, changed };
}

/** The lines of `text` in an editor that uses `eol` (other line breaks count as breaks too). */
export const linesOf = (text: string, eol: string) => (eol === "\n" && !text.includes("\r") ? text.split("\n") : text.split(/\r\n|\r|\n/));

/** `text` with every line break as `eol`, the way an editor with that line break shows it. */
export const withEol = (text: string, eol: string) => linesOf(text, eol).join(eol);

/**
 * The 3-way merge of a buffer with unsaved changes (`mine`) and a change on disk (`theirs`), both made from `base`
 * (the disk text the buffer started from), by lines. `conflict` when both changed the same or neighbouring lines.
 */
export function merge3(mine: string, base: string, theirs: string, eol: string): { text: string; conflict: boolean } {
  const r = merge(linesOf(mine, eol), linesOf(base, eol), linesOf(theirs, eol));
  return { text: r.result.join(eol), conflict: r.conflict };
}
