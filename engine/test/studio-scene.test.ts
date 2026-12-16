import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { outline } from "../src/node/scene-source.ts";
import { PKG_ROOT } from "../src/node/paths.ts";
import { glArgs } from "../src/node/renderer.ts";
import { startServer, type Running } from "../src/node/server.ts";
import { hashOf } from "../src/node/workspace.ts";

/**
 * The studio's scene editor end to end, on a copy of Chest Run: Edit mode, the tree, the gizmo, the inspector and the
 * Add node dialog write the scene file in place (every line they do not touch stays the same), undo and redo restore
 * the exact texts, a write from outside (the agent) shows up and meets the person's edits without misplacing them,
 * the edit keys stay where the editor is, and Play runs the game again (also when chosen while a page reloads).
 */

const SCENE = "scenes/level1.scene.js";
const SHOTS = path.join(PKG_ROOT, ".scratch", "shots");

let root: string;
let server: Running;
let browser: Browser;
let page: Page;
const errors: string[] = [];
/** console.error lines of the studio and its game pages, but the browser's line for a 409 answer (counted below). */
const consoleErrors: string[] = [];
/** 409 answers to scene edits: the file changed on disk since the editor read it. */
let conflicts = 0;

const disk = (p = SCENE) => readFileSync(path.join(root, p), "utf8");
/** The lines of b that differ from a (same line count), as [line, before, after]. */
const changed = (a: string, b: string) => {
  const x = a.split("\n");
  const y = b.split("\n");
  expect(y.length).toBe(x.length);
  return x.flatMap((l, i) => (l === y[i] ? [] : [[i + 1, l, y[i]]]));
};
const shot = (name: string) => page.screenshot({ path: path.join(SHOTS, `studio-scene-${name}.png`) });

/** Runs in the live game page: `window.draum` as `a`. */
function live<T, A = undefined>(fn: (a: NonNullable<Window["draum"]>, arg: A) => T, arg?: A): Promise<T> {
  return page.evaluate(
    ([src, x]) => {
      const a = (document.querySelector(".game iframe.live") as HTMLIFrameElement).contentWindow!.draum!;
      return new Function("a", "x", `return (${src})(a, x)`)(a, x);
    },
    [fn.toString(), arg] as const,
  ) as Promise<T>;
}

/** The live page's key (its iframe src), to tell when a reload has replaced it. */
const pageKey = () => page.evaluate(() => (document.querySelector(".game iframe.live") as HTMLIFrameElement | null)?.src ?? "");

/** Waits until a new game page has replaced `key` and is in edit mode, held at tick 0, with nothing being written. */
async function reloaded(key: string) {
  await page.waitForFunction(
    (k) => {
      const frames = document.querySelectorAll(".game iframe");
      const f = document.querySelector(".game iframe.live") as HTMLIFrameElement | null;
      const a = f?.contentWindow?.draum;
      const busy = [...document.querySelectorAll("header .edit-tools .dim")].some((e) => e.textContent === "writing…");
      return frames.length === 1 && f!.src !== k && !!a?.editor?.enabled && a.status().tick === 0 && a.status().hold && !busy;
    },
    key,
    { timeout: 20_000 },
  );
}

/** Waits until one game page is live in edit mode at tick 0, nothing is being written, and that stays so a while. */
async function quiet() {
  for (let i = 0; i < 2; i++) {
    await page.waitForTimeout(400);
    await page.waitForFunction(
      () => {
        const f = document.querySelector(".game iframe.live") as HTMLIFrameElement | null;
        const a = f?.contentWindow?.draum;
        const busy = [...document.querySelectorAll("header .edit-tools .dim")].some((e) => e.textContent === "writing…");
        return document.querySelectorAll(".game iframe").length === 1 && !!a?.editor?.enabled && a.status().tick === 0 && !busy;
      },
      null,
      { timeout: 20_000 },
    );
  }
}

/**
 * Does something that writes the scene file, then waits for the reload it causes and for the editor to have read the
 * file as it is on disk (and for a second reload, when there was one, to be done).
 */
async function edit(fn: () => Promise<unknown>) {
  const key = await pageKey();
  await fn();
  await reloaded(key);
  await expect.poll(() => page.locator(".tree.edit").getAttribute("data-hash"), { timeout: 10_000 }).toBe(hashOf(disk()));
  await quiet();
}

