import { FolderTree, Gamepad2, ListTree, SlidersHorizontal, SquareCode, StickyNote } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { call, type GameApi, type Inspected, type Note, type Recording, type Status, type TreeEntry } from "./api.ts";
import { FilesPanel, ScriptPanel, useUnsaved, type CodeProps, type OpenRequest } from "./code/index.tsx";
import { Console, StatusBar, type Problem } from "./Console.tsx";
import { Dock } from "./Dock.tsx";
import { freePose, setFreePose, watchOrbits, type FreePose } from "./freecam.ts";
import { GameView, type Frame, type Pick } from "./GameView.tsx";
import { Header, type OnChange, type PlayActions, type StudioMode } from "./Header.tsx";
import { InspectorView } from "./InspectorView.tsx";
import { NotesView, type Box, type Draft } from "./NotesView.tsx";
import { captureEditPage, EditInspector, EditTools, EditTree, leaveEditPage, resumePlayPage, setupEditPage, type EditProps } from "./scene/index.tsx";
import { SceneTree } from "./TreeView.tsx";

interface Picked {
  id: number;
  instance: number | null;
  point: [number, number, number];
}

/** What a reload carries over to the new game page. */
interface Pending {
  rec: Recording | null;
  hold: boolean;
  debug: boolean;
  speed: number;
  free: boolean;
  pose: FreePose | null;
}

type Ready = Awaited<NonNullable<Window["draumReady"]>>;
type LeftTab = "scene" | "files";
type CentreTab = "game" | "script";
type RightTab = "inspect" | "notes";

