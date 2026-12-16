import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CodeStore } from "../src/dev/code/store.ts";
import { PKG_ROOT } from "../src/node/paths.ts";
import { glArgs } from "../src/node/renderer.ts";
import { startServer, type Running } from "../src/node/server.ts";

/**
 * The studio's file explorer and code editor, driven in the dev page against a copy of Chest Run: open, type, save
 * (the game reloads), changes on disk into a clean buffer (and undo over them), a merge into a dirty one, a conflict
 * (Keep mine; Take disk and its undo), a save that gets a 409, a file deleted on disk while open, new / rename / delete
 * from the context menu (and the row under the pointer while a name is typed), completion from draum's and three's
 * types, and keys typed in the editor never reaching the game.
 */

let root: string;
let server: Running;
let browser: Browser;
let page: Page;
const errors: string[] = [];

type W = Window & { draumCode: CodeStore };
const PLAYER = "scripts/player.js";
const disk = (rel: string) => readFileSync(path.join(root, rel), "utf8");
const write = (rel: string, text: string) => writeFileSync(path.join(root, rel), text);

/** What the editor holds for a file. */
const doc = (p: string) =>
  page.evaluate((p) => {
    const d = (window as unknown as W).draumCode.doc(p);
    return d ? { text: d.model.getValue(), dirty: d.dirty, conflict: !!d.conflict, deleted: d.deleted, notice: d.notice?.text ?? null } : null;
  }, p);