/** Writes the scene file as the agent would, with its edit tool. */
const agentWrites = (text: string) => writeFileSync(path.join(root, SCENE), text);

/** The Inspector's row of a prop. */
const prop = (key: string) => page.locator(`.edit-inspector tr[data-key="${key}"]`);
/** The notice in the header. */
const notice = () => page.locator(".scene-notice").textContent();
/** The tool the header shows as on. */
const tool = () => page.locator("header .tools button.on").getAttribute("data-tool");
/** The line of the file that has `text`. */
const lineWith = (text: string, t = disk()) => t.split("\n").find((l) => l.includes(text))!;
/** Opens the row of a node in the tree (shows its children). */
async function openRow(name: string) {
  const r = await row(name);
  if ((await r.locator(".twisty").textContent()) === "▸") await r.locator(".twisty").click();
}
/** A row in the tree under the row of `parent` (open it first). */
const childRow = (parent: string, name: string) => page.locator(`.tree.edit .node:has(> .row[data-name="${parent}"]) > .node > .row[data-name="${name}"]`);

/** Where a node of the live page (the n-th with that name) is on the screen, in studio coordinates. */
function onScreen(name: string, nth = 0) {
  return page.evaluate(
    ([n, i]) => {
      const f = document.querySelector(".game iframe.live") as HTMLIFrameElement;
      const a = f.contentWindow!.draum!;
      const all: import("three").Object3D[] = [];
      a.engine.tree!.root.traverse((o) => void (o.name === n && all.push(o)));
      const o = all[i as number];
      const p = o.getWorldPosition(o.position.clone()).project(a.engine.overrideCamera!);
      const r = a.engine.stage.getBoundingClientRect();
      const fr = f.getBoundingClientRect();
      return { x: fr.left + r.left + ((p.x + 1) / 2) * r.width, y: fr.top + r.top + ((1 - p.y) / 2) * r.height };
    },
    [name, nth] as const,
  );
}

/** The tree row of a node of the live page by name (the tree is drawn from the live page). */
async function row(name: string, nth = 0) {
  await page.waitForFunction(
    ([n, i]) => {
      const rows = [...document.querySelectorAll(`.tree.edit .row[data-name="${n}"]`)] as HTMLElement[];
      const a = (document.querySelector(".game iframe.live") as HTMLIFrameElement).contentWindow!.draum!;
      const o = a.engine.tree!.root.getObjectById(Number(rows[i as number]?.dataset.id)) as { name?: string; type?: string } | undefined;
      return !!rows[i as number] && (o?.name || o?.type) === n;
    },
    [name, nth] as const,
    { timeout: 10_000 },
  );
  return page.locator(`.tree.edit .row[data-name="${name}"]`).nth(nth);
}

/** The path of the node the editor has selected. */
const selectedPath = () => live((a) => (a.editor!.selected() === null ? null : (a.inspect(a.editor!.selected()!) as unknown as { path: string }).path));

