import { isKeyCode, usKey } from "../device-names.js";
import { getEngine } from "../engine.js";
import { DeviceInput, ScriptedInput, type InputEvent } from "../input.js";
import type { SceneTree } from "../tree.js";
import { asGame } from "./context.js";
import { devicesHook } from "./io.js";
import { natives } from "./natives.js";

/**
 * Device events as recorded input. Live, a person's keys, pointer, wheel and pointer lock reach the game's own DOM
 * listeners at once, and a recorder writes each one into the tree's recording at the tick about to run. A scripted run
 * or a replay dispatches the entries of a tick as DOM events at the start of that tick, before its loads and its step,
 * which is where a live listener ran: after the tick before. An entry recorded after a load delivery of its tick (or
 * of the start) reaches the game after that delivery in a replay too (io.ts sends it). So a game that listens to the
 * DOM itself gets the same events, in the same order, at the same game time, in every mode.
 *
 * Entries, [tick, name, value]:
 * - key:<code>: 1 down, 2 an auto-repeat, 0 up. A key also holds the actions bound to it (input.ts).
 * - pointer:x, pointer:y: where the pointer is, 0 to 1 across the stage (#stage), 4 decimals, when it changed.
 * - pointer:dx, pointer:dy: movementX/Y of the next pointer:move, in CSS pixels.
 * - pointer:move 1; pointer:down, pointer:up, pointer:click, pointer:dblclick with the button; pointer:contextmenu 2.
 * - pointer:detail: the click count of the mouse events from here on (mousedown, mouseup, click), when it changed:
 *   2 for the second press of a double click, 0 for a click a key made on a focused button. 1 at the start.
 * - pointer:mods: the modifier flags of the next pointer or wheel event (1 Shift, 2 Control, 4 Alt, 8 Meta) when the
 *   held keys do not give them: a trackpad pinch is a wheel event with ctrlKey, a key held from before the start.
 * - wheel:x, wheel:y: deltaX and deltaY in pixels; wheel:y dispatches the event.
 * - pointer:lock 1 or 0.
 * - click:<selector>, in scripted input only (`--press click:#start@0.5`): a click at the centre of the element,
 *   turned into pointer entries at its tick.
 *
 * The events a browser makes from these are made here too: pointerover/out/enter/leave and mouseover/out/enter/leave
 * when the pointer comes onto another element, the click at the nearest element the press and the release were both
 * in, auxclick for the other buttons, keypress for a key with a character, and pointer capture (a browser captures
 * only a real pointer's events).
 *
 * In a scripted run the keys and buttons the entries press hold the actions bound to them, and a press on a
 * [data-action] element taps its action, as DeviceInput does live. Scripted runs also get the keys behind their
 * actions: an action held or released that no key, button or tap explains adds key:<its first key> (or pointer:down/up
 * 0, and the click of the release, for mouse:left), so a game that reads the keys itself moves as it would live. A
 * replay takes its actions from the recording only: it finds those entries recorded and adds none, and its keys hold
 * no actions.
 */

interface Devices {
  /** The pointer, 0 to 1 across the stage (the stage centre at the start). */
  x: number;
  y: number;
  /** The movement of the next pointer:move. */
  dx: number;
  dy: number;
  /** The deltaX of the next wheel event. */
  wheelX: number;
  /** The click count of the mouse events (mousedown, mouseup, click). */
  detail: number;
  /** The modifier flags of the next pointer or wheel event (pointer:mods), or -1: the held keys give them. */
  mods: number;
  /** Keys held. */
  keys: Set<string>;
  /** Mouse buttons held, as the buttons mask. */
  buttons: number;
  /** The game cancelled a pointerdown: the mouse events stay out until the buttons are up, as in a browser. */
  quiet: boolean;
  /** The element the pointer is over, for the events of the pointer coming onto another one. */
  over: Element | null;
  /** Where the last mousedown went, and where the click of the last release goes. */
  downAt: Element | null;
  clickAt: Element | null;
  /** Pointer capture: the element the game asked for, and the one that has it (from the next pointer event on). */
  pending: Element | null;
  capture: Element | null;
  /** The element under the virtual pointer lock (headless pages). */
  locked: Element | null;
  /** The element the game asked to lock last. */
  lockTarget: Element | null;
  /** How many of the device entries of a tick were sent (a replay sends them between the tick's load deliveries). */
  sent: { tick: number; n: number };
  /** Recording: a pointerup of the left button came since the last click recorded (a label's forwarded click has none). */
  armed: boolean;
}