export function App() {
  /** The live game page's iframe. */
  const frame = useRef<HTMLIFrameElement | null>(null);
  const api = useRef<GameApi | null>(null);
  const pending = useRef<Pending | null>(null);
  /** The key of the game page that is loading, or null. */
  const loading = useRef<number | null>(0);
  const lastKey = useRef(0);
  const nonce = useRef(0);
  /** In Edit mode, the scene being edited ("" for the running one); null in Play mode. */
  const editing = useRef<string | null>(null);
  const [frames, setFrames] = useState<Frame[]>([{ key: 0, live: false }]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [tree, setTree] = useState<TreeEntry | null>(null);
  const [selected, setSelected] = useState<{ id: number; instance: number | null } | null>(null);
  const [inspected, setInspected] = useState<Inspected | null>(null);
  const [instance, setInstance] = useState<Record<string, unknown> | null>(null);
  const [mode, setMode] = useState<StudioMode>("play");
  const [pick, setPick] = useState<Pick>("none");
  const [editScene, setEditScene] = useState<string | null>(null);
  const [onChange, setOnChange] = useState<OnChange>(() => (localStorage.getItem("draum.onChange") as OnChange) ?? "replay");
  const [notes, setNotes] = useState<Note[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  /** The box being dragged in note mode, in viewport pixels, for the live preview. */
  const [boxPreview, setBoxPreview] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const drewBox = useRef(false);
  const [left, setLeft] = useState<LeftTab>("scene");
  const [centre, setCentre] = useState<CentreTab>("game");
  const [right, setRight] = useState<RightTab>("inspect");
  const [request, setRequest] = useState<OpenRequest | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [scenes, setScenes] = useState<string[]>([]);
  const [files, setFiles] = useState<ReadonlySet<string>>(new Set());
  /** What went wrong while the live page loaded the game (it runs anyway in dev mode). */
  const [problems, setProblems] = useState<Problem[]>([]);
  /** Open files with unsaved changes (the Script tab's badge). */
  const unsaved = useUnsaved();

  const say = useCallback((line: string) => {
    const t = new Date().toLocaleTimeString([], { hour12: false });
    setLog((l) => [...l.slice(-30), `${t}  ${line}`]);
  }, []);

  /** Opens a game file in the Script tab. */
  const openSource = useCallback((path: string, line?: number) => {
    setCentre("script");
    setRequest({ path, line, nonce: ++nonce.current });
  }, []);

  // ---- the game pages ---------------------------------------------------------------------------------------------------
  /**
   * Puts a loaded page on screen and gives it the keys, unless a text field or a side dock (the Scene tree, Files, the
   * Inspector) has them; the old page goes once the new one has been drawn.
   */
  const show = useCallback((key: number, el: HTMLIFrameElement) => {
    const active = document.activeElement;
    const typing = active instanceof HTMLTextAreaElement || (active instanceof HTMLInputElement && !["checkbox", "radio", "button"].includes(active.type)) || (active instanceof HTMLElement && active.isContentEditable);
    const inDock = !!active?.closest(".dock.left, .dock.right");
    frame.current = el;
    setFrames((fs) => fs.map((f) => (f.key === key ? { ...f, live: true } : f)));
    requestAnimationFrame(() => requestAnimationFrame(() => setFrames((fs) => fs.filter((f) => f.key >= key))));
    if (!typing && !inDock) el.focus();
  }, []);

  const onFrameLoad = useCallback(
    async (key: number, el: HTMLIFrameElement) => {
      if (key !== loading.current) return;
      const w = el.contentWindow;
      const r: Ready = w?.draumReady ? await w.draumReady : { ok: false, error: { message: "the game page did not start" } };
      if (r.ok) await watchOrbits(w!);
      if (key !== loading.current) return; // a newer change is loading already
      loading.current = null;
      if (!r.ok) {
        api.current = null;
        setReady(false);
        setTree(null);
        setLoadError(`${r.error?.at ? r.error.at + ": " : ""}${r.error?.message ?? "the game did not load"}${r.error?.problems?.length ? "\n" + r.error.problems.map((p) => `${p.level}: ${p.at ? p.at + ": " : ""}${p.message}`).join("\n") : ""}`);
        setProblems([]);
        call<{ files: string[] }>("GET", "/api/game").then((g) => setFiles(new Set(g.files)), () => undefined);
        show(key, el);
        return;
      }
      const a = w!.draum!;
      const p = pending.current;
      pending.current = null;
      if (p?.rec && p.rec.ticks > 0) {
        try {
          const res = await a.replay(p.rec);
          say(`reloaded and replayed to ${(p.rec.ticks / p.rec.tickRate).toFixed(2)} s (${res.ticks} ticks in ${res.ms} ms)`);
        } catch (e) {
          say(`replay failed: ${(e as Error).message}; started over`);
          await a.restart();
        }
      }
      if (p?.hold) a.setHold(true);
      if (p?.debug) a.setDebug(true);
      if (p && p.speed !== 1) a.setSpeed(p.speed);
      if (p?.free) {
        if (p.pose) setFreePose(w!, a, p.pose);
        else a.setFree(true);
      }
      if (editing.current !== null) {
        const id = await setupEditPage(a, editing.current || a.engine.header.main);
        setSelected(id === null ? null : { id, instance: null });
        setTree(a.snapshot());
      } else resumePlayPage(a);
      a.engine.render();
      api.current = a;
      setLoadError(null);
      const info = a.info();
      setScenes(info.scenes);
      setProblems(info.problems);
      setFiles(new Set(a.engine.source.files));
      setReady(true);
      show(key, el);
    },
    [say, show],
  );

  /**
   * A new game page: the code changed. It loads hidden over the current one, which holds still on this moment, and
   * replaces it once it has replayed to the same tick (or started over). Hold, physics, speed and the free camera carry
   * over. While a page loads (or after one failed) a further change keeps what was carried from the last good page.
   */
  const reload = useCallback(
    (how: OnChange, why: string) => {
      const a = api.current;
      const w = frame.current?.contentWindow;
      if (a && w) {
        let rec: Recording | null = null;
        if (how === "replay" && editing.current === null && a.engine.tree && !a.engine.tree.ended) {
          try {
            rec = a.recording();
          } catch {
            rec = null;
          }
        }
        let s: Status | null = null;
        try {
          s = a.status();
        } catch {
          s = null;
        }
        pending.current = { rec, hold: a.engine.hold, debug: !!s?.debug, speed: a.engine.speed, free: !!s?.free, pose: s?.free ? freePose(w, a) : null };
        captureEditPage(a);
        a.setHold(true);
      }
      api.current = null;
      setReady(false);
      const key = ++lastKey.current;
      loading.current = key;
      // the newest live page stays on screen; older ones (still waiting to be removed) and a page still loading go.
      // A page that replays boots held: the replay is its first start.
      const held = !!pending.current?.rec && pending.current.rec.ticks > 0;
      setFrames((fs) => [...fs.filter((f) => f.live).slice(-1), { key, live: false, held }]);
      say(`${why}: ${pending.current?.rec ? "reloading, then replaying to the same moment" : "reloading"}`);
    },
    [say],
  );

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
    localStorage.setItem("draum.onChange", onChange);
  }, [onChange]);

  // ---- the server: file changes and notes ----------------------------------------------------------------------------------
  const loadNotes = useCallback(() => {
    call<{ notes: Note[] }>("GET", "/api/notes").then((r) => setNotes(r.notes), () => undefined);
  }, []);

  useEffect(() => {
    call<{ name: string; files: string[] }>("GET", "/api/game").then(
      (g) => {
        setName(g.name);
        setFiles(new Set(g.files));
      },
      () => undefined,
    );
    loadNotes();
    let ws: WebSocket | null = null;
    let closed = false;
    const connect = () => {
      ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
      ws.onmessage = async (ev) => {
        const msg = JSON.parse(ev.data as string) as { type: string; files?: string[] };
        if (msg.type === "notes") return loadNotes();
        if (msg.type !== "files" || !msg.files?.length) return;
        const a = api.current;
        const files = msg.files;
        // only assets or shaders (or their saved params) changed: swap them in place, the run goes on
        const assetsOnly = files.every((f) => /\.(asset|shader)\.m?js$/.test(f) || /\.params\.json$/.test(f));
        const known = new Set(a?.engine.source.files ?? []);
        if (a && assetsOnly && files.every((f) => known.has(f))) {
          for (const f of files) {
            const shader = f.replace(/\.params\.json$/, ".shader.js");
            const isShader = /\.shader\.m?js$/.test(shader) && known.has(shader);
            const src = isShader ? shader : f.replace(/\.params\.json$/, ".asset.js");
            try {
              const n = await (isShader ? a.reloadShader(src) : a.reloadAsset(src));
              say(`${src} changed: swapped in ${n} node${n === 1 ? "" : "s"}`);
            } catch (e) {
              say(`${src}: ${(e as Error).message}`);
            }
          }
          return;
        }
        const code = files.filter((f) => !f.startsWith("playtests/"));
        if (!code.length) return say(`${files.join(", ")} changed (playtests: draum playtest runs them)`);
        reload(onChangeRef.current, `${code.slice(0, 3).join(", ")}${code.length > 3 ? ` and ${code.length - 3} more` : ""} changed`);
      };
      ws.onclose = () => {
        if (!closed) setTimeout(connect, 1000);
      };
    };
    connect();
    return () => {
      closed = true;
      ws?.close();
    };
  }, [loadNotes, reload, say]);

  // ---- polling the game -------------------------------------------------------------------------------------------------
  useEffect(() => {
    const id = setInterval(() => {
      const a = api.current;
      if (!a) return;
      try {
        setStatus(a.status());
      } catch {
        /* between pages */
      }
    }, 200);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      const a = api.current;
      if (!a?.engine.tree) return;
      try {
        setTree(a.snapshot());
        if (selected) {
          setInspected(a.inspect(selected.id));
          setInstance(selected.instance !== null ? (a.instance(selected.id, selected.instance) as Record<string, unknown> | null) : null);
        }
      } catch {
        /* between pages */
      }
    }, 400);
    return () => clearInterval(id);
  }, [selected]);

  // ---- controls ---------------------------------------------------------------------------------------------------------
  const focusGame = () => frame.current?.focus();

  /** A point on the game view (viewport pixels): what is under it, in 0–1 view coordinates. */
  const pickAtClient = (clientX: number, clientY: number): Picked | null => {
    const a = api.current;
    const doc = frame.current?.contentDocument;
    const stage = doc?.getElementById("stage");
    if (!a || !stage || !frame.current) return null;
    const fr = frame.current.getBoundingClientRect();
    const st = stage.getBoundingClientRect();
    const x = (clientX - fr.left - st.left) / st.width;
    const y = (clientY - fr.top - st.top) / st.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return a.pick(x, y) as Picked | null;
  };
  const pickAt = (e: React.MouseEvent) => pickAtClient(e.clientX, e.clientY);

  /** Runs a control on the live page and shows its state at once (toggles read the page, not the last poll). */
  const control = async (f: (a: GameApi) => unknown) => {
    const a = api.current;
    if (!a) return;
    await f(a);
    setStatus(a.status());
  };

  const startNote = () => {
    const a = api.current;
    if (!a?.engine.tree) return;
    const wasHeld = a.engine.hold;
    control((x) => x.setHold(true));
    setPick("note");
    setCentre("game");
    setRight("notes");
    setDraft({ node: "game", at: { t: a.engine.tree.time, tick: a.engine.tree.tick }, screenshot: a.frameImage(), recording: a.recording(), wasHeld });
    setBoxPreview(null);
    dragStart.current = null;
    drewBox.current = false;
  };

  const onOverlayClick = (e: React.MouseEvent) => {
    if (drewBox.current) {
      drewBox.current = false; // the click that ends a box drag, not a new pin
      return;
    }
    const hit = pickAt(e);
    if (pick === "inspect") {
      if (hit) {
        setSelected({ id: hit.id, instance: hit.instance });
        setRight("inspect");
      }
      setPick("none");
      focusGame();
    } else if (pick === "note" && draft) {
      const path = hit ? (api.current?.inspect(hit.id) as { path?: string } | null)?.path : undefined;
      setDraft((d) => (d ? { ...d, node: path ?? "game", point: hit?.point } : d));
    }
  };

  /** Note mode: drag a rectangle around a region. A movement too small to be a box is a click (pins a point). */
  const rectFrom = (x0: number, y0: number, x1: number, y1: number) => ({
    left: Math.min(x0, x1),
    top: Math.min(y0, y1),
    width: Math.abs(x1 - x0),
    height: Math.abs(y1 - y0),
  });
  const onBoxDown = (e: React.PointerEvent) => {
    dragStart.current = { x: e.clientX, y: e.clientY };
    setBoxPreview({ left: e.clientX, top: e.clientY, width: 0, height: 0 });
  };
  const onBoxMove = (e: React.PointerEvent) => {
    const s = dragStart.current;
    if (s) setBoxPreview(rectFrom(s.x, s.y, e.clientX, e.clientY));
  };
  const onBoxUp = (e: React.PointerEvent) => {
    const s = dragStart.current;
    dragStart.current = null;
    if (!s) return;
    const r = rectFrom(s.x, s.y, e.clientX, e.clientY);
    if (r.width < 6 && r.height < 6) {
      setBoxPreview(null); // a click, not a box: the click handler pins the point
      return;
    }
    drewBox.current = true;
    const doc = frame.current?.contentDocument;
    const stage = doc?.getElementById("stage");
    const fr = frame.current?.getBoundingClientRect();
    if (!stage || !fr) return;
    const st = stage.getBoundingClientRect();
    const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
    const x0 = clamp01((r.left - fr.left - st.left) / st.width);
    const y0 = clamp01((r.top - fr.top - st.top) / st.height);
    const x1 = clamp01((r.left + r.width - fr.left - st.left) / st.width);
    const y1 = clamp01((r.top + r.height - fr.top - st.top) / st.height);
    const hit = pickAtClient(r.left + r.width / 2, r.top + r.height / 2);
    const path = hit ? (api.current?.inspect(hit.id) as { path?: string } | null)?.path : undefined;
    setDraft((d) => (d ? { ...d, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, node: path ?? d.node, point: hit?.point ?? d.point } : d));
  };

  const saveNote = async (text: string) => {
    if (!draft) return;
    const screenshot = draft.box ? await burnBox(draft.screenshot, draft.box) : draft.screenshot;
    const { note } = await call<{ note: Note }>("POST", "/api/notes", { node: draft.node, text, at: draft.at, point: draft.point, screenshot, recording: draft.recording });
    say(`note #${note.id} saved: draum feedback lists it for the agent`);
    endNote();
    loadNotes();
  };
  const endNote = () => {
    if (draft && !draft.wasHeld) control((a) => a.setHold(false));
    setDraft(null);
    setBoxPreview(null);
    dragStart.current = null;
    drewBox.current = false;
    setPick("none");
    focusGame();
  };

  const setNoteStatus = async (id: number, s: "open" | "done") => {
    await call("PATCH", "/api/notes", { id, status: s });
    loadNotes();
  };

  const setNoteText = async (id: number, text: string) => {
    await call("PATCH", "/api/notes", { id, text });
    say(`note #${id} updated`);
    loadNotes();
  };

  const actions: PlayActions = {
    togglePause: () => control((a) => a.setHold(!a.engine.hold)),
    step: () =>
      control(async (a) => {
        await a.stepTicks(1);
      }),
    stepTenth: () =>
      control(async (a) => {
        await a.stepTicks(Math.max(1, Math.round(0.1 / (a.engine.tree?.dt ?? 1 / 60))));
      }),
    setSpeed: (s) => control((a) => a.setSpeed(s)),
    // a fresh page, as draum run starts one: the game's module state starts over too
    restart: () => reload("restart", "Restart"),
    startScene: (path) => {
      control(async (a) => {
        await a.start({ scene: path });
      });
      say(`started ${path}`);
      focusGame();
    },
    reload: () => reload("replay", "reload asked"),
    toggleInspect: () => {
      setCentre("game");
      setPick(pick === "inspect" ? "none" : "inspect");
    },
    toggleDebug: () => control((a) => a.setDebug(!a.status().debug)),
    toggleFree: () => control((a) => a.setFree(!a.status().free)),
    startNote,
  };

  /**
   * Play or Edit. Edit runs a scene held at tick 0: the one given, else the one edited last, else the running one.
   * Play runs the game again. A pick or a note in progress is dropped.
   */
  const switchMode = async (m: StudioMode, scene?: string) => {
    if (m === mode && !(m === "edit" && scene)) return;
    if (draft) endNote();
    setPick("none");
    setMode(m);
    const a = api.current;
    if (m === "edit") {
      const s = scene ?? editScene ?? a?.engine.tree?.currentPath ?? null;
      setEditScene(s);
      editing.current = s ?? "";
      if (!a) return;
      const id = await setupEditPage(a, editing.current || a.engine.header.main);
      setSelected(id === null ? null : { id, instance: null });
      setTree(a.snapshot());
    } else {
      editing.current = null;
      setSelected(null);
      // while a page loads, it runs the game once it is ready
      leaveEditPage(a);
      if (a) setTree(a.snapshot());
    }
  };

  /** Opens a scene file in Edit mode. */
  const openScene = (path: string) => {
    setCentre("game");
    switchMode("edit", path);
  };

  // ---- view -------------------------------------------------------------------------------------------------------------
  const currentScene = status ? (api.current?.engine.tree?.currentPath ?? "") : "";
  const openNotes = notes.filter((n) => n.status === "open").length;
  const codeProps: CodeProps = { request, openSource, onOpenScene: openScene };
  const editProps: EditProps = {
    api: api.current,
    ready,
    scene: editScene ?? (currentScene || null),
    scenes,
    onScene: (path) => switchMode("edit", path),
    selected: selected?.id ?? null,
    onSelect: (id) => setSelected(id === null ? null : { id, instance: null }),
    openSource,
    tree,
  };
  const hint =
    pick === "inspect"
      ? "Click a thing to inspect it · Esc cancels"
      : draft?.box
        ? `Boxed ${draft.node}. Write the note on the right.`
        : draft?.point
          ? `Pinned to ${draft.node}. Write the note on the right.`
          : "Click to pin a point, or drag a box around the area · Esc cancels";

  return (
    <div className="app">
      <Header
        name={name}
        mode={mode}
        setMode={switchMode}
        ready={ready}
        status={status}
        scene={currentScene}
        scenes={scenes}
        inspecting={pick === "inspect"}
        noting={!!draft}
        actions={actions}
        editTools={<EditTools {...editProps} />}
        onChange={onChange}
        setOnChange={setOnChange}
      />
      <Dock
        area="left"
        tabs={[
          { id: "scene", label: "Scene", icon: ListTree },
          { id: "files", label: "Files", icon: FolderTree },
        ]}
        active={left}
        onTab={setLeft}
        panes={{
          scene: mode === "edit" ? <EditTree {...editProps} /> : <SceneTree tree={tree} selected={selected?.id ?? null} onSelect={(id) => (setSelected({ id, instance: null }), setRight("inspect"))} mode={mode} />,
          files: <FilesPanel {...codeProps} />,
        }}
      />
      <Dock
        area="centre"
        tabs={[
          { id: "game", label: "Game", icon: Gamepad2 },
          { id: "script", label: "Script", icon: SquareCode, badge: unsaved },
        ]}
        active={centre}
        onTab={setCentre}
        panes={{
          game: <GameView frames={frames} onFrameLoad={onFrameLoad} pick={pick} hint={hint} onOverlayClick={onOverlayClick} onBoxDown={onBoxDown} onBoxMove={onBoxMove} onBoxUp={onBoxUp} boxPreview={boxPreview} loadError={loadError} ended={status?.ended ?? null} files={files} openSource={openSource} />,
          script: <ScriptPanel {...codeProps} />,
        }}
      />
      <Dock
        area="right"
        tabs={[
          { id: "inspect", label: "Inspector", icon: SlidersHorizontal },
          { id: "notes", label: "Notes", icon: StickyNote, badge: openNotes },
        ]}
        active={right}
        onTab={setRight}
        panes={{
          inspect: mode === "edit" ? <EditInspector {...editProps} /> : <InspectorView data={inspected} instance={instance} api={api.current} />,
          notes: <NotesView notes={notes} draft={draft} onSave={saveNote} onCancel={endNote} onStatus={setNoteStatus} onEditText={setNoteText} />,
        }}
      />
      <footer>
        <StatusBar status={status} />
        <Console status={status} problems={problems} log={log} files={files} openSource={openSource} />
      </footer>
      <KeyHandler pick={pick} setPick={setPick} onCancelNote={endNote} draft={!!draft} />
    </div>
  );
}

