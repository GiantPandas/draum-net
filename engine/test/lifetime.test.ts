import { cpSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runJob, type Job, type JobResult } from "../src/node/jobs.ts";
import { PKG_ROOT } from "../src/node/paths.ts";
import { startServer, type Running } from "../src/node/server.ts";

/**
 * Scene lifetime, on copies of test/fixtures/habits and test/fixtures/lifetime. Repeating things (intervals, listeners,
 * signal connections) stop when the node that made them leaves the tree; one-shots (setTimeout, tree.after) belong to
 * the scene; a scene change removes what the scene added to tree.scene and the page's body and puts the HUD back;
 * autoloads keep everything.
 */

const FIXTURES = path.join(PKG_ROOT, "test", "fixtures");
type JobInput = Job extends infer J ? (J extends Job ? Omit<J, "cwd"> : never) : never;

interface Summary {
  ticks: number;
  prints: { t: number; text: string }[];
  scenes: { t: number; text: string }[];
  errors: { message: string; at?: string; count: number; during?: string; node?: string }[];
  nodes: { path: string; fields?: Record<string, unknown> }[];
  ui: Record<string, string>;
}

/** A copy of a fixture game with a server on it. */
async function open(name: string) {
  const root = mkdtempSync(path.join(tmpdir(), `draum-${path.basename(name)}-`));
  cpSync(path.join(FIXTURES, name), root, { recursive: true });
  const server: Running = await startServer({ root });
  const job = (j: JobInput): Promise<JobResult> => runJob({ renderer: server.renderer, root }, { cwd: root, ...j } as Job);
  /** The summary in a run's trace file. */
  const summary = async (j: JobInput): Promise<Summary> => {
    const r = await job(j);
    const file = r.files!.find((f) => f.endsWith(".json"))!;
    return JSON.parse(readFileSync(path.join(root, file), "utf8")).summary;
  };
  return { server, summary, close: () => server.close() };
}

const texts = (s: Summary) => s.prints.map((p) => p.text);
const fields = (s: Summary, p: string) => s.nodes.find((n) => n.path === p)!.fields!;

describe("the habit probes", () => {
  it("verify_v1: the reload puts the HUD back and cancels the scene's tree.after", async () => {
    const g = await open("habits/verify_v1");
    try {
      const s = await g.summary({ kind: "run", seconds: 2 });
      expect(s.errors).toEqual([]);
      expect(texts(s)).toEqual(["ready at 0.00 HUD #coins before set: 0 #win display: none", "ready at 0.50 HUD #coins before set: 0 #win display: none"]);
      expect(texts(s).some((t) => t.includes("after(1) fired"))).toBe(false);
    } finally {
      await g.close();
    }
  });

  it("h07_dom: the div a scene added to the body goes, and #coins is 0 again", async () => {
    const g = await open("habits/h07_dom");
    try {
      const s = await g.summary({ kind: "run", seconds: 1.5 });
      expect(s.errors).toEqual([]);
      expect(texts(s)).toEqual(["ready at 0.00 #coins = 0 | #msg divs in body: 0", "ready at 0.60 #coins = 0 | #msg divs in body: 0"]);
    } finally {
      await g.close();
    }
  });

  it("h09_mesh: a torus added to tree.scene goes with its scene", async () => {
    const g = await open("habits/h09_mesh");
    try {
      const s = await g.summary({ kind: "run", seconds: 1.5 });
      expect(s.errors).toEqual([]);
      expect(texts(s)).toEqual(["ready at 0.00 toruses in tree.scene: 1", "ready at 0.25 toruses in tree.scene: 1", "ready at 0.50 toruses in tree.scene: 1"]);
    } finally {
      await g.close();
    }
  });

  it("h04_keydown: a keydown listener goes with the node that added it, so reloads do not pile them up", async () => {
    const g = await open("habits/h04_keydown");
    try {
      const s = await g.summary({ kind: "run", seconds: 1.5, scene: "scenes/leak.scene.js" });
      expect(s.errors).toEqual([]);
      expect(texts(s).map((t) => Number(t.split(": ")[1]))).toEqual([1, 2, 3, 4, 5, 6]);
    } finally {
      await g.close();
    }
  });
});

