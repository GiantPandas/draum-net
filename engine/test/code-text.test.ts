import { describe, expect, it } from "vitest";
import { lineEdits, linesOf, merge3, withEol, type LineEdit } from "../src/dev/code/text.ts";

/**
 * The code editor's pure text helpers: the line edits a clean buffer takes from a change on disk (applied the way
 * Monaco applies a batch of edits: every range is in the old text) and the 3-way merge of a dirty buffer.
 */

/** `a` with `edits` applied, all ranges 1-based in `a`'s lines and non-overlapping. */
function apply(a: string, edits: LineEdit[], eol: string): string {
  const lines = a.split(eol);
  const offset = (line: number, column: number) => lines.slice(0, line - 1).reduce((n, l) => n + l.length + eol.length, 0) + column - 1;
  const spans = edits.map((e) => ({ start: offset(e.range[0], e.range[1]), end: offset(e.range[2], e.range[3]), text: e.text }));
  spans.sort((x, y) => x.start - y.start);
  for (let i = 1; i < spans.length; i++) expect(spans[i].start).toBeGreaterThanOrEqual(spans[i - 1].end);
  let out = a;
  for (const s of spans.reverse()) out = out.slice(0, s.start) + s.text + out.slice(s.end);
  return out;
}

const edit = (a: string, b: string, eol = "\n") => lineEdits(a.split(eol), b.split(eol), eol);

/** A small seeded random generator (mulberry32), so a failure repeats. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Texts of up to 7 short lines, empty lines included. */
const texts = (rnd: () => number, eol: string) => () => Array.from({ length: Math.floor(rnd() * 8) }, () => ["a", "b", "c", ""][Math.floor(rnd() * 4)]).join(eol);

describe("lineEdits", () => {
  const cases: [string, string][] = [
    ["a\nb\nc\n", "a\nB\nc\n"],
    ["a\nb\nc\n", "a\nc\n"],
    ["a\nb\nc", "a\nb"],
    ["a\nb\nc", "c"],
    ["a\nb\nc", ""],
    ["", "x\ny"],
    ["a\nb\nc", "x\na\nb\nc\ny"],
    ["a\nb\nc\n", "a\nb\nc\nd\n"],
    ["a\nb\nc\n", "z\n"],
    ["a\nb", "a\nb\n"],
    ["a\nb\n", "a\nb"],
    ["x\na\nb\nc\nd", "a\nb\nc"],
    ["a\n\nb\n\nc", "a\nb\nc"],
  ];
  it.each(cases)("turns %j into %j", (a, b) => {
    expect(apply(a, edit(a, b).edits, "\n")).toBe(b);
  });

  it("turns any text into any other, with \\n and \\r\\n line breaks", () => {
    for (const eol of ["\n", "\r\n"]) {
      const rnd = random(eol.length);
      const text = texts(rnd, eol);
      for (let i = 0; i < 3000; i++) {
        const a = text();
        const b = text();
        expect(apply(a, lineEdits(a.split(eol), b.split(eol), eol).edits, eol), JSON.stringify([a, b])).toBe(b);
      }
    }
  });

  it("edits only the changed lines, and reports where they are in the new text", () => {
    const a = "l1\nl2\nl3\nl4\nl5\nl6";
    // one changed line: one edit inside that line, so the cursor and undo elsewhere stay
    expect(edit(a, a.replace("l4", "L4"))).toEqual({ edits: [{ range: [4, 1, 4, 3], text: "L4" }], changed: [[4, 4]] });
    // two runs apart: two edits
    const r = edit(a, "l1\nX\nY\nl3\nl4\nl5\nZ");
    expect(r.edits).toHaveLength(2);
    expect(r.changed).toEqual([
      [2, 3],
      [7, 7],
    ]);
    // lines that only go away have nothing to highlight
    expect(edit(a, "l1\nl2\nl5\nl6").changed).toEqual([]);
    expect(edit(a, a).edits).toEqual([]);
  });
});

describe("merge3", () => {
  const base = "l1\nl2\nl3\nl4\nl5\nl6\n";
  const set = (n: number, to: string) => base.replace(`l${n}\n`, `${to}\n`);

  it("merges changes on lines apart", () => {
    expect(merge3(set(2, "mine"), base, set(5, "theirs"), "\n")).toEqual({ text: "l1\nmine\nl3\nl4\ntheirs\nl6\n", conflict: false });
    expect(merge3("l1\nl3\nl4\nl5\nl6\n", base, set(6, "theirs"), "\n")).toEqual({ text: "l1\nl3\nl4\nl5\ntheirs\n", conflict: false });
  });

  it("takes the same change made on both sides once", () => {
    expect(merge3(set(3, "both"), base, set(3, "both"), "\n")).toEqual({ text: set(3, "both"), conflict: false });
  });

  it("is a conflict when both changed the same lines or added at the same place", () => {
    expect(merge3(set(3, "mine"), base, set(3, "theirs"), "\n").conflict).toBe(true);
    expect(merge3(base + "mine\n", base, base + "theirs\n", "\n").conflict).toBe(true);
    expect(merge3(base.replace("l2\n", "l2\nmine\n"), base, base.replace("l2\n", "l2\ntheirs\n"), "\n").conflict).toBe(true);
  });

  it("gives the other side when one side did not change", () => {
    const rnd = random(7);
    const text = texts(rnd, "\n");
    for (let i = 0; i < 1000; i++) {
      const b = text();
      const x = text();
      expect(merge3(x, b, b, "\n"), JSON.stringify([x, b])).toEqual({ text: x, conflict: false });
      expect(merge3(b, b, x, "\n"), JSON.stringify([b, x])).toEqual({ text: x, conflict: false });
    }
  });

  it("merges with \\r\\n line breaks, and reads any line break in the disk's text", () => {
    const crlf = withEol(base, "\r\n");
    expect(merge3(withEol(set(2, "mine"), "\r\n"), crlf, set(5, "theirs"), "\r\n")).toEqual({ text: withEol("l1\nmine\nl3\nl4\ntheirs\nl6\n", "\r\n"), conflict: false });
  });
});

describe("linesOf and withEol", () => {
  it("split at any line break and join with the editor's", () => {
    expect(linesOf("a\r\nb\nc\rd", "\n")).toEqual(["a", "b", "c", "d"]);
    expect(linesOf("a\nb\n", "\n")).toEqual(["a", "b", ""]);
    expect(withEol("a\r\nb\nc", "\n")).toBe("a\nb\nc");
    expect(withEol("a\nb\r\nc\n", "\r\n")).toBe("a\r\nb\r\nc\r\n");
  });
});