const states = new WeakMap<SceneTree, Devices>();

function stateOf(tree: SceneTree): Devices {
  let st = states.get(tree);
  if (!st) {
    st = { x: 0.5, y: 0.5, dx: 0, dy: 0, wheelX: 0, detail: 1, mods: -1, keys: new Set(), buttons: 0, quiet: false, over: null, downAt: null, clickAt: null, pending: null, capture: null, locked: null, lockTarget: null, sent: { tick: -1, n: 0 }, armed: false };
    states.set(tree, st);
  }
  return st;
}

/** The buttons-mask bit of a button (0 left, 1 middle, 2 right, 3 back, 4 forward). */
const BIT = [1, 4, 2, 8, 16];
/** The binding of a button. */
const BINDING = ["mouse:left", "mouse:middle", "mouse:right"];
const round4 = (v: number) => Math.round(v * 1e4) / 1e4;

function stage(): HTMLElement {
  return getEngine()!.stage;
}

/** A replay of a recording made with the harness, up to its last tick: its device entries are all there. */
function replaying(tree: SceneTree): boolean {
  const p = getEngine()!.loadPolicy;
  return p.kind === "recorded" && tree.tick <= (p.until ?? Infinity);
}

// ---- dispatch ------------------------------------------------------------------------------------------------------------

const MODIFIERS = ["Shift", "Control", "Alt", "Meta"];

/** The modifier flags the held keys give: 1 Shift, 2 Control, 4 Alt, 8 Meta. */
function heldMods(st: Devices): number {
  return MODIFIERS.reduce((m, k, i) => (st.keys.has(`${k}Left`) || st.keys.has(`${k}Right`) ? m | (1 << i) : m), 0);
}

/** The modifier flags of an event. */
function eventMods(e: MouseEvent): number {
  return (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.altKey ? 4 : 0) | (e.metaKey ? 8 : 0);
}

function modifiers(m: number) {
  return { shiftKey: (m & 1) !== 0, ctrlKey: (m & 2) !== 0, altKey: (m & 4) !== 0, metaKey: (m & 8) !== 0 };
}

/** The scripted input whose keys and buttons the dispatched events press, or null when they press none (a replay, the keys behind actions, a release). */
type Presses = ScriptedInput | null;

