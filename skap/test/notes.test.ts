import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addNote, feedbackFile, formatNotes, parseNotes, readNotes, readParams, updateNote, writeParams } from "../src/node/files.js";

describe("notes", () => {
  it("round-trips through the markdown file", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "skap-notes-"));
    const a = addNote(root, "props/chest.asset.js", { part: "lid", text: "Make the lid rounder.\nAnd thicker.", point: [0.1, 0.5, 0], camera: { position: [1, 1, 1], target: [0, 0.4, 0] } });
    addNote(root, "props/chest.asset.js", { part: "model", text: "Too shiny" });
    expect(a.id).toBe(1);
    updateNote(root, "props/chest.asset.js", 1, { status: "done", reply: "Rounded it with 12 segments." });

    const file = feedbackFile(root, "props/chest.asset.js");
    expect(path.basename(file)).toBe("chest.feedback.md");
    const notes = readNotes(root, "props/chest.asset.js");
    expect(notes.map((n) => [n.id, n.part, n.status])).toEqual([
      [1, "lid", "done"],
      [2, "model", "open"],
    ]);
    expect(notes[0].text).toBe("Make the lid rounder.\nAnd thicker.");
    expect(notes[0].reply).toBe("Rounded it with 12 segments.");
    expect(notes[0].point).toEqual([0.1, 0.5, 0]);
    expect(parseNotes(formatNotes("chest.asset.js", notes))).toEqual(notes);
    expect(readFileSync(file, "utf8")).toContain("Make the lid rounder.");
  });

  it("keeps params next to the asset", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "skap-params-"));
    writeParams(root, "chest.asset.js", { width: 1.2 });
    expect(readParams(root, "chest.asset.js")).toEqual({ width: 1.2 });
    expect(readParams(root, "other.asset.js")).toEqual({});
  });
});