async function until<T>(get: () => Promise<T>, ok: (v: T) => boolean, what: string, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  let v = await get();
  while (!ok(v)) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}; last: ${JSON.stringify(v)?.slice(0, 400)}`);
    await page.waitForTimeout(100);
    v = await get();
  }
  return v;
}

/** The cursor to the end of a line of the active file (keyboard in the editor). */
async function endOf(line: number) {
  await page.evaluate((l) => (window as unknown as W).draumCode.goto(l), line);
  await page.keyboard.press("End");
}

const liveSrc = () => page.evaluate(() => document.querySelector(".game iframe.live")?.getAttribute("src") ?? "");
const playerX = () =>
  page.evaluate(() => {
    const f = document.querySelector<HTMLIFrameElement>(".game iframe.live");
    const n = f?.contentWindow?.draum?.engine.tree?.find("Player");
    return n ? n.position.x : NaN;
  });
const gameReady = () => page.waitForFunction(() => (document.querySelector<HTMLIFrameElement>(".game iframe.live")?.contentWindow?.draum?.status().tick ?? 0) > 20, null, { timeout: 30_000 });

/** The rows of Monaco's suggest list, as "label, Kind". */
const suggestions = () => page.evaluate(() => [...document.querySelectorAll(".suggest-widget.visible .monaco-list-row")].map((r) => r.getAttribute("aria-label") ?? ""));
/**
 * A row for `label` that the TS service found from types (of `kind` when given): not a word of the open files (Text)
 * or a name TS lists from the file's own text (File).
 */
const typed = (label: string, kind?: string) => (rows: string[]) => rows.some((r) => r.startsWith(`${label}, `) && !/, (File|Text)$/.test(r) && (!kind || r === `${label}, ${kind}`));

async function menu(rowPath: string | null, item: string) {
  if (rowPath) await page.click(`.code-files .row[data-path="${rowPath}"]`, { button: "right" });
  else await page.click(".code-files .bar button:has-text('New')");
  await page.click(`.code-menu button:has-text("${item}")`);
}

/** A script no game file imports, for the disk-change tests (line n + 1 is `export const <n in words> = n;`). */
const LINES = "scripts/lines.js";
const LINES_TEXT = ["// lines the editor tests change", ...["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"].map((w, i) => `export const ${w} = ${i + 1};`)].join("\n") + "\n";

async function openLines() {
  write(LINES, LINES_TEXT);
  await page.click(`.code-files .row[data-path="${LINES}"]`);
  await page.waitForSelector(`.code-script .tab.on[data-path="${LINES}"]`);
  expect((await doc(LINES))!.text).toBe(LINES_TEXT);
}

/** The next save of the editor (a PUT /api/file; reads carry ?path=) reaches the server only after `change` has run. */
const beforeNextSave = (change: () => void) =>
  page.route(
    (u) => u.pathname === "/api/file" && !u.search,
    async (route) => {
      change();
      await route.continue();
    },
    { times: 1 },
  );

beforeAll(async () => {
  for (const f of ["dist/lib/page.js", "dist/app/index.html"]) if (!existsSync(path.join(PKG_ROOT, f))) throw new Error("build first: npm run build");
  root = mkdtempSync(path.join(tmpdir(), "draum-code-"));
  cpSync(path.join(PKG_ROOT, "examples", "chest-run"), root, { recursive: true, filter: (f) => !f.includes(`${path.sep}.draum`) });
  server = await startServer({ root, watch: true });
  browser = await chromium.launch({ args: glArgs() });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(server.url);
  await gameReady();
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

describe("the explorer and the code editor", () => {
  it("opens a script from the explorer; a save writes the disk and reloads the game", async () => {
    await page.click('nav button[data-tab="files"]');
    await page.click(`.code-files .row[data-path="${PLAYER}"]`);
    await page.waitForSelector(`.code-script .tab.on[data-path="${PLAYER}"]`);
    await page.waitForSelector(".code-script .monaco.main .view-lines");
    expect((await doc(PLAYER))?.text).toBe(disk(PLAYER));
    expect(await page.isVisible(".dock.centre .pane.script.shown")).toBe(true);

    await endOf(8);
    await page.keyboard.type(" // set in the studio");
    expect((await doc(PLAYER))?.dirty).toBe(true);
    expect(await page.isVisible(`.code-files .row[data-path="${PLAYER}"] .dot`)).toBe(true);
    const before = await liveSrc();
    await page.keyboard.press("ControlOrMeta+s");
    await until(async () => disk(PLAYER), (t) => t.includes("speed = 6.5; // set in the studio"), "the save on disk");
    expect((await until(() => doc(PLAYER), (d) => !d!.dirty, "a clean buffer"))!.text).toBe(disk(PLAYER));
    await until(liveSrc, (s) => s !== before, "the game to reload");
    await gameReady();
    expect(await page.isVisible(`.code-files .row[data-path="${PLAYER}"] .dot`)).toBe(false);
  });

  it("takes a write on disk into a clean buffer, keeping the cursor", async () => {
    await page.evaluate(() => (window as unknown as W).draumCode.goto(20, 5));
    write(PLAYER, disk(PLAYER).replace("jumpSpeed = 11;", "jumpSpeed = 12;"));
    const d = await until(() => doc(PLAYER), (d) => d!.text.includes("jumpSpeed = 12;"), "the disk change in the buffer");
    expect(d!.dirty).toBe(false);
    expect(d!.text).toBe(disk(PLAYER));
    expect(await page.evaluate(() => (window as unknown as W).draumCode.position())).toEqual({ line: 20, column: 5 });
    // and the view shows it (drawn on the next frame)
    await until(async () => (await page.textContent(".code-script .monaco.main .view-lines"))?.replace(/ /g, " ") ?? "", (t) => t.includes("jumpSpeed = 12;"), "the view to show the change");
  });

  it("merges a change on disk on other lines into a dirty buffer", async () => {
    await endOf(9);
    await page.keyboard.type(" // mine");
    write(PLAYER, disk(PLAYER).replace("fallY = -6;", "fallY = -7;"));
    const d = await until(() => doc(PLAYER), (d) => d!.text.includes("fallY = -7;"), "the merge");
    expect(d!.text).toContain("groundAccel = 60; // mine");
    expect(d!.dirty).toBe(true);
    expect(d!.conflict).toBe(false);
    expect(d!.notice).toMatch(/merged/i);
    await page.keyboard.press("ControlOrMeta+s");
    const saved = await until(async () => disk(PLAYER), (t) => t.includes("// mine"), "the merged save");
    expect(saved).toContain("fallY = -7;");
  });

  it("shows a conflict when the disk changed the same lines; Keep mine then save writes mine", async () => {
    await endOf(10);
    await page.keyboard.type(" // mine again");
    write(PLAYER, disk(PLAYER).replace("airAccel = 30;", "airAccel = 40;"));
    await page.waitForSelector(".code-script .banner.conflict");
    expect((await doc(PLAYER))!.conflict).toBe(true);
    await page.click('.banner.conflict button[data-action="compare"]');
    await page.waitForSelector(".code-script .monaco.diff .editor.original");
    expect(await page.isVisible(".code-script .monaco.diff")).toBe(true);
    await page.click('.banner.conflict button[data-action="keep-mine"]');
    await page.waitForSelector(".code-script .banner.conflict", { state: "detached" });
    expect(await page.isVisible(".code-script .monaco.main")).toBe(true);
    expect((await doc(PLAYER))!.dirty).toBe(true);
    await page.evaluate(() => (window as unknown as W).draumCode.focus());
    await page.keyboard.press("ControlOrMeta+s");
    const saved = await until(async () => disk(PLAYER), (t) => t.includes("airAccel = 30; // mine again"), "mine on disk");
    expect(saved).not.toContain("airAccel = 40;");
    await until(() => doc(PLAYER), (d) => !d!.dirty, "a clean buffer");
  });

  it("undo steps back over a change on disk taken into a clean buffer, redo makes it clean again", async () => {
    await openLines();
    await page.evaluate(() => (window as unknown as W).draumCode.goto(8, 1));
    write(LINES, LINES_TEXT.replace("two = 2;", "two = 22;"));
    await until(() => doc(LINES), (d) => d!.text === disk(LINES) && !d!.dirty, "the disk change in the buffer");
    await page.keyboard.press("ControlOrMeta+z");
    let d = await until(() => doc(LINES), (d) => d!.text.includes("two = 2;"), "undo");
    expect(d!.text).toBe(LINES_TEXT);
    expect(d!.dirty).toBe(true);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    d = await until(() => doc(LINES), (d) => d!.text.includes("two = 22;"), "redo");
    expect(d!.text).toBe(disk(LINES));
    expect(d!.dirty).toBe(false);
  });

  it("Take disk replaces mine with the disk's version; undo brings mine back", async () => {
    await endOf(4);
    await page.keyboard.type(" // mine");
    const mine = (await doc(LINES))!.text;
    write(LINES, disk(LINES).replace("three = 3;", "three = 3; // theirs"));
    await page.waitForSelector(".code-script .banner.conflict");
    await page.click('.banner.conflict button[data-action="take-disk"]');
    await page.waitForSelector(".code-script .banner.conflict", { state: "detached" });
    let d = await doc(LINES);
    expect(d!.text).toBe(disk(LINES));
    expect(d!.dirty).toBe(false);
    await page.evaluate(() => (window as unknown as W).draumCode.focus());
    await page.keyboard.press("ControlOrMeta+z");
    d = await until(() => doc(LINES), (d) => d!.text.includes("// mine"), "undo of Take disk");
    expect(d!.text).toBe(mine);
    expect(d!.dirty).toBe(true);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    d = await until(() => doc(LINES), (d) => d!.text.includes("// theirs"), "redo of Take disk");
    expect(d!.text).toBe(disk(LINES));
    expect(d!.dirty).toBe(false);
  });

  it("a save that finds the disk changed since (409) merges the disk's text in; the next save writes both", async () => {
    await endOf(6);
    await page.keyboard.type(" // mine");
    // the disk changes between the buffer's last read and the save reaching the server
    await beforeNextSave(() => write(LINES, disk(LINES).replace("nine = 9;", "nine = 9; // theirs")));
    const put = page.waitForResponse((r) => r.request().method() === "PUT" && new URL(r.url()).pathname === "/api/file");
    await page.keyboard.press("ControlOrMeta+s");
    expect((await put).status()).toBe(409);
    const d = await until(() => doc(LINES), (d) => d!.text.includes("nine = 9; // theirs"), "the merge after the 409");
    expect(d!.text).toContain("five = 5; // mine");
    expect(d!.dirty).toBe(true);
    expect(d!.conflict).toBe(false);
    expect(d!.notice).toMatch(/merged/i);
    expect(disk(LINES)).not.toContain("// mine");
    await page.keyboard.press("ControlOrMeta+s");
    const saved = await until(async () => disk(LINES), (t) => t.includes("five = 5; // mine"), "the second save");
    expect(saved).toContain("nine = 9; // theirs");
    await until(() => doc(LINES), (d) => !d!.dirty, "a clean buffer");
  });

  it("shows a banner when an open file is deleted on disk; Keep mine then save recreates it, Close closes it", async () => {
    const text = disk(LINES);
    rmSync(path.join(root, LINES));
    await page.waitForSelector(".code-script .banner.deleted");
    expect((await doc(LINES))!.deleted).toBe(true);
    // saving first needs a choice
    await page.evaluate(() => (window as unknown as W).draumCode.focus());
    await page.keyboard.press("ControlOrMeta+s");
    await until(() => doc(LINES), (d) => /deleted on disk/.test(d!.notice ?? ""), "the notice that saving needs Keep mine");
    expect(existsSync(path.join(root, LINES))).toBe(false);
    await page.click('.banner.deleted button[data-action="keep-mine"]');
    await page.waitForSelector(".code-script .banner.deleted", { state: "detached" });
    expect((await doc(LINES))!.dirty).toBe(true);
    await page.evaluate(() => (window as unknown as W).draumCode.focus());
    await page.keyboard.press("ControlOrMeta+s");
    await until(async () => existsSync(path.join(root, LINES)) && disk(LINES), (t) => t === text, "the file recreated from the buffer");
    await until(() => doc(LINES), (d) => !d!.dirty && !d!.deleted, "a clean buffer");

    // deleted between the buffer's last read and a save (409 with no text): the same banner; Close needs no question
    await endOf(2);
    await page.keyboard.type(" // gone");
    await beforeNextSave(() => rmSync(path.join(root, LINES)));
    await page.keyboard.press("ControlOrMeta+s");
    await page.waitForSelector(".code-script .banner.deleted");
    await page.click('.banner.deleted button[data-action="close"]');
    await page.waitForSelector(`.code-script .tab[data-path="${LINES}"]`, { state: "detached" });
    expect(await page.$(".code-modal")).toBeNull();
    expect(existsSync(path.join(root, LINES))).toBe(false);
    await page.waitForSelector(`.code-files .row[data-path="${LINES}"]`, { state: "detached" });
  });

  it("makes a new script and a new scene from the context menu, from the templates", async () => {
    await menu("scripts", "New script");
    await page.waitForSelector(".code-files input.name");
    expect(await page.inputValue(".code-files input.name")).toBe("new_script.js");
    await page.keyboard.type("enemy");
    await page.keyboard.press("Enter");
    await page.waitForSelector('.code-script .tab.on[data-path="scripts/enemy.js"]');
    expect(disk("scripts/enemy.js")).toMatch(/import \{ Node3D \} from 'draum';[\s\S]*export class Enemy extends Node3D \{[\s\S]*ready\(\) \{/);
    expect((await doc("scripts/enemy.js"))!.text).toBe(disk("scripts/enemy.js"));

    await menu(null, "New scene");
    expect(await page.inputValue(".code-files input.name")).toBe("scenes/new.scene.js");
    await page.keyboard.type("arena");
    await page.keyboard.press("Enter");
    await page.waitForSelector('.code-script .tab.on[data-path="scenes/arena.scene.js"]');
    expect(disk("scenes/arena.scene.js")).toContain("export default node(Node3D, { name: 'Arena' }, [");
    const check = (await (await fetch(`${server.url}/api/check`)).json()) as { problems: { file?: string; message: string }[] };
    expect(check.problems.filter((p) => p.file === "scenes/arena.scene.js" || p.file === "scripts/enemy.js")).toEqual([]);
  });

  it("renames a file; its open tab follows", async () => {
    await menu("scripts/enemy.js", "Rename");
    expect(await page.inputValue(".code-files input.name")).toBe("enemy.js");
    await page.keyboard.type("foe");
    await page.keyboard.press("Enter");
    await page.waitForSelector('.code-files .row[data-path="scripts/foe.js"]');
    expect(existsSync(path.join(root, "scripts/enemy.js"))).toBe(false);
    expect(disk("scripts/foe.js")).toContain("export class Enemy extends Node3D");
    await page.waitForSelector('.code-script .tab[data-path="scripts/foe.js"]');
    expect(await page.$('.code-script .tab[data-path="scripts/enemy.js"]')).toBeNull();
  });

  it("deletes to .draum/trash after a confirm that says so", async () => {
    await menu("scripts/foe.js", "Delete");
    const text = await page.textContent(".code-modal");
    expect(text).toContain(".draum/trash");
    expect(text).toContain("restored");
    await page.click('.code-modal button[data-value="delete"]');
    await page.waitForSelector('.code-files .row[data-path="scripts/foe.js"]', { state: "detached" });
    expect(existsSync(path.join(root, "scripts/foe.js"))).toBe(false);
    const trash = path.join(root, ".draum", "trash");
    expect(readdirSync(trash).some((stamp) => existsSync(path.join(trash, stamp, "scripts", "foe.js")))).toBe(true);
    expect(await page.$('.code-script .tab[data-path="scripts/foe.js"]')).toBeNull();
  });

  it("while a name is typed, a right-click or a click acts on the row under the pointer", async () => {
    // the name field sits above the row: closing it must not move the row before the menu opens
    await menu("scripts", "New script");
    await page.waitForSelector(".code-files input.name");
    await menu("scripts/coin.js", "Rename");
    expect(await page.inputValue(".code-files input.name")).toBe("coin.js");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".code-files input.name", { state: "detached" });

    // a name the server refuses: the error (above the list) and the field stay until the right-click on the folder
    await menu("scripts", "New file");
    await page.fill(".code-files input.name", "pic.png");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".code-files .error");
    expect(await page.isVisible(".code-files input.name")).toBe(true);
    // a click on the error dismisses it; the field keeps the keyboard
    await page.click(".code-files .error");
    await page.waitForSelector(".code-files .error", { state: "detached" });
    expect(await page.evaluate(() => document.activeElement?.matches(".code-files input.name"))).toBe(true);
    await page.keyboard.press("Enter");
    await page.waitForSelector(".code-files .error");
    await page.click('.code-files .row[data-path="scripts"]', { button: "right" });
    // the list moved up as the error went: the menu is still by its row
    const offset = await page.evaluate(() => {
      const m = document.querySelector(".code-menu")!.getBoundingClientRect();
      const r = document.querySelector('.code-files .row[data-path="scripts"]')!.getBoundingClientRect();
      return (m.top - r.top) / r.height;
    });
    expect(offset).toBeGreaterThanOrEqual(0);
    expect(offset).toBeLessThan(1);
    await page.click('.code-menu button:has-text("Rename")');
    expect(await page.inputValue(".code-files input.name")).toBe("scripts");
    expect(await page.$(".code-files .error")).toBeNull();
    await page.keyboard.press("Escape");

    await menu("scripts", "New script");
    await page.click('.code-files .row[data-path="scripts/coin.js"]');
    await page.waitForSelector('.code-script .tab.on[data-path="scripts/coin.js"]');
    expect(await page.$(".code-files input.name")).toBeNull();
    expect(existsSync(path.join(root, "scripts/pic.png"))).toBe(false);
  });

  it("completes draum's exports, a script's inherited members and three's classes", async () => {
    // a named import from 'draum' (level.js imports only Node3D), the cursor after "Charac"
    await page.click('.code-files .row[data-path="scripts/level.js"]');
    await page.waitForSelector('.code-script .tab.on[data-path="scripts/level.js"]');
    await page.evaluate(() => {
      const code = (window as unknown as W).draumCode;
      code.doc("scripts/level.js")!.model.pushEditOperations([], [{ range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, text: "import { Charac } from 'draum';\n" }], () => null);
      code.goto(1, 16);
    });
    await page.keyboard.press("Control+Space");
    await until(suggestions, typed("CharacterBody3D"), "CharacterBody3D in the completion list", 40_000);
    await page.keyboard.press("Escape");

    // another game file that was never opened resolves too
    await page.evaluate(() => {
      const code = (window as unknown as W).draumCode;
      code.doc("scripts/level.js")!.model.pushEditOperations([], [{ range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, text: "import { Coi } from './coin.js';\n" }], () => null);
      code.goto(1, 13);
    });
    await page.keyboard.press("Control+Space");
    await until(suggestions, typed("Coin", "Class"), "Coin (from scripts/coin.js) in the completion list");
    await page.keyboard.press("Escape");

    await page.click(`.code-files .row[data-path="${PLAYER}"]`);
    await page.waitForSelector(`.code-script .tab.on[data-path="${PLAYER}"]`);
    await endOf(21);
    await page.keyboard.press("Enter");
    await page.keyboard.type("this.moveAnd");
    await page.keyboard.press("Control+Space");
    await until(suggestions, typed("moveAndSlide", "Function"), "moveAndSlide (from CharacterBody3D) in the completion list");
    await page.keyboard.press("Escape");

    await page.click('.code-files .row[data-path="scripts/follow_camera.js"]');
    await page.waitForSelector('.code-script .tab.on[data-path="scripts/follow_camera.js"]');
    await endOf(19);
    await page.keyboard.press("Enter");
    await page.keyboard.type("new THREE.Vector");
    await page.keyboard.press("Control+Space");
    await until(suggestions, typed("Vector3", "Class"), "three's Vector3 in the completion list");
    await page.keyboard.press("Escape");
  });

  it("asks before closing a file with unsaved changes", async () => {
    await page.click('.code-script .tab[data-path="scripts/follow_camera.js"] .x');
    await page.waitForSelector(".code-modal");
    expect(await page.textContent(".code-modal")).toContain("not saved");
    await page.click('.code-modal button[data-value="discard"]');
    await page.waitForSelector('.code-script .tab[data-path="scripts/follow_camera.js"]', { state: "detached" });
    expect(disk("scripts/follow_camera.js")).not.toContain("new THREE.Vector\n");
  });

  it("keeps the keys typed in the editor away from the game", async () => {
    await page.click(`.code-script .tab[data-path="${PLAYER}"]`);
    await page.click('nav button[data-tab="game"]');
    await gameReady();
    await page.click('nav button[data-tab="script"]');
    await page.evaluate(() => (window as unknown as W).draumCode.goto(2, 1));
    const x0 = await playerX();
    await page.keyboard.down("d");
    await page.keyboard.down("ArrowRight");
    await page.waitForTimeout(700);
    await page.keyboard.up("ArrowRight");
    await page.keyboard.up("d");
    await page.keyboard.type("dddd    ");
    await page.waitForTimeout(300);
    expect(Math.abs((await playerX()) - x0)).toBeLessThan(0.01);
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("TEXTAREA");

    // a write on disk (the agent's) reloads the game while the person types: the new page does not take the keys
    const before = await liveSrc();
    write("scripts/coin.js", disk("scripts/coin.js") + "\n");
    await until(liveSrc, (s) => s !== before, "the game to reload");
    await gameReady();
    const x1 = await playerX();
    await page.keyboard.down("d");
    await page.waitForTimeout(700);
    await page.keyboard.up("d");
    expect(Math.abs((await playerX()) - x1)).toBeLessThan(0.01);
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("TEXTAREA");

    // the same keys with the game focused do move the knight
    await page.click('nav button[data-tab="game"]');
    await page.click(".game iframe.live");
    await page.keyboard.down("d");
    await page.waitForTimeout(700);
    await page.keyboard.up("d");
    expect((await playerX()) - x1).toBeGreaterThan(0.5);

    await page.click('nav button[data-tab="script"]');
    await page.click(`.code-script .tab[data-path="${PLAYER}"] .x`);
    await page.click('.code-modal button[data-value="discard"]');
    expect(errors).toEqual([]);
  });

  it("opens a console link at its line", async () => {
    await page.click('nav button[data-tab="game"]');
    await page.evaluate(() => document.querySelector<HTMLIFrameElement>(".game iframe.live")!.contentWindow!.draum!.engine.tree!.print("look at scripts/level.js:12"));
    await page.click('.console a.src:has-text("scripts/level.js:12")');
    await page.waitForSelector('.code-script .tab.on[data-path="scripts/level.js"]');
    expect(await page.evaluate(() => (window as unknown as W).draumCode.position()?.line)).toBe(12);
  });
});