beforeAll(async () => {
  if (!existsSync(path.join(PKG_ROOT, "dist", "app", "index.html"))) throw new Error("build first: npm run build");
  mkdirSync(SHOTS, { recursive: true });
  root = mkdtempSync(path.join(tmpdir(), "draum-studio-scene-"));
  cpSync(path.join(PKG_ROOT, "examples", "chest-run"), root, { recursive: true, filter: (f) => !f.includes(`${path.sep}.draum`) });
  server = await startServer({ root, watch: true });
  browser = await chromium.launch({ args: glArgs() });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/status of 409/.test(m.text()) && consoleErrors.push(m.text()));
  page.on("response", (r) => r.url().includes("/api/scene/edit") && r.status() === 409 && conflicts++);
  await page.goto(server.url);
  await page.waitForFunction(() => !!(document.querySelector(".game iframe.live") as HTMLIFrameElement | null)?.contentWindow?.draum?.engine.tree, null, { timeout: 30_000 });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

describe("the scene editor", () => {
  it("Edit mode runs the scene held at tick 0 with the editor on", async () => {
    await page.waitForTimeout(300);
    expect(await live((a) => a.status().tick)).toBeGreaterThan(0);
    await page.click('header .switch button[data-mode="edit"]');
    expect(await live((a) => ({ enabled: a.editor!.enabled, tick: a.status().tick, hold: a.status().hold, scene: a.engine.tree!.currentPath }))).toEqual({ enabled: true, tick: 0, hold: true, scene: SCENE });
    await page.waitForTimeout(300);
    expect(await live((a) => a.status().tick)).toBe(0);
    await expect.poll(() => page.locator("header .edit-scene").inputValue()).toBe(SCENE);
  });

  it("selects the Player from the tree and moves it with a gizmo drag: one line of the file changes", async () => {
    await (await row("Player")).click();
    expect(await selectedPath()).toBe("Level/Player");
    await expect.poll(() => page.locator(".edit-inspector h3").textContent()).toBe("Level/Player");
    await page.waitForTimeout(100);
    await shot("gizmo");
    const before = disk();
    // press on the Player's origin (the gizmo's free-move handle) and drag right
    const at = await page.evaluate(() => {
      const f = document.querySelector(".game iframe.live") as HTMLIFrameElement;
      const a = f.contentWindow!.draum!;
      const n = a.engine.tree!.root.getObjectById(a.editor!.selected()!)!;
      const p = n.getWorldPosition(n.position.clone()).project(a.engine.overrideCamera!);
      const r = a.engine.stage.getBoundingClientRect();
      const fr = f.getBoundingClientRect();
      return { x: fr.left + r.left + ((p.x + 1) / 2) * r.width, y: fr.top + r.top + ((1 - p.y) / 2) * r.height };
    });
    await edit(async () => {
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      for (let i = 1; i <= 10; i++) await page.mouse.move(at.x + i * 8, at.y);
      await page.mouse.up();
    });
    const diff = changed(before, disk());
    expect(diff.length).toBe(1);
    expect(diff[0][1]).toBe("  node(Player, { name: 'Player', position: [0, 1, 0], layer: 2, stepHeight: 0.5 }, [");
    const m = /^ {2}node\(Player, \{ name: 'Player', position: \[(-?[\d.]+), 1, 0\], layer: 2, stepHeight: 0\.5 \}, \[$/.exec(diff[0][2] as string);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThan(0.2);
    // the reloaded page shows it there, still selected
    await expect.poll(selectedPath).toBe("Level/Player");
    expect(await live((a) => (a.inspect(a.editor!.selected()!) as unknown as { local: { position: number[] } }).local.position[0])).toBeCloseTo(Number(m![1]), 2);
    await shot("inspector");
  });

  it("renames a node with a double click", async () => {
    const before = disk();
    const water = before.split("\n").findIndex((l) => l.includes("name: 'Water'"));
    await (await row("Water")).dblclick();
    await page.locator(".tree.edit input.rename").fill("Lake");
    await edit(() => page.locator(".tree.edit input.rename").press("Enter"));
    expect(changed(before, disk())).toEqual([[water + 1, before.split("\n")[water], before.split("\n")[water].replace("name: 'Water'", "name: 'Lake'")]]);
    await row("Lake");
  });

  it("adds a Node3D child from the Add node dialog", async () => {
    const before = disk();
    await (await row("Chest")).click({ button: "right" });
    await page.click('.context-menu button[data-act="add"]');
    await page.locator(".modal.add-node .search").fill("Node3D");
    await expect.poll(() => page.locator(".modal.add-node .choice.on").getAttribute("data-name")).toBe("Node3D");
    await shot("add-node");
    await edit(() => page.click('.modal.add-node button[data-action="add"]'));
    const after = disk();
    const added = after.split("\n").filter((l) => !before.split("\n").includes(l));
    expect(added).toEqual(["    node(Node3D, { name: 'Node3D' }),"]);
    const o = outline(after, SCENE);
    const chest = Object.values(o.calls).find((c) => c.type.text === "Chest")!;
    const last = chest.children.items.at(-1)!;
    expect(last.kind === "call" && o.calls[last.id].type.text).toBe("Node3D");
    await row("Node3D");
    await expect.poll(selectedPath).toBe("Level/Chest/Node3D");
  });

  it("duplicates a coin and deletes the copy, back to the same text", async () => {
    const before = disk();
    const coins = (t: string) => t.split("\n").filter((l) => l.includes("node(coin, ")).length;
    expect(coins(before)).toBe(14);
    await (await row("Coin", 2)).click({ button: "right" });
    await edit(() => page.click('.context-menu button[data-act="duplicate"]'));
    const dup = disk();
    expect(coins(dup)).toBe(15);
    // the copy is the third coin's line again, right after it
    const lines = dup.split("\n");
    const third = before.split("\n").filter((l) => l.includes("node(coin, "))[2];
    const at = lines.indexOf(third);
    expect(lines[at + 1]).toBe(third);
    lines.splice(at + 1, 1);
    expect(lines.join("\n")).toBe(before);
    // the copy is selected: delete it from its context menu
    await page.waitForFunction(() => !!document.querySelector(".tree.edit .row.sel[data-name='Coin']"));
    await page.locator(".tree.edit .row.sel").click({ button: "right" });
    await edit(() => page.click('.context-menu button[data-act="delete"]'));
    expect(disk()).toBe(before);
  });

  it("reparents a node by dragging it onto another in the tree", async () => {
    const before = disk();
    // open the Chest to show its new child, and drop it on the Player (the row right below; Chromium starts an HTML
    // drag where the press was in the layout after Playwright scrolls to the target, so both stay in view)
    await (await row("Chest")).locator(".twisty").click();
    const node = await row("Node3D");
    await node.scrollIntoViewIfNeeded();
    await edit(async () => node.dragTo(await row("Player")));
    const after = disk();
    const o = outline(after, SCENE);
    const moved = Object.values(o.calls).find((c) => c.props.entries.some((e) => e.key === "name" && e.value === "Node3D"))!;
    expect(o.calls[moved.parent!].props.entries.find((e) => e.key === "name")!.value).toBe("Player");
    // the same line, now the Player's last child; every other line as it was
    const line = "    node(Node3D, { name: 'Node3D' }),";
    const without = (t: string) => t.split("\n").filter((l) => l !== line);
    expect(after.split("\n").filter((l) => l === line).length).toBe(1);
    expect(without(after)).toEqual(without(before));
    await row("Node3D");
    expect(await live((a) => (a.inspect(a.engine.tree!.find("Node3D")!.id) as unknown as { path: string }).path)).toBe("Level/Player/Node3D");
  });

  it("reorders by dropping on the top or bottom edge of a row: before or after it", async () => {
    const before = disk();
    const rocks = (t: string) => t.split("\n").filter((l) => l.includes("name: 'Rock'")).map((l) => /position: \[(-?[\d.]+),/.exec(l)![1]);
    expect(rocks(before)).toEqual(["-2", "25", "53"]);
    // the last rock onto the top edge of the first: it goes before it
    const first = await row("Rock", 0);
    await first.scrollIntoViewIfNeeded();
    const box = (await first.boundingBox())!;
    await edit(async () => (await row("Rock", 2)).dragTo(first, { targetPosition: { x: 30, y: 2 } }));
    expect(rocks(disk())).toEqual(["53", "-2", "25"]);
    // and back onto the bottom edge of the last one: after it, the file as it was
    const last = await row("Rock", 2);
    await edit(async () => (await row("Rock", 0)).dragTo(last, { targetPosition: { x: 30, y: box.height - 2 } }));
    expect(disk()).toBe(before);
  });

  it("attaches a script, then undo and redo restore the exact texts", async () => {
    const before = disk();
    await (await row("Lake")).click({ button: "right" });
    await edit(() => page.click('.context-menu button[data-act="script"]'));
    const script = disk("scripts/lake.js");
    expect(script).toContain("import { MeshInstance3D } from 'draum';");
    expect(script).toContain("export class Lake extends MeshInstance3D {");
    const after = disk();
    expect(after).toContain("import { Lake } from '../scripts/lake.js';");
    expect(after).toContain("  node(Lake, { name: 'Lake', mesh: new THREE.PlaneGeometry(220, 80, 110, 40).rotateX(-Math.PI / 2), shader: 'shaders/water.shader.js', position: [30, -4.5, -20] }),");
    expect(after.split("\n").length).toBe(before.split("\n").length + 1);
    await expect.poll(() => page.locator('.tree.edit .row[data-name="Lake"] .ty').textContent()).toBe("Lake");

    await edit(() => page.click('header button[data-action="undo"]'));
    expect(disk()).toBe(before);
    await edit(() => page.click('header button[data-action="redo"]'));
    expect(disk()).toBe(after);
  });

  it("shows a helper-made ground piece as not editable, with why and a link to its source", async () => {
    const ground = await row("Ground1");
    expect(await ground.getAttribute("class")).toContain("locked");
    expect(await ground.getAttribute("title")).toBe("made in a loop or a helper function");
    await ground.click();
    await expect.poll(() => page.locator(".edit-inspector .locked-why").textContent()).toContain("made in a loop or a helper function");
    const line = disk().split("\n").findIndex((l) => l.includes("return node(StaticBody3D, { name, position")) + 1;
    expect(await page.locator(".edit-inspector .sub a.src").textContent()).toBe(`${SCENE}:${line}`);
    await page.locator(".edit-inspector .locked-why a.src", { hasText: "Open source" }).click();
    await expect.poll(() => page.locator('.dock.centre nav button[data-tab="script"]').getAttribute("class")).toBe("on");
    await page.click('.dock.centre nav button[data-tab="game"]');
    // a node inside a sub-scene names it
    const coinChild = page.locator('.tree.edit .row[data-name="Model"]').first();
    await page.locator('.tree.edit .row[data-name="Coin"]').first().locator(".twisty").click();
    expect(await coinChild.getAttribute("title")).toContain("inside");
  });

  it("a click on a coin in the view selects the coin (the instance the file places), not a part inside it", async () => {
    const at = await onScreen("Coin", 1);
    await page.mouse.click(at.x, at.y);
    await expect.poll(() => page.locator(".edit-inspector h3").textContent()).toBe("Level/Coin");
    expect(await page.locator(".edit-inspector .locked-why").count()).toBe(0);
    expect(await page.locator(".edit-inspector .sub a.src").first().textContent()).toBe(`${SCENE}:${disk().split("\n").indexOf(lineWith("position: [5, 1, 0]")) + 1}`);
  });

  it("follows a write from outside (the agent) while editing, and retries an edit that met it once", async () => {
    // the agent adds a node: the tree shows it, editable
    const before = disk();
    const agent = before.replace("  node(FollowCamera, { name: 'Camera', fov: 45 }),\n", "  node(FollowCamera, { name: 'Camera', fov: 45 }),\n  node(Node3D, { name: 'FromAgent', position: [2, 0, 0] }),\n");
    expect(agent).not.toBe(before);
    await edit(async () => writeFileSync(path.join(root, SCENE), agent));
    const r = await row("FromAgent");
    await expect.poll(() => r.getAttribute("class")).toContain("editable");

    // a rename typed while the agent writes the file again: the first write meets a changed file (409), the editor
    // reads it again and applies the rename to the same node
    await (await row("Lake")).dblclick();
    await page.locator(".tree.edit input.rename").fill("Pond");
    const agent2 = disk().replace("// ---- the knight ----", "// ---- the knight (agent) ----");
    const n = conflicts;
    await edit(async () => {
      agentWrites(agent2);
      await page.locator(".tree.edit input.rename").press("Enter");
    });
    expect(conflicts).toBe(n + 1);
    expect(disk()).toBe(agent2.replace("name: 'Lake'", "name: 'Pond'"));
  });

  it("an edit that meets the agent's write after it moved lines goes to the node the person picked", async () => {
    const third = lineWith("position: [7, 1, 0]");
    await (await row("Coin", 2)).click();
    await expect.poll(() => page.locator(".edit-inspector .sub a.src").first().textContent()).toBe(`${SCENE}:${disk().split("\n").indexOf(third) + 1}`);
    const x = prop("position").locator(".axis.x input.field");
    await x.fill("99");
    // the agent puts a line above the coins: every coin moves one line down, the second one onto the third's old line
    const agent = disk().replace("  // ---- coins ----\n", "  // ---- coins ----\n  // (agent) placed by hand\n");
    const n = conflicts;
    await edit(async () => {
      agentWrites(agent);
      await x.press("Enter");
    });
    expect(conflicts).toBe(n + 1);
    expect(disk()).toBe(agent.replace(third, third.replace("position: [7, 1, 0]", "position: [99, 1, 0]")));
    // still that coin, one line down
    await expect.poll(() => page.locator(".edit-inspector .sub a.src").first().textContent()).toBe(`${SCENE}:${disk().split("\n").indexOf(lineWith("position: [99, 1, 0]")) + 1}`);
    await expect.poll(() => x.inputValue()).toBe("99");
  });

  it("an edit whose node the agent removed meanwhile is not applied, and says so", async () => {
    await (await row("Rock", 1)).click();
    await expect.poll(() => prop("position").locator(".axis.x input.field").inputValue()).toBe("25");
    const x = prop("position").locator(".axis.x input.field");
    await x.fill("12");
    const rock = `${lineWith("position: [25, 0.1, -1.4]")}\n`;
    const agent = disk().replace(rock, "");
    expect(agent).not.toBe(disk());
    const n = conflicts;
    await edit(async () => {
      agentWrites(agent);
      await x.press("Enter");
    });
    expect(conflicts).toBe(n + 1);
    expect(disk()).toBe(agent);
    await expect.poll(notice).toContain("was not applied");
  });

  it("a value typed in the inspector while the agent writes stays typed, and goes to the same node", async () => {
    await (await row("Rock")).click();
    const x = prop("position").locator(".axis.x input.field");
    await expect.poll(() => x.inputValue()).toBe("-2");
    await x.fill("4");
    const agent = disk().replace("// ---- the knight (agent) ----", "// ---- the knight (agent, again) ----");
    expect(agent).not.toBe(disk());
    // the page reloads while the field has the keys: it keeps them and the text
    await edit(async () => agentWrites(agent));
    expect(await x.inputValue()).toBe("4");
    expect(await page.evaluate(() => document.activeElement?.closest("tr")?.getAttribute("data-key"))).toBe("position");
    const rock = lineWith("position: [-2, 0.1, 1.2]");
    await edit(() => x.press("Enter"));
    expect(changed(agent, disk())).toEqual([[agent.split("\n").indexOf(rock) + 1, rock, rock.replace("position: [-2,", "position: [4,")]]);
  });

  it("undo after the agent changed the file says it is no longer possible, and writes nothing", async () => {
    const agent = disk().replace("// ---- the knight (agent, again) ----", "// ---- the knight ----");
    await edit(async () => agentWrites(agent));
    await page.click('header button[data-action="undo"]');
    await expect.poll(notice).toContain("undo is no longer possible");
    await page.waitForTimeout(300);
    expect(disk()).toBe(agent);
  });

  it("edit keys act in the view and the tree, not in the other panels", async () => {
    await (await row("Rock")).click();
    const before = disk();
    expect(await tool()).toBe("move");
    // the Files tab and the Script tab have the keys: Backspace, Delete, Ctrl+D and E do nothing to the scene
    await page.click('.dock.left nav button[data-tab="files"]');
    for (const k of ["Backspace", "Delete", "Control+d", "e"]) await page.keyboard.press(k);
    await page.click('.dock.centre nav button[data-tab="script"]');
    for (const k of ["Backspace", "Control+d", "r"]) await page.keyboard.press(k);
    await page.click('.dock.centre nav button[data-tab="game"]');
    await page.click('.dock.left nav button[data-tab="scene"]');
    // a checkbox in the Inspector has them: only undo and redo would act there
    await (await row("DirectionalLight3D")).click();
    await prop("shadows").locator('input[type="checkbox"]').focus();
    for (const k of ["Backspace", "Delete", "Control+d", "e"]) await page.keyboard.press(k);
    await page.waitForTimeout(600);
    expect(disk()).toBe(before);
    expect(await tool()).toBe("move");
    // the tree has the keys after a click on a row: E rotates, Ctrl+D duplicates, Delete removes the copy
    await (await row("Rock")).click();
    await page.keyboard.press("e");
    expect(await tool()).toBe("rotate");
    await edit(() => page.keyboard.press("Control+d"));
    expect(disk().split("\n").filter((l) => l.includes("name: 'Rock'")).length).toBe(3);
    await edit(() => page.keyboard.press("Delete"));
    expect(disk()).toBe(before);
    // and so does the view after a click in it (here on the sky: nothing selected)
    const stage = (await page.locator(".game iframe.live").boundingBox())!;
    await page.mouse.click(stage.x + 30, stage.y + 30);
    await page.keyboard.press("w");
    expect(await tool()).toBe("move");
  });

  it("inspector widgets write what they show: number, boolean, color, select, src, params and a scrubbed vector", async () => {
    // number
    await (await row("Lift")).click();
    let before = disk();
    await prop("period").locator("input.field").fill("5");
    await edit(() => prop("period").locator("input.field").press("Enter"));
    expect(changed(before, disk()).map((d) => d[2])).toEqual([lineWith("name: 'Lift'", before).replace("period: 4", "period: 5")]);
    // boolean
    await (await row("DirectionalLight3D")).click();
    before = disk();
    await edit(() => prop("shadows").locator('input[type="checkbox"]').uncheck());
    expect(changed(before, disk()).map((d) => d[2])).toEqual([lineWith("node(DirectionalLight3D", before).replace("shadows: true", "shadows: false")]);
    // color
    await openRow("Chest");
    await childRow("Chest", "Shine").click();
    before = disk();
    await prop("color").locator(".color input.field").fill("#ff8800");
    await edit(() => prop("color").locator(".color input.field").press("Enter"));
    expect(changed(before, disk()).map((d) => d[2])).toEqual([lineWith("name: 'Shine'", before).replace("'#ffd27a'", "'#ff8800'")]);
    // select (a collision shape's shape)
    await childRow("Chest", "CollisionShape3D").click();
    before = disk();
    await edit(() => prop("shape").locator("select").selectOption("sphere"));
    expect(changed(before, disk()).map((d) => d[2])).toEqual(["    node(CollisionShape3D, { shape: 'sphere', size: [3, 3, 4], position: [0, 1.5, 0] }),"]);
    // src: a file picker over the game's assets
    await childRow("Chest", "Model").click();
    await expect.poll(() => prop("src").locator("select option").allTextContents()).toEqual(["assets/chest.asset.js", "assets/coin.asset.js", "assets/knight.asset.js"]);
    before = disk();
    await edit(() => prop("src").locator("select").selectOption("assets/coin.asset.js"));
    expect(changed(before, disk()).map((d) => d[2])).toEqual([lineWith("assets/chest.asset.js", before).replace("assets/chest.asset.js", "assets/coin.asset.js")]);
    await edit(() => page.click('header button[data-action="undo"]'));
    expect(disk()).toBe(before);
    // params, from the asset's params schema
    await expect.poll(() => page.locator('.edit-inspector .params tr[data-param="width"] input.field').inputValue()).toBe("1.4");
    await page.waitForTimeout(200);
    await shot("inspector-params");
    await page.locator('.edit-inspector .params tr[data-param="width"] input.field').fill("1.6");
    await edit(() => page.locator('.edit-inspector .params tr[data-param="width"] input.field').press("Enter"));
    expect(changed(before, disk()).map((d) => d[2])).toEqual([lineWith("assets/chest.asset.js", before).replace("params: { width: 1.4,", "params: { width: 1.6,")]);
    // a vector, scrubbed: drag the y handle 20 px right (0.01 per 2 px)
    await (await row("Rock")).click();
    before = disk();
    const handle = (await prop("position").locator(".axis.y .scrub").boundingBox())!;
    await edit(async () => {
      await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
      await page.mouse.down();
      await page.mouse.move(handle.x + handle.width / 2 + 20, handle.y + handle.height / 2, { steps: 5 });
      await page.mouse.up();
    });
    expect(changed(before, disk()).map((d) => d[2])).toEqual([lineWith("position: [4, 0.1, 1.2]", before).replace("position: [4, 0.1, 1.2]", "position: [4, 0.2, 1.2]")]);
  });

  it("values the file does not write are read-only; a declared prop can be written, and a script that sets it in ready() is named", async () => {
    await (await row("Player")).click();
    // the body's state now is shown, not edited (writing it in the file takes the ✎ button); what ready() made is the game's
    await expect.poll(() => prop("velocity").count()).toBe(1);
    expect(await prop("velocity").locator("input").count()).toBe(0);
    // the body's own state is private (_onFloor …) and never listed
    expect(await prop("onFloor").count()).toBe(0);
    expect(await prop("model").locator(".ro").textContent()).toContain("Model");
    expect(await prop("model").locator("input, select, button.write").count()).toBe(0);
    // authored values have widgets; a declared prop not in the file has the write button
    expect(await prop("stepHeight").locator("input.field").count()).toBe(1);
    expect(await prop("rotation").locator("button.write").count()).toBe(1);
    await shot("inspector-readonly");
    // the camera's position is not in the file, and FollowCamera.ready() places it
    await (await row("Camera")).click();
    const before = disk();
    await prop("position").locator("button.write").click();
    const x = prop("position").locator(".axis.x input.field");
    await x.fill("50");
    await edit(() => x.press("Enter"));
    const [[, was, now]] = changed(before, disk());
    expect(was).toBe("  node(FollowCamera, { name: 'Camera', fov: 45 }),");
    expect(now).toMatch(/^ {2}node\(FollowCamera, \{ name: 'Camera', fov: 45, position: \[50, -?[\d.]+, -?[\d.]+\] \}\),$/);
    await expect.poll(notice).toContain("a script sets position in ready()");
    await edit(() => page.click('header button[data-action="undo"]'));
    expect(disk()).toBe(before);
  });

  it("Instance scene does not offer a scene that imports the edited one", async () => {
    await page.selectOption("header .edit-scene", "scenes/coin.scene.js");
    await page.waitForFunction(() => document.querySelector(".tree.edit")?.getAttribute("data-scene") === "scenes/coin.scene.js" && !!document.querySelector('.tree.edit .row.editable[data-name="Model"]'), null, { timeout: 20_000 });
    await page.locator(".tree.edit .row.editable").first().click({ button: "right" });
    await page.click('.context-menu button[data-act="instance"]');
    await expect.poll(() => page.locator(".modal.add-node .cyclic").textContent()).toContain("level1");
    expect(await page.locator(".modal.add-node .choice").evaluateAll((c) => c.map((x) => (x as HTMLElement).dataset.name))).toEqual(["checkpoint"]);
    await shot("instance-scene");
    await page.keyboard.press("Escape");
    await page.selectOption("header .edit-scene", SCENE);
    await page.waitForFunction((s) => document.querySelector(".tree.edit")?.getAttribute("data-scene") === s && !!document.querySelector('.tree.edit .row[data-name="Player"]'), SCENE, { timeout: 20_000 });
    await quiet();
  });

  it("Attach script on a node that has a script extends that script and keeps what it does", async () => {
    const before = disk();
    await (await row("Player")).click({ button: "right" });
    await edit(() => page.click('.context-menu button[data-act="script"]'));
    const script = disk("scripts/player_script.js");
    expect(script).toContain("import { Player } from './player.js';");
    expect(script).toContain("export class PlayerScript extends Player {");
    expect(script).toContain("super.ready();");
    expect(script).toContain("super.physicsProcess(dt);");
    // the call's type, and its import after the last one; every other line as it was
    const line = "import { PlayerScript } from '../scripts/player_script.js';";
    const lines = disk().split("\n");
    expect(lines.indexOf(line)).toBe(before.split("\n").findLastIndex((l) => l.startsWith("import ")) + 1);
    expect(lines.filter((l) => l !== line).join("\n")).toBe(before.replace("  node(Player, { name: 'Player',", "  node(PlayerScript, { name: 'Player',"));
    await expect.poll(() => page.locator('.tree.edit .row[data-name="Player"] .ty').textContent()).toBe("PlayerScript");
  });

  it("Play mode runs the game again", async () => {
    await page.click('header .switch button[data-mode="play"]');
    expect(await live((a) => ({ enabled: a.editor!.enabled, hold: a.status().hold }))).toEqual({ enabled: false, hold: false });
    await page.waitForTimeout(400);
    expect(await live((a) => a.status().tick)).toBeGreaterThan(5);
    expect(await page.locator(".tree.edit").count()).toBe(0);
    // the Player (now PlayerScript) runs its script: it lands on the ground
    await expect.poll(() => live((a) => (a.engine.tree!.find("Player") as unknown as { isOnFloor(): boolean }).isOnFloor())).toBe(true);
    expect(errors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  it("Play chosen while a page reloads runs the game on the page that loads", async () => {
    await page.click('header .switch button[data-mode="edit"]');
    await quiet();
    const key = await pageKey();
    agentWrites(disk().replace("// ---- the knight ----", "// ---- the knight (last) ----"));
    await page.waitForFunction(() => document.querySelectorAll(".game iframe").length > 1, null, { timeout: 10_000 });
    await page.click('header .switch button[data-mode="play"]');
    await page.waitForFunction(
      (k) => {
        const f = document.querySelector(".game iframe.live") as HTMLIFrameElement | null;
        return document.querySelectorAll(".game iframe").length === 1 && !!f && f.src !== k && !!f.contentWindow?.draum?.engine.tree;
      },
      key,
      { timeout: 20_000 },
    );
    await page.waitForTimeout(400);
    expect(await live((a) => ({ editor: a.editor!.enabled, hold: a.status().hold, scene: a.engine.tree!.currentPath }))).toEqual({ editor: false, hold: false, scene: SCENE });
    expect(await live((a) => a.status().tick)).toBeGreaterThan(5);
    expect(await page.locator('header .switch button[data-mode="play"]').getAttribute("class")).toBe("on");
    expect(errors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
