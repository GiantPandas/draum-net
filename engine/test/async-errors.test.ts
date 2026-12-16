import { cpSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runJob, type Job, type JobResult } from "../src/node/jobs.ts";
import { PKG_ROOT } from "../src/node/paths.ts";
import { startServer } from "../src/node/server.ts";

/**
 * An async hook, timer, listener or signal handler that throws after its first await: ticks do not wait for it, but its
 * error is the game's, with its node, where it ran and its count, and it fails a playtest as a throw before the await does.
 */

type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "cwd"> : never) : never;

async function open() {
  const root = mkdtempSync(path.join(tmpdir(), "draum-async-errors-"));
  cpSync(path.join(PKG_ROOT, "test", "fixtures", "async_errors"), root, { recursive: true });
  const server = await startServer({ root });
  const job = (j: JobInput): Promise<JobResult> => runJob({ renderer: server.renderer, root }, { cwd: root, ...j } as Job);
  const summary = async (j: JobInput) => {
    const r = await job(j);
    const file = r.files!.find((f) => f.endsWith(".json"))!;
    return { text: r.text, summary: JSON.parse(readFileSync(path.join(root, file), "utf8")).summary as { errors: { message: string; at?: string; count: number; during?: string; node?: string }[] } };
  };
  return { job, summary, close: () => server.close() };
}

describe("errors after an await", () => {
  it("are the game's errors in a run, with the node, where it ran and the count", async () => {
    const g = await open();
    try {
      const { text, summary } = await g.summary({ kind: "run", seconds: 1.2 });
      const by = (m: string) => summary.errors.find((e) => e.message.includes(m));
      expect(by("process broke after an await")).toMatchObject({ node: "Main/Asy", during: "process (after an await)", at: "scripts/asy.js:8:11", count: 1 });
      expect(by("physicsProcess broke after an await")).toMatchObject({ node: "Main/Asy", during: "physicsProcess (after an await)", at: "scripts/asy.js:14:11", count: 1 });
      expect(by("interval rejected")).toMatchObject({ node: "Main/Asy", at: "scripts/asy.js:20:13", count: 2 });
      expect(by("interval rejected")!.during).toMatch(/^a setInterval set at scripts\/asy\.js:18:5 by Asy \(after an await\)$/);
      expect(by("listener rejected")).toMatchObject({ node: "Main/Asy", at: "scripts/asy.js:24:13", count: 1 });
      expect(by("listener rejected")!.during).toMatch(/\(after an await\)$/);
      expect(by("handler rejected")).toMatchObject({ node: "Main/Asy", at: "scripts/asy.js:28:13", count: 1 });
      expect(by("handler rejected")!.during).toMatch(/\(after an await\)$/);
      // reported as the game's errors, not again as page errors nothing caught
      expect(text).not.toContain("page error:");
    } finally {
      await g.close();
    }
  });

  it("fail a playtest, as a throw before the await does", async () => {
    const g = await open();
    try {
      const pt = await g.job({ kind: "playtest" });
      expect(pt.ok).toBe(false);
      expect(pt.text).toContain("the game threw: process broke after an await (Main/Asy, in process (after an await))");
      expect(pt.text).toMatch(/\n0 passed, 1 failed$/);
    } finally {
      await g.close();
    }
  });
});
