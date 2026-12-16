import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PKG_ROOT } from "../src/node/paths.ts";

/**
 * Engine code (src/engine and the page's entry in src/page) reads the browser's clock, timers, frames, fetch, listeners
 * and random numbers through harness/natives.ts only: the globals are the game's (game time, game timers, the seeded
 * random numbers). A line that calls three's own EventDispatcher (controls, mixers) says so with `// native-ok: <why>`.
 */

function files(dir: string, test: (f: string) => boolean): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p, test));
    else if (test(p)) out.push(p);
  }
  return out;
}

/** Code lines (comment lines skipped) of the files, with file:line. */
function codeLines(list: string[]): { at: string; text: string }[] {
  const out: { at: string; text: string }[] = [];
  for (const f of list) {
    readFileSync(f, "utf8")
      .split("\n")
      .forEach((text, i) => {
        const t = text.trim();
        if (t.startsWith("//") || t.startsWith("*") || t.startsWith("/*")) return;
        out.push({ at: `${path.relative(PKG_ROOT, f)}:${i + 1}`, text });
      });
  }
  return out;
}

const GLOBAL_CALLS = ["setTimeout", "setInterval", "clearTimeout", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame", "requestIdleCallback", "fetch"];
const PATTERNS: RegExp[] = [
  // a global call, not natives.x(
  ...GLOBAL_CALLS.map((name) => new RegExp(`(?<!natives\\.)\\b${name}\\(`)),
  /performance\.now\(/,
  /Date\.now\(/,
  /new Date\(\)/,
  /\.addEventListener\(/,
  /\.removeEventListener\(/,
  /Math\.random\(/,
];

describe("natives", () => {
  it("engine code calls the browser's clock, timers, fetch, listeners and random numbers through natives only", () => {
    const engine = path.join(PKG_ROOT, "src", "engine");
    const page = path.join(PKG_ROOT, "src", "page");
    const list = [...files(engine, (f) => f.endsWith(".ts") && f !== path.join(engine, "harness", "natives.ts")), ...files(page, (f) => f.endsWith(".ts"))];
    expect(list.length).toBeGreaterThan(20);
    const found = codeLines(list)
      .filter((l) => PATTERNS.some((p) => p.test(l.text)) && !/\/\/ native-ok: \S/.test(l.text))
      .map((l) => `${l.at}  ${l.text.trim()}`);
    expect(found).toEqual([]);
  });

  it("the studio awaits every page call that steps or starts the game", () => {
    const list = files(path.join(PKG_ROOT, "src", "dev"), (f) => /\.tsx?$/.test(f));
    const call = /\b(a\.replay|a\.start|a\.restart|a\.stepTicks|api\.start)\(/g;
    const found: string[] = [];
    let calls = 0;
    for (const l of codeLines(list)) {
      for (const m of l.text.matchAll(call)) {
        calls++;
        if (!l.text.slice(0, m.index).endsWith("await ")) found.push(`${l.at}  ${l.text.trim()}`);
      }
    }
    expect(found).toEqual([]);
    // the calls are there to check
    expect(calls).toBeGreaterThan(4);
  });
});