function key(tree: SceneTree, st: Devices, code: string, v: number, presses: Presses) {
  if (v > 0) st.keys.add(code);
  else st.keys.delete(code);
  presses?.press(code, v > 0);
  const mods = modifiers(heldMods(st));
  const { key, keyCode } = usKey(code, mods.shiftKey);
  const init = { code, key, keyCode, which: keyCode, repeat: v === 2, ...mods, bubbles: true, cancelable: true, composed: true, view: window };
  const ev = new KeyboardEvent(v > 0 ? "keydown" : "keyup", init);
  (document.activeElement ?? document.body).dispatchEvent(ev);
  // a key with a character sends keypress too, unless its keydown was cancelled; live, the engine cancels the keydown
  // of a key bound to an action
  if (v === 0 || ev.defaultPrevented || mods.ctrlKey || mods.metaKey || !(key.length === 1 || key === "Enter")) return;
  if (Object.values(tree.input.map).some((list) => list.includes(code))) return;
  const char = key === "Enter" ? 13 : key.charCodeAt(0);
  (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keypress", { ...init, keyCode: char, which: char, charCode: char }));
}

/** Where the pointer is in this page, and the element there. */
function pointerAt(st: Devices): { hit: Element; clientX: number; clientY: number } {
  const r = stage().getBoundingClientRect();
  // whole pixels, as a mouse gives them: 4 decimals of the stage come back to the pixel they were recorded at
  const clientX = Math.round(r.left + st.x * r.width);
  const clientY = Math.round(r.top + st.y * r.height);
  // outside the stage (the margins of a dev page) a live page has its body
  const hit = document.elementFromPoint(clientX, clientY) ?? document.body;
  return { hit, clientX, clientY };
}

/** The init of events at the pointer. `detail` is the click count of a mouse event (pointer events have 0). */
function mouseInit(st: Devices, button: number, movement = false, detail = 0) {
  const { hit, clientX, clientY } = pointerAt(st);
  const init = {
    clientX,
    clientY,
    screenX: clientX,
    screenY: clientY,
    button,
    buttons: st.buttons,
    movementX: movement ? st.dx : 0,
    movementY: movement ? st.dy : 0,
    ...modifiers(st.mods >= 0 ? st.mods : heldMods(st)),
    bubbles: true,
    cancelable: true,
    composed: true,
    view: window,
  };
  return { hit, init: { ...init, detail }, pointer: { ...init, pointerId: 1, pointerType: "mouse", isPrimary: true } };
}

type Init = ReturnType<typeof mouseInit>;

/** An element and the nodes it is in, up to the document. */
function chain(el: Element): Node[] {
  const out: Node[] = [];
  for (let n: Node | null = el; n; n = n.parentNode) out.push(n);
  return out;
}

/**
 * The pointer comes onto an element: pointerout and pointerleave for the one it was on, pointerover and pointerenter
 * for this one, then the same as mouse events, as a browser sends them before the pointer event there.
 */
function overTo(st: Devices, el: Element, { init, pointer }: Init) {
  if (el === st.over) return;
  const from = st.over?.isConnected ? st.over : null;
  st.over = el;
  const leave = from ? chain(from).filter((n) => !n.contains(el)) : [];
  const enter = chain(el)
    .filter((n) => !from || !n.contains(from))
    .reverse();
  const plain = { ...init, detail: 0 };
  for (const [kind, make] of [
    ["pointer", (type: string, o: object) => new PointerEvent(type, { ...pointer, ...o })],
    ["mouse", (type: string, o: object) => new MouseEvent(type, { ...plain, ...o })],
  ] as const) {
    from?.dispatchEvent(make(`${kind}out`, { relatedTarget: el }));
    for (const n of leave) n.dispatchEvent(make(`${kind}leave`, { bubbles: false, cancelable: false, relatedTarget: el }));
    el.dispatchEvent(make(`${kind}over`, { relatedTarget: from }));
    for (const n of enter) n.dispatchEvent(make(`${kind}enter`, { bubbles: false, cancelable: false, relatedTarget: from }));
  }
}

/** A capture the game asked for takes effect at the next pointer event: lostpointercapture, then gotpointercapture. */
function takeCapture(st: Devices, { pointer }: Init) {
  if (st.pending === st.capture) return;
  const lost = st.capture;
  st.capture = st.pending;
  lost?.dispatchEvent(new PointerEvent("lostpointercapture", { ...pointer, cancelable: false }));
  st.capture?.dispatchEvent(new PointerEvent("gotpointercapture", { ...pointer, cancelable: false }));
}

/** The nearest element both are in: where a click goes when the press and the release were on different elements. */
function common(a: Element | null, b: Element): Element {
  for (let n = a; n; n = n.parentElement) if (n.contains(b)) return n;
  return b;
}

/**
 * What a mousedown does to the actions, as DeviceInput decides it live: on a [data-action] element it taps that action,
 * elsewhere in the stage it holds the button.
 */
function pressed(presses: ScriptedInput, target: Element, button: number) {
  if (!stage().contains(target)) return;
  const action = target.closest<HTMLElement>("[data-action]")?.dataset.action;
  if (action) presses.tap(action);
  else if (BINDING[button]) presses.press(BINDING[button], true);
}

/**
 * A pointer event, then its mouse event (unless a cancelled pointerdown keeps mouse events out). They go to the
 * element that has the pointer captured, else to the one under the pointer.
 */
function pointer(st: Devices, type: "pointerdown" | "pointerup" | "pointermove", compat: "mousedown" | "mouseup" | "mousemove", button: number, presses: Presses, movement = false) {
  const at = mouseInit(st, button, movement, compat === "mousemove" ? 0 : st.detail);
  takeCapture(st, at);
  const target = st.capture ?? at.hit;
  overTo(st, target, at);
  const p = new PointerEvent(type, at.pointer);
  target.dispatchEvent(p);
  if (type === "pointerdown" && p.defaultPrevented) st.quiet = true;
  if (!st.quiet) {
    target.dispatchEvent(new MouseEvent(compat, { ...at.init, button: Math.max(0, button) }));
    if (presses && compat === "mousedown") pressed(presses, target, button);
    else if (presses && compat === "mouseup" && BINDING[button]) presses.press(BINDING[button], false);
  }
  if (compat === "mousedown") st.downAt = target;
  if (compat === "mouseup") {
    // a click goes to the element that had the pointer captured, else to the nearest one the press and release were in
    st.clickAt = st.capture ?? common(st.downAt, target);
    // the capture ends with the last button
    if (!st.buttons) {
      st.pending = null;
      takeCapture(st, at);
    }
    // the other buttons click with auxclick, at once
    if (button !== 0) {
      st.clickAt.dispatchEvent(new PointerEvent("auxclick", { ...at.pointer, detail: st.detail }));
      overTo(st, at.hit, at);
    }
  }
  if (!st.buttons) st.quiet = false;
}

/** The virtual pointer lock: the entries of scripted input and replays turn it on and off, in every page. */
function lock(tree: SceneTree, st: Devices, on: boolean) {
  const el = on ? (st.lockTarget ?? tree.canvas) : null;
  if (el === st.locked) return;
  st.locked = el;
  document.dispatchEvent(new Event("pointerlockchange", { bubbles: true }));
}

/** Dispatches one entry as DOM events, as the device would have. */
function dispatch(tree: SceneTree, st: Devices, [, name, v]: InputEvent, presses: Presses) {
  if (name.startsWith("key:")) return key(tree, st, name.slice(4), v, presses);
  switch (name) {
    case "pointer:x":
      st.x = v;
      return;
    case "pointer:y":
      st.y = v;
      return;
    case "pointer:dx":
      st.dx = v;
      return;
    case "pointer:dy":
      st.dy = v;
      return;
    case "pointer:detail":
      st.detail = v;
      return;
    case "pointer:mods":
      st.mods = v;
      return;
    case "wheel:x":
      st.wheelX = v;
      return;
    case "pointer:lock":
      return lock(tree, st, v > 0);
  }
  pointerEvent(st, name, v, presses);
  // the flags were for this event
  st.mods = -1;
}

/** The entries that dispatch a pointer, mouse or wheel event. */
function pointerEvent(st: Devices, name: string, v: number, presses: Presses) {
  switch (name) {
    case "pointer:move":
      pointer(st, "pointermove", "mousemove", -1, presses, true);
      st.dx = st.dy = 0;
      return;
    case "pointer:down": {
      // a second button while one is down is a pointermove in a browser, with its mousedown
      const others = st.buttons;
      st.buttons |= BIT[v] ?? 0;
      return pointer(st, others ? "pointermove" : "pointerdown", "mousedown", v, presses);
    }
    case "pointer:up":
      st.buttons &= ~(BIT[v] ?? 0);
      return pointer(st, st.buttons ? "pointermove" : "pointerup", "mouseup", v, presses);
    case "pointer:click": {
      const at = mouseInit(st, v);
      // a click a key made (count 0) goes to the element under the pointer: the recording put it at its middle
      const target = st.detail === 0 ? at.hit : (st.clickAt ?? at.hit);
      target.dispatchEvent(new PointerEvent("click", { ...at.pointer, detail: st.detail }));
      // a release that ended a capture: the pointer is over what is under it again
      if (st.detail > 0) overTo(st, at.hit, at);
      return;
    }
    case "pointer:contextmenu": {
      const at = mouseInit(st, v);
      (st.capture ?? at.hit).dispatchEvent(new PointerEvent("contextmenu", at.pointer));
      return;
    }
    case "pointer:dblclick": {
      // a browser sends dblclick at the second click only, where that click went
      const at = mouseInit(st, v, false, 2);
      (st.clickAt ?? at.hit).dispatchEvent(new MouseEvent("dblclick", at.init));
      return;
    }
    case "wheel:y": {
      const at = mouseInit(st, 0);
      (st.capture ?? at.hit).dispatchEvent(new WheelEvent("wheel", { ...at.init, deltaX: st.wheelX, deltaY: v, deltaMode: 0 }));
      st.wheelX = 0;
      return;
    }
  }
}

/** Records the entries into the tree's recording and dispatches them, in order, as game code, all at once. */
function playNow(tree: SceneTree, st: Devices, entries: InputEvent[], presses: Presses) {
  asGame(null, () => {
    for (const e of entries) {
      tree.input.recording.push(e);
      dispatch(tree, st, e, presses);
    }
  });
}

/**
 * As playNow, with the page's other work run after each entry (a yield), as a browser runs it between a person's
 * events: the code after an await in a keydown listener runs before the keyup comes. Stops when a start replaced the
 * tree.
 */
async function play(tree: SceneTree, st: Devices, entries: InputEvent[], presses: Presses) {
  for (const e of entries) {
    if (getEngine()?.tree !== tree) return;
    playNow(tree, st, [e], presses);
    await natives.yieldTask();
  }
}

// ---- scripted input --------------------------------------------------------------------------------------------------

/** The ids in the stage, for a selector that matches nothing. */
export function stageIds(): string {
  return [...stage().querySelectorAll("[id]")].map((e) => `#${e.id}`).join(", ") || "none";
}

/**
 * A click with button 0 at the centre of the element a selector matches, as entries at a tick; or why there is none:
 * "none" (no element matches) or "hidden" (it is not shown, so a person could not click it).
 */
export function clickEntries(tick: number, selector: string): InputEvent[] | "none" | "hidden" {
  let el: Element | null = null;
  try {
    el = document.querySelector(selector);
  } catch {
    // not a CSS selector: it matches nothing
  }
  if (!el) return "none";
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return "hidden";
  const s = stage().getBoundingClientRect();
  return [
    [tick, "pointer:x", round4((r.left + r.width / 2 - s.left) / s.width)],
    [tick, "pointer:y", round4((r.top + r.height / 2 - s.top) / s.height)],
    [tick, "pointer:down", 0],
    [tick, "pointer:up", 0],
    [tick, "pointer:click", 0],
  ];
}

/** Keys (or the left button) for the actions that went down or up in this tick with no key, button or tap behind them. */
function synthesize(tree: SceneTree, source: ScriptedInput): InputEvent[] {
  const tick = tree.tick;
  const before = tree.input.held();
  const now = source.peek(tick, tree.input.map);
  const out: InputEvent[] = [];
  for (const [action, list] of Object.entries(tree.input.map)) {
    const down = (now.get(action) ?? 0) >= 0.5;
    if (down === (before[action] ?? 0) >= 0.5) continue;
    // the dispatched events of a key, a button or a tap that changed it came already
    if (source.heldByDevices(action)) continue;
    const code = list.find(isKeyCode);
    if (code) out.push([tick, `key:${code}`, down ? 1 : 0]);
    else if (list.includes("mouse:left")) {
      if (down) out.push([tick, "pointer:down", 0]);
      // the release of a press clicks, as a person's does
      else out.push([tick, "pointer:up", 0], [tick, "pointer:click", 0]);
    }
  }
  return out;
}

/**
 * Dispatches the device entries of the tree's tick from the last one sent up to the n-th (a replay sends the ones
 * recorded after a load delivery once io.ts has made it).
 */
function sendUpTo(tree: SceneTree, n: number): Promise<void> {
  const source = tree.input.source;
  if (!(source instanceof ScriptedInput)) return Promise.resolve();
  const st = stateOf(tree);
  if (st.sent.tick !== tree.tick) st.sent = { tick: tree.tick, n: 0 };
  const list = source.devices(tree.tick);
  const entries: InputEvent[] = [];
  for (; st.sent.n < Math.min(n, list.length); st.sent.n++) {
    const e = list[st.sent.n];
    if (!e[1].startsWith("click:")) {
      entries.push(e);
      continue;
    }
    const selector = e[1].slice(6);
    const click = clickEntries(tree.tick, selector);
    const at = `--press click:${selector} at ${(tree.tick * tree.dt).toFixed(3)} s`;
    if (click === "none") tree._warn(`${at}: no element matches "${selector}" in the page (elements with ids: ${stageIds()})`);
    else if (click === "hidden") tree._warn(`${at}: "${selector}" matches an element that is not shown (0×0)`);
    else entries.push(...click);
  }
  // a scripted run's keys and buttons hold their actions; a replay's actions are in its recording
  return play(tree, st, entries, replaying(tree) ? null : source);
}

devicesHook.upTo = sendUpTo;

/** Where the tick's first load delivery comes among its device entries in a replay (none: after all of them). */
function firstDelivery(tree: SceneTree): number {
  const p = getEngine()!.loadPolicy;
  const d = p.kind === "recorded" ? p.byTick.get(tree.tick)?.[0] : undefined;
  return d ? d.after : Infinity;
}

/** The tree scripted input drives (a headless run, a playtest, a replay in the studio), or null. */
function scriptedTree(): SceneTree | null {
  const t = getEngine()?.tree;
  return t && t.input.source instanceof ScriptedInput ? t : null;
}

/**
 * A pointer lock of the game's own while scripted input drives the tree (headless pages, and a studio replay in a live
 * page), which its entries turn on and off; the browser's own lock otherwise (a person playing).
 */
let virtualLock = false;

function installVirtualLock() {
  if (virtualLock) return;
  virtualLock = true;
  const element = Object.getOwnPropertyDescriptor(Document.prototype, "pointerLockElement")!;
  const { requestPointerLock: request } = Element.prototype;
  const { exitPointerLock: exit } = Document.prototype;
  Object.defineProperty(Document.prototype, "pointerLockElement", {
    configurable: true,
    get(this: Document) {
      const t = scriptedTree();
      return t ? (states.get(t)?.locked ?? null) : element.get!.call(this);
    },
  });
  Element.prototype.requestPointerLock = function requestPointerLock(this: Element, ...args: unknown[]) {
    if (!scriptedTree()) return (request as (...a: unknown[]) => Promise<void>).apply(this, args);
    requestLock(this, true);
    return Promise.resolve();
  };
  Document.prototype.exitPointerLock = function exitPointerLock(this: Document) {
    if (!scriptedTree()) return exit.call(this);
    requestLock(null, false);
  };
}

/** A lock or unlock the game asked for: it takes effect at the next tick (a replay follows its recorded entries). */
function requestLock(el: Element | null, on: boolean) {
  const tree = getEngine()?.tree;
  if (!tree || !(tree.input.source instanceof ScriptedInput)) return;
  if (el) stateOf(tree).lockTarget = el;
  if (!replaying(tree)) tree.input.source.add([[tree.tick + 1, "pointer:lock", on ? 1 : 0]]);
}

/**
 * Pointer capture of the events a script or a replay dispatches: a browser captures only a real pointer's, so while
 * scripted input drives the tree the capture of pointer 1 (the mouse) is kept here. Live input keeps the browser's.
 */
function installCapture() {
  const { setPointerCapture: set, releasePointerCapture: release, hasPointerCapture: has } = Element.prototype;
  const scripted = (id: number) => {
    const tree = getEngine()?.tree;
    return id === 1 && tree && tree.input.source instanceof ScriptedInput ? stateOf(tree) : null;
  };
  Element.prototype.setPointerCapture = function setPointerCapture(this: Element, id: number) {
    const st = scripted(id);
    if (!st) return set.call(this, id);
    // as a browser does for a mouse: only while a button is down
    if (st.buttons) st.pending = this;
  };
  Element.prototype.releasePointerCapture = function releasePointerCapture(this: Element, id: number) {
    const st = scripted(id);
    if (!st) return release.call(this, id);
    if (st.pending === this) st.pending = null;
  };
  Element.prototype.hasPointerCapture = function hasPointerCapture(this: Element, id: number) {
    const st = scripted(id);
    return st ? st.pending === this : has.call(this, id);
  };
}

// ---- live recording ------------------------------------------------------------------------------------------------------

/**
 * The tree a person's event is recorded in: a running tree whose input is the devices, held (the studio's pause and
 * step) or not. The event goes in at the tick about to run, where a replay dispatches it.
 */
function liveTree(): SceneTree | null {
  const tree = getEngine()?.tree;
  if (!tree || tree.ended || !(tree.input.source instanceof DeviceInput)) return null;
  return tree;
}

/** A replay runs in a live page (the studio's replay to here): a person's events would change the past it rebuilds. */
function replayingLive(): boolean {
  return getEngine()?.mode === "live" && scriptedTree() !== null;
}

/** The studio's Edit mode is on: the editor stops a person's keydowns and mousedowns before the game's listeners. */
function editing(): boolean {
  return !!window.draum?.editor?.enabled;
}

/** The events recorded in Edit mode: those that still reach the game, and the window's blur (it releases held keys). */
const EDIT_KEPT = new Set(["keyup", "blur", "pointerlockchange"]);

/**
 * Records a person's events from the page's start: during a start too, where a key can come while the first scene's
 * loads are on their way (io.ts records those deliveries between the events then).
 */
function installRecorder() {
  const push = (tree: SceneTree, name: string, v: number) => tree.input.recording.push([tree.tick, name, v]);
  /** pointer:x and pointer:y before a pointer event at these client coordinates, when they changed. */
  const place = (tree: SceneTree, st: Devices, clientX: number, clientY: number) => {
    const r = stage().getBoundingClientRect();
    const x = round4((clientX - r.left) / r.width);
    const y = round4((clientY - r.top) / r.height);
    if (x !== st.x) push(tree, "pointer:x", (st.x = x));
    if (y !== st.y) push(tree, "pointer:y", (st.y = y));
  };
  /** The place of a pointer event, and its modifier flags when the held keys do not give them. */
  const at = (tree: SceneTree, st: Devices, e: MouseEvent) => {
    place(tree, st, e.clientX, e.clientY);
    const m = eventMods(e);
    if (m !== heldMods(st)) push(tree, "pointer:mods", m);
  };
  // a person's events while a replay runs in the page go no further (the game's listeners and DeviceInput do not get
  // them) and are not recorded; they flow again at the handover. In Edit mode the editor keeps keys and mouse buttons
  // from the game (a click picks a node): only what still reaches it is recorded, the keyups and pointer lock changes.
  const on = <E extends Event>(target: EventTarget, type: string, fn: (e: E) => void) =>
    natives.listen(target, type, (e) => {
      if (!e.isTrusted) return;
      if (type !== "blur" && replayingLive()) return e.stopImmediatePropagation();
      if (!EDIT_KEPT.has(type) && editing()) return;
      fn(e as E);
    }, { capture: true });
  const mouse = (type: string, name: string) =>
    on<MouseEvent>(window, type, (e) => {
      const tree = liveTree();
      if (!tree) return;
      const st = stateOf(tree);
      at(tree, st, e);
      push(tree, name, e.button);
    });

  on<KeyboardEvent>(window, "keydown", (e) => {
    const tree = liveTree();
    if (!tree) return;
    stateOf(tree).keys.add(e.code);
    push(tree, `key:${e.code}`, e.repeat ? 2 : 1);
  });
  on<KeyboardEvent>(window, "keyup", (e) => {
    const tree = liveTree();
    if (!tree) return;
    stateOf(tree).keys.delete(e.code);
    push(tree, `key:${e.code}`, 0);
  });
  on(window, "blur", (e) => {
    // the window's own blur, not an element's (a capture listener gets both)
    if (e.target !== window) return;
    // the keyups of keys held when the window lost focus go elsewhere: the game gets them now, as a replay will
    const tree = liveTree();
    if (!tree) return;
    const st = stateOf(tree);
    playNow(tree, st, [...st.keys].map((code): InputEvent => [tree.tick, `key:${code}`, 0]), null);
  });
  on<PointerEvent>(window, "pointermove", (e) => {
    const tree = liveTree();
    if (!tree || !e.isPrimary) return;
    const st = stateOf(tree);
    at(tree, st, e);
    // a button pressed or released while another is down comes as a pointermove with that button
    if (e.button >= 0) {
      const down = (e.buttons & (BIT[e.button] ?? 0)) !== 0;
      push(tree, down ? "pointer:down" : "pointer:up", e.button);
      if (!down && e.button === 0) st.armed = true;
      return;
    }
    if (e.movementX) push(tree, "pointer:dx", e.movementX);
    if (e.movementY) push(tree, "pointer:dy", e.movementY);
    push(tree, "pointer:move", 1);
  });
  for (const [type, name] of [
    ["pointerdown", "pointer:down"],
    ["pointerup", "pointer:up"],
  ] as const) {
    on<PointerEvent>(window, type, (e) => {
      const tree = liveTree();
      if (!tree || !e.isPrimary) return;
      const st = stateOf(tree);
      at(tree, st, e);
      push(tree, name, e.button);
      if (type === "pointerup" && e.button === 0) st.armed = true;
    });
  }
  // mousedown and mouseup carry the click count. Their pointer event came just before them and was recorded last, so
  // a new count goes in front of it.
  for (const type of ["mousedown", "mouseup"])
    on<MouseEvent>(window, type, (e) => {
      const tree = liveTree();
      if (!tree) return;
      const st = stateOf(tree);
      if (e.detail === st.detail) return;
      st.detail = e.detail;
      const rec = tree.input.recording;
      rec.splice(rec.length - 1, 0, [tree.tick, "pointer:detail", e.detail]);
    });
  on<MouseEvent>(window, "click", (e) => {
    const tree = liveTree();
    if (!tree) return;
    const st = stateOf(tree);
    if (e.detail > 0) {
      // one click per release: the click a label forwards to its control comes again from the replayed label click
      if (!st.armed) return;
      st.armed = false;
    }
    // a click no pointer made (a key on a focused button: detail 0, at 0,0) is replayed at the middle of its element
    if (e.detail === 0 && e.target instanceof Element) {
      const r = e.target.getBoundingClientRect();
      place(tree, st, r.left + r.width / 2, r.top + r.height / 2);
    } else at(tree, st, e);
    if (e.detail !== st.detail) push(tree, "pointer:detail", (st.detail = e.detail));
    push(tree, "pointer:click", e.button);
  });
  mouse("dblclick", "pointer:dblclick");
  mouse("contextmenu", "pointer:contextmenu");
  on<WheelEvent>(window, "wheel", (e) => {
    const tree = liveTree();
    if (!tree) return;
    at(tree, stateOf(tree), e);
    // lines and pages as pixels: a replay dispatches pixels
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stage().getBoundingClientRect().height : 1;
    if (e.deltaX) push(tree, "wheel:x", e.deltaX * k);
    push(tree, "wheel:y", e.deltaY * k);
  });
  on(document, "pointerlockchange", () => {
    const tree = liveTree();
    if (tree) push(tree, "pointer:lock", document.pointerLockElement ? 1 : 0);
  });
  // a person's other input events are not recorded (a replay makes them from the entries); while a replay runs they
  // stop here too
  for (const type of [
    "mousemove",
    "mouseover",
    "mouseout",
    "mouseenter",
    "mouseleave",
    "pointerover",
    "pointerout",
    "pointerenter",
    "pointerleave",
    "pointercancel",
    "pointerrawupdate",
    "auxclick",
    "keypress",
    "touchstart",
    "touchmove",
    "touchend",
    "touchcancel",
  ])
    on(window, type, () => {});
}

installRecorder();
installCapture();

// ---- the tick boundary -------------------------------------------------------------------------------------------------

export const devices = {
  /**
   * Dispatches this tick's device entries (synthetic DOM events) as game code, and adds them to the recording: a
   * replay those before the tick's first load delivery (io.ts sends the others after the deliveries they followed).
   * Live play dispatches none, since a person's events reached the game when they came.
   */
  async beforeTick(tree: SceneTree): Promise<void> {
    const source = tree.input.source;
    if (!(source instanceof ScriptedInput)) return;
    installVirtualLock();
    const replay = replaying(tree);
    await sendUpTo(tree, replay ? firstDelivery(tree) : Infinity);
    if (replay) return;
    // the bot of a playtest (drive) runs as game code, as it does when the tick reads the actions
    await play(tree, stateOf(tree), asGame(null, () => synthesize(tree, source)), null);
  },
  /**
   * Releases every key and button the scripted source holds, and ends its pointer lock (the handover to the person in
   * the studio, a new start). The game gets the keyups and a pointerlockchange: a mouse-look game sees itself unlocked,
   * and the person clicks to lock again.
   */
  release(tree: SceneTree): void {
    const st = states.get(tree);
    if (!st || !(tree.input.source instanceof ScriptedInput)) return;
    const entries: InputEvent[] = [...st.keys].map((code) => [tree.tick, `key:${code}`, 0]);
    for (const [b, bit] of BIT.entries()) if (st.buttons & bit) entries.push([tree.tick, "pointer:up", b]);
    if (st.locked) entries.push([tree.tick, "pointer:lock", 0]);
    playNow(tree, st, entries, null);
  },
};