describe("the lifetime fixture", () => {
  it("an autoload's interval, listener, HUD element, text, body element and tree.scene object survive reloads; the scene's go", async () => {
    const g = await open("lifetime");
    try {
      const s = await g.summary({ kind: "run", seconds: 2 });
      expect(s.errors).toEqual([]);
      // #coins and #win as ui.html has them; #best keeps the autoload's 5 over the scene's 9; #music (data-keep)
      // keeps the scene's "on"; the data-keep element the scene added stays, the other one goes; the connection each
      // new Echo made in its constructor (before the old scene was cleaned up) comes in with it
      const after = (gen: number, t: string) =>
        `ready ${gen} at ${t}: #coins 0 #best 5 #win none #music on panel true keep 1 scratch false badge true toasts 0 Halo 1 Spark 0 pings ${gen + 1}/${gen + 1} held true echo 1`;
      expect(texts(s)).toEqual([
        "ready 0 at 0.00: #coins 0 #best 5 #win none #music off panel true keep 0 scratch false badge true toasts 0 Halo 1 Spark 0 pings 1/1 held true echo 1",
        after(1, "0.50"),
        after(2, "1.00"),
      ]);
      // the interval ran through both reloads: every 6 ticks from tick 6 to 114
      expect(fields(s, "Keeper")).toMatchObject({ beats: 19, pings: 3 });
      // the autoload wrote through the #coins it held at 1.25 s, after the reloads: the visible element shows it
      expect(s.ui).toMatchObject({ "#coins": "held", "#best": "5", "#music": "on", "#panel": "built by the autoload", "#keep": "kept" });
    } finally {
      await g.close();
    }
  });

  it("counts what it cleaned up, and a new start removes everything the old tree recorded", async () => {
    const g = await open("lifetime");
    try {
      const r = await g.server.renderer.session((page) =>
        page.evaluate(async () => {
          const a = window.draum!;
          await a.start({});
          await a.advance(1.5);
          const cleanup = { ...a.engine.tree!.cleanup };
          const old = a.engine.tree!.find("Keeper") as unknown as { pings: number };
          const oldPings = old.pings;
          await a.start({});
          // the new Level's ready pinged once
          window.dispatchEvent(new Event("lifetime-ping"));
          const keeper = a.engine.tree!.find("Keeper") as unknown as { pings: number };
          let halos = 0;
          a.engine.tree!.scene.traverse((o) => {
            if (o.name === "Halo") halos++;
          });
          await a.start({ scene: "scenes/nodes.scene.js" });
          await a.advance(2);
          return {
            cleanup,
            nodes: { ...a.engine.tree!.cleanup },
            oldHeard: old.pings - oldPings,
            pings: keeper.pings,
            badges: document.querySelectorAll("#badge").length,
            panels: document.querySelectorAll("#panel").length,
            halos,
          };
        }),
      );
      // two reloads: the Level's listener, the old Echo's own connection, a body element, a tree.scene object and the HUD
      expect(r.cleanup).toEqual({ timers: 0, listeners: 2, signals: 2, sceneObjects: 2, elements: 2, hudRestores: 2, sceneTimers: 0 });
      // the old Keeper's listener and body element went with its tree; the new one's are there once
      expect(r).toMatchObject({ oldHeard: 0, pings: 2, badges: 1, panels: 1, halos: 1 });
      // the freed bullet's interval and the freed ear's connection to the bell
      expect(r.nodes).toEqual({ timers: 1, listeners: 0, signals: 1, sceneObjects: 0, elements: 0, hudRestores: 0, sceneTimers: 0 });
    } finally {
      await g.close();
    }
  });

  it("what a scene's constructors start, add and listen to comes in with the scene and goes at the next change; an autoload's constructor's lasts", async () => {
    const g = await open("lifetime");
    try {
      const s = await g.summary({ kind: "run", seconds: 1.2, scene: "scenes/ctor.scene.js" });
      expect(s.errors).toEqual([]);
      // each Wired's listener, body element and tree.scene object are there once; its interval fired every 3 ticks and
      // its timeout once until the next reload. What its constructor wrote in the HUD shows, its hint once. Radio wired
      // itself in its constructor: its listener, bar, #station text and dial stay. What the old Wired's exitTree added
      // and started went with its scene.
      const at = ["0.00", "0.30", "0.60"];
      expect(texts(s)).toEqual(
        at.flatMap((t, gen) => [
          `wired ${gen} at ${t}: heard 1 divs 1 wires 1 radio heard 1 bar true`,
          `wired ${gen} HUD: #wired gen ${gen} hints hint of gen ${gen} station tuned dial true | byes: divs 0 objects 0 timeouts 0`,
          `wired ${gen} until ${(0.3 * (gen + 1)).toFixed(2)}: interval ${gen ? 6 : 5} timeout 1`,
        ]),
      );
      // Radio's interval (a field) ran through both reloads: every 6 ticks from tick 6 to 66
      expect(fields(s, "Radio")).toMatchObject({ beats: 11, heard: 3 });
    } finally {
      await g.close();
    }
  });

  it("a reload keeps the HUD changes of an autoload's own code and puts back the scene's, also those made inside the autoload's code", async () => {
    const g = await open("lifetime");
    try {
      const s = await g.summary({ kind: "run", seconds: 0.8, scene: "scenes/claims.scene.js" });
      expect(s.errors).toEqual([]);
      // Board wrote #total after the scene, and #top before and after it; it added the class muted, the colour red and
      // #tip. The scene's handler of Board's emit (#over), its listener of Board's event (#lives), the ready of the node
      // Board added (#win), its class, its show, the #hint it took out and the #coins it wrote after Board's node moved
      // into the scene all go. Board wrote #sum after the scene emptied it, and #sum2 before and after the scene
      // emptied it: Board's text is all they show. Board's form values stay, the scene's go.
      expect(texts(s)).toEqual([
        "claims 0 at 0.00: #total 0 | #top 0 | #lives 3 | #coins 0 | #over display: none | #win display: none | #score class score | #banner display: none | #hint true #tip false | #sum 0 #sum2 0 | #vol 1 #mute false #name \"\"",
        "claims 0 before the reload: #total 10 | #top 6 | #lives heard | #coins 7 | #over  | #win  | #score class score gameover muted | #banner color: red; | #hint false #tip true | #sum 10 #sum2 15 | #vol 0.3 #mute true #name \"typed\"",
        "claims 1 at 0.50: #total 10 | #top 6 | #lives 3 | #coins 0 | #over display: none | #win display: none | #score class score muted | #banner display: none; color: red; | #hint true #tip true | #sum 10 #sum2 15 | #vol 0.3 #mute true #name \"\"",
      ]);
    } finally {
      await g.close();
    }
  });

  it("a long scene does not hold what it freed or took out, and a node that comes back keeps the connections of nodes still in", async () => {
    const g = await open("lifetime");
    try {
      const r = await g.server.renderer.session(async (page) => {
        await page.evaluate(async () => {
          const a = window.draum!;
          await a.start({ scene: "scenes/spawn.scene.js" });
          await a.advance(2);
        });
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("HeapProfiler.collectGarbage");
        await cdp.send("HeapProfiler.collectGarbage");
        return page.evaluate(() => {
          type Refs = Record<"enemy" | "raw" | "toast" | "pop", WeakRef<object>[]>;
          const w = window as unknown as { lifetimeRefs: Refs; lifetimeHeard: Record<string, number> };
          const tree = window.draum!.engine.tree!;
          const alive = (list: WeakRef<object>[]) => list.filter((x) => x.deref() !== undefined).length;
          let connections = 0;
          for (const set of (tree as unknown as { connections: Map<unknown, Set<unknown>> }).connections.values()) connections += set.size;
          return {
            spawned: w.lifetimeRefs.enemy.length,
            died: (tree.find("Spawner") as unknown as { died: number }).died,
            alive: { enemies: alive(w.lifetimeRefs.enemy), raw: alive(w.lifetimeRefs.raw), toasts: alive(w.lifetimeRefs.toast), pops: alive(w.lifetimeRefs.pop) },
            connections,
            raw: [...tree._rawOwners.keys()].map((o) => o.name),
            heard: w.lifetimeHeard,
          };
        });
      });
      // 120 enemies, objects, elements and HUD popups with a listener came and went; none is held. Only the autoload
      // Keeper's Halo is recorded.
      expect(r).toEqual({ spawned: 120, died: 120, alive: { enemies: 0, raw: 0, toasts: 0, pops: 0 }, connections: 0, raw: ["Halo"], heard: { Stay: 1, Gone: 0 } });
    } finally {
      await g.close();
    }
  });

  it("a freed player's setTimeout reloads the scene a second later; its this.after does not run", async () => {
    const g = await open("lifetime");
    try {
      const s = await g.summary({ kind: "run", seconds: 3, scene: "scenes/death.scene.js" });
      expect(s.errors).toEqual([]);
      expect(texts(s)).toEqual(["death scene ready at 0.00", "death scene ready at 1.25", "death scene ready at 2.50"]);
    } finally {
      await g.close();
    }
  });

  it("a freed player's one-shot waits for a key to restart: its listener runs, and its connection goes with the scene", async () => {
    const g = await open("lifetime");
    try {
      const s = await g.summary({ kind: "run", seconds: 1.9, scene: "scenes/restart.scene.js" });
      expect(s.errors).toEqual([]);
      // each level heard State's ticks from its game over to the key (ticks 12 to 30 of the level) once, not once more
      // for every level before it
      expect(texts(s)).toEqual([
        "level 0 at 0.00: ticks counted 0",
        "game over 0: press a key",
        "level 1 at 0.50: ticks counted 19",
        "game over 1: press a key",
        "level 2 at 1.00: ticks counted 19",
        "game over 2: press a key",
        "level 3 at 1.50: ticks counted 19",
        "game over 3: press a key",
      ]);
    } finally {
      await g.close();
    }
  });

  it("the HUD an autoload writes in the methods a scene calls, after an await and in its constructor survives reloads", async () => {
    const g = await open("lifetime");
    try {
      const s = await g.summary({ kind: "run", seconds: 1.3, scene: "scenes/state.scene.js" });
      expect(s.errors).toEqual([]);
      // State's methods run as its code: the HUD shows its score and lives, and the pop timer addScore starts outlives
      // the reload (it fires at 0.5 s and 0.9 s). The scene's handler of State's signal goes with each run. Saver wrote
      // #saved after its fetch and #slept after a timer; Radio wrote #station in its constructor.
      const later = (gen: number, t: string) =>
        `run ${gen} at ${t}: points ${10 * gen} left ${3 - gen} (State ${10 * gen} ${3 - gen} pops ${gen - 1} heard ${gen}) saved 42 true slept yes true station tuned true`;
      expect(texts(s)).toEqual([
        "run 0 at 0.00: points 0 left 3 (State 0 3 pops 0 heard 0) saved - false slept - false station tuned true",
        later(1, "0.40"),
        later(2, "0.80"),
        later(3, "1.20"),
      ]);
    } finally {
      await g.close();
    }
  });

  it("an autoload that runs while paused keeps counting on the interval its fields set", async () => {
    const g = await open("lifetime");
    try {
      const s = await g.summary({ kind: "run", seconds: 1.4, scene: "scenes/pause.scene.js" });
      expect(s.errors).toEqual([]);
      expect(texts(s)).toEqual(["paused 1 s: Radio +10 Keeper +0"]);
    } finally {
      await g.close();
    }
  });

  it("a setTimeout that throws after its node left says where it was set, by whom, and when the node left", async () => {
    const g = await open("lifetime");
    try {
      const s = await g.summary({ kind: "run", seconds: 2, scene: "scenes/stale.scene.js" });
      expect(s.errors).toHaveLength(1);
      expect(s.errors[0].message).toBe("TypeError: Cannot read properties of null (reading 'reloadCurrentScene')");
      expect(s.errors[0].during).toMatch(/^a setTimeout set at scripts\/death\.js:\d+:\d+ by Player, which left the tree at 0\.250 s/);
    } finally {
      await g.close();
    }
  });

  it("listener options work as the browser's, and a listener's or handler's error names where it was added", async () => {
    const g = await open("lifetime");
    try {
      const s = await g.summary({ kind: "run", seconds: 0.5, scene: "scenes/options.scene.js" });
      // first dispatch: the signal's, the once and the object (added once) 1 + 1 + 10; after the abort the object
      // 10; after its removal nothing; the bare call's 100
      expect(fields(s, "Opts/Options").n).toBe(122);
      expect(s.errors.map((e) => [e.message, e.during])).toEqual([
        ["listener boom", expect.stringMatching(/^a boom listener added at scripts\/options\.js:\d+:\d+ by Options$/)],
        ["handler bang", expect.stringMatching(/^a bang handler connected at scripts\/options\.js:\d+:\d+ by Options$/)],
      ]);
    } finally {
      await g.close();
    }
  });

  it("a freed bullet's interval stops, a reparented node keeps its own, a freed node's handler stops, and a failing changeScene keeps the scene", async () => {
    const g = await open("lifetime");
    try {
      const s = await g.summary({ kind: "run", seconds: 2, scene: "scenes/nodes.scene.js" });
      // the bullet's interval fired at 0.1, 0.2 and 0.3 s; the mover's every 0.1 s from A, then from B; the ear heard
      // the bell until it left at the end of tick 12; Tally ran every tick, after the failed change at 1 s too
      expect(fields(s, "Nodes/Tally")).toEqual({ bullet: 3, mover: 19, rings: 120, heard: 13, ticks: 120 });
      expect(s.nodes.map((n) => n.path)).toContain("Nodes/B/Mover");
      expect(s.scenes.map((e) => e.text)).toEqual(["scenes/nodes.scene.js"]);
      expect(s.errors).toHaveLength(1);
      expect(s.errors[0].message).toBe('changeScene("scenes/broken.scene.js") failed, so the current scene stays: broken on purpose');
      expect(s.errors[0].at).toMatch(/^scripts\/nodes\.js:\d+:\d+$/);
    } finally {
      await g.close();
    }
  });
});