/** Draws the note's box onto its screenshot, so the saved PNG shows the region the person marked. */
async function burnBox(screenshot: string, box: Box): Promise<string> {
  const img = new Image();
  await new Promise<void>((res, rej) => {
    img.onload = () => res();
    img.onerror = () => rej(new Error("the note's screenshot did not load"));
    img.src = screenshot;
  });
  const W = img.naturalWidth || img.width;
  const H = img.naturalHeight || img.height;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return screenshot;
  ctx.drawImage(img, 0, 0);
  const x = box.x * W;
  const y = box.y * H;
  const w = box.w * W;
  const h = box.h * H;
  const lw = Math.max(3, Math.round(W * 0.004));
  ctx.fillStyle = "rgba(220, 165, 70, 0.10)";
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = "#dca546";
  ctx.lineWidth = lw;
  ctx.strokeRect(x + lw / 2, y + lw / 2, Math.max(0, w - lw), Math.max(0, h - lw));
  return canvas.toDataURL("image/png");
}

function KeyHandler({ pick, setPick, onCancelNote, draft }: { pick: Pick; setPick: (p: Pick) => void; onCancelNote: () => void; draft: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (draft) onCancelNote();
      else if (pick !== "none") setPick("none");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pick, setPick, onCancelNote, draft]);
  return null;
}
