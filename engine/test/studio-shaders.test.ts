import { cpSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PKG_ROOT } from "../src/node/paths.ts";
import { glArgs } from "../src/node/renderer.ts";
import { startServer, type Running } from "../src/node/server.ts";

/**
 * Shader params in the studio's inspectors, on a copy of test/fixtures/shaders: in Edit mode a node's shader params
 * are widgets from the shader's specs (shorthands and texture params too) that write the node's `params` prop; in
 * Play mode they set the node's params in the running game and write nothing.
 */

let root: string;
let server: Running;
let browser: Browser;
let page: Page;
const errors: string[] = [];

const disk = (p: string) => readFileSync(path.join(root, p), "utf8");
const lineWith = (file: string, text: string) => disk(file).split("\n").find((l) => l.includes(text))!;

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

/** Waits for a live page (another than `old`, when given) in edit mode with the scene, held at tick 0, nothing being written. */
async function editing(scene: string, old?: string) {
  await page.waitForFunction(
    ([s, k]) => {
      const f = document.querySelector(".game iframe.live") as HTMLIFrameElement | null;
      const a = f?.contentWindow?.draum;
      const busy = [...document.querySelectorAll("header .edit-tools .dim")].some((e) => e.textContent === "writing…");
      return document.querySelectorAll(".game iframe").length === 1 && f!.src !== k && !!a?.editor?.enabled && a.engine.tree?.currentPath === s && a.status().tick === 0 && !busy;
    },
    [scene, old ?? null] as const,
    { timeout: 20_000 },
  );
  await page.waitForTimeout(300);
}

/** The Edit tree's row of a node, once it maps to the live page's node. */
async function row(name: string) {
  await page.waitForFunction(
    (n) => {
      const r = document.querySelector(`.tree.edit .row[data-name="${n}"]`) as HTMLElement | null;
      const a = (document.querySelector(".game iframe.live") as HTMLIFrameElement).contentWindow!.draum!;
      return !!r && (a.engine.tree!.root.getObjectById(Number(r.dataset.id)) as { name?: string } | undefined)?.name === n;
    },
    name,
    { timeout: 10_000 },
  );
  return page.locator(`.tree.edit .row[data-name="${name}"]`);
}

const param = (k: string) => page.locator(`.edit-inspector .params tr[data-param="${k}"]`);

beforeAll(async () => {
  if (!existsSync(path.join(PKG_ROOT, "dist", "app", "index.html"))) throw new Error("build first: npm run build");
  root = mkdtempSync(path.join(tmpdir(), "draum-studio-shaders-"));
  cpSync(path.join(PKG_ROOT, "test", "fixtures", "shaders"), root, { recursive: true, filter: (f) => !f.includes(`${path.sep}.draum`) });
  server = await startServer({ root, watch: true });
  browser = await chromium.launch({ args: glArgs() });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(server.url);
  await page.waitForFunction(() => ((document.querySelector(".game iframe.live") as HTMLIFrameElement | null)?.contentWindow?.draum?.status().tick ?? 0) > 10, null, { timeout: 30_000 });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

describe("shader params in the inspector", () => {
  it("in Play mode set the node's params in the running game and write nothing", async () => {
    const before = disk("scenes/plane.scene.js");
    await page.locator('.tree .row:has(.nm:text-is("Water"))').first().click();
    const rows = page.locator(".inspector .shader-params tr[data-param]");
    await expect.poll(() => rows.evaluateAll((trs) => trs.map((t) => t.getAttribute("data-param")))).toEqual(["deep", "shallow", "speed", "bands"]);
    // bands from wave.params.json, the others their defaults
    expect(await page.locator('.shader-params tr[data-param="bands"] input.field').inputValue()).toBe("8");
    expect(await page.locator('.shader-params tr[data-param="deep"] .color input.field').inputValue()).toBe("#0a3d62");
    const tick = await live((a) => a.status().tick);
    await page.locator('.shader-params tr[data-param="bands"] input.field').fill("3");
    await page.locator('.shader-params tr[data-param="bands"] input.field').press("Enter");
    await expect
      .poll(() => live((a) => (a.engine.tree!.find("Water") as unknown as { object: { material: { uniforms: { uBands: { value: number } } } } }).object.material.uniforms.uBands.value))
      .toBe(3);
    expect(await live((a) => ({ ...(a.engine.tree!.find("Water") as unknown as { params: Record<string, unknown> }).params }))).toEqual({ bands: 3 });
    // the same run, further on, and the file as it was
    await expect.poll(() => live((a) => a.status().tick)).toBeGreaterThan(tick);
    expect(disk("scenes/plane.scene.js")).toBe(before);
  });

  it("in Edit mode are widgets from the shader's specs that write the node's params", async () => {
    await page.click('header .switch button[data-mode="edit"]');
    await editing("scenes/plane.scene.js");
    await (await row("Water")).click();
    await expect.poll(() => param("bands").locator("input.field").inputValue()).toBe("8");
    const key = await pageKey();
    await param("bands").locator("input.field").fill("12");
    await param("bands").locator("input.field").press("Enter");
    await expect.poll(() => lineWith("scenes/plane.scene.js", "name: 'Water'")).toBe(
      "  node(MeshInstance3D, { name: 'Water', mesh: { shape: 'plane', size: [4, 4] }, shader: 'shaders/wave.shader.js', params: { bands: 12 } }),",
    );
    await editing("scenes/plane.scene.js", key);
    expect(await live((a) => (a.engine.tree!.find("Water") as unknown as { object: { material: { uniforms: { uBands: { value: number } } } } }).object.material.uniforms.uBands.value)).toBe(12);
  });

  it("read shorthand specs, and pick a texture param's image", async () => {
    await page.selectOption("header .edit-scene", "scenes/textures.scene.js");
    await editing("scenes/textures.scene.js");
    // its shader prop is a variable of the scene file: the node's value names the shader
    await (await row("Default")).click();
    // tint and grid are bare defaults in the shader's params: a colour and a boolean
    await expect.poll(() => param("tint").locator(".color input.field").inputValue()).toBe("#ffffff");
    expect(await param("grid").locator('input[type="checkbox"]').isChecked()).toBe(false);
    // the texture: the game's images
    expect(await param("map").locator("select option").allTextContents()).toEqual(["textures/checker.png", "textures/grid.png", "textures/stripes.png"]);
    expect(await param("map").locator("select").inputValue()).toBe("textures/checker.png");
    const key = await pageKey();
    await param("map").locator("select").selectOption("textures/grid.png");
    await expect.poll(() => lineWith("scenes/textures.scene.js", "name: 'Default'")).toContain("params: { map: 'textures/grid.png' }");
    await editing("scenes/textures.scene.js", key);
    // a texture param of null: the empty choice
    await (await row("None")).click();
    await expect.poll(() => param("map").locator("select").inputValue()).toBe("");
    expect(errors).toEqual([]);
  });
});
