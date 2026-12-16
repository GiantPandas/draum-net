import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * One temp folder per test run, removed when the run ends: the folders tests make with mkdtemp (game copies, builds,
 * traces), and what the CLI and Chromium they start write to the temp folder, all go in it. The test workers and the
 * processes they start take TMPDIR from here.
 */
export default function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), "draum-test-"));
  process.env.TMPDIR = dir;
  return () => rmSync(dir, { recursive: true, force: true });
}
